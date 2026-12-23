/** Riveted fittings for the warehouse's south loading apron and container yard. */
import * as THREE from 'three';
import { yardPaint } from './YardPaint.js';

const STEEL = 0x8a8576, EDGE = 0xb6b2a5, IRON = 0x4e4a40, RUBBER = 0x282828;
const HALF = Math.PI / 2;

/** Bake the small rigid fittings and their printed faces into one indexed mesh. */
class Hardware {
  constructor(tiles) {
    this.tiles = tiles;
    this.base = new THREE.Matrix4();
    this.block = new THREE.BoxGeometry();
    this.face = new THREE.PlaneGeometry();
    this.tube = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
    this.p = []; this.n = []; this.uv = []; this.col = []; this.index = [];
  }

  at(x, y, z, yaw = 0) { this.base.makeRotationY(yaw).setPosition(x, y, z); }

  add(unit, matrix, tint, tile) {
    const { position, normal, uv } = unit.attributes;
    const [u, v, w, h] = this.tiles[tile];
    const start = this.p.length / 3;
    const color = new THREE.Color(tint), t = new THREE.Vector3();
    matrix.premultiply(this.base);
    const norm = new THREE.Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < position.count; i++) {
      t.fromBufferAttribute(position, i).applyMatrix4(matrix);
      this.p.push(t.x, t.y, t.z);
      t.fromBufferAttribute(normal, i).applyNormalMatrix(norm);
      this.n.push(t.x, t.y, t.z);
      this.uv.push(u + w * uv.getX(i), v + h * uv.getY(i));
      this.col.push(color.r, color.g, color.b);
    }
    for (const i of unit.index.array) this.index.push(i + start);
  }

  box(x, y, z, w, h, d, tint, angle = 0) {
    const m = new THREE.Matrix4().makeRotationZ(angle);
    this.add(this.block, m.scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z), tint, 'metal');
  }

  mark(tile, x, y, z, w, h, angle = 0, yaw = 0) {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, yaw, angle));
    this.add(this.face, m.scale(new THREE.Vector3(w, h, 1)).setPosition(x, y, z), 0xffffff, tile);
  }

  pipe(x, y, z, diameter, length, tint, tilt = 0) {
    const m = new THREE.Matrix4().makeRotationX(tilt);
    this.add(this.tube, m.scale(new THREE.Vector3(diameter, length, diameter)).setPosition(x, y, z), tint, 'metal');
  }

  strap(x, y, z, w, h, d, tint, tilt) {
    const m = new THREE.Matrix4().makeRotationX(tilt);
    this.add(this.block, m.scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z), tint, 'metal');
  }

  build(map, noise) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setIndex(this.index);
    const paint = new THREE.MeshStandardMaterial({
      name: 'Yard fittings', map, vertexColors: true, roughness: 0.65, metalness: 0.21,
    });
    if (noise) paint.onBeforeCompile = shader => {
      shader.uniforms.yardNoise = { value: noise };
      shader.vertexShader = 'varying vec3 yardPoint;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n yardPoint = position;');
      shader.fragmentShader = 'uniform sampler2D yardNoise; varying vec3 yardPoint;\n' +
        shader.fragmentShader.replace('#include <color_fragment>', `
          #include <color_fragment>
          vec2 wall = yardPoint.xy + yardPoint.z * vec2(0.81, 0.08);
          vec4 age = texture2D(yardNoise, wall * vec2(1.84, 0.34));
          float spray = 1.0 - smoothstep(0.0, 1.2, yardPoint.y + age.g * 0.64 - 0.28);
          diffuseColor.rgb *= (0.67 + age.b * 0.56) * (1.0 - spray * 0.46);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.05, 0.019),
            smoothstep(0.59, 0.81, age.a) * mix(0.49, 0.29, vColor.r));
        `);
    };
    const mesh = new THREE.Mesh(geo, paint);
    mesh.name = 'Loading bays and freight hardware';
    mesh.receiveShadow = mesh.castShadow = true;
    return mesh;
  }
}

