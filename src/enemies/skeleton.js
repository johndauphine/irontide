/**
 * The runtime skeleton. Rest bones have no rotation, so a bone matrix is simply
 * "rotate around the rest joint, then move to the posed joint". We write those matrices straight
 * into the skinning texture and skip the scene graph, which keeps fourteen soldiers cheap.
 */
import { Bone, Matrix4, Quaternion, Skeleton, Vector3 } from 'three';

/** Bone indices, in the order written by tools/enemies_build.py. */
export const B = {
  PELVIS: 0, SPINE: 1, SPINE1: 2, SPINE2: 3, NECK: 4, HEAD: 5,
  L_CLAVICLE: 6, L_UPPER: 7, L_FORE: 8, L_TWIST: 9, L_HAND: 10,
  R_CLAVICLE: 11, R_UPPER: 12, R_FORE: 13, R_TWIST: 14, R_HAND: 15,
  L_THIGH: 16, L_CALF: 17, L_FOOT: 18, L_TOE: 19, R_THIGH: 20, R_CALF: 21, R_FOOT: 22, R_TOE: 23,
};
/** Bones that move freely and have motion capture. The fingers follow: five per hand, three joints each, thumb first. */
export const BODY_BONES = 24;
export const FINGERS = { L: 24, R: 39 };
export const FINGER_BONES = 15;
export const BONE_COUNT = BODY_BONES + 2 * FINGER_BONES;

/** Rest joint positions and parent offsets, shared by all soldiers of one look. */
export class RestSkeleton {
  constructor(bones, hands) {
    this.names = bones.map((bone) => bone.name);
    this.parent = bones.map((bone) => bone.parent);
    this.joint = bones.map((bone) => new Vector3(...bone.position));
    this.offset = this.joint.map((joint, i) => (this.parent[i] < 0 ? joint.clone() : joint.clone().sub(this.joint[this.parent[i]])));
    /** Rest rotation of the hands. Hand space: -Z toward the finger tips, +Y the back of the hand. */
    this.hands = {};
    for (const side of ['L', 'R']) {
      const m = hands[side];
      this.hands[side] = new Quaternion().setFromRotationMatrix(new Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1));
    }
  }

  /** Joint positions from global rotations and `position[0]`. Parents always come first. */
  forward(rotation, position, from = 1, to = BODY_BONES) {
    for (let i = from; i < to; i += 1) {
      const p = this.parent[i];
      position[i].copy(this.offset[i]).applyQuaternion(rotation[p]).add(position[p]);
    }
  }
}

/** Skinning matrices for one soldier, in the local space of its mesh. */
export class SoldierSkeleton extends Skeleton {
  /** @param {RestSkeleton} rest */
  constructor(rest) {
    super(Array.from({ length: BONE_COUNT }, () => new Bone()), Array.from({ length: BONE_COUNT }, () => new Matrix4()));
    this.rest = rest;
    this.rotation = Array.from({ length: BONE_COUNT }, () => new Quaternion());
    this.position = rest.joint.map((joint) => joint.clone());
    this.dirty = true;
  }

  /** The renderer calls this once per frame for visible meshes. */
  update() {
    if (!this.dirty) return;
    this.dirty = false;
    const out = this.boneMatrices;
    for (let i = 0; i < BONE_COUNT; i += 1) {
      const { _x: x, _y: y, _z: z, _w: w } = this.rotation[i];
      const p = this.position[i], r = this.rest.joint[i], k = i * 16;
      const m00 = 1 - 2 * (y * y + z * z), m01 = 2 * (x * y - w * z), m02 = 2 * (x * z + w * y);
      const m10 = 2 * (x * y + w * z), m11 = 1 - 2 * (x * x + z * z), m12 = 2 * (y * z - w * x);
      const m20 = 2 * (x * z - w * y), m21 = 2 * (y * z + w * x), m22 = 1 - 2 * (x * x + y * y);
      out[k] = m00; out[k + 1] = m10; out[k + 2] = m20; out[k + 3] = 0;
      out[k + 4] = m01; out[k + 5] = m11; out[k + 6] = m21; out[k + 7] = 0;
      out[k + 8] = m02; out[k + 9] = m12; out[k + 10] = m22; out[k + 11] = 0;
      out[k + 12] = p.x - (m00 * r.x + m01 * r.y + m02 * r.z);
      out[k + 13] = p.y - (m10 * r.x + m11 * r.y + m12 * r.z);
      out[k + 14] = p.z - (m20 * r.x + m21 * r.y + m22 * r.z);
      out[k + 15] = 1;
    }
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}
