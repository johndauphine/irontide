/**
 * Critically damped spring with an exact solution, so the motion is the same at any frame rate.
 *
 *   const dip = new Spring(11);
 *   dip.velocity -= 2;                 // kick it
 *   dip.update(target, dt);            // dip.value
 */
export class Spring {
  /** @param {number} speed angular frequency: about 4 / speed seconds to settle */
  constructor(speed, value = 0) { this.speed = speed; this.value = value; this.velocity = 0; }

  update(target, dt, speed = this.speed) {
    const offset = this.value - target;
    const drive = (this.velocity + speed * offset) * dt;
    const decay = Math.exp(-speed * dt);
    this.value = target + (offset + drive) * decay;
    this.velocity = (this.velocity - speed * drive) * decay;
    return this.value;
  }

  /** Kick that peaks at `amount` above the resting value. */
  kick(amount) { this.velocity += amount * Math.E * this.speed; }

  reset(value = 0) { this.value = value; this.velocity = 0; }
}

/** Move `value` toward `target` by at most `amount`. */
export const approach = (value, target, amount) => (value < target ? Math.min(value + amount, target) : Math.max(value - amount, target));
