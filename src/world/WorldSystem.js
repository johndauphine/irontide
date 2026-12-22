/**
 * The level "Saltworks": art, collision, navigation and gameplay data.
 *
 * tools/level_build.py makes all assets in public/assets/level. This class loads them, registers the
 * collision with the physics system and answers the questions of the other systems (see docs/CONTRACT.md).
 */
import * as THREE from 'three';
import { Collision } from './Collision.js';
import { DynamicProps } from './DynamicProps.js';
import { LevelArt } from './LevelArt.js';
import { Navigation } from './Navigation.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('world');
const vec = (a) => new THREE.Vector3().fromArray(a);

export default class WorldSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.views = {};
    this.spawns = { player: { position: new THREE.Vector3(), yaw: 0 }, enemy: [] };
    this.cover = [];
    this.objectives = [];
    /** Climbable ladders: [{bottom, top, normal}], the normal points away from the wall. */
    this.ladders = [];
    /** Fires, steam and smoke for the effects system: [{type, position, scale}]. */
    this.fxEmitters = [];
  }

  async init() {
    const data = await this.ctx.assets.json('level/level.json');
    this.bounds = data.bounds;
    this.views = data.views;
    this.spawns = { player: { position: vec(data.spawn.position), yaw: data.spawn.yaw }, enemy: data.enemy.map(vec) };
    this.cover = data.cover.map((c) => ({ position: vec(c.position), normal: vec(c.normal), high: c.high }));
    this.objectives = data.objectives.map((o) => ({ ...o, position: vec(o.position) }));
    this.ladders = (data.ladders ?? []).map((l) => ({ bottom: vec(l.bottom), top: vec(l.top), normal: vec(l.normal) }));
    this.fxEmitters = (data.emitters ?? []).map((e) => ({ ...e, position: vec(e.position) }));
    this.navigation = new Navigation(data.nav);
    this.collision = new Collision(data.collision);
    for (const { mesh, surface } of this.collision.meshes) this.ctx.physics?.addStatic?.(mesh, surface);
    this.art = new LevelArt(this.ctx);
    await this.art.load();
    this.dynamics = new DynamicProps(this.ctx, this.art);
    log.info(`nav nodes ${this.navigation.count}, cover ${this.cover.length}`);
  }

  update(dt) { this.art?.update(dt); this.dynamics?.update(dt); }

  /** Waypoints from one position to another. Empty when there is no route. */
  findPath(from, to) { return this.navigation.findPath(from, to); }

  /** True when no static geometry blocks the line. Fences and railings do not block it. */
  lineOfSight(a, b) { return this.collision.lineOfSight(a, b); }

  /** True when a soldier could stand at this position. */
  playable(position) { return this.navigation.nearest(position, 0.6) >= 0; }
}
