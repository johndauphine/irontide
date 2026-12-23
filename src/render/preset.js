/**
 * Chooses a quality preset on the first start from a short benchmark behind the loading screen.
 * It never overrides a choice that the user made in the settings or with `?quality=`.
 */
import { createLogger } from '../core/logger.js';
import { QUALITY } from '../core/settings.js';

const log = createLogger('render');
// 'user' or the preset that was measured. Version 1 measured the warm-up and often chose `low` by mistake.
export const KEY = 'irontide.preset.v2';
const OLD_KEY = 'irontide.preset.v1';
const SAMPLES = 5; // Settled frames that are measured
const SETTLED = 1.3; // A frame counts as settled below this multiple of the fastest frame so far.
const WARM_UP = 6000; // Longest wait in milliseconds for shaders and textures
/** Slowest `high` frame in milliseconds, at the size of the window, for which a preset is chosen. */
const LIMITS = [['ultra', 4.5], ['high', 15], ['medium', 26], ['low', Infinity]];

const read = () => {
  // A preset that the player picked by hand under version 1 stays. One that version 1 measured is measured again.
  try { return localStorage.getItem(KEY) ?? (localStorage.getItem(OLD_KEY) === 'user' ? 'user' : null); } catch { return null; }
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
   * @param {() => void} drawFrame draws one full frame
   * @param {WebGL2RenderingContext} gl
   * @param {() => Promise<void>} pause lets the page breathe
   */
  async choose(drawFrame, gl, pause) {
    const { settings } = this.ctx, pixel = new Uint8Array(4), times = [];
    this.#set(settings, 'high');
    // The first frames compile shaders and upload textures, which can take a second or more on a fast
    // machine too. So measure only once the frame time has settled.
    const start = performance.now();
    let best = Infinity;
    while (times.length < SAMPLES && performance.now() - start < WARM_UP) {
      const started = performance.now();
      drawFrame();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // Waits for the GPU.
      const ms = performance.now() - started;
      if (ms < best / SETTLED) times.length = 0; // Clearly faster than before: the warm-up was still going on.
      best = Math.min(best, ms);
      if (ms <= best * SETTLED) times.push(ms);
      await pause();
    }
    times.sort((a, b) => a - b);
    const ms = times[times.length >> 1] ?? best;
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
