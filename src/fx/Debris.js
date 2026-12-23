/**
 * Small solid pieces: ejected casings, and the chips, splinters and shards of impacts.
 *
 * Both are instanced meshes with their own light-weight motion: gravity, tumbling, and bounces on
 * whatever a ray finds in front of the piece. Casings test each step. Chips share one ground height
 * per burst, because hundreds of rays per frame would cost too much.
 */
import * as THREE from 'three';
import { GRAVITY, GROUP } from '../shared/constants.js';

const _matrix = new THREE.Matrix4(), _scale = new THREE.Vector3(), _step = new THREE.Vector3();
const _spin = new THREE.Quaternion(), _axis = new THREE.Vector3(), _color = new THREE.Color();
const RAY = { mask: GROUP.STATIC, exclude: null };
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/** One flying piece. All pieces are created once and reused. */
class Piece {
  position = new THREE.Vector3(); velocity = new THREE.Vector3(); quaternion = new THREE.Quaternion();
  spin = new THREE.Vector3(); scale = new THREE.Vector3(1, 1, 1);
  active = false; resting = false; age = 0; life = 0; ground = 0; bounces = 0; view = false;
}

/** Turn by an angular velocity over a short time. */
function tumble(piece, dt) {
  const speed = piece.spin.length();
  if (speed < 0.01) return;
  _spin.setFromAxisAngle(_axis.copy(piece.spin).divideScalar(speed), speed * dt);
  piece.quaternion.premultiply(_spin);
}

/** A jagged low-poly chunk. Scaled unevenly it also serves as a splinter or a shard. */
function chunkGeometry() {
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const p = geometry.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i += 1) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!seen.has(key)) seen.set(key, 0.55 + 0.6 * Math.abs(Math.sin(seen.size * 12.9898) * 43758.5453 % 1));
    const k = seen.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Bottle-necked rifle case, 1 unit long along Z with its mouth at +Z. */
function caseGeometry() {
  const profile = [[0, -0.5], [0.095, -0.5], [0.108, -0.49], [0.108, -0.462], [0.088, -0.45], [0.088, -0.425], [0.108, -0.405], [0.105, 0.2], [0.068, 0.3], [0.066, 0.5], [0.054, 0.5], [0.05, 0.28], [0, 0.26]];
  return new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), 12).rotateX(Math.PI / 2);
}

export class Debris {
  constructor(ctx, chipCount, caseCount) {
    this.ctx = ctx;
    this.chips = this.#pool(chunkGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.92, flatShading: true }), chipCount, 'fx chips');
    this.chips.mesh.setColorAt(0, _color.set(1, 1, 1));
    const brass = new THREE.MeshStandardMaterial({ color: 0xb8904f, metalness: 1, roughness: 0.34, side: THREE.DoubleSide });
    const shape = caseGeometry();
    this.cases = this.#pool(shape, brass, caseCount, 'fx cases');
    this.cases.mesh.castShadow = true; this.cases.mesh.userData.shadow = 'dynamic';
    // Drawn once behind the loading screen while all cases are hidden, or the first shot would wait for its shadow shader.
    this.cases.mesh.visible = true;
    /** Cases still in front of the gun, drawn with the first-person model. */
    this.near = this.#pool(shape, brass, 10, 'fx near cases');
  }

