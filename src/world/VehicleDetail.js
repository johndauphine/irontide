/**
 * The parked saloons on Market Street. Dimensions, pivot and clearance match
 * the stored vehicles in the level kit. The kit still supplies collision.
 */
import * as THREE from 'three';
import { vehiclePaint } from './VehiclePaint.js';

const HALF = Math.PI / 2;
const DARK = 0x19191b, TRIM = 0x343437, RUBBER = 0x27262a, STEEL = 0x88847b;
const ALLOY = 0xbab5a9, GLASS = 0xffffff, SHEET = [0.36, 0.4], LENS = [0.19, 0.12];
const BRIGHT = [0.29, 0.79], MATTE = [0.87, 0.04];
const AXLES = [-1.33, 1.32];
const v = (x, y, z) => new THREE.Vector3(x, y, z);
const interpolate = (a, b, t) => a.clone().lerp(b, t);

/** One baked geometry, including the variable roughness and metalness. */
class Coachwork {
  constructor(tiles) {
    this.tiles = tiles;
    this.pos = []; this.nor = []; this.uv = []; this.color = []; this.finish = []; this.index = [];
    this.cube = new THREE.BoxGeometry();
    this.discs = new Map();
    this.moulding = new THREE.TorusGeometry(1, 0.185, 5, 22);
    this.bead = new THREE.TorusGeometry(1, 0.048, 4, 22);
  }

  vertex(point, normal, u, t, tint, finish, tile) {
    const [u0, v0, w, h] = this.tiles[tile];
    point.applyMatrix4(this.base); normal.transformDirection(this.base);
    this.pos.push(point.x, point.y, point.z); this.nor.push(normal.x, normal.y, normal.z);
    this.uv.push(u0 + u * w, v0 + t * h);
    this.color.push(tint.r, tint.g, tint.b); this.finish.push(...finish);
  }

  shape(unit, center, scale, rotation, tint, finish) {
    const { position, normal, uv } = unit.attributes;
    const first = this.pos.length / 3, c = new THREE.Color(tint);
    const m = new THREE.Matrix4().compose(center, rotation, scale);
    const n = new THREE.Matrix3().getNormalMatrix(m);
    for (let i = 0; i < position.count; i++) {
      this.vertex(v().fromBufferAttribute(position, i).applyMatrix4(m),
        v().fromBufferAttribute(normal, i).applyNormalMatrix(n), uv.getX(i), uv.getY(i), c, finish, 'paint');
    }
    for (const i of unit.index.array) this.index.push(first + i);
  }

