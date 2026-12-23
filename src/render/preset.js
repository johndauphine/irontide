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
const RAMP = 1200; // Milliseconds of steady drawing before the measurement. A chip that saves power needs them to speed up.
const MEASURE = 1300; // Milliseconds of measurement
const FEWEST = 4; // Frames to measure at least, on very slow computers
const LONGEST = 8000; // Limit for everything together, in milliseconds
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
    // The first frame compiles shaders and uploads textures, which can take a second on a fast machine too.
    // After it a laptop still needs about a second of load before its chips leave their idle clock rate.
    const start = performance.now();
    let warm = 0; // When the first frame was done
    for (;;) {
      const started = performance.now();
      drawFrame();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // Waits for the GPU.
      const now = performance.now();
      if (warm === 0) warm = now; else if (started - warm >= RAMP) times.push(now - started);
      if (now - start > LONGEST || (now - warm >= RAMP + MEASURE && times.length >= FEWEST)) break;
      await pause();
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
