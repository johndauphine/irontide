/**
 * Fine surface grain that the baked maps are too coarse to hold.
 *
 * Two small tiles are generated once: one for guns (metal grain and moulded polymer) and one for gloves (leather and
 * knit). Each tile keeps two tangent slopes in RG and BA. The surface map's metal channel picks between them, so a
 * receiver, a stock and a glove never share one pattern. Seen from far away the mip levels average the grain to nothing.
 */
import * as THREE from 'three';

const SIZE = 256;

/** Small repeatable random generator, so every session shows the same surface. */
function random(seed) {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Box blur with wrap-around, run three times to come close to a Gaussian. */
function blur(source, radius) {
  let from = source, to = new Float32Array(from.length);
  for (let pass = 0; pass < 6; pass += 1) {
    const step = pass % 2 ? SIZE : 1, across = pass % 2 ? 1 : SIZE;
    for (let line = 0; line < SIZE; line += 1) for (let i = 0; i < SIZE; i += 1) {
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) sum += from[line * across + ((i + k + SIZE) % SIZE) * step];
      to[line * across + i * step] = sum / (radius * 2 + 1);
    }
    [from, to] = [to === source ? new Float32Array(from.length) : to, from === source ? new Float32Array(from.length) : from];
  }
  return from;
}

function normalise(field) {
  let sum = 0; for (const v of field) sum += v;
  const mean = sum / field.length; let square = 0;
  for (const v of field) square += (v - mean) ** 2;
  const scale = 1 / Math.sqrt(square / field.length);
  return field.map((v) => (v - mean) * scale);
}

/** Even grain of one size: fine noise without its slow part, which would read as wrinkles. */
function speckle(seed, radius) {
  const next = random(seed), raw = Float32Array.from({ length: SIZE * SIZE }, next), fine = blur(raw, radius), slow = blur(raw, radius + 2);
  return normalise(fine.map((v, i) => v - slow[i]));
}

/** Distance to the border between random cells: the pebbles of leather. */
function pebbles(seed, count) {
  const next = random(seed), points = Array.from({ length: count }, () => [next() * SIZE, next() * SIZE]), out = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    let first = 1e9, second = 1e9;
    for (const [px, py] of points) {
      const dx = Math.abs(px - x), dy = Math.abs(py - y), ex = Math.min(dx, SIZE - dx), ey = Math.min(dy, SIZE - dy), d = ex * ex + ey * ey;
      if (d < first) { second = first; first = d; } else if (d < second) second = d;
    }
    out[y * SIZE + x] = Math.min(1, (Math.sqrt(second) - Math.sqrt(first)) / 5);
  }
  return normalise(out);
}

/** Interlocked loops of a knitted fabric. */
function knit() {
  const out = new Float32Array(SIZE * SIZE), wales = 32, courses = 40;
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const u = (x / SIZE) * wales, v = (y / SIZE) * courses, side = (u % 1) - 0.5;
    out[y * SIZE + x] = Math.sqrt(Math.max(0, 1 - (side * 2) ** 2)) * (0.55 + 0.45 * Math.sin((v + Math.abs(side) * 1.6) * Math.PI * 2));
  }
  return normalise(out);
}

function tile(one, two, strengthOne, strengthTwo) {
  const data = new Uint8Array(SIZE * SIZE * 4), at = (f, x, y) => f[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  const pack = (v) => Math.max(0, Math.min(255, Math.round(127.5 + v * 127.5)));
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const o = (y * SIZE + x) * 4;
    data[o] = pack((at(one, x - 1, y) - at(one, x + 1, y)) * strengthOne); data[o + 1] = pack((at(one, x, y + 1) - at(one, x, y - 1)) * strengthOne);
    data[o + 2] = pack((at(two, x - 1, y) - at(two, x + 1, y)) * strengthTwo); data[o + 3] = pack((at(two, x, y + 1) - at(two, x, y - 1)) * strengthTwo);
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 8; texture.needsUpdate = true;
  return texture;
}

const BUILD = {
  gun: () => tile(speckle(5, 1), speckle(9, 1), 0.035, 0.075),
  glove: () => tile(pebbles(21, 900), knit(), 0.16, 0.30),
};
const tiles = new Map();
/** @param {'gun'|'glove'} kind */
export const detailTile = (kind) => { if (!tiles.has(kind)) tiles.set(kind, BUILD[kind]()); return tiles.get(kind); };

/** Shader edits. `repeat` is how often the tile fits into the texture set, about one tile every 30 mm. */
export function addDetail(shader, kind, repeat) {
  shader.uniforms.detailTile = { value: detailTile(kind) }; shader.uniforms.detailRepeat = { value: repeat };
  // Channel choice: guns store metal there, gloves store 0 for leather and rubber parts and 0.5 or more for knit.
  const pick = kind === 'gun' ? 'smoothstep( 0.08, 0.2, texelRoughness.b )' : '1.0 - smoothstep( 0.2, 0.4, texelRoughness.b )';
  const amount = kind === 'gun' ? '1.0' : '1.0 - smoothstep( 0.6, 0.8, texelRoughness.b )';
  // Coated metal and polymer shine less than bare dielectrics of the same smoothness, so low sun must not wash them out.
  if (kind === 'gun') shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n\tmaterial.specularColorBlended *= mix( 0.55, 1.0, smoothstep( 0.5, 0.8, metalnessFactor ) );');
  shader.fragmentShader = `uniform sampler2D detailTile; uniform float detailRepeat;\n${shader.fragmentShader
    .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', `mapN.xy *= normalScale;
  vec4 grain = texture2D( detailTile, vNormalMapUv * detailRepeat ) * 2.0 - 1.0;
  mapN.xy += mix( grain.ba, grain.rg, ${pick} ) * ( ${amount} );`))}`;
}
