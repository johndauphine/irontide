/**
 * Loads everything the soldiers share: geometry with three levels of detail, KTX2 materials, guns
 * and motion capture. See tools/enemies_import.py for where the bodies come from
 * and tools/enemies_build.py for the binary format.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { sameMips } from '../render/mips.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createLogger } from '../core/logger.js';
import { MotionLibrary, Pose } from './motion.js';
import GRIPS from './grips.json' with { type: 'json' };
import { B, BODY_BONES, RestSkeleton } from './skeleton.js';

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

/** The same equipment is packed into several GLBs. Only share byte-identical mip chains.
 * Keep each Texture's UV transform and let three cache compatible samplers by Source. */
function shareEquipment(looks) {
  const first = looks[0].materials[1];
  for (const { materials } of looks.slice(1)) {
    for (const name of ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
      const a = first[name], b = materials[1][name];
      if (sameMips(a, b)) { b.source = a.source; b.mipmaps = a.mipmaps; }
    }
  }
}

/** Side of the tile of cloth in the detail map, in texels, and the threads across it. */
const CLOTH = 128, THREADS = 32;

/**
 * Ripstop cloth that repeats over all fabric: red and green hold the slope, blue the shade of the threads.
 * The painted maps have about one texel per millimetre, which is too coarse for a weave seen from two metres.
 */
