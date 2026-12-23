/**
 * Process equipment in the transfer hall. Positions match hall_shell and mezzanine
 * in tools/level_parts.py. All runs follow solid walls or sit above the operators.
 */
import * as THREE from 'three';
import { PropModel } from '../game/PropModel.js';

const STEEL = 0x565e5c, OXIDE = 0x9b4931, PRIMER = 0x506a65, DARK = 0x262926;
const GALV = 0xaaa99c, SAFETY = 0xd39537, RUBBER = 0x16181a, IVORY = 0xdbdac3;
const HALF = Math.PI / 2, TAU = Math.PI * 2;
const v = (x, y, z) => new THREE.Vector3(x, y, z);

/** One small atlas for painted walls, crane identification and vitreous enamel plates. */
function markings() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  function block(x, y, w, h, color) { c.fillStyle = color; c.fillRect(x, y, w, h); }
  function label(value, x, y, w, h, color) {
    c.fillStyle = color;
    c.font = '700 120px "Barlow C", Arial, sans-serif';
    const metrics = c.measureText(value);
    c.save(); c.translate(x, y + h); c.scale(w / metrics.width, h / metrics.actualBoundingBoxAscent);
    c.fillText(value, 0, 0); c.restore();
  }
  const shell = '#ece2bf', black = '#282723', gold = '#ebb348', green = '#306257';
  label('SALTWORKS', 5, 5, 745, 154, shell);
  // The lower stripe and cut letters belong to the same old stencil.
  block(9, 174, 107, 44, '#d57d43'); block(641, 174, 107, 44, '#d57d43');
  label('KESTREL SOUND    /    TRANSFER HALL', 130, 176, 499, 39, shell);
  label('02', 777, 5, 238, 209, shell);
  for (const x of [71, 296, 395, 536, 624, 844, 955]) c.clearRect(x, 0, 3, 159);
  c.clearRect(0, 98, 1024, 4);
  // Small and large losses in the paint. The alpha-tested holes expose the original wall.
  let state = 42;
  const rand = () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
  for (let n = 0; n < 460; n++) {
    const x = rand() * 1024, y = rand() * 218, r = 1 + rand() ** 3 * 11;
    for (let j = 0; j < 11; j++) c.clearRect(x + rand() * r, y + rand() * r * 1.5, 0.5 + rand() * 2.4, 1 + rand() * 3.8);
  }
  block(2, 232, 318, 87, gold); label('SWL    12.5 t', 18, 244, 286, 62, black);
  block(327, 232, 183, 87, shell); block(330, 235, 177, 81, green);
  label('HALL  02', 342, 253, 154, 45, shell);
  block(518, 232, 504, 87, black);
  for (let i = 0; i < 7; i++) {
    const x = 519 + i * 72;
    c.beginPath(); c.moveTo(x, 318); c.lineTo(x + 33, 318); c.lineTo(x + 71, 233); c.lineTo(x + 38, 233);
    c.closePath(); c.fillStyle = gold; c.fill();
  }
  ['MARKET', 'DISPATCH', 'ROOF'].forEach((name, i) => {
    const x = 256 * i;
    block(x + 2, 327, 252, 77, shell); block(x + 5, 330, 246, 71, green);
    label(name, x + 16, 343, 161, 45, shell);
    block(x + 210, 345, 6, 42, shell);
    for (let j = 0; j < 20; j++) block(x + 210 - j, 344 + j, 6 + j * 2, 3, shell);
  });
  // A grease-pencil shift board over the foreman's desk.
  block(770, 327, 191, 77, '#ded7b9'); block(770, 327, 191, 17, green);
  label('CRANE 02    /    SHIFT LOG', 777, 330, 132, 10, shell);
  for (let i = 0; i < 6; i++) {
    const y = 345 + i * 10;
    block(770, y, 191, 1, '#8c927e');
    label('0' + (i + 1), 774, y + 2, 9, 6, black);
    for (let j = 0; j < 6; j++) {
      const x = 786 + j * 29;
      block(x, y, 1, 10, '#848979');
      if (rand() > 0.8 || i === 5) continue;
      block(x + 3, y + 2, 4 + rand() * 15, 2, j === 4 ? '#983e29' : '#515456');
      block(x + 3, y + 6, 4 + rand() * 12, 1, '#515456');
    }
  }
  block(965, 327, 58, 77, shell); block(967, 329, 54, 11, '#a7422a');
  label('D E P O T', 970, 331, 47, 7, shell);
  for (let i = 0; i < 11; i++) block(969, 345 + i * 5, 12 + rand() * 39, 2, '#646355');
  block(3, 415, 370, 94, shell); block(5, 417, 366, 38, '#ac3725');
  label('DANGER', 62, 421, 250, 29, shell); label('HIGH  VOLTAGE', 20, 463, 331, 37, black);
  for (let i = 0; i < 6; i++) {
    block(384 + i * 106, 415, 100, 94, '#244542');
    label('0' + (i + 1), 395 + i * 106, 430, 78, 62, shell);
  }
  const pixels = c.getImageData(0, 0, 1024, 512), data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const onWall = i < 224 * 1024 * 4;
    const wear = onWall ? 0.78 + rand() * 0.41 : 0.81 + rand() * 0.25;
    for (let j = i; j < i + 3; j++) data[j] *= wear;
    if (onWall && rand() < 0.03) data[i + 3] = 0;
  }
  c.putImageData(pixels, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, alphaTest: 0.47, roughness: 0.84 });
  mat.name = 'Transfer hall stencils';
  return mat;
}

