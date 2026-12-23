/**
 * One soldier: mesh, gun, rig, health and death. Decisions are made by Brain.js.
 * Matches the enemy shape in docs/CONTRACT.md: position, head, alive, health, type, hit().
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { BONE_DAMAGE, TYPES } from './types.js';
import { ScopeGlint } from './ScopeGlint.js';
import { SoldierRig } from './SoldierRig.js';
import { B, FINGERS } from './skeleton.js';

const Y = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
const ONE = new THREE.Vector3(1, 1, 1);
const gunBounds = new THREE.Box3(), DOWN = new THREE.Vector3(0, -1, 0);
const FLOOR = { mask: GROUP.STATIC };
const LOD_DISTANCE = [13, 30];
/** Seconds of an animated flinch before physics takes the body over. */
const REACTION = 0.09;

/** Names of createHumanoidRagdoll for our bones. */
const RAGDOLL = {
  pelvis: B.PELVIS, chest: B.SPINE1, neck: B.NECK, head: B.HEAD, upperArmL: B.L_UPPER, forearmL: B.L_FORE, handL: B.L_HAND, upperArmR: B.R_UPPER, forearmR: B.R_FORE, handR: B.R_HAND,
  thighL: B.L_THIGH, calfL: B.L_CALF, footL: B.L_FOOT, toeL: B.L_TOE, thighR: B.R_THIGH, calfR: B.R_CALF, footR: B.R_FOOT, toeR: B.R_TOE,
};
/** Which simulated part every bone copies. */
const FOLLOW = [];
for (const [name, bones] of Object.entries({
  pelvis: [B.PELVIS], chest: [B.SPINE1, B.SPINE2, B.NECK, B.L_CLAVICLE, B.R_CLAVICLE], head: [B.HEAD], upperArmL: [B.L_UPPER], forearmL: [B.L_FORE, B.L_TWIST, B.L_HAND], upperArmR: [B.R_UPPER], forearmR: [B.R_FORE, B.R_TWIST, B.R_HAND],
  thighL: [B.L_THIGH], calfL: [B.L_CALF], footL: [B.L_FOOT, B.L_TOE], thighR: [B.R_THIGH], calfR: [B.R_CALF], footR: [B.R_FOOT, B.R_TOE],
})) for (const bone of bones) FOLLOW[bone] = name;
const HIT_PART = { head: 'head', torso: 'chest', armL: 'upperArmL', armR: 'upperArmR', legL: 'thighL', legR: 'thighR' };

let serial = 0;

export class Soldier {
  constructor(ctx, assets, look) {
    this.ctx = ctx; this.assets = assets; this.look = look;
    this.stage = ctx.scene; // Parent of the meshes. It must not be transformed.
    this.levels = assets.looks[look].variants[0];
    this.rig = new SoldierRig(assets, look);
    this.materials = assets.looks[look].materials;
    this.mesh = new THREE.SkinnedMesh(this.levels[0], this.materials);
    this.mesh.bindMode = THREE.DetachedBindMode;
    this.mesh.bind(this.rig.skeleton, new THREE.Matrix4());
    this.mesh.boundingSphere = this.levels[0].boundingSphere.clone();
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = `enemy-${look}`;
    this.mesh.userData.shadow = 'dynamic';
    this.#cheapShadows();
    this.gunMesh = new THREE.Mesh(); this.magazineMesh = new THREE.Mesh();
    if (look === 'marksman') {
      this.glint = new ScopeGlint();
      this.gunMesh.add(this.glint);
    }
    for (const mesh of [this.gunMesh, this.magazineMesh]) { mesh.matrixAutoUpdate = false; mesh.castShadow = mesh.receiveShadow = true; mesh.userData.shadow = 'dynamic'; }
    this.position = new THREE.Vector3(); this.velocity = new THREE.Vector3(); this.head = new THREE.Vector3();
    this.isEnemy = true;
    this.anchors = Object.fromEntries(Object.keys(RAGDOLL).map((name) => [name, new THREE.Object3D()]));
    this.offsets = [];
    this.grip = 0; this.gripOffset = new THREE.Vector3(); this.gripTurn = new THREE.Quaternion();
    this.muzzle = new THREE.Vector3(); this.muzzleDirection = new THREE.Vector3();
    this.impulse = new THREE.Vector3(); this.wound = { bone: 'torso', point: new THREE.Vector3() };
  }

