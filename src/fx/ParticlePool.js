/**
 * Pooled particles, all drawn with one instanced call.
 *
 * Each particle is one row of a float texture and is written once, at birth. The shader computes its
 * whole life from that row. The processor only keeps the list of living particles sorted from far to
 * near, so that smoke blends in the right order. With premultiplied alpha, smoke and light can share
 * that one list: smoke covers what is behind it and light adds to it.
 *
 *   const p = pool.next('puff');      // a reused record with default values
 *   p.x = 1; p.life = 2; ...
 *   pool.emit(p);
 *
 * Row layout: 0 position, birth | 1 velocity, life | 2 drag, gravity, ground height, time of ground hit |
 * 3 size at birth, size at death, growth curve, stretch | 4 colour, opacity | 5 first layer, frames,
 * mode + 8 for colour books, playback | 6 angle, spin, swirl, heat | 7 fade-in, fade-out, softness, anchor |
 * 8 aspect, motion scale, seed, has heat.
 */
import * as THREE from 'three';
import { FRAGMENT, VERTEX } from './particleShader.js';

const TEXELS = 9;
const STRIDE = TEXELS * 4;

/** How the quad turns: to the camera, along its velocity, along a fixed axis (in the velocity), or flat on the ground. */
export const MODE = { FACE: 0, STREAK: 1, AXIS: 2, FLAT: 3 };

/** Everything that can be set on a new particle. */
class Particle {
  reset(book) {
    this.book = book;
    this.x = this.y = this.z = 0; this.vx = this.vy = this.vz = 0;
    this.life = 1; this.drag = 1; this.gravity = 0; this.ground = -1e6;
    this.size = 0.1; this.grow = 0.2; this.ease = 0.5; this.stretch = 0; this.aspect = 1;
    this.r = this.g = this.b = 1; this.opacity = 1; this.heat = 0;
    this.mode = MODE.FACE; this.angle = Math.random() * Math.PI * 2; this.spin = 0; this.swirl = 0;
    /** Exponent of the frame over the life, or minus the frames per second for a loop. */
    this.play = 0.6; this.frame = -1;
    this.fadeIn = 0.02; this.fadeOut = 0.5; this.soft = 0.3; this.anchor = 0; this.delay = 0;
    return this;
  }