/** Use the level's noise for drips and worn paint at two scales in physical units. */
function steel(noise) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.61, metalness: 0.26 });
  mat.name = 'Hall pipework';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.finish = { value: noise };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 finishUV;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        finishUV = vec3( position.xy + position.z * vec2( 0.71, 0.78 ), uv.x );`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 finishUV; uniform sampler2D finish;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 runs = texture2D( finish, finishUV.xy * vec2( 0.7, 0.22 ) ).rgb;
        vec3 pits = texture2D( finish, finishUV.xy * 2.9 ).rgb;
        float flake = finishUV.z * smoothstep( 0.63, 0.69, runs.r * 0.55 + pits.g * 0.45 );
        diffuseColor.rgb *= 0.60 + 0.43 * runs.g + 0.43 * pits.r;
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.145, 0.056, 0.025 ) * ( 0.36 + pits.b ), flake * 0.86 );`);
  };
  return mat;
}

/** Merged fittings. Labels share their own cutout material and never cast shadows. */
class Mill extends PropModel {
  ink = new PropModel();
  glass = new PropModel();
  lamps = [];

  plate(x, y, z, w, h, uv, turn = 0, tint = 0xffffff) {
    const geom = new THREE.PlaneGeometry(w, h).rotateY(turn);
    const [u, t, width, height] = uv, coord = geom.attributes.uv;
    for (let i = 0; i < 4; i++) coord.setXY(i, (u + coord.getX(i) * width) / 1024, 1 - (t + (1 - coord.getY(i)) * height) / 512);
    this.ink.add(geom, tint, x, y, z);
  }

  pipe(x, y, z, radius, length, color) {
    this.add(new THREE.CylinderGeometry(radius, radius, length, radius < 0.05 ? 6 : 12).rotateZ(HALF), color, x, y, z);
  }

  ring(x, y, z, radius, thickness, color) {
    this.add(new THREE.TorusGeometry(radius, thickness, 4, 20), color, x, y, z);
  }

  light(x, y, color, z = -7.35, facing = 1) {
    if (facing) this.box(x, y + 0.055, z - facing * 0.23, 0.084, 0.075, 0.46, DARK);
    this.box(x, y + 0.054, z, 0.92, 0.119, 0.22, STEEL);
    this.box(x, y - 0.034, z, 0.82, 0.085, 0.14, IVORY);
    this.glass.box(x, y - 0.034, z, 0.821, 0.088, 0.145, color);
    for (const s of [-1, 1]) this.box(x + s * 0.393, y - 0.024, z, 0.035, 0.124, 0.176, DARK);
    this.lamps.push({ position: v(x, y - 0.084, z + facing * 0.08), radius: 0.17, power: 21, color: new THREE.Color(color),
      normal: facing ? v(0, 0, facing) : v(0, -1, 0), range: 4.45, lens: true });
  }
}

