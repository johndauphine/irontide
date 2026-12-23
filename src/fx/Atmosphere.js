/**
 * Things that make the air visible: dust motes that only show in sunlight, haze that drifts through the
 * streets, columns of smoke in the distance, burning barrels, and blown litter.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { ember, flame, smokePuff } from './effects.js';

const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _matrix = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _axis = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const RAY = { mask: GROUP.STATIC, exclude: null };
const random = (a, b) => a + Math.random() * (b - a);

/** Seconds a puff of a distant column lives, and between two of them. */
const COLUMN_LIFE = 34, COLUMN_GAP = 0.69;
const EXHAUST_LIFE = 23, EXHAUST_GAP = 0.36;

/** Exhaust leaves a hot funnel quickly, then rolls away downwind. */
function exhaustPuff(fx, at, scale, delay) {
  smokePuff(fx, at, { size: 8.6 * scale, life: EXHAUST_LIFE, rise: 1.23, spread: 0.15,
    color: [0.14, 0.135, 0.136], opacity: 0.27, delay, drag: 0.048, drift: 2.2, start: 0.19 });
}

/** One puff of a distant column. A negative `delay` starts it in the past. */
function columnPuff(fx, at, scale, delay) {
  smokePuff(fx, at, { size: 13 * scale, life: COLUMN_LIFE, rise: 3.4, spread: 0.5, color: [0.115, 0.108, 0.104], opacity: 0.5, delay, drag: 0.055, drift: 1.6, start: 0.16 });
}

