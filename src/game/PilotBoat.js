/** The pilot launch that picks up the operator. Local +X is aft, local Y zero is the waterline. */
import * as THREE from 'three';
import { PropModel } from './PropModel.js';

const RUBBER = 0x1d2021, HULL = 0x253847, IVORY = 0xd6d6cd, ORANGE = 0xe2612b, STEEL = 0x888987;
const HALF_PI = Math.PI * 0.5;

/** Section through the launch. The rubbing strake and deck follow the hull around the bow. */
function section(y, height, width) {
  const shape = new THREE.Shape();
  shape.moveTo(5.4, width); shape.lineTo(-2.3, width);
  shape.quadraticCurveTo(-4.7, width, -6.3, 0);
  shape.quadraticCurveTo(-4.7, -width, -2.3, -width);
  shape.lineTo(5.4, -width); shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 6 }).rotateX(-HALF_PI).translate(0, y, 0);
}

/** Deck fittings and rubber fenders run down both sides. */
function fittings(m, side) {
  const z = 1.86 * side;
  for (let i = 0; i <= 6; i += 1) {
    const x = i * 1.21 - 2.12;
    m.cylinder(x, 2.435, z, 0.028, 0.746, STEEL);
    m.cylinder(x, 2.098, z, 0.074, 0.058, 0x69554a);
    m.cylinder(x, 2.157, z, 0.043, 0.092, 0x484646);
    m.cylinder(x, 2.776, z, 0.039, 0.078, 0x5c6467);
    if (i > 4 || i === 1) continue;
    const center = 1.765 + 0.047 * Math.sin(i * 9);
    for (const n of [-1, 1]) {
      m.cable(0x8f755d, 0.019, [[x, 2.446, z], [x + n * 0.122, 2.24, side * 2.092], [x + n * 0.195, center + 0.156, side * 2.25]]);
    }
    m.add(new THREE.TorusGeometry(0.298, 0.116, 6, 16), RUBBER, x, center, side * 2.196);
    m.add(new THREE.TorusGeometry(0.298, 0.018, 4, 16), 0x333434, x, center, side * 2.306);
  }
  for (const y of [2.421, 2.793]) {
    m.add(new THREE.CylinderGeometry(0.022, 0.022, 7.28, 6).rotateZ(HALF_PI), STEEL, 1.5, y, z);
    m.cable(STEEL, 0.023, [[-2.12, y, z], [-3.72, y + 0.13, z * 0.88], [-4.97, y + 0.32, z * 0.54], [-5.96, y + 0.52, 0]]);
  }
  m.cylinder(-4.97, 2.589, z * 0.54, 0.03, 1.071, STEEL);
  m.add(new THREE.TorusGeometry(0.284, 0.074, 6, 24), ORANGE, 2.52, 3.04, side * 1.52);
  for (const angle of [0, HALF_PI, Math.PI, -HALF_PI]) {
    m.box(2.52 + Math.cos(angle) * 0.286, 3.04 + Math.sin(angle) * 0.286, side * 1.52, 0.151, 0.093, 0.15, IVORY, 0, angle);
  }
  for (const x of [-4.2, 4.8]) {
    m.box(x, 2.098, side, 0.54, 0.066, 0.23, RUBBER);
    for (const dx of [-0.137, 0.137]) m.cylinder(x + dx, 2.239, side, 0.076, 0.24, HULL);
    m.box(x, 2.36, side, 0.625, 0.049, 0.161, HULL, 0.022);
  }
  m.box(-1.31, 2.163, side * 1.453, 1.107, 0.098, 0.05, RUBBER);
  m.cylinder(-1.53, 5.03, side * 0.92, 0.065, 0.539, RUBBER);
  m.cylinder(-1.53, 5.28, side * 0.92, 0.081, 0.118, IVORY);
}

/** Salt and runoff collect under the wheelhouse sill and along the deck seam. */
function runoff(g) {
  let seed = 220;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 80; i += 1) {
    const x = 8 + 1170 * random(), len = 5 + random() ** 3 * 114;
    g.fillStyle = '#79462c';
    for (let j = 0; j < len; j += 1) {
      g.globalAlpha = (1 - j / len) * (0.24 + 0.3 * random());
      g.fillRect(x + random() * 2, j, 1 + 4 * random(), 1.6);
    }
  }
  for (let i = 0; i < 3100; i += 1) {
    g.globalAlpha = random() * 0.82;
    g.fillStyle = random() > 0.4 ? '#695347' : '#d1c6b6';
    const d = random() ** 4 * 194;
    g.fillRect(random() * 1184, i % 2 ? d : 241 - d, 1 + 4 * random(), 1 + random());
  }
  g.globalAlpha = 1;
}

