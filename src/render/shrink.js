/**
 * Keeps uncompressed textures inside the memory budget of an integrated GPU.
 *
 * A 2K RGBA texture takes 21 MB with its mip levels, and guns and soldiers bring dozens. Before anything is
 * uploaded, normal and surface maps are halved to 1K, where the loss does not show at 1080p. Colour maps of the
 * first-person scene stay sharp on `high`. `ultra` keeps everything. A larger preset takes effect after a reload.
 */
const LIMIT = 1024;

/** Apply the same surface-map size policy before packing channels or uploading an image. */
export async function fitImage(image, limit = LIMIT) {
  const { width, height } = image, scale = limit / Math.max(width, height);
  if (scale >= 1) return image;
  return createImageBitmap(image, { resizeWidth: Math.round(width * scale), resizeHeight: Math.round(height * scale), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

/**
 * @param {import('three').WebGLRenderer} renderer
 * @param {{scene: import('three').Scene, viewScene: import('three').Scene}} scenes
 * @param {string} preset
 * @returns {Promise<number>} number of images made smaller
 */
export async function shrinkTextures(renderer, { scene, viewScene }, preset) {
  if (preset === 'ultra') return 0;
  const found = new Map();
  for (const root of [scene, viewScene]) root.traverse((object) => {
    for (const material of [object.material].flat()) if (material) for (const [name, texture] of Object.entries(material)) {
      if (!texture?.isTexture || texture.isRenderTargetTexture || texture.isDepthTexture || texture.isCompressedTexture || texture.isDataTexture) continue;
      // An ImageBitmap ignores flipY, so only textures that do not need it can be replaced.
      if (texture.flipY || !texture.image?.width || renderer.properties.get(texture).__webglTexture) continue;
      const hero = root === viewScene && name === 'map' && preset === 'high';
      const limit = Math.min(hero ? Infinity : LIMIT, texture.userData.maxSize ?? Infinity);
      const entry = found.get(texture.source) ?? { limit: 0, textures: new Set() };
      // Clones sharing a source must keep the largest size requested by any of its users.
      entry.limit = Math.max(entry.limit, limit);
      entry.textures.add(texture);
      found.set(texture.source, entry);
    }
  });
  let count = 0;
  await Promise.all([...found].map(async ([source, { limit, textures }]) => {
    const image = await fitImage(source.data, limit);
    if (image === source.data) return;
    source.data = image;
    for (const texture of textures) texture.needsUpdate = true;
    count += 1;
  }));
  return count;
}
