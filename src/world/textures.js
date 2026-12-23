/**
 * Loads the texture arrays of the level.
 *
 * tools/level_textures.py writes one KTX2 file per layer. Here the transcoded layers are joined into
 * one `CompressedArrayTexture` per set and map, so that thousands of props share a few materials.
 */
import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('world');
const pad = (n) => String(n).padStart(2, '0');

/** Join single textures with equal size and format into one array texture. */
function join(layers, firstMip) {
  const [first] = layers;
  const mipmaps = first.mipmaps.slice(firstMip).map(({ width, height, data }, level) => {
    const bytes = new Uint8Array(data.byteLength * layers.length);
    layers.forEach((layer, i) => {
      const part = layer.mipmaps[firstMip + level].data;
      bytes.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), i * data.byteLength);
    });
    return { width, height, data: bytes };
  });
  const { width, height } = mipmaps[0];
  return Object.assign(new THREE.CompressedArrayTexture(mipmaps, width, height, layers.length, first.format, first.type), { colorSpace: first.colorSpace });
}

/**
 * @param {object} ctx engine context
 * @param {{arch: number, prop: number, cut: number}} counts layers per set
 * @returns {Promise<Record<string, THREE.CompressedArrayTexture>>} for example `arch_c`, `prop_n`, `cut_c`
 */
export async function loadTextureArrays(ctx, counts) {
  const loader = new KTX2Loader().setTranscoderPath('./assets/level/basis/').setWorkerLimit(4).detectSupport(ctx.render.renderer);
  // BC1 needs half the memory of BC7, and the source (ETC1S) has no more detail than BC1 can hold.
  const config = loader.workerConfig;
  if (config.dxtSupported) config.bptcSupported = false;
  else if (config.etc2Supported) config.astcSupported = false;
  const sets = [['arch', 'c'], ['arch', 'n'], ['arch', 'r'], ['prop', 'c'], ['prop', 'n'], ['prop', 'r'], ['cut', 'c'], ['cut', 'n']];
  const out = {};
  const quality = ctx.settings.get('quality');
  await Promise.all(sets.map(async ([set, map]) => {
    const layers = await Promise.all(Array.from({ length: counts[set] }, async (_, i) => {
      const buffer = await ctx.assets.buffer(`level/tex/${set}${pad(i)}_${map}.ktx2`);
      return new Promise((resolve, reject) => { loader.parse(buffer, resolve, reject); });
    }));
    // Keep the lettering and architectural colour maps sharp. Smaller presets can
    // use the prefiltered mip for secondary surfaces without decoding any pixels.
    const trim = quality === 'low' ? (map !== 'c' || set === 'prop')
      : quality === 'medium' && (map === 'r' || (set !== 'arch' && map === 'n'));
    const texture = join(layers, trim && layers[0].mipmaps.length > 1 ? 1 : 0);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false; texture.anisotropy = ctx.assets.maxAnisotropy; texture.needsUpdate = true;
    out[`${set}_${map}`] = texture;
  }));
  loader.dispose();
  log.info(`texture arrays loaded, format ${out.arch_c.format}`);
  return out;
}
