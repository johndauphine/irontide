/**
 * Ambient probe grid for everything without a lightmap: soldiers, props, the first-person model.
 *
 * Built on the GPU when the level is ready. The level is drawn as a depth map from a set of directions
 * spread over the sky, and each probe counts which of them it can see. That gives directional sky
 * visibility. Light bounced off sunlit surroundings is estimated from the sun visibility of nearby
 * probes, spread through the grid. No ray tracing and no download are needed.
 */
import * as THREE from 'three';
import { Pass, colorTarget } from './fullscreen.js';
import { DepthView, THIN } from './shadows.js';
import { shared, shareTexture } from './chunks.js';
import { GROUND_ALBEDO, LAYER_STATIC, SKY_RADIANCE, SUN_INTENSITY } from './lighting.js';
import { SUN_COLOR } from '../shared/constants.js';

const SPACING = [2, 1.6, 2];
const DIRECTIONS = 28;
const MAP_SIZE = 1024;

const EVALUATE = /* glsl */`
layout(location = 0) out vec4 sides;
layout(location = 1) out vec4 rest;
uniform sampler2DShadow map;
uniform mat4 matrix;
uniform vec3 direction, origin, spacing, count;
uniform float sun;
void main() {
  ivec2 at = ivec2( gl_FragCoord.xy );
  vec3 cell = vec3( at.x % int( count.x ), at.x / int( count.x ), at.y );
  vec3 c = ( matrix * vec4( origin + ( cell + 0.5 ) * spacing, 1.0 ) ).xyz;
  float seen = 0.0;
  for ( int i = 0; i < 4; i ++ ) seen += texture( map, vec3( c.xy + ( vec2( i & 1, i >> 1 ) - 0.5 ) * 0.004, c.z - 0.002 ) ) * 0.25;
  sides = ( 1.0 - sun ) * seen * max( vec4( direction.x, - direction.x, direction.z, - direction.z ), 0.0 );
  rest = vec4( ( 1.0 - sun ) * seen * direction.y, ( 1.0 - sun ) * seen, sun * seen, 0.0 );
}`;