  box(x, y, z, w, h, d, tint = TRIM, finish = MATTE, yaw = 0) {
    this.shape(this.cube, v(x, y, z), v(w, h, d), new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), yaw), tint, finish);
  }

  beam(a, b, width, tint = TRIM, finish = MATTE, depth = width) {
    const delta = b.clone().sub(a);
    const q = new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), delta.clone().normalize());
    this.shape(this.cube, interpolate(a, b, 0.5), v(width, delta.length() + 0.001, depth), q, tint, finish);
  }

  disc(x, y, z, r, d, tint, finish, steps = 22) {
    if (!this.discs.has(steps)) this.discs.set(steps, new THREE.CylinderGeometry(1, 1, 1, steps));
    const turn = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), HALF);
    this.shape(this.discs.get(steps), v(x, y, z), v(r, d, r), turn, tint, finish);
  }

  ring(x, y, z, r, tint, finish, broad = false) {
    const turn = new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), HALF);
    this.shape(broad ? this.moulding : this.bead, v(x, y, z), v(r, r, r), turn, tint, finish);
  }

  // Corner order starts at bottom-left when seen from the street.
  panel(points, outward, tint, finish, tile = 'paint') {
    const [a, b, , d] = points, first = this.pos.length / 3;
    const normal = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
    const flip = normal.dot(outward) < 0;
    if (flip) normal.negate();
    const c = new THREE.Color(tint);
    for (let i = 0; i < 4; i++) {
      this.vertex(points[i].clone(), normal.clone(), i === 1 || i === 2 ? 1 : 0, i >= 2 ? 1 : 0, c, finish, tile);
    }
    for (const i of flip ? [2, 1, 0, 3, 2, 0] : [0, 1, 2, 0, 2, 3]) this.index.push(first + i);
  }

  card(x, y, z, width, height, tile, side) {
    const a = side * width / 2, b = height / 2;
    this.panel([v(x - a, y - b, z), v(x + a, y - b, z), v(x + a, y + b, z), v(x - a, y + b, z)],
      v(0, 0, side), GLASS, LENS, tile);
  }

  build(map, noise) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('finish', new THREE.Float32BufferAttribute(this.finish, 2));
    geo.setIndex(this.index);
    const paint = new THREE.MeshStandardMaterial({ name: 'Street vehicles', map, vertexColors: true });
    paint.onBeforeCompile = shader => {
      shader.uniforms.streetNoise = { value: noise };
      const varying = 'varying vec3 streetP; varying vec2 streetFinish;\n';
      shader.vertexShader = varying + 'attribute vec2 finish;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n streetP = position; streetFinish = finish;');
      shader.fragmentShader = varying + 'uniform sampler2D streetNoise;\n' + shader.fragmentShader
        .replace('#include <color_fragment>', `
          #include <color_fragment>
          vec2 roadUV = streetP.xy + streetP.z * vec2(-0.79, 0.51);
          vec4 roadNoise = texture2D(streetNoise, roadUV * 0.82);
          vec4 runs = texture2D(streetNoise, vec2(roadUV.x * 2.7, streetP.y * 0.48));
          float sediment = smoothstep(0.16, 0.78, 1.05 - streetP.y + (runs.b - 0.5) * 0.45);
          float chips = smoothstep(0.66, 0.78, roadNoise.a * 0.71 + runs.g * 0.29);
          float abrasion = chips * (0.17 + 0.82 * sediment) * smoothstep(0.14, 0.34, streetFinish.y);
          diffuseColor.rgb *= 0.76 + 0.16 * runs.r + 0.22 * roadNoise.b;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.122, 0.048, 0.021), abrasion);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.081, 0.065, 0.05), sediment * (0.09 + roadNoise.b * 0.26));
        `)
        .replace('#include <roughnessmap_fragment>',
          'float roughnessFactor = min(1.0, streetFinish.x + 0.19 * sediment + 0.17 * roadNoise.g + 0.4 * abrasion);')
        .replace('#include <metalnessmap_fragment>',
          'float metalnessFactor = streetFinish.y * (1.0 - 0.67 * abrasion);');
    };
    const mesh = new THREE.Mesh(geo, paint);
    mesh.name = 'Vehicle details'; mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
}

/** Recessed stamped-steel wheels, sidewalls and pressed lips of the wheel arches. */
function wheel(m, s, z) {
  const y = 0.309;
  m.disc(s * 0.759, y, z, 0.31, 0.182, RUBBER, MATTE, 28);
  m.ring(s * 0.836, y, z, 0.252, RUBBER, MATTE, true);
  m.disc(s * 0.854, y, z, 0.198, 0.022, STEEL, BRIGHT);
  m.ring(s * 0.862, y, z, 0.192, ALLOY, BRIGHT);
  m.disc(s * 0.865, y, z, 0.169, 0.009, 0x605e59, BRIGHT);
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5;
    m.disc(s * 0.872, y + Math.cos(a) * 0.14, z + Math.sin(a) * 0.14, 0.024, 0.008, DARK, MATTE, 7);
    if (i % 2) m.disc(s * 0.89, y + Math.cos(a) * 0.065, z + Math.sin(a) * 0.065, 0.013, 0.025, DARK, BRIGHT, 6);
  }
  m.disc(s * 0.873, y, z, 0.097, 0.022, ALLOY, BRIGHT, 14);
  m.disc(s * 0.885, y, z, 0.044, 0.026, STEEL, BRIGHT, 12);
}

