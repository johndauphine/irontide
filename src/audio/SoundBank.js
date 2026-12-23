/**
 * Loads the sprite banks and hands out clips.
 *
 * bank.json: `{ <bank>: { file, marker, clips: { '<group>.<n>': [start, length, loop?] } } }`.
 * Decoders disagree about MP3 encoder delay (0 to 50 ms). Every MP3 bank therefore has a click at `marker` seconds.
 * We look for it after decoding and shift all clips of that bank by the difference.
 */
import { createLogger } from '../core/logger.js';

const log = createLogger('audio');
/** Loading order: what a player hears first comes first. */
const ORDER = ['ui', 'shots', 'tails', 'handling', 'steps', 'impacts', 'music', 'beds', 'world', 'voices', 'blasts', 'spots'];

/** Seconds between the wanted and the real position of the marker click. */
export function markerShift(buffer, expected) {
  if (!expected) return 0;
  const data = buffer.getChannelData(0), rate = buffer.sampleRate, end = Math.min(data.length, Math.floor(rate * 0.22));
  let best = 0, at = 0;
  for (let i = 0; i < end; i += 1) { const v = Math.abs(data[i]); if (v > best) { best = v; at = i; } }
  // The click is a 2 ms windowed tone; its highest sample lies about 0.88 ms after its start.
  return best > 0.2 ? at / rate - expected - 0.00088 : 0;
}

export class SoundBank {
  #groups = new Map();
  #last = new Map();

  constructor(assets, folder = 'audio/') { this.assets = assets; this.folder = folder; this.missing = new Set(); }

  /**
   * Fetch and decode every bank. A bank that fails is logged and skipped, its sounds stay silent.
   * @param {BaseAudioContext} context
   * @param {(bank: string) => void} [ready] called after each bank
   */
  async load(context, ready) {
    let index;
    try { index = await this.assets.json(`${this.folder}bank.json`); } catch (error) { log.error('no sound index, the game stays silent', error); return; }
    const names = Object.keys(index).sort((a, b) => ((ORDER.indexOf(a) + 99) % 99) - ((ORDER.indexOf(b) + 99) % 99));
    // Downloads overlap, decoding runs one at a time to keep the memory peak low.
    const files = names.map((name) => this.assets.buffer(this.folder + index[name].file).catch(() => null));
    for (let i = 0; i < names.length; i += 1) {
      try {
        const bytes = await files[i];
        if (!bytes) throw new Error('file missing');
        const buffer = await context.decodeAudioData(bytes.byteLength ? bytes.slice(0) : bytes);
        this.#add(buffer, index[names[i]]);
        ready?.(names[i]);
      } catch (error) { log.warn(`bank ${names[i]} is not available`, error); }
    }
  }

  #add(buffer, { marker, clips }) {
    const shift = markerShift(buffer, marker);
    for (const [name, [start, length, loop]] of Object.entries(clips)) {
      const cut = name.lastIndexOf('.'), numbered = /^\d+$/.test(name.slice(cut + 1));
      const group = numbered ? name.slice(0, cut) : name;
      if (!this.#groups.has(group)) this.#groups.set(group, []);
      this.#groups.get(group).push({ name, buffer, start: Math.max(0, start + shift), length, loop: Boolean(loop) });
    }
  }

  /** Add a sound that was made in code. */
  addBuffer(group, buffer) { this.#groups.set(group, [{ name: group, buffer, start: 0, length: buffer.duration, loop: false }]); }

  has(group) { return this.#groups.has(group); }

  /** @returns {{name, buffer, start, length, loop} | null} a variation that differs from the previous one. */
  pick(group, index = null) {
    const clips = this.#groups.get(group);
    if (!clips) {
      if (!this.missing.has(group)) { this.missing.add(group); log.debug('no clip for', group); }
      return null;
    }
    if (index !== null) return clips[index % clips.length];
    if (clips.length === 1) return clips[0];
    const last = this.#last.get(group) ?? -1;
    let next = Math.floor(Math.random() * (clips.length - 1));
    if (next >= last && last >= 0) next += 1;
    next %= clips.length;
    this.#last.set(group, next);
    return clips[next];
  }

  get groups() { return [...this.#groups.keys()]; }
}
