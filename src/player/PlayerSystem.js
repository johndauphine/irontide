/**
 * The player: input, movement, camera and health.
 *
 * Read by others: position (feet), eye, velocity, yaw, pitch, stance, sprinting, tactical, grounded,
 * mantling, climbing, health, maxHealth, alive, motion (bob phase and so on, for the viewmodel).
 * Written by others: `ads` (0..1, weapons), `invulnerable`, `yaw`, `pitch`.
 * Methods: damage(amount, from, source), addRecoil(pitch, yaw) in radians, addShake(0..1, seconds),
 * respawn(), teleport(position, yaw, pitch), heal(amount), aimLine(origin, direction).
 * In the third-person view `thirdPerson` is true and `body` is the operator on screen (PlayerBody.js).
 *
 * Optional numbers on `ctx.weapons.current`: `zoom` (magnification when aimed, default 1.3) and
 * `mobility` (speed factor, default 1). Extra events: `player:mantle {height, duration, surface, vault}`,
 * and `player:slide` carries `active` (true at the start, false at the end).
 *
 * The simulation runs at the fixed step. The picture is drawn between the last two steps, while the
 * view angles use the newest mouse input, so aiming has no added delay.
 */
import * as THREE from 'three';
import { FIXED_STEP } from '../shared/constants.js';
import { AimAssist } from './AimAssist.js';
import { CameraRig } from './CameraRig.js';
import { PlayerBody } from './PlayerBody.js';
import { PlayerMotor } from './PlayerMotor.js';
import { CAMERA, HEALTH, MOVE } from './tuning.js';

const TAP_TIME = 0.24; // A shorter press of sprint keeps running without holding the key.
const DOUBLE_TAP = 0.35;
const FALLBACK_SPAWN = new THREE.Vector3(0, 0.1, 0);

export default class PlayerSystem {
  #baseYaw = 0;
  #basePitch = 0;
  #sampled = false;
  #crouchToggled = false;
  #sprintLatched = false;
  #sprintHeld = 0;
  #sinceSprintTap = 1;
  #sinceDamage = 99;
  #frameDt = 0;

  constructor(ctx) {
    this.ctx = ctx;
    this.position = new THREE.Vector3();
    this.eye = new THREE.Vector3(0, MOVE.eye.stand, 0);
    this.maxHealth = HEALTH.max;
    this.health = HEALTH.max;
    this.alive = true;
    this.invulnerable = false;
    this.ads = 0;
    this.motor = new PlayerMotor(ctx, this);
    this.rig = new CameraRig(ctx, this.motor);
    this.body = new PlayerBody(ctx, this);
    this.assist = new AimAssist(ctx, this);
    this.view = { feet: this.position, eye: this.eye, yaw: 0, pitch: 0, ads: 0, phase: 0, stepOffset: 0, alive: true, body: null };
  }

