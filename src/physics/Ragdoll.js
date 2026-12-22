/**
 * Ragdolls: capsules joined by limited joints, for soldiers that die.
 *
 * Easiest way, from the bones of a posed skeleton (the pose at the moment of death is kept):
 *
 *   const ragdoll = ctx.physics.createHumanoidRagdoll({
 *     pelvis, chest, neck, head, upperArmL, forearmL, handL, upperArmR, forearmR, handR,
 *     thighL, calfL, footL, toeL, thighR, calfR, footR, toeR,        // THREE.Bone, toes optional
 *   }, { velocity, mass: 85, owner: enemy });
 *   ragdoll.applyImpulse('chest', point, impulse);   // world space, N s. 'head', 'thighL' and so on
 *   ragdoll.apply();        // every frame in `update`: writes the pose into the bones
 *   ragdoll.settled         // true once it lies still. It costs almost nothing from then on
 *   ragdoll.dispose();      // frees the bodies. The bones keep the last pose
 *
 * Stop the AnimationMixer first. Bones between the simulated ones keep their local rotation.
 *
 * Any other body: `ctx.physics.createRagdoll({ parts, velocity, owner })`, parents before children:
 *   { name, parent, from: Vector3, to: Vector3, radius, mass,   // the capsule, in world space now
 *     bone,                                                      // optional THREE.Bone to drive
 *     joint: { type: 'ball', rest: Vector3, swing, twist }       // cone around `rest` (world, now)
 *          | { type: 'hinge', axis: Vector3, min, max } }        // 0 is straight, sign about `axis`
 * `ragdoll.read(name, position, quaternion)` gives the transform of a part without bones.
 *
 * Why it stays calm: parts do not collide with each other, limits are widened to include the pose at
 * death, speeds are capped, damping grows with age, and a body that has almost stopped is put to sleep.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { groups, materialOf, RAGDOLL_BIT } from './materials.js';

const MAX_SPEED = 14;
const MAX_SPIN = 16;
const STILL_SPEED = 0.12;
const FORCE_SLEEP_AGE = 7;
const Y = new THREE.Vector3(0, 1, 0);

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const basis = new THREE.Matrix4();
const q = new THREE.Quaternion();
const inverseTurn = new THREE.Quaternion();
const unitScale = new THREE.Vector3();

export class Ragdoll {
  #physics;

  constructor(physics, { parts, velocity = null, owner = null }) {
    this.#physics = physics;
    this.owner = owner;
    this.parts = [];
    this.byName = new Map();
    this.age = 0;
    this.still = 0;
    this.settled = false;
    this.disposed = false;
    /** Bones still have to be written once after the bodies fell asleep. */
    this.pending = true;
    for (const description of parts) this.#addPart(description, velocity, owner);
  }

  #addPart(description, velocity, owner) {
    const { RAPIER, world } = this.#physics;
    const { name, from, to, radius, bone = null } = description;
    const position = new THREE.Vector3();
    const turn = new THREE.Quaternion();
    if (bone) { bone.updateWorldMatrix(true, false); bone.matrixWorld.decompose(position, turn, unitScale); } else position.copy(from);
    const direction = new THREE.Vector3().subVectors(to, from);
    const length = direction.length();
    if (length > 1e-4) direction.divideScalar(length); else direction.copy(Y);

    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z).setRotation(turn)
      .setLinearDamping(0.15).setAngularDamping(1.6).setCcdEnabled(true).setAdditionalSolverIterations(6));
    // The capsule in the frame of the body, which is the frame of the bone.
    inverseTurn.copy(turn).invert();
    a.addVectors(from, to).multiplyScalar(0.5).sub(position).applyQuaternion(inverseTurn);
    q.setFromUnitVectors(Y, direction).premultiply(inverseTurn);
    const mass = description.mass ?? Math.max(2.5, Math.PI * radius ** 2 * (length + radius) * 985);
    const material = materialOf('flesh');
    const collider = world.createCollider(RAPIER.ColliderDesc.capsule(Math.max(length / 2, 0.005), radius)
      .setTranslation(a.x, a.y, a.z).setRotation(q).setMass(mass).setFriction(material.friction).setRestitution(0)
      .setCollisionGroups(groups(RAGDOLL_BIT, GROUP.STATIC | GROUP.PROP))
      .setActiveEvents(name === 'chest' || name === 'pelvis' ? RAPIER.ActiveEvents.COLLISION_EVENTS : RAPIER.ActiveEvents.NONE), body);
    if (velocity) body.setLinvel(velocity, true);

    const part = {
      kind: 'prop', ref: bone ?? new THREE.Object3D(), bone: name, surface: 'flesh', owner: owner ?? this, mass, lastImpact: -1,
      name, node: bone, body, collider, direction, parent: this.byName.get(description.parent) ?? null, joint: null,
      previous: position.clone(), current: position.clone(), position: position.clone(), velocity: new THREE.Vector3(),
      previousTurn: turn.clone(), turn: turn.clone(), quaternion: turn.clone(),
    };
    this.#physics.registerCollider(collider, part);
    this.parts.push(part);
    this.byName.set(name, part);
    if (part.parent) part.joint = this.#join(part.parent, part, description.anchor ?? from, description.joint ?? {});
  }

  /** Connect two parts at a world-space anchor. Both joint frames have X as the twist or hinge axis. */
  #join(parent, child, anchor, options) {
    const { RAPIER, world } = this.#physics;
    const localAnchor = (part) => new THREE.Vector3().subVectors(anchor, part.current).applyQuaternion(inverseTurn.copy(part.turn).invert());
    const localFrame = (part, frame) => frame.clone().premultiply(inverseTurn.copy(part.turn).invert());
    const hinge = options.type === 'hinge';
    const frame1 = new THREE.Quaternion();
    const frame2 = new THREE.Quaternion();
    let limits;
    if (hinge) {
      const axis = new THREE.Vector3().copy(options.axis).normalize();
      frameOf(frame1, axis, parent.direction);
      frameOf(frame2, axis, child.direction);
      const now = signedAngle(parent.direction, child.direction, axis);
      limits = [[RAPIER.JointAxis.AngX, Math.min(options.min ?? 0, now), Math.max(options.max ?? 2.4, now)]];
    } else {
      const rest = new THREE.Vector3().copy(options.rest ?? child.direction).normalize();
      frameOf(frame1, rest, Math.abs(rest.y) < 0.9 ? Y : a.set(0, 0, 1));
      frame2.setFromUnitVectors(rest, child.direction).multiply(frame1);
      // The present direction in the parent frame tells how far each swing axis must reach.
      const swing = Math.max(options.swing ?? 0.6, rest.angleTo(child.direction) + 0.05);
      const twist = options.twist ?? 0.4;
      limits = [[RAPIER.JointAxis.AngX, -twist, twist], [RAPIER.JointAxis.AngY, -swing, swing], [RAPIER.JointAxis.AngZ, -swing, swing]];
    }
    const data = hinge
      ? RAPIER.JointData.revolute(localAnchor(parent), localAnchor(child), { x: 1, y: 0, z: 0 })
      : RAPIER.JointData.spherical(localAnchor(parent), localAnchor(child));
    const joint = world.createImpulseJoint(data, parent.body, child.body, true);
    joint.setFrameX1(localFrame(parent, frame1));
    joint.setFrameX2(localFrame(child, frame2));
    joint.setContactsEnabled(false);
    // The typed classes expose limits for hinges only, but the engine has them for every axis.
    const raw = joint.rawSet;
    for (const [axis, min, max] of limits) {
      raw.jointSetLimits(joint.handle, axis, min, max);
      // Weak velocity motors stand in for the friction of real joints.
      raw.jointConfigureMotorVelocity(joint.handle, axis, 0, options.friction ?? 1.2);
    }
    return joint;
  }

  /** Push one part. @param {string} name part name @param {THREE.Vector3} impulse N s, world space */
  applyImpulse(name, point, impulse) {
    const part = this.byName.get(name) ?? this.parts[0];
    if (this.disposed) return;
    b.copy(impulse);
    const limit = part.mass * MAX_SPEED;
    if (b.length() > limit) b.setLength(limit);
    part.body.applyImpulseAtPoint(b, point ?? part.current, true);
    this.settled = false;
    this.still = 0;
  }

  /** Transform of one part, between the last two physics steps. */
  read(name, position, quaternion) {
    const part = this.byName.get(name);
    if (!part) return false;
    position?.copy(part.position);
    quaternion?.copy(part.quaternion);
    return true;
  }

  /** Physics callback before each step: caps speeds and raises damping as the body comes to rest. */
  beforeStep(step) {
    if (this.settled && this.parts.every((part) => part.body.isSleeping())) return;
    this.settled = false;
    this.age += step;
    const calm = THREE.MathUtils.clamp((this.age - 1.2) / 3, 0, 1);
    for (const part of this.parts) {
      const { body } = part;
      part.previous.copy(part.current);
      part.previousTurn.copy(part.turn);
      body.linvel(part.velocity);
      if (part.velocity.lengthSq() > MAX_SPEED ** 2) body.setLinvel(part.velocity.setLength(MAX_SPEED), true);
      body.angvel(a);
      if (a.lengthSq() > MAX_SPIN ** 2) body.setAngvel(a.setLength(MAX_SPIN), true);
      // Only a body that is already slow gets the extra damping, so a corpse falling off a roof still falls.
      const slow = part.velocity.lengthSq() < 1 ? calm : 0;
      body.setLinearDamping(0.15 + slow * 4);
      body.setAngularDamping(1.6 + slow * 10);
    }
  }

  /** Physics callback after each step. */
  afterStep(step) {
    if (this.settled) return;
    this.pending = true;
    let fastest = 0;
    for (const part of this.parts) {
      part.body.translation(part.current);
      part.body.rotation(part.turn);
      fastest = Math.max(fastest, a.copy(part.body.linvel(a)).lengthSq(), b.copy(part.body.angvel(b)).lengthSq() * 0.02);
    }
    const threshold = this.age > FORCE_SLEEP_AGE ? STILL_SPEED * 4 : STILL_SPEED;
    this.still = fastest < threshold ** 2 ? this.still + step : 0;
    if (this.still < 0.4) return;
    this.settled = true;
    for (const part of this.parts) {
      part.body.sleep();
      part.previous.copy(part.current);
      part.previousTurn.copy(part.turn);
    }
  }

  interpolate(alpha) {
    if (!this.pending) return;
    for (const part of this.parts) {
      part.position.lerpVectors(part.previous, part.current, alpha);
      part.quaternion.slerpQuaternions(part.previousTurn, part.turn, alpha);
    }
  }

  /** Write the pose into the bones. Only the root moves; the others turn, so limbs never stretch. */
  apply() {
    if (!this.pending) return;
    for (const part of this.parts) {
      const { node } = part;
      if (!node?.parent) continue;
      node.parent.updateWorldMatrix(true, false);
      node.parent.matrixWorld.decompose(a, q, unitScale);
      node.quaternion.copy(q.invert()).multiply(part.quaternion);
      if (!part.parent) node.position.copy(node.parent.worldToLocal(b.copy(part.position)));
    }
    if (this.settled) this.pending = false;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const part of this.parts) {
      this.#physics.forgetCollider(part.collider);
      this.#physics.world.removeRigidBody(part.body); // Removes its joints too.
    }
    this.#physics.dropRagdoll(this);
  }
}

