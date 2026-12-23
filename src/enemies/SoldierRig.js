/**
 * Poses one soldier. Layers, from the ground up:
 *
 * 1. Feet: strides from motion capture, turned toward the direction of travel and scaled so that a
 *    planted foot moves exactly as fast as the ground. A standing soldier locks his feet to the
 *    world and takes small steps when he turns.
 * 2. Pelvis: height and sway from the capture, lowered for crouching, shifted for leaning.
 * 3. Spine and head: turn from the hips toward the aim.
 * 4. Gun: held against the shoulder on the line of fire, or in a ready, sprint or reload pose.
 * 5. Arms: two-bone IK from the shoulders to the grips on the gun.
 * 6. Springs for recoil and hits are added to layers 2 to 4.
 *
 * `slide`, `toss` and `thrust` are moves that only the player's own operator makes. See player/PlayerBody.js.
 *
 * Everything is computed in the root space of the mesh: origin between the feet, facing -Z along
 * the hips. The skeleton has unrotated rest bones, so all rotations here are global in that space.
 */
import * as THREE from 'three';
import { Pose } from './motion.js';
import { B, BODY_BONES, FINGER_BONES, FINGERS, SoldierSkeleton } from './skeleton.js';

const V = () => new THREE.Vector3();
const Q = () => new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const TAU = Math.PI * 2;
const IDENTITY = new THREE.Quaternion(), SIDES = ['L', 'R'];

export const wrapAngle = (a) => a - TAU * Math.round(a / TAU);
/** Frame-rate independent approach. */
export const damp = (from, to, rate, dt) => to + (from - to) * Math.exp(-rate * dt);

const _a = V(), _b = V(), _c = V(), _d = V(), _e = V(), _f = V(), _m = new THREE.Matrix4();
const _q = Q(), _r = Q(), _s = Q(), _yaw = Q();

/** Rotation whose X axis is `direction` and whose Y axis leans toward `pole`. */
function basisOf(out, direction, pole) {
  _a.copy(direction).normalize();
  _b.copy(pole).addScaledVector(_a, -_a.dot(pole));
  if (_b.lengthSq() < 1e-8) _b.set(_a.y, -_a.x, 0.01).addScaledVector(_a, -_b.dot(_a));
  _b.normalize();
  _c.crossVectors(_a, _b);
  return out.setFromRotationMatrix(_m.makeBasis(_a, _b, _c));
}

/** Two bones that reach for a point: arm or leg. */
class Limb {
  constructor(rest, upper, lower, end) {
    Object.assign(this, { upper, lower, end });
    const [a, b, c] = [rest.joint[upper], rest.joint[lower], rest.joint[end]];
    const first = V().subVectors(b, a), second = V().subVectors(c, b);
    this.lengthA = first.length(); this.lengthB = second.length();
    this.reach = this.lengthA + this.lengthB;
    const whole = V().subVectors(c, a).normalize();
    const pole = first.clone().addScaledVector(whole, -first.dot(whole)).normalize();
    this.inverseA = basisOf(Q(), first, pole).invert();
    this.inverseB = basisOf(Q(), second, pole).invert();
    this.along = second.clone().normalize();
  }

  /** @param {THREE.Vector3} pole direction the elbow or knee should point to */
  solve(skeleton, target, pole) {
    const { rotation, position } = skeleton;
    const root = position[this.upper], middle = position[this.lower];
    _d.subVectors(target, root);
    const distance = clamp(_d.length(), Math.abs(this.lengthA - this.lengthB) + 0.02, this.reach * 0.9985);
    _d.normalize();
    const cosine = clamp((this.lengthA ** 2 + distance ** 2 - this.lengthB ** 2) / (2 * this.lengthA * distance), -1, 1);
    _e.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
    middle.copy(root).addScaledVector(_d, cosine * this.lengthA).addScaledVector(_e, Math.sqrt(1 - cosine * cosine) * this.lengthA);
    position[this.end].copy(root).addScaledVector(_d, distance);
    _f.subVectors(middle, root);
    basisOf(rotation[this.upper], _f, _e).multiply(this.inverseA);
    _f.subVectors(position[this.end], middle);
    basisOf(rotation[this.lower], _f, _e).multiply(this.inverseB);
  }
}

/** Damped spring for a vector, used for recoil and hits. */
class Spring {
  constructor(stiffness, damping) { this.stiffness = stiffness; this.damping = damping; this.value = V(); this.velocity = V(); }
  kick(x, y, z) { this.velocity.x += x; this.velocity.y += y; this.velocity.z += z; }
  update(dt) {
    const steps = dt > 0.02 ? Math.ceil(dt / 0.016) : 1, h = dt / steps;
    for (let i = 0; i < steps; i += 1) {
      this.velocity.addScaledVector(this.value, -this.stiffness * h).multiplyScalar(Math.exp(-this.damping * h));
      this.value.addScaledVector(this.velocity, h);
    }
  }
  reset() { this.value.set(0, 0, 0); this.velocity.set(0, 0, 0); }
}

