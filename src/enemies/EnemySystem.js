/**
 * Enemy soldiers: spawning, pooling, thinking, bullets against them and captures.
 *
 *   ctx.enemies.spawn(position, 'rifleman')            // types are in types.js
 *   ctx.enemies.raycast(origin, direction, distance)   // hit in the contract shape, living soldiers only
 *   ctx.enemies.debugSpawn(type, position, yaw, clip)  // frozen pose for pictures, see POSES
 *   ctx.enemies.debugLineup()                          // every type in a row
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { Brain } from './Brain.js';
import { Soldier } from './Soldier.js';
import { SoldierAssets } from './SoldierAssets.js';
import { Squad } from './Squad.js';
import { raycastSoldiers } from './hitboxes.js';
import { ALIASES, GUN_HOLD, TYPES } from './types.js';

const log = createLogger('enemies');
const MAX_CORPSES = 10;
const CORPSE_SECONDS = 45;

/** Poses for debugSpawn: wishes for the rig, and a walking speed relative to the aim. */
const POSES = {
  idle: { aim: 0 }, aim: { aim: 1 }, crouch: { aim: 1, crouch: 1 }, ready: { aim: 0, crouch: 1 },
  walk: { aim: 0, move: [0, 1.4] }, advance: { aim: 1, move: [0, 1.9] }, run: { aim: 0, move: [0, 3.2] }, sprint: { aim: 0, sprint: 1, move: [0, 5.4] },
  strafeleft: { aim: 1, move: [-1.8, 0] }, straferight: { aim: 1, move: [1.8, 0] }, back: { aim: 1, move: [0, -1.6] }, crouchwalk: { aim: 1, crouch: 1, move: [0, 1.5] },
  lean: { aim: 1, lean: 1 }, leanleft: { aim: 1, lean: -1 }, reload: { aim: 1, reload: true }, fire: { aim: 1, fire: true },
};

export default class EnemySystem {
  constructor(ctx) {
    this.ctx = ctx;
    /** Living soldiers. */
    this.list = [];
    this.corpses = [];
    this.pool = {};
    this.assets = new SoldierAssets(ctx);
    this.squad = new Squad(ctx);
    this.frame = 0;
  }

  async init() {
    await this.assets.load();
    for (const [name, gun] of Object.entries(this.assets.guns)) {
      Object.assign(gun, GUN_HOLD[name]);
      if (gun.muzzleY) gun.muzzle.y = gun.muzzleY;
    }
    // One pooled soldier covers the skinned body, equipment, gun and scope programs.
    // Compile them while loading instead of on the frame the patrol first enters view.
    if (this.ctx.render?.warmUp) {
      const first = new Soldier(this.ctx, this.assets, 'marksman');
      const primer = new THREE.Group();
      first.gunMesh.material = this.assets.guns.marksman.material;
      first.gunMesh.geometry = this.assets.guns.marksman.gun;
      primer.add(first.mesh, first.gunMesh);
      await this.ctx.render.warmUp(primer);
      primer.clear();
      this.pool.marksman = [first];
    }
    this.#listen();
  }

  /** Meshes that RenderSystem.rehearse() draws once behind the loading screen. */
  understudy() { const [first] = this.pool.marksman ?? []; return first ? [first.mesh, first.gunMesh] : []; }

  /** Place a living soldier. @returns the enemy, see Soldier.js */
  spawn(position, type = 'rifleman', { yaw = null, passive = false } = {}) {
    const name = TYPES[type] ? type : ALIASES[type] ?? 'rifleman';
    const { look } = TYPES[name];
    const soldier = this.pool[look]?.pop() ?? new Soldier(this.ctx, this.assets, look);
    const target = this.ctx.player?.position;
    const facing = yaw ?? (target ? Math.atan2(position.x - target.x, position.z - target.z) : 0);
    soldier.spawn(name, position, facing);
    soldier.system = this;
    soldier.demo = passive ? {} : null;
    soldier.brain = null;
    if (!passive) {
      soldier.brain = soldier.thinker ??= new Brain(soldier, this.squad);
      soldier.brain.reset();
      // Reinforcements in a running mission know roughly where the fight is. Others patrol until they notice something.
      if (this.ctx.mode?.state === 'playing' && this.ctx.player) soldier.brain.hear(this.ctx.player.eye ?? this.ctx.player.position, 7);
    }
    this.list.push(soldier);
    return soldier;
  }

  /** Remove everything at once, for a restart. */
  clear() {
    for (const soldier of [...this.list, ...this.corpses]) this.#recycle(soldier);
    this.list.length = this.corpses.length = 0;
    this.squad.reset();
  }

  raycast(origin, direction, maxDistance = 200, exclude = null) { return raycastSoldiers(this.list, origin, direction, maxDistance, exclude); }

  #recycle(soldier) { soldier.remove(); (this.pool[soldier.look] ??= []).push(soldier); }