export class ProbeGrid {
  constructor() {
    this.texture = shareTexture(new THREE.Data3DTexture(new Uint16Array(8 * 4), 2, 2, 2));
    Object.assign(this.texture, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
    this.count = [0, 0, 0];
  }

  /**
   * Measure the level. A generator that pauses after each direction, because each one draws the whole level:
   * the loading screen spreads the steps over many frames.
   */
  *build(renderer, scene, viewer, bounds, toSun) {
    const box = bounds.clone();
    box.min.y = Math.max(box.min.y, -0.4); box.max.y = Math.min(box.max.y, 15);
    const size = box.getSize(new THREE.Vector3());
    const count = [Math.ceil(size.x / SPACING[0]), Math.ceil(size.y / SPACING[1]), Math.ceil(size.z / SPACING[2])];
    const spacing = new THREE.Vector3(size.x / count[0], size.y / count[1], size.z / count[2]);
    const results = colorTarget(count[0] * count[1], count[2], { count: 2, filter: THREE.NearestFilter });
    const depth = new THREE.WebGLRenderTarget(MAP_SIZE, MAP_SIZE, { ...THIN, depthTexture: new THREE.DepthTexture(MAP_SIZE, MAP_SIZE, THREE.UnsignedIntType) });
    Object.assign(depth.depthTexture, { compareFunction: THREE.LessEqualCompare, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const view = new DepthView(depth);
    const pass = new Pass(EVALUATE, { map: depth.depthTexture, matrix: view.matrix, direction: new THREE.Vector3(), origin: box.min, spacing, count: new THREE.Vector3(...count), sun: 0 },
      { blending: THREE.CustomBlending, outputs: '' });
    renderer.setRenderTarget(results); renderer.setClearColor(0, 0); renderer.clear();
    const total = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i <= DIRECTIONS; i += 1) {
      const isSun = i === DIRECTIONS;
      const direction = pass.u.direction.value;
      if (isSun) direction.copy(toSun);
      else { // Fibonacci spiral over the hemisphere, starting 4 degrees above the horizon.
        const y = 0.07 + 0.93 * (i + 0.5) / DIRECTIONS, r = Math.sqrt(1 - y * y), a = i * 2.399963;
        direction.set(Math.cos(a) * r, y, Math.sin(a) * r);
        [direction.x, -direction.x, direction.z, -direction.z, direction.y].forEach((w, k) => { total[k] += Math.max(w, 0); });
        total[5] += 1;
      }
      pass.u.sun.value = isSun ? 1 : 0;
      view.fitBox(bounds, direction);
      view.render(renderer, scene, viewer, LAYER_STATIC);
      pass.render(renderer, results);
      yield i / DIRECTIONS;
    }
    this.#store(renderer, results, count, total);
    results.dispose(); depth.dispose(); pass.material.dispose();
    this.origin = box.min.clone(); this.spacing = spacing;
    shared.ironProbeMin.value.set([box.min.x, box.min.y, box.min.z, 1]);
    shared.ironProbeSize.value.set([size.x, size.y, size.z, count[1]]);
  }

  #store(renderer, results, count, total) {
    const [nx, ny, nz] = count, n = nx * ny * nz, width = nx * ny;
    const read = (index) => { const raw = new Uint16Array(n * 4); renderer.readRenderTargetPixels(results, 0, 0, width, nz, raw, undefined, index); return raw; };
    const sides = read(0), rest = read(1);
    const f = THREE.DataUtils.fromHalfFloat, h = THREE.DataUtils.toHalfFloat;
    const sky = new Float32Array(n * 4), mean = new Float32Array(n), sun = new Float32Array(n);
    for (let i = 0; i < n; i += 1) { // i runs over x, then y, then z
      const px = f(sides[i * 4]) / total[0], nxv = f(sides[i * 4 + 1]) / total[1], pz = f(sides[i * 4 + 2]) / total[2], nzv = f(sides[i * 4 + 3]) / total[3];
      const up = f(rest[i * 4]) / total[4];
      const flat = (px + nxv + pz + nzv) / 4;
      sky.set([flat, (px - nxv) / 2, up - flat, (pz - nzv) / 2], i * 4);
      mean[i] = f(rest[i * 4 + 1]) / total[5]; sun[i] = f(rest[i * 4 + 2]);
    }
    const at = (x, y, z) => x + nx * (y + ny * z);
    const around = (x, y, z, visit) => {
      if (x > 0) visit(at(x - 1, y, z)); if (x < nx - 1) visit(at(x + 1, y, z));
      if (y > 0) visit(at(x, y - 1, z)); if (y < ny - 1) visit(at(x, y + 1, z));
      if (z > 0) visit(at(x, y, z - 1)); if (z < nz - 1) visit(at(x, y, z + 1));
    };
    // A probe inside a solid sees nothing. Give it the light of its open neighbours, or walls get dark spots.
    const fixed = sky.slice(), buried = [];
    for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
      const i = at(x, y, z);
      if (mean[i] > 0.02 || sun[i] > 0.02) continue;
      let open = 0; const total4 = [0, 0, 0, 0]; let sum = 0;
      around(x, y, z, (j) => { if (mean[j] > 0.2) { open += 1; sum += mean[j]; for (let k = 0; k < 4; k += 1) total4[k] += sky[j * 4 + k]; } });
      if (open >= 2) { fixed.set(total4.map((v) => v / open), i * 4); buried.push([i, sum / open]); }
    }
    for (const [i, value] of buried) mean[i] = value;
    // Light leaving the surroundings, spread through the grid so that rooms get some through their doors.
    let glow = new Float32Array(n);
    for (let i = 0; i < n; i += 1) glow[i] = sun[i] * SUN_INTENSITY * 0.45 + mean[i] * Math.PI * SKY_RADIANCE;
    for (let pass = 0; pass < 5; pass += 1) {
      const next = new Float32Array(n);
      for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
        const i = at(x, y, z); let sum = glow[i] * 2, weight = 2;
        around(x, y, z, (j) => { sum += glow[j]; weight += 1; });
        next[i] = sum / weight;
      }
      glow = next;
    }
    const data = new Uint16Array(nx * ny * 2 * nz * 4);
    for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
      const i = at(x, y, z), a = (x + nx * (y + ny * 2 * z)) * 4, b = (x + nx * (y + ny + ny * 2 * z)) * 4;
      for (let k = 0; k < 4; k += 1) data[a + k] = h(fixed[i * 4 + k]);
      const closed = 0.35 + 0.65 * (1 - mean[i]);
      for (let k = 0; k < 3; k += 1) data[b + k] = h(glow[i] * 1.6 * closed * GROUND_ALBEDO[k] * (0.6 + 0.4 * SUN_COLOR[k]) + 0.012);
      data[b + 3] = h(sun[i]);
    }
    this.texture.dispose();
    this.texture.image = { data, width: nx, height: ny * 2, depth: nz };
    this.texture.needsUpdate = true;
    this.count = count; this.mean = mean;
  }

  /** Share of open sky around a point, 0 to 1. Used to tell indoors from outdoors. */
  openness(position) {
    if (!this.mean) return 1;
    const [nx, ny, nz] = this.count;
    const x = Math.floor((position.x - this.origin.x) / this.spacing.x), y = Math.floor((position.y - this.origin.y) / this.spacing.y), z = Math.floor((position.z - this.origin.z) / this.spacing.z);
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return 1;
    return this.mean[x + nx * (y + ny * z)];
  }
}
