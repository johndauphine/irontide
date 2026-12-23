/**
 * The large effects: muzzle flash, tracer, blood, explosion, smoke and fire. Impacts are in impacts.js.
 * All functions take the effect system first and only place particles, lights and decals.
 */
import * as THREE from 'three';
import { GRAVITY } from '../shared/constants.js';
import { viewToWorld } from './Debris.js';
import { cone, sparks } from './impacts.js';
import { MODE } from './ParticlePool.js';

const _v = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Vector3(), _world = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const random = (a, b) => a + Math.random() * (b - a);
const pick = (n) => Math.floor(Math.random() * n);

/**
 * Muzzle flash of one shot. In first person (`view`) position and direction are in the space of the
 * first-person camera and the flash is drawn with the gun.
 */
export function muzzle(fx, { position, direction, view = false, scale = 1, suppressed = false }) {
  const pool = view ? fx.viewPool : fx.pool;
  _d.copy(direction).normalize();
  const power = suppressed ? 0.25 : 1;
  // Real flashes differ from shot to shot, and some rounds hardly flash at all.
  const strength = random(0.65, 1.2) * scale, life = 0.042;

  // Gas from the slots of the flash hider, seen along the barrel.
  let p = pool.next('flash').at(_p.copy(position).addScaledVector(_d, 0.035 * strength));
  p.frame = pick(8); p.color([20, 17, 14], power); p.size = 0.15 * strength; p.grow = 0.20 * strength; p.life = life;
  p.fadeIn = 0; p.fadeOut = 0.15; p.soft = 0.03;
  pool.emit(p);
  // Two crossed views of the jet along the barrel.
  for (let i = 0; i < 2; i += 1) {
    p = pool.next('flash').at(position).move(_d);
    p.mode = MODE.AXIS; p.frame = 8 + pick(8); p.color([20, 17, 14], power * (i ? 0.6 : 1));
    p.size = (i ? 0.19 : 0.17) * strength; p.grow = p.size * 1.25; p.aspect = i ? 1 : 1.35; p.anchor = 0.68; p.life = life * random(0.7, 1.1);
    p.fadeIn = 0; p.fadeOut = 0.15; p.soft = 0.03;
    pool.emit(p);
  }
  p = pool.next('sprites').at(_p.copy(position).addScaledVector(_d, 0.05));
  p.frame = 0; p.color([2.2, 1.15, 0.42], power); p.size = 0.13 * strength; p.grow = 0.17 * strength; p.life = 0.05; p.fadeIn = 0; p.fadeOut = 0.1; p.soft = 0.2;
  pool.emit(p);

  if (!suppressed) for (let i = 2 + pick(4); i > 0; i -= 1) {
    cone(_v, _d, 0.42);
    p = pool.next('sprites').at(position).move(_v, random(5, 15));
    p.frame = 1; p.mode = MODE.STREAK; p.stretch = 0.012; p.color([20, 9.5, 3]); p.size = 0.0018; p.grow = 0.001;
    p.life = random(0.04, 0.14); p.drag = 4; p.fadeIn = 0; p.soft = 0.01;
    pool.emit(p);
  }
  // Hot gas turns to thin grey smoke in front of the barrel.
  for (let i = 0; i < 2; i += 1) {
    p = pool.next('puff').at(_p.copy(position).addScaledVector(_d, 0.05 + i * 0.12)).move(_d, random(0.8, 2.2));
    p.vy += 0.25; p.color([0.42, 0.41, 0.40]); p.opacity = random(0.14, 0.24); p.drag = 5; p.size = 0.05 * scale; p.grow = random(0.16, 0.30) * scale;
    p.ease = 0.45; p.life = random(0.35, 0.65); p.play = 0.8; p.fadeIn = 0.06; p.fadeOut = 0.1; p.soft = 0.15; p.spin = random(-1, 1);
    pool.emit(p);
  }
  _world.copy(position).addScaledVector(_d, 0.12);
  if (view) viewToWorld(_world, fx.ctx.camera, fx.ctx.viewCamera);
  fx.light(_world, 0xffa95c, 26 * strength * power, 0.055);
}