/** The operator's view from the quay catches the launch number below the bridge windows. */
function lettering(boat) {
  const canvas = document.createElement('canvas'); canvas.width = 1184; canvas.height = 242;
  const g = canvas.getContext('2d');
  g.translate(604, 14);
  g.fillStyle = '#1e2d37'; g.font = '900 83px Arial, sans-serif'; g.fillText('PILOT', 8, 77);
  g.fillRect(12, 86, 249, 4); g.font = 'bold 27px monospace'; g.fillText('KESTREL SOUND', 12, 117);
  g.fillStyle = '#b74120'; g.font = '900 130px Arial, sans-serif'; g.fillText('06', 363, 111);
  for (let i = 0; i < 3; i += 1) {
    g.beginPath(); g.moveTo(267 + i * 23, 114); g.lineTo(300 + i * 23, 14);
    g.lineTo(317 + i * 23, 14); g.lineTo(284 + i * 23, 114); g.fill();
  }
  g.resetTransform();
  runoff(g);
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace;
  const m = new PropModel();
  m.add(new THREE.PlaneGeometry(5.59, 1.142).rotateY(Math.PI), 0xffffff, 0.18, 2.748, -1.455);
  boat.add(m.mesh('Launch markings', new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.76 })));
}

/** Stowage, tow winch and rope. */
function deck(m) {
  m.box(-3.72, 2.209, 0, 0.942, 0.27, 0.863, HULL, 0.044);
  m.cylinder(-3.72, 2.564, 0, 0.285, 0.546, RUBBER);
  for (const y of [2.365, 2.803]) m.cylinder(-3.72, y, 0, 0.345, 0.09, HULL);
  for (let i = 0; i < 5; i += 1) {
    m.add(new THREE.TorusGeometry(0.298, 0.035, 6, 21).rotateX(HALF_PI), 0x98826d, -3.72, 2.433 + i * 0.069, 0);
  }
  m.cable(0x8a735c, 0.036, [[-3.62, 2.652, -0.295], [-3.85, 2.491, -0.429], [-4.172, 2.173, -0.688], [-4.198, 2.188, -1.027]]);
  m.box(3.886, 2.36, 0, 1.109, 0.586, 2.61, HULL, 0.063);
  m.box(3.886, 2.67, 0, 1.141, 0.117, 2.723, RUBBER, 0.038);
  m.cylinder(3.886, 3.034, 0, 0.315, 2.348, IVORY, HALF_PI);
  for (const z of [-0.77, 0, 0.77]) m.cylinder(3.886, 3.034, z, 0.337, 0.064, z ? RUBBER : ORANGE, HALF_PI);
}

