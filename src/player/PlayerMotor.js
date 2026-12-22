/**
 * Player movement at the fixed 60 Hz step: walking, sprinting, sliding, jumping, mantling, ladders.
 * PlayerSystem fills `intent` and draws between `previous` and `position`.
 */
import * as THREE from 'three';
import { GRAVITY, GROUP } from '../shared/constants.js';
import { approach } from './spring.js';
import { MOVE } from './tuning.js';

const JUMP_SPEED = Math.sqrt(2 * -GRAVITY * MOVE.jumpHeight);
const MAX_FALL = 38;
const PROBE_HEIGHTS = [0.5, 0.85, 1.2];
const WALL_MASK = { mask: GROUP.STATIC | GROUP.PROP };
const DOWN = new THREE.Vector3(0, -1, 0);

const wish = new THREE.Vector3();
const delta = new THREE.Vector3();
const facing = new THREE.Vector3();
const inward = new THREE.Vector3();
const probe = new THREE.Vector3();
const landing = new THREE.Vector3();
const before = new THREE.Vector3();

export class PlayerMotor {
  constructor(ctx, player) {
    this.ctx = ctx;
    this.player = player;
    /** Written by PlayerSystem before each step. Timers count down in seconds. */
    this.intent = { x: 0, y: 0, yaw: 0, pitch: 0, jump: 0, jumpHeld: false, crouch: false, crouchPressed: false, sprint: false, tactical: false, ads: 0, firing: false };
    this.position = new THREE.Vector3();
    this.previous = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.stance = 'stand';
    this.sprinting = false;
    this.tactical = false;
    this.stamina = MOVE.tacticalTime;
    this.grounded = true;
    this.surface = 'concrete';
    this.airTime = 0;
    this.landSlow = 0;
    this.slideTime = 0;
    this.slideCooldown = 0;
    this.boostCooldown = 0;
    this.slideDirection = new THREE.Vector3();
    this.mantle = { active: false, time: 0, duration: 0, height: 0, from: new THREE.Vector3(), to: new THREE.Vector3(), exit: new THREE.Vector3(), low: false };
    this.ladder = null;
    this.ladderCooldown = 0;
    /** Step phase: a foot lands at every whole number. */
    this.phase = 0;
    this.previousPhase = 0;
    this.foot = 'left';
    /** Height that a stair step added at once. The camera eases it away. */
    this.stepOffset = 0;
    this.previousStepOffset = 0;
    this.stepEvent = { surface: 'concrete', speed: 0, foot: 'left' };
  }

  init() {
    this.body = this.ctx.physics.createCharacter({
      radius: MOVE.radius, height: MOVE.height.stand, position: this.position, group: GROUP.PLAYER, owner: this.player,
    });
  }

  teleport(position) {
    this.body.teleport(position);
    this.body.setHeight(MOVE.height.stand);
    this.position.copy(position);
    this.previous.copy(position);
    this.velocity.set(0, 0, 0);
    this.stance = 'stand';
    this.sprinting = this.tactical = false;
    this.mantle.active = false;
    this.ladder = null;
    this.stepOffset = this.previousStepOffset = 0;
    this.airTime = 0;
    this.grounded = true;
    this.body.grounded = true;
  }

  get speed() { return Math.hypot(this.velocity.x, this.velocity.z); }

