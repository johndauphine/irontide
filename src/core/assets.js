/**
 * Asset loading with caching and progress. Paths are relative to `public/assets/`.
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

export class Assets {
  #cache = new Map();

  constructor(events) {
    this.events = events;
    this.requested = 0;
    this.finished = 0;
    this.maxAnisotropy = 8;
    this.loaders = {
      gltf: new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),
      hdr: new HDRLoader(), texture: new THREE.TextureLoader(), file: new THREE.FileLoader(),
    };
  }

  gltf(path) { return this.#once(`gltf:${path}`, () => this.loaders.gltf.loadAsync(ROOT + path)); }
  hdr(path) { return this.#once(`hdr:${path}`, () => this.loaders.hdr.loadAsync(ROOT + path)); }
  json(path) { return this.#once(`json:${path}`, async () => JSON.parse(await this.loaders.file.loadAsync(ROOT + path))); }
  buffer(path) { return this.#once(`buffer:${path}`, async () => { const r = await fetch(ROOT + path); if (!r.ok) throw new Error(`HTTP ${r.status} for ${path}`); return r.arrayBuffer(); }); }

  /** @param {{srgb?: boolean, repeat?: boolean, flipY?: boolean}} [options] */
  texture(path, { srgb = false, repeat = false, flipY = true } = {}) {
    return this.#once(`texture:${path}:${srgb}:${repeat}:${flipY}`, async () => {
      const texture = await this.loaders.texture.loadAsync(ROOT + path);
      texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.flipY = flipY; texture.anisotropy = this.maxAnisotropy;
      return texture;
    });
  }

  #once(key, load) {
    if (!this.#cache.has(key)) {
      this.requested += 1;
      const pending = load()
        .catch((error) => { log.error(`could not load ${key}`, error); throw error; })
        .finally(() => { this.finished += 1; this.events.emit('assets:progress', { finished: this.finished, requested: this.requested }); });
      this.#cache.set(key, pending);
    }
    return this.#cache.get(key);
  }
}