/** The dark fan recesses sit behind angled blades and concentric guards. */
function extractor(m, x, y) {
  m.box(x, y, -7.706, 1.78, 1.78, 0.18, STEEL);
  m.cylinder(x, y, -7.608, 0.78, 0.05, RUBBER, HALF);
  for (let i = 0; i < 8; i++) {
    const angle = TAU * i / 8;
    m.add(new THREE.BoxGeometry(0.23, 0.63, 0.025).rotateY(0.39).translate(0, 0.41, 0).rotateZ(angle), PRIMER, x, y, -7.535);
    m.cylinder(x + Math.cos(angle) * 0.81, y + Math.sin(angle) * 0.81, -7.58, 0.036, 0.12, GALV, HALF);
  }
  m.ring(x, y, -7.486, 0.77, 0.061, STEEL);
  for (let i = 1; i <= 5; i++) m.ring(x, y, -7.422, i * 0.12 + 0.076, 0.011, DARK);
  for (let i = 0; i < 4; i++) m.box(x, y, -7.417, 0.024, 1.58, 0.022, DARK, 0, i * Math.PI / 4);
  m.cylinder(x, y, -7.47, 0.142, 0.19, GALV, HALF);
  m.cylinder(x, y, -7.365, 0.098, 0.026, DARK, HALF);
}

/** North wall header and mezzanine services. Gaps leave the roof exit and ladder clear. */
function services(m) {
  for (const [y, r, tint] of [[7.94, 0.203, GALV], [7.43, 0.105, OXIDE], [7.14, 0.063, STEEL]]) {
    m.pipe(3, y, -7.43, r, 41.4, tint);
    for (let x = -15; x <= 21; x += 6) {
      m.pipe(x, y, -7.43, r + 0.018, 0.092, DARK);
      m.box(x, y, -7.664, 0.103, 0.13, 0.27, DARK);
      if (r > 0.1) for (const dx of [-0.061, 0.061]) m.pipe(x + dx, y, -7.43, r + 0.038, 0.046, STEEL);
    }
  }
  for (let x = -15; x <= 21; x += 6) {
    m.box(x, 7.57, -7.186, 0.073, 1.31, 0.06, STEEL);
    for (const y of [6.91, 8.22]) m.box(x, y, -7.46, 0.064, 0.076, 0.68, STEEL);
  }
  for (const x of [-16.9, 22.83]) {
    m.cylinder(x, 5.26, -7.451, 0.101, 4.42, OXIDE);
    for (const y of [3.28, 4.46, 4.57, 6.05, 7.31]) m.cylinder(x, y, -7.451, 0.14, 0.072, DARK);
    m.cylinder(x, 4.2, -7.3, 0.058, 0.28, STEEL, HALF);
    m.ring(x, 4.2, -7.173, 0.19, 0.025, OXIDE);
    for (const angle of [0, 1.047, 2.094]) m.box(x, 4.2, -7.174, 0.031, 0.38, 0.028, OXIDE, 0, angle);
  }
  extractor(m, -2.81, 4.92); extractor(m, 20.14, 4.85);
  for (const [start, end] of [[-17.6, 3.55], [5.45, 23.6]]) {
    for (const y of [3.23, 3.34]) m.pipe((start + end) / 2, y, -7.724, 0.035, end - start, GALV);
    for (let x = start + 0.28; x < end; x += 2.22) m.box(x, 3.28, -7.717, 0.05, 0.29, 0.083, STEEL);
  }
  for (const x of [-12.76, -5.28, 1.38, 6.4, 15.86, 21.76]) {
    for (const dx of [-0.055, 0.055]) {
      m.cylinder(x + dx, 3.71, -7.711, 0.034, 0.922, STEEL);
      m.cylinder(x + dx, 5.902, -7.711, 0.034, 2.552, STEEL);
    }
    for (const y of [3.86, 5.23]) m.box(x, y, -7.707, 0.25, 0.052, 0.115, GALV);
    if (x === 6.4) continue; // Existing exposed distribution box.
    m.box(x, 4.31, -7.655, 0.36, 0.62, 0.218, DARK);
    m.box(x, 4.62, -7.695, 0.219, 0.114, 0.139, DARK);
    m.box(x, 4.31, -7.535, 0.34, 0.589, 0.031, PRIMER);
    m.plate(x, 4.32, -7.516, 0.265, 0.082, [3, 415, 370, 94]);
    for (const dy of [-0.24, 0.24]) m.box(x, 4.31 + dy, -7.51, 0.2, 0.017, 0.019, GALV);
  }
  m.plate(-9.02, 4.64, -7.788, 5.39, 1.64, [2, 1, 751, 221], 0, 0xd0c6b7);
  m.plate(14.02, 4.65, -7.788, 1.82, 1.73, [775, 1, 245, 220], 0, 0xbdb5a5);
  for (const [x, y, z, label] of [[-4.5, 2.83, -5.34, 0], [12, 2.83, -5.34, 1], [4.5, 5.66, -7.739, 2]]) {
    m.box(x, y, z, 1.52, 0.455, 0.071, DARK);
    m.plate(x, y, z + 0.038, 1.48, 0.425, [label * 256 + 2, 327, 252, 77]);
  }
  for (const x of [-10.4, -0.88, 7.94, 17.09]) m.plate(x, 2.89, -5.34, 1.19, 0.143, [518, 232, 504, 87]);
  m.light(-9, 5.81, 0xffca87); m.light(4.5, 6.01, 0xb8deff); m.light(14, 5.8, 0xffcb8f);
}