  init() {
    this.motor.init();
    this.body.init();
    this.ctx.events.on('explosion', (event) => this.#feelExplosion(event));
    this.#place();
  }

  get velocity() { return this.motor.velocity; }
  get stance() { return this.motor.stance; }
  get sprinting() { return this.motor.sprinting; }
  get sliding() { return this.motor.stance === 'slide'; }
  get tactical() { return this.motor.tactical; }
  get grounded() { return this.motor.grounded; }
  get mantling() { return this.motor.mantle.active; }
  get climbing() { return this.motor.ladder !== null; }
  /** Horizontal speed in m/s. */
  get speed() { return this.motor.speed; }
  get motion() { return this.rig.motion; }
  /** True while the camera is behind the operator, so the first-person gun is not drawn. */
  get thirdPerson() { return this.rig.shoulder.shown; }
  /** Collider to exclude from raycasts. */
  get collider() { return this.motor.body?.collider; }

  /** Aim including recoil. Setting it turns the player and keeps the recoil on top. */
  get yaw() { return this.#baseYaw + this.rig.recoil.yaw.value; }
  set yaw(value) { this.#baseYaw = value - this.rig.recoil.yaw.value; }
  get pitch() { return THREE.MathUtils.clamp(this.#basePitch + this.rig.recoil.pitch.value, -CAMERA.maxPitch, CAMERA.maxPitch); }
  set pitch(value) { this.#basePitch = value - this.rig.recoil.pitch.value; }

  // ---------------------------------------------------------------- public methods

  damage(amount, from = null, source = null) {
    if (!this.alive || this.invulnerable || !(amount > 0)) return;
    this.health = Math.max(0, this.health - amount);
    this.#sinceDamage = 0;
    this.rig.damageKick(amount, from, this.position, this.yaw);
    this.ctx.events.emit('player:damaged', { amount, from, health: this.health, source });
    if (this.health > 0) return;
    this.alive = false;
    this.ads = 0;
    this.#crouchToggled = this.#sprintLatched = false;
    this.rig.die(Math.random() < 0.5 ? -1 : 1);
    this.ctx.events.emit('player:died', { amount, from, health: 0, source });
  }

  heal(amount) { if (this.alive) this.health = Math.min(this.maxHealth, this.health + amount); }
  addRecoil(pitch, yaw = 0) { if (this.alive) this.rig.addRecoil(pitch, yaw); }
  addShake(amplitude, seconds) { this.rig.addShake(amplitude, seconds); }

  respawn() {
    this.health = this.maxHealth;
    this.alive = true;
    this.ads = 0;
    this.#sinceDamage = 99;
    this.#place();
    this.ctx.events.emit('player:respawned', { amount: 0, from: null, health: this.health });
  }

  /** The line of a shot that lands under the crosshair, in either view. @returns {number} distance to what is there */
  aimLine(origin, direction) { return this.rig.shoulder.aimLine(this.eye, origin, direction); }

  /** @param {THREE.Vector3} position feet @param {number} [yaw] @param {number} [pitch] */
  teleport(position, yaw = this.#baseYaw, pitch = 0) {
    this.motor.teleport(position);
    this.position.copy(position);
    this.#baseYaw = yaw;
    this.#basePitch = pitch;
    this.#crouchToggled = this.#sprintLatched = false;
    this.rig.reset();
    this.eye.copy(position).y += MOVE.eye.stand;
  }

  #place() {
    const listed = this.ctx.world?.spawns?.player;
    const spawn = Array.isArray(listed) ? listed[0] : listed;
    const point = spawn?.isVector3 ? spawn : spawn?.position ?? FALLBACK_SPAWN;
    this.teleport(new THREE.Vector3(point.x, point.y + 0.03, point.z), spawn?.yaw ?? 0);
  }

  // ---------------------------------------------------------------- called by the motor

  onLand(impact) { this.rig.land(impact); }
  cancelCrouch() { this.#crouchToggled = false; }
  holdCrouch() { this.#crouchToggled = true; }

  // ---------------------------------------------------------------- frame

  /** Read the input once per frame, before the first fixed step if there is one. */
  #sample() {
    if (this.#sampled) return;
    this.#sampled = true;
    const { input, settings, engine } = this.ctx;
    const { motor, rig } = this;
    const { intent } = motor;
    if (engine?.paused) return;
    const active = this.alive && !this.ctx.freeCamera;
    if (!active) {
      Object.assign(intent, { x: 0, y: 0, jump: 0, jumpHeld: false, crouch: false, crouchPressed: false, sprint: false, tactical: false, ads: 0, firing: false });
      return;
    }
    // Aiming slows the turn rate in step with the narrower view.
    const zoom = this.ctx.weapons?.current?.zoom ?? 1.3;
    const slow = THREE.MathUtils.lerp(1, settings.get('adsSensitivity') / Math.sqrt(zoom), this.ads);
    const { assist } = this;
    assist.update(this.#frameDt);
    this.#baseYaw += rig.absorb('yaw', input.look.yaw * slow * assist.slow) + assist.yaw;
    this.#basePitch += rig.absorb('pitch', input.look.pitch * slow * assist.slow);
    this.#basePitch = THREE.MathUtils.clamp(this.#basePitch, -CAMERA.maxPitch, CAMERA.maxPitch);

    intent.yaw = this.yaw;
    intent.pitch = this.pitch;
    intent.x = input.move.x;
    intent.y = input.move.y;
    intent.ads = this.ads;
    intent.firing = input.down('fire');
    if (input.pressed('jump')) intent.jump = MOVE.jumpBuffer;
    intent.jumpHeld = input.down('jump');
    this.#sampleCrouch(input, settings, intent);
    this.#sampleSprint(input, intent);
  }

  #sampleCrouch(input, settings, intent) {
    if (input.pressed('crouch')) {
      intent.crouchPressed = true;
      // During a slide the key cancels it and stands up.
      if (settings.get('toggleCrouch')) this.#crouchToggled = !this.#crouchToggled;
    }
    if (!settings.get('toggleCrouch')) this.#crouchToggled = input.down('crouch');
    intent.crouch = this.#crouchToggled;
  }

  /** Holding the key sprints. A short tap, or any press of a controller's stick, keeps sprinting until forward is released. A double tap is faster. */
  #sampleSprint(input, intent) {
    this.#sinceSprintTap += this.#frameDt;
    const held = input.down('sprint');
    if (input.pressed('sprint')) {
      if (this.#sinceSprintTap < DOUBLE_TAP) intent.tactical = this.motor.stamina > 0.5;
      this.#sinceSprintTap = 0;
      this.#sprintHeld = 0;
      this.#sprintLatched = true;
    }
    if (held) this.#sprintHeld += this.#frameDt;
    if (!held && this.#sprintHeld > TAP_TIME && !input.usingPad) this.#sprintLatched = false;
    if (intent.y < 0.4) { this.#sprintLatched = held; intent.tactical = false; }
    intent.sprint = this.#sprintLatched;
    if (!intent.sprint) intent.tactical = false;
  }

  fixedUpdate(step) {
    this.#sample();
    if (!this.ctx.physics?.world || this.ctx.freeCamera) return;
    this.motor.step(step);
    if (this.motor.position.y < -30 && this.alive) this.#place(); // Fell out of the level.
    this.#sinceDamage += step;
    if (this.alive && this.#sinceDamage > HEALTH.regenDelay) this.health = Math.min(this.maxHealth, this.health + HEALTH.regenRate * step);
  }

  update(dt) {
    this.#frameDt = dt;
    this.#sample();
    this.#sampled = false;
    const { motor, view } = this;
    const alpha = THREE.MathUtils.clamp((this.ctx.engine?.accumulator ?? FIXED_STEP) / FIXED_STEP, 0, 1);
    this.position.lerpVectors(motor.previous, motor.position, alpha);
    view.phase = THREE.MathUtils.lerp(motor.previousPhase, motor.phase, alpha);
    view.stepOffset = THREE.MathUtils.lerp(motor.previousStepOffset, motor.stepOffset, alpha);
    view.yaw = this.yaw;
    view.pitch = this.pitch;
    view.ads = this.ads;
    view.alive = this.alive;
    view.body = this.alive ? null : this.body.resting;
    this.rig.update(dt, view);
  }

  lateUpdate(dt) { this.body.update(dt); }

  #feelExplosion({ position, radius = 6 }) {
    if (!position || this.ctx.fx?.explosion) return; // The effects system shakes the view itself.
    const near = 1 - this.eye.distanceTo(position) / (radius * 4.5);
    if (near > 0) this.addShake(0.2 + near * 0.75, 0.45 + near * 0.6);
  }
}
