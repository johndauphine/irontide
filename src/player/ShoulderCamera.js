/**
 * The optional third-person view: an over-the-shoulder camera, chosen with the setting `cameraView`.
 *
 * CameraRig first places the camera at the eye, exactly as in first person. This class then slides it back over the right
 * shoulder, never through a wall. The view angles stay the same, so both views aim, turn and recoil alike.
 *
 * The eye stays the source of truth for the simulation: soldiers see the eye, and bullets start there. `aimLine` turns the
 * crosshair of the shifted camera into a shot from the eye, so the picture cannot be used to shoot from behind a corner.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { SHOULDER } from './tuning.js';

const SOLID = { mask: GROUP.STATIC | GROUP.PROP };
const { lerp, clamp } = THREE.MathUtils;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

const offset = new THREE.Vector3();
const direction = new THREE.Vector3();
const start = new THREE.Vector3();
const target = new THREE.Vector3();

export class ShoulderCamera {
  constructor(ctx) {
    this.ctx = ctx;
    /** 0 is first person, 1 is fully behind the shoulder. */
    this.amount = 0;
    this.side = 0;
    this.back = 0;
    this.fall = 0;
    this.gap = 0;
  }

  /** True while the player sees the operator from outside, and the first-person gun is hidden. */
  get shown() { return this.amount > SHOULDER.swap; }

  /** Jump to the final place, after a teleport or a new life. */
  reset() { this.amount = this.#goal(0); this.side = this.back = 0; this.fall = 0; this.snap = true; }

  /** A magnifying scope only makes sense at the eye, so the view goes there while aiming through one. */
  #goal(ads) {
    const { settings, weapons } = this.ctx;
    if (settings.get('cameraView') !== 'third') return 0;
    return weapons?.current?.definition?.scoped && ads > SHOULDER.scopeFrom ? 0 : 1;
  }

  /** Call before the camera is placed. A paused game (dt 0) switches at once, to preview the setting. */
  advance(dt, ads) {
    const goal = this.#goal(ads);
    this.amount += (goal - this.amount) * (dt > 0 ? ease(SHOULDER.rate, dt) : 1);
    if (Math.abs(goal - this.amount) < 0.002) this.amount = goal;
  }

  /**
   * Move the camera from the eye to the shoulder.
   * @param {THREE.PerspectiveCamera} camera already placed at the eye, with its final rotation
   * @param {{ads: number, alive: boolean, feet: THREE.Vector3, body: THREE.Vector3|null}} view `body` is where a dead operator lies
   */
  place(dt, camera, { ads, alive, feet, body }) {
    this.gap = 0;
    if (this.amount <= 0) return;
    const { physics } = this.ctx;
    this.fall = alive ? 0 : this.fall + (1 - this.fall) * ease(1.6, dt);
    if (this.fall > 0) camera.rotation.x = lerp(camera.rotation.x, SHOULDER.deathPitch, this.fall); // Look at the body.
    camera.updateMatrixWorld();
    const { hip, aim, radius } = SHOULDER;
    start.copy(camera.position);
    if (this.fall > 0 && body) start.lerp(target.set(body.x, feet.y + SHOULDER.deathHeight, body.z), this.fall);
    camera.position.copy(start);

    // First sideways and up, then back along the view. Each leg stops at the first solid thing.
    offset.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(lerp(hip.side, aim.side, ads) * (1 - this.fall * 0.9));
    offset.y += lerp(hip.up, aim.up, ads);
    const wide = offset.length();
    direction.copy(offset).divideScalar(wide);
    this.side = this.#leg(this.side, physics?.sphereCast?.(start, direction, radius, wide, SOLID), wide, dt);
    camera.position.addScaledVector(direction, this.side * this.amount);

    const far = lerp(hip.back, aim.back, ads) + this.fall * SHOULDER.deathBack;
    target.copy(start).addScaledVector(direction, this.side);
    direction.setFromMatrixColumn(camera.matrixWorld, 2);
    this.back = this.#leg(this.back, physics?.sphereCast?.(target, direction, radius, far, SOLID), far, dt);
    camera.position.addScaledVector(direction, this.back * this.amount);
    this.snap = false;
    this.gap = camera.position.distanceTo(start);
  }

  /** Length of one leg: shortened at once by an obstacle, and let out smoothly when the way is free again. */
  #leg(length, hit, full, dt) {
    const free = hit ? clamp(hit.distance - 0.02, 0, full) : full;
    if (this.snap || dt <= 0 || free < length) return free;
    return length + (free - length) * ease(SHOULDER.release, dt);
  }

  /**
   * The line of a shot: from the eye to whatever lies under the crosshair.
   * @param {THREE.Vector3} origin is set to the eye
   * @param {THREE.Vector3} heading is set to the direction of the shot
   * @returns {number} distance from the eye to the thing under the crosshair
   */
  aimLine(eye, origin, heading) {
    const { camera, physics } = this.ctx;
    direction.set(0, 0, -1).transformDirection(camera.matrixWorld);
    origin.copy(eye);
    // Look for the target from beside the operator on, so that nothing between the camera and the operator counts.
    start.setFromMatrixPosition(camera.matrixWorld);
    start.addScaledVector(direction, Math.max(0, target.subVectors(eye, start).dot(direction)));
    const hit = physics?.raycast?.(start, direction, SHOULDER.range);
    target.copy(start).addScaledVector(direction, hit?.distance ?? SHOULDER.range);
    heading.subVectors(target, eye);
    const distance = heading.length();
    // Something touching the crosshair at arm's length would turn the shot sideways. Fire straight ahead instead.
    if (distance < SHOULDER.nearest || heading.dot(direction) < distance * 0.7) heading.copy(direction); else heading.divideScalar(distance);
    return distance;
  }
}
