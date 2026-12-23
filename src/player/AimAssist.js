/**
 * Aim assist for controllers, in the manner of console shooters. It does two things near a visible soldier:
 *
 *   slowdown  the right stick turns more slowly, which makes small corrections easier
 *   follow    while the player moves or aims, the view keeps up with part of the target's sideways motion
 *
 * It never pulls the aim onto a target and never acts with hands off the sticks. Mouse aim is untouched.
 */
import * as THREE from 'three';

const ASSIST = {
  range: 45, // Metres.
  size: 0.85, // Half the width of the zone around the chest, in metres.
  minAngle: 0.018, maxAngle: 0.13, // Limits of the zone in radians, for far and near targets.
  slowdown: 0.45, // Share of the turn rate that is lost at the centre of the zone.
  follow: 0.4, // Share of the target's sideways motion that the view keeps up with.
  chest: 0.8, // Chest height as a share of head height.
  sightEvery: 0.12, // Seconds between line-of-sight checks.
};
const { clamp } = THREE.MathUtils;
const _chest = new THREE.Vector3();
/** The smallest turn from one angle to another. */
const turn = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class AimAssist {
  /** Multiplies the stick's turn rate. */
  slow = 1;
  /** Radians to add to the yaw this frame. */
  yaw = 0;
  #target = null;
  #visible = false;
  #sightAge = Infinity;

  constructor(ctx, player) { this.ctx = ctx; this.player = player; }

  /** Work out `slow` and `yaw` for this frame. */
  update(dt) {
    this.slow = 1; this.yaw = 0;
    const { input, settings, enemies, camera } = this.ctx, { player } = this;
    if (!input.usingPad || !input.enabled || !settings.get('aimAssist') || !enemies?.list?.length) { this.#target = null; return; }
    // From behind the shoulder the crosshair belongs to the camera, not to the eye.
    const origin = player.thirdPerson ? camera.position : player.eye;
    let best = null, closeness = 0, dx = 0, dz = 0;
    for (const enemy of enemies.list) {
      if (!enemy.alive) continue;
      this.#chestOf(enemy);
      const x = _chest.x - origin.x, y = _chest.y - origin.y, z = _chest.z - origin.z;
      const flat = Math.hypot(x, z), distance = Math.hypot(flat, y);
      if (distance > ASSIST.range || flat < 0.5) continue;
      const zone = clamp(Math.atan(ASSIST.size / distance), ASSIST.minAngle, ASSIST.maxAngle);
      const miss = Math.hypot(turn(player.yaw, Math.atan2(-x, -z)), Math.atan2(y, flat) - player.pitch);
      const near = 1 - miss / zone;
      if (near > closeness) { best = enemy; closeness = near; dx = x; dz = z; }
    }
    if (!best || !this.#sees(best, dt)) return;
    this.slow = 1 - ASSIST.slowdown * closeness;
    const active = input.move.x || input.move.y || input.look.yaw || input.look.pitch;
    if (!active) return;
    // How fast the direction to the target turns, from the motion of both sides.
    const vx = (best.velocity?.x ?? 0) - player.velocity.x, vz = (best.velocity?.z ?? 0) - player.velocity.z;
    this.yaw = ((vx * dz - dx * vz) / (dx * dx + dz * dz)) * ASSIST.follow * closeness * dt;
  }

  #chestOf(enemy) {
    _chest.copy(enemy.position);
    _chest.y += (enemy.head ? enemy.head.y - enemy.position.y : 1.65) * ASSIST.chest;
  }

  /** Never reveal a soldier behind a wall or in smoke. The check is a raycast, so it runs a few times per second. */
  #sees(enemy, dt) {
    this.#sightAge += dt;
    if (enemy !== this.#target || this.#sightAge > ASSIST.sightEvery) {
      this.#target = enemy; this.#sightAge = 0;
      this.#chestOf(enemy);
      this.#visible = (this.ctx.world?.lineOfSight?.(this.player.eye, _chest) ?? true) && !this.ctx.weapons?.smokeBetween?.(this.player.eye, _chest);
    }
    return this.#visible;
  }
}