/** Festoon power leads, cross-travel warnings and numbered column plates. */
function lifting(m, beam) {
  if (beam) {
    const { x, z } = beam.position;
    for (const s of [-1, 1]) {
      m.box(x + s * 1.204, 8.03, z, 0.124, 0.70, 12.4, SAFETY);
      m.plate(x + s * 1.274, 8.03, z, 3.64, 0.669, [2, 232, 318, 87], s * HALF);
      for (const side of [-1, 1]) {
        m.plate(x + s * 1.274, 8.03, z + side * 4, 3.51, 0.664, [518, 232, 504, 87], s * HALF);
        for (let i = 0; i < 4; i++) {
          const at = z + side * (1.8 + i * 1.47);
          m.box(x + s * 1.301, 8.03, at, 0.08, 0.745, 0.065, DARK);
          m.box(x + s * 0.91, 7.68, at, 0.815, 0.081, 0.071, STEEL);
        }
      }
    }
    m.box(x - 1.32, 7.57, z, 0.128, 0.112, 12.65, STEEL);
    for (let j = 0; j <= 10; j++) {
      const at = z - 5.8 + j * 0.79;
      m.box(x - 1.316, 7.47, at, 0.19, 0.165, 0.162, OXIDE);
      if (j === 10) break;
      m.cable(RUBBER, 0.032, [[x - 1.32, 7.47, at], [x - 1.38, 6.63, at + 0.17],
        [x - 1.34, 6.49, at + 0.41], [x - 1.32, 6.68, at + 0.71], [x - 1.32, 7.47, at + 0.79]]);
    }
  }
  for (let i = 0; i < 6; i++) {
    const x = i * 6 - 12;
    for (const s of [-1, 1]) {
      m.box(x + s * 0.152, 3.64, 1.15, 0.05, 0.493, 0.43, IVORY);
      m.plate(x + s * 0.183, 3.64, 1.15, 0.401, 0.464, [384 + i * 106, 415, 100, 94], s * HALF, 0xd5d1b8);
      m.plate(x + s * 0.14, 0.777, 1.15, 0.27, 0.39, [526, 232, 135, 87], s * HALF);
    }
  }
}

/** The shift office sits on the existing desk. A radio, log, binders and pinned work orders. */
function foreman(m, desk) {
  if (!desk) return;
  const { x, z } = desk.position, y = desk.position.y + desk.max[1] * desk.scale;
  m.light(x, y + 1.43, 0xc7dffe);
  m.box(x, y + 0.75, -7.752, 1.81, 0.98, 0.092, STEEL);
  m.box(x, y + 0.75, -7.703, 1.75, 0.92, 0.015, 0x825f40);
  m.plate(x, y + 0.852, -7.684, 1.61, 0.647, [770, 327, 191, 77]);
  for (const dx of [-0.73, 0.26, 0.45, 0.74]) {
    m.plate(x + dx, y + 0.416, -7.679, 0.153, 0.213, [965, 327, 58, 77]);
    m.cylinder(x + dx, y + 0.508, -7.666, 0.012, 0.019, OXIDE, HALF);
  }
  for (let i = 0; i < 4; i++) {
    const at = x + 0.51 + i * 0.072;
    m.box(at, y + 0.156, z - 0.14, 0.069, 0.312, 0.25, [RUBBER, OXIDE, DARK, PRIMER][i]);
    m.box(at, y + 0.204, z - 0.011, 0.05, 0.134, 0.005, IVORY);
    m.cylinder(at, y + 0.06, z - 0.009, 0.014, 0.011, GALV, HALF);
  }
  m.box(x - 0.537, y + 0.106, z - 0.128, 0.464, 0.212, 0.201, DARK, 0.016);
  m.box(x - 0.537, y + 0.106, z - 0.023, 0.446, 0.184, 0.011, RUBBER);
  m.box(x - 0.439, y + 0.143, z - 0.012, 0.183, 0.039, 0.02, PRIMER);
  m.cylinder(x - 0.426, y + 0.059, z, 0.038, 0.05, GALV, HALF);
  m.cylinder(x - 0.705, y + 0.403, z - 0.182, 0.004, 0.434, GALV);
  for (let i = 0; i < 8; i++) m.box(x - 0.634, y + 0.043 + i * 0.017, z - 0.014, 0.213, 0.006, 0.012, STEEL);
  m.box(x - 0.04, y + 0.014, z + 0.075, 0.254, 0.028, 0.344, OXIDE);
  m.box(x - 0.04, y + 0.027, z + 0.075, 0.238, 0.014, 0.326, IVORY);
  m.pipe(x - 0.068, y + 0.04, z + 0.186, 0.006, 0.158, SAFETY);
  m.cylinder(x + 0.245, y + 0.054, z - 0.095, 0.047, 0.108, IVORY);
  m.cylinder(x + 0.245, y + 0.109, z - 0.095, 0.041, 0.003, DARK);
  m.ring(x + 0.294, y + 0.063, z - 0.095, 0.025, 0.006, IVORY);
}

