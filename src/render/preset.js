/**
 * Chooses a quality preset on the first start from a short benchmark behind the loading screen.
 * It never overrides a choice that the user made in the settings or with `?quality=`.
 */
import { createLogger } from '../core/logger.js';
import { QUALITY } from '../core/settings.js';

const log = createLogger('render');
// 'user' or the preset that was measured. Versions 1 and 2 measured the warm-up and often chose `low` by mistake.
export const KEY = 'irontide.preset.v3';
const OLD_KEYS = ['irontide.preset.v2', 'irontide.preset.v1'];
const RAMP = 1500; // Milliseconds of steady drawing before the measurement. A chip that saves power needs them to speed up.
const MEASURE = 900; // Milliseconds of measurement
const LONGEST = 8000; // Limit for everything together, in milliseconds
const BATCH_MS = 150; // Wanted length of one batch of frames, short enough for the loading screen to stay alive
const LARGEST = 12; // Frames in one batch at most
/** Slowest `high` frame in milliseconds, at the size of the window, for which a preset is chosen. */
const LIMITS = [['ultra', 4.5], ['high', 15], ['medium', 26], ['low', Infinity]];

const read = () => {
  // A preset that the player picked by hand under an older version stays. One that was measured is measured again.
  try { return localStorage.getItem(KEY) ?? (OLD_KEYS.some((key) => localStorage.getItem(key) === 'user') ? 'user' : null); } catch { return null; }
};
const write = (value) => { try { localStorage.setItem(KEY, value); } catch { /* Private mode: measure again next time. */ } };

export class PresetChooser {
  constructor(ctx) {
    this.ctx = ctx;
    this.own = false; // true while this class changes the setting itself
    ctx.events.on('settings:changed', ({ key }) => { if (key === 'quality' && !this.own) write('user'); });
  }

  get wanted() {
    const { params, engine } = this.ctx;
    if (params.has('benchmark')) return true; // Measure again, for example in a test.
    return !engine.harness && !params.has('bench') && !QUALITY[params.get('quality')] && read() === null;
  }

  /**
   * Draws `high` frames at full load for about two and a half seconds.
   *
   * The frames come in batches without a wait in between. With a wait for the screen after every frame the chips of a
   * laptop stay at their idle clock rate, and a fast computer looks six times slower than it is.
   * @param {() => void} drawFrame draws one full frame
   * @param {WebGL2RenderingContext} gl
   */
  async choose(drawFrame, gl) {
    const { settings } = this.ctx, pixel = new Uint8Array(4), times = [];
    this.#set(settings, 'high');
    const start = performance.now();
    let warm = 0, count = 1; // When the first frame, which compiles shaders, was done; frames in the next batch
    for (;;) {
      const started = performance.now();
      for (let i = 0; i < count; i += 1) drawFrame();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // Waits for the GPU.
      const now = performance.now(), ms = (now - started) / count;
      if (warm === 0) warm = now; else if (started - warm >= RAMP) times.push(ms);
      if (now - start > LONGEST || (now - warm >= RAMP + MEASURE && times.length > 0)) break;
      count = Math.max(1, Math.min(LARGEST, Math.round(BATCH_MS / ms)));
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    }
    // Other work, such as decoding sounds, only makes frames slower. So the faster ones say more about the graphics chip.
    times.sort((x, y) => x - y);
    const ms = times[Math.floor(times.length * 0.3)] ?? performance.now() - start;
    const [preset] = LIMITS.find(([, limit]) => ms <= limit);
    this.#set(settings, preset);
    write(preset);
    log.info(`benchmark: ${ms.toFixed(1)} ms per high frame, preset ${preset}`);
    return { preset, ms };
  }

  #set(settings, preset) {
    if (settings.get('quality') === preset) return;
    this.own = true;
    settings.set('quality', preset);
    this.own = false;
  }
}
