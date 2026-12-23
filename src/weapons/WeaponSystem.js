/**
 * Weapons: input, firing, ammunition, reloads, switching, grenades and melee.
 *
 * The first-person picture lives in Viewmodel.js, bullets in Ballistics.js and numbers in definitions.js.
 * This class is a small state machine. `action` names what the hands are busy with:
 *   null (ready), 'draw', 'holster', 'reload', 'cycle', 'grenade', 'melee', 'inspect'
 *
 * For captures: `debugPose('hip' | 'ads' | 'sprint' | 'tactical' | 'reload:0.4' | 'reloadEmpty:0.6' | 'cycle:0.4' | 'inspect:0.5' | ...)`
 * freezes the view model in that pose, `debugPose(null)` releases it, and `debugFire()` fires one shot.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { Ballistics, scatter } from './Ballistics.js';
import { clipSeconds, findClip } from './clips.js';
import { GRENADE, LOADOUT, MAX_SLOTS, MELEE, MODES, SMOKE, WEAPONS } from './definitions.js';
import { Grenades } from './Grenades.js';
import { approach, clamp01, lerp } from './motion.js';
import { Viewmodel } from './Viewmodel.js';

const log = createLogger('weapons');
const DEG = Math.PI / 180;
const TRIGGER_BUFFER = 0.18; // A click this long before the gun is ready still fires.
const FOCUS_RATE = 8;
const CASING_LENGTH = { rifle: 0.036, pistol: 0.016, shell: 0.050 };

const _origin = new THREE.Vector3(), _aim = new THREE.Vector3(), _dir = new THREE.Vector3(), _end = new THREE.Vector3(), _muzzle = new THREE.Vector3(), _tip = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();

/** A carried weapon: its definition plus everything that changes. Read by the HUD and the player. */
class Carried {
  constructor(definition) {
    this.definition = definition;
    this.id = definition.id; this.name = definition.name; this.kind = definition.kind;
    this.magazine = definition.magazine; this.zoom = definition.zoom; this.mobility = definition.mobility;
    this.spread = definition.spread.hip; this.reloading = false; this.modeIndex = 0; this.drawnBefore = false;
    this.fill();
  }

  get mode() { return this.definition.modes[this.modeIndex]; }
  fill() { this.ammo = this.magazine; this.reserve = this.definition.reserve; this.chamberEmpty = false; }
}

