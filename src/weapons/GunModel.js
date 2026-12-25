/**
 * Loads one gun and exposes its moving parts: bolt or slide, magazine, pump, optic and the hand grips.
 */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addDetail } from './detail.js';
import { createRedDot, createScope } from './optics.js';
import { fitImage } from '../render/shrink.js';

const ROOT = 'weapons/';
const SILENT = 0.85; // Dark finishes keep their colour under a bright sky.
/** How often the fine grain tile repeats over each texture set, about once per 20 mm of surface. The glove maps hold their own weave. */
const GRAIN = { carbine: 34, red_dot: 10, scope: 18, polymag: 22, rail: 8, pistol: 18, smg_main: 28, smg_mag: 14, shotgun_main: 32, marksman_main: 38, marksman_mag: 14 };

/**
 * A magnifying scope shows the world through its whole eyepiece, never the inside of its own tube or the barrel.
 * While `open` is 1, every first-person material leaves out what lies behind the eyepiece as seen from the eye.
 * `window` holds the centre and radius of the eyepiece as tangents, and its distance from the eye.
 */
export const TUNNEL = { open: { value: 0 }, window: { value: new THREE.Vector4(0, 0, 0.2, 0.1) } };
const TUNNEL_CUT = /* glsl */`
if ( tunnelOpen > 0.5 && vViewPosition.z > tunnelWindow.w && distance( vViewPosition.xy / vViewPosition.z, tunnelWindow.xy ) < tunnelWindow.z ) discard;
#include <clipping_planes_fragment>`;

/** Preserve all six authored channels. Normal Z uses the spare byte in the surface map,
 * so filtering (including mip generation) still averages the original Z values. */
export function packChannels(normal, surface) {
  const xy = new Uint8Array(normal.length / 2);
  for (let i = 0; i < normal.length; i += 4) {
    xy[i / 2] = normal[i]; xy[i / 2 + 1] = normal[i + 1];
    surface[i + 3] = normal[i + 2];
  }
  return xy;
}

/** Pack only matching, opaque data maps. Keep the original images if their layouts differ. */
async function surfaceMaps({ assets, settings }, stem) {
  const small = stem === 'polymag' || stem.endsWith('_mag') || stem === 'frag';
  const limit = settings.get('quality') === 'ultra' ? Infinity : small ? 512 : undefined;
  const load = async (suffix) => {
    const blob = new Blob([await assets.buffer(`${ROOT}${stem}_${suffix}.webp`)], { type: 'image/webp' });
    const source = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const fitted = await fitImage(source, limit);
    if (source !== fitted) source.close();
    return fitted;
  };
  const [normal, surface] = await Promise.all([load('normal'), load('orm')]);
  const { width, height } = normal;
  const finish = texture => {
    texture.flipY = false;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true; texture.anisotropy = assets.maxAnisotropy; texture.needsUpdate = true;
    return texture;
  };
  const context = new OffscreenCanvas(width, height).getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context || surface.width !== width || surface.height !== height) return [normal, surface].map(image => finish(new THREE.Texture(image)));
  const pixels = image => {
    context.drawImage(image, 0, 0); image.close();
    return new Uint8Array(context.getImageData(0, 0, width, height).data.buffer);
  };
  const orm = pixels(surface), xy = packChannels(pixels(normal), orm);
  return [finish(new THREE.DataTexture(xy, width, height, THREE.RGFormat)), finish(new THREE.DataTexture(orm, width, height))];
}

/** Standard material from the `<stem>_color/normal/orm.webp` triple. */
export async function loadMaterial(ctx, stem, options = {}) {
  const [map, [normalMap, orm]] = await Promise.all([
    ctx.assets.texture(`${ROOT}${stem}_color.webp`, { srgb: true, flipY: false, repeat: true }), surfaceMaps(ctx, stem),
  ]);
  // The optic housings sit out of focus when magnified. Their glass and aiming
  // marks are procedural, so shrinking the painted housing keeps the sight crisp.
  if (stem === 'red_dot' || stem === 'scope') map.userData.maxSize = 1024;
  const material = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: orm, metalnessMap: orm, aoMap: orm, metalness: 1, roughness: 1, envMapIntensity: SILENT, ...options });
  material.name = stem;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tunnelOpen = TUNNEL.open; shader.uniforms.tunnelWindow = TUNNEL.window;
    shader.fragmentShader = `uniform float tunnelOpen; uniform vec4 tunnelWindow;\n${shader.fragmentShader.replace('#include <clipping_planes_fragment>', TUNNEL_CUT)}`;
    if (GRAIN[stem]) addDetail(shader, 'gun', GRAIN[stem]);
    // Override three's reconstructed Z before applying the normal scale and grain.
    if (normalMap.format === THREE.RGFormat) shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps)
      .replace('mapN.xy *= normalScale;', 'mapN.z = texelRoughness.a * 2.0 - 1.0; mapN.xy *= normalScale;');
  };
  material.customProgramCacheKey = () => `weapon-${GRAIN[stem] ? 'gun' : 'plain'}`;
  return material;
}