  /** The shadow map does not care about materials: draw both materials as one range. */
  #cheapShadows() {
    const saved = { start: 0, count: 0 };
    this.mesh.onBeforeShadow = (renderer, object, camera, shadowCamera, geometry, material, group) => {
      saved.start = group.start; saved.count = group.count;
      group.start = 0; group.count = group.materialIndex === 0 ? geometry.index.count : 0;
    };
    this.mesh.onAfterShadow = (renderer, object, camera, shadowCamera, geometry, material, group) => { group.start = saved.start; group.count = saved.count; };
  }

  /** (Re)use this soldier. `stats` has the fields of an entry in types.js. */
  spawn(type, position, yaw, stats = TYPES[type]) {
    this.id = serial += 1;
    this.type = type; this.stats = stats;
    this.mesh.material = this.assets.tinted(this.look, stats.tint[this.id % stats.tint.length]);
    this.health = this.maxHealth = stats.health; this.alive = true;
    this.position.copy(position); this.velocity.set(0, 0, 0);
    const { variants } = this.assets.looks[this.look];
    this.levels = variants[(this.id * 7 + (this.id >> 2)) % variants.length]; // Neighbours differ in kit as well as in colour.
    this.mesh.geometry = this.levels[0];
    this.wield(stats.gun, stats.hold ?? this.assets.guns[stats.gun]);
    this.scale = (stats.scale ?? 1) * (0.975 + Math.random() * 0.05);
    this.level = 0; this.skip = 0; this.pending = 0;
    this.deadFor = 0; this.sinking = 0; this.settled = false;
    this.ragdoll = null; this.fall = null; this.grip = 0;
    this.gunMesh.matrixAutoUpdate = false;
    this.rig.reset(this.position, yaw);
    this.mesh.visible = true;
    this.stage.add(this.mesh, this.gunMesh, this.magazineMesh);
    this.rig.update(1 / 60, this.gun);
    this.present();
    return this;
  }

  /** Take a gun in the hands. @param {object} gun shaped like the entries of SoldierAssets.guns */
  wield(name, gun) {
    this.gunName = name; this.gun = gun;
    this.gunMesh.geometry = gun.gun; this.gunMesh.material = gun.material;
    this.magazineMesh.geometry = gun.magazine ?? gun.gun; this.magazineMesh.material = gun.material;
    this.gunMesh.visible = true; this.magazineMesh.visible = Boolean(gun.magazine);
  }

  remove() {
    if (this.gunBody) { this.ctx.physics?.removeProp?.(this.gunMesh); this.gunBody = null; }
    this.ragdoll?.dispose(); this.ragdoll = null;
    this.stage.remove(this.mesh, this.gunMesh, this.magazineMesh);
    this.alive = false;
  }

  // ---------------------------------------------------------------- damage

  /** Contract entry point. `damage` is before the multiplier for the body part. */
  hit({ damage = 25, point = null, direction = null, bone = 'torso', source = null, weapon = null }) {
    if (!this.alive) return false;
    const { events } = this.ctx;
    const headshot = bone === 'head';
    const amount = damage * (BONE_DAMAGE[bone] ?? 1) * (headshot ? 1 : this.stats.armour);
    this.health -= amount;
    _v.copy(direction ?? _w.set(0, 0, 1)).normalize();
    const strength = THREE.MathUtils.clamp(amount / 38, 0.35, 1.5);
    this.rig.hit(_v, bone, strength);
    const at = point ? this.wound.point.copy(point) : this.wound.point.copy(this.position).setY(this.position.y + 1.2);
    this.wound.bone = bone;
    const payload = { enemy: this, point: at.clone(), direction: _v.clone(), bone, headshot, damage: amount, source, weapon };
    events.emit('enemy:hit', payload);
    if (this.health <= 0) this.#die(payload);
    else this.brain?.onHit(payload);
    return true;
  }

  #die(payload) {
    this.fell(payload.direction, payload.damage);
    this.brain?.onDeath();
    this.ctx.events.emit('enemy:killed', payload);
  }

  /** Stop living and go down, pushed along `direction`. The body collapses during the next updates. */
  fell(direction, damage) {
    this.alive = false; this.health = 0; this.deadFor = 0;
    if (this.glint) this.glint.visible = false;
    this.rig.aimPoint = null; this.rig.reload = -1;
    this.impulse.copy(direction).multiplyScalar(THREE.MathUtils.clamp(damage * 0.9, 28, 150));
  }

  /** Hand the body to the physics engine, or to a simple fall when there is none. */
  #collapse() {
    const { skeleton, hipYaw } = this.rig;
    const physics = this.ctx.physics;
    _q.setFromAxisAngle(Y, hipYaw);
    if (physics?.createHumanoidRagdoll) {
      for (const [name, bone] of Object.entries(RAGDOLL)) {
        const anchor = this.anchors[name];
        anchor.position.copy(skeleton.position[bone]).multiplyScalar(this.scale).applyQuaternion(_q).add(this.position);
        anchor.quaternion.copy(_q).multiply(skeleton.rotation[bone]);
        anchor.updateMatrixWorld(true);
      }
      this.ragdoll = physics.createHumanoidRagdoll(this.anchors, { velocity: _w.copy(this.velocity).multiplyScalar(0.9), mass: 88, owner: this });
      this.ragdoll.applyImpulse(HIT_PART[this.wound.bone] ?? 'chest', this.wound.point, this.impulse);
      if (this.wound.bone !== 'head') this.ragdoll.applyImpulse('pelvis', null, _v.copy(this.impulse).multiplyScalar(0.35));
      // Bones without a simulated part keep the rotation they have relative to the part they follow.
      for (let i = 0; i < FOLLOW.length; i += 1) {
        const part = FOLLOW[i]; if (!part) continue;
        (this.offsets[i] ??= new THREE.Quaternion()).copy(skeleton.rotation[RAGDOLL[part]]).invert().multiply(skeleton.rotation[i]);
      }
    } else this.fall = { t: 0, axis: new THREE.Vector3(this.impulse.z, 0, -this.impulse.x).applyAxisAngle(Y, -hipYaw).normalize() };
    // The fist lets go a moment later, so the gun first falls together with the arm.
    this.grip = physics?.addProp ? 0.12 + Math.random() * 0.25 : 0;
    if (this.grip > 0) {
      _quarter.copy(skeleton.rotation[B.R_HAND]).invert();
      this.gripTurn.copy(_quarter).multiply(this.rig.gunRotation);
      this.gripOffset.subVectors(this.rig.gunPosition, skeleton.position[B.R_HAND]).applyQuaternion(_quarter);
    } else this.#dropGun();
  }

  /** The gun follows the right hand of the falling body. */
  #carryGun(dt) {
    const { rotation, position } = this.rig.skeleton;
    _v.copy(this.gripOffset).applyQuaternion(rotation[B.R_HAND]).add(position[B.R_HAND]).multiplyScalar(this.scale).add(this.mesh.position);
    this.gunMesh.matrix.compose(_v, _quarter.copy(rotation[B.R_HAND]).multiply(this.gripTurn), _w.setScalar(this.scale));
    this.gunMesh.matrixWorldNeedsUpdate = true;
    this.grip -= dt;
    if (this.grip <= 0) this.#dropGun();
  }

  #dropGun() {
    const { physics } = this.ctx;
    this.magazineMesh.visible = false;
    this.gunMesh.matrix.decompose(this.gunMesh.position, this.gunMesh.quaternion, this.gunMesh.scale);
    if (!physics?.addProp) { this.gunFall = 0; return; }
    this.gunMesh.matrixAutoUpdate = true;
    this.gunMesh.name = 'dropped-' + this.gunName;
    // While held, the long barrel can swing below the floor as the arm falls.
    // Continuous collision starts at release, so first put the entire box above the surface.
    const geometry = this.gunMesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    gunBounds.copy(geometry.boundingBox).applyMatrix4(this.gunMesh.matrix);
    gunBounds.getCenter(_v);
    _v.y = Math.max(this.brain?.groundY ?? this.position.y, gunBounds.min.y) + 0.55;
    const floor = physics.raycast?.(_v, DOWN, _v.y - gunBounds.min.y + 0.01, FLOOR);
    if (floor && floor.distance > 0 && floor.normal.y > 0.5) {
      this.gunMesh.position.y += Math.max(0, floor.point.y + 0.006 - gunBounds.min.y);
    }
    // Ignore the hand and forearm still overlapping the receiver on the release frame.
    // A contact solver trying to separate them can eject the gun across the yard.
    this.gunBody = physics.addProp(this.gunMesh, {
      shape: 'box', mass: 3.5, surface: 'metal', ccd: true, mask: GROUP.STATIC | GROUP.PROP,
    });
    const push = _v.copy(this.velocity).multiplyScalar(0.6).addScaledVector(this.impulse, 0.008);
    this.gunBody?.setLinvel?.({ x: push.x, y: push.y - 0.4, z: push.z }, true);
    this.gunBody?.setAngvel?.({ x: Math.random() * 4 - 2, y: Math.random() * 4 - 2, z: Math.random() * 4 - 2 }, true);
  }

  // ---------------------------------------------------------------- frame

  /** @param {number} dt @param {number} distance to the camera @param {number} slot spreads the work of far soldiers over frames */
  update(dt, distance, slot, frame) {
    this.level = distance < LOD_DISTANCE[0] ? 0 : distance < LOD_DISTANCE[1] ? 1 : 2;
    const geometry = this.levels[this.level];
    if (this.mesh.geometry !== geometry) this.mesh.geometry = geometry;
    if (!this.alive) { this.#updateBody(dt); return; }
    this.rig.velocity.copy(this.velocity);
    // Far soldiers are posed every second or third frame. Their motion is a few pixels.
    const every = distance > 45 ? 3 : distance > 28 ? 2 : 1;
    this.pending += dt;
    if ((frame + slot) % every === 0) { this.rig.update(this.pending, this.gun); this.pending = 0; }
    this.present();
  }

  #updateBody(dt) {
    this.deadFor += dt;
    if (!this.ragdoll && !this.fall) {
      this.rig.velocity.copy(this.velocity).multiplyScalar(0.5);
      this.rig.wantAim = 0; this.rig.wantCrouch = 0.35;
      this.rig.update(dt, this.gun); this.present();
      if (this.deadFor >= REACTION) this.#collapse();
      return;
    }
    if (this.settled) return;
    if (this.ragdoll) {
      const { skeleton } = this.rig;
      this.ragdoll.read('pelvis', _v, _q);
      // The mesh follows the pelvis, so that culling keeps working.
      this.mesh.position.set(_v.x, _v.y - 0.5 * this.scale, _v.z);
      this.mesh.matrix.makeScale(this.scale, this.scale, this.scale).setPosition(this.mesh.position);
      skeleton.position[0].set(0, 0.5, 0);
      for (let i = 0; i < FOLLOW.length; i += 1) {
        if (!FOLLOW[i]) continue;
        this.ragdoll.read(FOLLOW[i], null, _q);
        skeleton.rotation[i].copy(_q).multiply(this.offsets[i]);
      }
      skeleton.rotation[B.SPINE].copy(skeleton.rotation[B.PELVIS]).slerp(skeleton.rotation[B.SPINE1], 0.5);
      this.rig.rest.forward(skeleton.rotation, skeleton.position);
      this.rig.poseFingers();
      skeleton.dirty = true;
      if (this.grip > 0) this.#carryGun(dt);
      this.position.copy(this.mesh.position).setY(this.mesh.position.y + 0.4);
      this.settled = this.ragdoll.settled || this.deadFor > 12;
      if (this.settled) { this.ragdoll.dispose(); this.ragdoll = null; this.fall = this.fall ?? { done: true }; }
    } else this.#simpleFall(dt);
    this.mesh.matrixWorldNeedsUpdate = true;
  }

  /** Without physics: buckle at the knees and topple in the direction of the bullet. */
  #simpleFall(dt) {
    const { fall } = this;
    fall.t = Math.min(1, fall.t + dt / 0.75);
    const t = fall.t * fall.t;
    this.rig.wantCrouch = 1; this.rig.flinch.reset(); this.rig.velocity.set(0, 0, 0); this.rig.update(dt, this.gun);
    _q.setFromAxisAngle(Y, this.rig.hipYaw).multiply(_quarter.setFromAxisAngle(fall.axis, t * 1.45));
    this.mesh.matrix.compose(_v.copy(this.position).setY(this.position.y + 0.12 * t), _q, ONE);
    if (fall.t >= 1) this.settled = true;
  }

  /** Sink a corpse into the ground before it is reused. @returns true when it is gone */
  sink(dt) {
    this.sinking += dt * 0.25;
    this.mesh.matrix.elements[13] -= dt * 0.25; this.mesh.matrixWorldNeedsUpdate = true;
    this.gunMesh.visible = false;
    return this.sinking > 0.5;
  }

  /** Put an object into the closed hand. @param {'L'|'R'} side */
  palm(side, object) {
    const { rig } = this, bone = side === 'L' ? B.L_HAND : B.R_HAND;
    _q.setFromAxisAngle(Y, rig.hipYaw);
    // The fingers point along the hand bone. The palm lies between the wrist and the first joints.
    _v.copy(rig.skeleton.position[FINGERS[side] + 6]).lerp(rig.skeleton.position[FINGERS[side] + 2], 0.45);
    object.position.copy(_v).multiplyScalar(this.scale).applyQuaternion(_q).add(this.position);
    object.quaternion.copy(_q).multiply(rig.skeleton.rotation[bone]);
  }

  /** Write the pose to the meshes and the public positions. */
  present() {
    const { rig, gun } = this;
    _q.setFromAxisAngle(Y, rig.hipYaw);
    this.mesh.matrix.compose(this.position, _q, _w.setScalar(this.scale)); this.mesh.matrixWorldNeedsUpdate = true;
    const place = (mesh, p, r) => {
      _v.copy(p).multiplyScalar(this.scale).applyQuaternion(_q).add(this.position);
      mesh.matrix.compose(_v, _quarter.copy(_q).multiply(r), _w); mesh.matrixWorldNeedsUpdate = true;
    };
    place(this.gunMesh, rig.gunPosition, rig.gunRotation);
    if (gun.magazine) {
      const away = rig.magazineInHand;
      this.magazineMesh.visible = !(rig.reload > 0.30 && rig.reload < 0.44);
      place(this.magazineMesh, away ? rig.magazinePosition : rig.gunPosition, away ? rig.magazineRotation : rig.gunRotation);
    }
    this.muzzle.copy(gun.muzzle).applyMatrix4(this.gunMesh.matrix);
    this.muzzleDirection.set(0, 0, -1).transformDirection(this.gunMesh.matrix);
    this.glint?.update(this);
    this.head.set(0, 0.10, -0.03).applyQuaternion(rig.skeleton.rotation[B.HEAD]).add(rig.skeleton.position[B.HEAD]).multiplyScalar(this.scale).applyQuaternion(_q).add(this.position);
  }
}

const _quarter = new THREE.Quaternion();