  update(dt) {
    if (dt <= 0) return;
    this.frame += 1;
    this.squad.update(dt);
    const eye = this.ctx.camera.position;
    // Rotate who gets first use of this frame's shared path and perception budgets.
    // At low frame rates a fixed order can starve the same soldiers indefinitely.
    const count = this.list.length;
    for (let n = 0; n < count; n += 1) {
      const i = (n + this.frame) % count;
      const soldier = this.list[i];
      if (!soldier.alive) continue;
      if (soldier.demo) this.#animateDemo(soldier, dt); else soldier.brain.update(dt);
      soldier.update(dt, soldier.position.distanceTo(eye), i, this.frame);
    }
    for (let i = this.list.length - 1; i >= 0; i -= 1) {
      const soldier = this.list[i];
      if (!soldier.alive) { this.list.splice(i, 1); this.corpses.push(soldier); }
    }
    for (let i = this.corpses.length - 1; i >= 0; i -= 1) {
      const corpse = this.corpses[i];
      corpse.update(dt, corpse.position.distanceTo(eye), i, this.frame);
      const crowded = i < this.corpses.length - MAX_CORPSES;
      if (corpse.settled && (crowded || corpse.deadFor > CORPSE_SECONDS || corpse.sinking > 0) && corpse.sink(dt)) { this.corpses.splice(i, 1); this.#recycle(corpse); }
    }
  }

  /** Ears of the soldiers, and what they do when a friend falls or a grenade lands. */
  #listen() {
    const { events } = this.ctx;
    const near = (position, radius, action) => { for (const soldier of this.list) if (soldier.alive && soldier.brain && soldier.position.distanceTo(position) < radius) action(soldier.brain, soldier); };
    events.on('weapon:fired', ({ origin, suppressed }) => { if (origin) near(origin, suppressed ? 14 : 70, (brain, soldier) => brain.hear(origin, Math.min(6, 1 + soldier.position.distanceTo(origin) * 0.08))); });
    events.on('player:step', ({ speed = 0 }) => { const { player } = this.ctx; if (player?.position && speed > 2.4) near(player.position, speed > 5 ? 13 : 7, (brain) => brain.hear(player.eye ?? player.position, 1.5)); });
    const land = ({ position, source, kind }) => { if (position && kind !== 'smoke' && !source?.isEnemy) near(position, 7, (brain) => { if (Math.random() < 0.85) brain.evade(position); }); };
    events.on('grenade:bounce', land);
    events.on('explosion', ({ position, radius = 6, damage = 120, source }) => { if (position) this.#blast(position, radius, damage, source); });
    events.on('enemy:killed', ({ enemy }) => near(enemy.position, 18, (brain, soldier) => { if (soldier.alive) this.squad.bark(brain, 'down'); }));
  }

  /** Explosions hurt soldiers that are not behind something solid. */
  #blast(position, radius, damage, source) {
    for (const soldier of [...this.list]) {
      const chest = soldier.position.clone(); chest.y += 1.1;
      const distance = chest.distanceTo(position);
      if (distance > radius) continue;
      const open = this.ctx.physics?.blastExposure?.(position, chest) ?? (this.squad.sees(position, chest) ? 1 : 0.15);
      const amount = damage * (1 - (distance / radius) ** 1.5) * open;
      if (amount < 3) continue;
      const direction = chest.clone().sub(position).normalize(); direction.y += 0.45; direction.normalize();
      soldier.hit({ damage: amount, point: chest, direction, bone: 'torso', source: source ?? 'explosion', weapon: source === 'player' ? 'grenade' : null });
    }
  }

  // ---------------------------------------------------------------- captures

  /** Spawn a soldier that holds one of the POSES forever and does not think. `position` may be an array. */
  debugSpawn(type, position, yaw = 0, clip = 'aim') {
    const place = Array.isArray(position) ? new THREE.Vector3().fromArray(position) : position.clone();
    const soldier = this.spawn(place, type, { yaw, passive: true });
    const pose = POSES[clip] ?? POSES.aim;
    if (!POSES[clip]) log.warn(`no pose named ${clip}`);
    soldier.demo = { ...pose, yaw, clock: 0 };
    const { rig } = soldier;
    rig.aimYaw = yaw; rig.wantAim = rig.aim = pose.aim; rig.wantCrouch = rig.crouch = pose.crouch ?? 0;
    rig.wantLean = rig.lean = pose.lean ?? 0; rig.wantSprint = rig.sprint = pose.sprint ?? 0;
    return soldier;
  }

  /** All types side by side, two metres apart, facing +Z. */
  debugLineup(centre = [0, 0, 0], clip = 'aim') {
    const names = Object.keys(TYPES);
    return names.map((type, i) => this.debugSpawn(type, [centre[0] + (i - (names.length - 1) / 2) * 1.6, centre[1], centre[2]], Math.PI, clip));
  }

  #animateDemo(soldier, dt) {
    const { demo, rig } = soldier;
    if (demo.clock === undefined) return;
    demo.clock += dt;
    rig.aimYaw = demo.yaw;
    if (demo.move) soldier.velocity.set(demo.move[0], 0, -demo.move[1]).applyAxisAngle(new THREE.Vector3(0, 1, 0), demo.yaw);
    if (demo.move && demo.travel !== false) soldier.position.addScaledVector(soldier.velocity, dt);
    if (demo.reload) rig.reload = (demo.clock / 2.4) % 1;
    if (demo.fire && Math.floor(demo.clock * 10) !== Math.floor((demo.clock - dt) * 10)) rig.fire();
  }
}
