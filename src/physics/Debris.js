/**
 * A fixed pool of tiny rigid bodies for chips, casings and dropped magazines.
 *
 *   const item = ctx.physics.debris.spawn({ position, velocity, spin, size: 0.02, life: 6, surface, onBounce });
 *   item.position, item.quaternion    // interpolated each frame, read them in `update`
 *   item.active                       // false once its life is over or the slot was reused
 *
 * They collide with static geometry only. When all slots are busy the oldest is reused, so there
 * is never more than CAPACITY of them. Particles are still better for anything smaller than 1 cm.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { groups } from './materials.js';

const CAPACITY = 48;
const PARKED = { x: 0, y: -500, z: 0 };
const offset = new THREE.Vector3();
const ZERO = { x: 0, y: 0, z: 0 };

export class DebrisPool {
  constructor(physics) {
    this.physics = physics;
    this.items = [];
    this.count = 0;
  }

  /** @returns the pool slot, or null when the position is not finite. */
  spawn({ position, velocity = ZERO, spin = ZERO, quaternion = null, size = 0.02, life = 6, surface = 'metal', onBounce = null }) {
    if (!Number.isFinite(position.x + position.y + position.z)) return null;
    const item = this.items.length < CAPACITY ? this.#create() : this.#oldest();
    const { body } = item;
    item.collider.setHalfExtents({ x: size / 2, y: size / 2, z: size });
    body.setEnabled(true);
    body.setTranslation(position, true);
    if (quaternion) body.setRotation(quaternion, true);
    body.setLinvel(velocity, true);
    body.setAngvel(spin, true);
    item.previous.copy(position); item.current.copy(position); item.position.copy(position);
    body.rotation(item.turn); item.previousTurn.copy(item.turn); item.quaternion.copy(item.turn);
    Object.assign(item, { active: true, age: 0, life, surface, onBounce, bounces: 0, moving: true });
    item.velocity.copy(velocity);
    return item;
  }

  #create() {
    const { RAPIER, world } = this.physics;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(PARKED.x, PARKED.y, PARKED.z)
      .setCcdEnabled(true).setAngularDamping(1.2).setLinearDamping(0.1));
    const collider = world.createCollider(RAPIER.ColliderDesc.cuboid(0.01, 0.01, 0.02).setDensity(3000)
      .setFriction(0.5).setRestitution(0.35).setCollisionGroups(groups(GROUP.DEBRIS, GROUP.STATIC)), body);
    const item = {
      body, collider, active: false, age: 0, life: 0, bounces: 0, moving: false, surface: 'metal', onBounce: null,
      position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), velocity: new THREE.Vector3(),
      previous: new THREE.Vector3(), current: new THREE.Vector3(), previousTurn: new THREE.Quaternion(), turn: new THREE.Quaternion(),
    };
    this.items.push(item);
    return item;
  }

  /** Prefer a finished slot, otherwise the one closest to the end of its life. */
  #oldest() {
    let best = this.items[0];
    for (const item of this.items) {
      if (!item.active) return item;
      if (item.life - item.age < best.life - best.age) best = item;
    }
    return best;
  }

  beforeStep() {
    for (const item of this.items) {
      if (!item.active || !item.moving) continue;
      item.previous.copy(item.current);
      item.previousTurn.copy(item.turn);
      item.body.linvel(item.velocity);
    }
  }

  afterStep(step) {
    for (const item of this.items) {
      if (!item.active) continue;
      item.age += step;
      if (item.age > item.life) {
        item.active = false;
        item.body.setEnabled(false);
        continue;
      }
      if (!item.moving) continue;
      item.moving = !item.body.isSleeping();
      item.body.translation(item.current);
      item.body.rotation(item.turn);
      if (!item.moving) { item.previous.copy(item.current); item.previousTurn.copy(item.turn); }
      item.body.linvel(offset);
      // A sudden change upwards means it hit the floor.
      if (item.onBounce && item.bounces < 4 && offset.y - item.velocity.y > 1) {
        item.bounces += 1;
        item.onBounce(item, offset.y - item.velocity.y);
      }
    }
  }

  interpolate(alpha) {
    for (const item of this.items) {
      if (!item.active) continue;
      item.position.lerpVectors(item.previous, item.current, alpha);
      item.quaternion.slerpQuaternions(item.previousTurn, item.turn, alpha);
    }
  }

  /** Switch every item off. */
  clear() {
    for (const item of this.items) { item.active = false; item.moving = false; item.body.setEnabled(false); }
  }

  blast(center, radius) {
    for (const item of this.items) {
      if (!item.active) continue;
      offset.subVectors(item.current, center);
      const distance = offset.length();
      if (distance > radius) continue;
      offset.y += 0.5;
      item.body.setLinvel(offset.setLength(9 * (1 - distance / radius)), true);
      item.moving = true;
    }
  }
}