/** Route the rainwater down the brick piers, away from the windows and roof door. */
function annex(m) {
  for (const x of [-15, -6, 0, 6, 12, 21]) {
    m.cylinder(x, 5.91, -8.38, 0.088, 5.82, PRIMER);
    for (const y of [3.37, 5.32, 6.2, 8.16]) {
      m.cylinder(x, y, -8.38, 0.112, 0.072, DARK);
      m.box(x, y, -8.22, 0.086, 0.072, 0.372, STEEL);
    }
    m.cylinder(x, 8.73, -8.38, 0.178, 0.38, STEEL);
  }
  for (const y of [5.97, 6.11]) m.pipe(3, y, -8.214, 0.042, 41.97, GALV);
  for (let x = -16.5; x < 24; x += 3) m.box(x, 6.04, -8.19, 0.044, 0.305, 0.17, DARK);
  const hall = [327, 232, 183, 87], dispatch = [258, 327, 252, 77];
  for (const [x, y, z, label, width] of [[-4.5, 2.65, -14.16, hall, 2.1], [9, 3.07, -14.16, dispatch, 3.56], [4.5, 5.62, -8.23, hall, 2]]) {
    m.box(x, y, z, width, 0.465, 0.264, PRIMER);
    m.plate(x, y, z - 0.138, 1.393, 0.414, label, Math.PI);
    for (const side of [-1, 1]) {
      m.plate(x + side * (width / 4 + 0.35), y, z - 0.138, width / 2 - 0.769, 0.355, [518, 232, label === hall ? 80 : 238, 87], Math.PI);
    }
    m.light(x, y + 0.36, 0xffcb8c, z - 0.339, -1);
  }
  for (const x of [-4.5, 9, 12]) m.light(x, 2.596, x === 9 ? 0xffcb8c : 0xbde4ff, -10.96, 0);
  for (const x of [7.23, 10.77]) {
    m.box(x, 1.364, -14.064, 0.204, 2.728, 0.158, DARK);
    for (let i = 0; i < 4; i++) m.box(x, 0.331 + i * 0.642, -14.149, 0.194, 0.326, 0.025, SAFETY);
  }
  for (const x of [11.22, 11.58, 11.91]) {
    m.plate(x, 1.487, -13.63, 0.271, 0.36, [965, 327, 58, 77]);
  }
}

/** Add the hardware, lettering and night lenses in three draws, sharing existing texture data. */
export class FactoryDetail {
  constructor(ctx, props, noise) {
    const m = new Mill();
    services(m); lifting(m, props.find((p) => p.name === 'crane_beam'));
    annex(m);
    // Steel is projected in metres, so its unused U channel can mask rust off the desk supplies.
    const hardware = m.parts.length;
    foreman(m, props.find((p) => p.name === 'desk' && p.position.y === 3));
    m.parts.forEach((part, i) => part.attributes.uv.array.fill(i < hardware ? 1 : 0));
    this.lamps = m.lamps;
    const equipment = m.mesh('Transfer hall machinery', steel(noise));
    equipment.castShadow = true;
    const plates = m.ink.mesh('Hall signs', markings());
    const glass = m.glass.mesh('Mezzanine lamps', new THREE.MeshBasicMaterial({
      vertexColors: true, color: new THREE.Color(5, 5, 5), fog: false,
    }));
    glass.visible = ctx.settings.get('lighting') === 'dusk';
    ctx.events.on('settings:changed', ({ key, value }) => { if (key === 'lighting') glass.visible = value === 'dusk'; });
    ctx.scene.add(equipment, plates, glass);
  }
}