class Foot {
  constructor(side) {
    this.side = side;
    this.world = V(); this.yaw = 0;                // Where the sole is locked while standing.
    this.from = V(); this.fromYaw = 0; this.goal = V(); this.goalYaw = 0;
    this.step = -1;                               // Progress of a small step, or -1.
    this.lift = 0;
    this.target = V(); this.sole = V();           // Ankle goal in root space, and the walking sole in the world.
  }
}

export class SoldierRig {
  /** @param {import('./SoldierAssets.js').SoldierAssets} assets @param {string} look */
  constructor(assets, look) {
    const { rest } = assets.looks[look];
    this.rest = rest;
    this.motion = assets.motion;
    this.skeleton = new SoldierSkeleton(rest);
    this.pose = new Pose(BODY_BONES);
    this.joints = Array.from({ length: BODY_BONES }, V);
    this.legs = { L: new Limb(rest, B.L_THIGH, B.L_CALF, B.L_FOOT), R: new Limb(rest, B.R_THIGH, B.R_CALF, B.R_FOOT) };
    this.arms = { L: new Limb(rest, B.L_UPPER, B.L_FORE, B.L_HAND), R: new Limb(rest, B.R_UPPER, B.R_FORE, B.R_HAND) };
    this.fingers = { L: Array.from({ length: FINGER_BONES }, Q), R: Array.from({ length: FINGER_BONES }, Q) }; // Relative to the hand.
    this.wrist = V(); this.chest = Q(); this.eyeOffset = V().set(0.032, 1.686, -0.105).sub(rest.joint[B.HEAD]); // Right eye from the head joint.
    this.ankle = rest.joint[B.L_FOOT].y;
    this.feet = { L: new Foot('L'), R: new Foot('R') };
    this.gunPosition = V(); this.gunRotation = Q();
    this.magazinePosition = V(); this.magazineRotation = Q();
    this.recoil = new Spring(420, 17);            // z is the kick back, x the climb, y the sideways twist.
    this.flinch = new Spring(120, 9);             // Rotation of the trunk after a hit.
    this.shove = new Spring(90, 10);              // Movement of the pelvis after a hit.
    this.reset(V(), 0);
  }

  /** Forget all motion and stand at a place. */
  reset(position, yaw) {
    this.position = position; this.hipYaw = yaw; this.phase = Math.random();
    this.velocity = V(); this.drift = V(); this.push = V(); this.speed = 0; this.moving = 0; this.backward = false;
    // Nobody stands exactly like his neighbour.
    const vary = (amount) => (Math.random() * 2 - 1) * amount;
    this.style = { blade: vary(0.10), width: vary(0.030), step: vary(0.045), bend: vary(0.020), hunch: vary(0.055), roll: vary(0.05), elbowR: vary(0.22), elbowL: vary(0.18), pocket: vary(0.008), toe: vary(0.12), low: vary(0.10), rate: 1 + vary(0.15) };
    // Wishes, set from outside.
    this.aimYaw = yaw; this.aimPitch = 0; this.aimPoint = null; this.lookYaw = null;
    this.wantCrouch = 0; this.wantAim = 0; this.wantSprint = 0; this.wantLean = 0;
    // Smoothed state.
    this.crouch = 0; this.aim = 0; this.sprint = 0; this.lean = 0;
    this.reload = -1; this.time = Math.random() * 100; this.limp = 0; this.ground = { L: 0, R: 0 };
    this.wantSlide = this.slide = 0;               // Sliding along the ground on one hip.
    this.toss = -1;                               // Progress of a grenade throw with the left hand, or -1.
    this.thrust = 0;                              // Pushes the gun forward for a melee strike, 0..1.
    this.recoil.reset(); this.flinch.reset(); this.shove.reset();
    for (const side of ['L', 'R']) {
      const foot = this.feet[side];
      this.#stance(side, foot.world); this.#toWorld(foot.world); foot.yaw = this.#footYaw(side); foot.step = -1; foot.lift = 0;
    }
  }

  /** One shot: pushes the gun back and the shoulders with it. */
  fire(power = 1) {
    this.recoil.kick((0.75 + Math.random() * 0.5) * power, (Math.random() - 0.5) * 0.8 * power, 1.5 * power);
    this.flinch.kick(0.28 * power, 0, 0);
  }