/** Texture sets are shared between guns, for example the red dot. */
const materials = new Map();
const material = (ctx, stem) => {
  if (!materials.has(stem)) materials.set(stem, loadMaterial(ctx, stem));
  return materials.get(stem);
};

function dress(object) {
  object.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; } });
  return object;
}

export class GunModel {
  constructor(definition) {
    this.definition = definition;
    this.group = new THREE.Group();
    this.group.name = `gun-${definition.id}`;
    /** Named moving parts, each a group whose rest transform is identity. */
    this.parts = {};
    this.glass = null;
    this.surface = null;
    this.textures = new Set();
  }

  async load(ctx) {
    const { assets } = ctx;
    const { files, sight } = this.definition;
    const stem = files.kit ?? files.gun.replace('.glb', '');
    const gltf = await assets.gltf(`${ROOT}${stem}.glb`);
    for (const node of gltf.scene.children) {
      const [part, set] = node.name.split('__');
      const mesh = new THREE.Mesh(node.geometry, await material(ctx, set ? `${stem}_${set}` : stem));
      this.#part(part === 'slide' ? 'bolt' : part).add(mesh);
    }
    if (files.magazine) {
      const extra = await assets.gltf(`${ROOT}${files.magazine}.glb`);
      this.#part('magazine').add(new THREE.Mesh(extra.scene.children[0].geometry, await material(ctx, files.magazine)));
    }
    if (files.rail) {
      const rail = await assets.gltf(`${ROOT}rail.glb`);
      const mesh = new THREE.Mesh(rail.scene.children[0].geometry, await material(ctx, 'rail'));
      mesh.position.fromArray(files.rail); this.#part('body').add(mesh);
    }
    if (files.optic) {
      const optic = await assets.gltf(`${ROOT}${files.optic}.glb`);
      const holder = this.#part('optic');
      holder.position.fromArray(sight.optic);
      holder.add(new THREE.Mesh(optic.scene.children[0].geometry, await material(ctx, files.optic)));
      this.glass = files.optic === 'scope' ? createScope() : createRedDot();
      dress(holder);
      holder.add(this.glass.group);
    }
    for (const [name, part] of Object.entries(this.parts)) if (name !== 'optic') dress(part);
    this.group.traverse((node) => {
      if (!node.isMesh) return;
      for (const value of Object.values(node.material)) if (value?.isTexture) this.textures.add(value);
    });
    this.surface = new GunSurface(this);
    return this;
  }

  #part(name) {
    if (!this.parts[name]) { this.parts[name] = new THREE.Group(); this.parts[name].name = name; this.group.add(this.parts[name]); }
    return this.parts[name];
  }
}

/** Distance from a point in gun space to the metal, used to close the fingers around the grips. */
class GunSurface {
  #hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  #probe = new THREE.Vector3();

  constructor(gun) {
    const pick = (names) => {
      const list = [];
      for (const name of names) gun.parts[name]?.traverse((o) => { if (o.isMesh && !o.material.isShaderMaterial) { const g = new THREE.BufferGeometry(); g.setAttribute('position', o.geometry.attributes.position.clone()); g.setIndex(o.geometry.index.clone()); list.push(g); } });
      return list.length ? new MeshBVH(mergeGeometries(list.map((g) => g.toNonIndexed()))) : null;
    };
    this.trees = { frame: pick(['body', 'bolt', 'handle', 'pump']), magazine: pick(['magazine']) };
    this.mirror = 1; this.which = 'frame';
  }

  distance(point) {
    const tree = this.trees[this.which];
    this.#probe.copy(point); this.#probe.x *= this.mirror;
    return tree?.closestPointToPoint(this.#probe, this.#hit)?.distance ?? 9;
  }

  dispose() { this.trees = {}; }
}