  step(dt) {
    const { intent } = this;
    this.previous.copy(this.position);
    this.previousPhase = this.phase;
    this.previousStepOffset = this.stepOffset;
    this.stepOffset *= Math.exp(-11 * dt);
    intent.jump = Math.max(0, intent.jump - dt);
    this.landSlow = Math.max(0, this.landSlow - dt);
    this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    this.boostCooldown = Math.max(0, this.boostCooldown - dt);
    this.ladderCooldown = Math.max(0, this.ladderCooldown - dt);
    facing.set(-Math.sin(intent.yaw), 0, -Math.cos(intent.yaw));
    wish.set(facing.x * intent.y - facing.z * intent.x, 0, facing.z * intent.y + facing.x * intent.x);

    if (this.mantle.active) { this.#advanceMantle(dt); return; }
    if (this.#climb(dt)) return;

    this.#updateStance(dt);
    if (intent.jump > 0 || (intent.jumpHeld && !this.grounded)) {
      if (intent.y > 0.3 && this.#startMantle()) return;
    }
    this.#jump();
    if (this.stance === 'slide') this.#slide(dt);
    else if (this.grounded) this.#run(dt);
    else this.#fly(dt);
    this.#integrate(dt);
    this.#footsteps(dt);
  }

  // ---------------------------------------------------------------- stance and speed

  #updateStance(dt) {
    const { intent } = this;
    const forward = intent.y > 0.4 && Math.abs(intent.x) <= intent.y * 1.05;
    const ready = forward && intent.ads < 0.3 && !intent.firing && this.stance !== 'slide';
    const fast = this.speed > MOVE.slide.minSpeed;

    if (intent.crouchPressed && this.stance !== 'slide' && this.sprinting && fast && this.slideCooldown === 0 && (this.grounded || this.airTime < 0.12)) this.#startSlide();
    intent.crouchPressed = false;

    if (this.stance !== 'slide') {
      const crouch = intent.crouch && !(intent.sprint && ready);
      if (!crouch && intent.crouch) this.player.cancelCrouch();
      if (crouch) { if (this.body.setHeight(MOVE.height.crouch)) this.stance = 'crouch'; }
      else if (this.stance !== 'stand' && this.body.setHeight(MOVE.height.stand)) this.stance = 'stand';
    }
    this.sprinting = ready && intent.sprint && this.stance === 'stand';
    if (this.sprinting && intent.tactical && this.stamina > 0) {
      this.tactical = true;
      this.stamina -= dt;
      if (this.stamina <= 0) intent.tactical = false;
    } else {
      this.tactical = false;
      this.stamina = Math.min(MOVE.tacticalTime, this.stamina + dt * MOVE.tacticalRecharge);
    }
  }

  #targetSpeed() {
    const { intent } = this;
    const { speed } = MOVE;
    let base = this.stance === 'crouch' ? speed.crouch : speed.walk;
    if (this.tactical) base = speed.tactical;
    else if (this.sprinting) base = speed.sprint;
    if (!this.sprinting) {
      const side = Math.abs(intent.x) / (Math.abs(intent.x) + Math.abs(intent.y) + 1e-6);
      base *= THREE.MathUtils.lerp(intent.y < 0 ? MOVE.backward : 1, MOVE.strafe, side);
    }
    base *= THREE.MathUtils.lerp(1, MOVE.ads, intent.ads);
    base *= this.ctx.weapons?.current?.mobility ?? 1;
    if (this.landSlow > 0) base *= 1 - Math.min(this.landSlow, 0.4);
    return base;
  }

  /** Move the horizontal velocity toward `wish * target` by at most `amount`. */
  #accelerate(target, amount) {
    const dx = wish.x * target - this.velocity.x;
    const dz = wish.z * target - this.velocity.z;
    const gap = Math.hypot(dx, dz);
    const part = gap <= amount ? 1 : amount / gap;
    this.velocity.x += dx * part;
    this.velocity.z += dz * part;
  }