/** The recessed faces on the six open doors, from the hinges of the level props. */
function openDoors(m) {
  const doors = [
    [-5.781, 14.744, -5.604, 15.809, 'caution'],
    [-5.601, 18.181, -5.981, 19.192, 'conditions'],
    [0.600, 15.823, 1.056, 14.844, 'manifest'],
    [0.974, 19.195, 0.602, 18.181, 'lock'],
    [34.604, 26.808, 34.756, 25.738, 'lock'],
    [34.838, 30.242, 34.604, 29.188, 'manifest'],
  ];
  for (const [i, [x, z, x2, z2, label]] of doors.entries()) {
    m.at(x, 0, z, Math.atan2(z - z2, x2 - x));
    const rib = i < 4 ? 0xb05b3c : 0x405874;
    const edge = i < 4 ? 0xcd724d : 0x557599;
    const side = (i % 2 ? -1 : 1) * (i < 2 ? 1 : -1);
    for (const u of [0.019, 1.061]) {
      m.box(u, 1.285, 0.012, 0.038, 2.28, 0.034, RUBBER);
      m.box(u + (u < 0.5 ? 0.045 : -0.045), 1.285, 0.018, 0.05, 2.26, 0.048, rib);
    }
    for (const y of [0.19, 0.66, 1.22, 1.92, 2.375]) {
      m.box(0.54, y, 0.018, 0.91, 0.086, 0.048, rib);
      m.box(0.54, y + 0.044, 0.018, 0.91, 0.009, 0.042, edge);
      for (const u of [0.13, 0.95]) m.pipe(u, y, 0.046, 0.028, 0.014, STEEL, HALF);
    }
    // Hinge knuckles, strike plates and the return spring on the hold-back catch.
    for (const y of [0.35, 1.22, 2.22]) {
      m.box(0.54 + side * 0.435, y, 0.051, 0.19, 0.061, 0.021, IRON);
      m.pipe(0.54 + side * 0.523, y, 0.055, 0.044, 0.154, STEEL);
      m.pipe(0.54 + side * 0.38, y, 0.064, 0.026, 0.012, EDGE, HALF);
    }
    const catchX = 0.54 - side * 0.33;
    m.box(catchX, 1.02, 0.022, 0.094, 0.23, 0.047, IRON);
    m.box(catchX + side * 0.108, 1.04, 0.065, 0.26, 0.035, 0.037, EDGE, -side * 0.09);
    m.pipe(catchX, 1.05, 0.08, 0.054, 0.032, STEEL, HALF);
    const h = label === 'conditions' ? 0.49 : 0.24;
    m.mark(label, 0.54, 1.59, 0.006, 0.393, h, i === 2 ? 0.06 : 0);
    if (i === 0 || i === 3) m.mark('manifest', 0.68, 0.87, 0.007, 0.266, 0.166, -0.042);
    m.mark('reflector', 0.54 - side * 0.29, 2.25, 0.007, 0.215, 0.061);
  }
  for (const [x, z, yaw] of [[-5.53, 17, -HALF], [0.53, 17, HALF], [34.53, 28, HALF]]) {
    m.at(x, 0, z, yaw);
    for (const side of [-1, 1]) {
      m.mark('stripes', side * 0.85, 2.514, 0.024, 0.1, 0.462, HALF);
      m.box(side * 1.126, 2.528, 0.014, 0.096, 0.046, 0.014, RUBBER);
    }
  }
  for (const sign of [-1, 1]) {
    m.at(-2.5, 0, 17, sign > 0 ? 0 : Math.PI);
    for (const y of [0.285, 2.29]) {
      m.box(0, y, -1.121, 5.88, 0.064, 0.056, IRON);
      for (let i = -5; i <= 5; i++) m.box(i * 0.533, y, -1.089, 0.206, 0.033, 0.012, RUBBER);
    }
  }
}

function bays(m) {
  for (const [number, x, out] of [[1, -9, 1], [2, 21, -1]]) {
    m.at(x, 0, 10);
    m.box(0, 2.837, 0.089, 3.84, 0.175, 0.168, IRON);
    m.box(0, 2.933, 0.09, 3.936, 0.028, 0.212, STEEL);
    m.box(0, 2.944, 0.208, 1.19, 0.456, 0.047, RUBBER);
    m.mark('gate' + number, 0, 2.944, 0.235, 1.136, 0.43);
    for (const side of [-1, 1]) {
      const u = side * 1.812;
      m.box(u, 1.368, 0.041, 0.246, 2.734, 0.096, IRON);
      m.box(u, 0.758, 0.109, 0.268, 1.516, 0.136, RUBBER);
      m.mark('stripes', u, 0.855, 0.18, 0.231, 1.184);
      m.mark('stripes', u + side * 0.136, 0.855, 0.119, 0.115, 1.185, 0, side * HALF);
      for (const y of [0.18, 1.484, 1.84, 2.52]) {
        m.pipe(u, y, y > 1.6 ? 0.096 : 0.184, 0.046, 0.018, STEEL, HALF);
      }
    }
    const post = out * 1.824;
    m.box(post, 3.752, 0.048, 0.156, 1.41, 0.104, IRON);
    for (const y of [3.195, 4.301]) {
      m.box(post, y, 0.623, 0.069, 0.068, 1.218, STEEL);
      m.box(post, y, 0.082, 0.212, 0.164, 0.103, RUBBER);
    }
    m.box(post, 3.75, 0.687, 0.082, 1.066, 1.066, IRON);
    for (const side of [-1, 1]) m.mark('bay' + number, post + side * 0.045, 3.75, 0.687, 1.04, 1.04, 0, side * HALF);
    m.pipe(post, 2.522, 0.129, 0.036, 1.355, STEEL);
    m.box(post, 1.815, 0.135, 0.221, 0.353, 0.151, 0xbd7932);
    m.box(post, 1.815, 0.212, 0.17, 0.301, 0.016, IRON);
    m.pipe(post, 1.888, 0.239, 0.077, 0.042, 0x6f9f72, HALF);
    m.pipe(post, 1.752, 0.254, 0.103, 0.066, 0xb53023, HALF);
  }
  for (const x of [-12.04, -5.85, 6.03, 17.88]) {
    m.at(x, 0, 10);
    m.pipe(0, 3.956, 0.23, 0.144, 7.91, 0x6f6557);
    m.pipe(0, 0.524, 0.23, 0.182, 1.046, IRON);
    for (const y of [1.072, 2.88, 5.32, 7.72]) {
      m.pipe(0, y, 0.23, 0.197, 0.068, STEEL);
      m.box(0, y, 0.105, 0.108, 0.068, 0.18, IRON);
    }
  }
  for (const x of [1.5, 6.96, 13.5]) {
    m.at(x, 0.606, 12.6);
    m.box(0, 0, 0.024, 0.486, 0.244, 0.059, IRON);
    m.box(0, 0, 0.056, 0.336, 0.146, 0.018, RUBBER);
    m.box(0, 0, 0.079, 0.135, 0.166, 0.056, STEEL);
    for (const side of [-1, 1]) m.pipe(side * 0.198, 0, 0.06, 0.047, 0.024, EDGE, HALF);
  }
}

