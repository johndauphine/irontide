/**
 * User settings with quality presets. Stored in localStorage when available.
 * Change values with `settings.set(key, value)`, which emits `settings:changed`.
 */
import { createLogger } from './logger.js';

const log = createLogger('settings');
const STORAGE_KEY = 'irontide.settings.v1';

/** Graphics presets. `scale` multiplies the CSS pixel size of the render target. */
export const QUALITY = {
  low: { scale: 0.7, shadowSize: 1024, cascades: 1, ao: false, bloom: true, motionBlur: false, volumetrics: false, particles: 0.4 },
  medium: { scale: 0.85, shadowSize: 1536, cascades: 2, ao: true, bloom: true, motionBlur: false, volumetrics: false, particles: 0.7 },
  high: { scale: 1, shadowSize: 2048, cascades: 3, ao: true, bloom: true, motionBlur: true, volumetrics: true, particles: 1 },
  ultra: { scale: 1.25, shadowSize: 4096, cascades: 3, ao: true, bloom: true, motionBlur: true, volumetrics: true, particles: 1.5 },
};

const DEFAULTS = {
  quality: 'high', lighting: 'afternoon', sensitivity: 1, adsSensitivity: 0.75, invertY: false, fov: 80, cameraView: 'first',
  masterVolume: 0.8, musicVolume: 0.5, effectsVolume: 1, headBob: 1, toggleAds: false, toggleCrouch: true,
  padSensitivity: 1, padDeadZone: 0.12, aimAssist: true, vibration: true,
};

export class Settings {
  constructor(events) {
    this.events = events;
    this.values = { ...DEFAULTS, ...this.#load() };
    const params = new URLSearchParams(location.search);
    const forced = params.get('quality');
    if (QUALITY[forced]) this.values.quality = forced;
    if (['first', 'third'].includes(params.get('view'))) this.values.cameraView = params.get('view');
    if (['afternoon', 'dusk'].includes(params.get('lighting'))) this.values.lighting = params.get('lighting');
  }

  get(key) { return this.values[key]; }

  /** The active graphics preset. */
  get gfx() { return QUALITY[this.values.quality] ?? QUALITY.high; }

  set(key, value) {
    this.values[key] = value;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values)); } catch (error) { log.debug('not saved', error); }
    this.events.emit('settings:changed', { key, value });
  }

  #load() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}; } catch { return {}; }
  }
}
