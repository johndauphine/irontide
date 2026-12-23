/**
 * Steelwork that breaks up the long silhouettes of Saltworks and its moored freighter.
 * Measurements use the local axes in tools/level_parts.py. Group the steelwork,
 * round fittings and painted markings by material rather than by vessel.
 */
import * as THREE from 'three';
import { decorateQuay, GLASS, portFinish, portMarkings } from './Quay.js';
import { decorateLamps } from './LampDetail.js';

const STEEL = 0x505958, DARK = 0x282e33, ALLOY = 0xa8aaa0, RAIL = 0xd19438, RUST = 0x8a4d37;
const UP = new THREE.Vector3(0, 1, 0);
const v = (x, y, z) => new THREE.Vector3(x, y, z);

/** Construct in metres relative to each existing vessel or crane. */
class Fabrication {
  parts = [];
  fittings = [];
  marks = [];
  lamps = [];
  emitters = [];
  origin = new THREE.Matrix4();

  at(x, z, degrees = 0) {
    this.origin.makeRotationY(THREE.MathUtils.degToRad(degrees)).setPosition(x, 0, z);
  }

  box(x, y, z, w, h, d, color = STEEL, rotation = new THREE.Quaternion()) {
    const matrix = new THREE.Matrix4().compose(v(x, y, z), rotation, v(w, h, d));
    this.parts.push([matrix.premultiply(this.origin), new THREE.Color(color), color === GLASS]);
  }

  beam(a, b, width, color = STEEL, depth = width) {
    const delta = v(...b).sub(v(...a));
    const centre = v(...a).addScaledVector(delta, 0.5);
    this.box(centre.x, centre.y, centre.z, width, delta.length(), depth, color, new THREE.Quaternion().setFromUnitVectors(UP, delta.normalize()));
  }

  pipe(x, y, z, diameter, length, color, axis = 'y') {
    const rotation = new THREE.Quaternion();
    if (axis !== 'y') rotation.setFromUnitVectors(UP, axis === 'z' ? v(0, 0, 1) : v(1, 0, 0));
    const matrix = new THREE.Matrix4().compose(v(x, y, z), rotation, v(diameter, length, diameter));
    this.fittings.push([matrix.premultiply(this.origin), new THREE.Color(color)]);
  }

  // A flat marking on the -Z-facing part of a housing.
  stamp(key, x, y, z, w, h) {
    const matrix = new THREE.Matrix4().makeRotationY(Math.PI).scale(v(w, h, 1)).setPosition(x, y, z);
    this.marks.push({ key, matrix: matrix.premultiply(this.origin) });
  }

  lamp(x, y, z, radius, color = 0xffdb9b, pulse = 0) {
    this.lamps.push({ position: v(x, y, z).applyMatrix4(this.origin), radius, color: new THREE.Color(color), pulse });
  }

  exhaust(x, y, z, scale) {
    this.emitters.push({ type: 'exhaust', position: v(x, y, z).applyMatrix4(this.origin), scale });
  }

  // Fit a luminous panel to the front of a housing. Only the halo faces the camera.
  panel(x, y, z, w, h, side, color, power = 0, range = 0) {
    const lens = new THREE.Matrix4().makeRotationY(side < 0 ? Math.PI : 0).scale(v(w, h, 1));
    lens.setPosition(x, y, z).premultiply(this.origin);
    this.lamp(x, y, z, (w + h) * 0.23, color);
    Object.assign(this.lamps.at(-1), { lens, power, range, normal: v(0, 0, side).transformDirection(this.origin) });
  }

  // Waist-high railings with a kick plate along each exposed edge.
  rail(x, y, z, dx, dz, color = RAIL) {
    const n = Math.ceil(Math.hypot(dx, dz) / 2.8);
    for (let i = 0; i <= n; i++) this.box(x + dx * i / n, y + 0.54, z + dz * i / n, 0.062, 1.08, 0.062, color);
    for (const h of [0.08, 0.56, 1.08]) this.box(x + dx / 2, y + h, z + dz / 2, Math.abs(dx) + 0.06, h < 0.1 ? 0.16 : 0.06, Math.abs(dz) + 0.06, color);
  }

  // Paired floodlights in a louvred case.
  floods(x, y, z, side, power = 0, range = 0, tint = 0xffe4b7) {
    this.box(x, y, z, 1.45, 0.46, 0.42, DARK);
    for (const s of [-1, 1]) {
      this.box(x + s * 0.35, y, z + side * 0.22, 0.59, 0.34, 0.06, ALLOY);
      this.panel(x + s * 0.35, y, z + side * 0.254, 0.56, 0.32, side, tint, power * 0.5, range);
    }
  }
}