export default class WeaponSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.view = new Viewmodel(ctx);
    this.ballistics = new Ballistics(ctx);
    this.grenadesInFlight = new Grenades(ctx);
    this.slots = LOADOUT.map((id) => new Carried(WEAPONS[id]));
    this.index = 0;
    this.grenades = GRENADE.count; this.smokes = SMOKE.count;
    /** What the throw under way throws: `grenade` or `smoke`, which are also the names of the inputs. */
    this.throwing = 'grenade';
    this.action = null;
    this.ads = 0; this.adsWanted = false; this.adsToggled = false;
    this.bloom = 0; this.shotIndex = 0; this.sinceShot = 9; this.nextShot = 0; this.triggerAge = 9; this.burstLeft = 0; this.needsRelease = false;
    this.sprintLock = 0; this.clock = 0; this.lastSlot = 1; this.pending = null; this.focus = 20; this.focusTimer = 0;
    this.state = { ads: 0, sprint: false, tactical: false, climbing: false, velocity: null, yaw: 0, pitch: 0, grounded: true, stance: 'stand', phase: null, headBob: 1 };
    this.pose = null; this.ready = false;
  }

  get current() { return this.slots[this.index] ?? null; }

  async init() {
    const { events } = this.ctx;
    await this.view.load(WEAPONS);
    for (const [kind, model] of Object.entries(this.view.grenades)) this.grenadesInFlight.build(kind, model);
    events.on('player:land', ({ speed = 4 }) => this.view.land(speed));
    events.on('player:jump', () => this.view.jump());
    events.on('player:died', () => { this.#interrupt(); this.ads = 0; });
    events.on('player:respawned', () => this.reset());
    this.ready = true;
    this.reset();
    log.info(`${Object.keys(WEAPONS).length} weapons ready`);
  }

  // ---------------------------------------------------------------- public API

  /** Add a weapon, or refill it when it is already carried. With full slots it replaces the one in hand. */
  give(id) {
    const definition = WEAPONS[id];
    if (!definition || !this.view.guns.has(id)) { log.warn(`no weapon called ${id}`); return false; }
    const owned = this.slots.findIndex((s) => s.id === id);
    if (owned >= 0) { this.slots[owned].fill(); this.select(owned); return true; }
    this.#interrupt();
    const carried = new Carried(definition);
    if (this.slots.length < MAX_SLOTS) this.slots.push(carried); else this.slots[this.index] = carried;
    this.#equip(this.slots.indexOf(carried), true);
    return true;
  }

  /** Full magazines, reserves and grenades. */
  refill() { for (const slot of this.slots) slot.fill(); this.grenades = Math.max(this.grenades, GRENADE.count); this.smokes = Math.max(this.smokes, SMOKE.count); this.view.boltHeld = 0; }

  /** Equip a whole checkpoint inventory in one operation. With no arguments, start fresh. */
  reset(ids = LOADOUT, selected = 0) {
    this.#interrupt();
    const available = (id) => WEAPONS[id] && (!this.ready || this.view.guns.has(id));
    const carried = [...new Set(ids)].filter(available).slice(0, MAX_SLOTS);
    if (!carried.length) carried.push(...Object.keys(WEAPONS).filter(available).slice(0, LOADOUT.length));
    this.slots = carried.map((id) => new Carried(WEAPONS[id]));
    this.index = Math.max(0, carried.indexOf(ids[selected]));
    this.lastSlot = this.index === 0 && this.slots.length > 1 ? 1 : 0;
    this.grenades = GRENADE.count; this.smokes = SMOKE.count; this.grenadesInFlight.clear();
    this.pose = null; this.view.frozen = false;
    this.adsWanted = this.adsToggled = this.needsRelease = false;
    this.ads = this.sprintLock = this.bloom = this.shotIndex = 0;
    this.triggerAge = this.sinceShot = 9;
    if (this.ready && this.current) this.#equip(this.index, true);
  }

  /** World position that lines up on screen with the muzzle of the first-person gun. */
  muzzleWorld(target) {
    const { player } = this.ctx;
    if (player?.thirdPerson && player.body.active) return player.body.muzzle(target);
    return this.#toWorld(this.view.muzzleView(target));
  }

  /** @returns {boolean} true when the cloud of a smoke grenade hides `b` from `a` */
  smokeBetween(a, b) { return this.grenadesInFlight.screens.blocks(a, b); }

  /** Change to a slot by index. */
  select(index) {
    if (index === this.index || !this.slots[index] || this.action === 'holster' || this.action === 'grenade') return;
    this.#interrupt();
    this.pending = index;
    this.#start('holster', 'holster', () => {}, () => this.#equip(this.pending));
  }

  // ---------------------------------------------------------------- debug

  /** Freeze a pose for captures. See the note at the top of the file. */
  debugPose(pose, weapon = null) {
    const { view } = this;
    if (weapon) {
      if (!this.slots.some((s) => s.id === weapon)) this.slots[this.index] = new Carried(WEAPONS[weapon]);
      this.#equip(this.slots.findIndex((s) => s.id === weapon), false);
    }
    this.#interrupt(); view.frozen = false; this.pose = pose;
    if (!pose) return;
    const [name, at] = pose.split(':');
    this.ads = name === 'ads' ? 1 : 0; view.sprint = name === 'sprint' || name === 'tactical' ? 1 : 0;
    view.tactical = name === 'tactical' ? 1 : 0;
    view.clip = null; view.boltHeld = name === 'reloadEmpty' && this.current.kind === 'pistol' ? 1 : 0;
    for (const spring of [view.lag, view.sway, view.kickMove, view.kickTurn, view.rattle, view.offset, view.turn]) spring.snap(0, 0, 0);
    if (at !== undefined) {
      const clip = findClip(this.current.definition.clip, name);
      if (clip) view.scrub(clip, Number(at)); else log.warn(`no clip called ${name}`);
    }
  }

  /** Fire one shot now, for captures. */
  debugFire() { this.pose = null; this.#fire(this.current); }

  // ---------------------------------------------------------------- frame

  fixedUpdate(step) { this.grenadesInFlight.fixedUpdate(step); }

  update(dt) {
    if (!this.ready || !this.current) return;
    const { player, input } = this.ctx;
    this.clock += dt; this.sinceShot += dt; this.triggerAge += dt;
    const live = !this.pose && (player?.alive ?? true) && !this.ctx.freeCamera;
    if (live && dt > 0) this.#control(dt, input, player);
    this.#recover(dt, player);
    // The lens blur belongs to a gun in front of the eye.
    this.ctx.render?.setAds?.(player?.thirdPerson ? 0 : this.ads, this.#focusDistance(dt));
    if (player) player.ads = this.ads;
  }

  /** The camera has moved for this frame by now, so the gun can follow it without a frame of delay. */
  lateUpdate(dt) {
    if (!this.ready || !this.current) return;
    const { player, camera, settings } = this.ctx, { state, view } = this;
    state.ads = this.ads;
    state.sprint = this.pose ? this.pose === 'sprint' || this.pose === 'tactical'
      : !!player?.sprinting && !this.action && this.ads < 0.1 && this.triggerAge >= TRIGGER_BUFFER && this.sinceShot > 0.15;
    state.tactical = state.sprint && (this.pose ? this.pose === 'tactical' : !!player?.tactical);
    state.climbing = !this.pose && !!(player?.mantling || player?.climbing);
    state.velocity = player?.velocity ?? null;
    state.yaw = player?.yaw ?? camera.rotation.y; state.pitch = player?.pitch ?? camera.rotation.x;
    state.grounded = player?.grounded ?? true; state.stance = player?.stance ?? 'stand';
    // The motor counts steps. The weapon sways through one full cycle per stride.
    state.phase = player?.motion ? player.motion.phase * Math.PI : null;
    state.headBob = settings.get('headBob') ?? 1;
    view.triggerDown = !this.pose && this.ctx.input.down('fire') && !this.action;
    view.rig.visible = (player?.alive ?? true) && !player?.thirdPerson;
    view.update(dt, state);
    if (view.clipDone && this.onDone) { const done = this.onDone; this.onDone = null; this.action = null; done(); }
  }

  #control(dt, input, player) {
    const gun = this.current, d = gun.definition;
    // Aim.
    if (this.ctx.settings.get('toggleAds')) { if (input.pressed('ads')) this.adsToggled = !this.adsToggled; } else this.adsToggled = input.down('ads');
    const blocked = ['reload', 'draw', 'holster', 'grenade', 'melee', 'inspect'].includes(this.action) || player?.mantling || player?.climbing;
    if (this.adsToggled && this.action === 'inspect') this.#interrupt();
    const wants = this.adsToggled && !blocked;
    if (wants !== this.adsWanted) { this.adsWanted = wants; this.ctx.events.emit('weapon:ads', { weapon: gun, active: wants }); }
    this.ads = clamp01(this.ads + (wants ? dt / d.timing.ads : -dt / (d.timing.ads * 0.85)));
    if (input.pressed('fire')) {
      if (this.action === 'inspect') this.#interrupt();
      // A brief click must survive lowering the rifle from a sprint, even on release.
      this.triggerAge = -this.sprintLock;
      // A new pull never inherits overdue automatic shots from the previous burst.
      this.nextShot = Math.max(this.nextShot, this.clock);
    }
    if (player?.sprinting && this.triggerAge >= TRIGGER_BUFFER && !input.down('fire')) this.sprintLock = d.timing.sprintOut;
    else this.sprintLock = Math.max(0, this.sprintLock - dt);
    if (!input.down('fire')) this.needsRelease = false;
    if (input.pressed('reload')) this.reload();
    if (input.pressed('melee')) this.#melee();
    for (const kind of ['grenade', 'smoke']) if (input.pressed(kind)) this.#raiseGrenade(kind);
    if (input.pressed('inspect') && !this.action) this.#start('inspect', 'inspect');
    if (input.pressed('firemode') && !this.action && d.modes.length > 1) {
      gun.modeIndex = (gun.modeIndex + 1) % d.modes.length; this.burstLeft = 0;
      this.ctx.events.emit('weapon:firemode', { weapon: gun, mode: gun.mode });
    }
    for (let i = 0; i < MAX_SLOTS; i += 1) if (input.pressed(`weapon${i + 1}`)) this.select(i);
    if (input.pressed('swap')) this.select(this.slots[this.lastSlot] && this.lastSlot !== this.index ? this.lastSlot : (this.index + 1) % this.slots.length);
    if (input.wheel && this.slots.length > 1) this.select((this.index + Math.sign(input.wheel) + this.slots.length) % this.slots.length);
    if (this.action === 'grenade') this.#cook(dt, input);
    if (player?.mantling || player?.climbing) this.burstLeft = 0;
    else this.#trigger(gun, input, dt);
  }

  // ---------------------------------------------------------------- firing

  #trigger(gun, input, dt) {
    const { mode } = gun, held = input.down('fire'), limit = MODES[mode];
    const wants = this.burstLeft > 0 || (limit === Infinity ? held || this.triggerAge < TRIGGER_BUFFER : this.triggerAge < TRIGGER_BUFFER);
    if (!wants) return;
    // Shells are loaded one at a time, so firing stops the loading.
    if (this.action === 'reload' && gun.kind === 'shotgun' && this.triggerAge < TRIGGER_BUFFER) { this.stopLoading = true; return; }
    if (this.action || this.sprintLock > 1e-6) return;
    if (gun.ammo <= 0) {
      if (this.triggerAge < TRIGGER_BUFFER || held) this.#dry(gun);
      return;
    }
    const interval = 60 / gun.definition.rpm;
    if (this.clock < this.nextShot) return;
    if (this.clock - this.nextShot > dt + 1e-6) this.nextShot = this.clock;
    // Several shots may fall into one slow frame. Keep the rate of fire exact.
    let guard = 4;
    while (this.clock >= this.nextShot && gun.ammo > 0 && guard > 0) {
      this.#fire(gun); this.nextShot += interval; guard -= 1; this.triggerAge = 9;
      if (limit === 3) { this.burstLeft = this.burstLeft > 0 ? this.burstLeft - 1 : 2; if (this.burstLeft === 0) { this.nextShot += interval * 1.6; break; } } else if (limit !== Infinity) break;
    }
    if (gun.ammo <= 0) this.burstLeft = 0;
  }

  #dry(gun) {
    if (this.needsRelease) return;
    this.needsRelease = true; this.triggerAge = 9; this.burstLeft = 0;
    this.ctx.events.emit('weapon:empty', { weapon: gun });
    if (gun.reserve > 0) this.reload();
  }

  #fire(gun) {
    const { ctx, view } = this, d = gun.definition, { camera, player, fx, render, events } = ctx;
    gun.ammo -= 1; gun.chamberEmpty = gun.ammo === 0;
    camera.updateMatrixWorld();
    const body = player?.thirdPerson && player.body.active ? player.body : null;
    body?.shoulder();
    this.#sightLine();
    const hits = [], pellets = d.pellets ?? 1, spread = gun.spread;
    this.muzzleWorld(_muzzle);
    for (let i = 0; i < pellets; i += 1) {
      scatter(_aim, spread, _dir);
      this.ballistics.trace(_origin, _dir, d, hits, _end);
      // Not every round is a tracer, but the starting gun shows most of them so that fire reads well.
      if (pellets === 1 || i % 3 === 0) if (_muzzle.distanceTo(_end) > 3) fx?.tracer?.(_muzzle, _end);
    }
    if (body) {
      fx?.muzzle?.({ position: body.muzzle(_tip), direction: body.barrel(_v), view: false, scale: d.flash });
      body.fire(d.flash);
    } else if (!player?.thirdPerson) {
      view.muzzleView(_tip); view.directionView([0, 0, -1], _v);
      // Aimed, a full flash would hide the target and flood the blurred sight.
      fx?.muzzle?.({ position: _tip, direction: _v, view: true, scale: d.flash * lerp(1, 0.45, this.ads) });
    }
    if (!fx) render?.addLight?.(_muzzle, 0xffb870, 26 * d.flash, 0.05); // fx lights its own flashes.
    if (d.modes[0] !== 'bolt' && d.modes[0] !== 'pump') this.#eject(d);

    // Learnable recoil: the pattern index grows with the burst and falls back after a pause.
    const { pattern, loop, jitter, hip, kick } = d.recoil;
    const step = this.shotIndex < pattern.length ? this.shotIndex : loop + ((this.shotIndex - loop) % Math.max(1, pattern.length - loop));
    const [up, side] = pattern[step];
    const stance = player?.stance === 'crouch' ? 0.85 : 1, aim = lerp(hip, 1, this.ads) * stance;
    player?.addRecoil?.((up + (Math.random() - 0.5) * jitter) * aim * DEG, -(side + (Math.random() - 0.5) * jitter) * aim * DEG);
    player?.addShake?.(lerp(0.05, 0.028, this.ads) * d.flash, 0.10);
    view.kick(kick, lerp(1, 0.72, this.ads) * (0.92 + Math.random() * 0.16), side >= 0 ? 1 : -1);
    this.shotIndex += 1; this.sinceShot = 0;
    const { bloom, bloomAds, bloomMax } = d.spread;
    this.bloom = Math.min(bloomMax, this.bloom + lerp(bloom, bloomAds, this.ads));
    if (gun.ammo === 0 && d.locksOpen) view.boltHeld = 0.88;
    events.emit('weapon:fired', { weapon: gun, origin: _origin.clone(), direction: _aim.clone(), hits, suppressed: false });

    if (d.modes[0] === 'pump' || d.modes[0] === 'bolt') {
      if (gun.ammo > 0) this.#start('cycle', 'cycle', (name) => { if (name === 'eject') this.#eject(d); else this.#phase(name); });
    }
  }

  /** Where shots, throws and strikes start (`_origin`) and go (`_aim`): the eye, toward the crosshair. */
  #sightLine() {
    const { camera, player } = this.ctx;
    if (player?.thirdPerson) { player.aimLine(_origin, _aim); return; }
    _origin.setFromMatrixPosition(camera.matrixWorld);
    _aim.set(0, 0, -1).transformDirection(camera.matrixWorld);
  }

  #eject(d) {
    const { view, ctx } = this, { player } = ctx, outside = !!player?.thirdPerson;
    if (outside && !player.body.active) return;
    const gun = outside ? player.body : null;
    if (gun) gun.point(d.ejection, _tip); else view.pointView(d.ejection, _tip);
    const [x, y, z] = d.ejectVelocity, wobble = () => 0.85 + Math.random() * 0.3;
    (gun ? gun.direction([x, y, z], _v) : view.directionView([x, y, z], _v)).multiplyScalar(Math.hypot(x, y, z)).multiply(_w.set(wobble(), wobble(), wobble()));
    ctx.fx?.casing?.({ position: _tip, velocity: _v, view: !outside, length: CASING_LENGTH[d.casing] });
  }

  #recover(dt, player) {
    const gun = this.current, s = gun.definition.spread;
    if (this.sinceShot > 0.16) this.bloom = approach(this.bloom, 0, s.recover, Math.min(dt, this.sinceShot - 0.16));
    // Count only whole pattern steps crossed this frame. Rounding the index every
    // update would reset recoil twice as fast on a 120 Hz display as on a 60 Hz one.
    if (this.shotIndex && this.sinceShot > 0.32) {
      const elapsed = this.sinceShot - 0.32;
      const recovered = Math.floor(elapsed * 26) - Math.floor(Math.max(0, elapsed - dt) * 26);
      this.shotIndex = Math.max(0, this.shotIndex - recovered);
    }
    const speed = player?.velocity ? Math.hypot(player.velocity.x, player.velocity.z) : 0;
    const stance = player?.stance === 'crouch' ? s.crouch : 1, air = player && player.grounded === false ? s.jump : 0;
    const hip = s.hip * stance + s.move * clamp01(speed / 6) + air;
    const aimed = s.ads + (s.move * 0.05) * clamp01(speed / 6) + air * 0.5;
    gun.spread = lerp(hip, aimed, clamp01(this.ads * 1.15 - 0.15)) + this.bloom;
  }

  /** Distance to what the player looks at, for the depth of field while aiming. Checked a few times per second. */
  #focusDistance(dt) {
    this.focusTimer -= dt;
    if (this.ads > 0.05 && this.focusTimer <= 0) {
      this.focusTimer = 1 / FOCUS_RATE;
      const { camera, physics } = this.ctx;
      _w.set(0, 0, -1).transformDirection(camera.matrixWorld);
      this.focusTarget = physics?.raycast?.(_v.setFromMatrixPosition(camera.matrixWorld), _w, 120)?.distance ?? 60;
    }
    this.focus = approach(this.focus, this.focusTarget ?? 20, 9, dt);
    return this.focus;
  }

  // ---------------------------------------------------------------- hands

  /** Start a clip as the current action. */
  #start(action, name, onEvent = null, onDone = () => {}) {
    const d = this.current.definition, clip = findClip(d.clip, name);
    this.action = action; this.onDone = onDone;
    if (!clip) { this.view.clipDone = true; return; }
    this.view.play(clip, clipSeconds(d.timing, name), onEvent ?? ((event) => this.#phase(event)));
  }

  #interrupt() {
    if (this.current) this.current.reloading = false;
    this.action = null; this.onDone = null; this.stopLoading = false; this.burstLeft = 0;
    this.view.stop();
  }

  #phase(phase) {
    const gun = this.current;
    this.ctx.events.emit('weapon:reload', { weapon: gun, phase, empty: this.reloadEmpty ?? false, action: this.action });
  }

  #equip(index, first = false) {
    if (index !== this.index) this.lastSlot = this.index;
    this.index = index; this.pending = null;
    const gun = this.current;
    this.view.equip(gun.id, this.slots); this.view.boltHeld = gun.ammo === 0 && gun.definition.locksOpen ? 0.88 : 0;
    this.bloom = 0; this.shotIndex = 0; this.ads = 0; this.nextShot = this.clock;
    this.ctx.events.emit('weapon:switch', { weapon: gun });
    const name = (first || !gun.drawnBefore) && gun.ammo > 0 && findClip(gun.definition.clip, 'firstDraw') ? 'firstDraw' : 'draw';
    gun.drawnBefore = true;
    this.#start('draw', name);
  }

  /** Begin a reload if it makes sense. */
  reload() {
    const gun = this.current;
    if (this.action && this.action !== 'inspect') return;
    if (gun.reserve <= 0 || gun.ammo >= gun.magazine + (gun.ammo > 0 && gun.kind !== 'shotgun' ? 1 : 0)) return;
    this.#interrupt();
    this.reloadEmpty = gun.ammo === 0; gun.reloading = true;
    if (gun.kind === 'shotgun') { this.#loadShells(gun); return; }
    let loaded = false;
    this.#start('reload', this.reloadEmpty ? 'reloadEmpty' : 'reload', (phase) => {
      // Rounds count as soon as the magazine locks in, so a cancelled finish still keeps them.
      if (phase === 'magin' && !loaded) {
        loaded = true;
        const room = gun.magazine + (this.reloadEmpty ? 0 : 1) - gun.ammo, moved = Math.min(room, gun.reserve);
        gun.ammo += moved; gun.reserve -= moved;
      }
      if (phase === 'charge') this.view.boltHeld = 0;
      this.#phase(phase);
    }, () => { gun.reloading = false; this.view.boltHeld = 0; });
  }

  /** Shell by shell: start, one clip per shell, then an ending that also pumps when the gun was empty. */
  #loadShells(gun) {
    this.stopLoading = false;
    const finish = () => this.#start('reload', this.reloadEmpty ? 'shellEndEmpty' : 'shellEnd', null, () => {
      gun.reloading = false;
      // Closing and pumping take longer than the ordinary trigger buffer.
      if (this.stopLoading) this.triggerAge = 0;
      this.stopLoading = false;
    });
    const next = () => {
      if ((this.stopLoading && gun.ammo > 0) || gun.ammo >= gun.magazine || gun.reserve <= 0) { finish(); return; }
      this.#start('reload', 'shell', (phase) => {
        if (phase === 'magin' && gun.ammo < gun.magazine && gun.reserve > 0) { gun.ammo += 1; gun.reserve -= 1; }
        this.#phase(phase);
      }, next);
    };
    this.#start('reload', 'shellStart', null, next);
  }

  // ---------------------------------------------------------------- grenade and melee

  /** @param {'grenade'|'smoke'} kind */
  #raiseGrenade(kind) {
    if ((kind === 'smoke' ? this.smokes : this.grenades) <= 0 || (this.action && !['inspect', 'reload'].includes(this.action))) return;
    this.#interrupt();
    this.throwing = kind; this.view.holdGrenade?.(kind === 'smoke' ? 'smoke' : 'frag');
    this.fuse = kind === 'smoke' ? SMOKE.fuse : GRENADE.fuse; this.pinned = true; this.thrown = false;
    this.#start('grenade', 'grenade', (event) => {
      if (event === 'pin') { this.pinned = false; this.ctx.audio?.play?.('grenade_pin', { volume: 0.8 }); }
      if (event === 'throw') this.#throwGrenade();
    });
    this.view.holding = true;
  }

  /** Holding the key cooks a frag grenade: the fuse burns after the pin is out. A smoke grenade only waits. */
  #cook(dt, input) {
    if (this.thrown) return;
    if (!this.pinned && this.throwing === 'grenade') this.fuse -= dt;
    if (!input.down(this.throwing)) this.view.holding = false;
    if (this.fuse <= 0) {
      this.thrown = true; this.grenades -= 1; this.#interrupt();
      this.grenadesInFlight.explodeAt(this.ctx.player?.eye ?? this.ctx.camera.position);
    }
  }

  #throwGrenade() {
    const { camera, player } = this.ctx;
    this.thrown = true;
    const smoke = this.throwing === 'smoke';
    if (smoke) this.smokes -= 1; else this.grenades -= 1;
    this.#sightLine();
    _tip.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(-0.12).add(_origin).addScaledVector(_aim, 0.35);
    // Never start inside a wall that the player leans on.
    const wall = this.ctx.physics?.raycast?.(_origin, _aim, 0.6);
    if (wall) _tip.copy(_origin).addScaledVector(_aim, Math.max(0, wall.distance - 0.12));
    _v.copy(_aim).multiplyScalar(GRENADE.speed); _v.y += GRENADE.lift;
    if (player?.velocity) _v.addScaledVector(player.velocity, 0.45);
    this.grenadesInFlight.throw(_tip, _v, this.fuse, smoke ? 'smoke' : 'frag');
  }

  #melee() {
    if (this.action && !['inspect', 'reload', 'cycle'].includes(this.action)) return;
    this.#interrupt();
    this.#start('melee', 'melee', () => this.#strike());
    this.ctx.events.emit('weapon:melee', { weapon: this.current });
  }

  #strike() {
    const { camera, physics, player, events } = this.ctx;
    this.#sightLine();
    let best = null;
    // A small fan of rays forgives imprecise aim, enemies first.
    for (const [x, y] of [[0, 0], [0.14, 0], [-0.14, 0], [0, -0.2], [0.26, -0.05], [-0.26, -0.05]]) {
      _dir.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(x).add(_aim).addScaledVector(_w.setFromMatrixColumn(camera.matrixWorld, 1), y).normalize();
      const hit = physics?.raycast?.(_origin, _dir, MELEE.range);
      if (hit?.kind === 'enemy') { best = hit; break; }
      if (hit && !best) best = hit;
    }
    player?.addShake?.(best ? 0.16 : 0.05, 0.16);
    if (!best) return;
    if (best.kind === 'enemy') best.ref?.hit?.({ damage: MELEE.damage, point: best.point, direction: _aim.clone(), bone: best.bone, source: 'player', weapon: 'melee' });
    else if (best.kind === 'prop') physics.applyImpulse?.(best, _w.copy(_aim).multiplyScalar(MELEE.impulse));
    this.view.kickMove.impulse(0, 0, 1.6);
    events.emit('weapon:melee', { weapon: this.current, hit: best });
  }

  /** From first-person space to the world, keeping the place on the screen although the two cameras differ. */
  #toWorld(point) {
    const { camera, viewCamera } = this.ctx;
    point.z *= Math.tan((viewCamera.fov * DEG) / 2) / Math.tan((camera.fov * DEG) / 2);
    return point.applyMatrix4(camera.matrixWorld);
  }
}