/** Form the beltline and the rolled panels, cutting around the wheels. */
function shell(m, body) {
  m.box(0, 0.402, 0, 1.41, 0.36, 3.984, DARK);
  m.box(0, 0.54, 0, 1.505, 0.551, 4.047, DARK);
  for (const s of [-1, 1]) {
    const outward = v(s, 0, 0);
    const nodes = [v(0.799 * s, 0.32, -2.107), v(0.875 * s, 0.297, -1.937)];
    for (const z of AXLES) {
      wheel(m, s, z);
      for (let j = 0; j <= 14; j++) {
        const angle = Math.PI * j / 14;
        const pt = v(0.875 * s, 0.296 + Math.sin(angle) * 0.387, z - Math.cos(angle) * 0.385);
        if (j) m.beam(nodes.at(-1), pt, 0.028, TRIM);
        nodes.push(pt);
      }
    }
    nodes.push(v(0.875 * s, 0.297, 1.932), v(0.799 * s, 0.32, 2.107));
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1], b = nodes[i];
      const ta = v(a.x, 0.725, a.z), tb = v(b.x, 0.725, b.z);
      m.panel([a, b, tb, ta], outward, body, SHEET);
      m.panel([a, b, v(b.x * 0.86, b.y, b.z), v(a.x * 0.86, a.y, a.z)], v(0, -1, 0), DARK, MATTE);
      const ua = v(a.x * 0.965, 0.832, a.z), ub = v(b.x * 0.965, 0.832, b.z);
      m.panel([ta, tb, ub, ua], outward, body, SHEET);
      m.panel([ua, ub, v(0, 0.899, b.z), v(0, 0.899, a.z)], v(0, 1, 0), body, SHEET);
    }
    m.box(s * 0.874, 0.324, 0, 0.042, 0.076, 1.89, TRIM);
    m.box(s * 0.879, 0.509, 0, 0.027, 0.05, 1.988, RUBBER);
    m.box(s * 0.895, 0.526, 0, 0.009, 0.009, 1.986, STEEL, BRIGHT);
    for (const z of AXLES) m.box(s * 0.875, 0.51, Math.sign(z) * 1.835, 0.028, 0.05, 0.23, TRIM);
    m.box(s * 0.875, 0.718, 0, 0.017, 0.013, 3.86, body, SHEET);
    for (const [z, low] of [[-1.221, 0.68], [-0.243, 0.346], [0.877, 0.346]]) {
      m.box(s * 0.875, (low + 0.724) / 2, z, 0.006, 0.725 - low, 0.01, DARK);
      m.beam(v(s * 0.875, 0.724, z), v(s * 0.84, 0.847, z), 0.009, DARK);
    }
    for (const z of [-0.882, -0.048]) {
      m.box(s * 0.878, 0.68, z, 0.022, 0.057, 0.173, DARK);
      m.box(s * 0.896, 0.692, z, 0.027, 0.026, 0.153, ALLOY, BRIGHT);
    }
    m.box(s * 0.877, 0.635, 1.769, 0.015, 0.049, 0.139, 0xb56122, LENS);
    for (const z of [-1.797, 1.57]) {
      m.beam(v(s * 0.646, 0.85, z < 0 ? -1.486 : 1.07), v(s * 0.646, 0.85, Math.sign(z) * 2.106), 0.009, DARK);
    }
  }
}

