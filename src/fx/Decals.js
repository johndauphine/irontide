/**
 * Bullet holes, scorch marks and blood: one instanced draw call with the standard lighting.
 *
 * A decal is a flat tile on the surface. When it is placed, rays test how far the surface continues to
 * each side and the tile is cut there, so it never hangs over an edge or bends around a corner. The
 * shader shifts the texture by its height, which makes the holes look deep.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';

const _t = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3();
const _probe = new THREE.Vector3(), _down = new THREE.Vector3(), _axis = new THREE.Vector3();
const _matrix = new THREE.Matrix4(), _inverse = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const RAY = { mask: GROUP.STATIC | GROUP.PROP, exclude: null };

export class Decals {
  constructor(ctx, textures, capacity = 260) {
    this.ctx = ctx;
    this.surfaces = textures.surfaces;
    this.capacity = capacity;
    this.cursor = 0;
    this.used = 0;
    this.attached = Array.from({ length: capacity }, () => ({ ref: null, local: new THREE.Matrix4() }));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    /** Tile, roughness, depth of the relief in tile halves, opacity. */
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    /** Left, bottom, right and top limits, -1 to 1. */
    this.clip = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aLook', this.look); geometry.setAttribute('aClip', this.clip);
    const material = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, roughness: 1, metalness: 1 });
    material.name = 'fx decals';
    material.onBeforeCompile = (shader) => patch(shader, textures);
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.name = 'fx decals';
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.raycast = () => {};
    this.mesh.receiveShadow = true; this.mesh.castShadow = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  /**
   * Place a decal.
   * @param {string} name surface or 'scorch' / 'blood'
   * @param {THREE.Vector3} point @param {THREE.Vector3} normal
   * @param {number} size half the width in metres
   * @param {{ref?: THREE.Object3D, roughness?: number, relief?: number, opacity?: number, upright?: boolean}} [options]
   */
  add(name, point, normal, size, { ref = null, roughness = 0.9, relief = 0.12, opacity = 1, upright = false } = {}) {
    const tiles = this.surfaces[name];
    if (!tiles) return;
    _n.copy(normal).normalize();
    _t.crossVectors(Math.abs(_n.y) > 0.9 ? _axis.set(0, 0, 1) : UP, _n).normalize();
    _b.crossVectors(_n, _t);
    if (!upright) {
      const angle = Math.random() * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
      _axis.copy(_t).multiplyScalar(c).addScaledVector(_b, s);
      _b.multiplyScalar(c).addScaledVector(_t, -s); _t.copy(_axis);
    }
    const i = this.cursor;
    this.cursor = (i + 1) % this.capacity; this.used = Math.max(this.used, i + 1);
    this.clip.setXYZW(i, -this.#reach(point, _t, -size), -this.#reach(point, _b, -size), this.#reach(point, _t, size), this.#reach(point, _b, size));
    this.look.setXYZW(i, tiles[Math.floor(Math.random() * tiles.length)], roughness, relief, opacity);
    // A tiny random height keeps overlapping decals from flickering.
    const lift = 0.0015 + (i % 16) * 0.00012 + size * 0.0015;
    _matrix.makeBasis(_t, _b, _n).scale(_axis.setScalar(size)).setPosition(point.x + _n.x * lift, point.y + _n.y * lift, point.z + _n.z * lift);
    this.mesh.setMatrixAt(i, _matrix);
    const link = this.attached[i];
    // Static hits name their collision mesh, which is in no scene. Only things that can move are followed.
    link.ref = ref?.isObject3D && ref.parent && !ref.isInstancedMesh ? ref : null;
    if (link.ref) link.local.multiplyMatrices(_inverse.copy(link.ref.matrixWorld).invert(), _matrix);
    this.mesh.count = this.used;
    this.mesh.instanceMatrix.needsUpdate = this.look.needsUpdate = this.clip.needsUpdate = true;
  }

  /** Share (0 to 1) of `length` along `axis` over which the surface continues. */
  #reach(point, axis, length) {
    const { physics } = this.ctx;
    if (!physics?.raycast) return 1;
    let low = 0, high = 1, share = 1;
    for (let i = 0; i < 5; i += 1) {
      _probe.copy(point).addScaledVector(axis, length * share).addScaledVector(_n, 0.06);
      const hit = physics.raycast(_probe, _down.copy(_n).negate(), 0.12, RAY);
      const flat = hit && hit.distance > 0.02 && hit.normal.dot(_n) > 0.85;
      if (flat && share === 1) return 1;
      if (flat) low = share; else high = share;
      share = (low + high) / 2;
    }
    return low;
  }

  /** Follow the props that carry decals. */
  update() {
    let moved = false;
    for (let i = 0; i < this.used; i += 1) {
      const { ref, local } = this.attached[i];
      if (!ref) continue;
      if (!ref.parent) { this.look.array[i * 4 + 3] = 0; this.look.needsUpdate = true; this.attached[i].ref = null; continue; }
      _matrix.multiplyMatrices(ref.matrixWorld, local);
      this.mesh.setMatrixAt(i, _matrix); moved = true;
    }
    if (moved) this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() { this.used = this.cursor = this.mesh.count = 0; }
}