/** Thread of smoke from a hot barrel. */
export function wisp(fx, position, view) {
  const pool = view ? fx.viewPool : fx.pool;
  const p = pool.next('wisp').at(position).move(UP, 0.02);
  p.angle = 0; p.color([0.62, 0.63, 0.65]); p.opacity = 0.22; p.size = 0.10; p.grow = 0.17; p.anchor = 0.96; p.life = 2.1; p.play = 0.9;
  p.fadeIn = 0.12; p.fadeOut = 0.35; p.soft = 0.05;
  pool.emit(p);
}

/** Glowing round in flight, drawn as a short bolt that travels from the muzzle to the hit. */
export function tracer(fx, from, to) {
  _d.copy(to).sub(from);
  const distance = _d.length();
  if (distance < 3) return;
  _d.divideScalar(distance);
  const speed = 230, length = Math.min(4.2, distance * 0.35);
  for (let i = 0; i < 2; i += 1) {
    // A thin white core inside a soft orange sheath.
    const p = fx.pool.next('sprites').at(_p.copy(from).addScaledVector(_d, length * 0.5 + 0.4)).move(_d, speed);
    p.frame = 1; p.mode = MODE.STREAK; p.stretch = length / speed; p.drag = 0; p.life = Math.max(0.02, (distance - length) / speed);
    p.size = p.grow = i ? 0.030 : 0.0095; p.color(i ? [5, 1.7, 0.45] : [34, 21, 10]); p.fadeIn = 0; p.fadeOut = 0.96; p.soft = 0.02;
    fx.pool.emit(p);
  }
}

/** Restrained mist where a round hits a body, and drops on the wall behind. */
export function blood(fx, { point, direction }) {
  const { pool } = fx, amount = fx.detail(point);
  if (amount <= 0) return;
  _d.copy(direction ?? UP).normalize();
  // Entry: a small cloud that comes back toward the shooter.
  let p = pool.next('puff').at(_p.copy(point).addScaledVector(_d, -0.06)).move(_d, -0.9);
  p.color([0.20, 0.022, 0.018]); p.opacity = 0.62; p.drag = 5; p.gravity = -1.5; p.size = 0.05; p.grow = 0.21; p.ease = 0.35; p.life = 0.55; p.fadeIn = 0; p.fadeOut = 0.15; p.soft = 0.06;
  pool.emit(p);
  for (let i = 0; i < 2; i += 1) {
    cone(_v, _d, 0.3); if (i) _v.negate();
    p = pool.next('blood').at(point).move(_v);
    p.mode = MODE.AXIS; p.color([0.17, 0.012, 0.010]); p.opacity = 0.95; p.size = 0.13; p.grow = i ? 0.24 : 0.34; p.ease = 0.4; p.anchor = 0.16;
    p.life = random(0.3, 0.42); p.play = 0.8; p.fadeIn = 0; p.fadeOut = 0.4; p.soft = 0.05;
    pool.emit(p);
  }
  if (Math.random() > 0.6) return;
  const wall = fx.ray(_q.copy(point).addScaledVector(_d, 0.3), cone(_v, _d, 0.25), 2.6);
  if (wall) { fx.decals.add('blood', wall.point, wall.normal, random(0.14, 0.32), { roughness: 0.32, relief: 0.02, ref: wall.ref }); return; }
  const floor = fx.ray(_q.copy(point).addScaledVector(_d, random(0.2, 0.9)), DOWN, 2.4);
  if (floor) fx.decals.add('blood', floor.point, floor.normal, random(0.12, 0.28), { roughness: 0.32, relief: 0.02, ref: floor.ref });
}

/**
 * Grenade-sized explosion, in the order it happens: white flash, fireball, sparks and clods, a skirt of
 * dust along the ground, then a dark column that keeps rolling for several seconds.
 */