/** The launch's helm is on the quay side. Keep the silhouette visible against the far panes. */
function wheelhouse(m, glass, lamps) {
  m.box(2.307, 3.972, 0, 0.138, 1.152, 2.864, 0x96462d);
  m.box(2.209, 3.922, 0, 0.091, 1.06, 1.215, HULL);
  m.box(2.148, 4.063, 0, 0.04, 0.613, 0.728, RUBBER);
  m.box(-0.08, 4.66, 0, 5.5, 0.22, 3.25, IVORY, 0.064);
  m.box(-0.08, 4.56, 0, 5.54, 0.06, 3.26, RUBBER);
  m.box(-2.634, 3.97, 0, 0.224, 1.145, 0.081, RUBBER, 0, 0.208);
  m.box(-2.569, 3.434, 0, 0.197, 0.092, 2.698, RUBBER);
  m.box(-2.777, 4.484, 0, 0.212, 0.091, 2.814, RUBBER);
  for (const s of [-1, 1]) {
    for (let i = 0; i <= 4; i += 1) {
      const x = -2.466 + i * 1.18;
      const end = i === 0 || i === 4;
      m.add(new THREE.BoxGeometry(end ? 0.146 : 0.083, 1.153, 0.144).rotateX(s * 0.128),
        end ? ORANGE : RUBBER, x, 3.97, s * 1.381);
      if (!i) continue;
      const pane = new THREE.PlaneGeometry(1.134, 1.055).rotateY(s < 0 ? Math.PI : 0).rotateX(s * 0.128);
      glass.add(pane, 0x596d78, x - 0.59, 3.97, s * 1.414);
    }
    m.box(-0.103, 3.444, s * 1.354, 4.82, 0.093, 0.169, RUBBER);
    m.box(-0.103, 4.49, s * 1.49, 4.84, 0.099, 0.126, RUBBER);
    m.box(-2.559, 3.97, s * 1.332, 0.365, 1.133, 0.124, ORANGE, 0, 0.208);
    glass.add(new THREE.PlaneGeometry(1.274, 1.063).rotateY(-HALF_PI).rotateZ(0.208), 0x506774, -2.721, 3.97, s * 0.65);
    m.box(-2.742, 3.713, s * 0.594, 0.027, 0.62, 0.038, RUBBER, 0, 0.208);
    m.box(-2.785, 3.986, s * 0.594, 0.037, 0.052, 0.846, RUBBER);
    // Padded seats, headrests, overhead instruments and radio cable.
    m.box(-0.872, 3.645, s * 0.674, 0.216, 0.653, 0.526, RUBBER, 0.051, -0.12);
    m.box(-0.817, 4.013, s * 0.674, 0.163, 0.196, 0.311, HULL, 0.038);
    m.box(-2.157, 4.451, s * 0.674, 0.39, 0.193, 0.713, HULL, 0, 0.151);
    m.cable(RUBBER, 0.014, [[1.32, 4.53, s * 1.372], [1.717, 4.259, s * 1.317], [2.201, 4.406, s * 1.311]]);
    lamps.box(0.436, 4.499, s * 0.951, 0.714, 0.043, 0.091, 0x946037);
  }
  m.box(-2.162, 3.525, 0, 0.743, 0.321, 2.416, HULL, 0.045, -0.16);
  m.add(new THREE.TorusGeometry(0.215, 0.022, 5, 16).rotateY(HALF_PI).rotateZ(-0.378), RUBBER, -1.781, 3.616, -0.674);
  for (const x of [0.152, 0.72]) {
    m.box(-1.961, 3.762, x, 0.085, 0.342, 0.484, RUBBER, 0, 0.203);
    lamps.box(-1.91, 3.762, x, 0.009, 0.29, 0.421, 0x24444b, 0, 0.203);
  }
  // Pilot in a flotation jacket, visor and radio headset.
  m.box(-1.193, 3.714, -0.674, 0.373, 0.68, 0.522, HULL, 0.1, 0.185);
  m.box(-1.17, 3.943, -0.674, 0.392, 0.145, 0.559, 0xb0461a, 0.064, 0.191);
  m.add(new THREE.SphereGeometry(0.155, 12, 8).scale(1.016, 1.209, 0.905), 0x86503d, -1.297, 4.136, -0.674);
  m.cylinder(-1.278, 4.255, -0.674, 0.171, 0.143, HULL);
  m.box(-1.454, 4.212, -0.674, 0.222, 0.036, 0.304, RUBBER, 0.017, 0.101);
  for (const s of [-1, 1]) {
    const z = -0.674 + 0.235 * s;
    m.cylinder(-1.291, 4.148, -0.674 + 0.152 * s, 0.1, 0.078, RUBBER, HALF_PI);
    m.cable(HULL, 0.081, [[-1.222, 3.856, z], [-1.385, 3.586, z], [-1.72, 3.728, z]]);
  }
}