/** Add the tile look-up, relief and clipping to the standard material. */
function patch(shader, { color, relief }) {
  shader.uniforms.uDecalColor = { value: color }; shader.uniforms.uDecalRelief = { value: relief };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec4 aLook; attribute vec4 aClip;
      flat varying vec4 vLook; varying vec2 vTile; varying vec3 vTangentSide; varying vec3 vTangentUp;`)
    .replace('#include <begin_vertex>', `vec3 transformed = vec3( clamp( position.xy, aClip.xy, aClip.zw ), 0.0 );
      vTile = transformed.xy; vLook = aLook;
      vTangentSide = normalize( mat3( modelViewMatrix ) * instanceMatrix[ 0 ].xyz );
      vTangentUp = normalize( mat3( modelViewMatrix ) * instanceMatrix[ 1 ].xyz );`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform highp sampler2DArray uDecalColor; uniform highp sampler2DArray uDecalRelief;
      flat varying vec4 vLook; varying vec2 vTile; varying vec3 vTangentSide; varying vec3 vTangentUp;
      vec4 decalRelief;`)
    .replace('#include <map_fragment>', `{
        // Walk along the view ray into the relief. A few steps are enough for such small holes.
        vec3 eye = normalize( vViewPosition );
        vec3 side = normalize( vTangentSide ), up = normalize( vTangentUp );
        vec3 ray = vec3( dot( eye, side ), dot( eye, up ), max( dot( eye, cross( side, up ) ), 0.25 ) );
        vec2 slide = - ray.xy / ray.z * vLook.z * 0.5;
        vec2 base = vTile * 0.5 + 0.5, uv = base;
        float sunk = 0.0;
        for ( int i = 0; i < 4; i ++ ) {
          float want = clamp( ( 0.5 - texture( uDecalRelief, vec3( uv, vLook.x ) ).b ) * 2.0, 0.0, 1.0 );
          sunk = mix( sunk, want, 0.7 );
          uv = base + slide * sunk;
        }
        vec4 texel = texture( uDecalColor, vec3( uv, vLook.x ) );
        decalRelief = texture( uDecalRelief, vec3( uv, vLook.x ) );
        diffuseColor = vec4( texel.rgb, texel.a * vLook.w );
        if ( diffuseColor.a < 0.01 ) discard;
      }`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( vLook.y, 0.42, decalRelief.a );')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = decalRelief.a * 0.9;')
    .replace('#include <normal_fragment_maps>', `{
        vec2 slope = decalRelief.rg * 2.0 - 1.0039;
        normal = normalize( normalize( vTangentSide ) * slope.x + normalize( vTangentUp ) * slope.y + normal * sqrt( max( 1.0 - dot( slope, slope ), 0.05 ) ) );
      }`);
}