const MOTE_VERTEX = /* glsl */`
#include <common>
attribute vec4 seed;
uniform float uTime, uOpen;
uniform vec3 uBox, uWind, uSun;
uniform vec3 uEye;
varying vec2 vUv;
varying float vLight;
#ifdef IRON
uniform mat4 ironStaticMatrix;
uniform highp sampler2DShadow ironStaticMap;
#endif
void main() {
  vec3 drift = uWind * ( 0.05 + 0.05 * seed.w ) * uTime + 0.22 * sin( vec3( 0.31, 0.43, 0.27 ) * uTime * ( 0.6 + seed.w ) + seed.xyz * 40.0 );
  // The cloud is endless: every mote wraps around the camera.
  vec3 p = uEye + ( fract( seed.xyz + ( drift - uEye ) / uBox ) - 0.5 ) * uBox;
  vec3 view = ( viewMatrix * vec4( p, 1.0 ) ).xyz;
  float far = length( view );
  float lit = uOpen;
  #ifdef IRON
  vec3 c = ( ironStaticMatrix * vec4( p, 1.0 ) ).xyz;
  if ( all( greaterThan( c, vec3( 0.0 ) ) ) && all( lessThan( c, vec3( 1.0 ) ) ) ) lit = texture( ironStaticMap, c );
  #endif
  float forward = max( dot( normalize( view ), uSun ), 0.0 );
  // Flakes turn, so they twinkle.
  float turn = 0.55 + 0.45 * sin( uTime * ( 1.0 + 3.0 * seed.w ) + seed.x * 60.0 );
  vLight = lit * turn * ( 0.22 + 2.2 * pow( forward, 6.0 ) ) * smoothstep( 0.5, 1.3, far ) * smoothstep( 0.5, 0.32, far / uBox.x );
  float size = mix( 0.0013, 0.0034, seed.w * seed.w );
  // Never thinner than a pixel. The light is reduced instead, so that nothing flickers.
  float pixel = far * 0.0011;
  vLight *= min( 1.0, ( size * size ) / ( pixel * pixel ) );
  size = max( size, pixel );
  vUv = position.xy;
  if ( vLight < 0.004 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
  gl_Position = projectionMatrix * vec4( view + position * size * 1.6, 1.0 );
}`;
const MOTE_FRAGMENT = /* glsl */`
#include <common>
uniform vec3 uColor;
varying vec2 vUv;
varying float vLight;
void main() {
  float r = dot( vUv, vUv );
  gl_FragColor = vec4( uColor * vLight * exp( - r * 3.0 ) * step( r, 1.0 ), 0.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Atmosphere {
  constructor(fx) {
    this.fx = fx;
    this.emitters = [];
    this.hazeIn = 0;
    this.#motes();
    this.#litter();
  }

  #motes() {
    const { fx } = this;
    const count = Math.round(1500 * fx.density);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, Math.random), 4));
    geometry.instanceCount = count;
    const { lights } = THREE.UniformsLib, iron = 'ironStaticMap' in lights;
    this.uniforms = {
      uTime: { value: 0 }, uOpen: { value: 1 }, uBox: { value: new THREE.Vector3(15, 7, 15) }, uWind: { value: fx.wind }, uSun: fx.pool.uniforms.uSun,
      uEye: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color() },
    };
    if (iron) { this.uniforms.ironStaticMatrix = lights.ironStaticMatrix; this.uniforms.ironStaticMap = lights.ironStaticMap; }
    const material = new THREE.ShaderMaterial({
      name: 'fx motes', vertexShader: MOTE_VERTEX, fragmentShader: MOTE_FRAGMENT, uniforms: this.uniforms, defines: iron ? { IRON: '' } : {},
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    this.motes = new THREE.Mesh(geometry, material);
    this.motes.name = 'fx motes'; this.motes.frustumCulled = false; this.motes.renderOrder = 21; this.motes.raycast = () => {};
    fx.ctx.scene.add(this.motes);
  }

  /** Scraps of paper and dry leaves that the wind pushes along the ground. */
  #litter() {
    const count = Math.round(16 * this.fx.density);
    const geometry = new THREE.PlaneGeometry(1, 1, 4, 3), p = geometry.attributes.position;
    // Crumpled, or it would read as a flat card.
    for (let i = 0; i < p.count; i += 1) p.setZ(i, 0.22 * Math.sin(p.getX(i) * 5.1 + 1) * Math.cos(p.getY(i) * 4.3) + 0.08 * Math.sin(i * 7.7));
    geometry.rotateX(-Math.PI / 2); geometry.computeVertexNormals();
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide }), count);
    mesh.name = 'fx litter'; mesh.castShadow = mesh.receiveShadow = true; mesh.userData.shadow = 'dynamic'; mesh.frustumCulled = false; mesh.raycast = () => {};
    const colors = [[0.40, 0.375, 0.32], [0.34, 0.29, 0.21], [0.16, 0.09, 0.04], [0.20, 0.13, 0.055], [0.33, 0.335, 0.33]], color = new THREE.Color();
    this.scraps = Array.from({ length: count }, (_, i) => {
      const leaf = i % 5 === 2 || i % 5 === 3;
      mesh.setColorAt(i, color.setRGB(...colors[i % 5])); mesh.setMatrixAt(i, _matrix.makeScale(0, 0, 0));
      return { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: random(0, 6), roll: 0, turn: random(-2, 2), size: leaf ? random(0.04, 0.07) : random(0.09, 0.19), long: leaf ? 1.6 : random(1.1, 1.5), ground: 0, placed: false, gust: random(0, 10) };
    });
    this.litter = mesh;
    this.next = 0;
    this.fx.ctx.scene.add(mesh);
  }

  /** Read the emitters of the level, or choose quiet places near the objectives. */
  placeEmitters() {
    const { world } = this.fx.ctx;
    this.emitters.length = 0;
    const listed = world?.fxEmitters;
    if (listed?.length) {
      for (const e of listed) this.add(e.type ?? e.kind ?? 'smoke', e.position, e.scale ?? e.size ?? 1);
    } else {
      // Tall columns outside the playable area give depth to the sky line.
      this.add('column', new THREE.Vector3(-72, 2, -78), 1.3);
      this.add('column', new THREE.Vector3(64, 2, -96), 1);
    }
  }

  /** @param {'fire'|'barrel'|'smoke'|'column'|'exhaust'|'steam'|'haze'|'embers'} type */
  add(type, position, scale = 1) {
    const at = position.isVector3 ? position.clone() : new THREE.Vector3(...(Array.isArray(position) ? position : [position.x, position.y, position.z]));
    this.emitters.push({ type, at, scale, due: Math.random() * 0.3, due2: Math.random(), glow: 0 });
    return this.emitters.at(-1);
  }

  update(dt, time) {
    const { fx } = this, { camera, render } = fx.ctx;
    const { uniforms } = this;
    uniforms.uTime.value = time;
    uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld);
    if (render?.sun) uniforms.uColor.value.copy(render.sun.color).multiplyScalar(render.sun.intensity * 0.30);
    if (dt <= 0) return;
    for (const emitter of this.emitters) this.#run(emitter, dt);
    this.#haze(dt);
    this.#blow(dt, time);
  }

  #run(emitter, dt) {
    const { fx } = this, { type, at, scale } = emitter;
    const away = fx.eye.distanceTo(at);
    emitter.due -= dt; emitter.due2 -= dt;
    if (type === 'fire' || type === 'barrel') {
      if (away > 60) return;
      if (emitter.due <= 0) { emitter.due += random(0.16, 0.26); flame(fx, at, scale * random(0.75, 1.1)); }
      if (emitter.due2 <= 0) {
        emitter.due2 += random(0.35, 0.6);
        if (away < 30) ember(fx, at, scale);
        _p.copy(at); _p.y += 0.75 * scale;
        smokePuff(fx, _p, { size: 0.75 * scale, life: 2.8, rise: 1.25, spread: 0.12, color: [0.10, 0.093, 0.088], opacity: 0.20 });
      }
      // A flickering light, renewed in short pieces because the pool only knows short lights.
      emitter.glow -= dt;
      if (emitter.glow <= 0 && away < 22) { emitter.glow = random(0.07, 0.12); _p.copy(at); _p.y += 0.45 * scale; fx.light(_p, 0xff8a3a, random(5, 9) * scale, 0.32); }
    } else if (type === 'column' || type === 'exhaust') {
      const puff = type === 'column' ? columnPuff : exhaustPuff;
      const gap = type === 'column' ? COLUMN_GAP : EXHAUST_GAP;
      if (!emitter.standing) {
        emitter.standing = true;
        const life = type === 'column' ? COLUMN_LIFE : EXHAUST_LIFE;
        for (let age = gap; age < life; age += gap) puff(fx, at, scale, -age);
      }
      if (emitter.due <= 0) { emitter.due += gap; puff(fx, at, scale, 0); }
    } else if (type === 'embers') {
      if (emitter.due <= 0 && away < 40) { emitter.due += random(0.2, 0.5); ember(fx, at, scale); }
    } else if (type !== 'haze' && emitter.due <= 0 && away < 90) {
      const steam = type === 'steam';
      emitter.due += steam ? 0.22 : 0.5;
      smokePuff(fx, at, { size: (steam ? 0.8 : 1.6) * scale, life: steam ? 1.8 : 5, rise: steam ? 1.6 : 1.0, spread: 0.2, color: steam ? [0.62, 0.64, 0.66] : [0.26, 0.25, 0.24], opacity: steam ? 0.16 : 0.26 });
    }
  }

  /** Low veils of dust around the player, thin enough to be felt more than seen. */
  #haze(dt) {
    this.hazeIn -= dt;
    if (this.hazeIn > 0) return;
    const { fx } = this;
    this.hazeIn = 1.5 / fx.density;
    const a = Math.random() * Math.PI * 2, r = random(7, 24);
    _p.set(fx.eye.x + Math.cos(a) * r - fx.wind.x * 3, fx.eye.y + 1.5, fx.eye.z + Math.sin(a) * r - fx.wind.z * 3);
    const hit = fx.ray(_p, DOWN, 12);
    if (!hit || hit.normal.y < 0.8) return;
    const p = fx.pool.next('billow').at(hit.point);
    p.y += random(0.35, 0.8); p.vx = fx.wind.x * random(0.5, 1); p.vz = fx.wind.z * random(0.5, 1); p.vy = 0.05;
    p.color([0.46, 0.40, 0.32]); p.opacity = random(0.05, 0.10); p.drag = 0.05; p.size = random(1.6, 2.4); p.grow = p.size * 1.8; p.ease = 1; p.swirl = 0.05;
    p.life = random(8, 12); p.play = 1; p.spin = random(-0.05, 0.05); p.fadeIn = 0.3; p.fadeOut = 0.5; p.soft = 1.6; p.ground = hit.point.y;
    fx.pool.emit(p);
  }

  #blow(dt, time) {
    const { fx, litter } = this, { wind } = fx;
    const index = this.next = (this.next + 1) % this.scraps.length;
    for (let i = 0; i < this.scraps.length; i += 1) {
      const s = this.scraps[i];
      const lost = !s.placed || Math.abs(s.position.x - fx.eye.x) + Math.abs(s.position.z - fx.eye.z) > 32;
      if (i === index) {
        // One ray per frame keeps the whole set on the ground and out of walls.
        if (lost) {
          const a = Math.random() * Math.PI * 2, r = random(5, 20);
          _p.set(fx.eye.x + Math.cos(a) * r, fx.eye.y + 0.8, fx.eye.z + Math.sin(a) * r);
          const hit = fx.ray(_p, DOWN, 8, RAY);
          if (hit && hit.normal.y > 0.9) { s.position.copy(hit.point); s.ground = hit.point.y; s.velocity.set(0, 0, 0); s.placed = true; }
        } else {
          _d.copy(s.velocity).setY(0);
          const speed = _d.length();
          if (speed > 0.2) { const wall = fx.ray(_p.copy(s.position).setY(s.ground + 0.15), _d.divideScalar(speed), 0.8, RAY); if (wall) s.velocity.addScaledVector(wall.normal, speed * 1.2); }
          const floor = fx.ray(_p.copy(s.position).setY(s.position.y + 0.4), DOWN, 6, RAY);
          if (floor) s.ground = floor.point.y;
        }
      }
      if (!s.placed) continue;
      const gust = Math.max(0, Math.sin(time * 0.7 + s.gust) + 0.6 * Math.sin(time * 1.9 + s.gust * 2.3) - 0.55);
      const airborne = s.position.y > s.ground + 0.03;
      s.velocity.x += (wind.x * gust * 3.2 - s.velocity.x * (airborne ? 0.8 : 3)) * dt; s.velocity.z += (wind.z * gust * 3.2 - s.velocity.z * (airborne ? 0.8 : 3)) * dt;
      s.velocity.y += (gust > 0.5 ? gust * 5.5 * (0.5 + 0.5 * Math.sin(time * 5 + s.gust * 9)) - 1.6 : -2.2) * dt - s.velocity.y * 1.6 * dt;
      s.position.addScaledVector(s.velocity, dt);
      const floor = s.ground + 0.012;
      if (s.position.y < floor) { s.position.y = floor; s.velocity.y = Math.max(0, s.velocity.y); }
      const moving = Math.min(1, Math.hypot(s.velocity.x, s.velocity.z));
      s.yaw += s.turn * moving * dt * 2; s.roll += (airborne ? moving * 6 * dt : -s.roll * Math.min(1, dt * 5));
      if (s.roll > Math.PI) s.roll -= Math.PI * 2;
      _q.setFromAxisAngle(_axis.set(0, 1, 0), s.yaw); _q.multiply(_flutter.setFromAxisAngle(_axis.set(1, 0, 0), s.roll));
      litter.setMatrixAt(i, _matrix.compose(s.position, _q, _s.set(s.size, s.size, s.size * s.long)));
    }
    litter.instanceMatrix.needsUpdate = true;
  }
}
const _flutter = new THREE.Quaternion();