/** Access stairs, cable trolley, machinery platform and service catwalks. */
function gantry(m, x, z, yaw, steel, phase) {
  m.at(x, z, yaw);
  m.box(0, 23.38, -0.65, 12.5, 0.22, 1.75, DARK);
  m.rail(-6.24, 23.5, -1.46, 12.48, 0);
  m.box(0, 25.73, -7.55, 7.1, 0.18, 8.8, STEEL);
  m.rail(-3.5, 25.82, -11.9, 7, 0);
  for (const s of [-1, 1]) {
    // Independent pile caps support both bogies without closing the launch channel.
    for (const dz of [0, 12]) {
      m.box(s * 7, -0.32, dz, 3.7, 0.66, 2.4, 0x79746a);
      m.box(s * 7, 0.05, dz, 3.28, 0.14, 1.39, STEEL);
      for (const dx of [-1.03, 1.03]) {
        m.pipe(s * 7 + dx, -1.95, dz, 1.26, 2.8, DARK);
        m.pipe(s * 7 + dx, -0.84, dz, 1.39, 0.26, RUST);
      }
    }
    m.rail(s * 3.52, 25.82, -11.9, 0, 8.65);
    m.rail(s * 2.08, 25.72, -3.4, 0, 41.25, steel);
    m.box(s * 2.64, 27.5, -7.7, 0.12, 1.12, 4.7, DARK);
    for (let i = 0; i < 9; i++) m.box(s * 2.74, 27.54, -9.8 + 0.52 * i, 0.1, 1.1, 0.095, ALLOY);
    m.beam([s * 5.75, 24, 0], [s * 1.85, 24.75, -8.9], 0.28, steel);
    m.beam([s * 5.75, 24, 12], [s * 1.85, 24.75, 25], 0.23, steel);
    m.beam([s * 6.22, 15.4, 0], [s * 2.2, 24, 0], 0.31, steel);
    m.box(s * 6.5, 9.38, 6, 1.48, 0.18, 13.3, STEEL);
    m.rail(s * 7.17, 9.48, -0.5, 0, 13);
    m.floods(s * 4.7, 23.08, -0.76, -1);
    m.floods(s * 6.55, 8.85, -0.61, -1, 220, 15.4);
    // Trolley sheaves and paired hoist cables above the suspended spreader.
    m.box(s * 1.56, 24.08, 15, 0.48, 0.55, 5.6, DARK);
    for (const dz of [-2.45, 2.45]) {
      m.beam([s * 1.53, 24.08, 15 + dz], [s * 1.12, 11.91, 15 + dz], 0.146, DARK);
      m.pipe(s * 1.53, 23.88, 15 + dz, 0.74, 0.46, STEEL, 'x');
      m.box(s * 1.12, 12.1, 15 + dz, 0.42, 0.61, 0.57, STEEL);
    }
    // Parallel cable runs and slim spacers on the outward boom.
    for (let i = 0; i < 7; i++) {
      m.beam([s * 1.8, 25.6, 12 + i * 3.6], [s * 1.8, 24.35, 13.8 + i * 3.6], 0.09, steel);
      m.beam([s * 1.8, 24.35, 13.8 + i * 3.6], [s * 1.8, 25.6, 15.6 + i * 3.6], 0.09, steel);
    }
    m.lamp(s * 1.86, 25.85, 37.9, 0.15, 0xff3516, phase);
  }
  for (let i = 0; i < 6; i++) {
    const y = 9.47 + i * 2.35, a = i % 2 ? 6.8 : 1.4, b = 8.2 - a;
    const at = -6.6 + i * 0.13;
    m.box(at, y - 0.06, a, 1.8, 0.17, 1.58, STEEL);
    m.beam([at, y, a], [at + 0.13, y + 2.35, b], 1.12, DARK, 0.14);
    m.beam([at - 0.56, y + 1, a], [at - 0.43, y + 3.35, b], 0.103, RAIL);
    m.beam([at - 0.56, y + 0.52, a], [at - 0.43, y + 2.87, b], 0.082, RAIL);
    m.beam([at + 0.56, y + 1, a], [at + 0.69, y + 3.35, b], 0.103, RAIL);
    for (let j = 0; j <= 5; j++) {
      for (const side of [-1, 1]) m.box(at + side * 0.56 + j * 0.026, y + 0.5 + 0.47 * j, a + (b - a) * j / 5, 0.092, 1, 0.092, RAIL);
    }
  }
  m.box(-5.82, 23.51, 1.4, 1.8, 0.17, 2.22, STEEL);
  m.box(0, 27.1, -11.04, 4.65, 1.13, 0.1, DARK);
  for (let i = -2; i <= 2; i++) m.box(i, 27.1, -11.15, 0.09, 1.18, 0.09, ALLOY);
  m.box(1.5, 30.75, -8.5, 0.12, 3.5, 0.12, DARK);
  m.box(-1.1, 29.45, -6.3, 1.9, 0.9, 2.3, STEEL);
  m.floods(0, 24.86, -14.12, -1);
  m.box(0, 27.2, -11.29, 3.7, 1.7, 0.22, ALLOY);
  m.stamp(x < 0 ? 'berth5' : x < 40 ? 'berth6' : 'berth7', 0, 27.2, -11.414, 3.7, 1.7);
  // The wire stays bear on the transverse saddle, not empty sky.
  m.box(0, 37.88, 5, 4.1, 0.76, 0.64, steel);
  m.rail(-1.98, 38.24, 5, 3.96, 0, steel);
  m.box(0, 22.9, 13.96, 1.95, 1.35, 0.12, DARK);
  for (const s of [-1, 1]) {
    m.beam([0, 36.3, 5], [s * 1.84, 37.91, 5], 0.24, steel);
    m.pipe(s * 1.72, 37.94, 5, 0.87, 0.45, DARK, 'x');
    // Carriage cab windows and rubber seals.
    m.box(s * 1.11, 22.9, 15.2, 0.08, 1.36, 2.2, DARK);
    m.box(s * 1.16, 22.9, 14.87, 0.055, 1.36, 0.09, ALLOY);
    m.box(s * 0.54, 22.9, 13.89, 0.096, 1.36, 0.1, ALLOY);
    m.box(s * 1.17, 24.09, 15.2, 0.84, 0.18, 2.83, steel);
    m.rail(s * 1.51, 24.19, 13.86, 0, 2.7);
    m.beam([s * 6.4, 10.35, 0.01], [s * 3.7, 12.3, 0.01], 0.13, steel);
    m.beam([s * 3.7, 12.3, 0.01], [s * 6.4, 12.3, 0.01], 0.36, steel);
    m.box(s * 5.38, 11.9, 0, 1.3, 0.72, 0.25, RAIL);
    m.box(s * 6.92, 3.46, -0.52, 0.79, 5.28, 0.19, RAIL);
    for (let i = 0; i < 6; i++) {
      const y = 1.19 + i * 0.84;
      m.beam([s * 6.53, y + 0.32, -0.64], [s * 7.31, y, -0.64], 0.31, DARK, 0.066);
    }
  }
  m.box(0, 23.71, 13.91, 2.62, 0.15, 0.52, steel);
  m.panel(0, 22.9, 13.88, 0.94, 1.15, -1, 0xbbd8ff);
  m.lamp(1.5, 32.59, -8.5, 0.13, 0xff391d, phase);
  m.lamp(0, 39.4, 5, 0.17, 0xff361d, phase);
}

