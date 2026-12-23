/**
 * Collision and rigid bodies, built on Rapier.
 *
 * Raycasts:   raycast(origin, direction, maxDistance, { mask, exclude }) -> hit or null
 *   `mask` is a sum of GROUP bits (default STATIC | PROP | ENEMY; add PLAYER to hit the player).
 *   `exclude` is a mesh, body, character, ragdoll or collider, or an array of them.
 *   Hits come from a ring of 256 reused objects: read them in the same frame, or copy them.
 *   For `static` and `prop`, `ref` is the mesh. For enemies, see `ctx.enemies.raycast`.
 * Statics:    addStatic(object, surface) takes a Mesh, InstancedMesh or a group of them. `surface`
 *   falls back to `userData.surface`. An array gives one surface per geometry group.
 * Props:      addProp(mesh, { shape, mass, surface, friction, restitution, velocity, spin, awake, ccd, mask,
 *   instance }) -> Rapier body. `instance` moves one instance of an InstancedMesh.
 *   A prop starts asleep, exactly where it was placed, until something touches it. removeProp(mesh).
 * Explosions: explode(center, radius, impulse) pushes props, ragdolls and debris. `impulse` is the
 *   speed in m/s that a 30 kg crate gets at the centre: 8 is a light charge, 14 a grenade, 20 a big one.
 *   blastExposure(center, target) -> 0..1 says how much of a blast reaches a point, for damage.
 * New run:    clearDebris() empties the debris pool and puts every prop back in its first place.
 * Others:     sphereCast, createCharacter (Character.js), createRagdoll and createHumanoidRagdoll
 *   (Ragdoll.js), debris (Debris.js).
 * Emits `prop:impact {position, surface, speed, mass, mesh}`.
 */
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createLogger } from '../core/logger.js';
import { FIXED_STEP, GRAVITY, GROUP } from '../shared/constants.js';
import { Character } from './Character.js';
import { DebrisPool } from './Debris.js';
import { groups, materialOf, RAGDOLL_BIT } from './materials.js';
import { createHumanoidRagdoll, Ragdoll } from './Ragdoll.js';
import { propDesc, staticDesc } from './shapes.js';

const log = createLogger('physics');
const DEFAULT_MASK = GROUP.STATIC | GROUP.PROP | GROUP.ENEMY;
const HIT_RING = 256;
const IMPACT_SPEED = 0.9; // Softer contacts make no sound.
const IMPACT_INTERVAL = 0.09;
const MAX_BLAST_SPEED = 13;
const BLAST_REFERENCE_MASS = 30;
const MAX_BLAST_INPUT = 30;
const MAX_BULLET_SPEED = 5;
const KILL_HEIGHT = -40;
const ZERO = { x: 0, y: 0, z: 0 };
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

const point = new THREE.Vector3();
const toTarget = new THREE.Vector3();
const speedBefore = new THREE.Vector3();
const spin = new THREE.Vector3();
const worldPosition = new THREE.Vector3();
const worldQuaternion = new THREE.Quaternion();
const worldScale = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const parentInverse = new THREE.Matrix4();
const instanceMatrix = new THREE.Matrix4();