  #run(dt) {
    const target = this.#targetSpeed();
    const moving = wish.lengthSq() > 1e-4;
    const { speed } = this;
    let rate = moving ? MOVE.accelerate : MOVE.brake;
    // Only the part above walking speed ramps slowly, and only when heading the same way.
    const along = (this.velocity.x * wish.x + this.velocity.z * wish.z) / (speed * wish.length() + 1e-6);
    if (moving && target > MOVE.speed.walk && speed > MOVE.speed.walk - 0.4 && along > 0.85) rate = MOVE.sprintAccelerate;
    else if (moving && speed > target + 0.3 && along > 0.5) rate = 26; // Ease out of a sprint or a slide.
    this.#accelerate(target, rate * dt);
  }

  #fly(dt) {
    if (wish.lengthSq() < 1e-4) return; // Momentum is kept without input.
    const keep = Math.max(this.speed, MOVE.speed.walk * 0.8);
    this.velocity.x += wish.x * MOVE.airAccelerate * dt;
    this.velocity.z += wish.z * MOVE.airAccelerate * dt;
    const now = this.speed;
    if (now > keep) { this.velocity.x *= keep / now; this.velocity.z *= keep / now; }
  }

  #startSlide() {
    const { slide } = MOVE;
    this.body.setHeight(MOVE.height.slide);
    this.stance = 'slide';
    this.sprinting = this.tactical = false;
    this.slideTime = 0;
    this.slideDirection.set(this.velocity.x, 0, this.velocity.z).normalize();
    // A second slide right after the first gets no new speed, or chained slides would beat running.
    const start = this.boostCooldown > 0 ? this.speed : Math.max(this.speed, slide.boost);
    this.boostCooldown = slide.boostCooldown;
    this.velocity.x = this.slideDirection.x * start;
    this.velocity.z = this.slideDirection.z * start;
    this.ctx.events.emit('player:slide', { surface: this.surface, speed: start, foot: this.foot, active: true });
  }

  #slide(dt) {
    const { slide } = MOVE;
    const { intent } = this;
    this.slideTime += dt;
    if (this.grounded) {
      // Downhill the slope pulls the player along, uphill it brakes.
      const normal = this.body.groundNormal;
      this.velocity.x += normal.x * -GRAVITY * 0.6 * dt;
      this.velocity.z += normal.z * -GRAVITY * 0.6 * dt;
      const { speed } = this;
      if (speed > 0.01) {
        const slower = Math.max(0, speed - slide.friction * dt * (0.55 + this.slideTime)) / speed;
        this.velocity.x *= slower; this.velocity.z *= slower;
      }
      // Light steering without gaining speed.
      const held = this.speed;
      this.velocity.x += wish.x * slide.steer * dt; this.velocity.z += wish.z * slide.steer * dt;
      const now = this.speed;
      if (now > held && now > 0) { this.velocity.x *= held / now; this.velocity.z *= held / now; }
    }
    const downhill = this.body.groundNormal.x * this.velocity.x + this.body.groundNormal.z * this.velocity.z > 0.5;
    const cancelled = !intent.crouch;
    if (cancelled || this.speed < slide.end || (this.slideTime > slide.maxTime && !downhill) || this.airTime > 0.35) this.#endSlide(cancelled);
  }

  #endSlide(standing) {
    this.stance = 'crouch';
    this.slideCooldown = MOVE.slide.cooldown;
    this.ctx.events.emit('player:slide', { surface: this.surface, speed: this.speed, foot: this.foot, active: false });
    if (standing && this.body.setHeight(MOVE.height.stand)) this.stance = 'stand';
    else this.body.setHeight(MOVE.height.crouch);
  }

  // ---------------------------------------------------------------- vertical movement

  #jump() {
    const { intent } = this;
    if (intent.jump <= 0 || !(this.grounded || this.airTime < MOVE.coyote) || this.velocity.y > 1) return;
    if (this.stance !== 'stand') {
      if (!this.body.setHeight(MOVE.height.stand)) return;
      if (this.stance === 'slide') { this.slideCooldown = MOVE.slide.cooldown; this.ctx.events.emit('player:slide', { surface: this.surface, speed: this.speed, foot: this.foot, active: false }); }
      this.stance = 'stand';
      this.player.cancelCrouch();
    }
    intent.jump = 0;
    this.velocity.y = JUMP_SPEED;
    this.grounded = false;
    this.airTime = MOVE.coyote;
    this.ctx.events.emit('player:jump', { surface: this.surface, speed: this.speed, foot: this.foot });
  }

  #integrate(dt) {
    const { body, velocity } = this;
    const wasGrounded = this.grounded;
    if (wasGrounded) velocity.y = 0;
    // Exact parabola, so the height of a jump does not depend on the step.
    delta.set(velocity.x * dt, velocity.y * dt + (wasGrounded ? 0 : 0.5 * GRAVITY * dt * dt), velocity.z * dt);
    if (!wasGrounded) velocity.y = Math.max(velocity.y + GRAVITY * dt, -MAX_FALL);
    before.copy(this.position);
    body.move(delta, dt);
    this.position.copy(body.position);
    velocity.x = body.velocity.x;
    velocity.z = body.velocity.z;
    if (body.hitCeiling && velocity.y > 0) velocity.y = 0;
    this.grounded = body.grounded;
    if (this.grounded) {
      this.surface = body.groundSurface;
      if (!wasGrounded) this.#land(-velocity.y);
      else {
        const normal = body.groundNormal;
        const slope = -(normal.x * (this.position.x - before.x) + normal.z * (this.position.z - before.z)) / Math.max(normal.y, 0.3);
        this.stepOffset = THREE.MathUtils.clamp(this.stepOffset - (this.position.y - before.y - slope), -0.45, 0.45);
      }
      velocity.y = 0;
      this.airTime = 0;
    } else {
      this.airTime += dt;
      // A character wedged on a steep face stops building up speed.
      const real = (this.position.y - before.y) / dt;
      if (velocity.y < -2 && real > velocity.y * 0.4 && this.airTime > 0.2) velocity.y = Math.min(real, -1);
    }
  }

  #land(impact) {
    if (this.airTime < 0.06 && impact < 2) return;
    if (impact > MOVE.softLanding) {
      const hard = Math.min((impact - MOVE.softLanding) / 8, 1);
      this.velocity.x *= 1 - hard * 0.7;
      this.velocity.z *= 1 - hard * 0.7;
      this.landSlow = 0.15 + hard * 0.45;
    }
    this.player.onLand(impact);
    this.ctx.events.emit('player:land', { surface: this.surface, speed: impact, foot: this.foot });
    if (impact > MOVE.fallDamageFrom) {
      const amount = 100 * ((impact - MOVE.fallDamageFrom) / (MOVE.fallDamageFatal - MOVE.fallDamageFrom)) ** 1.2;
      this.player.damage(Math.max(8, amount), null, 'fall');
    }
  }

  // ---------------------------------------------------------------- mantle

  /** Find a ledge ahead and start climbing it. @returns {boolean} */
  #startMantle() {
    const { physics } = this.ctx;
    const { mantle: limits, radius } = MOVE;
    const reach = radius + limits.reach + Math.min(this.speed * 0.04, 0.3);
    let wall = null;
    let distance = reach;
    for (const height of PROBE_HEIGHTS) {
      probe.copy(this.position).y += height;
      const hit = physics.raycast(probe, facing, distance, WALL_MASK);
      if (hit && hit.normal.y < 0.35 && hit.normal.dot(facing) < -0.5) { wall = hit; distance = hit.distance; }
    }
    if (!wall) return false;
    inward.set(-wall.normal.x, 0, -wall.normal.z).normalize();
    // Look down onto the ledge, just behind its face.
    const wallX = wall.point.x; const wallZ = wall.point.z;
    probe.set(wallX + inward.x * 0.1, this.position.y + limits.max + 0.1, wallZ + inward.z * 0.1);
    const top = physics.raycast(probe, DOWN, limits.max + 0.1 - limits.min, WALL_MASK);
    if (!top || top.distance < 0.02 || top.normal.y < 0.7) return false;
    if (top.body && top.body.mass() < 60) return false; // It would tip over.
    const rise = top.point.y - this.position.y;
    const surface = top.surface;
    const topY = top.point.y + 0.02;
    landing.set(wallX + inward.x * (radius + 0.12), topY, wallZ + inward.z * (radius + 0.12));
    const low = !this.body.fits(landing, MOVE.height.stand);
    if (low && !this.body.fits(landing, MOVE.height.crouch)) return false;
    // The way straight up has to be free as well.
    probe.set(this.position.x, topY, this.position.z);
    if (!this.body.fits(probe, MOVE.height.crouch)) return false;
    // Thin obstacles are vaulted: there is no room to stop on them, so keep the momentum.
    probe.set(wallX + inward.x * 0.6, topY + 0.1, wallZ + inward.z * 0.6);
    const beyond = physics.raycast(probe, DOWN, 0.4, WALL_MASK);
    this.#beginMantle(landing, rise, low, !beyond, surface);
    return true;
  }

  #beginMantle(target, rise, low, vault, surface) {
    const { mantle, intent } = this;
    const running = intent.sprint || this.speed > MOVE.speed.walk;
    const exitSpeed = vault ? Math.max(4, Math.min(this.speed, 6)) : running ? 4.6 : 2.6;
    Object.assign(mantle, { active: true, time: 0, height: rise, low, duration: (0.2 + rise * 0.2) * (running ? 0.85 : 1), vault });
    mantle.from.copy(this.position);
    mantle.to.copy(target);
    mantle.exit.copy(facing).multiplyScalar(exitSpeed);
    if (this.stance === 'slide') this.#endSlide(false);
    this.body.setHeight(MOVE.height.crouch);
    intent.jump = 0;
    this.sprinting = this.tactical = false;
    this.velocity.set(0, 0, 0);
    this.ctx.events.emit('player:mantle', { height: rise, duration: mantle.duration, surface, vault });
  }

  #advanceMantle(dt) {
    const { mantle } = this;
    mantle.time += dt;
    const t = Math.min(mantle.time / mantle.duration, 1);
    // Up first with a strong pull, then forward over the edge.
    const up = 1 - (1 - Math.min(t / 0.7, 1)) ** 2.2;
    const over = THREE.MathUtils.smoothstep(t, 0.3, 1);
    this.position.set(
      THREE.MathUtils.lerp(mantle.from.x, mantle.to.x, over),
      THREE.MathUtils.lerp(mantle.from.y, mantle.to.y, up),
      THREE.MathUtils.lerp(mantle.from.z, mantle.to.z, over));
    this.body.teleport(this.position);
    this.velocity.subVectors(this.position, this.previous).divideScalar(dt);
    if (t < 1) return;
    mantle.active = false;
    this.velocity.copy(mantle.exit);
    this.airTime = 0;
    this.grounded = this.body.grounded = !mantle.vault;
    if (!mantle.low && this.body.setHeight(MOVE.height.stand)) { this.stance = 'stand'; this.player.cancelCrouch(); }
    else { this.stance = 'crouch'; this.player.holdCrouch(); }
  }

  // ---------------------------------------------------------------- ladders

  /** `ctx.world.ladders`: [{bottom, top, normal}], with the normal pointing away from the wall. @returns {boolean} */
  #climb(dt) {
    const ladders = this.ctx.world?.ladders;
    if (!ladders?.length || this.ladderCooldown > 0) { this.ladder = null; return false; }
    if (!this.ladder) {
      for (const ladder of ladders) {
        const { bottom, top, normal } = ladder;
        if (this.position.y < bottom.y - 0.5 || this.position.y > top.y - 0.1) continue;
        const part = (this.position.y - bottom.y) / Math.max(top.y - bottom.y, 0.1);
        const away = Math.hypot(this.position.x - THREE.MathUtils.lerp(bottom.x, top.x, part), this.position.z - THREE.MathUtils.lerp(bottom.z, top.z, part));
        const into = -(wish.x * normal.x + wish.z * normal.z);
        if (away < 0.6 && (into > 0.4 || (!this.grounded && away < 0.5 && this.velocity.y < 0))) { this.ladder = ladder; break; }
      }
      if (!this.ladder) return false;
      if (this.stance !== 'stand') { this.body.setHeight(MOVE.height.stand); this.stance = 'stand'; this.player.cancelCrouch(); }
      this.sprinting = this.tactical = false;
      this.velocity.set(0, 0, 0);
    }
    const { intent } = this;
    const { bottom, top, normal } = this.ladder;
    if (intent.jump > 0) {
      intent.jump = 0;
      this.velocity.set(normal.x * 3.4, 2.5, normal.z * 3.4);
      this.#leaveLadder(0.4);
      return false;
    }
    const lookingDown = intent.pitch < -0.75 ? -1 : 1;
    const climb = approach(this.velocity.y, intent.y * lookingDown * MOVE.ladderSpeed, 22 * dt);
    // Ease to the line of the ladder, a body's radius away from it.
    const part = THREE.MathUtils.clamp((this.position.y - bottom.y) / Math.max(top.y - bottom.y, 0.1), 0, 1);
    const pull = 1 - Math.exp(-12 * dt);
    delta.set(
      (THREE.MathUtils.lerp(bottom.x, top.x, part) + normal.x * (MOVE.radius + 0.1) - this.position.x) * pull, climb * dt,
      (THREE.MathUtils.lerp(bottom.z, top.z, part) + normal.z * (MOVE.radius + 0.1) - this.position.z) * pull);
    this.body.snap = climb <= 0 && this.position.y < bottom.y + 0.3;
    this.body.move(delta, dt);
    this.position.copy(this.body.position);
    this.velocity.set(0, climb, 0);
    this.grounded = false;
    this.airTime = 0;
    this.phase += Math.abs(climb) * dt / 0.62;
    this.#emitStep('metal');
    if (climb > 0 && this.position.y > top.y - 0.25) {
      landing.set(top.x - normal.x * (MOVE.radius + 0.25), top.y + 0.03, top.z - normal.z * (MOVE.radius + 0.25));
      const rise = landing.y - this.position.y;
      this.#leaveLadder(0.5);
      if (this.body.fits(landing, MOVE.height.crouch)) this.#beginMantle(landing, rise, !this.body.fits(landing, MOVE.height.stand), false, 'metal');
      return true;
    }
    if (this.body.grounded && climb < 0) { this.grounded = true; this.#leaveLadder(0.3); }
    return true;
  }

  #leaveLadder(cooldown) { this.ladder = null; this.ladderCooldown = cooldown; this.body.snap = true; }

  // ---------------------------------------------------------------- footsteps

  #footsteps(dt) {
    const { speed } = this;
    if (!this.grounded || this.stance === 'slide' || speed < 0.5) {
      // Finish the stride, so the next one starts from a planted foot.
      const rest = Math.ceil(this.phase - 1e-6);
      if (this.phase < rest) this.phase = Math.min(this.phase + dt * 2.5, rest);
      if (this.phase === rest) this.lastStep = rest;
      return;
    }
    // Steps per second: 1.9 in a crouch, 2.8 walking, 3.5 in a tactical sprint.
    this.phase += dt * THREE.MathUtils.clamp(1.15 + speed * 0.32, 1.3, 3.6);
    this.#emitStep(this.surface);
  }

  #emitStep(surface) {
    const count = Math.floor(this.phase);
    if (count === (this.lastStep ?? 0)) return;
    this.lastStep = count;
    this.foot = count % 2 ? 'right' : 'left';
    const event = this.stepEvent;
    event.surface = surface; event.speed = this.speed; event.foot = this.foot;
    this.ctx.events.emit('player:step', event);
  }
}
