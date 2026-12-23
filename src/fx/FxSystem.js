/**
 * Visual effects: particles, decals, debris, tracers, explosions and the air itself.
 *
 * Draw calls: 1 for all particles in the world, 1 for those in front of the gun, 1 for decals, up to 3 for
 * chips and casings, 1 for dust motes and 1 for litter. Nothing is allocated per frame.
 *
 * Public API (see docs/CONTRACT.md): impact, muzzle, tracer, casing, explosion, blood, smoke, and
 * `debug(name, position, normal)` for captures. `clear()` removes everything, for a restart.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { GROUP, SUN_COLOR, SUN_DIRECTION, SURFACES } from '../shared/constants.js';
import { loadDecals, loadFlipbooks } from './atlas.js';
import { Atmosphere } from './Atmosphere.js';
import { Debris, viewToWorld } from './Debris.js';
import { Decals } from './Decals.js';
import * as effects from './effects.js';
import { impact, SURFACE_FX } from './impacts.js';
import { ParticlePool } from './ParticlePool.js';

const log = createLogger('fx');
/** Size of the cloud of a smoke grenade in metres, and seconds until it is full. Matches SMOKE in weapons/definitions.js. */
const SMOKE_RADIUS = 3.4, SMOKE_FILL = 2.2;
const RAY = { mask: GROUP.STATIC | GROUP.PROP, exclude: null };
const DOWN = new THREE.Vector3(0, -1, 0), FLAT = new THREE.Vector3();
const _p = new THREE.Vector3(), _v = new THREE.Vector3();

export default class FxSystem {
  constructor(ctx) {
    this.ctx = ctx;
    /** Metres per second. Smoke, litter and motes share it. */
    this.wind = new THREE.Vector3(0.75, 0, 0.42);
    this.eye = new THREE.Vector3(); this.forward = new THREE.Vector3(0, 0, -1);
    this.origin = new THREE.Vector3(); this.ahead = new THREE.Vector3(0, 0, -1);
    this.time = 0;
    this.smokes = [];
    /** Shots fired in a row, for the smoke after a burst. */
    this.heat = 0; this.sinceShot = 9; this.muzzleAt = new THREE.Vector3(); this.muzzleInView = true;
  }

