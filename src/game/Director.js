/**
 * Enemy director: turns a requested number and mix of enemies into arrivals that the player never sees appear.
 * Keeps the number of living enemies under a cap that follows the quality preset, difficulty and frame time.
 */
import * as THREE from 'three';
import { LIVING_CAP } from './mission.js';

const MIN_DISTANCE = 16; // Closer arrivals feel unfair, even out of sight.
const SLOW_FRAME = 1 / 32;

export class Director {
  #eye = new THREE.Vector3();
  #head = new THREE.Vector3();
  #forward = new THREE.Vector3();
  #frame = 1 / 60;

  constructor(ctx) { this.ctx = ctx; this.recent = []; this.reset(); }

  reset() { this.queue = []; this.wait = 0; this.interval = 1.2; this.focus = null; this.lost = 0; this.recent.length = 0; }

  /** Living enemies. */
  get living() { let count = 0; for (const enemy of this.ctx.enemies?.list ?? []) if (enemy.alive !== false) count += 1; return count; }
  /** Enemies still to come or alive. */
  get remaining() { return this.queue.length + this.living; }

  get cap() {
    const base = LIVING_CAP[this.ctx.settings.get('quality')] ?? 7;
    const slow = this.#frame > SLOW_FRAME * 1.5 ? 3 : this.#frame > SLOW_FRAME ? 1 : 0;
    return Math.max(3, base + (this.ctx.mode?.difficulty?.cap ?? 0) - slow);
  }

  /** Add arrivals. `focus` is the place the fight is about, so that spawns nearby are preferred. */
  request(count, mix, { focus = null, interval = 1.2 } = {}) {
    this.focus = focus; this.interval = interval;
    const types = Object.entries(mix); const total = types.reduce((sum, [, weight]) => sum + weight, 0);
    for (let i = 0; i < count; i += 1) {
      let pick = Math.random() * total; let type = types[0][0];
      for (const [name, weight] of types) { pick -= weight; if (pick <= 0) { type = name; break; } }
      this.queue.push(type);
    }
  }

  update(dt) {
    if (dt > 0) this.#frame += (Math.min(dt, 0.1) - this.#frame) * 0.02;
    this.wait -= dt;
    if (!this.queue.length || this.wait > 0 || this.living >= this.cap) return;
    const place = this.#choose();
    this.wait = place ? this.interval * (0.7 + Math.random() * 0.6) : 0.5;
    if (!place) return;
    const type = this.queue.shift();
    this.recent.push(place); if (this.recent.length > 2) this.recent.shift();
    // Without an enemy system the arrival just counts as defeated, so that the mission still runs.
    this.ctx.enemies?.spawn?.(place.clone(), type);
  }

  /** Best hidden spawn: near the focus, away from the player, out of view and not used just now. */
  #choose() {
    const { world, player, camera } = this.ctx; const spots = world?.spawns?.enemy ?? [];
    if (!spots.length) return null;
    const from = player?.position ?? camera.position;
    this.#eye.copy(player?.eye ?? camera.position); camera.getWorldDirection(this.#forward);
    let best = null; let bestScore = -Infinity;
    for (const spot of spots) {
      const p = spot.position ?? spot;
      const distance = p.distanceTo(from);
      if (distance < MIN_DISTANCE) continue;
      this.#head.copy(p); this.#head.y += 1.6;
      let score = Math.random() * 14 - Math.abs(distance - 32) * 0.35;
      if (this.focus) score -= p.distanceTo(this.focus) * 0.35;
      if (this.recent.includes(p)) score -= 12;
      if (world.lineOfSight?.(this.#eye, this.#head) ?? false) {
        // Seen directly: never in front of the player. Behind the player is a last resort.
        this.#head.sub(this.#eye).normalize();
        if (this.#head.dot(this.#forward) > 0.3) continue;
        score -= 30;
      }
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return best;
  }
}
