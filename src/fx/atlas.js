/**
 * Loads the effect textures into texture arrays, one flipbook frame per layer.
 *
 * With a layer per frame nothing bleeds between frames in the mip levels, and one draw call can show
 * every kind of particle. The layout of the files is described in tools/fx_pack.py and fx_decals.py.
 */
import * as THREE from 'three';

const DIR = 'fx/';

/** Decode an image to raw bytes, without colour conversion. */
async function pixels(assets, path, half = false) {
  const blob = new Blob([await assets.buffer(DIR + path)], { type: 'image/webp' });
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const scale = half ? 0.5 : 1;
  const canvas = new OffscreenCanvas(bitmap.width * scale, bitmap.height * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { data: context.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width };
}

/** Copy channels of a tile grid into the layers of an array, flipping rows so that v points up. `step` skips pixels. */
function copyTiles(source, columns, tile, count, target, size, start, map) {
  const step = tile / size;
  for (let index = 0; index < count; index += 1) {
    const left = (index % columns) * tile, top = Math.floor(index / columns) * tile;
    let out = (start + index) * size * size * 4;
    for (let y = size - 1; y >= 0; y -= 1) {
      let from = ((top + y * step) * source.width + left) * 4;
      for (let x = 0; x < size; x += 1, out += 4, from += 4 * step) {
        for (const [a, b] of map) target[out + b] = source.data[from + a];
      }
    }
  }
}

function arrayTexture(data, size, layers, { srgb = false, anisotropy = 1 } = {}) {
  const texture = new THREE.DataArrayTexture(data, size, size, layers);
  texture.format = THREE.RGBAFormat; texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.generateMipmaps = true; texture.anisotropy = anisotropy; texture.needsUpdate = true;
  return texture;
}

/** One texel per layer with the filled part of its picture: left, bottom, right, top, from -1 to 1. */
function boundsTexture(bounds, layers) {
  const texture = new THREE.DataTexture(Float32Array.from(bounds.flat()), layers, 1, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Particle flipbooks.
 * `main` holds light from the right, heat, light from the left, opacity. `low` holds light from the top,
 * light from behind and motion. Colour books keep the square root of their colour in `main`.
 * @returns {Promise<{main: THREE.DataArrayTexture, low: THREE.DataArrayTexture, books: object, bounds: THREE.DataTexture}>}
 */
export async function loadFlipbooks(assets, small) {
  const info = await assets.json(`${DIR}flipbooks.json`);
  const size = small ? 128 : 256, half = size / 2, { layers, columns } = info;
  // Colour-only sprites at the end of the book never sample lighting or motion. Keep layer IDs.
  const litLayers = Math.max(1, ...Object.values(info.books).filter(b => b.kind !== 'color').map(b => b.start + b.count));
  const main = new Uint8Array(size * size * 4 * layers), low = new Uint8Array(half * half * 4 * litLayers).fill(128);
  await Promise.all(Object.entries(info.books).map(async ([name, book]) => {
    const { start, count } = book;
    copyTiles(await pixels(assets, `${name}_main.webp`, small), columns, size, count, main, size, start, [[0, 0], [1, 1], [2, 2]]);
    if (book.kind === 'color') return;
    copyTiles(await pixels(assets, `${name}_alpha.webp`, small), columns, size, count, main, size, start, [[0, 3]]);
    copyTiles(await pixels(assets, `${name}_low.webp`, small), columns, half, count, low, half, start, [[0, 0], [1, 1]]);
    // Motion is stored at a quarter of the size of `main`. Widen it before copying.
    const motion = await pixels(assets, `${name}_motion.webp`);
    if (small) {
      copyTiles(motion, columns, 64, count, low, half, start, [[0, 2], [1, 3]]);
      return;
    }
    const wide = { data: new Uint8Array(motion.data.length * 4), width: motion.width * 2 };
    for (let y = 0, o = 0; y < motion.data.length / motion.width / 2; y += 1) {
      for (let x = 0; x < wide.width; x += 1, o += 4) {
        const from = ((y >> 1) * motion.width + (x >> 1)) * 4;
        wide.data[o] = motion.data[from]; wide.data[o + 1] = motion.data[from + 1];
      }
    }
    copyTiles(wide, columns, 128, count, low, half, start, [[0, 2], [1, 3]]);
  }));
  return { main: arrayTexture(main, size, layers), low: arrayTexture(low, half, litLayers), books: info.books, bounds: boundsTexture(info.bounds, layers) };
}

/**
 * Decal textures. `color` holds colour and opacity, `relief` the normal's x and y, the height and bare metal.
 * @returns {Promise<{color: THREE.DataArrayTexture, relief: THREE.DataArrayTexture, surfaces: Record<string, number[]>}>}
 */
export async function loadDecals(assets) {
  const info = await assets.json(`${DIR}decals.json`);
  const { tile, columns, count } = info;
  const color = new Uint8Array(tile * tile * 4 * count), relief = new Uint8Array(tile * tile * 4 * count);
  const [base, mask, normal] = await Promise.all(['color', 'mask', 'normal'].map((k) => pixels(assets, `decals_${k}.webp`)));
  copyTiles(base, columns, tile, count, color, tile, 0, [[0, 0], [1, 1], [2, 2]]);
  copyTiles(mask, columns, tile, count, color, tile, 0, [[0, 3]]);
  copyTiles(normal, columns, tile, count, relief, tile, 0, [[0, 0], [1, 1]]);
  copyTiles(mask, columns, tile, count, relief, tile, 0, [[1, 2], [2, 3]]);
  const anisotropy = Math.min(4, assets.maxAnisotropy);
  return { color: arrayTexture(color, tile, count, { srgb: true, anisotropy }), relief: arrayTexture(relief, tile, count, { anisotropy }), surfaces: info.surfaces };
}