/** Sloping glazing and posts. Everything shares the same four roof corners. */
function cabin(m, body, id) {
  const base = (s, f) => v(s * 0.806, 0.838, f > 0 ? 1.099 : -1.49);
  const top = (s, f) => v(s * 0.656, 1.346, f > 0 ? 0.435 : -1.008);
  for (const s of [-1, 1]) {
    const a = base(s, -1), b = base(s, 1), c = top(s, 1), d = top(s, -1);
    const offset = v(s * 0.006, 0, 0);
    const side = (u, t) => interpolate(interpolate(a, b, u), interpolate(d, c, u), t).add(offset);
    m.panel([a, b, c, d], v(s, 0, 0), body, SHEET);
    const frame = [side(0.106, 0.058), side(0.974, 0.058), side(0.965, 0.942), side(0.086, 0.942)];
    m.panel(frame, v(s, 0, 0), GLASS, [0.155, 0.21], s < 0 ? 'left' : 'right');
    for (let j = 0; j < 4; j++) m.beam(frame[j], frame[(j + 1) % 4], 0.018, RUBBER);
    m.beam(side(0.481, 0.057), side(0.528, 0.95), 0.029, DARK, MATTE, 0.083);
    m.beam(side(0.212, 0.057), side(0.131, 0.95), 0.023, TRIM);
    m.beam(side(0.065, 0.024), side(0.999, 0.024), 0.017, ALLOY, BRIGHT);
    m.beam(d, c, 0.036, body, SHEET);
    m.beam(a, d, 0.061, body, SHEET); m.beam(b, c, 0.047, body, SHEET);
    // Door mirror and stalk.
    m.beam(v(s * 0.795, 0.871, 0.784), v(s * 0.92, 0.94, 0.765), 0.056, TRIM);
    m.box(s * 0.928, 0.944, 0.76, 0.191, 0.108, 0.088, TRIM, MATTE, -s * 0.212);
    m.box(s * 0.937, 0.946, 0.716, 0.164, 0.082, 0.011, 0x7d8790, LENS, -s * 0.212);
    const screen = [base(-s, s), base(s, s), top(s, s), top(-s, s)];
    m.panel(screen, v(0, 0, s), GLASS, [0.145, 0.23], s > 0 ? 'front' : 'back');
    m.beam(screen[2], screen[3], 0.045, body, SHEET);
    // Roof shoulders slope down to the gutter.
    m.panel([d, c, v(0.525 * s, 1.394, c.z), v(0.525 * s, 1.394, d.z)], v(0, 1, 0), body, SHEET);
    m.panel([top(-1, s), top(1, s), v(0.525, 1.394, screen[2].z), v(-0.525, 1.394, screen[2].z)], v(0, 0, s), body, SHEET);
    if (id === 2) {
      m.box(s * 0.564, 1.451, -0.275, 0.034, 0.037, 1.178, TRIM);
      for (const z of [-0.795, 0.262]) {
        m.box(s * 0.562, 1.404, z, 0.084, 0.108, 0.122, TRIM);
        if (s > 0) m.box(0, 1.433, z, 1.156, 0.023, 0.046, STEEL, BRIGHT);
      }
    }
  }
  if (id === 1) {
    // Tempered glass impact. Use the windscreen plane to lay radial fractures.
    const centre = v(0.315, 1.143, 0.714);
    const crack = (theta, r) => centre.clone().add(v(Math.cos(theta) * r,
      Math.sin(theta) * r * 0.607, -Math.sin(theta) * r * 0.794));
    for (let j = 0; j < 15; j++) {
      const theta = j * (Math.PI * 2 / 15);
      const t = 0.063 + Math.cos(j * 6.86) * 0.019;
      const a = crack(theta, 0.021), b = crack(theta + Math.sin(j) * 0.147, t);
      const c = crack(theta, 0.112 + 0.063 * Math.cos(j * 9.47));
      m.beam(centre, a, 0.004, 0xaab9b7, LENS);
      m.beam(a, b, 0.0019, 0x919997, LENS);
      m.beam(b, c, 0.0011, 0x869493, LENS);
      m.beam(a, crack(theta + 0.422, 0.024), 0.002, 0xbec5bc, LENS);
      if (j % 3) m.beam(b, crack(theta + 0.426, t), 0.0016, 0x9ea9ac, LENS);
    }
  }
  m.box(0, 1.379, -0.2865, 1.05, 0.032, 1.443, body, SHEET);
  for (const x of [-0.375, 0.296]) {
    m.beam(v(x - 0.126, 0.892, 1.071), v(x + 0.184, 0.949, 0.98), 0.013, DARK);
    m.beam(v(x - 0.116, 0.922, 1.016), v(x + 0.425, 0.966, 0.96), 0.019, DARK);
  }
}