/** The bridge needs silhouettes at several scales, down to the aerials above the radar. */
function freighter(m) {
  m.at(8, 72);
  m.box(-35.5, 20.45, -7.65, 13.8, 0.23, 1.9, DARK);
  m.rail(-42.4, 20.56, -8.55, 13.8, 0, ALLOY);
  m.box(-35.5, 21.82, -8.08, 10.45, 1.29, 0.18, DARK);
  for (let i = 0; i < 9; i++) {
    m.box(-40.6 + i * 1.28, 21.86, -8.2, 0.1, 1.45, 0.15, ALLOY);
    if (i % 3) m.panel(-41.22 + i * 1.28, 21.8, -8.18, 1.06, 0.84, -1, 0xffb468);
  }
  m.rail(-41, 23, -8, 11, 0, ALLOY);
  for (const y of [10, 12.7, 15.4, 18.1]) {
    m.box(-35.7, y, -6.94, 10.7, 0.14, 1.38, STEEL);
    m.rail(-40.8, y, -7.56, 10.2, 0, ALLOY);
    for (const x of [-40, -37, -35, -33]) m.box(x, y - 1.05, -6.58, 0.86, 0.68, 0.21, DARK);
  }
  m.box(-37.5, 28.4, 0, 3.25, 1.1, 4.2, DARK);
  for (const s of [-1, 1]) {
    m.pipe(-37.5 + s * 0.65, 29.6, 0, 0.94, 1.7, DARK);
    m.pipe(-37.5 + s * 0.65, 30.25, 0, 1.02, 0.21, STEEL);
  }
  m.exhaust(-38.15, 30.45, 0, 0.95);
  m.box(-33, 30, 0, 0.14, 6, 0.14, STEEL);
  for (const [y, span] of [[26, 5], [29, 3.8], [31.4, 2.6]]) {
    m.box(-33, y, 0, span, 0.19, span * 0.21, STEEL);
    for (const s of [-1, 1]) m.box(-33 + span * 0.45 * s, y + 0.72, 0, 0.07, 1.48, 0.07, DARK);
  }
  m.lamp(-33, 33.05, 0, 0.17, 0xff3515, 0.9);
  m.rail(-27, 7.55, -7.49, 60, 0, STEEL);
  for (let x = -39; x < 34; x += 5.7) {
    m.box(x, 4, -7.54, 0.35, 5.75, 0.28, DARK);
    m.box(x, 6.05, -7.74, 0.53, 0.45, 0.11, ALLOY);
    m.box(x, 6.05, -7.82, 0.41, 0.31, 0.1, DARK);
  }
  m.box(-2, 5.32, -7.59, 74, 0.27, 0.2, RUST);
  for (let x = -24; x < 32; x += 9) {
    m.box(x, 7.02, -7.62, 0.64, 0.29, 0.3, STEEL);
    m.panel(x, 7.02, -7.78, 0.58, 0.21, -1, 0xffcc84);
  }
}

