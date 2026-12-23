/**
 * Loads one gun and exposes its moving parts: bolt or slide, magazine, pump, optic and the hand grips.
 */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addDetail } from './detail.js';
import { createRedDot, createScope } from './optics.js';

const ROOT = 'weapons/';
const SILENT = 0.85; // Dark finishes keep their colour under a bright sky.
const CLOTH = new Set(['glove', 'sleeve']);
/** How often the fine grain tile repeats over each texture set, about once per 20 mm of surface. */
const GRAIN = { carbine: 34, red_dot: 10, scope: 18, polymag: 22, rail: 8, pistol: 18, glove: 13, sleeve: 17, smg_main: 28, smg_mag: 14, shotgun_main: 32, marksman_main: 38, marksman_mag: 14 };

/**
 * A magnifying scope shows the world through its whole eyepiece, never the inside of its own tube or the barrel.
 * While `open` is 1, every first-person material leaves out what lies behind the eyepiece as seen from the eye.
 * `window` holds the centre and radius of the eyepiece as tangents, and its distance from the eye.
 */
export const TUNNEL = { open: { value: 0 }, window: { value: new THREE.Vector4(0, 0, 0.2, 0.1) } };
const TUNNEL_CUT = /* glsl */`
if ( tunnelOpen > 0.5 && vViewPosition.z > tunnelWindow.w && distance( vViewPosition.xy / vViewPosition.z, tunnelWindow.xy ) < tunnelWindow.z ) discard;
#include <clipping_planes_fragment>`;

/** Standard material from the `<stem>_color/normal/orm.webp` triple. */
export async function loadMaterial(assets, stem, options = {}) {
  const load = (suffix, srgb = false) => assets.texture(`${ROOT}${stem}_${suffix}.webp`, { srgb, flipY: false, repeat: true });
  const [map, normalMap, orm] = await Promise.all([load('color', true), load('normal'), load('orm')]);
  // The optic housings sit out of focus when magnified. Their glass and aiming
  // marks are procedural, so shrinking the painted housing keeps the sight crisp.
  if (stem === 'red_dot' || stem === 'scope') map.userData.maxSize = 1024;
  // These small, moving props only fill a fraction of the frame during a reload.
  if (stem === 'polymag' || stem.endsWith('_mag') || stem === 'frag') {
    normalMap.userData.maxSize = orm.userData.maxSize = 512;
  }
  const material = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: orm, metalnessMap: orm, aoMap: orm, metalness: 1, roughness: 1, envMapIntensity: SILENT, ...options });
  material.name = stem;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tunnelOpen = TUNNEL.open; shader.uniforms.tunnelWindow = TUNNEL.window;
    shader.fragmentShader = `uniform float tunnelOpen; uniform vec4 tunnelWindow;\n${shader.fragmentShader.replace('#include <clipping_planes_fragment>', TUNNEL_CUT)}`;
    if (GRAIN[stem]) addDetail(shader, CLOTH.has(stem) ? 'glove' : 'gun', GRAIN[stem]);
  };
  material.customProgramCacheKey = () => `weapon-${!GRAIN[stem] ? 'plain' : CLOTH.has(stem) ? 'glove' : 'gun'}`;
  return material;
}

/** Texture sets are shared between guns, for example the red dot. */
const materials = new Map();
const material = (assets, stem) => {
  if (!materials.has(stem)) materials.set(stem, loadMaterial(assets, stem));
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

  async load(assets) {
    const { files, sight } = this.definition;
    const stem = files.kit ?? files.gun.replace('.glb', '');
    const gltf = await assets.gltf(`${ROOT}${stem}.glb`);
    for (const node of gltf.scene.children) {
      const [part, set] = node.name.split('__');
      const mesh = new THREE.Mesh(node.geometry, await material(assets, set ? `${stem}_${set}` : stem));
      this.#part(part === 'slide' ? 'bolt' : part).add(mesh);
    }
    if (files.magazine) {
      const extra = await assets.gltf(`${ROOT}${files.magazine}.glb`);
      this.#part('magazine').add(new THREE.Mesh(extra.scene.children[0].geometry, await material(assets, files.magazine)));
    }
    if (files.rail) {
      const rail = await assets.gltf(`${ROOT}rail.glb`);
      const mesh = new THREE.Mesh(rail.scene.children[0].geometry, await material(assets, 'rail'));
      mesh.position.fromArray(files.rail); this.#part('body').add(mesh);
    }
    if (files.optic) {
      const optic = await assets.gltf(`${ROOT}${files.optic}.glb`);
      const holder = this.#part('optic');
      holder.position.fromArray(sight.optic);
      holder.add(new THREE.Mesh(optic.scene.children[0].geometry, await material(assets, files.optic)));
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
