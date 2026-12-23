/**
 * Loads everything the soldiers share: geometry with three levels of detail, KTX2 materials, guns
 * and motion capture. See tools/enemies_build.py for the binary format.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createLogger } from '../core/logger.js';
import { MotionLibrary, Pose } from './motion.js';
import { B, BONE_COUNT, RestSkeleton } from './skeleton.js';

const log = createLogger('enemies');
const ROOT = './assets/enemies/';
const LOOKS = ['rifleman', 'assaulter', 'heavy', 'marksman'];
const GUNS = ['rifle', 'smg', 'battle_rifle', 'marksman', 'pump_shotgun', 'lmg'];
const TYPES = { uint16: Uint16Array, int8: Int8Array, uint8: Uint8Array };

/** Which compressed formats this machine can sample, without needing the game's renderer. */
function describeSupport() {
  const context = document.createElement('canvas').getContext('webgl2');
  const names = new Set(context?.getSupportedExtensions() ?? []);
  const find = (name) => (names.has(name) ? name : names.has(`WEBKIT_${name}`) ? `WEBKIT_${name}` : null);
  return { isWebGPURenderer: false, extensions: { has: (name) => find(name) !== null, get: (name) => context?.getExtension(find(name) ?? name) } };
}

/**
 * A little more bounced light on the soldiers, strongest along their outline. Real men in shade are hard to see
 * against a dark wall, and a player who is shot by a shadow feels cheated. It scales with the light of the place.
 */
function liftFromBackground(material) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float soldierEdge = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );
      outgoingLight += reflectedLight.indirectDiffuse * ( 0.55 + 5.0 * soldierEdge * soldierEdge * soldierEdge );
      #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'soldier';
  return material;
}

export class SoldierAssets {
  constructor(ctx) {
    this.ctx = ctx;
    this.looks = {};
    this.guns = {};
  }