/** Far bank of the channel, visible between the freighter and western warehouses. */
function farBank(m) {
  m.at(-135, 97, 39);
  m.box(0, -0.5, 0, 164, 5, 32, DARK);
  for (const [x, w, h] of [[-60, 36, 14], [-27, 25, 11], [11, 45, 8], [58, 40, 17]]) {
    m.box(x, h * 0.5, -4, w, h, 21);
    m.box(x, h + 0.45, -3, w + 0.8, 0.9, 23, DARK);
    m.box(x + 5, h + 1.5, -2, 7, 2.4, 7, ALLOY);
    for (let i = 0; i < w - 3; i += 4) {
      m.box(x - w / 2 + i + 2, h - 2, 6.65, 3.65, 1.5, 0.4, DARK);
      if (i % 12 === 0) m.panel(x - w / 2 + i + 2, h - 2, 6.95, 2.6, 0.62, 1, 0xffac56);
    }
  }
  // Two loading derricks. Paired chords and diagonal webs carry the inclined booms.
  for (const [x, length, rise, phase] of [[-23, 26, 17, 0.75], [19, 16, 23, 0.33]]) {
    for (const s of [-1, 1]) {
      m.beam([x + s * 4, 2, 10], [x + s * 1.5, 15, 10], 1.6);
      m.beam([x, 18 + s * 0.93, 10], [x + length, 18 + rise + s * 0.52, 10], 0.49);
    }
    for (let j = 0; j < 12; j++) {
      const t = j / 12, u = (j + 1) / 12, delta = j % 2 ? 0.77 : -0.77;
      m.beam([x + t * length, 18 + rise * t + delta, 10], [x + u * length, 18 + rise * u - delta, 10], 0.22, DARK);
    }
    m.box(x - 2, 15.5, 10, 9, 4.4, 4.1);
    m.box(x + 1.5, 18.5, 12, 3.5, 2.3, 2, DARK);
    m.beam([x - 6.4, 17, 10], [x - 5, 25, 10], 0.52);
    m.beam([x - 5, 25, 10], [x + length, 18 + rise, 10], 0.16, DARK);
    m.box(x + length, 13 + rise, 10, 0.19, 10, 0.19, DARK);
    m.box(x + length, 8 + rise, 10, 0.89, 1.47, 0.8);
    m.lamp(x + length, 19 + rise, 10, 0.25, 0xff3821, phase);
  }
  for (const [x, h] of [[-48, 36], [-42, 27], [61, 30]]) {
    m.pipe(x, h / 2, -4, 2.8, h, STEEL);
    for (const y of [1, 5, 9]) m.pipe(x, h - y, -4, 2.86, 2, RUST);
    m.pipe(x, h - 3, -4, 4.3, 0.35, DARK);
    m.pipe(x, h + 0.18, -4, 3.05, 0.5, DARK);
    if (x === -48 || x === 61) m.exhaust(x, h + 0.43, -4, 1.55);
    m.lamp(x, h + 0.5, -4, 0.26, 0xff3010, 0.12);
  }
  // The elevated steam mains lead back from the boiler house to the processing sheds.
  for (const [y, tint] of [[10, ALLOY], [11.35, RUST]]) {
    m.pipe(20, y, 7.7, 1.12, 101, tint, 'x');
    for (const x of [-30.5, 70.5]) m.pipe(x, (y + 2) / 2, 7.7, 1.22, y - 1, tint);
  }
  for (let x = -29; x < 71; x += 9) {
    m.box(x, 6.2, 8.82, 0.64, 8.6, 0.67, DARK);
    m.box(x, 9.26, 7.7, 0.61, 0.53, 3.1, DARK);
    m.beam([x, 6, 8.82], [x + 3.6, 9.25, 8.82], 0.36, STEEL);
  }
  for (const x of [40, 47, 54]) {
    m.pipe(x, 19.5, 1, 5.91, 5, ALLOY);
    m.pipe(x, 22.07, 1, 6.34, 0.33, DARK);
    m.pipe(x, 23.15, 1, 1.04, 2.4, STEEL);
  }
  m.box(47, 22.38, 4.13, 23, 0.34, 1.64, STEEL);
  m.rail(35.5, 22.56, 4.88, 23, 0);

  // Work in the end wall's frame, looking down the channel from the boiler hall.
  m.origin.multiply(new THREE.Matrix4().makeTranslation(78, 0, -4));
  m.origin.multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
  m.box(-1.25, 18.84, 6.08, 13, 2.28, 8.7, STEEL);
  m.beam([-7.98, 20.02, 6.06], [5.52, 20.95, 6.06], 0.42, DARK, 9.5);
  m.box(2.4, 20.08, 6.08, 5.18, 1.06, 8.54, STEEL);
  for (const x of [-6.1, -3.12, -0.14, 2.84]) m.box(x, 18.95, 1.61, 2.63, 1.28, 0.27, DARK);
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 2.84;
    m.box(x, 13.94, -0.16, 2.68, 2.01, 0.39, DARK);
    m.box(x, 10.27, -0.16, 2.68, 1.62, 0.39, DARK);
    if ([0, 1, 4, 6].includes(i)) litWindow(m, x, 13.94, -0.38, 2.36, 1.44, i === 4 ? 0x99754a : 0xbd8049);
    if (i > 1 && i < 5) litWindow(m, x, 10.27, -0.38, 2.36, 1.12, 0x755237);
  }
  for (const x of [-10.12, -4.26, 4.26, 10.12]) m.box(x, 9.3, -0.46, 0.48, 15.6, 1.02, STEEL);
  m.box(0, 12.46, -0.92, 21.3, 0.34, 1.91, DARK);
  m.rail(-10.5, 12.63, -1.83, 21, 0, STEEL);
  m.rail(-10.5, 17.9, -0.33, 21, 0, DARK);
  for (const x of [-7.34, -6.47]) {
    m.pipe(x, 10.1, -1.15, 0.57, 16.68, RUST);
    m.pipe(x, 18.38, -0.24, 0.63, 2.4, RUST, 'z');
  }
  for (const x of [7, 9]) {
    m.pipe(x, 19.58, 2, 1.31, 3.8, STEEL);
    m.pipe(x, 21.35, 2, 1.7, 0.5, DARK);
  }
  m.box(8.12, 22.33, 5, 0.13, 9.88, 0.13, DARK);
  for (const y of [23, 24.45, 25.9]) m.box(8.12, y, 5, 2.33, 0.15, 0.17, DARK);
}

