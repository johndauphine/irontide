/**
 * What each surface does when a bullet hits it: dust, spray, chips, sparks and a bullet hole.
 *
 * Every impact is layered the same way, because real ones are: a fast bright spray along the normal,
 * a rolling puff that slows down at once, a thin haze that hangs, solid pieces, and the hole.
 */
import * as THREE from 'three';
import { GRAVITY } from '../shared/constants.js';
import { MODE } from './ParticlePool.js';

/**
 * Per surface, colours in linear RGB:
 * dust: colour, puffs: count, puff: size in metres, density, haze: opacity of what hangs, spray: book and size,
 * chips: [count, half sizes (min, max), flatness, length], sparks: [count, speed], hole: half width of the decal.
 */
export const SURFACE_FX = {
  concrete: { dust: [0.38, 0.355, 0.315], puffs: 4, puff: 0.30, density: 0.58, haze: 0.20, spray: 0.30, chips: [9, 0.004, 0.014, 0.7, 1], chip: [0.36, 0.34, 0.31], sparks: [2, 5], hole: 0.085, relief: 0.35 },
  plaster: { dust: [0.52, 0.495, 0.44], puffs: 5, puff: 0.34, density: 0.62, haze: 0.26, spray: 0.32, chips: [9, 0.005, 0.017, 0.35, 1], chip: [0.62, 0.59, 0.53], sparks: [0, 0], hole: 0.10, relief: 0.25 },
  brick: { dust: [0.42, 0.285, 0.215], puffs: 4, puff: 0.31, density: 0.55, haze: 0.20, spray: 0.30, chips: [10, 0.004, 0.015, 0.75, 1], chip: [0.32, 0.12, 0.075], sparks: [1, 5], hole: 0.1, relief: 0.38 },
  asphalt: { dust: [0.24, 0.23, 0.215], puffs: 3, puff: 0.27, density: 0.55, haze: 0.16, spray: 0.36, chips: [10, 0.004, 0.012, 0.8, 1], chip: [0.06, 0.06, 0.06], sparks: [3, 6], hole: 0.075, relief: 0.3 },
  metal: { dust: [0.30, 0.29, 0.28], puffs: 1, puff: 0.14, density: 0.42, haze: 0.08, spray: 0, chips: [0], sparks: [26, 9], hole: 0.052, relief: 0.32, flash: 1 },
  wood: { dust: [0.42, 0.30, 0.185], puffs: 2, puff: 0.21, density: 0.55, haze: 0.11, spray: 0.24, chips: [12, 0.0018, 0.0045, 0.6, 7], chip: [0.47, 0.30, 0.15], sparks: [0, 0], hole: 0.075, relief: 0.3, upright: true },
  dirt: { dust: [0.235, 0.17, 0.115], puffs: 3, puff: 0.36, density: 0.6, haze: 0.20, spray: 0.62, chips: [10, 0.005, 0.017, 0.8, 1], chip: [0.10, 0.07, 0.045], sparks: [0, 0], hole: 0.12, relief: 0.22 },
  glass: { dust: [0.70, 0.75, 0.75], puffs: 1, puff: 0.16, density: 0.32, haze: 0.05, spray: 0.18, chips: [15, 0.004, 0.015, 0.12, 1.3], chip: [0.62, 0.74, 0.72], sparks: [0, 0], glints: 9, hole: 0.12, relief: 0.05 },
  water: { dust: [0.62, 0.68, 0.72], puffs: 1, puff: 0.24, density: 0.30, haze: 0.05, splash: 0.52, chips: [0], sparks: [0, 0] },
  fabric: { dust: [0.40, 0.37, 0.32], puffs: 2, puff: 0.18, density: 0.42, haze: 0.10, spray: 0, chips: [3, 0.0015, 0.004, 0.5, 5], chip: [0.35, 0.32, 0.27], sparks: [0, 0], hole: 0.045, relief: 0.15 },
};

const _n = new THREE.Vector3(), _d = new THREE.Vector3(), _v = new THREE.Vector3(), _p = new THREE.Vector3(), _side = new THREE.Vector3();
const random = (a, b) => a + Math.random() * (b - a);
/** A white-hot spark that cools to orange. The colours are far above 1 because the picture is HDR. */
const SPARK = [20, 6.4, 1.1];