export function explosion(fx, position, radius = 6) {
  const { pool } = fx, s = THREE.MathUtils.clamp(radius / 6, 0.5, 2.2), amount = Math.max(fx.detail(position), 0.6);
  const floor = fx.ray(_q.copy(position).addScaledVector(UP, 0.3), DOWN, 3);
  const ground = floor ? floor.point.y : position.y - 0.05;
  const dust = fx.dustOf(floor?.surface);
  _world.set(position.x, ground, position.z);
  if (floor) fx.decals.add('scorch', floor.point, floor.normal, 1.75 * s, { relief: 0.02 });

  // Flash: one or two frames of white. Keep it small and the lights modest, or the picture clips and hides the fire.
  let p = pool.next('sprites').at(_p.copy(_world).addScaledVector(UP, 0.7 * s));
  p.frame = 0; p.color([13, 8.2, 4.2]); p.size = 1.3 * s; p.grow = 1.8 * s; p.life = 0.05; p.fadeIn = 0; p.fadeOut = 0.1; p.soft = 1.2;
  pool.emit(p);
  fx.light(_p.copy(_world).addScaledVector(UP, 1.1 * s), 0xffb070, 130 * s, 0.20);
  fx.light(_p.addScaledVector(UP, 0.8), 0xff7a30, 26 * s, 0.6);

  // Fireball: the simulated burst, layered at different sizes, angles and ages.
  for (let i = 0; i < 4; i += 1) {
    const lead = i === 0, big = (lead ? 3.3 : random(1.5, 2.3)) * s;
    _v.set(random(-1, 1), 0, random(-1, 1)).multiplyScalar(lead ? 0 : 0.85 * s);
    p = pool.next('explosion').at(_p.copy(_world).add(_v));
    p.vx = _v.x * 1.2; p.vz = _v.z * 1.2; p.drag = 2.5;
    p.angle = lead ? 0 : random(-0.45, 0.45); p.anchor = 0.93; p.size = big * 0.72; p.grow = big; p.ease = 0.3;
    p.color([0.070, 0.062, 0.055]); p.opacity = 1; p.heat = lead ? 3.4 : random(2.2, 3.2); p.life = random(1.5, 2.1); p.play = 0.625;
    p.fadeIn = 0; p.fadeOut = 0.45; p.soft = 0.7;
    pool.emit(p);
  }
  // The crown of earth around the blast, then single clods and grit shot upward.
  p = pool.next('burst').at(_world).move(UP);
  p.mode = MODE.AXIS; p.color(dust, 0.45); p.opacity = 1; p.anchor = 0.86; p.size = 2.1 * s; p.grow = 3.9 * s; p.ease = 0.32; p.aspect = 1;
  p.life = 1.15; p.play = 0.7; p.fadeIn = 0; p.fadeOut = 0.45; p.soft = 0.3;
  pool.emit(p);
  for (let i = 0; i < 5; i += 1) {
    p = pool.next('dirt').at(_world).move(_v.set(random(-0.75, 0.75), 1, random(-0.75, 0.75)).normalize());
    p.mode = MODE.AXIS; p.color(dust, 0.55); p.opacity = 1; p.anchor = 0.8; p.size = random(1.2, 1.7) * s; p.grow = random(2.2, 3.4) * s; p.ease = 0.35; p.aspect = random(1, 1.35);
    p.life = random(0.75, 1.15); p.play = 0.75; p.fadeIn = 0; p.fadeOut = 0.45; p.soft = 0.25; p.delay = 0.015;
    pool.emit(p);
  }
  sparks(pool, _p.copy(_world).addScaledVector(UP, 0.3), UP, Math.round(46 * amount), 17 * s, { spread: 1.5, ground: ground + 0.01, size: 0.011, life: 1.0, gain: 1.2 });

  // Shock ring: dust pushed outward along the ground.
  const ring = Math.round(24 * amount);
  for (let i = 0; i < ring; i += 1) {
    const a = (i + random(-0.4, 0.4)) / ring * Math.PI * 2, speed = random(8, 14) * s;
    p = pool.next('puff').at(_world); p.y += random(0.12, 0.35) * s;
    p.x += Math.cos(a) * 0.4 * s; p.z += Math.sin(a) * 0.4 * s; p.vx = Math.cos(a) * speed; p.vz = Math.sin(a) * speed; p.vy = random(0, 0.7);
    p.color(dust, random(0.8, 1.05)); p.opacity = random(0.45, 0.75); p.drag = 3.6; p.size = 0.35 * s; p.grow = random(1.2, 2.0) * s; p.ease = 0.4;
    p.ground = ground; p.life = random(1.6, 3.0); p.play = 0.6; p.swirl = 0.08; p.spin = random(-0.4, 0.4); p.fadeIn = 0.01; p.fadeOut = 0.15; p.soft = 0.5;
    pool.emit(p);
  }
  // Column: dark at first, then mixed with dust, drifting with the wind.
  const column = Math.round(16 * amount);
  for (let i = 0; i < column; i += 1) {
    const h = i / column, shade = random(0.6, 1);
    p = pool.next('billow').at(_world); p.x += random(-0.6, 0.6) * s; p.z += random(-0.6, 0.6) * s; p.y += (0.4 + h * 1.6) * s;
    p.vx = fx.wind.x * 0.8 + random(-0.4, 0.4); p.vz = fx.wind.z * 0.8 + random(-0.4, 0.4); p.vy = (0.8 + h * 3.2) * s;
    const dark = 0.62 + 0.38 * h; // Soot, with some dust of the ground in the lower part.
    p.color([dust[0] * (1 - dark) + 0.062 * dark, dust[1] * (1 - dark) + 0.058 * dark, dust[2] * (1 - dark) + 0.055 * dark], shade);
    p.opacity = random(0.6, 0.9); p.drag = 1.1; p.gravity = 0.16; p.size = random(0.7, 1.1) * s; p.grow = random(1.9, 3.1) * s; p.ease = 0.5; p.swirl = 0.14;
    p.ground = ground; p.life = random(4.5, 9.5); p.play = 0.8; p.spin = random(-0.16, 0.16); p.fadeIn = 0.06; p.fadeOut = 0.25; p.soft = 0.9; p.delay = 0.10 + 0.25 * Math.random();
    pool.emit(p);
  }
  // Solid pieces.
  const chip = [dust[0] * 0.5, dust[1] * 0.5, dust[2] * 0.5];
  for (let i = Math.round(34 * amount); i > 0; i -= 1) {
    cone(_v, UP, 1.0).multiplyScalar(random(4, 13) * s);
    const size = random(0.008, 0.038) * (Math.random() < 0.15 ? 1.7 : 1);
    fx.debris.chip(_p.copy(_world).addScaledVector(UP, 0.15), _v, chip, size, size * random(0.4, 0.9), size * random(0.8, 1.8), ground + size * 0.4, random(3, 6));
  }
  const eye = fx.ctx.player?.eye ?? fx.ctx.camera.position, away = eye.distanceTo(position), near = Math.max(0, 1 - away / (radius * 5));
  if (near > 0) fx.ctx.player?.addShake?.(near * near * 1.1, 0.35 + near * 0.6);
}

