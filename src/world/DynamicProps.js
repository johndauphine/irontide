/**
 * Props that move: physics bodies, and barrels that explode when they are shot or caught in a blast.
 */
import * as THREE from 'three';

const SHAPES = { barrel: 'cylinder', trashcan: 'cylinder', tyre: 'cylinder' };
const MASS = { barrel_steel: 24, barrel_blue: 18, barrel_red: 60, tyre: 9, cardboard: 1.2, jerry_red: 4, jerry_green: 4, trashcan_rust: 7 };
const BLAST = { radius: 6.5, damage: 150, playerDamage: 95, impulse: 15 };
const FUSE = 0.12; // Seconds between two barrels of a chain.
const _center = new THREE.Vector3();

export class DynamicProps {
  /** @param {object} ctx @param {import('./LevelArt.js').LevelArt} art */
  constructor(ctx, art) {
    this.ctx = ctx; this.art = art; this.entries = []; this.burning = [];
    for (const prop of art.props) if (prop.mode) this.#add(prop);
    this.byMesh = new Map(this.entries.map((entry) => [entry.proxy, entry]));
    ctx.events.on('weapon:fired', ({ hits }) => { if (hits) for (const hit of hits) if (hit?.kind === 'prop') this.#hit(hit); });
    ctx.events.on('explosion', ({ position, radius = 6 }) => this.#blast(position, radius));
    let last = 'menu';
    ctx.events.on('mode:state', ({ state }) => { if (state === 'playing' && last !== 'paused') this.reset(); last = state; });
  }

  #add(prop) {
    const { min, max } = prop;
    const size = [0, 1, 2].map((i) => max[i] - min[i]), middle = [0, 1, 2].map((i) => (max[i] + min[i]) / 2);
    const geometry = new THREE.BoxGeometry(...size).translate(...middle);
    const proxy = new THREE.Mesh(geometry);
    proxy.name = prop.name; proxy.position.copy(prop.position); proxy.quaternion.copy(prop.quaternion); proxy.scale.setScalar(prop.scale);
    proxy.updateMatrixWorld();
    const shape = SHAPES[prop.name.split('_')[0]] ?? 'box';
    const body = this.ctx.physics?.addProp?.(proxy, { shape: size[1] < size[0] * 0.6 ? 'box' : shape, mass: MASS[prop.name], surface: prop.surface });
    this.entries.push({ prop, proxy, body, explosive: prop.mode === 2, home: prop.position.clone(), turn: prop.quaternion.clone(), health: 2, seen: new THREE.Vector4() });
  }

  #hit(hit) {
    const entry = this.byMesh.get(hit.ref) ?? this.byMesh.get(hit.ref?.ref);
    if (!entry?.explosive || entry.gone) return;
    entry.health -= 1;
    if (entry.health <= 0) this.#light(entry, 0);
  }

  #blast(position, radius) {
    if (!position) return;
    for (const entry of this.entries) if (entry.explosive && !entry.gone && entry.proxy.position.distanceTo(position) < radius * 0.7) this.#light(entry, FUSE);
  }

  #light(entry, delay) { if (!this.burning.some((b) => b.entry === entry)) this.burning.push({ entry, delay }); }

  update(dt) {
    for (const entry of this.entries) {
      if (entry.gone) continue;
      const { position: p, quaternion: q } = entry.proxy, { seen } = entry;
      if (p.x === seen.x && p.y === seen.y && p.z === seen.z && q.w === seen.w) continue;
      seen.set(p.x, p.y, p.z, q.w); this.art.place(entry.prop, p, q);
    }
    for (let i = this.burning.length - 1; i >= 0; i -= 1) {
      const fuse = this.burning[i];
      fuse.delay -= dt;
      if (fuse.delay > 0) continue;
      this.burning.splice(i, 1);
      const { entry } = fuse;
      entry.gone = true; this.art.show(entry.prop, false); this.ctx.physics?.removeProp?.(entry.proxy);
      _center.set(0, (entry.prop.max[1] - entry.prop.min[1]) / 2, 0).applyQuaternion(entry.proxy.quaternion).add(entry.proxy.position);
      this.#push();
      this.ctx.events.emit('explosion', { position: _center.clone(), radius: BLAST.radius, damage: BLAST.damage, source: 'barrel' });
    }
  }

  /** Throw props and hurt the player. Soldiers, effects and sound react to the event. */
  #push() {
    const { physics, player } = this.ctx;
    physics?.explode?.(_center, BLAST.radius, BLAST.impulse);
    if (!player?.alive || !player.eye) return;
    const distance = _center.distanceTo(player.eye);
    if (distance > BLAST.radius) return;
    const share = (1 - distance / BLAST.radius) * (physics?.blastExposure?.(_center, player.eye) ?? 1);
    if (share > 0.02) player.damage?.(BLAST.playerDamage * share, _center.clone(), 'explosion');
  }

  /** Bring exploded barrels back for a new run. Physics puts the other props back itself. */
  reset() {
    this.burning.length = 0;
    for (const entry of this.entries) {
      entry.health = 2;
      if (!entry.gone) continue;
      entry.gone = false; entry.proxy.position.copy(entry.home); entry.proxy.quaternion.copy(entry.turn); entry.proxy.updateMatrixWorld();
      entry.body = this.ctx.physics?.addProp?.(entry.proxy, { shape: 'cylinder', mass: MASS[entry.prop.name], surface: entry.prop.surface });
      this.art.show(entry.prop, true);
    }
  }
}
