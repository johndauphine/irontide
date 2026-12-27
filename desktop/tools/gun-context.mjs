/**
 * The context that src/weapons/GunModel.js expects, for bake scripts that run in Node without a page.
 * GunModel reads the normal and surface maps as bytes, decodes them and packs them for WebGL. The bake needs only the
 * geometry, because Godot imports the original image files, so decoding is replaced by an empty image here.
 */
import { Texture } from 'three';

globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
// Without a 2D context GunModel keeps the two images apart and does not pack them.
globalThis.OffscreenCanvas ??= class { getContext() { return null; } };

/**
 * @param {(path: string) => Promise<object>} gltf loads a model below public/assets
 * @param {(path: string) => Promise<void>} [onImage] told about every image that a gun uses
 */
export function gunContext(gltf, onImage = async () => {}) {
  return {
    settings: { get: (key) => key === 'quality' ? 'ultra' : undefined }, // Ultra never resizes an image.
    assets: {
      gltf,
      texture: async (path) => { await onImage(path); return new Texture(); },
      buffer: async (path) => { await onImage(path); return new ArrayBuffer(0); },
    },
  };
}
