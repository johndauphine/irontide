/**
 * Cargo handling equipment and hull details at the seaward edge of Saltworks.
 * The apron stops at z=44.8. Leave its centre lane free for the extraction camera.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const BLACK = 0x1c2021, STEEL = 0x525c60, GRILLE = 0x2e383b, ALLOY = 0xb3b4a7;
const RUST = 0x884734, ORANGE = 0xd16b28, RUBBER = 0x252526, YELLOW = 0xdba640;
export const GLASS = 0x203845;

/** Fine salt speckle and rain streaks use the level's shared texture. */
export function portFinish(noise) {
  const paint = new THREE.MeshStandardMaterial({ name: 'Harbour fittings', metalness: 0.23, roughness: 0.65 });
  if (!noise) return paint;
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.portNoise = { value: noise };
    shader.vertexShader = 'attribute float glazing; varying float windowMask; varying vec3 quayPosition;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      windowMask = glazing;
      quayPosition = (instanceMatrix * vec4(transformed, 1.0)).xyz;
    `);
    shader.fragmentShader = 'uniform sampler2D portNoise; varying float windowMask; varying vec3 quayPosition;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 at = quayPosition.xy + quayPosition.z * vec2(0.87, 0.19);
      vec4 streak = texture2D(portNoise, at * vec2(0.49, 0.075));
      vec4 salt = texture2D(portNoise, at * 1.45);
      float rust = smoothstep(0.59, 0.84, streak.a * 0.6 + salt.b * 0.4);
      float splash = 1.0 - smoothstep(0.1, 1.7, quayPosition.y + salt.g - 0.5);
      diffuseColor.rgb *= (0.66 + 0.56 * salt.r + 0.14 * streak.b) * (1.0 - 0.38 * splash);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.108, 0.053, 0.029), rust * 0.47 * (1.0 - windowMask));
    `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.09 + streak.g * 0.1, windowMask);
    `);
  };
  return paint;
}

/** Paint the faded ship's name, safety tape and crane numbers in a single small atlas. */
export function portMarkings(marks) {
  if (!globalThis.document || !marks.length) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const g = canvas.getContext('2d'), cells = {};
  const label = (key, value, x, y, w, h, ink = '#f4ecd5', paper = null) => {
    cells[key] = [x, y, w, h];
    if (paper) { g.fillStyle = paper; g.fillRect(x, y, w, h); }
    g.font = '900 ' + Math.round(h * 1.17) + 'px Arial, sans-serif';
    g.fillStyle = ink; g.textAlign = 'center';
    g.fillText(value, x + w / 2, y + h * 0.92, w * 0.94);
  };
  label('hull', 'K E S T R E L', 0, 0, 888, 164);
  label('registry', 'IMO  763  5426', 0, 174, 490, 68);
  label('stacker', 'L-25', 506, 174, 180, 68);
  label('tractor', '08', 700, 174, 160, 68, '#15181b');
  label('port', 'SALTWORKS', 0, 416, 404, 90);
  for (let i = 0; i < 3; i++) label('berth' + (5 + i), '0' + (5 + i), 336 * i, 250, 324, 156, '#192020', '#dbbd61');
  cells.stripe = [410, 422, 352, 76];
  g.fillStyle = '#ddd6b8'; g.fillRect(410, 422, 352, 76);
  g.fillStyle = '#a53e24';
  for (let i = 0; i < 5; i++) {
    const u = 412 + 68 * i;
    g.beginPath(); g.moveTo(u, 497); g.lineTo(u + 40, 423); g.lineTo(u + 73, 423); g.lineTo(u + 33, 497); g.fill();
  }
  // Metre numerals and half-metre ticks. Register both scales to the red boot stripe.
  cells.draft = [890, 0, 133, 243];
  g.fillStyle = '#fff6dc'; g.textAlign = 'left'; g.font = '900 24px Arial';
  for (let i = 0; i < 6; i++) {
    const v = 233 - 40 * i;
    g.fillRect(897, v - 4, 55, 6);
    g.fillRect(897, v - 23, 31, 5);
    g.fillText((i + 2) + 'M', 960, v + 1);
  }
  // Plimsoll disk, freeboard line and seasonal loading ladder.
  cells.load = [772, 412, 251, 100];
  g.strokeStyle = g.fillStyle; g.lineWidth = 7;
  g.beginPath(); g.arc(836, 463, 32, 0, Math.PI * 2); g.stroke();
  g.fillRect(779, 460, 119, 7);
  g.font = 'bold 18px Arial';
  g.fillText('K', 783, 454); g.fillText('R', 879, 454);
  g.fillRect(935, 420, 6, 79);
  for (const [i, code] of ['TF', 'F', 'T', 'S', 'W'].entries()) {
    const y = 420 + i * 19;
    g.fillRect(i < 2 ? 909 : 939, y, 30, 5);
    g.fillText(code, i < 2 ? 883 : 974, y + 9);
  }
  // Chips and vertical salt tracks are identical on every replay.
  let seed = 1242;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 6700; i++) {
    g.globalAlpha = 0.3 + 0.7 * random();
    g.fillRect(random() * 1024, random() * 512, 0.7 + random() * 3, random() ** 5 * 22 + 1);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 2;
  const geometry = mergeGeometries(marks.map(({ key, matrix }) => {
    const [x, y, w, h] = cells[key];
    const plane = new THREE.PlaneGeometry();
    const uv = plane.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (x + 1 + uv.getX(i) * (w - 2)) / 1024, 1 - (y + 1 + (1 - uv.getY(i)) * (h - 2)) / 512);
    }
    return plane.applyMatrix4(matrix);
  }));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    name: 'Maritime lettering', map, roughness: 0.82, alphaTest: 0.4, polygonOffset: true, polygonOffsetFactor: -1,
  }));
  mesh.name = 'Berth and vessel markings';
  mesh.receiveShadow = true;
  return mesh;
}

/** Rounded Panama chock on the bulwark, including the throat of the opening. */
function fairlead(m, x) {
  m.box(x, 6.04, -7.61, 1.45, 0.61, 0.35, STEEL);
  for (const [r, z, tint] of [[0.76, -7.87, 0x838781], [0.47, -8.025, 0x111416]]) {
    m.box(x, 6.04, z, 0.94, r, 0.28, tint);
    for (const s of [-1, 1]) m.pipe(x + s * 0.47, 6.04, z, r, 0.28, tint, 'z');
  }
  m.box(x, 5.61, -7.88, 1.88, 0.124, 0.55, STEEL);
}

/** Pneumatic fender with end shackles, reinforcing bands and two hanging lines. */
function fender(m, x, y) {
  const z = -8.58;
  m.pipe(x, y, z, 1.73, 3.24, 0x121618, 'x');
  m.pipe(x, y, z, 1.49, 3.64, 0x1e2226, 'x');
  m.pipe(x, y, z, 1.06, 3.94, RUBBER, 'x');
  m.pipe(x, y, z, 0.49, 4.21, STEEL, 'x');
  for (const s of [-1, 1]) {
    const end = x + 2.02 * s, hook = x + 2.88 * s;
    m.pipe(x + s * 1.4, y, z, 1.8, 0.19, 0x936334, 'x');
    m.box(x + s * 1.4, y + 0.23, z - 0.863, 0.22, 0.29, 0.095, 0xce9c51);
    for (const d of [0.41, 1.07]) m.pipe(x + s * d, y, z, 1.84, 0.15, GRILLE, 'x');
    m.pipe(end, y, z, 0.37, 0.43, 0xa98951, 'z');
    m.beam([end, y, z], [hook, 7.44, -7.92], 0.088, 0xbca583);
    m.box(hook, 7.4, -7.77, 0.28, 0.44, 0.72, STEEL);
    m.pipe(hook, 7.44, -8.08, 0.33, 0.22, GRILLE, 'z');
  }
  for (const d of [-0.47, 0, 0.47]) {
    m.box(x, y + d, z - Math.sqrt(0.749 - d * d), 3.06, 0.059, 0.08, GRILLE);
  }
}

/** The five bays have 4, 2, 3, 4 and 2 tiers on the visible side of the ship. */
function ship(m) {
  m.at(8, 72);
  // Keep the number and name on uninterrupted stretches of the rubbing strake.
  m.box(-8, 3.38, -7.81, 16.5, 2.25, 0.23, 0x233140);
  m.stamp('hull', -8, 3.46, -7.94, 15.8, 2.04);
  m.stamp('registry', -8, 1.74, -7.56, 4.4, 0.59);
  m.box(-35.4, 16.07, -6.79, 6.5, 1.12, 0.25, GRILLE);
  m.stamp('port', -35.4, 16.07, -6.93, 6.3, 1.07);
  for (let i = 0; i < 5; i++) {
    const x = -27 + 12.6 * i, count = [4, 2, 3, 4, 2][i];
    for (let row = 0; row < count; row++) {
      const y = 7.2 + 2.6 * row;
      const tint = new THREE.Color([0x8b5341, 0x624038, 0x385258, 0x7e6d4c, 0x6b6b5d][(i + row) % 5]);
      // Small seams, top rails, corner castings, and steel ribs over the shipped cargo.
      m.box(x + 6.1, y + 2.55, -5.24, 12.19, 0.13, 0.16, GRILLE);
      for (const sx of [0.13, 12.07]) {
        m.box(x + sx, y + 1.29, -5.26, 0.22, 2.53, 0.17, tint);
        m.box(x + sx, y + 2.44, -5.38, 0.27, 0.22, 0.13, YELLOW);
      }
      for (let j = 0; j < 22; j++) m.box(x + 0.53 + j * 0.53, y + 1.29, -5.22, 0.102, 2.38, 0.074, tint);
    }
    // Paired lashing rods leave the freight bays open for the gantry.
    for (const side of [-1, 1]) {
      const from = x + 6.1 + side * 5.69;
      m.beam([from, 7.4, -6.04], [from - side * 2.71, 12.37, -5.38], 0.116, ALLOY);
      m.beam([from, 7.4, -6.04], [from - side * 2.26, 9.8, -5.38], 0.104, STEEL);
    }
  }
  // Timber fender blocks, draught marks and ship-side service pipes.
  for (const x of [-43, -31, -19, 2, 15, 28]) {
    m.box(x, 3, -7.87, 0.79, 5.31, 0.59, RUBBER);
    for (const y of [1.1, 4.8]) m.box(x, y, -7.98, 0.9, 0.2, 0.53, STEEL);
  }
  for (const x of [-40.6, 3.61, 24.1]) m.stamp('draft', x, 1.83, -7.56, 1.57, 6.04);
  m.stamp('load', -0.73, 0.24, -7.59, 2.83, 1.22);
  for (const x of [-39, -31, -24, 7.4, 19, 29, 31]) fairlead(m, x);
  for (const [x, y] of [[-34.7, 0.66], [-23.84, 1.25], [7.5, 0.86], [19.3, 0.44]]) fender(m, x, y);
  m.pipe(-2, 6.94, -7.61, 0.12, 73, ALLOY, 'x');
  m.pipe(-2, 6.66, -7.61, 0.16, 73, RUST, 'x');
  // Rescue capsule below the bridge wing, braced by two davits.
  m.box(-35.6, 11.71, -7.96, 5.34, 1.36, 1.29, ORANGE);
  m.box(-35.53, 12.54, -7.96, 3.08, 0.5, 1.25, YELLOW);
  for (let i = -2; i <= 2; i++) m.box(-35.53 + i * 0.56, 12.53, -8.62, 0.36, 0.33, 0.11, BLACK);
  for (const s of [-1, 1]) {
    m.beam([-35.6 + s * 2.72, 10.1, -7.08], [-35.6 + s * 2.72, 13.56, -8.38], 0.24, ALLOY);
    m.box(-35.6 + s * 2, 11.71, -8.67, 0.18, 1.42, 0.15, GRILLE);
    m.beam([-35.6 + s * 2.72, 13.56, -8.38], [-35.6 + s * 2, 12.37, -8.67], 0.073, STEEL);
  }
}

/** Twin-tyre axle with a steel hub on the operator's side. */
function axle(m, x, y, halfTrack, tire, paint) {
  for (const s of [-1, 1]) {
    const z = halfTrack * s;
    m.pipe(x, y, z, tire, 0.48, RUBBER, 'z');
    m.pipe(x, y, z + 0.247 * s, tire * 0.65, 0.045, BLACK, 'z');
    m.pipe(x, y, z + 0.286 * s, tire * 0.56, 0.075, paint, 'z');
    m.pipe(x, y, z + 0.348 * s, tire * 0.31, 0.1, GRILLE, 'z');
    if (s === -1) for (let i = 0; i < 8; i++) {
      m.box(x + Math.cos(i * Math.PI / 4) * 0.21 * tire, y + Math.sin(i * Math.PI / 4) * 0.21 * tire, z - 0.34, 0.05, 0.05, 0.04, ALLOY);
    }
  }
}

/** Project from the actual two lenses. The grid clips spill behind the bumper. */
function headlights(m, x, height, spacing, tint, power) {
  const vehicle = m.origin.clone();
  for (const side of [-1, 1]) {
    // The panel helper faces along Z. Turn each housing along the vehicle's X axis.
    const pose = new THREE.Matrix4().makeRotationY(Math.sign(x) * Math.PI / 2);
    pose.setPosition(x, height, side * spacing);
    m.origin.multiplyMatrices(vehicle, pose);
    m.box(0, 0, 0, 0.49, 0.34, 0.23, BLACK);
    m.box(0, 0, 0.111, 0.41, 0.267, 0.047, ALLOY);
    m.panel(0, 0, 0.141, 0.366, 0.225, 1, tint, power, 8.6);
    const lamp = m.lamps.at(-1);
    lamp.position.addScaledVector(lamp.normal, 0.14);
    lamp.radius = 0.21;
  }
  m.origin.copy(vehicle);
}

/** Rolled rim and cleated shoulder on the two near-side industrial tyres. */
function stackerWheel(m, x, paint) {
  axle(m, x, 0.84, 1.37, 1.68, paint);
  // The wider shoulder follows the tread arc, softening the square tyre edges.
  m.pipe(x, 0.84, -1.609, 1.55, 0.087, RUBBER, 'z');
  m.pipe(x, 0.84, -1.65, 1.36, 0.05, 0x17181a, 'z');
  m.pipe(x, 0.84, -1.679, 1.01, 0.026, STEEL, 'z');
  m.pipe(x, 0.84, -1.705, 0.626, 0.032, 0x7b391b, 'z');
  m.pipe(x, 0.84, -1.765, 0.326, 0.083, paint, 'z');
  m.pipe(x, 0.84, -1.809, 0.161, 0.047, STEEL, 'z');
  const axis = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < 28; i++) {
    const a = Math.PI * 2 * i / 28;
    const grip = new THREE.Quaternion().setFromAxisAngle(axis, a);
    m.box(x - 0.788 * Math.sin(a), 0.84 + 0.788 * Math.cos(a), -1.39, 0.135, 0.112, 0.47, 0x323235, grip);
  }
  m.box(x, 1.8, -1.48, 1.03, 0.127, 0.68, BLACK);
  for (const side of [-1, 1]) {
    m.beam([x + side * 0.47, 1.8, -1.48], [x + side * 0.98, 1.37, -1.48], 0.122, BLACK, 0.68);
    m.beam([x + side * 0.47, 1.8, -1.82], [x + side * 0.98, 1.37, -1.82], 0.064, paint, 0.038);
  }
}

/** Counterweighted reach stacker with twin rams, elevated cab and empty spreader. */
function reachStacker(m) {
  m.at(-11.92, 37.56, -5);
  const paint = 0xce5e24;
  for (const x of [-2.47, 2.39]) stackerWheel(m, x, paint);
  m.box(0.18, 1.02, 0, 7.35, 0.87, 2.61, GRILLE);
  m.box(0.09, 1.56, 0, 7.07, 1.07, 2.46, paint);
  m.box(1.97, 2.18, 0, 3.29, 0.65, 2.88, paint);
  m.box(2.88, 2.17, -1.48, 1.12, 0.42, 0.12, GRILLE);
  m.box(3.68, 1.3, 0, 0.69, 0.73, 3.08, BLACK);
  m.stamp('stripe', 3.67, 1.33, -1.548, 0.63, 0.15);
  // Steel bumper protects the work lights and their recessed mounting plate.
  m.box(-3.53, 0.83, 0, 0.19, 0.22, 2.91, BLACK);
  m.box(-3.48, 1.27, 0, 0.18, 0.64, 1.74, BLACK);
  for (let i = 0; i < 4; i++) m.box(-3.59, 1.05 + i * 0.14, 0, 0.08, 0.052, 1.58, STEEL);
  for (const s of [-1, 1]) {
    m.box(-3.5, 1.51, s * 1.17, 0.22, 0.31, 0.56, GRILLE);
    m.box(-3.6, 1.43, s * 1.17, 0.08, 0.11, 0.35, ORANGE);
    m.box(-3.47, 2.01, s * 1.17, 0.45, 0.07, 0.59, BLACK);
  }
  headlights(m, -3.49, 1.81, 1.19, 0xffc378, 44);
  m.panel(3.73, 1.56, -1.552, 0.34, 0.124, -1, 0xf33515, 4.5, 3.1);
  m.stamp('stacker', 1.33, 2.18, -1.451, 1.17, 0.45);
  m.pipe(2.17, 3.42, 0.29, 0.28, 2.05, STEEL);
  m.pipe(2.17, 4.52, 0.29, 0.176, 0.53, BLACK);
  // A sloping windscreen, corner posts and a separate sun visor break up the cab.
  m.box(-0.47, 1.99, -1.02, 1.88, 0.53, 1.41, paint);
  m.box(-0.28, 3.035, -1.01, 1.35, 1.61, 1.45, GLASS);
  m.beam([-1.22, 2.19, -1.01], [-0.87, 3.81, -1.01], 0.507, GLASS, 1.442);
  m.beam([-1.49, 2.16, -1.02], [-1.11, 3.84, -1.02], 0.086, GLASS, 1.34);
  for (const z of [-1.75, -0.29]) {
    m.beam([-1.48, 2.14, z], [-1.1, 3.83, z], 0.136, BLACK, 0.103);
    m.beam([-1.37, 2.22, z], [-1.02, 3.82, z], 0.044, ALLOY);
    m.box(0.34, 3.06, z, 0.14, 1.62, 0.085, BLACK);
    m.box(-0.05, 3.03, z, 0.07, 1.57, 0.078, BLACK);
    m.box(-0.39, 3.77, z, 1.57, 0.16, 0.094, BLACK);
    m.box(-0.5, 2.25, z, 1.8, 0.102, 0.074, BLACK);
    m.beam([-1.4, 2.25, z], [-0.77, 2.59, z], 0.077, BLACK);
  }
  m.box(0.406, 3.03, -1.03, 0.105, 1.61, 1.39, paint);
  m.box(0.47, 3.12, -1.02, 0.053, 1.19, 1.14, GLASS);
  m.box(-0.4, 3.88, -1.02, 1.9, 0.143, 1.76, BLACK);
  m.box(-0.34, 3.99, -1.02, 1.55, 0.091, 1.52, paint);
  m.box(-0.42, 4.07, -1.02, 0.69, 0.09, 1.09, STEEL);
  for (let i = 0; i < 5; i++) m.box(-0.68 + i * 0.13, 4.12, -1, 0.07, 0.036, 0.9, BLACK);
  m.beam([-1.57, 3.74, -1.02], [-1.19, 3.92, -1.02], 0.12, BLACK, 1.77);
  m.box(0.04, 2.07, -1.77, 0.27, 0.076, 0.08, STEEL);
  m.beam([-1.47, 2.21, -1.81], [-1.1, 2.76, -1.81], 0.036, BLACK);
  m.beam([-1.18, 2.45, -1.82], [-1.03, 3.19, -1.82], 0.051, BLACK);
  m.pipe(0.25, 1.69, -1.88, 0.06, 1.88, YELLOW);
  for (const y of [0.78, 2.6]) m.pipe(0.25, y, -1.58, 0.06, 0.67, YELLOW, 'z');
  m.beam([-1.27, 1.85, -1.74], [-0.84, 0.49, -1.74], 0.11, GRILLE);
  m.box(-1.24, 1.86, -1.62, 0.16, 0.14, 0.37, STEEL);
  m.box(0.18, 1.14, -1.56, 0.12, 1.42, 0.32, GRILLE);
  m.box(-0.39, 1.71, -1.73, 1.35, 0.078, 0.15, BLACK);
  for (const x of [-0.92, 0.13]) m.box(x, 2, -1.75, 0.027, 0.49, 0.047, GRILLE);
  m.pipe(1.54, 2.533, -0.91, 0.83, 0.085, BLACK);
  for (let i = -2; i <= 2; i++) m.box(1.54, 2.586, -0.91 + i * 0.138, 0.744, 0.031, 0.056, STEEL);
  for (let j = 0; j < 8; j++) m.box(2.44 + j * 0.125, 2.17, -1.54, 0.058, 0.36, 0.055, BLACK);
  for (let j = 0; j < 4; j++) {
    m.box(-0.35, 0.5 + j * 0.35, -1.56, 0.91, 0.088, 0.34, ALLOY);
    m.box(-0.35, 0.5 + j * 0.35, -1.37, 1, 0.32, 0.14, GRILLE);
  }
  m.box(-1.35, 3.78, -1.94, 0.08, 0.09, 0.59, BLACK);
  m.box(-1.35, 3.54, -2.2, 0.16, 0.5, 0.12, BLACK);
  m.pipe(0.09, 4.1, -1.16, 0.22, 0.27, YELLOW);
  m.lamp(0.09, 4.18, -1.16, 0.13, 0xff840c, 0.62);
  m.panel(-1.12, 3.91, -1.9, 0.21, 0.14, -1, 0xffd38a, 34, 6.9);
  // Telescoping boom, hoses, chrome pistons and the transverse lifting head.
  m.beam([3.2, 2.6, 0.32], [-1.5, 5.56, 0.32], 0.87, paint, 1.14);
  m.beam([-1.3, 5.44, 0.32], [-4.9, 7.72, 0.32], 0.68, STEEL, 0.85);
  for (const z of [-0.23, 0.85]) {
    m.beam([2.73, 3.55, z], [-4.85, 8.25, z], 0.09, BLACK);
    m.beam([-2.4, 1.93, z], [-1.47, 4.42, z], 0.39, paint);
    m.beam([-1.47, 4.42, z], [-1.09, 5.51, z], 0.25, ALLOY);
    m.pipe(3.07, 2.67, z, 0.57, 0.32, BLACK, 'z');
  }
  m.box(-4.85, 7.36, 0.32, 0.93, 1.59, 1.41, BLACK);
  m.box(-4.85, 6.42, 0.32, 1.18, 0.46, 5.98, YELLOW);
  for (const z of [-2.59, 3.23]) {
    m.box(-4.85, 6.21, z, 2.37, 0.42, 0.38, GRILLE);
    m.stamp('stripe', -4.85, 6.21, z - 0.2, 2.19, 0.33);
  }
}

/** Yard tractor and its flatbed trailer, loaded with a strapped bundle of pipe. */
function tractor(m) {
  // Angle the nose into the open lane, beyond the end of the adjacent container.
  m.at(11.85, 37.65, -4.5);
  const paint = 0xbdbbaa;
  for (const x of [-4.87, -3.62, 1.8, 4.92]) axle(m, x, 0.56, 0.97, 1.12, STEEL);
  m.box(3.29, 0.89, 0, 5.43, 0.62, 1.39, BLACK);
  m.box(5.7, 0.61, 0, 0.6, 0.5, 2.46, GRILLE);
  m.box(4.5, 1.4, 0, 2.79, 0.61, 2.53, paint);
  m.box(4.65, 2.55, -0.49, 2.34, 1.94, 1.47, paint);
  m.box(4.66, 2.71, -1.24, 1.92, 1.18, 0.052, GLASS);
  m.box(5.29, 2.71, -1.28, 0.065, 1.19, 0.054, BLACK);
  for (const y of [2.12, 3.33]) m.box(4.66, y, -1.28, 1.98, 0.052, 0.043, BLACK);
  for (const x of [3.61, 5.71]) m.box(x, 2.55, -1.24, 0.02, 1.9, 0.02, GRILLE);
  m.box(5.83, 2.71, -0.49, 0.064, 1.19, 1.27, GLASS);
  m.box(5.91, 1.38, 0, 0.09, 0.65, 1.38, BLACK);
  for (const y of [1.16, 1.31, 1.46, 1.61]) m.box(5.96, y, 0, 0.07, 0.051, 1.35, STEEL);
  headlights(m, 5.93, 1.3, 0.94, 0xcfe9ff, 36);
  m.box(3.87, 2.01, -1.25, 0.29, 0.07, 0.065, BLACK);
  m.stamp('tractor', 4.6, 1.86, -1.24, 0.71, 0.33);
  m.box(4.69, 3.6, -0.49, 2.61, 0.16, 1.72, GRILLE);
  m.box(5.68, 3.36, -1.47, 0.068, 0.1, 0.58, STEEL);
  m.box(5.68, 3.12, -1.71, 0.16, 0.56, 0.1, BLACK);
  m.pipe(3.2, 2.49, -0.75, 0.27, 2.72, GRILLE);
  m.pipe(3.2, 2.95, -0.75, 0.34, 1.23, ALLOY);
  m.pipe(3.06, 0.81, -0.92, 0.66, 1.14, STEEL, 'x');
  for (const y of [0.43, 0.78, 1.13]) m.box(3.71, y, -1.17, 0.74, 0.1, 0.31, ALLOY);
  m.stamp('stripe', 4.92, 1.32, -1.274, 1.83, 0.26);
  m.panel(5.83, 0.72, -1.25, 0.26, 0.18, -1, 0xffb54f, 4.2, 3.2);
  m.pipe(4.23, 3.77, -0.26, 0.2, 0.26, YELLOW);
  m.lamp(4.23, 3.9, -0.26, 0.11, 0xff8518, 0.34);
  // Dark end caps suggest hollow pipe. The stakes also restrain the load.
  m.box(-2.07, 1.32, 0, 8.15, 0.34, 2.51, RUST);
  m.panel(-5.94, 1.28, -1.275, 0.17, 0.14, -1, 0xf63d19, 3.8, 2.8);
  m.stamp('stripe', -4.86, 1.34, -1.267, 1.81, 0.18);
  for (let row = 0; row < 3; row++) for (let n = 0; n < 3 - row; n++) {
    const z = (n - 1 + 0.5 * row) * 0.73, y = 1.85 + row * 0.64;
    m.pipe(-2.07, y, z, 0.724, 7.81, row === 0 ? GRILLE : STEEL, 'x');
    m.pipe(-2.07, y, z, 0.589, 7.827, BLACK, 'x');
  }
  for (const x of [-4.98, 0.76]) for (const s of [-1, 1]) {
    m.box(x, 1.79, 1.15 * s, 0.2, 1.1, 0.14, YELLOW);
    m.beam([x, 2.14, 1.13 * s], [x, 3.47, 0.29 * s], 0.16, ORANGE, 0.075);
    m.box(x, 3.47, 0.15 * s, 0.16, 0.085, 0.3, ORANGE);
  }
}

/** Keep both sets of hawsers outside the boat's approach. */
function moorings(m) {
  for (let x = -60; x <= 60; x += 12) {
    m.pipe(x, 0.45, 45.4, 0.62, 0.16, YELLOW);
    m.pipe(x, 0.26, 45.4, 0.46, 0.11, YELLOW);
    m.box(x, -0.065, 45.4, 0.91, 0.13, 0.86, BLACK);
    m.box(x, -0.07, 44.94, 11.78, 0.13, 0.19, YELLOW);
    for (let i = 0; i < 6; i++) m.box(x - 5.18 + i * 2, -0.062, 44.94, 0.95, 0.13, 0.2, BLACK);
  }
  for (const [bollard, fairlead] of [[-48, -31], [-36, -23], [48, 37], [60, 39]]) {
    const point = (t) => [bollard + t * (fairlead - bollard), 0.37 + t * 5.63 - 3.2 * t * (1 - t), 45.4 + t * 18.95];
    for (let i = 0; i < 9; i++) m.beam(point(i / 9), point((i + 1) / 9), 0.136, 0x8f8061);
    m.box(fairlead, 6, 64.37, 0.91, 0.54, 0.56, STEEL);
  }
}

/** Place all fixed equipment in the port batch. */
export function decorateQuay(m) {
  ship(m);
  reachStacker(m);
  tractor(m);
  m.at(0, 0);
  moorings(m);
  for (const [x, z, tint] of [[-8.12, 40.6, 0xffb350], [8.77, 40.04, 0xe0f0ff], [32.2, 38.91, 0xffc374]]) {
    m.box(x, 0.64, z, 0.78, 1.34, 0.81, STEEL);
    m.pipe(x, 4.81, z, 0.22, 9.71, STEEL);
    m.beam([x, 8.44, z], [x, 9.54, z - 1.26], 0.098, GRILLE);
    m.box(x, 9.55, z - 0.76, 0.14, 0.12, 1.6, GRILLE);
    m.floods(x, 9.43, z - 1.48, -1, 340, 15.5, tint);
  }
}
