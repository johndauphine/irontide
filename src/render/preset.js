/**
 * Chooses a quality preset on the first start from a short benchmark behind the loading screen.
 * It never overrides a choice that the user made in the settings or with `?quality=`.
 */
import { createLogger } from '../core/logger.js';
import { QUALITY } from '../core/settings.js';

const log = createLogger('render');
const KEY = 'irontide.preset.v1'; // 'user' or the preset that was measured
const FRAMES = 7;
/** Slowest `high` frame in milliseconds, at the size of the window, for which a preset is chosen. */
const LIMITS = [['ultra', 4.5], ['high', 15], ['medium', 26], ['low', Infinity]];

const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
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
    for (let i = 0; i < FRAMES; i += 1) {
      const started = performance.now();
      drawFrame();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // Waits for the GPU.
      if (i > 1) times.push(performance.now() - started); // The first frames upload textures.
      await pause();
      if (performance.now() - started > 900) { if (!times.length) times.push(900); break; }
    }
    times.sort((a, b) => a - b);
    const ms = times[times.length >> 1];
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