  async load() {
    const ktx2 = new KTX2Loader().setTranscoderPath(`${ROOT}basis/`).setWorkerLimit(2).detectSupport(describeSupport());
    const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
    const { assets } = this.ctx;
    const [motions, ...files] = await Promise.all([
      assets.buffer('enemies/motions.bin'),
      ...LOOKS.map((look) => assets.buffer(`enemies/${look}.bin`)),
    ]);
    LOOKS.forEach((look, i) => { this.looks[look] = this.#parse(files[i]); });
    const model = async (name) => loader.parseAsync(await assets.buffer(`enemies/${name}.glb`), ROOT);
    const [maps, guns] = await Promise.all([
      Promise.all(LOOKS.map((look) => model(`${look}_maps`))),
      Promise.all(GUNS.map((gun) => model(`gun_${gun}`))),
    ]);
    LOOKS.forEach((look, i) => { this.looks[look].materials = this.#materials(maps[i].scene); });
    GUNS.forEach((gun, i) => { this.guns[gun] = this.#gun(guns[i].scene); });
    ktx2.dispose();
    this.#motion(motions);
    log.info('soldiers loaded');
  }

  /** Two materials per look. Vertex colours carry the baked occlusion. */
  #materials(scene) {
    return ['body', 'gear'].map((name) => {
      const source = scene.getObjectByName(name);
      const mesh = source.isMesh ? source : source.getObjectByProperty('isMesh', true);
      const { material } = mesh;
      material.name = `soldier-${name}`;
      material.vertexColors = true;
      material.metalness = 1; material.roughness = 1;
      material.flatShading = false; // The loader sets it because the map container has no normals.
      material.normalScale.set(1, 1); // The loader flips Y for meshes without tangents. Ours have them.
      material.side = THREE.FrontSide;
      for (const map of [material.map, material.normalMap, material.roughnessMap, material.aoMap]) {
        map.anisotropy = 8;
        map.offset.set(0, 0); map.repeat.set(1, 1); // gltfpack adds a transform for its own quantised quads.
      }
      mesh.geometry.dispose();
      return liftFromBackground(material);
    });
  }

  /** Materials of a look in another shade. They share textures and shader programs, and are made once. */
  tinted(look, colour) {
    const entry = this.looks[look];
    entry.shades ??= new Map([[0xffffff, entry.materials]]);
    if (!entry.shades.has(colour)) {
      entry.shades.set(colour, entry.materials.map((source) => { const copy = liftFromBackground(source.clone()); copy.color.setHex(colour); return copy; }));
    }
    return entry.shades.get(colour);
  }

  #gun(scene) {
    scene.updateMatrixWorld(true);
    const parts = {};
    scene.traverse((node) => {
      if (!node.isMesh) return;
      let owner = node;
      while (owner.name !== 'gun' && owner.name !== 'magazine' && owner.parent) owner = owner.parent;
      const geometry = node.geometry.clone().applyMatrix4(node.matrixWorld);
      geometry.computeBoundingBox(); geometry.computeBoundingSphere();
      parts[owner.name === 'magazine' ? 'magazine' : 'gun'] = geometry;
      node.material.envMapIntensity = 1;
      parts.material = node.material;
    });
    const box = parts.gun.boundingBox;
    parts.muzzle = new THREE.Vector3(0, 0.045, box.min.z);
    parts.stock = box.max.z;
    parts.length = -box.min.z;
    return parts;
  }

  /** Levels of detail are different index ranges over the same vertex buffers. */
  #parse(buffer) {
    const length = new DataView(buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
    const base = 4 + length;
    const attribute = (name, normalized) => {
      const { offset, size, type } = header.arrays[name];
      return new THREE.BufferAttribute(new TYPES[type](buffer, base + offset, header.count * size), size, normalized);
    };
    const raw = attribute('position', false);
    const position = new Float32Array(header.count * 3);
    for (let i = 0; i < header.count; i += 1) {
      for (let k = 0; k < 3; k += 1) position[i * 3 + k] = header.min[k] + raw.array[i * 4 + k] / 65535 * (header.max[k] - header.min[k]);
    }
    const shared = {
      position: new THREE.BufferAttribute(position, 3), normal: attribute('normal', true), tangent: attribute('tangent', true), uv: attribute('uv', true),
      skinIndex: attribute('skinIndex', false), skinWeight: attribute('skinWeight', true), color: attribute('occlusion', true),
    };
    const total = header.levels.reduce((sum, level) => sum + level.body + level.gear, 0);
    const index = new Uint16Array(total);
    let cursor = 0;
    const ranges = header.levels.map((level) => {
      index.set(new Uint16Array(buffer, base + level.offset, level.body + level.gear), cursor);
      const range = { start: cursor, body: level.body, gear: level.gear };
      cursor += level.body + level.gear;
      return range;
    });
    const sharedIndex = new THREE.BufferAttribute(index, 1);
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);
    const levels = ranges.map((range) => {
      const geometry = new THREE.BufferGeometry();
      for (const [name, value] of Object.entries(shared)) geometry.setAttribute(name, value);
      geometry.setIndex(sharedIndex);
      geometry.addGroup(range.start, range.body, 0);
      geometry.addGroup(range.start + range.body, range.gear, 1);
      geometry.boundingSphere = sphere;
      geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-1.3, -0.4, -1.3), new THREE.Vector3(1.3, 2.3, 1.3));
      return geometry;
    });
    return { levels, ranges, rest: new RestSkeleton(header.bones), materials: null };
  }

  #motion(buffer) {
    const { rest } = this.looks.rifleman;
    this.motion = new MotionLibrary(buffer, rest.names);
    const joints = Array.from({ length: BONE_COUNT }, () => new THREE.Vector3());
    this.motion.alignPhases((pose = new Pose(BONE_COUNT)) => {
      joints[0].copy(pose.pelvis);
      rest.forward(pose.rotation, joints);
      return joints[B.L_FOOT];
    });
  }
}
