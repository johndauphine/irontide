/**
 * One first-person arm: two-bone IK for the arm and authored or solved curls for the fingers.
 *
 * Bones use the WebXR hand convention: -Z points to the finger tips, +Y is the back of the hand.
 * The left arm is the right arm inside a group mirrored in X, so all maths here is right-handed and the caller
 * passes mirrored targets. `mirrorPosition` and `mirrorQuaternion` convert between the two spaces.
 */
import * as THREE from 'three';

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const UPPER = 0.285, FORE = 0.279;
const DEG = Math.PI / 180;
/** Skin radius at the middle and end of each finger bone, glove included, in metres. */
const RADII = { thumb: [0.0150, 0.0135, 0.0108], index: [0.0140, 0.0128, 0.0094], middle: [0.0130, 0.0122, 0.0093], ring: [0.0126, 0.0122, 0.0090], pinky: [0.0120, 0.0110, 0.0082] };
/** The centre of the palm skin in the hand frame. Grips place this point on the gun. */
export const PALM = new THREE.Vector3(0, -0.0270, -0.074);

const _e = new THREE.Vector3(), _s = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(), _pole = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const AXIS_X = new THREE.Vector3(1, 0, 0), AXIS_Y = new THREE.Vector3(0, 1, 0), AXIS_Z = new THREE.Vector3(0, 0, 1);

export const mirrorPosition = (p) => { p.x = -p.x; return p; };
export const mirrorQuaternion = (q) => { q.y = -q.y; q.z = -q.z; return q; };

/** Rotation whose -Z is `forward` and whose +Y is as close as possible to `up`. */
export function lookRotation(forward, up, out) {
  _z.copy(forward).normalize().negate();
  _x.crossVectors(up, _z);
  if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0);
  _x.normalize(); _y.crossVectors(_z, _x);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

/** Number of values in a finger pose: thumb [bend, spread, roll, middle, tip], others [base, middle, tip, spread]. */
export const POSE_SIZE = 21;
export const poseOffset = (finger) => (finger === 0 ? 0 : 5 + (finger - 1) * 4);