/** An illuminated pane with the sash in front of the lens. No extra point lights. */
function litWindow(m, x, y, z, w, h, tint) {
  const level = 0.28 + 0.17 * Math.sin(x * 12.6 + y * 2.83);
  m.panel(x, y, z, w, h, -1, new THREE.Color(tint).multiplyScalar(level));
  m.box(x, y, z - 0.067, 0.127, h + 0.12, 0.097, DARK);
  m.box(x, y + h * 0.15, z - 0.06, w + 0.12, 0.105, 0.098, DARK);
  if (level < 0.21) m.box(x, y + h * 0.38, z - 0.09, w, h * 0.32, 0.16, STEEL);
}

/** Match the existing 1.5 x 1.7 m recesses of the baked factory blocks. */
function productionFloor(m, width, storey, bays, tint) {
  const count = Math.floor(width / 3.2);
  for (const index of bays) {
    const x = (index + 0.5) * width / count - width / 2;
    litWindow(m, x, 2.05 + storey * 3.3, -0.063, 1.33, 1.43, tint);
  }
}

function westWorks(m) {
  // West warehouse. The feed ducts and extraction fans sit above the upper storey.
  m.at(-56, 19, -90);
  productionFloor(m, 22, 2, [0, 1, 2], 0xb37743);
  productionFloor(m, 22, 2, [4], 0x71523e);
  productionFloor(m, 22, 1, [2, 4, 5], 0x70858c);
  m.box(0, 12.49, 0, 22.6, 0.32, 0.72, DARK);
  m.box(-1.2, 10.29, -0.44, 19, 0.31, 1.16, STEEL);
  for (const x of [-10.64, -3.67, 3.67, 10.64]) m.box(x, 6.21, -0.31, 0.37, 12.4, 0.65, DARK);
  m.box(-3.6, 13.79, 4.7, 9, 3.28, 5.5, STEEL);
  m.box(-3.6, 15.59, 4.7, 9.73, 0.4, 6.18, DARK);
  for (const x of [-6.49, -3.6, -0.71]) {
    m.box(x, 13.91, 1.83, 2.31, 1.79, 0.37, DARK);
    for (let j = 0; j < 4; j++) m.box(x, 13.33 + j * 0.38, 1.6, 2.41, 0.14, 0.21, STEEL);
  }
  for (const x of [3.2, 5.9]) {
    m.pipe(x, 13.52, 3.18, 2.25, 2.47, STEEL);
    m.pipe(x, 14.77, 3.18, 2.56, 0.34, DARK);
    m.pipe(x, 15.29, 3.18, 1.74, 0.77, STEEL);
  }
  m.rail(-8.3, 12.5, 0.75, 17.68, 0, STEEL);
  m.box(8.3, 8.23, -0.82, 1.18, 13.25, 1.51, ALLOY);
  m.box(8.3, 14.29, 1.58, 1.21, 1.21, 5.96, ALLOY);
  for (const y of [6, 8.5, 11, 13.55]) m.box(8.3, y, -0.82, 1.34, 0.16, 1.66, DARK);

  // Sawtooth roof of the taller spinning shed one block inland.
  m.at(-88, -2, -90);
  productionFloor(m, 36, 6, [0, 3, 4, 7, 8, 10], 0x8b673c);
  productionFloor(m, 36, 5, [2, 5, 6], 0x677b86);
  m.box(0, 24.48, 0, 36.8, 0.43, 0.92, STEEL);
  for (let x = -17.5; x < 17; x += 7) {
    m.beam([x, 24.77, 10], [x + 7, 27.36, 10], 0.39, DARK, 20.72);
    m.box(x + 6.74, 25.76, 10, 0.38, 2.93, 19.7, STEEL);
    m.box(x + 4.93, 25.36, 10, 3.45, 1.89, 19.61, STEEL);
    m.box(x + 2.1, 24.72, 10, 2.62, 0.87, 19.61, STEEL);
    m.box(x, 15, -0.22, 0.5, 19.26, 0.67, STEEL);
  }
  m.at(-54, 2);
  for (const y of [20, 31.6]) {
    m.pipe(0, y, 0, 4.34, 0.28, DARK);
    roundRail(m, y + 0.14, 2.09, 8);
  }
  for (const x of [-0.32, 0.32]) m.box(x, 17.91, 1.92, 0.10, 35.93, 0.12, DARK);
  for (let i = 4; i <= 34; i += 3) m.box(0, i, 1.6, 0.81, 0.16, 0.97, DARK);
  for (let i = 13; i <= 36; i += 0.44) m.box(0, i, 1.92, 0.69, 0.078, 0.078, STEEL);
}