/** Random direction in a cone around `axis`. `spread` is the sine of its half angle. */
export function cone(target, axis, spread) {
  target.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(spread * Math.sqrt(Math.random()) * 1.4);
  return target.add(axis).normalize();
}

/** Glowing splinters of metal that fly, drop and bounce. */
export function sparks(pool, point, axis, count, speed, { spread = 0.75, ground = -1e6, size = 0.0045, life = 0.55, gain = 1 } = {}) {
  for (let i = 0; i < count; i += 1) {
    cone(_v, axis, spread);
    const p = pool.next('sprites').at(point);
    const fast = speed * random(0.25, 1.25) * (Math.random() < 0.2 ? 1.6 : 1);
    p.move(_v, fast).color(SPARK, gain * random(0.5, 1.5));
    p.frame = 1; p.mode = MODE.STREAK; p.stretch = 0.022; p.aspect = 1.6;
    p.life = life * random(0.35, 1.3); p.drag = 1.7; p.gravity = GRAVITY * 0.62; p.ground = ground;
    p.size = size * random(0.7, 1.4); p.grow = p.size * 0.35; p.ease = 1.4; p.fadeIn = 0; p.fadeOut = 0.35; p.soft = 0.02;
    pool.emit(p);
  }
}

/**
 * Draw one bullet impact.
 * @param {object} fx the effect system
 * @param {{point: THREE.Vector3, normal: THREE.Vector3, surface: string, direction?: THREE.Vector3, ref?: object}} hit
 */
export function impact(fx, { point, normal, surface, direction, ref = null, kind }) {
  const look = SURFACE_FX[surface] ?? SURFACE_FX.concrete;
  const { pool } = fx;
  const amount = fx.detail(point);
  if (amount <= 0) return;
  _n.copy(normal);
  // Dust leaves between the normal and the mirrored bullet path.
  _d.copy(_n);
  if (direction) _d.addScaledVector(_side.copy(direction).addScaledVector(_n, -2 * direction.dot(_n)), 0.45).normalize();
  const ground = fx.groundBelow(point, _n);

  if (look.splash) return splash(fx, point, look);

  if (look.spray) for (let i = 0; i < 2; i += 1) {
    const p = pool.next('dirt').at(point);
    cone(_v, _d, 0.35);
    p.move(_v); p.mode = MODE.AXIS; p.color(look.dust, i ? 1 : 0.8); p.opacity = i ? 0.75 : 0.95;
    p.size = look.spray * random(0.55, 0.8); p.grow = look.spray * random(1.0, 1.35); p.ease = 0.35; p.anchor = 0.78;
    p.life = random(0.34, 0.5); p.play = 0.8; p.fadeIn = 0; p.fadeOut = 0.35; p.soft = 0.05 + 0.2 * Math.max(0, _n.y) * look.spray;
    pool.emit(p);
  }
  const puffs = Math.max(1, Math.round(look.puffs * amount));
  for (let i = 0; i < puffs; i += 1) {
    const p = pool.next('puff');
    cone(_v, _d, 0.55);
    // The first puff is a tight jet, later ones are wider and slower.
    const share = i / puffs;
    p.at(_p.copy(point).addScaledVector(_n, 0.03)).move(_v, (1 - share * 0.75) * random(2.6, 4.6) * (look.puff / 0.3));
    p.color(look.dust, random(0.85, 1.1)); p.opacity = look.density * random(0.7, 1);
    p.drag = 6.5; p.gravity = -0.35; p.size = look.puff * 0.32; p.grow = look.puff * random(1.0, 1.7); p.ease = 0.34;
    p.life = random(0.8, 1.5); p.play = 0.62; p.spin = random(-0.5, 0.5); p.swirl = 0.03; p.fadeIn = 0.008; p.fadeOut = 0.12; p.soft = 0.12; p.ground = _n.y > 0.7 ? ground : -1e6;
    pool.emit(p);
  }
  if (amount > 0.5) {
    const p = pool.next('billow').at(_p.copy(point).addScaledVector(_n, 0.12)).move(_d, 0.5);
    p.color(look.dust); p.opacity = look.haze; p.drag = 1.4; p.swirl = 0.05; p.size = look.puff * 0.9; p.grow = look.puff * 2.7;
    p.life = random(2.2, 3.4); p.play = 1; p.spin = random(-0.15, 0.15); p.fadeIn = 0.08; p.fadeOut = 0.2; p.soft = 0.3; p.ground = _n.y > 0.7 ? ground : -1e6;
    pool.emit(p);
  }
  if (look.flash) {
    const p = pool.next('sprites').at(_p.copy(point).addScaledVector(_n, 0.02));
    p.frame = 0; p.color([20, 13, 6]); p.size = 0.09; p.grow = 0.05; p.life = 0.05; p.fadeIn = 0; p.fadeOut = 0.2; p.soft = 0.02;
    pool.emit(p);
    if (Math.random() < 0.5) fx.light(_p.addScaledVector(_n, 0.1), 0xffb060, 3, 0.07);
  }
  const [sparkCount, sparkSpeed] = look.sparks;
  if (sparkCount) sparks(pool, _p.copy(point).addScaledVector(_n, 0.01), _d, Math.round(random(0.5, 1.4) * sparkCount * amount), sparkSpeed, { ground, spread: look.flash ? 0.8 : 0.6 });
  if (look.glints) glints(pool, point, _d, Math.round(look.glints * amount), ground);
  chips(fx, point, _d, look, ground, amount);
  if (look.hole && kind !== 'enemy') fx.decals.add(surface, point, _n, look.hole * random(0.8, 1.2), { ref, relief: look.relief, upright: look.upright, roughness: surface === 'glass' ? 0.35 : 0.95 });
}

