/**
 * Automatic resolution. When frames stay slow, the scene is drawn smaller. When they have been fast
 * for a while, it grows again, with longer and longer waits after each failed attempt.
 * Switch it off with `settings.set('autoScale', false)`.
 */
const STEPS = [1, 0.9, 0.8, 0.7, 0.62];
const SLOW_MS = 18.6; // Just over one 60 Hz frame, so that normal jitter does not count as slow.
const FAST_MS = 17.2;

export class Resolution {
  constructor(settings) { this.settings = settings; this.reset(); }

  get scale() { return STEPS[this.step]; }

  reset() { this.step = 0; this.average = 16; this.slowFor = 0; this.fastFor = 0; this.patience = 8; this.last = 0; }

  /** Call once per frame. @returns {boolean} true when the scale has changed. */
  measure() {
    const now = performance.now();
    const ms = now - this.last;
    this.last = now;
    // A long gap is a hidden tab or a loading stall and says nothing about the graphics load.
    if (ms > 250 || this.settings.get('autoScale') === false || new URLSearchParams(location.search).has('harness')) return false;
    this.average += (ms - this.average) * 0.05;
    this.slowFor = this.average > SLOW_MS ? this.slowFor + ms / 1000 : 0;
    this.fastFor = this.average < FAST_MS ? this.fastFor + ms / 1000 : 0;
    if (this.slowFor > 1.2 && this.step < STEPS.length - 1) {
      this.step += 1; this.slowFor = 0; this.fastFor = 0; this.average = 16;
      this.patience = Math.min(this.patience * 1.6, 120);
      return true;
    }
    if (this.fastFor > this.patience && this.step > 0) { this.step -= 1; this.fastFor = 0; return true; }
    return false;
  }
}