  /** React to a bullet. @param {THREE.Vector3} direction world direction of the bullet @param {string} bone */
  hit(direction, bone, strength) {
    _a.copy(direction).applyAxisAngle(Y, -this.hipYaw);
    const side = bone.endsWith('L') ? -1 : bone.endsWith('R') ? 1 : (Math.random() - 0.5) * 0.8;
    if (bone.startsWith('leg')) { this.shove.kick(_a.x * strength, -1.7 * strength, _a.z * strength); this.flinch.kick(-1.6 * strength, 0, side * 1.6 * strength); this.limp = 1; }
    else {
      const high = bone === 'head' ? 1.6 : 1;
      this.flinch.kick(-_a.z * -3.2 * strength * high, side * _a.z * 3.4 * strength, -_a.x * 3 * strength * high);
      this.shove.kick(_a.x * 0.9 * strength, -0.35 * strength, _a.z * 0.9 * strength);
    }
  }

  // ---------------------------------------------------------------- frame

  /**
   * Advance and solve the pose. `position` and `velocity` are read, not changed.
   * @param {object} gun part of SoldierAssets.guns
   */
  update(dt, gun) {
    this.time += dt;
    const k = Math.min(dt, 0.1);
    this.crouch = damp(this.crouch, this.wantCrouch, 7, k);
    this.aim = damp(this.aim, this.reload >= 0 ? Math.min(this.wantAim, 1) : this.wantAim, this.wantAim > this.aim ? 11 : 6, k);
    this.sprint = damp(this.sprint, this.wantSprint, 7, k);
    this.lean = damp(this.lean, this.wantLean, 7, k);
    this.slide = damp(this.slide, this.wantSlide, 12, k);
    this.limp = Math.max(0, this.limp - k * 0.35);
    this.recoil.update(k); this.flinch.update(k); this.shove.update(k);
    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.moving = damp(this.moving, this.speed > 0.25 ? 1 : 0, 10, k);
    // Weight: the body leans into a start, back from a stop and to the inside of a turn.
    this.drift.x = damp(this.drift.x, this.velocity.x, 4.5, k); this.drift.z = damp(this.drift.z, this.velocity.z, 4.5, k);
    this.#turnHips(k);
    this.push.set(this.velocity.x - this.drift.x, 0, this.velocity.z - this.drift.z).applyAxisAngle(Y, -this.hipYaw);
    this.#sample(k);
    this.#pelvis();
    this.#footwork(k);
    this.#trunk();
    this.#holdGun(gun);
    this.#aimHead(gun);
    this.poseFingers();
    this.skeleton.dirty = true;
  }