function ends(m, body, plate) {
  for (const f of [-1, 1]) {
    m.box(0, 0.578, f * 2.054, 1.546, 0.507, 0.106, body, SHEET);
    for (const s of [-1, 1]) {
      const x = s * 0.771;
      m.panel([v(0, 0.824, f * 2.108), v(x, 0.824, f * 2.108),
        v(x, 0.832, f * 2.108), v(0, 0.899, f * 2.108)], v(0, 0, f), body, SHEET);
      m.panel([v(x, 0.319, f * 2.107), v(s * 0.799, 0.319, f * 2.107),
        v(s * 0.799, 0.725, f * 2.107), v(x, 0.832, f * 2.107)], v(0, 0, f), body, SHEET);
    }
    m.box(0, 0.419, f * 2.12, 1.667, 0.159, 0.138, TRIM);
    m.box(0, 0.447, f * 2.188, 1.635, 0.023, 0.018, STEEL, BRIGHT);
    m.box(0, 0.296, f * 2.085, 1.563, 0.091, 0.106, DARK);
    for (const s of [-1, 1]) {
      m.box(s * 0.848, 0.416, f * 1.989, 0.073, 0.142, 0.287, TRIM, MATTE, -s * f * 0.203);
      m.box(s * 0.579, 0.687, f * 2.112, 0.452, 0.198, 0.04, DARK);
      m.card(s * 0.539, 0.685, f * 2.135, 0.338, 0.164, f > 0 ? 'light0' : 'light2', f);
      m.card(s * 0.752, 0.685, f * 2.135, 0.077, 0.164, 'light1', f);
      m.box(s * 0.649, 0.42, f * 2.195, 0.089, 0.183, 0.056, RUBBER);
    }
    const y = f > 0 ? 0.456 : 0.66;
    const z = f > 0 ? 2.2 : 2.128;
    m.box(0, y, f * (z - 0.015), 0.493, 0.152, 0.034, DARK);
    m.card(0, y, f * (z + 0.004), 0.478, 0.139, 'plate' + plate, f);
  }
  m.box(0, 0.683, 2.111, 0.706, 0.215, 0.052, DARK);
  for (let j = 0; j < 6; j++) m.box(0, 0.602 + j * 0.031, 2.143, 0.699, 0.012, 0.015, STEEL, BRIGHT);
  m.box(0, 0.684, 2.154, 0.097, 0.091, 0.026, ALLOY, BRIGHT);
  m.box(0, 0.684, 2.169, 0.077, 0.068, 0.009, 0x293a4a, BRIGHT);
  m.box(0, 0.777, -2.119, 0.566, 0.034, 0.042, TRIM);
  m.box(0, 0.788, -2.142, 0.562, 0.01, 0.01, ALLOY, BRIGHT);
  for (let j = 0; j < 8; j++) m.box(-0.525 + j * 0.029, 0.804, -2.111, 0.018, 0.027, 0.008, STEEL, BRIGHT);
  m.box(-0.507, 0.22, -2.061, 0.086, 0.069, 0.211, STEEL, BRIGHT);
  m.box(-0.507, 0.22, -2.168, 0.064, 0.047, 0.008, DARK);
}

/** Swap only the three parked cars. Covered storage beyond the barriers stays intact. */
export class VehicleDetail {
  constructor(ctx, props, noise) {
    if (!globalThis.document) return;
    const parked = props.filter(p => p.name === 'car' && p.position.z < 0 && Math.abs(p.position.x) < 45);
    if (!parked.length) return;
    const { tiles, map } = vehiclePaint();
    const m = new Coachwork(tiles);
    for (const p of parked) {
      const id = p.position.x < 0 ? 0 : p.position.x < 20 ? 1 : 2;
      const body = [0x7a3d34, 0x9ea59d, 0x425966][id];
      m.base = p.matrix;
      shell(m, body); cabin(m, body, id); ends(m, body, id);
      p.shown = false; p.gone = true; p.parked = true;
      for (const { batch, id: partId } of p.parts) batch.mesh.setVisibleAt(partId, false);
    }
    ctx.scene.add(m.build(map, noise));
  }
}
