/**
 * Listens to the shape of the world: which kind of space surrounds the player, and what blocks a sound.
 * Uses physics raycasts with a small budget per frame, so the level needs no hand-placed audio volumes.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';

const SIDES = 8, REACH = 45, CEILING = 14;
const RAYS_PER_FRAME = 7;
const OPTIONS = { mask: GROUP.STATIC };

export class Acoustics {
  #origin = new THREE.Vector3();
  #direction = new THREE.Vector3();
  #target = new THREE.Vector3();

  constructor(ctx) {
    this.ctx = ctx;
    this.space = 'yard';
    /** 0 outdoors to 1 under a roof, smoothed. */
    this.indoors = 0;
    this.walls = new Float32Array(SIDES).fill(20);
    this.roof = REACH; this.step = 0; this.votes = 0; this.candidate = 'yard'; this.budget = RAYS_PER_FRAME; this.recent = new Map();
  }

  /** One ray per frame, so a full look around takes about 0.15 s. */
  update(listener, dt) {
    this.budget = RAYS_PER_FRAME;
    const { physics } = this.ctx;
    if (!physics?.raycast) return;
    this.#origin.set(listener.x, listener.y, listener.z);
    if (this.step === SIDES) {
      this.#direction.set(0.12, 1, 0.09).normalize();
      this.roof = physics.raycast(this.#origin, this.#direction, REACH, OPTIONS)?.distance ?? REACH;
      this.#decide();
      this.step = 0;
    } else {
      const angle = (this.step / SIDES) * Math.PI * 2 + 0.2;
      this.#direction.set(Math.cos(angle), 0.08, Math.sin(angle)).normalize();
      this.walls[this.step] = physics.raycast(this.#origin, this.#direction, REACH, OPTIONS)?.distance ?? REACH;
      this.step += 1;
    }
    this.indoors += ((this.space === 'hall' ? 1 : 0) - this.indoors) * Math.min(1, dt * 2.2);
    if (this.recent.size > 64) this.recent.clear();
  }

  #decide() {
    let open = 0, close = 0, sum = 0;
    for (const d of this.walls) { sum += Math.min(d, 30); if (d > 16) open += 1; if (d < 4.5) close += 1; }
    const mean = sum / SIDES;
    const found = this.roof < CEILING ? (mean < 3 ? 'alley' : 'hall') : close >= 4 || mean < 6 ? 'alley' : open >= 4 || mean > 17 ? 'yard' : 'street';
    // Two agreeing looks in a row, so a doorway does not flicker.
    this.votes = found === this.candidate ? this.votes + 1 : 0;
    this.candidate = found;
    if (this.votes >= 2) this.space = found;
  }

  /**
   * How much the level blocks a sound: 0 clear, 0.5 heard around an edge, 1 behind solid walls.
   * Results are reused for a quarter of a second per square metre.
   */
  occlusion = (position, listener, time, priority) => {
    const { physics } = this.ctx;
    if (!physics?.raycast) return 0;
    const key = ((Math.round(position.x) + 128) << 16) | ((Math.round(position.y) + 16) << 10 & 0xfc00) | (Math.round(position.z) + 128);
    const known = this.recent.get(key);
    if (known && time - known.time < 0.25) return known.value;
    if (this.budget <= 0 || (this.budget < 3 && priority < 5)) return known?.value ?? 0;
    this.budget -= 2;
    let value = 0;
    if (this.#blocked(position, listener, 0)) value = this.#blocked(position, listener, 1.9) ? 1 : 0.5;
    this.recent.set(key, { value, time });
    return value;
  };

  /** From the listener to a point `lift` metres above the source. The last 40 cm are ignored: impacts lie on walls. */
  #blocked(position, listener, lift) {
    this.#origin.set(listener.x, listener.y + lift * 0.4, listener.z);
    this.#target.set(position.x, position.y + lift, position.z).sub(this.#origin);
    const length = this.#target.length();
    if (length < 1.2) return false;
    this.#direction.copy(this.#target).divideScalar(length);
    return Boolean(this.ctx.physics.raycast(this.#origin, this.#direction, length - 0.4, OPTIONS));
  }
}