/** Quaternion whose X axis is `x`, with Y as close to `towards` as possible. */
function frameOf(target, x, towards) {
  const axisX = new THREE.Vector3().copy(x);
  const axisY = new THREE.Vector3().copy(towards).addScaledVector(axisX, -axisX.dot(towards));
  if (axisY.lengthSq() < 1e-6) axisY.set(-axisX.y, axisX.x, 0.01).addScaledVector(axisX, -axisX.dot(axisY));
  axisY.normalize();
  basis.makeBasis(axisX, axisY, new THREE.Vector3().crossVectors(axisX, axisY));
  return target.setFromRotationMatrix(basis);
}

function signedAngle(first, second, axis) {
  return Math.atan2(c.crossVectors(first, second).dot(axis), first.dot(second));
}

/** World position of a bone. */
const at = (bone) => { bone.updateWorldMatrix(true, false); return new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld); };

/**
 * Build parts, masses and joint limits for a standing human from its bones, in any pose.
 * @param {object} bones see the file header
 * @param {{velocity?: THREE.Vector3, mass?: number, owner?: object}} [options]
 */
export function createHumanoidRagdoll(physics, bones, { velocity = null, mass = 85, owner = null } = {}) {
  const p = Object.fromEntries(Object.entries(bones).filter(([, bone]) => bone).map(([name, bone]) => [name, at(bone)]));
  const right = new THREE.Vector3().subVectors(p.thighR, p.thighL).normalize();
  const neck = p.neck ?? p.head;
  const up = new THREE.Vector3().subVectors(neck, p.pelvis).normalize();
  const forward = new THREE.Vector3().crossVectors(up, right).normalize();
  const mix = (x, y, z) => new THREE.Vector3().addScaledVector(right, x).addScaledVector(up, y).addScaledVector(forward, z).normalize();
  const headTop = new THREE.Vector3().subVectors(p.head, neck);
  if (headTop.lengthSq() < 1e-4) headTop.copy(up);
  headTop.setLength(0.12).add(p.head);
  const inset = (from, to, amount) => new THREE.Vector3().lerpVectors(from, to, amount);

  const parts = [
    { name: 'pelvis', bone: bones.pelvis, from: inset(p.thighL, p.thighR, 0.1), to: inset(p.thighL, p.thighR, 0.9), radius: 0.12, mass: mass * 0.2 },
    { name: 'chest', parent: 'pelvis', bone: bones.chest, from: p.chest, to: inset(p.chest, neck, 0.75), radius: 0.15, mass: mass * 0.32, joint: { rest: new THREE.Vector3().subVectors(neck, p.chest), swing: 0.45, twist: 0.45, friction: 3 } },
    { name: 'head', parent: 'chest', bone: bones.head, from: p.head, to: headTop, radius: 0.1, mass: mass * 0.08, joint: { swing: 0.55, twist: 0.7, friction: 1.5 } },
  ];
  for (const [side, sign] of [['L', -1], ['R', 1]]) {
    const upper = p[`upperArm${side}`]; const elbow = p[`forearm${side}`]; const hand = p[`hand${side}`];
    const thigh = p[`thigh${side}`]; const knee = p[`calf${side}`]; const foot = p[`foot${side}`];
    const wrist = new THREE.Vector3().subVectors(hand, elbow).multiplyScalar(1.25).add(elbow); // Covers the palm.
    parts.push(
      { name: `upperArm${side}`, parent: 'chest', bone: bones[`upperArm${side}`], from: upper, to: elbow, radius: 0.055, mass: mass * 0.045, joint: { rest: mix(sign * 0.6, -0.6, 0.4), swing: 1.25, twist: 0.7 } },
      { name: `forearm${side}`, parent: `upperArm${side}`, bone: bones[`forearm${side}`], from: elbow, to: wrist, radius: 0.045, mass: mass * 0.035, joint: { type: 'hinge', axis: bendAxis(upper, elbow, hand, right), min: 0, max: 2.4, friction: 0.8 } },
      { name: `thigh${side}`, parent: 'pelvis', bone: bones[`thigh${side}`], from: thigh, to: knee, radius: 0.085, mass: mass * 0.1, joint: { rest: mix(sign * 0.12, -0.9, 0.42), swing: 0.85, twist: 0.35, friction: 2 } },
      { name: `calf${side}`, parent: `thigh${side}`, bone: bones[`calf${side}`], from: knee, to: inset(knee, foot, 0.92), radius: 0.06, mass: mass * 0.055, joint: { type: 'hinge', axis: bendAxis(thigh, knee, foot, right.clone().negate()), min: 0, max: 2.3 } },
    );
    const toe = p[`toe${side}`] ?? new THREE.Vector3().copy(foot).addScaledVector(forward, 0.14).addScaledVector(up, -0.05);
    parts.push({ name: `foot${side}`, parent: `calf${side}`, bone: bones[`foot${side}`], from: foot, to: toe, radius: 0.045, mass: mass * 0.03, joint: { swing: 0.45, twist: 0.2 } });
  }
  return physics.createRagdoll({ parts, velocity, owner });
}

/** Hinge axis of an elbow or knee: measured when the joint is bent, otherwise the anatomical one. */
function bendAxis(root, middle, end, fallback) {
  const first = new THREE.Vector3().subVectors(middle, root).normalize();
  const axis = new THREE.Vector3().crossVectors(first, new THREE.Vector3().subVectors(end, middle).normalize());
  // A slightly bent joint can point anywhere, so trust the measurement only from about 12 degrees on.
  if (axis.length() > 0.2) return axis.normalize();
  axis.copy(fallback).addScaledVector(first, -first.dot(fallback));
  return axis.lengthSq() < 1e-4 ? new THREE.Vector3(1, 0, 0) : axis.normalize();
}