function clothTexture() {
  const height = new Float32Array(CLOTH * CLOTH), data = new Uint8Array(CLOTH * CLOTH * 4);
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const warp = Array.from({ length: THREADS }, random), weft = Array.from({ length: THREADS }, random);
  const pitch = CLOTH / THREADS;
  for (let y = 0; y < CLOTH; y += 1) {
    for (let x = 0; x < CLOTH; x += 1) {
      const a = Math.floor(x / pitch), b = Math.floor(y / pitch);
      const over = (a + b) % 2 === 0; // Plain weave, with a thick thread every eighth.
      const across = Math.sin(((x + 0.5) % pitch) / pitch * Math.PI), along = Math.sin(((y + 0.5) % pitch) / pitch * Math.PI);
      const rib = Math.max(a % 8 === 0 ? 1 : 0, b % 8 === 0 ? 1 : 0);
      height[y * CLOTH + x] = (over ? across * (0.75 + warp[a] * 0.5) : along * (0.75 + weft[b] * 0.5)) + rib * 1.1 + random() * 0.25;
    }
  }
  const at = (x, y) => height[((y + CLOTH) % CLOTH) * CLOTH + ((x + CLOTH) % CLOTH)];
  for (let y = 0; y < CLOTH; y += 1) {
    for (let x = 0; x < CLOTH; x += 1) {
      const i = (y * CLOTH + x) * 4;
      data[i] = 128 + 42 * (at(x - 1, y) - at(x + 1, y)); data[i + 1] = 128 + 42 * (at(x, y - 1) - at(x, y + 1));
      data[i + 2] = Math.min(255, 128 + 62 * (at(x, y) - 0.95)); data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, CLOTH, CLOTH, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true; texture.anisotropy = 4; texture.needsUpdate = true;
  return texture;
}
let cloth = null;
/**
 * Cloth detail on rough surfaces, and a little more bounced light on the soldiers, strongest along their outline.
 * Real men in shade are hard to see against a dark wall, and a player who is shot by a shadow feels cheated. The
 * lift scales with the light of the place, and it looks like the fuzz of worn cotton.
 * @param {number[]} tiles repeats of the cloth tile over the map in u and v, for squares of about five millimetres
 */
function dressMaterial(material, tiles) {
  cloth ??= clothTexture();
  material.userData.cloth = tiles;
  const repeat = { value: new THREE.Vector2(...tiles) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.clothMap = { value: cloth }; shader.uniforms.clothRepeat = repeat;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', 'uniform sampler2D clothMap;\nuniform vec2 clothRepeat;\n#include <common>')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      vec3 clothTexel = texture2D( clothMap, vMapUv * clothRepeat ).xyz - 0.5;
      float clothAmount = smoothstep( 0.76, 0.84, roughnessFactor );
      diffuseColor.rgb *= 1.0 + clothTexel.z * 0.85 * clothAmount;`)
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('normal = normalize( tbn * mapN );', 'mapN.xy += clothTexel.xy * 1.5 * clothAmount;\n\tnormal = normalize( tbn * mapN );'));
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float soldierEdge = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );
      outgoingLight += reflectedLight.indirectDiffuse * ( 0.75 + 3.4 * soldierEdge * soldierEdge * soldierEdge );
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
    // Same native ETC1S transcode as the level. Opaque blocks use BC1 on S3TC hardware.
    if (ktx2.workerConfig.dxtSupported) ktx2.workerConfig.bptcSupported = false;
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
    LOOKS.forEach((look, i) => { this.looks[look].materials = this.#materials(maps[i].scene, this.looks[look].cloth); });
    shareEquipment(Object.values(this.looks));
    GUNS.forEach((gun, i) => { this.guns[gun] = this.#gun(guns[i].scene); this.guns[gun].grips = this.#grips(GRIPS[gun]); });
    ktx2.dispose();
    this.#motion(motions);
    log.info('soldiers loaded');
  }

  /** Two materials per look. Vertex colours carry the baked occlusion. */
  #materials(scene, cloth) {
    return ['body', 'gear'].map((name, index) => {
      const source = scene.getObjectByName(name);
      const mesh = source.isMesh ? source : source.getObjectByProperty('isMesh', true);
      const { material } = mesh;
      material.name = `soldier-${name}`;
      material.vertexColors = true;
      material.metalness = 1; material.roughness = 1;
      material.flatShading = false; // The loader sets it because the map container has no normals.
      material.normalScale.set(1, 1); // The loader flips Y for meshes without tangents. Ours have them.
      material.side = name === 'body' ? THREE.DoubleSide : THREE.FrontSide; // Straps and collars are single sheets.
      for (const map of [material.map, material.normalMap, material.roughnessMap, material.aoMap]) {
        map.anisotropy = 8;
        map.offset.set(0, 0); map.repeat.set(1, 1); // gltfpack adds a transform for its own quantised quads.
      }
      // The loader clones the packed ORM map. A different sampler uploads all its mips twice.
      if (material.metalnessMap) material.metalnessMap.anisotropy = material.roughnessMap.anisotropy;
      mesh.geometry.dispose();
      return dressMaterial(material, cloth[index]);
    });
  }

  /** Everything that the graphics card needs before a soldier of any type can appear, for RenderSystem.upload(). */
  resources() {
    const materials = [...Object.values(this.looks).flatMap((look) => look.materials), ...Object.values(this.guns).map((gun) => gun.material)];
    const textures = materials.flatMap((m) => [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap]).filter(Boolean);
    const geometries = [...Object.values(this.looks).flatMap((look) => look.variants.flat()), ...Object.values(this.guns).flatMap((gun) => [gun.gun, gun.magazine])].filter(Boolean);
    return { textures, geometries };
  }

  /** Materials of a look in another shade. They share textures and shader programs, and are made once. */
  tinted(look, colour) {
    const entry = this.looks[look];
    entry.shades ??= new Map([[0xffffff, entry.materials]]);
    if (!entry.shades.has(colour)) {
      entry.shades.set(colour, entry.materials.map((source) => { const copy = dressMaterial(source.clone(), source.userData.cloth); copy.color.setHex(colour); return copy; }));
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

  /** Hand placement in gun space, and finger rotations moved from hand space to the unrotated bones of the skeleton. */
  #grips(grips) {
    const { hands } = this.looks.rifleman.rest;
    return Object.fromEntries(Object.entries(grips).map(([name, { wrist, hand, fingers }]) => {
      const rest = hands[name === 'right' ? 'R' : 'L'], back = rest.clone().invert();
      const list = Array.from({ length: fingers.length / 4 }, (_, i) => new THREE.Quaternion().fromArray(fingers, i * 4).normalize().premultiply(rest).multiply(back));
      return [name, { wrist: new THREE.Vector3(...wrist), hand: new THREE.Quaternion(...hand).normalize().multiply(back), fingers: list }];
    }));
  }

  /**
   * Levels of detail and versions are different index lists over the same vertex buffers. The file stores one run of
   * indices per material and optional part (cap, helmet, pack), and a version joins the runs that it wears.
   */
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
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);
    const box = new THREE.Box3(new THREE.Vector3(-1.3, -0.4, -1.3), new THREE.Vector3(1.3, 2.3, 1.3));
    const variants = header.variants.map((tags) => header.levels.map((runs) => {
      const worn = runs.filter((run) => tags.includes(run.tag));
      const index = new Uint16Array(worn.reduce((sum, run) => sum + run.count, 0));
      const counts = [0, 0];
      for (const run of worn) { // Runs are sorted by material.
        index.set(new Uint16Array(buffer, base + run.offset, run.count), counts[0] + counts[1]);
        counts[run.material] += run.count;
      }
      const geometry = new THREE.BufferGeometry();
      for (const [name, value] of Object.entries(shared)) geometry.setAttribute(name, value);
      geometry.setIndex(new THREE.BufferAttribute(index, 1));
      geometry.addGroup(0, counts[0], 0);
      geometry.addGroup(counts[0], counts[1], 1);
      geometry.boundingSphere = sphere; geometry.boundingBox = box;
      return geometry;
    }));
    return { variants, rest: new RestSkeleton(header.bones, header.hands), cloth: header.cloth, materials: null };
  }

  #motion(buffer) {
    const { rest } = this.looks.rifleman;
    this.motion = new MotionLibrary(buffer, rest.names);
    const joints = Array.from({ length: BODY_BONES }, () => new THREE.Vector3());
    this.motion.alignPhases((pose = new Pose(BODY_BONES)) => {
      joints[0].copy(pose.pelvis);
      rest.forward(pose.rotation, joints);
      return joints[B.L_FOOT];
    });
  }
}