/** Rigid batches for painted parts, glass and lamps. */
function build(material) {
  const m = new PropModel(), glass = new PropModel(), lamps = new PropModel();
  m.add(section(-0.4, 2.38, 1.98), HULL, 0, 0, 0);
  m.add(section(0.13, 0.104, 2), IVORY, 0, 0, 0);
  m.add(section(1.63, 0.29, 2.084), RUBBER, 0, 0, 0);
  m.add(section(1.98, 0.1, 2.02), 0x626768, 0, 0, 0);
  m.cylinder(-5.96, 2.69, 0, 0.031, 1.302, STEEL);
  deck(m);
  m.box(0.18, 2.72, 0, 5.64, 1.34, 2.88, IVORY, 0.084);
  m.box(0.18, 2.41, 0, 5.66, 0.29, 2.9, ORANGE);
  m.box(0.18, 2.132, 0, 5.67, 0.09, 2.93, HULL, 0.018);
  m.box(0.18, 3.366, 0, 5.72, 0.091, 2.976, HULL, 0.028);
  wheelhouse(m, glass, lamps);
  for (const s of [-1, 1]) {
    fittings(m, s);
    m.box(-2.655, 2.952, s * 0.655, 0.077, 0.409, 0.962, HULL);
    for (let i = 0; i < 5; i += 1) m.box(-2.711, 2.805 + 0.076 * i, s * 0.655, 0.052, 0.034, 0.865, 0x666e70, 0, -0.41);
    for (const x of [-2.05, 1.85]) {
      m.box(x, 4.85, s * 1.42, 0.36, 0.244, 0.21, RUBBER, 0.043);
      lamps.box(x, 4.85, s * 1.532, 0.266, 0.142, 0.042, 0xffe3b0);
    }
    m.box(1.05, 2.935, s * 1.451, 0.95, 0.76, 0.053, RUBBER, 0.03);
    m.box(1.05, 2.935, s * 1.483, 0.891, 0.703, 0.049, IVORY, 0.021);
    m.box(1.34, 3.05, s * 1.522, 0.179, 0.045, 0.025, RUBBER);
    m.cylinder(1.14, 5.63, s * 1.018, 0.019, 1.875, RUBBER);
    m.cylinder(1.14, 4.96, s * 1.018, 0.059, 0.412, IVORY);
    m.cylinder(-0.37, 6.422, s * 0.907, 0.081, 0.166, RUBBER);
    lamps.cylinder(-0.37, 6.549, s * 0.907, 0.073, 0.168, s < 0 ? 0x19dd88 : 0xed341b);
  }
  // Radar mast, stays and aerials.
  m.cylinder(-0.37, 5.99, 0, 0.096, 2.59, IVORY);
  m.box(-0.37, 6.31, 0, 0.164, 0.124, 2.02, IVORY);
  for (const s of [-1, 1]) m.cable(RUBBER, 0.017, [[-1.78, 4.73, s * 0.97], [-1.09, 5.76, s * 0.489], [-0.37, 6.87, 0]]);
  m.cylinder(-0.37, 7.276, 0, 0.112, 0.16, RUBBER);
  m.cylinder(1.672, 4.86, 0, 0.333, 0.2, IVORY);
  m.cylinder(1.672, 5.12, 0, 0.39, 0.33, 0xb7b8b2);
  const boat = m.mesh('Pilot launch', material);
  boat.castShadow = true; boat.userData.shadow = 'dynamic';
  boat.add(glass.mesh('Bridge windows', new THREE.MeshStandardMaterial({
    vertexColors: true, transparent: true, opacity: 0.44, depthWrite: false, metalness: 0.42, roughness: 0.1, envMapIntensity: 1.74,
  })));
  boat.add(lamps.mesh('Deck lamps', new THREE.MeshBasicMaterial({ color: new THREE.Color(12, 12, 12), vertexColors: true })));
  if (globalThis.document) lettering(boat);
  return boat;
}

/** Approach through the channel between the crane legs. The launch slows before turning alongside. */
export class PilotBoat {
  constructor(scene, material) {
    this.mesh = build(material); this.mesh.visible = false;
    this.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.119, 9, 6), new THREE.MeshBasicMaterial());
    this.beacon.position.set(-0.37, 7.406, 0);
    this.mesh.add(this.beacon); scene.add(this.mesh);
  }

  update(seconds, duration, x) {
    const t = Math.min(1, seconds / duration);
    const turn = THREE.MathUtils.smootherstep(t, 0.39, 1);
    const { mesh } = this;
    mesh.visible = true;
    mesh.position.set(x + 53 * (1 - t) ** 2, -2 + 0.082 * Math.sin(seconds * 1.78), 53.5 - 4.8 * turn);
    mesh.rotation.set(0.018 * Math.sin(seconds * 1.51), -0.23 * Math.sin(turn * Math.PI), 0.011 * Math.cos(seconds * 1.78));
    this.beacon.material.color.setRGB(2.5 + 29 * Math.max(0, Math.cos(seconds * 4.3)) ** 9, 0.42, 0.04);
  }
}
