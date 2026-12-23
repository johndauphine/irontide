/**
 * Runs the mission: menu, briefing, phases, checkpoints, death and the after-action report.
 * The content is in mission.js. Every other system is optional, so the mission also runs on placeholders.
 *
 * States: menu, playing, paused, dead, won. In harness mode without `autostart` the state is `playing` with no
 * mission, which gives the captures of other systems a live but empty level. `?phase=3` starts at a later phase.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { BRIEFING, DIFFICULTY, PHASES, QUAY, SCORE } from './mission.js';
import { Director } from './Director.js';
import { FieldEquipment } from './FieldEquipment.js';
import { paintedMetal } from './PropModel.js';
import { PilotBoat } from './PilotBoat.js';
import { ScoreKeeper } from './ScoreKeeper.js';
import { Supplies } from './Supplies.js';

const log = createLogger('mode');
const BRIEF_SECONDS = 7.5;
const WAVE_PAUSE = 10;
const REVEAL_LAST = 2;
const STRAGGLER_SECONDS = 70; // Hostiles that nobody finds for this long give up, so a stuck one never blocks the mission.
const PLACE_HEIGHT = 1.7;
const USE_RANGE = 2.35;

/** Drives a single run of Cold Harbour, including checkpoints within the mission. */
export default class GameMode {
  #v = new THREE.Vector3();

  constructor(ctx) {
    this.ctx = ctx;
    this.state = 'menu';
    this.difficulty = DIFFICULTY.regular;
    this.elapsed = 0; this.wave = 0; this.phaseIndex = -1; this.times = [];
    this.stats = new ScoreKeeper(ctx, this);
    this.director = new Director(ctx);
    this.supplies = new Supplies(ctx, this);
  }