function roundRail(m, h, radius, n) {
  const step = 2 * Math.PI / n;
  const point = (i, y) => [Math.cos(i * step) * radius, y, Math.sin(i * step) * radius];
  for (let i = 0; i < n; i++) {
    m.beam(point(i, h), point(i, h + 1.18), 0.091, STEEL);
    m.beam(point(i, h + 1.18), point(i + 1, h + 1.18), 0.093, STEEL);
    if (i >= n / 2) m.beam(point(i, h + 0.63), point(i + 1, h + 0.63), 0.061, RAIL);
  }
}

/** Safety rail and hatch wraps on the three eastern silos. */
function binTop(m, x, z, h) {
  m.at(x, z, 90);
  roundRail(m, h, 4.06, 12);
  // Air slide and dust extraction lines clamped to the existing bands.
  for (const i of [-1, 1]) {
    m.pipe(0.49 * i, h * 0.5, -4.46, i < 0 ? 0.5 : 0.36, h + 1, i < 0 ? ALLOY : RUST);
    m.pipe(0.49 * i, h + 0.48, -2.78, i < 0 ? 0.52 : 0.38, 3.68, i < 0 ? ALLOY : RUST, 'z');
  }
  for (let y = 7; y < h; y += 4) m.box(0, y, -4.47, 1.86, 0.22, 0.81, DARK);
  m.box(0, h + 2.45, 0, 2.89, 0.28, 2.85, STEEL);
  m.pipe(0.47, h + 3.07, 0.38, 0.74, 1.02, DARK);
  m.pipe(0.47, h + 3.6, 0.38, 0.98, 0.18, STEEL);
  m.box(0, h + 1.47, -1.31, 1.91, 0.84, 0.31, DARK);
  m.panel(0, h + 1.47, -1.49, 1.62, 0.33, -1, 0xdb9b56);
}

