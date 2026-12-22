/**
 * The level "Saltworks": art, collision, navigation and gameplay data.
 *
 * tools/level_build.py makes all assets in public/assets/level. This class loads them, registers the
 * collision with the physics system and answers the questions of the other systems (see docs/CONTRACT.md).
 */
import * as THREE from 'three';
import { Collision } from './Collision.js';
import { Navigation } from './Navigation.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('world');
const COLORS = { concrete: 0x9a958c, metal: 0x5f7482, wood: 0x8a6a48, dirt: 0x7b6a52, brick: 0x8c5f4c, plaster: 0xc2ab8c, asphalt: 0x55555a };
const vec = (a) => new THREE.Vector3().fromArray(a);

export default class WorldSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.views = {};
    this.spawns = { player: { position: new THREE.Vector3(), yaw: 0 }, enemy: [] };
    this.cover = [];
    this.objectives = [];
  }

  async init() {
    const data = await this.ctx.assets.json('level/level.json');
    this.bounds = data.bounds;
    this.views = data.views;
    this.spawns = { player: { position: vec(data.spawn.position), yaw: data.spawn.yaw }, enemy: data.enemy.map(vec) };
    this.cover = data.cover.map((c) => ({ position: vec(c.position), normal: vec(c.normal), high: c.high }));
    this.objectives = data.objectives.map((o) => ({ ...o, position: vec(o.position) }));
    this.navigation = new Navigation(data.nav);
    this.collision = new Collision(data.collision);
    for (const { mesh, surface } of this.collision.meshes) this.ctx.physics?.addStatic?.(mesh, surface);
    this.#greybox();
    log.info(`nav nodes ${this.navigation.count}, cover ${this.cover.length}`);
  }

  /** Shows the collision geometry until the art is ready. */
  #greybox() {
    for (const { mesh, surface } of this.collision.meshes) {
      if (mesh.name.endsWith('*')) continue;
      const geometry = mesh.geometry.toNonIndexed(); geometry.computeVertexNormals();
      const art = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: COLORS[surface], roughness: 0.9 }));
      art.castShadow = art.receiveShadow = true;
      this.ctx.scene.add(art);
    }
  }

  /** Waypoints from one position to another. Empty when there is no route. */
  findPath(from, to) { return this.navigation.findPath(from, to); }

  /** True when no static geometry blocks the line. Fences and railings do not block it. */
  lineOfSight(a, b) { return this.collision.lineOfSight(a, b); }

  /** True when a soldier could stand at this position. */
  playable(position) { return this.navigation.nearest(position, 0.6) >= 0; }
}
