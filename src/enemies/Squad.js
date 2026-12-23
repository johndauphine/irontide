/**
 * What the soldiers share: where the player was seen, who may shoot, who holds which cover,
 * and how many expensive questions (paths, lines of sight) may be asked per frame.
 */
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
/** Seconds between two barks of one kind, so that a squad does not talk over itself. */
const BARK_GAP = { contact: 5, reload: 4, grenade: 2, flank: 6, down: 3 };

export class Squad {
  constructor(ctx) {
    this.ctx = ctx;
    this.time = 0;
    /** Soldiers that may fire aimed bursts at the same time. The game mode can raise it. */
    this.maxShooters = 3;
    this.reset();
  }

  reset() {
    this.known = null;            // Last known position of the player's eye.
    this.knownAt = -99;
    this.seenAt = -99;            // When somebody last really saw the player.
    this.shooters = new Set();
    this.claims = new Map();
    this.flankers = new Set();
    this.barks = {};
    this.paths = 0; this.thinkers = 0;
  }

  /** Call once per frame before the soldiers think. */
  update(dt) {
    this.time += dt; this.paths = 1; this.thinkers = 3;
    // A squad that has lost the player gets a rough hint over the radio, so that no fight dies in a search.
    const { player } = this.ctx;
    if (this.known && this.age > 11 && player?.eye && player.alive !== false) this.report(player.eye, 8);
  }

  /** Spread the decisions over frames, so that a whole squad never thinks in the same one. */
  mayThink() { this.thinkers -= 1; return this.thinkers >= 0; }

  get age() { return this.time - this.knownAt; }

  /** Report a position. @param {number} error metres of uncertainty, for sounds */
  report(position, error = 0) {
    if (error > 0 && this.time - this.seenAt < 2.5) return; // Eyes beat ears.
    this.known ??= new THREE.Vector3();
    this.known.copy(position);
    if (error > 0) { this.known.x += (Math.random() - 0.5) * 2 * error; this.known.z += (Math.random() - 0.5) * 2 * error; } else this.seenAt = this.time;
    this.knownAt = this.time;
  }

  // ---------------------------------------------------------------- tokens

  /** Peeking should not monopolise a slot while someone is still raising a weapon. */
  canShoot(brain, distance) {
    return this.shooters.has(brain) || this.shooters.size < this.maxShooters + (distance < 7 ? 1 : 0);
  }

  /** Ask to shoot. One more may when he is close to the player. */
  mayShoot(brain, distance) {
    if (!this.canShoot(brain, distance)) return false;
    this.shooters.add(brain);
    return true;
  }
  stopShooting(brain) { this.shooters.delete(brain); }

  bark(brain, kind) {
    if (this.time - (this.barks[kind] ?? -99) < BARK_GAP[kind]) return;
    this.barks[kind] = this.time;
    this.ctx.events.emit('enemy:bark', { enemy: brain.soldier, kind });
  }

  forget(brain) {
    this.stopShooting(brain); this.flankers.delete(brain); this.release(brain);
  }

  // ---------------------------------------------------------------- places

  release(brain) { if (brain.cover) { this.claims.delete(brain.cover); brain.cover = null; } }

  /** One path per frame for the whole squad. @returns {THREE.Vector3[]|null} null means "ask again later" */
  path(from, to) {
    if (this.paths <= 0) return null;
    this.paths -= 1;
    return this.ctx.world?.findPath?.(from, to) ?? [to.clone()];
  }

  /** Can somebody at `a` make out the player at `b`? Smoke counts here. Cover and paths ask `sees`, about solid things only. */
  spots(a, b) { return this.sees(a, b) && !this.ctx.weapons?.smokeBetween?.(a, b); }

  sees(a, b) { return this.ctx.world?.lineOfSight?.(a, b) ?? true; }

  /**
   * Choose cover against a threat.
   * @param {'near'|'flank'|'far'} style near the soldier, to the side of the player, or away from him
   */
  findCover(brain, threat, style = 'near') {
    this.paths = 0; // Sight tests are expensive too. The path can wait for the next frame.
    const { position, stats } = brain.soldier;
    const best = [];
    const [low, high] = stats.range;
    const now = _a.subVectors(position, threat).setY(0).normalize().clone();
    for (const cover of this.ctx.world?.cover ?? []) {
      const holder = this.claims.get(cover);
      if (holder && holder !== brain) continue;
      const walk = cover.position.distanceTo(position);
      if (walk > (style === 'near' ? 22 : 38)) continue;
      _b.subVectors(threat, cover.position); const range = _b.setY(0).length(); _b.normalize();
      const shield = -_b.dot(cover.normal);
      if (shield < 0.45 || range < 3.5) continue;
      const angle = now.angleTo(_b.negate());
      let cost = walk * (style === 'near' ? 1 : 0.35) + Math.max(0, low - range) * 1.6 + Math.max(0, range - high) * 0.9 - shield * 5;
      if (style === 'flank') cost += Math.abs(angle - 1.25) * 14; else if (style === 'far') cost += Math.max(0, 24 - range) * 1.6;
      for (const other of this.claims.keys()) if (other !== cover && other.position.distanceToSquared(cover.position) < 9) cost += 8;
      best.push([cost, cover]);
    }
    best.sort((p, q) => p[0] - q[0]);
    // The real tests are ray casts, so only the best few get them.
    for (const [, cover] of best.slice(0, 9)) {
      const post = this.#inspect(cover, threat);
      if (!post) continue;
      this.release(brain);
      this.claims.set(cover, brain); brain.cover = cover;
      return post;
    }
    return null;
  }

  /** Does the cover hide a crouching soldier and still let him shoot? @returns {{position, peek, stand}|null} */
  #inspect(cover, threat) {
    const hidden = _a.copy(cover.position).setY(cover.position.y + 0.75);
    if (this.sees(threat, hidden)) return null;
    if (!cover.high) {
      if (!this.sees(_a.setY(cover.position.y + 1.55), threat)) return null;
      return { position: cover.position, peek: cover.position, stand: true, side: 0 };
    }
    const across = _b.crossVectors(UP, cover.normal).normalize();
    for (const side of Math.random() < 0.5 ? [1, -1] : [-1, 1]) {
      _c.copy(cover.position).addScaledVector(across, side * 0.95);
      if (this.ctx.world?.playable && !this.ctx.world.playable(_c)) continue;
      if (this.sees(_a.copy(_c).setY(_c.y + 1.5), threat)) return { position: cover.position, peek: _c.clone(), stand: true, side };
    }
    return null;
  }
}
