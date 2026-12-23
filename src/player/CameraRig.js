/**
 * First-person camera motion: stance height, bob, landing dip, tilt, recoil, shake, damage kick,
 * lean, field of view and the death camera. All springs have exact solutions, so the picture is
 * the same at every frame rate. Aim is only moved by recoil; every other effect is visual.
 * The third-person view (ShoulderCamera.js) starts from the same place and angles.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { ShoulderCamera } from './ShoulderCamera.js';
import { Spring } from './spring.js';
import { CAMERA, MOVE } from './tuning.js';

const SHAKES = 8;
const RECOIL_HOLD = 0.09; // Seconds after a shot before the view starts to settle.
const STATIC_ONLY = { mask: GROUP.STATIC };

const right = new THREE.Vector3();
const forward = new THREE.Vector3();
const probe = new THREE.Vector3();
const direction = new THREE.Vector3();

export class CameraRig {
  constructor(ctx, motor) {
    this.ctx = ctx;
    this.motor = motor;
    this.height = new Spring(15, MOVE.eye.stand);
    this.dip = new Spring(12);
    this.dipPitch = new Spring(12);
    this.roll = new Spring(10);
    this.zoom = new Spring(9, 1);
    this.kickPitch = new Spring(15);
    this.kickRoll = new Spring(13);
    this.kickYaw = new Spring(15);
    this.leanSide = new Spring(9);
    this.leanUp = new Spring(9);
    this.bobWeight = new Spring(10);
    /** Recoil: `target` is where the pattern has climbed to, the springs follow it. */
    this.recoil = { pitch: new Spring(48), yaw: new Spring(48), targetPitch: 0, targetYaw: 0, idle: 1 };
    this.shakes = Array.from({ length: SHAKES }, () => ({ amplitude: 0, life: 0, seconds: 1 }));
    this.time = 0;
    this.death = 0;
    this.deathSide = 1;
    this.leanGoal = { side: 0, up: 0, age: 0 };
    this.fov = 0;
    this.shoulder = new ShoulderCamera(ctx);
    /** Values that the viewmodel can follow. See `player.motion`. */
    this.motion = { phase: 0, bob: 0, dip: 0, roll: 0, shake: 0, lean: 0 };
  }

  reset() {
    for (const spring of [this.dip, this.dipPitch, this.roll, this.kickPitch, this.kickRoll, this.kickYaw, this.leanSide, this.leanUp, this.recoil.pitch, this.recoil.yaw]) spring.reset();
    this.height.reset(MOVE.eye.stand);
    this.zoom.reset(1);
    this.recoil.targetPitch = this.recoil.targetYaw = 0;
    for (const shake of this.shakes) shake.life = 0;
    this.leanGoal.side = this.leanGoal.up = 0;
    this.death = 0;
    this.shoulder.reset();
  }

  // ---------------------------------------------------------------- impulses

  addRecoil(pitch, yaw) {
    const { recoil } = this;
    recoil.targetPitch = Math.min(recoil.targetPitch + pitch, 0.35);
    recoil.targetYaw = THREE.MathUtils.clamp(recoil.targetYaw + yaw, -0.2, 0.2);
    recoil.idle = 0;
  }

  /**
   * The player's own movement first uses up the recoil that it opposes. Without this the view
   * would sink below the target after a burst that was held down by hand.
   * @returns the part of the movement that remains for the aim
   */
  absorb(axis, amount) {
    const { recoil } = this;
    const key = axis === 'pitch' ? 'targetPitch' : 'targetYaw';
    const stored = recoil[key];
    if (stored * amount >= 0) return amount;
    const used = Math.sign(amount) * Math.min(Math.abs(amount), Math.abs(stored));
    recoil[key] += used;
    recoil[axis].value += used; // Follow the hand at once, without the spring.
    return amount - used;
  }

  /** @param {number} amplitude 0..1 @param {number} seconds until it has faded */
  addShake(amplitude, seconds = 0.35) {
    if (!(amplitude > 0) || !(seconds > 0)) return;
    let slot = this.shakes[0];
    for (const shake of this.shakes) if (level(shake) < level(slot)) slot = shake;
    slot.amplitude = Math.min(amplitude, 1); slot.life = slot.seconds = seconds;
  }

  land(impact) {
    const strength = Math.min(impact / 14, 1);
    this.dip.kick(-0.02 - strength * 0.2);
    this.dipPitch.kick(-0.004 - strength * 0.05);
  }

  /** Jolt the head away from `from`. */
  damageKick(amount, from, position, yaw) {
    const strength = THREE.MathUtils.clamp(amount / 40, 0.25, 1);
    let side = 0;
    let front = 1;
    if (from) {
      direction.subVectors(from, position).setY(0);
      if (direction.lengthSq() > 1e-4) {
        direction.normalize();
        side = direction.x * Math.cos(yaw) - direction.z * Math.sin(yaw);
        front = -direction.x * Math.sin(yaw) - direction.z * Math.cos(yaw);
      }
    }
    this.kickPitch.kick(front * strength * 0.03);
    this.kickRoll.kick(side * strength * 0.045);
    this.kickYaw.kick(side * strength * 0.012);
    this.addShake(0.25 + strength * 0.25, 0.25);
  }

  die(side) { this.death = 1e-4; this.deathSide = side || 1; }

  // ---------------------------------------------------------------- frame

  /** Lean out, or rise over the top, when cover blocks the sights but not the head beside it. */
  #findLean(eye, yaw, ads, dt) {
    const { leanGoal, motor } = this;
    leanGoal.age += dt;
    if (ads < 0.5 || !motor.grounded || motor.speed > 2.2 || motor.stance === 'slide') { leanGoal.side = leanGoal.up = 0; return; }
    if (leanGoal.age < 0.08) return;
    leanGoal.age = 0;
    const { physics } = this.ctx;
    const { lean } = CAMERA;
    forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    leanGoal.side = leanGoal.up = 0;
    if (!physics.raycast(eye, forward, 1.3, STATIC_ONLY)) return;
    for (const side of [1, -1]) {
      direction.copy(right).multiplyScalar(side);
      if (physics.sphereCast(eye, direction, 0.14, lean.side + 0.05, STATIC_ONLY)) continue;
      probe.copy(eye).addScaledVector(direction, lean.side - 0.06);
      if (!physics.raycast(probe, forward, 2.4, STATIC_ONLY)) { leanGoal.side = side; return; }
    }
    if (motor.stance !== 'crouch') return;
    probe.copy(eye).y += lean.up;
    if (!physics.raycast(probe, forward, 2.4, STATIC_ONLY) && motor.body.fits(motor.position, MOVE.height.crouch + lean.up)) leanGoal.up = 1;
  }

  /**
   * Place the camera.
   * @param {object} view {feet, eye, yaw, pitch, ads, phase, stepOffset, alive}. `eye` is written.
   */
  update(dt, view) {
    const { motor, recoil } = this;
    const { settings, camera } = this.ctx;
    const { eye, yaw, ads } = view;
    this.shoulder.advance(dt, ads);
    // Steps shake a head, not a camera that floats behind it.
    const comfort = THREE.MathUtils.clamp(settings.get('headBob') ?? 1, 0, 1.5) * (1 - 0.75 * this.shoulder.amount);
    this.time += dt;

    // Recoil climbs fast. It settles slowly between shots of a burst and quickly after the last one.
    recoil.idle += dt;
    const settle = recoil.idle > RECOIL_HOLD ? 7.5 : 1.2;
    recoil.targetPitch *= Math.exp(-settle * dt);
    recoil.targetYaw *= Math.exp(-settle * dt);
    recoil.pitch.update(recoil.targetPitch, dt);
    recoil.yaw.update(recoil.targetYaw, dt);

    // Height of the eye.
    const goal = motor.mantle.active ? MOVE.eye.crouch : MOVE.eye[motor.stance];
    this.height.update(goal, dt);
    this.dip.update(0, dt);
    this.dipPitch.update(0, dt);
    eye.copy(view.feet);
    eye.y += this.height.value + view.stepOffset;

    if (view.alive) this.#findLean(eye, yaw, ads, dt);
    const lean = CAMERA.lean;
    this.leanSide.update(this.leanGoal.side * ads, dt);
    this.leanUp.update(this.leanGoal.up * ads, dt);
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    eye.addScaledVector(right, this.leanSide.value * lean.side);
    eye.y += this.leanUp.value * lean.up;

    // Bob: lowest when a foot lands, swaying from side to side once per two steps.
    const moving = motor.grounded && motor.stance !== 'slide' && !motor.mantle.active ? Math.min(motor.speed / MOVE.speed.walk, 1) : 0;
    this.bobWeight.update(moving, dt);
    const size = (motor.sprinting ? CAMERA.bob.sprint : motor.stance === 'crouch' ? CAMERA.bob.crouch : CAMERA.bob.walk);
    this.bobSize = (this.bobSize ?? size) + (size - (this.bobSize ?? size)) * (1 - Math.exp(-8 * dt));
    const bob = this.bobWeight.value * this.bobSize * comfort * (1 - ads * 0.85);
    const lift = -Math.cos(view.phase * Math.PI * 2) * bob;
    const sway = Math.sin(view.phase * Math.PI) * bob * 0.7;

    // Tilt.
    const sideways = (motor.velocity.x * right.x + motor.velocity.z * right.z) / MOVE.speed.walk;
    let tilt = -THREE.MathUtils.clamp(sideways, -1, 1) * CAMERA.strafeRoll * (1 - ads * 0.7);
    if (motor.stance === 'slide') tilt += CAMERA.slideRoll;
    if (motor.mantle.active) tilt -= 0.035 * Math.sin(Math.PI * Math.min(motor.mantle.time / motor.mantle.duration, 1));
    this.roll.update(tilt * comfort - this.leanSide.value * lean.roll, dt);
    this.kickPitch.update(0, dt); this.kickRoll.update(0, dt); this.kickYaw.update(0, dt);

    const shake = this.#shake(dt);
    const wobble = shake * shake;
    const { shake: range } = CAMERA;
    const t = this.time * 17;
    let pitch = view.pitch + this.dipPitch.value * comfort + this.kickPitch.value + wobble * range.pitch * noise(t, 1) + lift * 0.09;
    const turn = yaw + this.kickYaw.value + wobble * range.yaw * noise(t, 2);
    let roll = this.roll.value + this.kickRoll.value + wobble * range.roll * noise(t, 3) - sway * (motor.sprinting ? 0.35 : 0.2);

    Object.assign(this.motion, { phase: view.phase, bob: this.bobWeight.value, dip: this.dip.value, roll: this.roll.value, shake, lean: this.leanSide.value });
    if (this.ctx.freeCamera) return;

    camera.position.copy(eye);
    camera.position.y += this.dip.value * comfort + lift + wobble * range.move * noise(t, 4);
    camera.position.addScaledVector(right, sway + wobble * range.move * noise(t, 5));
    if (!view.alive && !this.shoulder.shown) {
      // Fall to one side with the weight of a body, then lie still.
      this.death = Math.min(this.death + dt / 0.85, 1);
      const fall = this.death ** 2.2 * (1 + 0.12 * Math.sin(this.death * Math.PI));
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, view.feet.y + 0.24, fall);
      camera.position.addScaledVector(right, -this.deathSide * 0.2 * fall);
      roll += this.deathSide * 1.05 * fall;
      pitch = THREE.MathUtils.lerp(pitch, 0.12, fall);
    }
    camera.rotation.set(THREE.MathUtils.clamp(pitch, -1.56, 1.56), turn, roll, 'YXZ');
    this.shoulder.place(dt, camera, view);
    this.#updateFov(dt, ads);
    camera.updateMatrixWorld();
  }

  /** The setting is horizontal at 16:9, as in other shooters. Three.js wants the vertical angle. */
  #updateFov(dt, ads) {
    const { camera, settings, weapons } = this.ctx;
    const { motor } = this;
    const wide = motor.stance === 'slide' ? CAMERA.slideFov : motor.tactical ? CAMERA.tacticalFov : motor.sprinting ? CAMERA.sprintFov : 1;
    this.zoom.update(1 + (wide - 1) * (1 - ads), dt);
    const magnify = THREE.MathUtils.lerp(1, weapons?.current?.zoom ?? 1.3, ads);
    const vertical = Math.tan(THREE.MathUtils.degToRad(settings.get('fov') ?? 80) / 2) * (9 / 16) * this.zoom.value / magnify;
    const fov = THREE.MathUtils.radToDeg(Math.atan(vertical)) * 2;
    if (Math.abs(fov - camera.fov) < 0.005) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  #shake(dt) {
    let total = 0;
    for (const shake of this.shakes) {
      if (shake.life <= 0) continue;
      total += level(shake) ** 2;
      shake.life -= dt;
    }
    return Math.min(Math.sqrt(total), 1);
  }
}

const level = (shake) => (shake.life > 0 ? shake.amplitude * (shake.life / shake.seconds) : 0);

/** Smooth noise in -1..1: layered sines with unrelated periods, cheap and without repeats. */
function noise(t, seed) {
  return 0.6 * Math.sin(t * 1.7 + seed * 12.9) + 0.4 * Math.sin(t * 2.9 + seed * 78.2) * Math.cos(t * 0.83 + seed * 3.7);
}