  async init() {
    const { assets, settings, scene, viewScene, events } = this.ctx;
    this.density = settings.gfx.particles;
    const [atlas, decals] = await Promise.all([loadFlipbooks(assets, this.density < 1), loadDecals(assets)]);
    this.pool = new ParticlePool(atlas, Math.round(2600 * Math.max(this.density, 0.5)));
    this.viewPool = new ParticlePool(atlas, 160);
    this.decals = new Decals(this.ctx, decals, Math.round(260 * Math.max(this.density, 0.5)));
    this.debris = new Debris(this.ctx, Math.round(280 * this.density), Math.round(48 * Math.max(this.density, 0.6)));
    scene.add(this.pool.mesh, this.decals.mesh, this.debris.chips.mesh, this.debris.cases.mesh);
    viewScene.add(this.viewPool.mesh, this.debris.near.mesh);
    this.atmosphere = new Atmosphere(this);

    events.on('weapon:fired', ({ hits }) => { if (hits) for (const hit of hits) if (hit && hit.kind !== 'enemy' && hit.surface !== 'flesh') this.impact(hit); });
    events.on('enemy:fired', ({ enemy, origin, direction, end }) => this.#enemyShot(enemy, origin, direction, end));
    events.on('enemy:hit', (hit) => this.blood(hit));
    events.on('explosion', ({ position, radius }) => this.explosion(position, radius));
    events.on('grenade:smoke', ({ position, seconds }) => this.smoke(position, seconds));
    events.on('settings:changed', ({ key }) => { if (key === 'quality') this.density = settings.gfx.particles; });
    events.on('engine:ready', () => this.atmosphere.placeEmitters());
    log.info(`ready: ${Object.keys(atlas.books).length} flipbooks`);
  }

  /** Amount of detail for an effect at a point: 1 nearby, less far away or on weak machines, 0 out of range. */
  detail(point) {
    const away = this.eye.distanceTo(point);
    return away > 110 ? 0 : this.density * Math.min(1, Math.max(0.3, 1.25 - away / 45));
  }

  /** Ray against the level and props. Returns null when there is no physics system. */
  ray(origin, direction, distance, options = RAY) { return this.ctx.physics?.raycast?.(origin, direction, distance, options) ?? null; }

  light(position, color, intensity, seconds) { this.ctx.render?.addLight?.(position, color, intensity, seconds); }

  /** Height of the ground under a point on a wall, where chips and sparks land. */
  groundBelow(point, normal) {
    if (normal.y > 0.7) return point.y;
    const hit = this.ray(_p.copy(point).addScaledVector(normal, 0.35), DOWN, 8);
    return hit ? hit.point.y : -1e6;
  }

  /** Linear colour of the dust of a surface. */
  dustOf(surface) { return (SURFACE_FX[surface] ?? SURFACE_FX.concrete).dust; }

  /** @param {{point: THREE.Vector3, normal: THREE.Vector3, surface: string, direction?: THREE.Vector3}} hit */
  impact(hit) {
    if (!hit?.point || !hit.normal || hit.normal.lengthSq() < 0.5) return;
    if (hit.surface === 'flesh') { this.blood(hit); return; }
    impact(this, hit);
  }

  /** @param {{position: THREE.Vector3, direction: THREE.Vector3, view?: boolean, scale?: number, suppressed?: boolean}} shot */
  muzzle(shot) {
    effects.muzzle(this, shot);
    if (!shot.view) return;
    this.heat = Math.min(this.heat + 1, 14); this.sinceShot = 0; this.muzzleAt.copy(shot.position);
  }

  tracer(from, to) { effects.tracer(this, from, to); }

  /** Eject a casing. `length` is in metres: 0.045 for a rifle, 0.02 for a pistol. */
  casing({ position, velocity, view = false, length = 0.045 }) { this.debris.casing(position, velocity, view, length); }

  explosion(position, radius = 6) { effects.explosion(this, position, radius); }
  blood(hit) { if (hit?.point) effects.blood(this, hit); }

  /** Smoke grenade: a thick cloud that fills up quickly and stays for `seconds`. */
  smoke(position, seconds = 12) { this.smokes.push({ at: position.clone(), ground: this.groundBelow(position, FLAT), left: seconds, due: 0, age: 0 }); }

  #enemyShot(enemy, origin, direction, end) {
    // Enemies call muzzle and tracer themselves. Here only the hit on the level is missing.
    if (!end || !origin) return;
    _v.copy(end).sub(origin);
    const length = _v.length();
    if (length < 0.1) return;
    const hit = this.ray(_p.copy(origin), _v.divideScalar(length), length + 0.4);
    if (hit) this.impact(hit);
  }

  update(dt, time) {
    const { camera } = this.ctx;
    if (!this.pool) return;
    this.time = time;
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.pool.time = this.viewPool.time = time; // Effects of this frame start now, not one frame ago.
    this.debris.update(dt);
    this.decals.update();
    this.#burst(dt);
    this.#clouds(dt);
    this.atmosphere.update(dt, time);
  }

  /** Runs after the camera has moved, so that sorting and lighting use its final position. */
  lateUpdate(dt, time) {
    if (!this.pool) return;
    const { camera, render } = this.ctx;
    camera.updateMatrixWorld();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.forward.set(0, 0, -1).transformDirection(camera.matrixWorld);
    this.pool.update(time, this.eye, this.forward);
    this.viewPool.update(time, this.origin, this.ahead);
    this.#light(camera, render);
  }