function chips(fx, point, axis, look, ground, amount) {
  const [count, small, large, flat, long] = look.chips;
  if (!count) return;
  for (let i = Math.round(count * amount * random(0.6, 1.3)); i > 0; i -= 1) {
    cone(_v, axis, 0.8).multiplyScalar(random(1.2, 5.2)); _v.y += random(0, 1.6);
    const size = small + (large - small) * Math.random() ** 2.2;
    fx.debris.chip(_p.copy(point).addScaledVector(axis, 0.02), _v, look.chip, size, size * flat, size * long * random(0.7, 1.4), ground + size * flat * 0.5, random(1.6, 3.4));
  }
}

/** Shards that catch the sun for an instant. */
function glints(pool, point, axis, count, ground) {
  for (let i = 0; i < count; i += 1) {
    cone(_v, axis, 0.8);
    const p = pool.next('sprites').at(point).move(_v, random(1.5, 5));
    p.frame = 0; p.color([5, 5.6, 5.8], random(0.4, 1.6)); p.size = 0.010; p.grow = 0.006; p.life = random(0.25, 0.7);
    p.drag = 0.8; p.gravity = GRAVITY * 0.7; p.ground = ground; p.fadeIn = 0; p.fadeOut = 0.3; p.soft = 0.02;
    pool.emit(p);
  }
}

function splash(fx, point, look) {
  const { pool } = fx;
  for (let i = 0; i < 2; i += 1) {
    const p = pool.next('splash').at(point).move(_v.set(random(-0.12, 0.12), 1, random(-0.12, 0.12)));
    p.mode = MODE.AXIS; p.color(look.dust, 1.1); p.opacity = 0.85; p.anchor = 0.84; p.size = look.splash * 0.7; p.grow = look.splash * random(0.9, 1.2);
    p.ease = 0.4; p.life = random(0.55, 0.7); p.play = 0.75; p.fadeIn = 0; p.fadeOut = 0.5; p.soft = 0.14; p.ground = point.y - 0.02;
    pool.emit(p);
  }
  const p = pool.next('puff').at(point).move(_v.set(0, 1, 0), 0.8);
  p.color(look.dust); p.opacity = look.density; p.size = 0.08; p.grow = look.puff * 1.5; p.life = 0.8; p.drag = 3; p.ground = point.y;
  pool.emit(p);
}