export class ArmRig {
  /** @param {THREE.Object3D} model clone of arm.glb @param {boolean} mirrored left arm */
  constructor(model, mirrored) {
    this.space = new THREE.Group();
    this.space.name = mirrored ? 'arm-left' : 'arm-right';
    if (mirrored) this.space.scale.x = -1;
    this.space.add(model);
    this.mirrored = mirrored;
    this.bones = {};
    model.traverse((o) => { if (o.isBone) this.bones[o.name] = o; });
    this.shoulder = new THREE.Vector3(0.17, -0.24, 0.12);
    this.pole = new THREE.Vector3(0.5, -1, 0.15);
    this.pose = new Float32Array(POSE_SIZE);
    this.chains = FINGERS.map((finger) => {
      const stem = finger === 'thumb' ? 'thumb' : `${finger}-finger`;
      const names = finger === 'thumb' ? ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'] : ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'];
      return names.map((name) => { const bone = this.bones[`${stem}-${name}`]; return { bone, rest: bone.quaternion.clone(), at: bone.position.clone(), parent: bone.parent }; });
    });
  }

  /** Place the hand and bend the arm toward it. Both values are in the arm's own (mirrored) space. */
  reach(position, quaternion) {
    const { upper, fore, twist, hand } = this.bones;
    _s.copy(this.shoulder);
    _d.subVectors(position, _s);
    let distance = _d.length();
    const longest = (UPPER + FORE) * 0.985;
    if (distance > longest) { _s.addScaledVector(_d, (distance - longest) / distance); distance = longest; } // The unseen shoulder follows a far reach.
    _d.subVectors(position, _s).normalize();
    const along = (distance * distance + UPPER * UPPER - FORE * FORE) / (2 * distance);
    const height = Math.sqrt(Math.max(UPPER * UPPER - along * along, 0));
    _pole.copy(this.pole).addScaledVector(_d, -this.pole.dot(_d)).normalize();
    _e.copy(_s).addScaledVector(_d, along).addScaledVector(_pole, height);
    // The forearm rolls with the hand, so the visible sleeve never wrings. The upper arm hides the difference.
    _up.set(0, 1, 0).applyQuaternion(quaternion);
    _d.subVectors(position, _e);
    lookRotation(_d, _up, _q);
    _d.subVectors(_e, _s);
    lookRotation(_d, _up, _q2);
    upper.position.copy(_s); upper.quaternion.copy(_q2);
    fore.position.set(0, 0, -UPPER); fore.quaternion.copy(_q2.invert()).multiply(_q);
    twist.position.set(0, 0, -FORE / 2); twist.quaternion.identity();
    hand.position.set(0, 0, -FORE); hand.quaternion.copy(_q.invert()).multiply(quaternion);
    this.wristBend = 2 * Math.acos(Math.min(1, Math.abs(hand.quaternion.w))) / DEG;
  }

  /** Bend the fingers. `pose` holds degrees, see POSE_SIZE. */
  setPose(pose) {
    this.pose.set(pose);
    for (let f = 0; f < 5; f += 1) for (let j = 0; j < 3; j += 1) this.#joint(f, j, pose, this.chains[f][j].bone.quaternion);
  }

  #joint(f, j, pose, out) {
    const o = poseOffset(f);
    out.copy(this.chains[f][j].rest);
    if (f === 0) {
      if (j === 0) out.multiply(_q3.setFromAxisAngle(AXIS_Y, pose[o + 1] * DEG)).multiply(_q3.setFromAxisAngle(AXIS_Z, pose[o + 2] * DEG)).multiply(_q3.setFromAxisAngle(AXIS_X, -pose[o] * DEG));
      else out.multiply(_q3.setFromAxisAngle(AXIS_X, -pose[o + 2 + j] * DEG));
      return out;
    }
    if (j === 0) out.multiply(_q3.setFromAxisAngle(AXIS_Y, pose[o + 3] * DEG));
    return out.multiply(_q3.setFromAxisAngle(AXIS_X, -pose[o + j] * DEG));
  }

  /**
   * Close the fingers around a mesh until each bone touches it, like a real grip.
   * @param {THREE.Vector3} position @param {THREE.Quaternion} quaternion hand pose in gun space (mirrored for the left arm)
   * @param {{distance: (point: THREE.Vector3) => number}} surface distance to the gun in gun space
   * @param {ArrayLike<number>} start open pose @param {ArrayLike<number>} limit most closed pose
   * @param {boolean[]} [solved] which fingers to solve; the others copy `limit`
   */
  solveGrip(position, quaternion, surface, start, limit, solved = [true, true, true, true, true]) {
    const pose = Float32Array.from(start), trial = new Float32Array(POSE_SIZE);
    const base = new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(1, 1, 1));
    const links = Array.from({ length: 4 }, () => new THREE.Matrix4()), local = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3();
    const meta = new THREE.Matrix4(), palmar = new THREE.Vector3();
    const touching = (f, candidate) => {
      let first = 9;
      const chain = this.chains[f];
      meta.copy(base);
      if (f > 0) { const m = chain[0].parent; meta.multiply(local.compose(m.position, m.quaternion, one)); }
      for (let j = 0; j < 4; j += 1) {
        this.#jointOrRest(f, j, candidate, q);
        links[j].multiplyMatrices(j === 0 ? meta : links[j - 1], local.compose(chain[j].at, q, one));
      }
      for (let j = 0; j < 3 && first === 9; j += 1) {
        a.setFromMatrixPosition(links[j]); b.setFromMatrixPosition(links[j + 1]);
        palmar.setFromMatrixColumn(links[j], 1);
        const r = RADII[FINGERS[f]][j];
        for (const t of [0.35, 0.7, 1]) {
          p.lerpVectors(a, b, t);
          if (surface.distance(p) < r * 0.94) { first = j; break; }
        }
      }
      return first;
    };
    for (let f = 0; f < 5; f += 1) {
      const o = poseOffset(f), joints = f === 0 ? [o, o + 3, o + 4] : [o, o + 1, o + 2];
      const extras = f === 0 ? [o + 1, o + 2] : [o + 3];
      for (const e of extras) pose[e] = limit[e];
      if (!solved[f]) { for (const j of joints) pose[j] = limit[j]; continue; }
      const free = [true, true, true];
      for (let step = 0; step < 110; step += 1) {
        for (let j = 0; j < 3; j += 1) {
          if (!free[j]) continue;
          trial.set(pose);
          trial[joints[j]] = Math.min(limit[joints[j]], pose[joints[j]] + [1.1, 1.3, 0.9][j]);
          const contact = touching(f, trial);
          // A bone stops when it, or anything beyond it, would sink into the gun.
          if (contact < 9 && contact >= j) { free[j] = false; if (contact === j) for (let k = 0; k < j; k += 1) free[k] = false; } else pose[joints[j]] = trial[joints[j]];
          if (pose[joints[j]] >= limit[joints[j]]) free[j] = false;
        }
        if (!free.includes(true)) break;
      }
    }
    return pose;
  }

  #jointOrRest(f, j, pose, out) { return j < 3 ? this.#joint(f, j, pose, out) : out.copy(this.chains[f][3].rest); }
}