/** Bulk loading conveyor from the transfer house to the two shore bins. */
function eastWorks(m) {
  binTop(m, 58, 2, 22);
  binTop(m, 58, 11.5, 22);
  binTop(m, 67, 6.5, 25);
  m.at(58, 2, 90);
  m.box(-4.75, 22.14, 0, 9.51, 0.33, 2.87, DARK);
  m.rail(-9.5, 22.31, -1.4, 9.5, 0);
  m.box(-4.75, 23.07, 0, 9.51, 0.95, 0.97, RUST);
  m.at(67, 6.5);
  m.box(-1.42, 27.57, 0, 0.15, 5.35, 0.15, DARK);
  m.lamp(-1.42, 30.29, 0, 0.19, 0xff311b, 0.36);
  m.at(58, 11.5, -32);
  const line = (x, y, z) => [x, 23.4 - x * 0.25 + y, z];
  m.beam(line(0, 0, 0), line(24, 0, 0), 1.12, STEEL, 1.94);
  m.beam(line(0, 0.66, 0), line(24, 0.66, 0), 0.18, DARK, 2.81);
  m.beam(line(0, -1.65, 0), line(24, -1.65, 0), 0.29, DARK, 2.46);
  for (const side of [-1, 1]) {
    const z = side * 1.15;
    m.beam(line(0, -0.55, z), line(24, -0.55, z), 0.23, RUST);
    for (let i = 0; i < 12; i++) {
      const y = i % 2 ? -1.65 : -0.55;
      m.beam(line(i * 2, y, z), line(i * 2 + 2, -2.2 - y, z), 0.139, RUST);
      if (i % 2) m.box(...line(i * 2, -0.52, z), 0.16, 2.47, 0.17, DARK);
    }
    if (side === 1) for (const x of [4, 10, 16]) m.panel(...line(x, 0.23, z), 0.74, 0.21, 1, 0xf4c384);
  }
  // End x=78.35, z=24.22 coincides with the room above the process floor.
  m.at(74, 27, 90);
  productionFloor(m, 26, 2, [0, 2, 3, 4, 7], 0xc9833c);
  productionFloor(m, 26, 1, [0, 1, 6], 0x728898);
  m.box(0, 13.51, 0, 26.54, 0.39, 0.98, DARK);
  // Pipe rack on the windowless strip above the upper production floor.
  for (const y of [10.92, 11.72]) m.pipe(0, y, -0.73, 0.57, 25.1, y < 11 ? RUST : STEEL, 'x');
  for (let i = -3; i <= 3; i++) {
    const x = i * 3.25;
    m.box(x, 11.48, -1.09, 0.21, 2.07, 0.21, DARK);
    m.beam([x, 9.54, 0], [x, 10.49, -1.09], 0.18, DARK);
    m.box(x, 10.49, -0.52, 0.27, 0.21, 1.36, DARK);
  }
  m.box(2.78, 16.06, 4.36, 6.38, 6.11, 6.24, STEEL);
  m.box(2.78, 19.26, 4.36, 6.97, 0.37, 7.05, DARK);
  m.box(2.78, 18.1, 1.16, 5.89, 1.3, 0.25, DARK);
  for (const x of [0.85, 2.78, 4.71]) litWindow(m, x, 18.1, 1.01, 1.61, 0.88, 0xffb768);
  m.rail(-0.39, 19.47, 1.36, 6.4, 0, DARK);
  m.rail(-12.57, 13.7, -0.24, 12, 0, STEEL);
  m.box(-7.8, 14.64, 3.19, 6.34, 2.37, 4.92, DARK);
  for (const x of [-10, -7.8, -5.6]) {
    m.pipe(x, 16.31, 3.19, 1.45, 1.06, STEEL);
    m.pipe(x, 16.85, 3.19, 1.82, 0.27, DARK);
  }
  m.pipe(-11.57, 8.42, -0.56, 1.05, 13.61, ALLOY);
  m.pipe(-11.57, 15.12, 0.65, 1.07, 3.25, ALLOY, 'z');
  m.box(-10.28, 8.82, -0.62, 0.37, 10.42, 0.88, STEEL);

  // North of the bins, the brick mill above the alley has a continuous roof vent.
  m.at(62, -27, 90);
  productionFloor(m, 26, 4, [1, 3, 4, 5], 0xc79971);
  productionFloor(m, 26, 3, [1, 2, 6], 0xbc8d51);
  productionFloor(m, 26, 1, [0, 5, 6], 0x8fa3a9);
  m.box(0, 18.45, 0, 26.92, 0.43, 0.86, DARK);
  m.box(0, 19.62, 8.1, 24.7, 3.17, 5.1, STEEL);
  m.box(0, 20.1, 5.55, 24.4, 1.36, 0.32, DARK);
  m.box(0, 21.36, 8.1, 25.83, 0.46, 6.07, DARK);
  for (let x = -12; x <= 12; x += 3) m.box(x, 20.11, 5.28, 0.24, 2.17, 0.57, STEEL);
  for (const x of [-12.66, -3.25, 9.75]) {
    m.box(x, 10.76, -0.29, 0.46, 15.29, 0.8, DARK);
    m.pipe(x, 11.35, -0.73, 0.34, 14.03, RUST);
  }
}