/** One puff of a column of smoke. */
export function smokePuff(fx, at, { size, life, rise, spread, color, opacity, gain = 1, ground = -1e6, delay = 0, drag = 0.55, drift = 0.5, start = 0.22 }) {
  const p = fx.pool.next('billow').at(at);
  const a = Math.random() * Math.PI * 2, out = Math.sqrt(Math.random()) * spread;
  p.x += Math.cos(a) * 0.12 * size; p.z += Math.sin(a) * 0.12 * size;
  p.vx = Math.cos(a) * out + fx.wind.x * drift; p.vz = Math.sin(a) * out + fx.wind.z * drift; p.delay = delay; p.vy = rise * random(0.6, 1.3);
  p.color(color, gain * random(0.9, 1.08)); p.opacity = opacity * random(0.75, 1.1); p.drag = drag; p.size = size * start; p.grow = size * random(0.85, 1.2); p.ease = 0.55;
  p.life = life * random(0.8, 1.2); p.play = 0.9; p.spin = random(-0.22, 0.22); p.swirl = 0.10; p.fadeIn = 0.06; p.fadeOut = 0.45; p.soft = 0.8; p.ground = ground;
  fx.pool.emit(p);
}

/**
 * One puff of a smoke grenade. Puffs are born all over the dome instead of drifting there from the canister, and hardly
 * follow the wind. So the cloud is as thick everywhere as the dome that hides the player from soldiers.
 * @param {number} radius present size of the dome in metres
 */
