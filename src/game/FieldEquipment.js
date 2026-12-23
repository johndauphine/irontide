/** In-world equipment for Cold Harbour. The same operation clocks drive the LCDs and the HUD. */
import * as THREE from 'three';
import { PropModel } from './PropModel.js';

const RUBBER = 0x212326, ALLOY = 0x858578, OLIVE = 0x626244, AMBER = 0xe3923a;
const STEEL = 0x484e4c, BLACK = 0x111418;

/** The radio unit on the barrier and crane, with a different mounting kit for the charge. */
function fieldUnit(material, charge) {
  const m = new PropModel();
  m.box(0, 0, -0.038, 0.49, 0.314, 0.108, RUBBER, 0.022);
  m.box(0, 0, 0.009, 0.47, 0.292, 0.047, charge ? OLIVE : STEEL, 0.013);
  m.box(-0.018, 0.007, 0.035, 0.357, 0.193, 0.032, BLACK, 0.012);
  for (const side of [-1, 1]) {
    m.box(side * 0.229, 0, -0.035, 0.05, 0.14, 0.107, RUBBER, 0.012);
    for (const y of [-0.117, 0.117]) {
      m.box(side * 0.221, y, -0.017, 0.066, 0.087, 0.129, RUBBER, 0.012);
      m.cylinder(side * 0.22, y, 0.049, 0.009, 0.005, ALLOY, Math.PI / 2);
      m.box(side * 0.22, y, 0.052, 0.012, 0.0025, 0.002, BLACK, 0, side * 0.45);
    }
  }
  for (let i = 0; i < 5; i += 1) m.box(0.183, 0.064 - i * 0.031, 0.035, 0.027, 0.019, 0.013, i === 0 ? AMBER : RUBBER);
  for (let i = 0; i < 9; i += 1) m.box(-0.156 + i * 0.015, -0.114, 0.033, 0.007, 0.022, 0.002, BLACK, 0, -0.32);
  m.box(0.116, -0.114, 0.033, 0.111, 0.019, 0.002, 0xbcb9a7);
  for (let i = 0; i < 12; i += 1) m.box(0.07 + i * 0.006, -0.114, 0.035, i % 3 === 0 ? 0.004 : 0.002, 0.013, 0.001, BLACK);
  if (charge) {
    for (const s of [-1, 1]) {
      m.box(s * 0.285, -0.015, -0.042, 0.108, 0.355, 0.117, 0x918063, 0.016);
      for (const y of [-0.11, 0.092]) m.box(s * 0.287, y, -0.042, 0.111, 0.05, 0.128, RUBBER, 0.007);
      m.cable(s < 0 ? 0xb83a27 : 0xc09338, 0.006, [[s * 0.119, 0.13, 0], [s * 0.18, 0.217, 0.039], [s * 0.292, 0.18, 0.055], [s * 0.306, 0.034, 0]]);
    }
  } else {
    m.cylinder(-0.15, 0.164, -0.044, 0.018, 0.026, ALLOY);
    m.cylinder(-0.15, 0.276, -0.044, 0.008, 0.206, RUBBER);
    m.cable(RUBBER, 0.009, [[0.12, -0.11, -0.04], [0.146, -0.22, -0.045], [0.263, -0.248, -0.063], [0.25, -0.127, -0.141]]);
  }
  return m.mesh(charge ? 'Relay charge' : 'Field terminal', material);
}

/** The shattered cabinet keeps the silhouette and collision of the original metal case. */
function burntPanel(material) {
  const m = new PropModel();
  m.box(0, 0, 0, 0.88, 0.92, 0.023, 0x231f19);
  for (let col = -2; col <= 2; col += 1) {
    const x = col * 0.16;
    m.box(x, -0.02, 0.024, 0.132, 0.78, 0.038, 0x101113, 0, -0.04 * col);
    for (let row = 0; row < 6; row += 1) m.box(x, 0.31 - row * 0.123, 0.044, 0.103, 0.019, 0.015, 0x51473d, 0, -0.04 * col);
    m.cable(col % 2 === 0 ? 0x6a3425 : RUBBER, 0.012, [[x, 0.39, 0.03], [x - 0.031, 0.19, 0.072], [x + 0.05, -0.17, 0.126], [x + 0.018 * col, -0.28 + 0.05 * col, 0.132]]);
  }
  for (const side of [-1, 1]) {
    const angle = side > 0 ? 0.88 : 1.29;
    m.add(new THREE.BoxGeometry(0.358, 0.814, 0.017).rotateY(side * angle).rotateZ(side * 0.045), 0x474432,
      side * (0.43 - 0.179 * Math.cos(angle)), -0.06, 0.017 + 0.179 * Math.sin(angle));
  }
  return m.mesh('Burnt relay', material);
}

