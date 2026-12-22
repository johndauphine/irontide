/**
 * Capsule mover used by the player and by enemies: collide and slide with step-up, snap to ground,
 * slopes and prop pushing. Written on top of Rapier shape casts instead of Rapier's own controller,
 * because that one loses speed on steps and catches on triangle seams.
 *
 *   const body = ctx.physics.createCharacter({ radius: 0.32, height: 1.8, position, group: GROUP.ENEMY });
 *   body.move(delta, step);      // full displacement for this step, gravity included
 *   body.position                // feet, read only. Use teleport(p) to place it.
 *   body.grounded, body.groundNormal, body.groundSurface, body.hitCeiling
 *   body.velocity                // what was really achieved, so walls take speed away
 *   body.setHeight(1.2)          // false when there is no room to stand up
 *   body.dispose()
 *
 * While grounded and `delta.y <= 0`, the capsule follows slopes and stairs by itself, so a caller
 * can pass a small downward delta. Any `delta.y > 0` leaves the ground (a jump).
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { groups } from './materials.js';

const SKIN = 0.015; // Gap kept to every surface, so casts never start in contact.
const STEP_HEIGHT = 0.42;
const WALKABLE = Math.cos(THREE.MathUtils.degToRad(50));
const MAX_BUMPS = 5;
const PUSH_MASS = 40; // Props lighter than this are shoved aside without slowing the character.
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

// Scratch objects shared by all characters. The simulation is single threaded.
const from = new THREE.Vector3();
const cast = new THREE.Vector3();
const remaining = new THREE.Vector3();
const normal = new THREE.Vector3();
const crease = new THREE.Vector3();
const push = new THREE.Vector3();
const start = new THREE.Vector3();
const probe = new THREE.Vector3();
const beforeStep = new THREE.Vector3();
const planes = Array.from({ length: MAX_BUMPS }, () => new THREE.Vector3());
/** Result of the last #sweep. */
const contact = { distance: 0, normal: new THREE.Vector3(), point: new THREE.Vector3(), collider: null };

export class Character {
  #physics; #body; #collider; #shape; #filter; #predicate;