  at(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  move(v, speed = 1) { this.vx = v.x * speed; this.vy = v.y * speed; this.vz = v.z * speed; return this; }
  color(c, gain = 1) { this.r = c[0] * gain; this.g = c[1] * gain; this.b = c[2] * gain; return this; }
}

export class ParticlePool {
  /**
   * @param {{main: THREE.Texture, low: THREE.Texture, books: object}} atlas
   * @param {number} capacity
   */
  constructor(atlas, capacity) {
    this.atlas = atlas;
    this.capacity = capacity;
    this.time = 0;
    this.data = new Float32Array(capacity * STRIDE);
    this.texture = new THREE.DataTexture(this.data, TEXELS, capacity, THREE.RGBAFormat, THREE.FloatType);
    this.texture.needsUpdate = true;
    this.free = new Uint16Array(capacity);
    for (let i = 0; i < capacity; i += 1) this.free[i] = capacity - 1 - i;
    this.freeCount = capacity;
    this.order = new Uint16Array(capacity);
    this.depth = new Float32Array(capacity);
    this.count = 0;
    this.dirty = false;
    this.record = new Particle();

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.slots = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('slot', this.slots);
    geometry.instanceCount = 0;

    const { lights, fog } = THREE.UniformsLib;
    const iron = 'ironStaticMap' in lights; // The render system has installed its shadow maps and probes.
    this.uniforms = Object.assign(THREE.UniformsUtils.merge([lights, fog]), {
      uData: { value: this.texture }, uBounds: { value: atlas.bounds }, uMain: { value: atlas.main }, uLow: { value: atlas.low },
      uDepth: { value: null }, uDepthRange: { value: new THREE.Vector3(0.05, 600, 0) },
      uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) }, uSky: { value: new THREE.Color(0.4, 0.5, 0.6) }, uGround: { value: new THREE.Color(0.2, 0.18, 0.15) },
    });
    this.material = new THREE.ShaderMaterial({
      name: 'fx particles', vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: this.uniforms, defines: iron ? { IRON: '' } : {},
      lights: true, fog: iron, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'fx particles';
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 20; this.mesh.raycast = () => {};
    this.mesh.castShadow = this.mesh.receiveShadow = false;
  }

  /** Get the shared record with default values. Fill it in, then pass it to `emit`. */
  next(book) { return this.record.reset(book); }

  /** Start the particle described by the record. Drops it when the pool is full. */
  emit(p) {
    const book = this.atlas.books[p.book];
    if (!book || this.freeCount === 0) return;
    const slot = this.free[this.freeCount -= 1], d = this.data, o = slot * STRIDE;
    this.order[this.count] = slot; this.count += 1;
    const drag = Math.max(p.drag, 0.02);
    d[o] = p.x; d[o + 1] = p.y; d[o + 2] = p.z; d[o + 3] = this.time + p.delay;
    d[o + 4] = p.vx; d[o + 5] = p.vy; d[o + 6] = p.vz; d[o + 7] = p.life;
    d[o + 8] = drag; d[o + 9] = p.gravity; d[o + 10] = p.ground;
    d[o + 11] = p.ground > -1e5 ? landing(p.y - p.ground, p.vy, p.gravity, drag, p.life) : 0;
    d[o + 12] = p.size; d[o + 13] = p.grow; d[o + 14] = p.ease; d[o + 15] = p.stretch;
    d[o + 16] = p.r; d[o + 17] = p.g; d[o + 18] = p.b; d[o + 19] = p.opacity;
    const still = p.frame >= 0;
    d[o + 20] = book.start + (still ? p.frame : 0); d[o + 21] = still ? 1 : book.count; d[o + 22] = p.mode + (book.kind === 'color' ? 8 : 0); d[o + 23] = still ? 1 : p.play;
    d[o + 24] = p.angle; d[o + 25] = p.spin; d[o + 26] = p.swirl; d[o + 27] = p.heat;
    d[o + 28] = p.fadeIn; d[o + 29] = p.fadeOut; d[o + 30] = p.soft; d[o + 31] = p.anchor;
    d[o + 32] = p.aspect; d[o + 33] = book.motion; d[o + 34] = Math.random(); d[o + 35] = book.hot ? 1 : 0;
    this.dirty = true;
  }

  /** Retire old particles and sort the living ones. `forward` and `eye` describe the camera. */
  update(time, eye, forward) {
    this.time = time;
    const { order, depth, data: d, free } = this;
    let kept = 0;
    for (let i = 0; i < this.count; i += 1) {
      const slot = order[i], o = slot * STRIDE, t = time - d[o + 3];
      if (t >= d[o + 7]) { free[this.freeCount] = slot; this.freeCount += 1; continue; }
      order[kept] = slot; kept += 1;
      const k = d[o + 8], live = t > 0 && (d[o + 22] % 8) !== MODE.AXIS ? t : 0, e = (1 - Math.exp(-k * live)) / k;
      const x = d[o] + d[o + 4] * e, z = d[o + 2] + d[o + 6] * e;
      const y = Math.max(d[o + 1] + d[o + 5] * e + d[o + 9] * (live - e) / k, d[o + 10]);
      depth[slot] = (x - eye.x) * forward.x + (y - eye.y) * forward.y + (z - eye.z) * forward.z;
    }
    this.count = kept;
    // The order changes little between frames, so an insertion sort is nearly linear.
    for (let i = 1; i < kept; i += 1) {
      const slot = order[i], key = depth[slot];
      let j = i - 1;
      while (j >= 0 && depth[order[j]] < key) { order[j + 1] = order[j]; j -= 1; }
      order[j + 1] = slot;
    }
    const slots = this.slots.array;
    for (let i = 0; i < kept; i += 1) slots[i] = order[i];
    this.slots.clearUpdateRanges(); this.slots.addUpdateRange(0, kept);
    this.slots.needsUpdate = kept > 0;
    this.mesh.geometry.instanceCount = kept;
    this.mesh.visible = kept > 0;
    if (this.dirty) { this.dirty = false; this.texture.needsUpdate = true; }
    this.uniforms.uTime.value = time;
  }

  /** Remove everything, for a restart. */
  clear() {
    for (let i = 0; i < this.count; i += 1) { this.free[this.freeCount] = this.order[i]; this.freeCount += 1; }
    this.count = 0;
  }
}

/** Time at which a falling particle meets the ground, or 0 when it never does during its life. */
function landing(height, speed, gravity, k, life) {
  if (height <= 0.001 || gravity >= 0) return 0;
  const at = (t) => { const e = (1 - Math.exp(-k * t)) / k; return height + speed * e + gravity * (t - e) / k; };
  if (at(life) > 0) return 0;
  // Start at the top of the flight, so that the search finds the way down.
  let low = 0, high = life;
  for (let i = 0; i < 16; i += 1) { const middle = (low + high) / 2; if (at(middle) > 0) low = middle; else high = middle; }
  return high;
}