/** Open supply crates contain strapped packs and two rows of brass casings. One mesh per refill state. */
function magazines(material) {
  const m = new PropModel();
  for (let i = 0; i < 3; i += 1) {
    const x = i * 0.158 - 0.282;
    m.box(x, 0.16, 0.156, 0.151, 0.178, 0.297, i === 1 ? OLIVE : 0x807359, 0.01);
    for (const z of [0.073, 0.24]) m.box(x, 0.17, z, 0.154, 0.17, 0.031, RUBBER);
    m.box(x, 0.251, 0.158, 0.11, 0.006, 0.063, 0xbeb295);
    for (let j = 0; j < 9; j += 1) m.box(x + 0.039 - j * 0.009, 0.255, 0.151, j % 3 ? 0.003 : 0.006, 0.002, 0.027, STEEL);
    m.box(x, 0.255, 0.177, 0.078, 0.002, 0.005, STEEL);
  }
  m.box(0.195, 0.153, 0.154, 0.285, 0.12, 0.291, STEEL, 0.012);
  for (let i = 0; i < 16; i += 1) {
    const x = 0.088 + (i % 8) * 0.03, z = i < 8 ? 0.077 : 0.223;
    m.cylinder(x, 0.228, z + 0.016, 0.012, 0.09, 0xc09856, Math.PI / 2);
    m.add(new THREE.CylinderGeometry(0.01, 0.002, 0.034, 8).rotateX(Math.PI / 2), 0x8b4832, x, 0.228, z - 0.046);
    m.cylinder(x, 0.228, z + 0.067, 0.013, 0.008, 0xecbe7b, Math.PI / 2);
    m.cylinder(x, 0.228, z + 0.071, 0.005, 0.003, STEEL, Math.PI / 2);
  }
  return m.mesh('Supply packs', material);
}

/** A small glass display. Texture uploads occur only when the visible readout changes. */
class Panel {
  constructor(unit, name) {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 128;
    this.g = canvas.getContext('2d');
    this.map = new THREE.CanvasTexture(canvas); this.map.colorSpace = THREE.SRGBColorSpace;
    this.unit = unit; this.name = name;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.332, 0.166), new THREE.MeshBasicMaterial({ map: this.map, color: new THREE.Color(2.6, 2.6, 2.6) }));
    screen.position.set(-0.018, 0.007, 0.052); unit.add(screen);
  }

  show(status, value = -1, progress = 0) {
    if (status === this.status && value === this.value) return;
    this.status = status; this.value = value;
    const { g } = this;
    const ink = status === 'JAMMED' || status === 'LIVE' ? '#ff6233' : status === 'READY' || status === 'ARMING' ? '#ffb53a' : '#66e4ca';
    g.fillStyle = '#081115'; g.fillRect(0, 0, 256, 128);
    g.fillStyle = ink; g.textAlign = 'left'; g.font = 'bold 21px monospace'; g.fillText(this.name, 10, 23);
    g.textAlign = 'right'; g.fillText(status, 246, 23);
    g.fillRect(10, 30, 236, 2);
    g.font = 'bold 72px monospace'; g.textAlign = 'center';
    const clock = value < 0 ? '--:--' : `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
    g.fillText(clock, 128, 95);
    for (let i = 0; i < 24; i += 1) {
      g.fillStyle = i < Math.round(24 * progress) ? ink : '#233a3d';
      g.fillRect(10 + i * 10, 105, 6, 13);
    }
    this.map.needsUpdate = true;
  }
}

/** Snap the additional kits to the real level props, independent of the objective triggers. */
export class FieldEquipment {
  constructor(ctx, material) {
    const { scene, world } = ctx;
    const source = world.art.props;
    this.ammo = new Map(); this.terminals = new Map();
    const load = magazines(material);
    for (const { id, kind, position } of world.objectives) {
      const near = (name) => source.find((p) => p.name === name && position.distanceToSquared(p.position) < 8);
      if (kind === 'ammo') {
        const crate = near('crate_green_open');
        if (!crate) continue;
        const mesh = load.clone(); mesh.position.copy(crate.position); mesh.quaternion.copy(crate.quaternion);
        this.ammo.set(id, mesh); scene.add(mesh);
      } else if (id === 'comms') {
        const at = near('utility_green')?.position;
        if (!at) continue;
        const unit = fieldUnit(material, true);
        unit.position.copy(at); unit.position.y += 0.725; unit.position.z += 0.30;
        this.charge = new Panel(unit, 'RELAY');
        this.burnt = burntPanel(material);
        this.burnt.position.copy(at); this.burnt.position.y += 0.608; this.burnt.position.z += 0.217;
        scene.add(unit, this.burnt);
      } else if (id === 'manifest' || id === 'crane') {
        const office = id === 'manifest';
        const anchor = near(office ? 'barrier_striped' : 'utility_blue');
        if (!anchor) continue;
        const unit = fieldUnit(material, false);
        unit.position.copy(anchor.position); unit.quaternion.copy(anchor.quaternion);
        if (office) unit.rotateY(Math.PI);
        unit.translateY(office ? 0.925 : 0.776); unit.translateZ(office ? 0.026 : 0.287);
        unit.castShadow = true;
        this.terminals.set(id, new Panel(unit, office ? 'CARGO' : 'CRANE'));
        scene.add(unit);
      }
    }
    this.reset();
  }

  reset() {
    for (const mesh of this.ammo.values()) mesh.visible = true;
    for (const panel of this.terminals.values()) panel.show('READY');
    this.relay(false, false);
  }

  relay(armed, destroyed) {
    if (!this.charge) return;
    this.charge.unit.visible = armed;
    this.burnt.visible = destroyed;
  }
}
