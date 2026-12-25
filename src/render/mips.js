/** Compare whole immutable KTX2 payloads at load time. Matching the top level alone
 * could change a distant surface because the lower mip levels are artist-supplied. */
export function sameMips(a, b) {
  if (!a?.isCompressedTexture || !b?.isCompressedTexture || a.format !== b.format || a.type !== b.type
    || a.colorSpace !== b.colorSpace || !a.mipmaps.length || a.mipmaps.length !== b.mipmaps.length) return false;
  return a.mipmaps.every(({ width, height, data }, i) => {
    const mip = b.mipmaps[i];
    if (width !== mip.width || height !== mip.height || data.length !== mip.data.length) return false;
    for (let j = 0; j < data.length; j++) if (data[j] !== mip.data[j]) return false;
    return true;
  });
}

/** Map each authored page to its unique slot. All maps on the page have to agree. */
export function uniquePages(pages) {
  const unique = [];
  const indices = pages.map(page => {
    const found = unique.findIndex(other => page.length === other.length && page.every((t, i) => sameMips(t, other[i])));
    if (found >= 0) return found;
    return unique.push(page) - 1;
  });
  return { unique, indices };
}