/** The blue van at the east fence has collision across its opening. Fill it with
 * crated cargo so it reads differently from the walk-through shortcut. */
function crates(m) {
  m.at(34.53, 0, 28, HALF);
  for (const [x, y, z, width, height, tint] of [
    [0, 0.13, -0.64, 2.01, 0.86, 0x8c7556],
    [-0.465, 0.99, -0.83, 1.02, 1.06, 0xb5946d],
    [0.537, 0.99, -0.65, 0.905, 0.72, 0x99805a],
  ]) {
    const lid = tint === 0xb5946d ? 0xceaa7e : 0xb5986d;
    const front = z + 0.448;
    m.box(x, y + height / 2, z, width, height, 0.89, tint);
    for (let i = 1; i < 6; i++) {
      m.box(x, y + height * i / 6, front, width, 0.009, 0.01, 0x534735);
    }
    for (const dy of [0.052, height - 0.052]) m.box(x, y + dy, front, width, 0.102, 0.07, lid);
    for (const s of [-1, 1]) {
      m.box(x + s * (width * 0.5 - 0.059), y + height * 0.5, front, 0.118, height - 0.204, 0.07, lid);
      m.box(x + s * width * 0.291, y + height * 0.5, front + 0.036, 0.034, height, 0.013, RUBBER);
      m.box(x + s * width * 0.291, y + height - 0.001, z, 0.034, 0.007, 0.968, RUBBER);
      m.box(x + s * width * 0.291, y + height * 0.37, front + 0.049, 0.047, 0.064, 0.019, STEEL);
    }
    const warning = x < 0;
    m.mark(warning ? 'burn' : 'manifest', x, y + height * 0.54, front + 0.009,
      warning ? 0.29 : 0.327, warning ? 0.29 : 0.204, warning ? -Math.PI / 4 : 0.033);
  }
  for (const s of [-1, 1]) {
    m.box(0, 0.988, -0.103, 2.655, 0.055, 0.019, 0xc88b43, s * 0.608);
    m.box(s * 0.759, 0.459, -0.082, 0.182, 0.079, 0.032, STEEL, -s * 0.608);
    m.box(s * 0.759, 0.459, -0.056, 0.132, 0.041, 0.032, IRON, -s * 0.608);
  }
}

