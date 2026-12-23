/**
 * Sound for the whole game. Listens to events, so other systems rarely call it.
 *
 *   ctx.audio.play('ui.click')                         flat
 *   ctx.audio.play('prop.metal', { position })          placed in the world
 *   ctx.audio.setMusic(0.7)                             0 is silent, 1 is a full fight
 *   ctx.audio.unlock()                                  call from a click, browsers demand it
 *
 * Group names are the clip names in public/assets/audio/bank.json without the trailing number.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { GROUP } from '../shared/constants.js';
import { Acoustics } from './Acoustics.js';
import { Ambience } from './Ambience.js';
import { ALIAS, propGroup, stepGroup } from './catalog.js';
import { Guns } from './Guns.js';
import { createHiss } from './hiss.js';
import { Mixer } from './Mixer.js';
import { Music } from './Music.js';
import { SoundBank } from './SoundBank.js';
import { Voices } from './Voices.js';

const log = createLogger('audio');
const DOWN = new THREE.Vector3(0, -1, 0);
const _forward = new THREE.Vector3(), _up = new THREE.Vector3(), _from = new THREE.Vector3();
const LOW_HEALTH = 0.38;
const HISS_SECONDS = 12; // As long as a smoke grenade burns, see SMOKE in weapons/definitions.js.
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export default class AudioSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.context = null;
    this.listener = new THREE.Vector3(0, 1.7, 0);
    this.stun = 0; this.stunFrom = 0; this.heartWait = 0; this.lowHealth = 0; this.stepSide = 0; this.steps = new WeakMap(); this.quietUntil = {}; this.state = 'menu'; this.shut = false;
  }

  async init() {
    // `ctx.audioContext` lets tools/audio_render.py run this system on an OfflineAudioContext.
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    try { this.context = this.ctx.audioContext ?? new Context({ latencyHint: 'interactive' }); } catch (error) { log.warn('no audio on this device', error); return; }
    this.bank = new SoundBank(this.ctx.assets);
    this.bank.addBuffer('hiss', createHiss(this.context, HISS_SECONDS));
    this.mixer = new Mixer(this.context);
    this.voices = new Voices(this.context, this.mixer, this.bank);
    this.acoustics = new Acoustics(this.ctx);
    this.voices.occlusion = (position, priority) => this.acoustics.occlusion(position, this.listener, this.context.currentTime, priority);
    this.guns = new Guns(this);
    this.ambience = new Ambience(this);
    this.music = new Music(this);
    this.mixer.setSpace('yard');
    this.#volumes();
    this.#subscribe();
    // Not awaited: the game may start while the later banks still arrive.
    this.loading = this.bank.load(this.context, () => this.mixer.prepare()).catch((error) => log.error('sound banks failed', error));
    if (this.ctx.audioContext) return;
    const wake = () => this.unlock();
    for (const name of ['pointerdown', 'keydown', 'touchend']) addEventListener(name, wake, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.context.suspend?.(); else if (this.unlocked) this.context.resume?.(); });
  }

  // ---------------------------------------------------------------- public API

  /** Resume the audio context. Safe to call often. Works only inside a user gesture. */
  unlock() {
    if (!this.context || this.context.state === 'running' || !this.context.resume) return;
    this.unlocked = true;
    this.context.resume().catch((error) => log.debug('still locked', error));
  }

  /** Play a sound by name. @returns a handle for `stop`, or null when nothing was started. */
  play(name, { position = null, volume = 1, rate = 1, delay = 0 } = {}) {
    if (!this.#running) return null;
    return this.voices.play(ALIAS[name] ?? name, { position, volume, rate, delay, travel: Boolean(position) });
  }

  stop(handle, seconds) { this.voices?.stop(handle, seconds); }
  setMusic(intensity) { this.music?.set(intensity); }

  /** Numbers for captures and the performance overlay. */
  info() { return { state: this.context?.state, space: this.acoustics?.space, voices: this.voices?.active ?? 0, stolen: this.voices?.stolen, dropped: this.voices?.dropped, music: this.music?.intensity, missing: [...(this.bank?.missing ?? [])] }; }

  /** While the context sleeps, nothing may be scheduled: it would all play at once on the first click. */
  get #running() { return Boolean(this.context) && (this.context.state === 'running' || Boolean(this.ctx.audioContext)); }

  // ---------------------------------------------------------------- frame

  update(dt) {
    if (!this.#running) return;
    const { camera, engine, player } = this.ctx;
    this.#hear(camera);
    // Paused frames have dt 0. Music and menus keep living, the world holds its breath.
    const paused = Boolean(engine?.paused);
    if (paused !== this.shut) { this.shut = paused; this.#pause(paused); }
    const scale = engine?.timeScale ?? 1;
    // Full pitch drop in slow motion sounds comical, so sound slows less than time.
    this.voices.update(this.listener, scale === 1 ? 1 : Math.max(0.45, scale ** 0.55));
    this.music.update();
    if (paused) return;
    this.acoustics.update(this.listener, dt);
    this.mixer.setSpace(this.acoustics.space);
    this.mixer.tidy();
    this.ambience.update(dt, this.listener);
    this.#enemySteps(dt);
    this.#health(dt, player);
    this.#tone(scale);
  }

  #hear(camera) {
    if (!camera) return;
    this.listener.setFromMatrixPosition(camera.matrixWorld);
    _forward.set(0, 0, -1).transformDirection(camera.matrixWorld);
    _up.set(0, 1, 0).transformDirection(camera.matrixWorld);
    const ear = this.context.listener, { x, y, z } = this.listener;
    if (ear.positionX) {
      const at = this.context.currentTime, move = (param, value) => param.setTargetAtTime(value, at, 0.012);
      move(ear.positionX, x); move(ear.positionY, y); move(ear.positionZ, z);
      move(ear.forwardX, _forward.x); move(ear.forwardY, _forward.y); move(ear.forwardZ, _forward.z);
      move(ear.upX, _up.x); move(ear.upY, _up.y); move(ear.upZ, _up.z);
    } else { ear.setPosition(x, y, z); ear.setOrientation(_forward.x, _forward.y, _forward.z, _up.x, _up.y, _up.z); }
  }

  #pause(paused) {
    const now = this.context.currentTime, gain = this.mixer.worldLevel.gain;
    gain.cancelScheduledValues(now); gain.setTargetAtTime(paused ? 0.04 : 1, now, 0.08);
    this.mixer.muffle(paused ? 700 : 20000, paused ? 900 : 20000, 0.1);
    this.toneNow = null;
  }

  /** One place decides how dull the world is: stun, low health, slow motion and death. */
  #tone(scale) {
    let world = 20000, music = 20000;
    // The first moments of a blast stay clear, the ears give in after that.
    if (this.stun > 0.01 && this.context.currentTime > this.stunFrom) world = Math.min(world, 20000 * (0.022 ** clamp01(this.stun)));
    if (this.lowHealth > 0) { world = Math.min(world, 9000 - 6200 * this.lowHealth); music = Math.min(music, 6000 - 4500 * this.lowHealth); }
    if (scale < 0.9) { world = Math.min(world, 1800 + 6000 * scale); music = Math.min(music, 2500); }
    if (this.state === 'dead') { world = Math.min(world, 750); music = Math.min(music, 1200); }
    // Only talk to the audio thread when it matters.
    if (this.toneNow && Math.abs(Math.log(world / this.toneNow)) < 0.05 && music === this.toneMusic) return;
    this.mixer.muffle(world, music, world < (this.toneNow ?? 20000) ? 0.03 : 0.25);
    this.toneNow = world; this.toneMusic = music;
  }

  #health(dt, player) {
    this.stun = Math.max(0, this.stun - dt * (this.stun > 0.5 ? 0.45 : 0.3));
    const share = player?.alive === false ? 1 : (player?.health ?? 100) / (player?.maxHealth ?? 100);
    const goal = clamp01((LOW_HEALTH - share) / (LOW_HEALTH - 0.08));
    this.lowHealth += (goal - this.lowHealth) * Math.min(1, dt * 3);
    if (this.lowHealth < 0.03) { this.lowHealth = 0; this.heartWait = 0; return; }
    this.heartWait -= dt;
    if (this.heartWait > 0 || this.state !== 'playing') return;
    this.heartWait = 0.95 - 0.4 * this.lowHealth;
    this.voices.play('heart', { volume: 0.45 + 0.55 * this.lowHealth });
    if (this.lowHealth > 0.5 && this.#ready('breath', 3.2)) this.voices.play('breath', { delay: 0.3 });
  }

  /** Soldiers have no step event, so their steps come from the distance they cover. */
  #enemySteps(dt) {
    const list = this.ctx.enemies?.list;
    if (!list || dt <= 0) return;
    for (const enemy of list) {
      if (!enemy?.position || enemy.alive === false) continue;
      let track = this.steps.get(enemy);
      if (!track) { track = { x: enemy.position.x, z: enemy.position.z, walked: Math.random() * 0.6, side: 0, voice: Math.floor(Math.random() * 3), pitch: 0.95 + Math.random() * 0.1 }; this.steps.set(enemy, track); }
      const moved = Math.hypot(enemy.position.x - track.x, enemy.position.z - track.z);
      track.x = enemy.position.x; track.z = enemy.position.z;
      if (moved > 1.5) continue; // Placed somewhere else, not walked.
      track.walked += moved;
      const speed = moved / dt, stride = speed > 3.6 ? 1.35 : speed > 2 ? 1.0 : 0.72;
      if (track.walked < stride) continue;
      track.walked = 0;
      if (this.listener.distanceToSquared(enemy.position) > 34 * 34) continue;
      _from.copy(enemy.position); _from.y += 0.4;
      const surface = this.ctx.physics?.raycast?.(_from, DOWN, 1.2, { mask: GROUP.STATIC })?.surface ?? 'concrete';
      const force = clamp01(speed / 5);
      this.voices.play(stepGroup(surface), { position: enemy.position, volume: 0.75 + 0.85 * force, rate: 0.95, travel: true });
      if (force > 0.45) this.voices.play('gear', { position: enemy.position, volume: 0.9, travel: true });
    }
  }

  // ---------------------------------------------------------------- events

  /** True at most once per `seconds` for a key. */
  #ready(key, seconds) {
    const now = this.context.currentTime;
    if (now < (this.quietUntil[key] ?? -1)) return false;
    this.quietUntil[key] = now + seconds;
    return true;
  }

  #voiceOf(enemy) { return this.steps.get(enemy) ?? { voice: 0, pitch: 1 }; }

  #volumes() {
    const { settings } = this.ctx, get = (key, fallback) => settings?.get?.(key) ?? fallback;
    this.mixer.setVolumes({ master: get('masterVolume', 0.8), effects: get('effectsVolume', 1), music: get('musicVolume', 0.5) });
  }

  #subscribe() {
    const { events } = this.ctx, { guns, voices, music } = this;
    const on = (name, handler) => events.on(name, (event) => { if (this.#running) handler(event); });
    events.on('settings:changed', ({ key }) => { if (key?.endsWith?.('Volume')) this.#volumes(); });

    on('weapon:fired', (e) => guns.fired(e));
    on('weapon:reload', (e) => guns.reload(e));
    on('weapon:empty', (e) => guns.empty(e));
    on('weapon:switch', (e) => guns.switched(e));
    on('weapon:ads', (e) => guns.aim(e));
    on('weapon:firemode', () => voices.play('mode'));
    on('weapon:melee', ({ hit }) => { if (hit) voices.play('melee', { position: hit.point }); else voices.play('throw', { volume: 0.9, rate: 1.15 }); });
    on('fx:casing', (e) => guns.casing(e));
    on('grenade:thrown', () => voices.play('throw'));
    on('grenade:bounce', ({ position, surface, speed = 4 }) => voices.play('bounce', { position, volume: Math.min(1, 0.35 + speed / 9), rate: surface === 'metal' ? 1.12 : surface === 'dirt' ? 0.8 : 1, travel: true }));
    on('grenade:smoke', ({ position }) => voices.play('hiss', { position, travel: true }));
    on('explosion', (e) => this.#explosion(e));
    on('prop:impact', ({ position, surface, speed = 3, mass = 20 }) => voices.play(propGroup(surface), { position, volume: Math.min(1.1, speed / 7), rate: Math.max(0.7, Math.min(1.35, 1.25 - Math.log10(Math.max(1, mass)) * 0.24)), travel: true }));

    on('enemy:fired', (e) => guns.enemyFired(e));
    on('enemy:hit', (e) => this.#enemyHit(e));
    on('enemy:killed', (e) => this.#enemyKilled(e));
    on('enemy:bark', (e) => this.#bark(e));

    on('player:step', ({ surface, speed = 4 }) => {
      const force = clamp01((speed - 1) / 6);
      this.stepSide = 1 - this.stepSide;
      voices.play(stepGroup(surface), { volume: 0.32 + 0.6 * force, rate: this.stepSide ? 0.985 : 1.015 });
      voices.play('cloth', { volume: 0.25 + 0.6 * force });
      if (force > 0.5) voices.play('gear', { volume: 0.3 + 0.6 * force, delay: 0.05 });
    });
    on('player:jump', () => voices.play('jump'));
    on('player:mantle', () => { voices.play('cloth', { volume: 1.6 }); voices.play('gear', { volume: 1.5, delay: 0.12 }); });
    on('player:land', ({ surface, speed = 4 }) => {
      const force = clamp01(speed / 9);
      voices.play('land', { volume: 0.35 + 0.9 * force });
      voices.play(stepGroup(surface), { volume: 0.6 + 0.8 * force });
    });
    on('player:slide', ({ active }) => { voices.stop(this.slide, 0.12); this.slide = active === false ? null : voices.play('slide'); });
    on('player:damaged', (e) => this.#hurt(e));
    on('player:died', () => { this.stun = Math.max(this.stun, 0.7); });
    on('player:respawned', () => { this.stun = 0; this.lowHealth = 0; });

    // The first click starts the mission before the browser has woken the context, so the state is kept either way.
    let before = this.state;
    events.on('mode:state', ({ state }) => { before = this.state; this.state = state; });
    on('mode:state', ({ state }) => {
      if (state === 'dead') music.sting('dead');
      if (state === 'won') music.sting('won');
      if (state === 'menu' && before !== 'menu') voices.silence();
    });
    on('mode:wave', () => { if (this.#ready('wave', 5)) { this.#ready('objective', 6); music.sting('wave'); } });
    on('mode:objective', ({ text }) => { if (text && this.#ready('objective', 6)) music.sting('objective'); });
    on('mode:score', ({ reason }) => { if (/objective|complete|secured/i.test(reason ?? '') && this.#ready('complete', 4)) music.sting('complete'); });
  }

  #enemyHit({ enemy, headshot, source, point }) {
    if (source === 'player') this.voices.play(headshot ? 'headshot' : 'hit');
    if (enemy?.health > 0 && this.#ready('grunt', 0.5) && Math.random() < 0.6) {
      const { voice, pitch } = this.#voiceOf(enemy);
      this.voices.play(`grunt.${voice}`, { position: enemy.head ?? point ?? enemy.position, rate: pitch, travel: true });
    }
  }

  #enemyKilled({ enemy, source, headshot, point }) {
    if (source === 'player') this.voices.play('kill', { delay: 0.045 });
    const at = enemy?.position ?? point;
    if (!at) return;
    if (!headshot && Math.random() < 0.8) this.voices.play('death', { position: { x: at.x, y: at.y + 1.5, z: at.z }, rate: this.#voiceOf(enemy).pitch, travel: true });
    // The body reaches the ground a little later: weight, then kit.
    const floor = { x: at.x, y: at.y + 0.2, z: at.z };
    this.voices.play('land', { position: floor, volume: 1.5, rate: 0.86, delay: 0.62 });
    this.voices.play('gear', { position: floor, volume: 2, delay: 0.7 });
  }

  /** Shouts without words, and radio traffic. */
  #bark({ enemy, kind }) {
    if (!enemy?.position) return;
    const { voice, pitch } = this.#voiceOf(enemy), position = enemy.head ?? { x: enemy.position.x, y: enemy.position.y + 1.6, z: enemy.position.z };
    const say = (group, options) => this.voices.play(group, { position, rate: pitch, travel: true, ...options });
    switch (kind) {
      case 'contact': say(`shout.${voice}`); say('radio', { delay: 0.9, volume: 0.8 }); break;
      case 'grenade': say(`shout.${voice}`, { volume: 1.25, rate: pitch * 1.06 }); break;
      case 'reload': say('squelch'); say(`grunt.${voice}`, { delay: 0.16, volume: 0.7 }); break;
      case 'flank': say('radio'); break;
      case 'down': say(`shout.${voice}`, { rate: pitch * 0.94 }); say('squelch', { delay: 0.7 }); break;
      default: say('radio', { volume: 0.7 });
    }
  }

  #hurt({ amount = 10 }) {
    this.voices.play('hurtflesh', { volume: Math.min(1.2, 0.5 + amount / 40) });
    if (this.#ready('hurt', 0.55)) this.voices.play('hurt', { volume: Math.min(1.2, 0.6 + amount / 50), delay: 0.03 });
    if (amount >= 32) this.#stunned(Math.min(0.75, amount / 80));
  }

  #explosion({ position, radius = 6 }) {
    if (!position) return;
    const distance = this.listener.distanceTo(position), size = Math.min(1.3, 0.8 + radius / 20);
    const near = clamp01(1 - (distance - 16) / 40), far = clamp01((distance - 10) / 30);
    if (near > 0.02) this.voices.play('blast.near', { position, volume: near * size, travel: true });
    if (far > 0.02) this.voices.play('blast.far', { position, volume: far * size, travel: true });
    if (distance < 45) this.voices.play('debris', { position, delay: 0.5, travel: true });
    const arrival = distance / 343;
    this.mixer.duck('music', 0.3, 0.7, 0.9, 0.012, arrival);
    this.mixer.duck('ambience', 0.15, 0.9, 1.1, 0.012, arrival);
    this.mixer.duck('voices', 0.5, 0.3, 0.4, 0.012, arrival);
    const blast = clamp01(1.25 - distance / (radius * 1.7));
    if (blast > 0.08) this.#stunned(blast);
  }

  /** Ringing ears: a thin tone, a dull world, both fading over a few seconds. */
  #stunned(strength) {
    if (this.stun < 0.05) this.stunFrom = this.context.currentTime + 0.16;
    this.stun = Math.max(this.stun, strength);
    if (strength < 0.25 || !this.#ready('ringing', 1.5)) return;
    const { context, mixer } = this, now = context.currentTime, length = 1.2 + 1.8 * strength;
    const level = context.createGain();
    level.gain.setValueAtTime(0, now);
    level.gain.linearRampToValueAtTime(0.02 + 0.035 * strength, now + 0.12);
    level.gain.setTargetAtTime(0, now + 0.35, length / 5);
    level.connect(mixer.buses.interface);
    // Two close tones beat slowly, which is less synthetic than one.
    for (const frequency of [4180, 4197, 6240]) {
      const tone = context.createOscillator(), trim = context.createGain();
      tone.frequency.value = frequency; trim.gain.value = frequency > 5000 ? 0.25 : 0.5;
      tone.connect(trim).connect(level); tone.start(now); tone.stop(now + length + 1);
      tone.onended = () => { trim.disconnect(); if (frequency > 5000) level.disconnect(); };
    }
  }
}
