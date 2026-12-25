/**
 * Loads the texture arrays of the level.
 *
 * tools/level_textures.py writes one KTX2 file per layer. Here the transcoded layers are joined into
 * one `CompressedArrayTexture` per set and map, so that thousands of props share a few materials.
 */
import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { createLogger } from '../core/logger.js';
import { uniquePages } from '../render/mips.js';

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
 * @returns {Promise<{maps: Record<string, THREE.CompressedArrayTexture>, pages: object}>} maps and page indices for the vertex streams
 */
export async function loadTextureArrays(ctx, counts) {
  const loader = new KTX2Loader().setTranscoderPath('./assets/level/basis/').setWorkerLimit(4).detectSupport(ctx.render.renderer);
  // BC1 needs half the memory of BC7, and the source (ETC1S) has no more detail than BC1 can hold.
  const config = loader.workerConfig;
  if (config.dxtSupported) config.bptcSupported = false;
  else if (config.etc2Supported) config.astcSupported = false;
  const sets = { arch: ['c', 'n', 'r'], prop: ['c', 'n', 'r'], cut: ['c', 'n'] };
  const out = {}, pages = {};
  const quality = ctx.settings.get('quality');
  await Promise.all(Object.entries(sets).map(async ([set, channels]) => {
    const load = async (i, map) => {
      const buffer = await ctx.assets.buffer(`level/tex/${set}${pad(i)}_${map}.ktx2`);
      return new Promise((resolve, reject) => { loader.parse(buffer, resolve, reject); });
    };
    const all = await Promise.all(Array.from({ length: counts[set] }, (_, i) => Promise.all(channels.map(map => load(i, map)))));
    // Ground blending and relief depend on named architectural layer numbers. Only
    // props and cutouts can be renumbered entirely in the geometry, once at load time.
    const { unique, indices } = set === 'arch' ? { unique: all } : uniquePages(all);
    pages[set] = indices;
    channels.forEach((map, channel) => {
      const layers = unique.map(page => page[channel]);
      // Keep lettering sharp. Smaller presets use prefiltered mips on secondary surfaces.
      const trim = quality === 'low' ? (map !== 'c' || set === 'prop')
        : quality === 'medium' && (map === 'r' || (set !== 'arch' && map === 'n'));
      const texture = join(layers, trim && layers[0].mipmaps.length > 1 ? 1 : 0);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false; texture.anisotropy = ctx.assets.maxAnisotropy; texture.needsUpdate = true;
      out[`${set}_${map}`] = texture;
    });
  }));
  loader.dispose();
  log.info(`texture arrays loaded, format ${out.arch_c.format}`);
  return { maps: out, pages };
}