  constructor(physics, { radius = 0.32, height = 1.8, position = new THREE.Vector3(), group = GROUP.PLAYER, stepHeight = STEP_HEIGHT, owner = null } = {}) {
    const { RAPIER, world } = physics;
    this.#physics = physics;
    this.radius = radius;
    this.height = height;
    this.stepHeight = stepHeight;
    this.position = new THREE.Vector3().copy(position);
    this.velocity = new THREE.Vector3();
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.groundSurface = 'concrete';
    this.groundBody = null;
    this.grounded = false;
    this.hitCeiling = false;
    /** Set false for movement that must ignore the ground, such as ladders. */
    this.snap = true;
    this.#shape = new RAPIER.Capsule(height / 2 - radius, radius);
    this.#body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(position.x, position.y + height / 2, position.z));
    const solid = GROUP.STATIC | GROUP.PROP | GROUP.PLAYER | GROUP.ENEMY;
    this.#collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(height / 2 - radius, radius).setCollisionGroups(groups(group, solid | GROUP.TRIGGER)).setFriction(0.2), this.#body);
    this.#filter = groups(0xffff, solid);
    physics.registerCollider(this.#collider, { kind: group === GROUP.PLAYER ? 'player' : 'enemy', ref: owner ?? this, surface: 'flesh', body: this.#body });
    // Sensors and dead enemies must not block. Their colliders report as sensors or are disabled.
    this.#predicate = (collider) => !collider.isSensor();
  }

  /** The collider, to pass as `exclude` in raycasts. */
  get collider() { return this.#collider; }

  /** Place the character without sweeping. */
  teleport(position) {
    this.position.copy(position);
    this.velocity.set(0, 0, 0);
    this.grounded = false;
    this.#body.setTranslation({ x: position.x, y: position.y + this.height / 2, z: position.z }, true);
    this.#physics.touch();
  }

  /** Change the height with the feet in place. @returns {boolean} false when there is no room. */
  setHeight(height) {
    if (height === this.height) return true;
    if (height > this.height && !this.fits(this.position, height)) return false;
    this.height = height;
    this.#shape = new this.#physics.RAPIER.Capsule(height / 2 - this.radius, this.radius);
    this.#collider.setHalfHeight(height / 2 - this.radius);
    this.#syncBody();
    return true;
  }

  /** True when a capsule of `height` with its feet at `position` touches nothing. */
  fits(position, height = this.height) {
    const { RAPIER, world } = this.#physics;
    this.#physics.refresh();
    const radius = this.radius - 0.02;
    const lift = SKIN + 0.03;
    const shape = new RAPIER.Capsule(Math.max(height / 2 - this.radius, 0.01), radius);
    from.set(position.x, position.y + height / 2 + lift, position.z);
    return !world.intersectionWithShape(from, IDENTITY, shape, undefined, this.#filter, this.#collider, undefined, this.#predicate);
  }

  setEnabled(enabled) { this.#collider.setEnabled(enabled); }

  dispose() {
    this.#physics.forgetCollider(this.#collider);
    this.#physics.world.removeRigidBody(this.#body);
  }

  /** Move by `delta` metres during `step` seconds. */
  move(delta, step) {
    this.#physics.refresh();
    const { position } = this;
    const wasGrounded = this.grounded && this.snap;
    const climbing = delta.y > 0;
    this.hitCeiling = false;
    this.#separate();
    start.copy(position);
    remaining.copy(delta);
    const followGround = wasGrounded && !climbing;
    if (followGround) remaining.y = 0;
    const lost = this.#slide(followGround, delta, step);
    if (this.snap && !climbing) this.#findGround(followGround ? this.stepHeight + 0.05 : 0.02, followGround);
    else { this.grounded = false; this.groundBody = null; }
    // Horizontal speed that survived. Light props do not count as walls.
    this.velocity.subVectors(position, start).divideScalar(step);
    if (!lost) { this.velocity.x = delta.x / step; this.velocity.z = delta.z / step; }
    this.#syncBody();
  }

  /** Consume `remaining`, sliding along what it meets. @returns {boolean} true if a wall took motion. */
  #slide(followGround, delta, step) {
    const { position } = this;
    let count = 0;
    let lost = false;
    if (followGround) this.#alongGround(this.groundNormal);
    for (let bump = 0; bump < MAX_BUMPS; bump += 1) {
      const length = remaining.length();
      if (length < 1e-5) break;
      const hit = this.#sweep(remaining, length);
      const travel = hit ? contact.distance : length;
      position.addScaledVector(remaining, travel / length);
      if (!hit) break;
      remaining.multiplyScalar(1 - travel / length);
      const light = this.#pushProp(delta, step);
      normal.copy(contact.normal);
      if (normal.y < -0.3 && delta.y > 0) this.hitCeiling = true;

      if (followGround && normal.y >= WALKABLE) { this.#alongGround(normal); continue; }
      if (normal.y < WALKABLE && (followGround || delta.y <= 0) && this.#stepUp()) {
        remaining.y = 0;
        followGround = true;
        count = 0;
        continue;
      }
      // On the ground a steep face acts as a vertical wall: running into it must not lift the feet.
      if (followGround) {
        normal.y = 0;
        if (normal.lengthSq() < 1e-6) break;
        normal.normalize();
        remaining.y = 0;
      }
      if (!light && normal.y < WALKABLE) lost = true;
      planes[count].copy(normal);
      count += 1;
      if (!this.#clip(count, followGround)) break;
    }
    return lost;
  }

  /** Tilt `remaining` along a walkable plane while keeping its horizontal length. */
  #alongGround(plane) {
    if (plane.y < WALKABLE) { remaining.y = 0; return; }
    remaining.y = -(plane.x * remaining.x + plane.z * remaining.z) / plane.y;
  }

  /** Clip `remaining` against the planes met so far. @returns {boolean} false when nothing is left. */
  #clip(count, flat) {
    for (let i = 0; i < count; i += 1) {
      const into = remaining.dot(planes[i]);
      if (into >= 0) continue;
      crease.copy(remaining).addScaledVector(planes[i], -into);
      let blocked = false;
      for (let j = 0; j < count && !blocked; j += 1) blocked = j !== i && crease.dot(planes[j]) < -1e-6;
      if (!blocked) { remaining.copy(crease); return true; }
    }
    // Wedged between two planes: only the direction of their crease is free.
    if (count < 2 || flat) return !this.#blockedByAny(count);
    if (count > 2) return false;
    crease.crossVectors(planes[0], planes[1]);
    if (crease.lengthSq() < 1e-6) return false;
    crease.normalize();
    remaining.copy(crease.multiplyScalar(crease.dot(remaining)));
    return true;
  }

  #blockedByAny(count) {
    for (let i = 0; i < count; i += 1) if (remaining.dot(planes[i]) < -1e-6) return true;
    return false;
  }

  /** Cast the capsule along `motion`. Fills `contact`. The distance already leaves the skin. */
  #sweep(motion, length) {
    const { world } = this.#physics;
    from.set(this.position.x, this.position.y + this.height / 2, this.position.z);
    cast.copy(motion).divideScalar(length);
    const reach = length + SKIN * 4;
    const hit = world.castShape(from, IDENTITY, cast, this.#shape, 0, reach, false, undefined, this.#filter, this.#collider, undefined, this.#predicate);
    if (!hit) return false;
    contact.normal.copy(hit.normal1);
    const size = contact.normal.length();
    if (size < 0.5) return false;
    contact.normal.divideScalar(size);
    const approach = -contact.normal.dot(cast);
    if (approach < 1e-3) return false; // Grazing or leaving: not an obstacle.
    // Stop where the gap along the normal equals the skin.
    const distance = hit.time_of_impact - Math.min(SKIN / approach, SKIN * 4);
    if (distance >= length) return false;
    contact.distance = Math.max(distance, 0);
    contact.point.copy(hit.witness1);
    contact.collider = hit.collider;
    return true;
  }

  /** Real height of a walkable face just behind the last contact, or null. Rounded capsule normals lie at edges. */
  #faceBehindContact(above, below) {
    probe.set(contact.point.x - this.position.x, 0, contact.point.z - this.position.z);
    if (probe.lengthSq() < 1e-6) probe.set(-contact.normal.x, 0, -contact.normal.z);
    if (probe.lengthSq() < 1e-6) return null;
    probe.normalize().multiplyScalar(0.04);
    from.set(contact.point.x + probe.x, this.position.y + above, contact.point.z + probe.z);
    const face = this.#physics.groundRay(from, above + below, this.#filter, this.#collider);
    return face && face.normal.y >= WALKABLE && face.distance > 1e-3 ? this.position.y + above - face.distance : null;
  }

  /** Try to climb the obstacle in `contact`. Moves the capsule and consumes `remaining` on success. */
  #stepUp() {
    const height = this.#faceBehindContact(this.stepHeight + 0.02, -0.01);
    if (height === null) return false;
    const { position } = this;
    beforeStep.copy(position);
    const wanted = Math.hypot(remaining.x, remaining.z);
    if (wanted < 1e-5) return false;
    // Up, forward, down.
    push.set(0, height - position.y + SKIN * 2, 0);
    const rise = this.#sweep(push, push.y) ? contact.distance : push.y;
    position.y += rise;
    push.set(remaining.x, 0, remaining.z);
    const forward = this.#sweep(push, wanted) ? contact.distance : wanted;
    if (forward < Math.min(wanted * 0.2, 0.004)) { position.copy(beforeStep); return false; }
    position.addScaledVector(push, forward / wanted);
    push.set(0, -rise, 0);
    position.y -= this.#sweep(push, rise) ? contact.distance : rise;
    if (position.y < beforeStep.y - 0.01) { position.copy(beforeStep); return false; }
    remaining.multiplyScalar(Math.max(0, 1 - forward / wanted));
    return true;
  }

