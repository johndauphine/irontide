/**
 * Test-only WebGL2 allocation census. Install with Playwright addInitScript before navigation.
 * Counts live application textures and renderbuffers, independent of three's scene graph.
 * Excludes the browser swap chain, driver padding, transient driver copies, buffers and CPU images.
 */
export function watchStorage() {
  const proto = WebGL2RenderingContext.prototype;
  const ids = new WeakMap(), live = new Map(), unknown = new Set();
  const binding = { 3553: 0x8069, 35866: 0x8c1d, 32879: 0x806a, 34067: 0x8514 };
  const cube = target => target >= 0x8515 && target < 0x851b;
  const formats = new Map();
  for (const [size, names] of Object.entries({
    1: 'R8 R8_SNORM R8UI R8I RED ALPHA LUMINANCE',
    2: 'RG8 RG R16F R16UI R16I RG8UI RG8I RGB565 RGB5_A1 RGBA4 DEPTH_COMPONENT16',
    3: 'RGB8 SRGB8 RGB DEPTH_COMPONENT24',
    4: 'RGBA8 SRGB8_ALPHA8 RGB10_A2 R11F_G11F_B10F RGB9_E5 RG16F RGBA R32F R32UI R32I RGBA8UI RGBA8I DEPTH_COMPONENT32F DEPTH24_STENCIL8',
    6: 'RGB16F', 8: 'RGBA16F RG32F RG32UI RG32I RGBA16UI RGBA16I DEPTH32F_STENCIL8',
    12: 'RGB32F', 16: 'RGBA32F RGBA32UI RGBA32I',
  })) for (const name of names.split(' ')) if (proto[name] != null) formats.set(proto[name], [name, Number(size), 1]);
  for (const [fmt, name, bytes] of [
    [0x83f0,'BC1',8],[0x83f1,'BC1A',8],[0x83f2,'BC2',16],[0x83f3,'BC3',16],
    [0x8c4c,'BC1-sRGB',8],[0x8c4d,'BC1A-sRGB',8],[0x8c4e,'BC2-sRGB',16],[0x8c4f,'BC3-sRGB',16],
    [0x8dbb,'BC4',8],[0x8dbd,'BC5',16],[0x8e8c,'BC7',16],[0x8e8d,'BC7-sRGB',16],
    [0x9274,'ETC2',8],[0x9275,'ETC2-sRGB',8],[0x9278,'ETC2A',16],[0x9279,'ETC2A-sRGB',16],
    [0x93b0,'ASTC4',16],[0x93d0,'ASTC4-sRGB',16],
  ]) formats.set(fmt, [name, bytes, 4]);
  let seq = 0, total = 0, peak = 0, created = 0, released = 0;
  function erase(object) {
    const id = ids.get(object), old = live.get(id);
    if (old) { total -= old.bytes; released += old.bytes; live.delete(id); }
  }
  function store(gl, target, fmt, w, h, layers, levels, samples = 1, level = 0, immutable = true) {
    levels = Math.trunc(levels); // WebIDL converts GLsizei before allocating.
    const rb = target === gl.RENDERBUFFER, face = cube(target) ? target - 0x8515 : 0;
    if (cube(target)) target = gl.TEXTURE_CUBE_MAP;
    const object = gl.getParameter(rb ? gl.RENDERBUFFER_BINDING : binding[target]);
    if (!object) return;
    if (!ids.has(object)) ids.set(object, ++seq);
    const id = ids.get(object), kind = rb ? 'buffer' : target === gl.TEXTURE_2D_ARRAY ? 'array' :
      target === gl.TEXTURE_3D ? 'volume' : target === gl.TEXTURE_CUBE_MAP ? 'cube' : 'texture';
    if (rb) samples = Math.max(1, gl.getRenderbufferParameter(target, gl.RENDERBUFFER_SAMPLES));
    if (!formats.has(fmt)) unknown.add(fmt);
    const [format, bytes, block] = formats.get(fmt) ?? [String(fmt), 0, 1];
    if (immutable) erase(object);
    const row = live.get(id) ?? { id, kind, format, w, h, layers, levels: 0, samples, bytes: 0, images: {} };
    for (let i = 0; i < levels; ++i) {
      const layerCount = kind === 'volume' ? Math.max(1, layers >> i) : layers;
      const size = Math.ceil(Math.max(1, w >> i) / block) * Math.ceil(Math.max(1, h >> i) / block)
        * layerCount * samples * bytes * (kind === 'cube' && immutable ? 6 : 1);
      const key = face * 32 + i + level;
      const previous = row.images[key] ?? 0;
      row.bytes += size - previous; total += size - previous; created += size; released += previous;
      row.images[key] = size;
    }
    row.levels = Math.max(row.levels, levels + level); live.set(id, row); peak = Math.max(total, peak);
  }
  function hook(name, change) {
    const orig = proto[name];
    proto[name] = function (...args) {
      const result = orig.apply(this, args);
      if (this.canvas.id === 'game') change(this, ...args);
      return result;
    };
  }
  hook('texStorage2D', (gl, t, count, fmt, w, h) => store(gl, t, fmt, w, h, 1, count));
  hook('texStorage3D', (gl, t, count, fmt, w, h, d) => store(gl, t, fmt, w, h, d, count));
  for (const name of ['texImage2D', 'compressedTexImage2D', 'copyTexImage2D']) {
    hook(name, (gl, t, level, fmt, ...a) => {
      const source = a.length === 3 ? a[2] : null;
      const [w, h] = source ? [source.width, source.height] : name === 'copyTexImage2D' ? a.slice(2, 4) : a;
      store(gl, t, fmt, w, h, 1, 1, 1, level, false);
    });
  }
  for (const name of ['texImage3D', 'compressedTexImage3D']) {
    hook(name, (gl, t, l, fmt, w, h, d) => store(gl, t, fmt, w, h, d, 1, 1, l, false));
  }
  hook('generateMipmap', (gl, t) => {
    const row = live.get(ids.get(gl.getParameter(binding[t])));
    if (!row || row.levels !== 1 || Math.max(row.w, row.h) < 2) return;
    const fmt = [...formats].find(([, spec]) => spec[0] === row.format)[0];
    store(gl, t, fmt, row.w, row.h, row.layers, 1 + Math.floor(Math.log2(Math.max(row.w, row.h))));
  });
  hook('renderbufferStorage', (gl, t, fmt, w, h) => store(gl, t, fmt, w, h, 1, 1));
  hook('renderbufferStorageMultisample', (gl, t, s, fmt, w, h) => store(gl, t, fmt, w, h, 1, 1, s));
  for (const name of ['deleteTexture', 'deleteRenderbuffer']) hook(name, (gl, object) => erase(object));
  window.storageCensus = {
    get total() { return total; },
    id: obj => ids.get(obj),
    resetPeak() { peak = total; },
    read() { return { total, peak, created, released, unknown: [...unknown], rows: [...live.values()].map(({ images, ...s }) => s) }; },
  };
}