  /** Choose where the hips face. Legs run toward the travel, but never twist the waist too far. */
  #turnHips(dt) {
    let target = this.aimYaw - (0.42 + this.style.blade) * this.aim * (1 - this.moving);
    this.travel = 0;
    if (this.speed > 0.25) {
      const relative = wrapAngle(Math.atan2(-this.velocity.x, -this.velocity.z) - this.aimYaw);
      const c = Math.cos(relative);
      if (this.backward ? c > 0.25 : c < -0.3) this.backward = !this.backward;
      const facing = this.backward ? wrapAngle(relative + Math.PI) : relative;
      target = this.aimYaw + clamp(facing, -0.95, 0.95);
    }
    this.hipYaw += wrapAngle(target - this.hipYaw) * (1 - Math.exp(-(this.moving > 0.3 ? 9 : 5) * dt));
    if (this.speed > 0.05) {
      const heading = Math.atan2(-this.velocity.x, -this.velocity.z) + (this.backward ? Math.PI : 0);
      this.travel = wrapAngle(heading - this.hipYaw);
    }
  }

  /** Blend the walking clips by speed and move the phase so that the stride matches the ground. */
  #sample(dt) {
    const { clips } = this.motion;
    const s = this.speed;
    const walk = 1 - smoothstep(s, 1.6, 2.7), sprint = smoothstep(s, 3.4, 5.4), run = Math.max(0, 1 - walk - sprint);
    const slow = walk * (1 - smoothstep(s, 0.8, 1.3));
    const creep = clips.crouchwalk, c = this.crouch;
    const natural = lerp(slow * clips.stroll.speed + (walk - slow) * clips.walk.speed, walk * creep.speed, c) + run * clips.run.speed + sprint * clips.sprint.speed;
    const duration = lerp(slow * clips.stroll.duration + (walk - slow) * clips.walk.duration, walk * creep.duration, c) + run * clips.run.duration + sprint * clips.sprint.duration;
    this.stride = clamp(Math.sqrt(s / natural), 0.55, 1.2) * lerp(1, lerp(0.86, 1, walk), c);
    this.strideLength = natural * duration * this.stride;
    this.phase += (this.backward ? -1 : 1) * s * dt / this.strideLength;
    this.phase -= Math.floor(this.phase);
    const m = this.moving, { motion, pose } = this;
    motion.begin(pose);
    motion.add(pose, clips.idle, this.time / clips.idle.duration, 1 - m);
    motion.add(pose, clips.stroll, this.phase, m * slow * (1 - this.crouch));
    this.creep = this.crouch * walk; // Crouched steps have a cycle of their own.
    motion.add(pose, clips.walk, this.phase, m * (walk - slow) * (1 - this.crouch));
    motion.add(pose, clips.crouchwalk, this.phase, m * this.creep);
    motion.add(pose, clips.run, this.phase, m * run);
    motion.add(pose, clips.sprint, this.phase, m * sprint);
    motion.end(pose);
    this.joints[0].copy(pose.pelvis);
    this.rest.forward(pose.rotation, this.joints);
  }

  #pelvis() {
    const { pose, crouch, moving, aim } = this;
    const { rotation, position } = this.skeleton;
    const stand = pose.pelvis.y - (0.085 + this.style.bend - 0.045 * moving) * aim;
    const low = lerp(0.62 + (pose.pelvis.y - 0.88) * 0.8, Math.min(pose.pelvis.y, 0.72), this.creep);
    const height = lerp(stand, low, crouch * moving + crouch * (1 - moving) * smoothstep(moving, 0.05, 0.4));
    // Weight over the front foot while aiming, over the planted knee while kneeling.
    const p = position[B.PELVIS].set(pose.pelvis.x + this.lean * 0.13, height, (-0.035 * aim * (1 - crouch)) * (1 - moving));
    this.kneel = crouch * (1 - moving);
    if (this.kneel > 0) p.y = lerp(p.y, this.#kneelHeight(), this.kneel);
    p.x += clamp(this.shove.value.x, -0.18, 0.18); p.z += clamp(this.shove.value.z, -0.18, 0.18);
    p.y -= Math.min(0.05, Math.hypot(this.push.x, this.push.z) * 0.016); // Knees give on a hard stop.
    p.y += clamp(this.shove.value.y, -0.25, 0.05) - this.limp * 0.05 * Math.max(0, Math.sin(this.phase * TAU));
    if (this.slide > 0.001) p.y = lerp(p.y, 0.30, this.slide);
    rotation[B.PELVIS].copy(pose.rotation[B.PELVIS]);
    _q.setFromAxisAngle(X, 0.55 * this.slide - 0.10 * aim * moving - 0.20 * crouch * moving - 0.05 * this.kneel - this.flinch.value.x * -0.2 + clamp(this.push.z * 0.055, -0.16, 0.14));
    rotation[B.PELVIS].premultiply(_q);
    _q.setFromAxisAngle(Z, -this.lean * 0.10 + this.flinch.value.z * 0.25 - clamp(this.push.x * 0.05, -0.13, 0.13));
    rotation[B.PELVIS].premultiply(_q);
  }

  // ---------------------------------------------------------------- legs

  /** Preferred place of a standing foot in root space: left foot ahead, right foot back. Kneeling: shin upright in front, right knee down. */
  #stance(side, out) {
    const s = side === 'L' ? -1 : 1, a = this.aim, c = this.crouch, { width, step } = this.style;
    return out.set(s * lerp(lerp(0.115, 0.165 + width, a), 0.150 + width * 0.6, c), this.ankle, s < 0 ? -lerp((0.225 + step) * a, 0.345 + step * 0.5, c) : lerp((0.215 + step) * a, 0.430, c));
  }

  #footYaw(side) { return this.hipYaw + (side === 'L' ? 0.16 + this.style.toe * 0.6 : -(0.34 + this.style.toe) * (1 - this.crouch * 0.75)); }

  /** Height of the hips at which the right knee rests on the ground, a little ahead of the hip. */
  #kneelHeight() {
    const hip = this.rest.offset[B.R_THIGH], { lengthA } = this.legs.R;
    return KNEE_RADIUS + Math.sqrt(lengthA * lengthA - KNEE_AHEAD * KNEE_AHEAD - KNEE_OUT * KNEE_OUT) - hip.y;
  }

  #toWorld(v) { return v.applyAxisAngle(Y, this.hipYaw).add(this.position); }
  #toRoot(v) { return v.sub(this.position).applyAxisAngle(Y, -this.hipYaw); }

  #footwork(dt) {
    const { rotation, position } = this.skeleton;
    const { pose, joints, moving, travel, feet } = this;
    this.rest.forward(rotation, position, B.L_THIGH, B.L_THIGH + 1);
    position[B.R_THIGH].copy(this.rest.offset[B.R_THIGH]).applyQuaternion(rotation[B.PELVIS]).add(position[B.PELVIS]);
    const straight = Math.cos(travel);
    let drop = 0;
    for (const side of ['L', 'R']) {
      const foot = feet[side], leg = this.legs[side], s = side === 'L' ? -1 : 1;
      const source = joints[leg.end];
      const target = foot.target;
      // Standing: hold the lock, or make a small step when the body has moved away from it.
      this.#stance(side, _a); this.#toWorld(_a);
      const goalYaw = this.#footYaw(side);
      if (moving > 0.5) { foot.step = -1; foot.world.copy(foot.sole); foot.yaw = this.hipYaw; }
      const other = feet[side === 'L' ? 'R' : 'L'];
      const away = Math.hypot(foot.world.x - _a.x, foot.world.z - _a.z);
      if (foot.step < 0 && other.step < 0 && moving <= 0.5 && (away > 0.10 || Math.abs(wrapAngle(goalYaw - foot.yaw)) > 0.45)) {
        foot.step = 0; foot.from.copy(foot.world); foot.fromYaw = foot.yaw;
      }
      foot.lift = 0;
      if (foot.step >= 0) {
        foot.step = Math.min(1, foot.step + dt / 0.27);
        const t = smoothstep(foot.step, 0, 1);
        foot.world.lerpVectors(foot.from, _a, t); foot.yaw = foot.fromYaw + wrapAngle(goalYaw - foot.fromYaw) * t;
        foot.lift = Math.sin(foot.step * Math.PI) * 0.065;
        if (foot.step >= 1) foot.step = -1;
      }
      target.copy(foot.world); this.#toRoot(target); target.y = this.ankle + foot.lift + this.ground[side];

      // Moving: the captured foot path, swung toward the direction of travel.
      const spread = Math.max(Math.abs(source.x), lerp(0.055, 0.15, Math.abs(Math.sin(travel)) + 0.35 * this.crouch));
      const swing = (source.z - 0.02) * this.stride;
      _b.set(s * spread + Math.sin(travel) * swing, Math.max(source.y, this.ankle * 0.9) + this.ground[side], swing * straight);
      foot.sole.copy(_b); foot.sole.y = 0; this.#toWorld(foot.sole);
      target.lerp(_b, moving);

      // Foot orientation: flat and locked, or rolling from heel to toe as captured.
      const kneel = side === 'R' ? this.crouch * (1 - moving) : 0;
      _q.setFromAxisAngle(Y, wrapAngle(foot.yaw - this.hipYaw));
      if (kneel > 0) { _q.multiply(_r.setFromAxisAngle(X, -1.12 * kneel)); target.y += 0.066 * kneel; } // On the ball of the foot.
      _r.identity().slerp(pose.rotation[leg.end], lerp(0.35, 1, Math.max(0, straight)));
      rotation[leg.end].copy(_q).slerp(_r, moving);
      const toe = leg.end + 1;
      _q.setFromAxisAngle(Y, wrapAngle(foot.yaw - this.hipYaw));
      rotation[toe].copy(_q).slerp(_r.identity().slerp(pose.rotation[toe], Math.max(0, straight)), moving);

      if (this.slide > 0.001) { // Left leg out in front on its heel, right leg folded under.
        target.lerp(_a.set(s < 0 ? -0.10 : 0.16, s < 0 ? 0.13 : 0.12, s < 0 ? -0.78 : -0.36), this.slide);
        _q.setFromAxisAngle(X, s < 0 ? 0.75 : 0.10);
        rotation[leg.end].slerp(_q, this.slide); rotation[toe].slerp(_q, this.slide);
      }

      _c.subVectors(target, position[leg.upper]);
      const flat = Math.hypot(_c.x, _c.z), limit = leg.reach * 0.992;
      drop = Math.max(drop, -_c.y - Math.sqrt(Math.max(0.01, limit * limit - flat * flat)));
    }
    if (drop > 0) { position[B.PELVIS].y -= drop; position[B.L_THIGH].y -= drop; position[B.R_THIGH].y -= drop; }
    for (const side of ['L', 'R']) {
      const leg = this.legs[side], s = side === 'L' ? -1 : 1;
      // A knee bends over its own toes, never inward.
      const toes = wrapAngle(feet[side].yaw - this.hipYaw) * (1 - moving) * 0.8 - s * 0.10;
      _f.set(-Math.sin(toes) + s * 0.14 * this.crouch * moving, 0, -Math.cos(toes));
      if (side === 'R' && this.kneel > 0) { // The knee that rests on the ground: aim the bend at its place.
        const hip = position[leg.upper];
        _a.set(hip.x + KNEE_OUT, KNEE_RADIUS + this.ground.R, hip.z - KNEE_AHEAD).sub(hip).normalize();
        _f.lerp(_a, this.kneel);
      }
      leg.solve(this.skeleton, feet[side].target, _f.clone().normalize());
      position[leg.end + 1].copy(this.rest.offset[leg.end + 1]).applyQuaternion(rotation[leg.end]).add(position[leg.end]);
    }
  }

  // ---------------------------------------------------------------- trunk

  #trunk() {
    const { pose, aim, crouch, moving, flinch } = this;
    const { rotation, position } = this.skeleton;
    const turn = wrapAngle(this.aimYaw - this.hipYaw);
    const breath = Math.sin(this.time * 1.7 * this.style.rate) * 0.012;
    // Chest while aiming: bladed a little to the right and leaning into the gun.
    const { chest } = this;
    chest.setFromAxisAngle(Y, turn - 0.44 - this.style.blade * 0.6);
    chest.multiply(_q.setFromAxisAngle(X, -0.30 - this.style.hunch - 0.05 * moving + 0.02 * crouch + this.aimPitch * 0.55 + breath + 0.42 * this.slide));
    chest.multiply(_q.setFromAxisAngle(Z, -this.lean * 0.30));
    // Chest while carrying: the captured sway, turned toward the aim.
    _yaw.setFromAxisAngle(Y, turn * 0.75);
    _r.copy(pose.rotation[B.SPINE2]).premultiply(_yaw);
    _r.multiply(_q.setFromAxisAngle(X, -0.10 - 0.22 * this.sprint - 0.18 * crouch + breath));
    chest.slerp(_r, 1 - aim);
    chest.premultiply(_q.setFromAxisAngle(X, clamp(flinch.value.x, -0.5, 0.5) + clamp(this.push.z * 0.05, -0.15, 0.12)));
    chest.premultiply(_q.setFromAxisAngle(Y, clamp(flinch.value.y, -0.5, 0.5)));
    chest.premultiply(_q.setFromAxisAngle(Z, clamp(flinch.value.z, -0.4, 0.4) - clamp(this.push.x * 0.05, -0.12, 0.12)));
    rotation[B.SPINE].copy(rotation[B.PELVIS]).slerp(chest, 0.30);
    rotation[B.SPINE1].copy(rotation[B.PELVIS]).slerp(chest, 0.66);
    rotation[B.SPINE2].copy(chest);

    const look = this.lookYaw === null ? turn : clamp(wrapAngle(this.lookYaw - this.hipYaw), turn - 1.1, turn + 1.1);
    const head = rotation[B.HEAD].setFromAxisAngle(Y, lerp(look, turn, aim));
    head.multiply(_q.setFromAxisAngle(X, lerp(-0.04, this.aimPitch - 0.04, aim) + flinch.value.x * 0.6));
    head.multiply(_q.setFromAxisAngle(Z, -0.20 * aim * (this.reload >= 0 ? 0.2 : 1)));
    rotation[B.NECK].copy(chest).slerp(head, 0.45).multiply(_q.setFromAxisAngle(X, -0.38 * aim));
    rotation[B.L_CLAVICLE].copy(chest).multiply(_q.setFromAxisAngle(Y, -0.40 * aim));
    rotation[B.R_CLAVICLE].copy(chest).multiply(_q.setFromAxisAngle(Y, 0.24 * aim)).multiply(_q.setFromAxisAngle(Z, 0.20 * aim)); // The shoulder comes forward and up to meet the stock.
    this.rest.forward(rotation, position, B.SPINE, B.L_UPPER + 1);
    this.rest.forward(rotation, position, B.R_CLAVICLE, B.R_UPPER + 1);
  }

  // ---------------------------------------------------------------- gun and arms

  #holdGun(gun) {
    const { rotation, position } = this.skeleton;
    const { aim, sprint, chest, recoil } = this;
    const shoulder = position[B.R_UPPER];
    const turn = wrapAngle(this.aimYaw - this.hipYaw);
    const g = this.gunPosition, r = this.gunRotation;

    // Shouldered: the butt sits in the pocket of the shoulder and the barrel follows the aim.
    r.setFromAxisAngle(Y, turn).multiply(_q.setFromAxisAngle(X, this.aimPitch));
    const butt = _d.set(-0.078 + this.style.pocket, 0.052, -0.078).applyQuaternion(chest).add(shoulder);
    g.set(0, -gun.butt, -(gun.stock - 0.006)).applyQuaternion(r).add(butt);
    if (gun.reach) g.set(-0.13, 0.115, -gun.reach).applyQuaternion(r).add(shoulder); // A pistol has no stock: hold it out in front of the eyes.
    if (this.aimPoint && aim > 0.8) { // Remove the parallax between eye and barrel.
      _e.copy(this.aimPoint); this.#toRoot(_e); _e.sub(g); _e.y -= 0.045;
      if (_e.lengthSq() > 1) {
        _s.setFromAxisAngle(Y, Math.atan2(-_e.x, -_e.z)).multiply(_q.setFromAxisAngle(X, Math.atan2(_e.y, Math.hypot(_e.x, _e.z))));
        if (r.angleTo(_s) < 0.35) r.slerp(_s, smoothstep(aim, 0.8, 1));
      }
    }
    // Muzzle low and to the left, or across the chest while sprinting.
    const swing = Math.sin(this.phase * TAU) * this.moving;
    _s.setFromAxisAngle(Y, lerp(0.72, 1.02, sprint) + swing * 0.10 * (0.4 + sprint));
    _s.multiply(_q.setFromAxisAngle(X, lerp(-0.62, 0.42, sprint) + Math.cos(this.phase * TAU * 2) * 0.03 * this.moving));
    _s.multiply(_q.setFromAxisAngle(Z, lerp(0.10, -0.35, sprint)));
    _s.premultiply(chest);
    _e.set(lerp(-0.075, -0.05, sprint) + swing * 0.02, lerp(-0.155, -0.20, sprint) + Math.cos(this.phase * TAU * 2) * 0.012 * this.moving, lerp(-0.215, -0.205, sprint)).applyQuaternion(chest).add(shoulder);
    g.lerp(_e, 1 - aim); r.slerp(_s, 1 - aim);

    const t = this.reload;
    let busy = 0;
    if (t >= 0) { // Pull the gun in and roll the magazine well toward the left hand.
      busy = smoothstep(t, 0, 0.12) * (1 - smoothstep(t, 0.86, 1));
      _s.setFromAxisAngle(Y, turn + 0.20).multiply(_q.setFromAxisAngle(X, 0.26)).multiply(_q.setFromAxisAngle(Z, 0.42));
      _e.set(-0.09, -0.095, -0.27).applyQuaternion(chest).add(shoulder);
      const jolt = Math.exp(-(((t - 0.68) / 0.02) ** 2)) * 0.02 + Math.exp(-(((t - 0.80) / 0.02) ** 2)) * -0.015;
      _e.y += jolt;
      g.lerp(_e, busy); r.slerp(_s, busy);
    }
    // Recoil and breathing.
    _e.set(Math.sin(this.time * 1.3) * 0.0015, breathing(this.time) * 0.003, clamp(recoil.value.z, -0.02, 0.06) - this.thrust * 0.22).applyQuaternion(r);
    g.add(_e);
    r.multiply(_q.setFromAxisAngle(X, clamp(recoil.value.x, -0.05, 0.10))).multiply(_q.setFromAxisAngle(Y, recoil.value.y));

    // Right hand on the pistol grip, finger on the trigger.
    const { grips } = gun;
    this.#grab('R', grips.right, g, r);
    _f.set(0.42 + this.style.elbowR, -1, 0.10).applyQuaternion(chest).lerp(_e.set(0.55, -0.8, 0.5).applyQuaternion(chest), sprint).normalize();
    this.arms.R.solve(this.skeleton, this.wrist, _f.clone());
    this.#finishArm('R');

    // Left hand around the handguard, or busy with the magazine.
    this.#grab('L', grips.left, g, r);
    this.magazineInHand = false;
    let onMagazine = 0;
    if (busy > 0) {
      const wrist = _d.copy(this.wrist), turnHand = _s.copy(rotation[B.L_HAND]);
      const well = this.well ??= V(); const pouch = this.pouch ??= V();
      this.#grab('L', grips.magazine, g, r);
      well.copy(this.wrist); const wellTurn = this.wellTurn ??= Q(); wellTurn.copy(rotation[B.L_HAND]);
      pouch.set(-0.10, 0.02, -0.24).applyQuaternion(rotation[B.SPINE]).add(position[B.SPINE1]);
      const toWell = smoothstep(t, 0.04, 0.14), toPouch = smoothstep(t, 0.18, 0.36), back = smoothstep(t, 0.46, 0.66), home = smoothstep(t, 0.84, 0.97);
      this.wrist.copy(wrist).lerp(well, toWell).lerp(pouch, toPouch).lerp(well, back);
      this.wrist.y -= Math.sin(clamp((t - 0.18) / 0.18, 0, 1) * Math.PI) * 0.05;
      this.wrist.lerp(wrist, home);
      rotation[B.L_HAND].copy(turnHand).slerp(wellTurn, toWell).slerp(turnHand, home);
      this.magazineInHand = (t > 0.16 && t < 0.30) || (t > 0.44 && t < 0.67);
      onMagazine = toWell * (1 - home);
    }
    const open = Math.max(0, Math.sin(clamp((t - 0.02) / 0.10, 0, 1) * Math.PI), Math.sin(clamp((t - 0.84) / 0.13, 0, 1) * Math.PI)) * 0.6;
    for (let i = 0; i < FINGER_BONES; i += 1) {
      this.fingers.R[i].copy(grips.right.fingers[i]);
      const finger = this.fingers.L[i].copy(grips.left.fingers[i]);
      if (onMagazine > 0) finger.slerp(grips.magazine.fingers[i], onMagazine);
      if (open > 0) finger.slerp(IDENTITY, open); // Let go before the hand moves.
    }
    if (this.toss >= 0) this.#throwHand(position[B.L_UPPER]);
    _f.set(-0.30 + this.style.elbowL, -1, 0.02).applyQuaternion(chest).normalize();
    this.arms.L.solve(this.skeleton, this.wrist, _f.clone());
    this.#finishArm('L');
    if (this.magazineInHand) { // The magazine keeps its place in the fist instead of the gun.
      _q.copy(grips.magazine.hand).invert();
      this.magazineRotation.copy(rotation[B.L_HAND]).multiply(_q);
      this.magazinePosition.copy(grips.magazine.wrist).applyQuaternion(this.magazineRotation).negate().add(position[B.L_HAND]);
    }
  }

  /** The left hand leaves the gun, draws back beside the head, swings forward and returns. Sets `this.wrist`. */
  #throwHand(shoulder) {
    const t = this.toss, away = smoothstep(t, 0, 0.34) * (1 - smoothstep(t, 0.76, 1));
    _e.set(-0.24, 0.16, 0.10).lerp(_a.set(0.04, 0.26, -0.50), smoothstep(t, 0.50, 0.61)).lerp(_a.set(0.16, -0.16, -0.42), smoothstep(t, 0.61, 0.78));
    this.wrist.lerp(_e.applyQuaternion(this.chest).add(shoulder), away);
    this.skeleton.rotation[B.L_HAND].slerp(_s.copy(this.chest).multiply(_q.setFromAxisAngle(X, lerp(1.3, -0.5, smoothstep(t, 0.50, 0.70)))), away);
  }

  /** Put a hand where a grip wants it. The wrist position goes to `this.wrist`. @param {object} grip see tools/enemies_grips.py */
  #grab(side, grip, gunPosition, gunRotation) {
    this.wrist.copy(grip.wrist).applyQuaternion(gunRotation).add(gunPosition);
    this.skeleton.rotation[side === 'L' ? B.L_HAND : B.R_HAND].copy(gunRotation).multiply(grip.hand);
  }

  /** The fingers keep the pose of the grip and follow the hand. */
  poseFingers() {
    const { rotation, position } = this.skeleton;
    for (const side of SIDES) {
      const first = FINGERS[side], hand = rotation[side === 'L' ? B.L_HAND : B.R_HAND], pose = this.fingers[side];
      for (let i = 0; i < FINGER_BONES; i += 1) rotation[first + i].copy(hand).multiply(pose[i]);
      this.rest.forward(rotation, position, first, first + FINGER_BONES);
    }
  }

  /** Bring the right eye behind the sights: the neck leans until the cheek lies on the stock. */
  #aimHead(gun) {
    const weight = this.aim * (this.reload >= 0 ? 0.25 : 1);
    if (weight < 0.01) return;
    const { rotation, position } = this.skeleton;
    const head = _r.copy(this.gunRotation).multiply(_q.setFromAxisAngle(Z, -0.19 - this.style.roll)).multiply(_q.setFromAxisAngle(X, -0.04));
    rotation[B.HEAD].slerp(head, weight);
    _a.set(0, gun.sight, gun.eye).applyQuaternion(this.gunRotation).add(this.gunPosition);
    _a.sub(_b.copy(this.eyeOffset).applyQuaternion(rotation[B.HEAD])).sub(position[B.NECK]); // Where the head joint should be, from the neck.
    _b.copy(this.rest.offset[B.HEAD]).applyQuaternion(rotation[B.NECK]);
    _q.setFromUnitVectors(_b.normalize(), _a.normalize());
    const angle = 2 * Math.acos(Math.min(1, Math.abs(_q.w))), limit = 0.80;
    if (angle > limit) _q.slerp(IDENTITY, 1 - limit / angle);
    rotation[B.NECK].premultiply(_s.identity().slerp(_q, weight));
    position[B.HEAD].copy(this.rest.offset[B.HEAD]).applyQuaternion(rotation[B.NECK]).add(position[B.NECK]);
  }

  /** Share the roll of the wrist with the forearm. */
  #finishArm(side) {
    const { rotation, position } = this.skeleton;
    const fore = side === 'L' ? B.L_FORE : B.R_FORE, twist = fore + 1, hand = fore + 2;
    _e.copy(this.arms[side].along).applyQuaternion(rotation[fore]);
    _q.copy(rotation[fore]).invert().premultiply(rotation[hand]);
    if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
    const amount = _q.x * _e.x + _q.y * _e.y + _q.z * _e.z;
    const angle = 2 * Math.atan2(amount, _q.w);
    rotation[twist].setFromAxisAngle(_e, angle * 0.55).multiply(rotation[fore]);
    position[twist].copy(this.rest.offset[twist]).applyQuaternion(rotation[fore]).add(position[fore]);
  }
}

const KNEE_RADIUS = 0.062, KNEE_AHEAD = 0.045, KNEE_OUT = 0.050;
const breathing = (time) => Math.sin(time * 1.7);