  /** Look for ground within `reach` below. `snap` also moves down onto it. */
  #findGround(reach, snap) {
    const { position } = this;
    this.grounded = false;
    this.groundBody = null;
    push.set(0, -1, 0).multiplyScalar(reach + SKIN);
    if (!this.#sweep(push, reach + SKIN)) return;
    let walkable = contact.normal.y >= WALKABLE;
    this.groundNormal.copy(contact.normal);
    if (!walkable) {
      const { x, y, z } = contact.point;
      const drop = contact.distance;
      // An edge gives a slanted normal although the face behind it is flat.
      const face = this.#faceBehindContact(this.stepHeight, reach + 0.1);
      walkable = face !== null && Math.abs(face - y) < 0.06 && contact.normal.y > 0.25;
      if (!walkable) return;
      contact.point.set(x, y, z);
      contact.distance = drop;
      this.groundNormal.set(0, 1, 0);
    }
    if (snap || contact.distance < 0.02) position.y -= contact.distance;
    else return;
    this.grounded = true;
    const record = this.#physics.recordOf(contact.collider);
    this.groundBody = record?.kind === 'prop' ? record.body : null;
    this.groundSurface = record?.surface ?? 'concrete';
  }

  /** Shove a dynamic body out of the way. @returns {boolean} true if it is too light to be a wall. */
  #pushProp(delta, step) {
    const body = contact.collider?.parent();
    if (!body?.isDynamic()) return false;
    const mass = body.mass();
    push.set(-contact.normal.x, 0, -contact.normal.z);
    if (push.lengthSq() < 0.04) return false; // Standing on it.
    push.normalize();
    const speed = (delta.x * push.x + delta.z * push.z) / step;
    body.linvel(probe);
    const along = probe.x * push.x + probe.z * push.z;
    const gain = Math.min(speed * 1.05 - along, 5);
    if (gain > 0) {
      const strength = Math.min(1, PUSH_MASS / mass);
      push.multiplyScalar(gain * mass * strength * strength);
      push.y = Math.min(mass, PUSH_MASS) * gain * 0.05; // A little lift breaks static friction.
      body.applyImpulseAtPoint(push, contact.point, true);
    }
    return mass <= PUSH_MASS;
  }

  /** Push the capsule out of anything it overlaps, for example a prop that rolled into it. */
  #separate() {
    const { world } = this.#physics;
    const { position } = this;
    from.set(position.x, position.y + this.height / 2, position.z);
    for (let pass = 0; pass < 4; pass += 1) {
      const collider = world.intersectionWithShape(from, IDENTITY, this.#shape, undefined, this.#filter, this.#collider, undefined, this.#predicate);
      if (!collider) return;
      const overlap = collider.contactShape(this.#shape, from, IDENTITY, 0.01);
      if (!overlap || overlap.distance > 0) return;
      push.copy(overlap.normal1);
      // Characters separate sideways, so nobody is lifted onto a head or pressed into the floor.
      if (collider.parent()?.isKinematic()) {
        push.y = 0;
        if (push.lengthSq() < 1e-4) push.set(1, 0, 0);
        push.normalize();
      }
      from.addScaledVector(push, Math.min(-overlap.distance + SKIN * 0.5, 0.25));
      position.set(from.x, from.y - this.height / 2, from.z);
    }
  }

  #syncBody() {
    from.set(this.position.x, this.position.y + this.height / 2, this.position.z);
    this.#body.setNextKinematicTranslation(from);
  }
}
