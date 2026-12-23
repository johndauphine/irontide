/**
 * Asset loading with caching, progress in bytes and retries. Paths are relative to `public/assets/`.
 *
 *   const gltf = await assets.gltf('weapons/carbine.glb');   // cached and shared: clone before you change it
 *   const map  = await assets.texture('fx/smoke.webp', { srgb: true });
 *   const data = await assets.json('level/level.json');
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createLogger } from './logger.js';

const log = createLogger('assets');
const ROOT = './assets/';

/** Sizes of all files in public/assets, written into the build by vite.config.js. Empty when that is missing. */
/* global __ASSET_SIZES__ */
const SIZES = typeof __ASSET_SIZES__ === 'undefined' ? {} : __ASSET_SIZES__;
const TOTAL = Object.values(SIZES).reduce((sum, size) => sum + size, 0);
const PARALLEL = 10; // More would only queue inside the browser, where a waiting file looks like a stalled one.
const ATTEMPTS = 4;
const STALL_SECONDS = 40; // A connection that delivers nothing for this long is given up.
const REPORT_MS = 80;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** A file that did not arrive after several attempts. `reason` is written for players. */
export class DownloadError extends Error {
  constructor(path, reason) { super(`${path}: ${reason}`); this.name = 'DownloadError'; this.path = path; this.reason = reason; }
}

export class Assets {
  #cache = new Map();
  #waiting = [];
  #running = 0;
  #reported = 0;

  constructor(events) {
    this.events = events;
    this.requested = 0;
    this.finished = 0;
    /** Bytes that have arrived, and the size of the whole game or 0 when it is unknown. */
    this.bytes = 0;
    this.total = TOTAL;
    this.maxAnisotropy = 8;
    this.loaders = { gltf: new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), hdr: new HDRLoader(), texture: new THREE.TextureLoader() };
  }

  gltf(path) { return this.#once(`gltf:${path}`, async () => this.loaders.gltf.parseAsync(await this.#download(path), ROOT + path.slice(0, path.lastIndexOf('/') + 1))); }
  hdr(path) { return this.#once(`hdr:${path}`, async () => this.#viaUrl(await this.#download(path), (url) => this.loaders.hdr.loadAsync(url))); }
  json(path) { return this.#once(`json:${path}`, async () => JSON.parse(new TextDecoder().decode(await this.#download(path)))); }
  /** Raw bytes. Not kept after they arrive, because the caller turns them into something else. */
  buffer(path) { const key = `buffer:${path}`; return this.#once(key, () => this.#download(path)).finally(() => this.#cache.delete(key)); }

  /** @param {{srgb?: boolean, repeat?: boolean, flipY?: boolean}} [options] */
  texture(path, { srgb = false, repeat = false, flipY = true } = {}) {
    return this.#once(`texture:${path}:${srgb}:${repeat}:${flipY}`, async () => {
      const texture = await this.#viaUrl(await this.#download(path), (url) => this.loaders.texture.loadAsync(url));
      texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.flipY = flipY; texture.anisotropy = this.maxAnisotropy;
      return texture;
    });
  }

  async #viaUrl(buffer, load) {
    const url = URL.createObjectURL(new Blob([buffer]));
    try { return await load(url); } finally { URL.revokeObjectURL(url); }
  }

  #once(key, load) {
    if (!this.#cache.has(key)) {
      this.requested += 1;
      const pending = load()
        .catch((error) => { log.error(`could not load ${key}`, error); throw error; })
        .finally(() => { this.finished += 1; this.#report(true); });
      this.#cache.set(key, pending);
    }
    return this.#cache.get(key);
  }

  // ---------- download with progress and retries ----------

  #report(always = false) {
    const now = performance.now();
    if (!always && now - this.#reported < REPORT_MS) return;
    this.#reported = now;
    this.events.emit('assets:progress', { finished: this.finished, requested: this.requested, bytes: this.bytes, total: this.total });
  }

  /** @returns {Promise<ArrayBuffer>} the file, after up to ATTEMPTS tries. Emits `assets:retry` and `assets:failed`. */
  async #download(path) {
    if (this.#running >= PARALLEL) await new Promise((resolve) => { this.#waiting.push(resolve); }); else this.#running += 1;
    try {
      for (let attempt = 1; ; attempt += 1) {
        try { return await this.#fetch(path); } catch (error) {
          const missing = error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status);
          const reason = error.status ? `the server answered with error ${error.status}` : error.name === 'AbortError' ? 'the connection stalled' : 'the connection was lost';
          if (missing || attempt >= ATTEMPTS) { this.events.emit('assets:failed', { path, reason, attempts: attempt }); throw new DownloadError(path, reason); }
          log.warn(`attempt ${attempt} for ${path} failed`, error);
          this.events.emit('assets:retry', { path, reason, attempt: attempt + 1, attempts: ATTEMPTS });
          await sleep(1000 * 2.6 ** (attempt - 1) * (0.8 + Math.random() * 0.4));
        }
      }
    } finally {
      const next = this.#waiting.shift(); // The place is handed over, so the count stays the same.
      if (next) next(); else this.#running -= 1;
    }
  }

  async #fetch(path) {
    const abort = new AbortController(); let timer = 0; let received = 0;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => abort.abort(), STALL_SECONDS * 1000); };
    alive();
    try {
      const response = await fetch(ROOT + path, { signal: abort.signal });
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      if (!response.body) { const whole = await response.arrayBuffer(); received = whole.byteLength; this.bytes += received; return whole; }
      const reader = response.body.getReader(); const chunks = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive(); chunks.push(value); received += value.byteLength; this.bytes += value.byteLength; this.#report();
      }
      const expected = SIZES[path];
      if (expected && received < expected) throw new Error(`${received} of ${expected} bytes`);
      const data = new Uint8Array(received); let at = 0;
      for (const chunk of chunks) { data.set(chunk, at); at += chunk.byteLength; }
      return data.buffer;
    } catch (error) { this.bytes -= received; throw error; } finally { clearTimeout(timer); }
  }
}
