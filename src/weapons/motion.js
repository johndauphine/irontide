/**
 * Springs and keyframe tracks used by the first-person animation.
 * Nothing here allocates after construction.
 */
const MAX_STEP = 1 / 120;

/** Damped spring for a scalar. `frequency` in hertz, `damping` 1 is critical and below 1 overshoots. */
export class Spring {
  constructor(frequency = 4, damping = 0.7, value = 0) {
    this.frequency = frequency; this.damping = damping;
    this.value = value; this.target = value; this.velocity = 0;
  }

  /** Add velocity, as a hit or a kick does. */
  impulse(amount) { this.velocity += amount; }
  snap(value) { this.value = this.target = value; this.velocity = 0; }

  update(dt) {
    const w = this.frequency * Math.PI * 2;
    // Small steps keep stiff springs stable when the frame rate drops. A stiff and strongly damped one, like the
    // bolt, needs even smaller steps: at 1/120 s it grew without limit after a shot, and the bolt disappeared.
    const step = Math.min(MAX_STEP, 0.5 / Math.max(this.damping * w, 1e-6));
    for (let left = dt; left > 1e-6; left -= step) {
      const h = Math.min(left, step);
      this.velocity += (w * w * (this.target - this.value) - 2 * this.damping * w * this.velocity) * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }
}

/** Three springs that share their tuning, for positions and Euler angles. */
export class Spring3 {
  constructor(frequency, damping) { this.x = new Spring(frequency, damping); this.y = new Spring(frequency, damping); this.z = new Spring(frequency, damping); }
  tune(frequency, damping) { for (const s of [this.x, this.y, this.z]) { s.frequency = frequency; s.damping = damping; } }
  target(x, y, z) { this.x.target = x; this.y.target = y; this.z.target = z; }
  impulse(x, y, z) { this.x.velocity += x; this.y.velocity += y; this.z.velocity += z; }
  snap(x, y, z) { this.x.snap(x); this.y.snap(y); this.z.snap(z); }
  update(dt) { this.x.update(dt); this.y.update(dt); this.z.update(dt); }
}

export const clamp01 = (v) => Math.min(1, Math.max(0, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { const x = clamp01(t); return x * x * (3 - 2 * x); };
export const smoother = (t) => { const x = clamp01(t); return x * x * x * (x * (x * 6 - 15) + 10); };
/** Move toward a target at a rate that does not depend on the frame rate. */
export const approach = (value, target, rate, dt) => target + (value - target) * Math.exp(-rate * dt);

/**
 * Keyframe track: `[[time, ...values], ...]`. Interpolation is a Catmull-Rom spline over uneven times,
 * so motion eases through keys. A key listed twice with the same values holds still between them.
 */
export class Track {
  constructor(keys) {
    this.keys = keys;
    this.width = keys[0].length - 1;
    // Tangents per key. Flat where neighbours are equal or reverse sharply, which keeps holds truly still.
    this.tangents = keys.map((key, i) => {
      const before = keys[i - 1], after = keys[i + 1];
      return key.slice(1).map((v, c) => {
        if (!before || !after) return 0;
        const a = (v - before[c + 1]) / Math.max(key[0] - before[0], 1e-4), b = (after[c + 1] - v) / Math.max(after[0] - key[0], 1e-4);
        return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
      });
    });
  }

  /** Write the values at `time` into `out`. */
  sample(time, out) {
    const { keys, tangents, width } = this;
    const last = keys.length - 1;
    if (time <= keys[0][0] || last === 0) { for (let c = 0; c < width; c += 1) out[c] = keys[0][c + 1]; return out; }
    if (time >= keys[last][0]) { for (let c = 0; c < width; c += 1) out[c] = keys[last][c + 1]; return out; }
    let i = 0;
    while (keys[i + 1][0] < time) i += 1;
    const span = keys[i + 1][0] - keys[i][0], t = (time - keys[i][0]) / Math.max(span, 1e-5);
    const t2 = t * t, t3 = t2 * t;
    for (let c = 0; c < width; c += 1) {
      out[c] = (2 * t3 - 3 * t2 + 1) * keys[i][c + 1] + (t3 - 2 * t2 + t) * span * tangents[i][c]
        + (-2 * t3 + 3 * t2) * keys[i + 1][c + 1] + (t3 - t2) * span * tangents[i + 1][c];
    }
    return out;
  }
}