export function smokeScreen(fx, at, ground, radius) {
  const a = Math.random() * Math.PI * 2, out = Math.sqrt(Math.random()) * radius * 0.72;
  const top = Math.sqrt(Math.max(0, 1 - (out / radius) ** 2)) * radius * 0.85;
  const p = fx.pool.next('billow').at(at);
  p.x += Math.cos(a) * out; p.z += Math.sin(a) * out; p.y = Math.max(ground, at.y - 0.1) + random(0.25, Math.max(0.5, top));
  // Smoke fills a room, not the one behind the wall.
  _q.copy(at).y += 0.4; _d.set(p.x, p.y, p.z).sub(_q);
  const reach = _d.length(), wall = reach > 0.3 ? fx.ray(_q, _d.divideScalar(reach), reach) : null;
  if (wall) { p.at(_q.addScaledVector(_d, Math.max(0, wall.distance - 0.4))); }
  p.vx = Math.cos(a) * 0.35 + fx.wind.x * 0.12; p.vz = Math.sin(a) * 0.35 + fx.wind.z * 0.12; p.vy = random(0.05, 0.22); p.drag = 0.5;
  p.color([0.47, 0.475, 0.48], random(0.88, 1.06)); p.opacity = 0.96; p.size = random(0.5, 0.7) * Math.min(1, radius); p.grow = random(1.5, 2.1); p.ease = 0.3;
  p.life = random(3.6, 5.2); p.play = 0.55; p.spin = random(-0.16, 0.16); p.swirl = 0.08; p.fadeIn = 0.07; p.fadeOut = 0.5; p.soft = 0.7; p.ground = ground;
  fx.pool.emit(p);
}

/** One tongue of flame, plus now and then an ember. Call it several times per second. */
export function flame(fx, at, scale) {
  const p = fx.pool.next('fire').at(at);
  p.x += random(-0.05, 0.05) * scale; p.z += random(-0.05, 0.05) * scale;
  p.vy = 0.12 * scale; p.angle = random(-0.08, 0.08); p.anchor = 0.86; p.size = random(0.42, 0.52) * scale; p.grow = p.size * random(0.95, 1.12);
  p.color([0.05, 0.045, 0.04]); p.opacity = 0.35; p.heat = random(7, 10); p.life = random(0.9, 1.3); p.play = -random(21, 26);
  p.fadeIn = 0.25; p.fadeOut = 0.7; p.soft = 0.15;
  fx.pool.emit(p);
}

/** A glowing flake that rises and drifts away. */
export function ember(fx, at, scale) {
  const p = fx.pool.next('sprites').at(at);
  p.x += random(-0.25, 0.25) * scale; p.z += random(-0.25, 0.25) * scale; p.y += random(0.1, 0.5) * scale;
  p.vx = fx.wind.x * 0.6 + random(-0.3, 0.3); p.vz = fx.wind.z * 0.6 + random(-0.3, 0.3); p.vy = random(0.5, 1.7);
  p.frame = 1; p.mode = MODE.STREAK; p.stretch = 0.012; p.aspect = 1.5; p.color([14, 5, 1.2], random(0.4, 1.4)); p.size = random(0.003, 0.007); p.grow = p.size * 0.4;
  p.life = random(1.2, 3.2); p.drag = 0.5; p.gravity = 0.25; p.swirl = 0.22; p.fadeIn = 0.03; p.fadeOut = 0.4; p.soft = 0.02;
  fx.pool.emit(p);
}

export { GRAVITY };
