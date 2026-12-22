/**
 * Layered music. All loops start on the same sample and share one length, so intensity only moves their volume.
 */
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Volume of each layer at an intensity from 0 to 1. */
const LAYERS = {
  drone: (v) => 0.62 * smooth(0, 0.12, v) * (1 - 0.3 * smooth(0.6, 1, v)),
  tension: (v) => 0.55 * smooth(0.22, 0.6, v),
  pulse: (v) => 0.6 * smooth(0.3, 0.5, v),
  drums: (v) => 0.85 * smooth(0.42, 0.66, v),
  drive: (v) => 0.7 * smooth(0.6, 0.88, v),
};

export class Music {
  constructor(system) { this.system = system; this.intensity = 0; this.playing = {}; this.shown = -1; }

  start() {
    const { voices, bank, context } = this.system;
    if (this.playing.drone || !bank.has('music.drone')) return;
    const at = context.currentTime + 0.1;
    for (const name of Object.keys(LAYERS)) this.playing[name] = voices.play(`music.${name}`, { volume: 0.0013, at });
    this.shown = -1;
  }

  /** @param {number} intensity 0 (silent) to 1 (full fight) */
  set(intensity) { this.intensity = Math.max(0, Math.min(1, Number(intensity) || 0)); }

  update() {
    this.start();
    if (!this.playing.drone || Math.abs(this.intensity - this.shown) < 0.004) return;
    // A fight arrives quickly and leaves slowly.
    const seconds = this.intensity > this.shown ? 0.9 : 2.6;
    this.shown = this.intensity;
    for (const [name, curve] of Object.entries(LAYERS)) this.system.voices.level(this.playing[name], curve(this.intensity), seconds);
  }

  sting(name) {
    const { voices, mixer } = this.system;
    if (voices.play(`sting.${name}`)) mixer.duck('ambience', 0.6, 1.2, 0.8);
  }
}