export default class PhysicsSystem {
  #records = new Map(); // Collider handle -> {kind, ref, surface, body, ...}
  #props = [];
  #ragdolls = new Set();
  #hits = Array.from({ length: HIT_RING }, () => ({
    point: new THREE.Vector3(), normal: new THREE.Vector3(), direction: new THREE.Vector3(),
    distance: 0, surface: 'concrete', kind: 'static', ref: null, bone: null, body: null,
  }));
  #nextHit = 0;
  #dirty = true;
  #time = 0;
  #excluded = null;

  constructor(ctx) {
    this.ctx = ctx;
    this.RAPIER = RAPIER;
    this.world = null;
    this.impactEvent = { position: new THREE.Vector3(), surface: 'metal', speed: 0, mass: 1, mesh: null };
  }

  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
    this.world.timestep = FIXED_STEP;
    this.queue = new RAPIER.EventQueue(true);
    this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    this.probe = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    this.probeHit = { distance: 0, normal: new THREE.Vector3(), surface: 'concrete', collider: null };
    this.debris = new DebrisPool(this);
  }

  // ---------------------------------------------------------------- bodies and colliders

  /** Remember what a collider belongs to. */
  registerCollider(collider, record) { this.#records.set(collider.handle, record); this.#dirty = true; return record; }
  forgetCollider(collider) { this.#records.delete(collider.handle); this.#dirty = true; }
  recordOf(collider) { return this.#records.get(collider.handle); }

  /** Queries only see bodies after a step. Call after placing something by hand. */
  touch() { this.#dirty = true; }

  /** Make new colliders visible to queries, with a step of zero seconds. */
  refresh() {
    if (!this.#dirty) return;
    this.#dirty = false;
    this.world.timestep = 0;
    this.world.step();
    this.world.timestep = FIXED_STEP;
  }

  /** Add level geometry that never moves. @returns the colliders, for `removeStatic`. */
  addStatic(object, surface) {
    const colliders = [];
    object.updateWorldMatrix(true, true);
    object.traverse((mesh) => {
      if (!mesh.geometry?.attributes.position) return;
      const own = surface ?? mesh.userData.surface ?? 'concrete';
      for (let i = 0; i < (mesh.isInstancedMesh ? mesh.count : 1); i += 1) {
        matrix.copy(mesh.matrixWorld);
        if (mesh.isInstancedMesh) { mesh.getMatrixAt(i, instanceMatrix); matrix.multiply(instanceMatrix); }
        colliders.push(this.#addStaticMesh(mesh, own));
      }
    });
    return colliders;
  }

  #addStaticMesh(mesh, surface) {
    const perGroup = Array.isArray(surface);
    const material = materialOf(perGroup ? surface[0] : surface);
    const desc = staticDesc(RAPIER, mesh.geometry, matrix)
      .setFriction(material.friction).setRestitution(material.restitution)
      .setCollisionGroups(groups(GROUP.STATIC, 0xffff));
    const collider = this.world.createCollider(desc);
    this.registerCollider(collider, { kind: 'static', ref: mesh, body: null, surface: perGroup ? surface[0] : surface, perGroup: perGroup ? surface : null });
    return collider;
  }

  removeStatic(colliders) {
    for (const collider of colliders) { this.forgetCollider(collider); this.world.removeCollider(collider, true); }
  }

  /** Turn a mesh into a dynamic prop. The mesh must already be placed. @returns the Rapier body. */
  addProp(mesh, options = {}) {
    const { shape = 'box', surface = mesh.userData.surface ?? 'wood', instance = -1, awake = false, ccd = false, velocity, spin: angular } = options;
    const material = materialOf(surface);
    mesh.updateWorldMatrix(true, false);
    matrix.copy(mesh.matrixWorld);
    if (instance >= 0) { mesh.getMatrixAt(instance, instanceMatrix); matrix.multiply(instanceMatrix); }
    matrix.decompose(worldPosition, worldQuaternion, worldScale);
    const { desc, volume } = propDesc(RAPIER, mesh, shape, worldScale);
    const mass = options.mass ?? THREE.MathUtils.clamp(volume * material.density, 0.05, 900);
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(worldPosition.x, worldPosition.y, worldPosition.z).setRotation(worldQuaternion)
      .setLinearDamping(0.05).setAngularDamping(shape === 'box' || shape === 'hull' ? 0.25 : 0.7)
      .setCcdEnabled(ccd || mass < 3).setSleeping(!awake && !velocity));
    const collider = this.world.createCollider(desc.setMass(mass)
      .setFriction(options.friction ?? material.friction).setRestitution(options.restitution ?? material.restitution)
      .setCollisionGroups(groups(GROUP.PROP, options.mask ?? 0xffff)).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), body);
    if (velocity) body.setLinvel(velocity, true);
    if (angular) body.setAngvel(angular, true);
    const prop = {
      kind: 'prop', ref: mesh, surface, body, collider, mass, instance, scale: worldScale.clone(), lastImpact: -1,
      previous: worldPosition.clone(), current: worldPosition.clone(), velocity: new THREE.Vector3(),
      previousTurn: worldQuaternion.clone(), turn: worldQuaternion.clone(), moving: true,
      home: worldPosition.clone(), homeTurn: worldQuaternion.clone(),
    };
    this.registerCollider(collider, prop);
    this.#props.push(prop);
    return body;
  }

  /** Stop simulating a prop. The mesh stays in the scene. Pass its body or its mesh. */
  removeProp(target) {
    const index = this.#props.findIndex((prop) => prop.ref === target || prop.body === target);
    if (index < 0) return false;
    const [prop] = this.#props.splice(index, 1);
    this.forgetCollider(prop.collider);
    this.world.removeRigidBody(prop.body);
    return true;
  }

  /** Forget the traces of a run: empties the debris pool and puts all props back, asleep. */
  clearDebris() {
    this.debris.clear();
    for (const prop of this.#props) {
      prop.body.setTranslation(prop.home, false); prop.body.setRotation(prop.homeTurn, false);
      prop.body.setLinvel(ZERO, false); prop.body.setAngvel(ZERO, false);
      prop.body.sleep();
      prop.previous.copy(prop.home); prop.current.copy(prop.home);
      prop.previousTurn.copy(prop.homeTurn); prop.turn.copy(prop.homeTurn);
      prop.moving = false;
      this.#place(prop, 1);
    }
    this.touch();
  }

  createCharacter(options) { return new Character(this, options); }

  /** See Ragdoll.js for the description. */
  createRagdoll(description) {
    const ragdoll = new Ragdoll(this, description);
    this.#ragdolls.add(ragdoll);
    return ragdoll;
  }

  /** Build a ragdoll straight from the bones of a human skeleton. See Ragdoll.js. */
  createHumanoidRagdoll(bones, options) { return createHumanoidRagdoll(this, bones, options); }

  /** Called by Ragdoll.dispose. */
  dropRagdoll(ragdoll) { this.#ragdolls.delete(ragdoll); }

  // ---------------------------------------------------------------- queries

  raycast(origin, direction, maxDistance = 200, { mask = DEFAULT_MASK, exclude = null } = {}) {
    this.refresh();
    let best = null;
    // Enemy capsules are only for movement. Bullets use the enemies' own hit boxes.
    let bodies = mask & ~GROUP.ENEMY;
    if (mask & GROUP.PROP) bodies |= RAGDOLL_BIT;
    if (bodies) {
      copyInto(this.ray.origin, origin);
      copyInto(this.ray.dir, direction);
      this.#excluded = exclude;
      const found = this.world.castRayAndGetNormal(this.ray, maxDistance, true, undefined, groups(0xffff, bodies),
        undefined, undefined, exclude ? this.#keep : undefined);
      if (found) best = this.#fillHit(found, origin, direction);
    }
    if (mask & GROUP.ENEMY) {
      const enemy = this.ctx.enemies?.raycast?.(origin, direction, best ? best.distance : maxDistance, exclude);
      if (enemy && (!best || enemy.distance < best.distance) && !(exclude && matches(exclude, enemy.ref))) {
        enemy.direction ??= new THREE.Vector3();
        enemy.direction.copy(direction);
        return enemy;
      }
    }
    return best;
  }

  #keep = (collider) => {
    const record = this.#records.get(collider.handle);
    const excluded = this.#excluded;
    return !(matches(excluded, collider) || (record && (matches(excluded, record.ref) || matches(excluded, record.body) || matches(excluded, record.owner))));
  };

  #fillHit(found, origin, direction) {
    const record = this.#records.get(found.collider.handle);
    const hit = this.#hits[this.#nextHit];
    this.#nextHit = (this.#nextHit + 1) % HIT_RING;
    hit.distance = found.timeOfImpact;
    hit.direction.copy(direction);
    hit.point.copy(origin).addScaledVector(direction, hit.distance);
    hit.normal.copy(found.normal);
    // A ray that starts inside a solid has no normal, and triangles can face away from the ray.
    if (hit.normal.lengthSq() < 0.25) hit.normal.copy(direction).negate();
    else if (hit.normal.dot(direction) > 0) hit.normal.negate();
    hit.kind = record?.kind ?? 'static';
    hit.ref = record?.ref ?? null;
    hit.bone = record?.bone ?? null;
    hit.body = record?.body ?? null;
    hit.surface = record?.perGroup ? groupSurface(record, found.featureId) : record?.surface ?? 'concrete';
    return hit;
  }

  /** Downward ray for characters. Returns one shared object, or null. */
  groundRay(origin, length, filter, exclude) {
    copyInto(this.probe.origin, origin);
    const found = this.world.castRayAndGetNormal(this.probe, length, true, undefined, filter, exclude);
    if (!found) return null;
    this.probeHit.distance = found.timeOfImpact;
    this.probeHit.normal.copy(found.normal);
    this.probeHit.collider = found.collider;
    this.probeHit.surface = this.surfaceOf(found);
    return this.probeHit;
  }

  /** Surface under a raw Rapier ray hit. */
  surfaceOf(found) {
    const record = this.#records.get(found.collider.handle);
    return record?.perGroup ? groupSurface(record, found.featureId) : record?.surface ?? 'concrete';
  }

  /** Sweep a sphere through statics and props. @returns {{point, normal, distance, surface, kind, ref}|null} */
  sphereCast(origin, direction, radius, maxDistance, { mask = GROUP.STATIC | GROUP.PROP, exclude = null } = {}) {
    this.refresh();
    this.#excluded = exclude;
    const found = this.world.castShape(origin, IDENTITY, direction, new RAPIER.Ball(radius), 0, maxDistance, false, undefined,
      groups(0xffff, mask), undefined, undefined, exclude ? this.#keep : undefined);
    if (!found) return null;
    const record = this.#records.get(found.collider.handle);
    const hit = this.#hits[this.#nextHit];
    this.#nextHit = (this.#nextHit + 1) % HIT_RING;
    hit.distance = found.time_of_impact;
    hit.point.copy(found.witness1);
    hit.normal.copy(found.normal1);
    hit.direction.copy(direction);
    Object.assign(hit, { kind: record?.kind ?? 'static', ref: record?.ref ?? null, bone: null, body: record?.body ?? null, surface: record?.surface ?? 'concrete' });
    return hit;
  }

  /** True when no static geometry lies between two points. */
  clear(a, b) {
    toTarget.subVectors(b, a);
    const length = toTarget.length();
    if (length < 1e-3) return true;
    this.refresh();
    copyInto(this.ray.origin, a);
    copyInto(this.ray.dir, toTarget.divideScalar(length));
    return !this.world.castRay(this.ray, length - 0.02, true, undefined, groups(0xffff, GROUP.STATIC));
  }

  // ---------------------------------------------------------------- forces

  /**
   * Push what a raycast hit.
   * @param {object} hit result of `raycast`
   * @param {number|THREE.Vector3} impulse N s along the ray, or a vector
   */
  applyImpulse(hit, impulse) {
    const body = hit?.body ?? null;
    if (!body?.isValid() || !body.isDynamic()) return;
    if (typeof impulse === 'number') point.copy(hit.direction).multiplyScalar(impulse);
    else point.copy(impulse);
    this.#push(body, point, hit.point, MAX_BULLET_SPEED);
  }

  /** Impulse at a point, with the speed change of the body limited so that light things stay sane. */
  #push(body, impulse, at, maxSpeed) {
    const limit = body.mass() * maxSpeed;
    if (impulse.lengthSq() > limit * limit) impulse.setLength(limit);
    body.applyImpulseAtPoint(impulse, at, true);
    spin.copy(body.angvel());
    if (spin.lengthSq() > 400) body.setAngvel(spin.setLength(20), true);
  }

  /** How much of a blast at `center` reaches `target`: 1 in the open, less behind cover. */
  blastExposure(center, target) {
    // Look from slightly above the floor, or the ground itself would shield everything.
    worldPosition.copy(center).y += 0.25;
    if (this.clear(worldPosition, target)) return 1;
    worldPosition.y += 0.6;
    return this.clear(worldPosition, target) ? 0.6 : 0.08;
  }

  explode(center, radius, impulse) {
    const strength = Math.min(impulse, MAX_BLAST_INPUT) * BLAST_REFERENCE_MASS;
    for (const prop of this.#props) this.#blast(prop.body, center, radius, strength);
    // A body is caught as a whole, so each part gets a share by its mass.
    for (const ragdoll of this.#ragdolls) for (const part of ragdoll.parts) this.#blast(part.body, center, radius, strength * part.mass / BLAST_REFERENCE_MASS * 0.7);
    this.debris.blast(center, radius);
  }

  #blast(body, center, radius, impulse) {
    point.copy(body.worldCom());
    const distance = point.distanceTo(center);
    if (distance > radius) return;
    const exposure = this.blastExposure(center, point);
    const strength = impulse * exposure * (1 - distance / radius) ** 1.4;
    // Rapier inertia turns an off-centre push into spin: hit the lower side that faces the blast.
    toTarget.subVectors(point, center);
    toTarget.y += 0.35 * radius * 0.5;
    toTarget.normalize();
    speedBefore.copy(point).addScaledVector(toTarget, -0.12);
    speedBefore.y -= 0.06;
    this.#push(body, toTarget.multiplyScalar(strength), speedBefore, MAX_BLAST_SPEED);
  }

  // ---------------------------------------------------------------- stepping

  fixedUpdate(step) {
    if (!this.world) return;
    this.#time += step;
    for (const prop of this.#props) {
      if (!prop.moving && prop.body.isSleeping()) continue;
      prop.previous.copy(prop.current);
      prop.previousTurn.copy(prop.turn);
      prop.body.linvel(prop.velocity);
    }
    for (const ragdoll of this.#ragdolls) ragdoll.beforeStep(step);
    this.debris.beforeStep(step);
    this.world.step(this.queue);
    this.#dirty = false;
    let lost = null;
    for (const prop of this.#props) {
      const asleep = prop.body.isSleeping();
      if (!prop.moving && asleep) continue;
      prop.moving = !asleep;
      prop.body.translation(prop.current);
      prop.body.rotation(prop.turn);
      if (asleep) { prop.previous.copy(prop.current); prop.previousTurn.copy(prop.turn); this.#place(prop, 1); }
      if (prop.current.y < KILL_HEIGHT) lost = prop;
    }
    if (lost) { log.warn('prop fell out of the level', lost.ref.name); this.removeProp(lost.ref); }
    for (const ragdoll of this.#ragdolls) ragdoll.afterStep(step);
    this.debris.afterStep(step);
    this.queue.drainCollisionEvents(this.#onCollision);
  }

  #onCollision = (a, b, started) => {
    if (!started) return;
    const first = this.#records.get(a);
    const second = this.#records.get(b);
    for (const prop of [first, second]) {
      if (prop?.kind !== 'prop' || !prop.lastImpact) continue;
      if (this.#time - prop.lastImpact < IMPACT_INTERVAL) continue;
      // The change of velocity in this step is a good measure of how hard the contact was.
      speedBefore.copy(prop.body.linvel()).sub(prop.velocity);
      const speed = speedBefore.length();
      if (speed < IMPACT_SPEED) continue;
      prop.lastImpact = this.#time;
      const event = this.impactEvent;
      event.position.copy(prop.current).addScaledVector(speedBefore, -0.15 / speed);
      event.surface = prop.surface;
      event.speed = speed;
      event.mass = prop.mass;
      event.mesh = prop.ref;
      this.ctx.events.emit('prop:impact', event);
      return;
    }
  };

  /** Draw props between the last two steps. */
  update() {
    if (!this.world) return;
    const alpha = THREE.MathUtils.clamp((this.ctx.engine?.accumulator ?? FIXED_STEP) / FIXED_STEP, 0, 1);
    for (const prop of this.#props) if (prop.moving) this.#place(prop, alpha);
    for (const ragdoll of this.#ragdolls) ragdoll.interpolate(alpha);
    this.debris.interpolate(alpha);
  }

  #place(prop, alpha) {
    worldPosition.lerpVectors(prop.previous, prop.current, alpha);
    worldQuaternion.slerpQuaternions(prop.previousTurn, prop.turn, alpha);
    const mesh = prop.ref;
    const parent = prop.instance >= 0 ? mesh : mesh.parent;
    matrix.compose(worldPosition, worldQuaternion, prop.scale);
    if (parent) matrix.premultiply(parentInverse.copy(parent.matrixWorld).invert());
    if (prop.instance >= 0) { mesh.setMatrixAt(prop.instance, matrix); mesh.instanceMatrix.needsUpdate = true; return; }
    matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
    if (!mesh.matrixAutoUpdate) { mesh.updateMatrix(); mesh.matrixWorldNeedsUpdate = true; }
  }

  /** Counts for the debug overlay and tests. */
  info() { return { props: this.#props.length, awake: this.#props.filter((p) => p.moving).length, ragdolls: this.#ragdolls.size, colliders: this.#records.size }; }
}

/** Surface of the geometry group that holds a triangle. */
function groupSurface(record, triangle) {
  const index = (triangle ?? 0) * 3;
  const list = record.ref.geometry.groups;
  for (let i = 0; i < list.length; i += 1) {
    if (index >= list[i].start && index < list[i].start + list[i].count) return record.perGroup[list[i].materialIndex ?? i] ?? record.surface;
  }
  return record.surface;
}

function matches(excluded, value) {
  if (value === null || value === undefined) return false;
  if (Array.isArray(excluded)) return excluded.some((entry) => matches(entry, value));
  return excluded === value || excluded.collider === value;
}

function copyInto(target, source) { target.x = source.x; target.y = source.y; target.z = source.z; }