/** Return the visible fittings and the light positions that match them. */
export function harbourDetail(noise, props = []) {
  const m = new Fabrication();
  gantry(m, -30, 47, 0, RUST, 0.2);
  gantry(m, 18, 48, 0, STEEL, 0.6);
  gantry(m, 66, 50, -8, RUST, 0.85);
  freighter(m);
  farBank(m);
  westWorks(m);
  eastWorks(m);
  decorateQuay(m);
  m.at(0, 0);
  decorateLamps(m, props);
  // Floods bolted to the brick piers between the bays of the main hall.
  for (const x of [-15, -9, -3, 3, 9, 15, 21]) {
    m.beam([x, 5.4, 10], [x, 6.15, 10.8], 0.09, DARK);
    m.box(x, 6.14, 10.43, 0.1, 0.12, 0.83, STEEL);
    m.box(x, 5.99, 10.84, 0.74, 0.33, 0.26, DARK);
    m.box(x, 5.89, 10.99, 0.64, 0.16, 0.055, ALLOY);
    if (x === -3) continue; // One unlit fitting between the working bays.
    const cool = x === -9 || x === 15;
    m.panel(x, 5.89, 11.022, 0.62, 0.145, 1, cool ? 0xb5dbff : 0xffce88, cool ? 85 : 66, 9.8);
    m.lamps.at(-1).radius *= cool ? 0.88 : 0.68;
  }
  // Outreach brackets on the four utility poles along the yard fence.
  for (const [x, z] of [[-43, 31.3], [-21.5, 31.4], [7.6, 31.3], [36.4, 31.2]]) {
    m.box(x, 5.22, z - 0.65, 0.09, 0.11, 1.39, STEEL);
    m.beam([x, 4.48, z], [x, 5.22, z - 1.1], 0.065, DARK);
    m.box(x, 5.18, z - 1.39, 0.85, 0.39, 0.35, DARK);
    m.box(x, 5.11, z - 1.57, 0.79, 0.21, 0.04, ALLOY);
    m.panel(x, 5.11, z - 1.594, 0.77, 0.19, -1, x > 30 ? 0xbadfff : 0xffbf72, 106, 10.8);
  }
  for (const [x, z, y] of [[-54, 2, 36], [43, -44, 40]]) m.lamp(x, y + 0.11, z, 0.22, 0xff250b, 0.45);
  const finish = portFinish(noise);
  const batch = (name, geometry, parts) => {
    geometry.setAttribute('glazing', new THREE.InstancedBufferAttribute(Uint8Array.from(parts, (part) => part[2] ? 1 : 0), 1));
    const result = new THREE.InstancedMesh(geometry, finish, parts.length);
    parts.forEach(([matrix, tint], i) => { result.setMatrixAt(i, matrix); result.setColorAt(i, tint); });
    result.name = name;
    result.receiveShadow = result.castShadow = true;
    return result;
  };
  const mesh = batch('Port steelwork', new THREE.BoxGeometry(), m.parts);
  mesh.add(batch('Quay fittings', new THREE.CylinderGeometry(0.5, 0.5, 1, 12), m.fittings));
  const signs = portMarkings(m.marks);
  if (signs) mesh.add(signs);
  const panels = m.lamps.filter((lamp) => lamp.lens);
  const lenses = new THREE.InstancedMesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
    name: 'Floodlight glass', color: new THREE.Color(7, 7, 7), fog: false,
  }), panels.length);
  panels.forEach(({ lens, color }, i) => { lenses.setMatrixAt(i, lens); lenses.setColorAt(i, color); });
  lenses.name = 'Floodlight panels';
  lenses.raycast = () => {};
  return { mesh, lenses, lamps: m.lamps, emitters: m.emitters };
}