  #pool(geometry, material, count, name) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name; mesh.frustumCulled = false; mesh.raycast = () => {}; mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < count; i += 1) mesh.setMatrixAt(i, HIDDEN);
    mesh.visible = false;
    return { mesh, pieces: Array.from({ length: count }, () => new Piece()), cursor: 0 };
  }

  #take(pool) {
    const index = pool.cursor;
    pool.cursor = (index + 1) % pool.pieces.length;
    const piece = pool.pieces[index];
    piece.active = true; piece.resting = false; piece.age = 0; piece.bounces = 0;
    piece.quaternion.random();
    pool.mesh.visible = true;
    return piece;
  }

  /** Throw one chip. `color` is linear RGB. `x, y, z` are its half sizes. */
  chip(position, velocity, color, x, y, z, ground, life) {
    const index = this.chips.cursor, piece = this.#take(this.chips);
    piece.position.copy(position); piece.velocity.copy(velocity); piece.scale.set(x, y, z);
    piece.spin.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(50);
    piece.ground = ground; piece.life = life;
    this.chips.mesh.setColorAt(index, _color.setRGB(color[0], color[1], color[2]));
    this.chips.mesh.instanceColor.needsUpdate = true;
  }

  /** Eject a casing. With `view` the position and velocity are in the space of the first-person camera. */
  casing(position, velocity, view, length) {
    const piece = this.#take(view ? this.near : this.cases);
    piece.position.copy(position); piece.velocity.copy(velocity); piece.scale.setScalar(length);
    piece.quaternion.identity();
    if (!view) piece.quaternion.random();
    piece.spin.set((Math.random() - 0.3) * 14, 18 + Math.random() * 16, (Math.random() - 0.5) * 12);
    piece.life = view ? 0.11 : 9;
  }

  update(dt) {
    if (dt <= 0) return;
    this.#moveChips(dt);
    this.#moveNear(dt);
    this.#moveCases(dt);
  }

  #moveChips(dt) {
    const { mesh, pieces } = this.chips;
    if (!mesh.visible) return;
    let any = false;
    for (let i = 0; i < pieces.length; i += 1) {
      const piece = pieces[i];
      if (!piece.active) continue;
      any = true;
      piece.age += dt;
      if (piece.age > piece.life) { piece.active = false; mesh.setMatrixAt(i, HIDDEN); continue; }
      if (!piece.resting) {
        piece.velocity.y += GRAVITY * 0.8 * dt; piece.velocity.multiplyScalar(Math.exp(-0.7 * dt));
        piece.position.addScaledVector(piece.velocity, dt);
        tumble(piece, dt);
        if (piece.position.y < piece.ground && piece.velocity.y < 0) {
          piece.position.y = piece.ground; piece.bounces += 1;
          piece.velocity.set(piece.velocity.x * 0.55, piece.velocity.y * -0.34, piece.velocity.z * 0.55); piece.spin.multiplyScalar(0.6);
          if (piece.velocity.y < 0.45) piece.resting = true;
        }
      }
      // Chips shrink away at the end, which is not noticeable at their size.
      const left = Math.min(1, (piece.life - piece.age) * 3);
      mesh.setMatrixAt(i, _matrix.compose(piece.position, piece.quaternion, _scale.copy(piece.scale).multiplyScalar(left)));
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.visible = any;
  }

  /** The first moments of a casing, beside the gun. Then it moves into the world. */
  #moveNear(dt) {
    const { mesh, pieces } = this.near;
    if (!mesh.visible) return;
    const { camera, viewCamera, player } = this.ctx;
    let any = false;
    for (let i = 0; i < pieces.length; i += 1) {
      const piece = pieces[i];
      if (!piece.active) continue;
      any = true; piece.age += dt;
      piece.velocity.y += GRAVITY * 0.5 * dt;
      piece.position.addScaledVector(piece.velocity, dt);
      tumble(piece, dt);
      if (piece.age > piece.life) {
        piece.active = false; mesh.setMatrixAt(i, HIDDEN);
        const out = this.#take(this.cases);
        out.position.copy(piece.position); viewToWorld(out.position, camera, viewCamera);
        out.velocity.copy(piece.velocity).applyQuaternion(camera.quaternion);
        if (player?.velocity) out.velocity.add(player.velocity);
        out.quaternion.copy(camera.quaternion).multiply(piece.quaternion);
        out.spin.copy(piece.spin).applyQuaternion(camera.quaternion);
        out.scale.copy(piece.scale); out.life = 9;
        continue;
      }
      mesh.setMatrixAt(i, _matrix.compose(piece.position, piece.quaternion, piece.scale));
    }
    mesh.instanceMatrix.needsUpdate = true; mesh.visible = any;
  }

  #moveCases(dt) {
    const { mesh, pieces } = this.cases;
    if (!mesh.visible) return;
    const { physics, events } = this.ctx;
    let any = false, moved = false;
    for (let i = 0; i < pieces.length; i += 1) {
      const piece = pieces[i];
      if (!piece.active) continue;
      any = true; piece.age += dt;
      if (piece.age > piece.life) { piece.active = false; mesh.setMatrixAt(i, HIDDEN); moved = true; continue; }
      if (piece.resting && piece.life - piece.age > 0.4) continue;
      moved = true;
      if (!piece.resting) {
        piece.velocity.y += GRAVITY * 0.75 * dt;
        const length = piece.velocity.length() * dt, radius = piece.scale.x * 0.11;
        const hit = length > 1e-5 ? physics?.raycast?.(piece.position, _step.copy(piece.velocity).normalize(), length + radius, RAY) : null;
        if (hit && hit.distance > 0) {
          piece.position.copy(hit.point).addScaledVector(hit.normal, radius);
          const into = piece.velocity.dot(hit.normal);
          piece.velocity.addScaledVector(hit.normal, -into * 1.42).multiplyScalar(0.62);
          piece.spin.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(Math.min(-into * 16, 40));
          piece.bounces += 1;
          if (piece.bounces === 1) events.emit('fx:casing', { position: piece.position, surface: hit.surface });
          if (hit.normal.y > 0.7 && (-into < 0.7 || piece.bounces > 5)) this.#settle(piece);
        } else piece.position.addScaledVector(piece.velocity, dt);
        if (piece.position.y < -30) piece.age = piece.life;
        tumble(piece, dt);
      }
      _scale.copy(piece.scale).multiplyScalar(Math.min(1, (piece.life - piece.age) * 4));
      mesh.setMatrixAt(i, _matrix.compose(piece.position, piece.quaternion, _scale));
    }
    if (moved) mesh.instanceMatrix.needsUpdate = true;
    mesh.visible = any;
  }

  /** Lay a casing on its side. */
  #settle(piece) {
    piece.resting = true;
    _axis.set(0, 0, 1).applyQuaternion(piece.quaternion).setY(0);
    if (_axis.lengthSq() < 1e-4) _axis.set(1, 0, 0);
    piece.quaternion.setFromUnitVectors(_step.set(0, 0, 1), _axis.normalize());
  }

  clear() {
    for (const { mesh, pieces } of [this.chips, this.cases, this.near]) {
      pieces.forEach((piece, i) => { piece.active = false; mesh.setMatrixAt(i, HIDDEN); });
      mesh.instanceMatrix.needsUpdate = true; mesh.visible = false;
    }
  }
}

/**
 * Move a point from first-person space into the world so that it stays at the same place on the
 * screen and keeps its apparent size, although the two cameras have different fields of view.
 */
export function viewToWorld(point, camera, viewCamera) {
  const scale = Math.tan(THREE.MathUtils.degToRad(viewCamera.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  point.z *= scale;
  return point.applyMatrix4(camera.matrixWorld);
}