  #light(camera, render) {
    const { uniforms } = this.pool, view = this.viewPool.uniforms;
    if (render?.sun) uniforms.uSun.value.copy(render.sun.position);
    else uniforms.uSun.value.fromArray(SUN_DIRECTION);
    uniforms.uSun.value.transformDirection(camera.matrixWorldInverse);
    if (render?.sun) uniforms.uSunColor.value.copy(render.sun.color).multiplyScalar(render.sun.intensity / Math.PI);
    else uniforms.uSunColor.value.fromArray(SUN_COLOR);
    const sky = render?.lighting?.skyRadiance ?? 0.4;
    uniforms.uSky.value.setRGB(0.80 * sky, 0.98 * sky, 1.22 * sky);
    uniforms.uGround.value.copy(uniforms.uSunColor.value).multiplyScalar(0.10);
    const depth = render?.particleDepth ?? null;
    uniforms.uDepth.value = depth; uniforms.uDepthRange.value.set(camera.near, camera.far, depth ? 1 : 0);
    view.uSun.value.copy(uniforms.uSun.value); view.uSunColor.value.copy(uniforms.uSunColor.value);
    view.uSky.value.copy(uniforms.uSky.value); view.uGround.value.copy(uniforms.uGround.value);
  }

  /** Smoke curls out of the barrel shortly after a longer burst. */
  #burst(dt) {
    this.sinceShot += dt;
    if (this.sinceShot > 0.22 && this.heat >= 4) { effects.wisp(this, this.muzzleAt, true); this.heat = 0; }
    this.heat = Math.max(0, this.heat - dt * 2.5);
  }

  #clouds(dt) {
    for (let i = this.smokes.length - 1; i >= 0; i -= 1) {
      const cloud = this.smokes[i];
      cloud.left -= dt; cloud.age += dt; cloud.due -= dt;
      if (cloud.left <= 0) { this.smokes.splice(i, 1); continue; }
      while (cloud.due <= 0) {
        cloud.due += cloud.age < SMOKE_FILL ? 0.032 : 0.075;
        effects.smokeScreen(this, cloud.at, cloud.ground, SMOKE_RADIUS * Math.min(1, 0.2 + cloud.age / SMOKE_FILL));
      }
    }
  }

  /**
   * Show one effect for a capture.
   * @param {string} name a surface, or muzzle, flash, tracer, casing, explosion, blood, smoke, fire, column, wisp
   * @param {THREE.Vector3} position @param {THREE.Vector3} [normal]
   */
  debug(name, position, normal = new THREE.Vector3(0, 1, 0)) {
    if (SURFACES.includes(name) && name !== 'flesh') { this.impact({ point: position, normal, surface: name, direction: normal.clone().negate() }); return; }
    const actions = {
      muzzle: () => this.muzzle({ position, direction: normal, view: true }),
      flash: () => this.muzzle({ position, direction: normal, scale: 1.4 }),
      tracer: () => this.tracer(position, position.clone().addScaledVector(normal, 40)),
      casing: () => this.casing({ position, velocity: normal.clone().multiplyScalar(2.4), view: false }),
      nearcasing: () => this.casing({ position, velocity: normal.clone().multiplyScalar(2.4), view: true }),
      explosion: () => this.explosion(position, 6),
      blood: () => this.blood({ point: position, direction: normal }),
      smoke: () => this.smoke(position, 8),
      fire: () => this.atmosphere.add('barrel', position),
      column: () => this.atmosphere.add('column', position),
      wisp: () => effects.wisp(this, position, false),
    };
    if (actions[name]) actions[name](); else log.warn(`no effect named ${name}`);
  }

  clear() {
    if (!this.pool) return;
    this.pool.clear(); this.viewPool.clear(); this.decals.clear(); this.debris.clear(); this.smokes.length = 0;
    // Pre-fill the skyline after a restart, just as on first entry.
    for (const emitter of this.atmosphere.emitters) {
      emitter.standing = false;
      emitter.due = 0;
    }
  }
}

export { viewToWorld };