/** Rails, end vents and the paired holes in each side casting. */
function stacks(m) {
  // Centres and tier offsets follow the south stacks in tools/level_layout.py.
  const boxes = [
    [-36, 24.5, HALF, 20, 2], [-30.5, 18.5, 0, 40, 1], [-24, 27, 0, 40, 2],
    [-20.5, 15.2, 0, 20, 1], [-12, 22, HALF, 40, 2], [-4, 28, 0, 20, 1],
    [-2.5, 17, 0, 20, 1], [5, 23.5, HALF, 20, 3], [14.6, 27.6, 0, 40, 2],
    [13.5, 18.5, 0, 20, 1], [24, 22, HALF, 40, 2], [31.5, 28, 0, 20, 1],
    [32.5, 16, 0, 20, 1], [39.5, 23, HALF, 20, 2],
  ];
  for (const [x, z, yaw, size, tiers] of boxes) {
    const half = size === 40 ? 6.095 : 3.03;
    for (let i = 0; i < tiers; i++) for (const side of [0, Math.PI]) {
      m.at(x + (i % 2) * 0.07, i * 2.59, z, yaw + side);
      if (i) m.box(0, -0.013, 1.158, 2 * half - 0.3, 0.051, 0.084, RUBBER);
      for (const s of [-1, 1]) {
        for (const y of [0.062, 2.532]) {
          m.box(s * (half - 0.08), y, 1.225, 0.091, 0.046, 0.01, RUBBER);
        }
        if (i === 0) m.mark('reflector', s * (half - 0.415), 0.084, 1.225, 0.325, 0.057);
      }
      const vent = -half + 0.492;
      m.box(vent, 2.207, 1.208, 0.354, 0.174, 0.069, IRON);
      m.mark('vent', vent, 2.207, 1.245, 0.348, 0.166);
      if (!i && [5, 13.5, -30.5, -12, 24].includes(x)) {
        const warning = x === 13.5 || x === -30.5 ? 'oxidizer' : 'burn';
        m.box(half - 0.617, 1.26, 1.194, 0.381, 0.381, 0.083, IRON, -Math.PI / 4);
        m.mark(warning, half - 0.617, 1.26, 1.239, 0.36, 0.36, -Math.PI / 4);
      }
    }
  }
}

/** Finish the curtain straps and run reflective tape down the frame of the trailer. */
function trailer(m) {
  for (const side of [1, -1]) {
    m.at(4.3, 0, 16.7, -side * HALF);
    m.box(0, 3.187, 1.29, 3.236, 0.621, 0.061, 0x324958);
    m.mark('freight', 0, 3.187, 1.325, 3.22, 0.609);
    for (let i = 0; i < 11; i++) {
      const x = (-3 + i * 0.62) * side;
      m.box(x, 1.175, 1.339, 0.085, 0.185, 0.033, IRON);
      m.box(x, 1.215, 1.36, 0.075, 0.131, 0.029, EDGE);
      m.box(x, 1.207, 1.378, 0.049, 0.064, 0.015, RUBBER);
      m.box(x, 2.804, 1.313, 0.077, 0.055, 0.052, STEEL);
      m.mark('reflector', x - side * 0.31, 1.003, 1.288, 0.38, 0.066);
    }
    for (const x of [-2.5, -1.35]) {
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        m.pipe(x * side + 0.155 * Math.cos(a), 0.5 + 0.155 * Math.sin(a), 1.239, 0.033, 0.057, STEEL, HALF);
      }
    }
  }
}

/** A second pair of tie-downs, perpendicular to the ropes over the tarp. */
function coveredCargo(m) {
  for (const [x, z, yaw] of [[-8.5, 17.7, 82], [42.9, 26.6, 92]]) {
    const tint = x < 0 ? 0xbc823f : 0x90724b;
    for (const s of [-1, 1]) {
      m.at(x, 0, z, THREE.MathUtils.degToRad(yaw) + s * HALF);
      for (const u of [-0.426, 0.426]) {
        if (s === 1) m.strap(u, 1.475, 0, 0.061, 0.019, 2.464, tint, 0);
        m.strap(u, 1.454, 1.267, 0.061, 0.018, 0.102, tint, 0.557);
        m.strap(u, 1.12, 1.291, 0.061, 0.639, 0.018, tint, 0.052);
        m.strap(u, 0.433, 1.349, 0.061, 0.825, 0.018, tint, -0.172);
        m.box(u, 0.848, 1.308, 0.098, 0.194, 0.069, IRON);
        m.box(u, 0.834, 1.352, 0.059, 0.128, 0.043, RUBBER);
        m.strap(u, 0.877, 1.386, 0.074, 0.126, 0.025, STEEL, 0.245);
        m.box(u, 0.92, 1.404, 0.09, 0.026, 0.032, EDGE);
        m.box(u, 0.048, 1.421, 0.081, 0.088, 0.03, IRON);
      }
      if (s === 1) {
        m.box(0.211, 1.058, 1.296, 0.366, 0.233, 0.027, 0x514b37, 0.06);
        m.mark('manifest', 0.211, 1.058, 1.314, 0.331, 0.207, 0.06);
      }
    }
  }
}

/** Local detail only. The original model remains responsible for solid geometry. */
export class YardDetail {
  constructor(ctx, props, noise) {
    if (!globalThis.document) return;
    const { map, tiles } = yardPaint();
    const m = new Hardware(tiles);
    openDoors(m);
    bays(m);
    crates(m);
    stacks(m);
    trailer(m);
    coveredCargo(m);
    ctx.scene.add(m.build(map, noise));
  }
}