  init() {
    const { events, params, scene, world } = this.ctx;
    if (scene && world?.art?.props && globalThis.document) {
      const paint = paintedMetal();
      this.equipment = new FieldEquipment(this.ctx, paint);
      this.boat = new PilotBoat(scene, paint);
    }
    events.on('player:died', (event) => this.#died(event));
    if (params.has('harness') && !params.has('autostart') && !params.has('menu')) { this.state = 'playing'; this.sandbox = true; }
  }

  get score() { return this.stats.score; }
  get kills() { return this.stats.kills; }

  /** Progress for the pause page. */
  get steps() {
    return PHASES.map((phase, i) => ({ title: phase.title, state: i < this.phaseIndex ? 'done' : i === this.phaseIndex ? 'now' : 'todo', time: i < this.phaseIndex ? this.times[i] : i === this.phaseIndex ? this.elapsed - this.phaseStart : 0 }));
  }

  // ---------- commands ----------

  /** Begin the mission from the start with everything reset. */
  start({ brief = true } = {}) {
    const { params, settings } = this.ctx;
    this.sandbox = false;
    this.difficulty = DIFFICULTY[params.get('difficulty') ?? settings.get('difficulty')] ?? DIFFICULTY.regular;
    this.stats.reset(); this.times = []; this.elapsed = 0; this.wave = 0; this.report = null; this.deathText = '';
    const first = THREE.MathUtils.clamp(Math.trunc(Number(params.get('phase'))) || 0, 0, PHASES.length - 1);
    this.#clean(true);
    this.ctx.player?.respawn?.();
    this.#setState('playing');
    this.briefing = brief && first === 0 && !params.has('autostart') ? BRIEF_SECONDS : 0;
    if (this.briefing) {
      const lines = BRIEFING.slice();
      if (settings.get('lighting') === 'dusk') lines[1] = 'Kestrel Sound, 19:26';
      this.ctx.ui?.brief?.(lines);
    }
    this.supplies.place();
    this.#enter(first);
  }

  restart() { this.start({ brief: false }); }

  /** Return to the start of the current phase. */
  checkpoint() {
    const saved = this.saved; if (!saved) { this.start(); return; }
    this.#clean(false);
    this.stats.restore(saved.stats); this.elapsed = saved.elapsed; this.times = saved.times.slice(); this.wave = saved.wave;
    const { player, weapons } = this.ctx;
    player?.respawn?.();
    if (saved.position) player?.teleport?.(saved.position, saved.yaw);
    // Giving guns one by one starts timed holsters. Reset the entire loadout in one operation instead.
    if (saved.weapons.length) weapons?.reset?.(saved.weapons, saved.selected);
    this.#setState('playing');
    this.supplies.place();
    this.#enter(saved.phase, true);
  }

  pause() { if (this.state === 'playing' && !this.sandbox) this.#setState('paused'); }
  resume() { if (this.state === 'paused') this.#setState('playing'); }

  /** Leave the mission and show the title. */
  quit() { this.#clean(true); this.phaseIndex = -1; this.saved = null; this.ctx.player?.respawn?.(); this.#setState('menu'); }

  // ---------- internals ----------

  #setState(state) {
    this.state = state;
    const { engine, audio, events } = this.ctx;
    engine.paused = state === 'paused';
    engine.timeScale = state === 'dead' ? 0.35 : 1;
    this.music = undefined;
    if (state === 'menu') audio?.setMusic?.(0.15);
    if (state === 'dead') audio?.setMusic?.(0.05);
    if (state === 'won') audio?.setMusic?.(0.3);
    events.emit('mode:state', { state });
  }

  /** Remove everything a run leaves behind. `loadout` also resets weapons. */
  #clean(loadout) {
    const { enemies, ui, fx, weapons, physics } = this.ctx;
    this.director.reset(); enemies?.clear?.(); fx?.clear?.(); physics?.clearDebris?.();
    if (loadout) { weapons?.reset?.(); weapons?.refill?.(); this.saved = null; }
    this.equipment?.reset();
    if (this.boat) this.boat.mesh.visible = false;
    if (this.exitView && this.ctx.freeCamera === this.exitView) this.ctx.freeCamera = null;
    this.exitView = null;
    ui?.hud?.reset?.(); ui?.brief?.(null);
    this.revealed = new Set(); this.briefing = 0; this.lastObjective = null; this.request = null;
  }

  #enter(index, again = false) {
    const phase = PHASES[index]; const { player, ui } = this.ctx;
    this.phaseIndex = index; this.phase = phase; this.phaseStart = this.elapsed;
    this.saved = again && this.saved?.phase === index ? this.saved : {
      phase: index, elapsed: this.elapsed, times: this.times.slice(), stats: this.stats.snapshot(), wave: this.wave,
      position: player?.position?.clone?.() ?? null, yaw: player?.yaw ?? 0,
      weapons: (this.ctx.weapons?.slots ?? []).map((slot) => slot?.id), selected: this.ctx.weapons?.index ?? 0,
    };
    if (index > 0 && !again) ui?.notify?.('Checkpoint reached');
    this.calm = again ? Math.min(6, phase.calm ?? 0) : phase.calm ?? 0;
    this.step = { wave: -1, pause: 2.5, held: 0, planted: false, plant: 0, flow: 0, begun: false };
    this.place = phase.place ? this.#find(phase) : null;
    if (this.equipment) {
      for (const completed of PHASES.slice(0, index)) {
        this.equipment.terminals.get(completed.place)?.show('DONE', 0, 1);
        if (completed.kind === 'plant') this.equipment.relay(false, true);
      }
    }
    if (this.place) {
      const panel = phase.kind === 'plant' ? this.equipment?.charge : this.equipment?.terminals.get(phase.place);
      this.place.target = panel?.unit.position.clone() ?? this.place.position.clone().setY(this.place.position.y + 1);
      ui?.marker?.('objective', this.#v.copy(this.place.target).setY(this.place.position.y + PLACE_HEIGHT), phase.name, 'objective', phase.letter);
    }
    for (const [who, text] of phase.radio ?? []) ui?.say?.(who, text);
    log.info(`phase ${phase.id}`);
  }

  /** Position and radius of a phase's place. Falls back to somewhere sensible in an unfinished level. */
  #find(phase) {
    const { world } = this.ctx; const found = world?.objectives?.find((o) => o.id === phase.place);
    if (found) return { position: found.position ?? found, radius: found.radius ?? 3 };
    if (phase.place === 'quay') {
      const quay = new THREE.Vector3().fromArray(QUAY);
      if (world?.playable?.(quay) ?? true) return { position: quay, radius: 4 };
    }
    const spots = world?.spawns?.enemy ?? [];
    const spot = spots[this.phaseIndex % Math.max(1, spots.length)];
    return { position: (spot?.position ?? spot ?? new THREE.Vector3()).clone().multiplyScalar(0.6).setY(0), radius: 4 };
  }

  #complete() {
    const { phase } = this;
    this.times[this.phaseIndex] = this.elapsed - this.phaseStart;
    this.stats.award(SCORE.objective, phase.title);
    this.ctx.ui?.marker?.('objective', null); this.#reveal(true);
    for (const [who, text] of phase.done ?? []) this.ctx.ui?.say?.(who, text);
    if (this.phaseIndex + 1 >= PHASES.length) { this.#win(); return; }
    this.director.queue.length = 0;
    this.#enter(this.phaseIndex + 1);
  }

  #win() {
    const s = this.stats;
    this.stats.award(Math.max(0, SCORE.parSeconds - this.elapsed) * SCORE.perSecond, 'Time bonus');
    if (!s.deaths) this.stats.award(SCORE.noDeaths, 'No deaths');
    const id = this.difficulty.id; let all = {};
    try { all = JSON.parse(localStorage.getItem('irontide.best') ?? '{}') ?? {}; } catch (error) { log.debug('no saved scores', error); }
    const best = all[id] ?? 0; const record = s.score > best;
    if (record) { all[id] = s.score; try { localStorage.setItem('irontide.best', JSON.stringify(all)); } catch (error) { log.debug('score not saved', error); } }
    this.report = { score: s.score, best, record, kills: s.kills, headshots: s.headshots, accuracy: s.accuracy, streak: s.best, damage: s.damage, deaths: s.deaths, time: this.elapsed, difficulty: this.difficulty.label, steps: PHASES.map((p, i) => ({ title: p.title, time: this.times[i] ?? 0 })) };
    this.#setState('won');
    this.director.reset(); this.ctx.enemies?.clear?.();
    // Cut to the water's edge during the existing fade. The fence and stacks hide the boat from most angles.
    if (this.boat?.mesh.visible && !this.ctx.freeCamera) {
      const x = this.place.position.x;
      this.exitView = { position: [x - 5.5, 1.83, 40.2], target: [x - 0.85, 1.53, 48.7], fov: 51, hideViewmodel: true };
      this.ctx.freeCamera = this.exitView;
      this.ctx.engine.applyFreeCamera();
    }
  }

