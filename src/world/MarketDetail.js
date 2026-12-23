/** Stock on the four existing trestle tables in tools/level_dressing.py. */
import * as THREE from 'three';
import { PropModel } from '../game/PropModel.js';

const HALF = Math.PI / 2, WOOD = 0x9f744b, EDGE = 0xd5b782, IRON = 0x37413f;
const TEAL = 0x306163, CHALK = 0xeaddbe, STEEL = 0xadafa7, TWINE = 0x736248;
const STOCK = [
  ['NORTH QUAY', 'Pears', 'Apples', 0x718644, 0xb94620],
  ['THE GROVE', 'Lemons', 'Oranges', 0xf0bb29, 0xe57a23],
  ['BELL FARM', 'Tomatoes', 'Limes', 0xc74226, 0x829838],
  ['MARLOWE FISH', 'Mackerel', 'Herring', 0xb5cac4, 0xc7d3cc],
];

/** The same small painted sheet contains the vendor boards, price cards and scale dial. */
function surfaces(noise) {
  const base = document.createElement('canvas');
  base.width = 512; base.height = 512;
  const c = base.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff'; c.fillRect(0, 0, 512, 512);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const [i, [vendor, left, right]] of STOCK.entries()) {
    const y = i * 96;
    c.fillStyle = ['#294041', '#6f3f28', '#66412b', '#234751'][i]; c.fillRect(0, y, 512, 96);
    c.strokeStyle = '#ddc087'; c.lineWidth = 2; c.strokeRect(6, y + 6, 240, 84);
    c.font = '900 36px Georgia'; c.fillStyle = '#f7e7be'; c.fillText(vendor, 126, y + 39, 229);
    c.font = 'bold 16px Arial'; c.fillText(i === 3 ? 'DAY BOATS    •    EST. 1948' : 'KESTREL    •    GROWERS', 126, y + 68);
    for (const j of [0, 1]) {
      const x = 255 + j * 129;
      c.fillStyle = '#232b28'; c.fillRect(x, y, 128, 96);
      c.fillStyle = '#ded8ba'; c.font = 'italic bold 27px Georgia'; c.fillText(j ? right : left, x + 64, y + 24, 117);
      c.font = 'italic bold 38px Georgia'; c.fillText(['2.40','1.80','1.60','2.90','1.50','2.20','4.50','3.80'][i * 2 + j], x + 62, y + 61);
      c.font = 'bold 12px Arial'; c.fillText('PER KG', x + 64, y + 86);
    }
  }
  c.save(); c.translate(64, 448);
  c.fillStyle = '#28312e';
  for (let i = 0; i < 40; i++) { c.fillRect(-1, -54, 2, i % 5 ? 6 : 13); c.rotate(Math.PI / 20); }
  c.font = 'bold 18px Arial'; c.fillText('10 kg', 0, 22); c.restore();
  const pixels = c.getImageData(0, 0, 512, 512);
  let seed = 231;
  for (let n = 0; n < pixels.data.length; n += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const dust = 1 - (seed / 4294967296) ** 3 * 0.29;
    for (let j = n; j < n + 3; j++) pixels.data[j] *= dust;
  }
  c.putImageData(pixels, 0, 0);
  const map = new THREE.CanvasTexture(base);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 0.62, metalness: 0.09 });
  if (noise) mat.onBeforeCompile = shader => {
    shader.uniforms.stain = { value: noise };
    shader.vertexShader = 'varying vec3 counter;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n counter = position;');
    shader.fragmentShader = 'varying vec3 counter; uniform sampler2D stain;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 q = counter.xy + counter.z * vec2(0.65, 0.88);
      vec3 wear = texture2D(stain, q * vec2(1.5, 3.2)).rgb;
      diffuseColor.rgb *= (0.66 + 0.53 * wear.r) * (0.32 + 0.68 * smoothstep(0.54, 1.25, counter.y));
      diffuseColor.rgb *= 1.0 - 0.16 * smoothstep(0.54, 0.67, wear.g);
    `);
  };
  return mat;
}

class Counter extends PropModel {
  at = new THREE.Matrix4();

  add(g, color, x, y, z, tile = [138, 392, 365, 110]) {
    const attr = g.attributes.uv, [u, v, w, h] = tile;
    for (let i = 0; i < attr.count; i++) attr.setXY(i, (u + w * attr.getX(i)) / 512, 1 - (v + h * (1 - attr.getY(i))) / 512);
    super.add(g.translate(x, y, z).applyMatrix4(this.at), color, 0, 0, 0);
  }

  board(x, y, z, w, h, i, product = -1) {
    this.box(x, y, z, w + 0.02, h + 0.02, 0.026, WOOD);
    const tile = product < 0 ? [2, i * 96 + 2, 247, 92] : [257 + 129 * product, i * 96 + 1, 123, 94];
    this.add(new THREE.PlaneGeometry(w, h), 0xffffff, x, y, z + 0.014, tile);
  }
}

/** A shallow oval body tapers into a forked tail. Colour the back separately from the belly. */
function fish(m, x, y, z, length, turn, blue) {
  const pose = m.at;
  m.at = new THREE.Matrix4().makeRotationY(turn).scale(new THREE.Vector3().setScalar(length)).setPosition(x, y, z).premultiply(pose);
  const g = new THREE.SphereGeometry(1, 8, 7).rotateZ(HALF), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getX(i), taper = 0.84 + 0.4 * t;
    p.setXYZ(i, t * 0.41 + 0.09, p.getY(i) * 0.081 * taper, p.getZ(i) * 0.137 * taper);
  }
  g.computeVertexNormals();
  m.add(g, 0xe2ebe4, 0, 0, 0);
  const body = m.parts.at(-1).attributes.color;
  const dark = new THREE.Color(blue ? 0x24536b : 0x647779);
  for (let j = 0; j < body.count; j++) {
    const band = g.index.getX(j) % 9;
    if (band === 4 || band === 5 || band === 6 || band === 7) body.setXYZ(j, dark.r, dark.g, dark.b);
    if (band === 3) body.setXYZ(j, 0.49, 0.64, 0.69);
  }
  for (const s of [-1, 1]) {
    m.add(new THREE.ConeGeometry(0.064, 0.255, 5).rotateZ(-HALF).scale(1, 0.23, 1).rotateY(s * 0.34), 0x5b8089, -0.368, 0, s * 0.039);
  }
  m.add(new THREE.ConeGeometry(0.041, 0.207, 5).rotateZ(HALF).scale(1, 0.23, 1).rotateY(0.43), 0x518395, 0.136, 0.08, 0.025);
  m.cylinder(0.375, 0.067, -0.023, 0.028, 0.012, 0xdbc384);
  m.cylinder(0.375, 0.076, -0.023, 0.018, 0.008, 0x111c20);
  m.at = pose;
}

function scale(m) {
  m.box(0.226, 1.047, -0.154, 0.349, 0.056, 0.33, IRON);
  m.box(0.226, 1.194, -0.183, 0.212, 0.271, 0.192, TEAL);
  m.cylinder(0.226, 1.208, -0.055, 0.149, 0.112, IRON, HALF);
  m.add(new THREE.CircleGeometry(0.131, 24), CHALK, 0.226, 1.208, 0.005, [0, 384, 128, 128]);
  m.box(0.209, 1.25, 0.01, 0.009, 0.11, 0.005, 0xb13626, 0, 0.38);
  m.cylinder(0.226, 1.358, -0.16, 0.04, 0.086, STEEL);
  m.add(new THREE.CylinderGeometry(0.191, 0.132, 0.048, 12), STEEL, 0.226, 1.418, -0.16);
}

/** The folds run from the top of the packing boxes down over the edge of the counter. */
function towel(m, i) {
  const profile = [[-0.288, 1.356], [-0.196, 1.386], [0.116, 1.39], [0.231, 1.372],
    [0.329, 1.315], [0.36, 1.255], [0.383, 1.067], [0.429, 1.035], [0.535, 1.037],
    [0.578, 1.011], [0.588, 0.876], [0.59, 0.727]];
  const cols = 24, g = new THREE.PlaneGeometry(1, 1, cols, profile.length - 1), p = g.attributes.position;
  for (let n = 0; n < p.count; n++) {
    const u = n % (cols + 1), row = Math.floor(n / (cols + 1)), [z, y] = profile[row];
    const wave = Math.sin(u * 1.48 + i + row * 0.21);
    const droop = row < 5 ? 0.102 * Math.max(0, 1 - u / 4) ** 2 : 0;
    const edge = row > 9 ? 0.041 * Math.sin(u * 0.56 + i) + 0.077 * Math.sin(i * 2) : 0;
    p.setXYZ(n, 0.502 + u * 0.029, y + wave * 0.008 + edge - droop, z + wave * 0.014);
  }
  g.computeVertexNormals();
  m.add(g, 0xc8c1a6, 0, 0, 0);
  const col = m.parts.at(-1).attributes.color;
  const stripe = new THREE.Color([0x375560, 0xb1692d, 0x832f2a, 0x335563][i]);
  for (let n = 0; n < col.count; n++) {
    const u = g.index.getX(n) % (cols + 1);
    if ([2, 4, 5, 19, 20, 22].includes(u)) col.setXYZ(n, stripe.r, stripe.g, stripe.b);
  }
}

function stall(m, x, z, yaw, i) {
  m.at.makeRotationY(yaw * Math.PI / 180).setPosition(x, 0, z);
  // Bridge the 12 cm kerb offset between the existing table and its stock.
  m.box(0, 0.958, 0, 2.39, 0.123, 1.084, WOOD);
  m.box(0, 0.936, 0.549, 2.41, 0.115, 0.028, WOOD);
  for (const slot of [-1.07, 0.012, 1.07]) {
    m.box(slot, 0.94, 0.567, 0.067, 0.134, 0.019, IRON);
    for (const y of [0.901, 0.979]) m.cylinder(slot, y, 0.58, 0.009, 0.008, STEEL, HALF);
  }
  towel(m, i);
  for (const dx of [-1.042, 0, 1.042]) m.box(dx, 0.61, 0.41, 0.036, 0.52, 0.068, WOOD);
  m.box(-0.145, 0.369, 0.19, 1.809, 0.052, 0.54, WOOD);
  for (const dx of [-0.697, -0.063, 0.48]) {
    const h = dx < 0 ? 0.087 : 0.069;
    for (let j = 0; j < 3; j++) m.box(dx, 0.439 + j * h, 0.234, dx < 0 ? 0.552 : 0.388, h * 0.79, 0.416, j === 1 ? 0x8b7059 : WOOD);
    for (const s of [-1, 1]) m.box(dx + s * (dx < 0 ? 0.21 : 0.15), 0.524, 0.453, 0.055, 0.255, 0.028, IRON);
  }
  const offset = i % 2 ? -0.51 : 0.57;
  m.board(offset, 1.916, 0.675, 0.812, 0.283, i);
  for (const s of [-1, 1]) m.cylinder(offset + s * 0.324, 2.226, 0.674, 0.006, 0.371, TWINE);
  if (i !== 1) scale(m);
  for (const j of [0, 1]) {
    const cx = -0.787 + j * 0.794, tint = STOCK[i][j + 3], seafood = i === 3;
    m.box(cx, 1.071, 0.364, 0.752, 0.102, 0.341, seafood ? 0xcbd5d6 : IRON);
    for (const s of [-1, 1]) {
      m.box(cx, 1.091, 0.368 + s * 0.177, 0.784, 0.148, 0.02, seafood ? TEAL : WOOD);
      m.box(cx + s * 0.38, 1.096, 0.368, 0.022, 0.152, 0.347, seafood ? TEAL : EDGE);
    }
    m.board(cx, 1.098, 0.582, 0.215, 0.149, i, j);
    for (let k = 0; k < 18; k++) {
      const px = cx + (k % 6 - 2.5) * 0.119 + 0.009 * Math.sin(k * 14);
      const pz = 0.364 + (Math.floor(k / 6) - 1) * 0.106;
      if (seafood) {
        m.add(new THREE.OctahedronGeometry(0.065).scale(1.18, 0.65, 1).rotateY(k), 0x9bb8bf, px, 1.131, pz);
        m.add(new THREE.OctahedronGeometry(0.028).rotateX(k), 0xdde8e5, px + 0.039, 1.149, pz + 0.038);
      } else {
        const color = new THREE.Color(tint).multiplyScalar(0.85 + 0.24 * Math.sin(k * 16 + i));
        const py = 1.163 + 0.014 * Math.cos(k * 9);
        m.add(new THREE.SphereGeometry(0.059, 7, 4).scale(1, 1 + Math.sin(k) * 0.16, 1).rotateY(k), color, px, py, pz);
        if (k > 6 && k < 12) m.add(new THREE.SphereGeometry(0.057, 7, 4).rotateY(k), color, px - 0.06, py + 0.08, pz + 0.025);
        if (k % 3) m.box(px + 0.011, py + 0.061, pz, 0.031, 0.008, 0.017, 0x5d7929, 0, 0.41);
      }
    }
    if (seafood) for (let k = 0; k < 4; k++) {
      fish(m, cx + (k - 1.5) * 0.156, 1.174 + k * 0.004, 0.368, (j ? 0.321 : 0.362) + 0.027 * Math.sin(k * 12.1), -0.82 + Math.sin(k * 4) * 0.109, !j);
    }
  }
}

export class MarketDetail {
  constructor(ctx, props, noise) {
    const m = new Counter();
    stall(m, -31.5, -23.6, 0, 0);
    stall(m, -28.4, -23.5, 4, 1);
    stall(m, 4.6, -23.5, -3, 2);
    stall(m, 20.6, -23.6, 2, 3);
    const mesh = m.mesh('Market counters', surfaces(noise));
    mesh.castShadow = true;
    ctx.scene.add(mesh);
  }
}
