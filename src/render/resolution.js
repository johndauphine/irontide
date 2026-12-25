/**
 * Automatic resolution. When frames stay slow, the scene is drawn smaller, and the step depends on how slow they
 * are. When they have been fast for a while, it grows again, with longer waits after each failed attempt. If the
 * smallest size is still too slow, `relief` switches the costliest screen effects off.
 * Switch it off with `settings.set('autoScale', false)`.
 */
const STEPS = [1, 0.9, 0.8, 0.7, 0.62, 0.54];
const SLOW_MS = 18.6; // Just over one 60 Hz frame, so that normal jitter does not count as slow.
const FAST_MS = 17.2;
const TARGET_MS = 16.4;

export class Resolution {
  /** @param {object} settings @param {boolean} enabled false in harness mode, where the clock means nothing */
  constructor(settings, enabled = true) { this.settings = settings; this.enabled = enabled; this.uhd = false; this.reset(); }

  get scale() { return STEPS[this.step]; }
  get high4K() { return this.uhd && this.settings.get('quality') === 'high'; }

  /** The output buffer determines the High preset's starting step, even with automatic scaling off. */
  setOutput(width, height) {
    const before = this.high4K;
    this.uhd = Math.max(width, height) >= 3840 && Math.min(width, height) >= 2160;
    if (this.high4K === before) return false;
    this.reset();
    return true;
  }

  reset() {
    this.firstStep = this.high4K ? STEPS.indexOf(0.8) : 0;
    this.step = this.firstStep;
    this.relief = false; this.average = 16; this.slowFor = 0; this.fastFor = 0; this.patience = 8; this.last = 0;
  }

  /** Call once per frame. @returns {boolean} true when the scale or `relief` has changed. */
  measure() {
    const now = performance.now();
    const ms = now - this.last;
    this.last = now;
    // A long gap is a hidden tab or a loading stall and says nothing about the graphics load.
    if (ms > 400 || !this.enabled) return false;
    this.average += (Math.min(ms, 120) - this.average) * 0.05;
    if (this.settings.get('autoScale') === false) return false;
    this.slowFor = this.average > SLOW_MS ? this.slowFor + ms / 1000 : 0;
    this.fastFor = this.average < FAST_MS ? this.fastFor + ms / 1000 : 0;
    if (this.slowFor > 1.2 && !this.relief) {
      if (this.step === STEPS.length - 1) this.relief = true;
      else {
        // Most of the cost grows with the number of pixels. Go at most two steps at once: the slow part may be the CPU.
        const wanted = this.scale * Math.sqrt(TARGET_MS / this.average);
        const limit = Math.min(this.step + 2, STEPS.length - 1);
        do this.step += 1; while (this.step < limit && STEPS[this.step] > wanted);
      }
      this.slowFor = this.fastFor = 0; this.average = 16;
      this.patience = Math.min(this.patience * 1.6, 120);
      return true;
    }
    if (this.fastFor > this.patience && (this.relief || this.step > this.firstStep)) {
      if (this.relief) this.relief = false; else this.step -= 1;
      this.fastFor = 0;
      return true;
    }
    return false;
  }
}