  #died({ from, source } = {}) {
    if (this.state !== 'playing' || this.sandbox) return;
    this.stats.deaths += 1; this.stats.streak = 0;
    const killer = source?.type ? source : from?.type ? from : null;
    const at = killer?.position ?? (from?.isVector3 ? from : null);
    const foe = { rusher: 'raider' }[killer?.type] ?? killer?.type;
    const distance = at && this.ctx.player?.position ? Math.round(at.distanceTo(this.ctx.player.position)) : 0;
    const other = { barrel: 'Killed by an exploding fuel barrel.', player: 'Killed by your own grenade.', grenade: 'Killed by a grenade.', explosion: 'Killed by an explosion.' };
    this.deathText = killer ? `Killed by a ${foe}${distance > 1 ? `, ${distance} m away` : ''}.` : other[source] ?? 'Killed by the garrison.';
    this.#setState('dead');
  }

  // ---------- per frame ----------

  update(dt) {
    if (this.state === 'won' && this.boat) {
      this.step.approach += dt;
      this.boat.update(this.step.approach, this.phase.seconds, this.place.position.x);
    }
    if (this.state !== 'playing' || this.sandbox || dt <= 0) return;
    if (this.briefing > 0) {
      this.briefing -= dt;
      this.ctx.input.enabled = this.briefing <= 0;
      if (this.briefing <= 0) this.ctx.ui?.brief?.(null);
      return;
    }
    this.elapsed += dt;
    this.busy = this.supplies.update(dt);
    if (this.calm > 0) this.#calm(dt);
    else this[`_${this.phase.kind}`](dt);
    if (this.state !== 'playing') return;
    this.director.update(dt);
    if (!this.busy) this.ctx.ui?.prompt?.(this.request ?? null);
    this.request = null;
    this.#updateMusic(dt);
  }

  /** A short pause before the phase starts. Reaching its place ends the pause early. */
  #calm(dt) {
    this.calm -= dt;
    const near = this.place && this.#inside(1.6);
    this.#objective(this.phase.objective, undefined, this.living > 0 ? `Hostiles left: ${this.living}` : 'Move to the marked position');
    if (near) this.calm = 0;
  }

  get living() { return this.director.living; }

  #inside(scale = 1) {
    const p = this.ctx.player?.position ?? this.ctx.camera.position; const { position, radius } = this.place;
    return Math.abs(p.y - position.y) < 2.4 && Math.hypot(p.x - position.x, p.z - position.z) < radius * scale;
  }

  #contested() {
    const { position, radius } = this.place;
    for (const enemy of this.ctx.enemies?.list ?? []) {
      const p = enemy.position; if (enemy.alive !== false && p && Math.abs(p.y - position.y) < 2.4 && Math.hypot(p.x - position.x, p.z - position.z) < radius + 1) return true;
    }
    return false;
  }

  #objective(text, progress, detail, alert = false) {
    this.ctx.ui?.setObjective?.(text, progress, detail, alert);
    if (text !== this.lastObjective) { this.lastObjective = text; this.ctx.events.emit('mode:objective', { text, progress }); }
  }

  /** Keep hostiles coming for phases without fixed waves. */
  #reinforce(dt) {
    const { phase, step } = this;
    if (!step.begun) {
      step.begun = true;
      // The objective is already visible on the terminal, marker and HUD. Leave the centre clear.
      this.#announce(phase.defend ?? phase.objective);
      this.director.request(this.#count(phase.opening), phase.mix, { focus: this.place.position, interval: 0.9 });
    }
    step.flow += dt;
    if (step.flow < phase.flow / this.difficulty.numbers) return;
    step.flow = 0;
    if (this.director.queue.length < 3) this.director.request(1, phase.mix, { focus: this.place.position, interval: 0.9 });
  }

  #count(base) { return Math.max(1, Math.round(base * this.difficulty.numbers)); }

  #announce(title, text) {
    this.wave += 1;
    if (text) this.ctx.ui?.banner?.(title, text, { danger: true });
    this.ctx.events.emit('mode:wave', { wave: this.wave, title });
  }

  _clear(dt) {
    const { phase, step, director } = this; const left = director.remaining;
    // Surviving guards from the relay join the market attack. They do not count as their own wave.
    if (step.wave < 0 && this.place && !this.#inside(2.5)) {
      this.#objective(phase.objective, undefined, 'Move to the market checkpoint'); return;
    }
    if (step.fighting && left > 0) {
      this.#objective(phase.objective, undefined, `Hostiles left: ${left}`);
      this.#reveal(director.queue.length > 0 || left > REVEAL_LAST);
      this.#dismissStragglers(dt, left); return;
    }
    if (step.fighting) {
      step.fighting = false; this.#reveal(true);
      if (step.wave + 1 >= phase.waves.length) { this.#complete(); return; }
      this.stats.award(SCORE.wave, 'Wave cleared'); step.pause = WAVE_PAUSE;
    }
    step.pause -= dt;
    this.#objective(phase.objective, undefined, step.wave < 0 ? 'Stay alert' : `Next attack in ${Math.max(1, Math.ceil(step.pause))} s`);
    if (step.pause > 0) return;
    step.wave += 1; step.fighting = true;
    const wave = phase.waves[step.wave];
    this.#announce(wave.title, wave.text);
    director.request(this.#count(wave.count), wave.mix, { focus: this.place?.position ?? null, interval: 0.8 });
  }

  #dismissStragglers(dt, left) {
    const { step, ctx } = this;
    if (left !== step.lastLeft || left > REVEAL_LAST) { step.lastLeft = left; step.quiet = 0; return; }
    step.quiet += dt;
    if (step.quiet < STRAGGLER_SECONDS) return;
    step.quiet = STRAGGLER_SECONDS - 5;
    const eye = ctx.player?.eye ?? ctx.camera.position;
    for (const enemy of [...(ctx.enemies?.list ?? [])]) if (!ctx.world?.lineOfSight?.(eye, enemy.head ?? enemy.position)) enemy.hit?.({ damage: 1e4, point: enemy.position.clone(), bone: 'torso', source: 'cleanup' });
  }

  _hold(dt) {
    const { phase, step } = this; const inside = this.#inside(); const contested = this.#contested();
    if (!step.begun && !inside) { this.#objective(phase.objective, 0, 'Get to the marked position'); return; }
    this.#reinforce(dt);
    if (inside && !contested) step.held += dt;
    const progress = step.held / phase.seconds;
    const remaining = Math.max(0, Math.ceil(phase.seconds - step.held));
    const status = contested ? 'JAMMED' : inside ? 'LINKED' : 'PAUSED';
    this.equipment?.terminals.get(phase.place)?.show(status, remaining, progress);
    this.#objective(phase.objective, progress, contested ? 'Contested. Clear the area' : inside ? `${phase.action}, ${remaining} s left` : 'Return to the marked position', contested || !inside);
    if (progress >= 1) this.#complete();
  }

  _plant(dt) {
    const { phase, step, ctx, equipment } = this;
    const at = this.place.target;
    if (!step.planted) {
      const eye = ctx.player?.eye ?? ctx.camera.position;
      const inside = eye.distanceToSquared(at) < USE_RANGE ** 2 && (ctx.world?.lineOfSight?.(eye, at) ?? true);
      this.#objective(phase.objective, undefined, inside ? 'Set the charge' : 'Approach the front of the green cabinet');
      if (!inside) { step.plant = 0; equipment?.relay(false, false); return; }
      step.plant = ctx.input.down('use') ? step.plant + dt : Math.max(0, step.plant - dt * 3);
      equipment?.relay(step.plant > 0, false);
      if (step.plant > 0) equipment?.charge?.show('ARMING', Math.ceil(phase.plantSeconds - step.plant), step.plant / phase.plantSeconds);
      this.request = { text: 'Hold to plant the charge', progress: Math.min(1, step.plant / phase.plantSeconds) };
      if (step.plant < phase.plantSeconds) return;
      step.planted = true; this.request = null;
      equipment?.charge?.show('LIVE', phase.seconds, 1);
      ctx.audio?.play?.('ui.pickup', { position: at, volume: 0.8 });
      for (const [who, text] of phase.armed) ctx.ui?.say?.(who, text);
      return;
    }
    this.#reinforce(dt);
    // Hostiles next to the charge hold up the timer, so hiding far away does not work.
    const contested = this.#contested();
    if (!contested) step.held += dt;
    const remaining = Math.max(0, Math.ceil(phase.seconds - step.held));
    equipment?.charge?.show(contested ? 'JAMMED' : 'LIVE', remaining, 1 - step.held / phase.seconds);
    if (remaining !== step.lastTick && remaining <= 10 && remaining > 0 && !contested) {
      step.lastTick = remaining;
      ctx.audio?.play?.('ui.notify', { position: at, volume: 0.5, rate: remaining <= 3 ? 1.55 : 1.2 });
    }
    this.#objective(phase.defend, step.held / phase.seconds, contested ? 'Timer paused. Clear the relay' : `Detonation in ${remaining} s`, contested);
    if (step.held < phase.seconds) return;
    equipment?.relay(false, true);
    // FX, audio, enemies and the player's camera all react to this one event.
    ctx.events.emit('explosion', { position: at, radius: 7, damage: 160, source: 'charge' });
    ctx.physics?.explode?.(at, 7, 14);
    this.#complete();
  }

  _extract(dt) {
    const { phase, step, ctx } = this;
    // Keep the signal smoke off the firing line and out of the operator's eyes.
    if (!step.approach && (!step.smoke || this.elapsed - step.smoke > 9)) {
      step.smoke = this.elapsed;
      const marker = this.place.position.clone(); marker.x += 4.8; marker.z += 1;
      ctx.fx?.smoke?.(marker, 12);
    }
    this.#reinforce(dt);
    const inside = this.#inside();
    if (inside) step.held += dt;
    if (step.held > 0) {
      // Once called, the pilot keeps moving even when the operator has to duck out of the zone.
      step.approach = (step.approach ?? 0) + dt;
      this.boat?.update(step.approach, phase.seconds, this.place.position.x);
      if (!step.signalled && step.approach >= phase.seconds - 4) {
        step.signalled = true;
        ctx.audio?.play?.('horn', { position: this.boat?.mesh.position, volume: 0.72, rate: 1.21 });
        ctx.ui?.say?.('Pilot', 'Tidewater, we’re alongside. Cover the gate.');
      }
    }
    const detail = inside ? `Securing the quay, ${Math.max(0, Math.ceil(phase.seconds - step.held))} s left` : step.held > 0 ? 'Return to the landing point' : 'Follow the smoke to the fence';
    this.#objective(inside ? phase.hold : phase.objective, step.held / phase.seconds, detail, !inside && step.held > 0);
    if (step.held >= phase.seconds) this.#complete();
  }

  /** Mark the last hostiles, so that nobody has to search the whole depot for them. */
  #reveal(hide) {
    const { ui, enemies } = this.ctx; const list = hide ? [] : enemies?.list ?? [];
    for (const enemy of this.revealed) if (!list.includes(enemy) || enemy.alive === false) { ui?.marker?.(enemy.$mark, null); this.revealed.delete(enemy); }
    for (const enemy of list) {
      if (enemy.alive === false) continue;
      enemy.$mark ??= `foe_${this.markId = (this.markId ?? 0) + 1}`; this.revealed.add(enemy);
      this.#v.copy(enemy.position); this.#v.y += 2.15;
      ui?.marker?.(enemy.$mark, this.#v, '', 'enemy');
    }
  }

  #updateMusic(dt) {
    this.musicWait = (this.musicWait ?? 0) - dt; if (this.musicWait > 0) return;
    this.musicWait = 1;
    const target = this.calm > 0 || (this.living === 0 && !this.director.queue.length) ? 0.25 : Math.min(1, this.phase.music + this.living * 0.015);
    if (this.music !== undefined && Math.abs(this.music - target) < 0.04) return;
    this.music = target; this.ctx.audio?.setMusic?.(target);
  }
}
