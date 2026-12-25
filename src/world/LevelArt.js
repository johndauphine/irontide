/**
 * Everything of the level that can be seen.
 *
 * tools/level_export.py writes quantised, compressed geometry: buildings cut into square cells, a prop
 * library with levels of detail, and one list of instances. Each material becomes one `BatchedMesh`, so
 * the whole level needs about ten draw calls per pass while every cell and prop is culled on its own.
 */
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createLogger } from '../core/logger.js';
import { WetReflections } from '../render/WetReflections.js';
import { groundMaterial, Water } from './ground.js';
import { VehicleDetail } from './VehicleDetail.js';
import { MarketDetail } from './MarketDetail.js';
import { ContactShadows } from './ContactShadows.js';
import { createMaterials } from './shaders.js';
import { loadTextureArrays } from './textures.js';
import { WorkLights } from './WorkLights.js';
import { YardDetail } from './YardDetail.js';
import { FactoryDetail } from './FactoryDetail.js';

const log = createLogger('world');
/** Vertex streams: name in the file -> attribute name, array type, numbers per vertex, normalised. */
const STREAMS = {
  pos: ['position', Int16Array, 4, false], nor: ['normal', Int8Array, 4, true], uv: ['uv', Float32Array, 2, false],
  uv1: ['aLight', Uint16Array, 2, true], col: ['aTint', Uint8Array, 4, true], lay: ['aLayer', Uint8Array, 4, false],
};
/** Distances in metres, per metre of prop size, at which the levels of detail change. */
const DETAIL = [7, 18];
const SLICES = 12; // The levels of detail of one twelfth of the props are updated per frame.
const _matrix = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _euler = new THREE.Euler();

/** One grey texel, for shaders that need some texture. */
function blank() { const map = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1); map.needsUpdate = true; return map; }

/** All geometries of one material in one draw call. */
class Batch {
  constructor(entry, bytes, material, instances, pages) {
    this.entry = entry;
    const attributes = {};
    for (const [key, [name, Type, size, normalized]] of Object.entries(STREAMS)) {
      const stride = Type.BYTES_PER_ELEMENT * size, data = new Uint8Array(entry.vertices * stride);
      const [offset, length] = entry.streams[key];
      MeshoptDecoder.decodeGltfBuffer(data, entry.vertices, stride, bytes.subarray(offset, offset + length), 'ATTRIBUTES');
      if (key === 'lay' && pages) {
        for (let i = 0; i < data.length; i += stride) data[i] = pages[data[i]];
      }
      attributes[name] = { array: new Type(data.buffer), size, normalized };
    }
    const index = new Uint8Array(entry.indices * 4);
    MeshoptDecoder.decodeGltfBuffer(index, entry.indices, 4, bytes.subarray(entry.index[0], entry.index[0] + entry.index[1]), 'TRIANGLES');
    const indices = new Uint32Array(index.buffer);
    this.mesh = new THREE.BatchedMesh(instances, entry.vertices, entry.indices, material);
    this.mesh.name = `level ${entry.name}`; this.mesh.matrixAutoUpdate = false; this.mesh.frustumCulled = false;
    this.ids = entry.items.map(({ v: [first, count], i: [start, length] }) => {
      const geometry = new THREE.BufferGeometry();
      for (const [name, { array, size, normalized }] of Object.entries(attributes)) geometry.setAttribute(name, new THREE.BufferAttribute(array.subarray(first * size, (first + count) * size), size, normalized));
      geometry.setIndex(new THREE.BufferAttribute(indices.subarray(start, start + length), 1));
      return this.mesh.addGeometry(geometry);
    });
  }

  /** Matrix that undoes the quantisation of geometry `item`, below an optional parent matrix. */
  unpack(item, target, parent = null) {
    const { o, s } = this.entry.items[item];
    target.makeScale(s, s, s).setPosition(o[0], o[1], o[2]);
    return parent ? target.premultiply(parent) : target;
  }

  /** Show every geometry once, as buildings do. */
  showAll() { this.ids.forEach((id, item) => { this.mesh.setMatrixAt(this.mesh.addInstance(id), this.unpack(item, _matrix)); }); }
}

export class LevelArt {
  constructor(ctx) { this.ctx = ctx; this.props = []; this.cursor = 0; this.frame = 0; this.eye = new THREE.Vector3(); }

  async load() {
    const { assets, scene } = this.ctx;
    const [data, buffer, noise, control, bake] = await Promise.all([
      assets.json('level/scene.json'), assets.buffer('level/scene.bin'),
      assets.texture('level/noise.webp', { repeat: true, flipY: false }), assets.texture('level/ground.webp', { flipY: false }),
      this.#bake(), MeshoptDecoder.ready,
    ]);
    const { maps, pages } = await loadTextureArrays(this.ctx, data.counts);
    this.windTime = { value: 0 };
    const shared = { noise, light: bake.map, lightRange: bake.range, metal: data.metal, layers: data.layers, control, area: data.ground, windTime: this.windTime };
    this.materials = createMaterials(maps, shared);
    this.reflections = new WetReflections();
    this.materials.ground = groundMaterial(maps, shared, this.reflections.uniforms);
    this.data = data;
    this.#build(new Uint8Array(buffer), pages);
    this.yard = new YardDetail(this.ctx, this.props, noise);
    this.factory = new FactoryDetail(this.ctx, this.props, noise);
    this.vehicles = new VehicleDetail(this.ctx, this.props, noise);
    this.market = new MarketDetail(this.ctx, this.props, noise);
    this.workLights = new WorkLights(this.ctx, this.props, noise, this.factory.lamps);
    this.reflections.register(scene, this.batches.ground.mesh);
    this.contacts = new ContactShadows(scene, this.props);
    this.water = new Water(noise, this.reflections.uniforms);
    scene.add(this.water.mesh);
    log.info(`art ready: ${data.instances.length} props, ${data.batches.reduce((sum, b) => sum + b.indices / 3, 0)} triangles in the library`);
  }

  /** The baked light. Without it the level falls back to the probe grid, so a missing file is not an error. */
  async #bake() {
    const range = new THREE.Vector4(1, 0, 0, 0);
    try {
      // The dev server answers a missing file with its HTML page, so look before the asset loader reports a failure.
      const response = await fetch('./assets/level/light.json');
      if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error('no light.json');
      const info = await response.json();
      const map = await this.ctx.assets.texture('level/light.webp', { flipY: false });
      // No mip levels: they would mix charts, and the light is smooth anyway.
      map.anisotropy = 1; map.generateMipmaps = false; map.minFilter = THREE.LinearFilter;
      range.set(info.range, 1, 0, 0);
      return { map, range };
    } catch (error) {
      log.warn('no light bake, using the probe grid', error);
      return { map: blank(), range };
    }
  }

  #build(bytes, pages) {
    const { data, materials } = this;
    const matrix = new THREE.Matrix4();
    const wanted = { own: [0, 0], prop: [0, 0], cut: [0, 0] };
    for (const [kind, , , , , , , , , , , mode] of data.instances) for (const part of Object.keys(data.kinds[kind].lods[0])) wanted[part][mode ? 1 : 0] += 1;
    this.batches = {};
    for (const entry of data.batches) {
      const { name } = entry, fixed = !wanted[name];
      const batch = this.batches[name] = new Batch(entry, bytes, materials[name], fixed ? entry.items.length : wanted[name][0],
        name === 'decal' ? pages.cut : pages[name]);
      batch.mesh.castShadow = !['decal', 'glass', 'ground'].includes(name); batch.mesh.receiveShadow = true;
      if (name === 'cut') batch.mesh.customDepthMaterial = materials.cutDepth;
      if (name === 'decal') { batch.mesh.renderOrder = -5e5; batch.mesh.sortObjects = false; }
      if (fixed) batch.showAll();
      this.ctx.scene.add(batch.mesh);
    }
    // Props that physics can push live in a second batch that casts moving shadows.
    const source = data.batches.find((entry) => entry.name === 'prop');
    this.moving = new Batch(source, bytes, materials.prop, wanted.prop[1], pages.prop);
    this.moving.mesh.name = 'level moving props'; this.moving.mesh.userData.shadow = 'dynamic';
    this.moving.mesh.castShadow = this.moving.mesh.receiveShadow = true;
    this.ctx.scene.add(this.moving.mesh);

    const color = new THREE.Color();
    for (const [kind, x, y, z, yaw, pitch, roll, scale, r, g, b, mode] of data.instances) {
      const { lods, small, min, max, name, surface } = data.kinds[kind], size = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * scale;
      _quaternion.setFromEuler(_euler.set(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), THREE.MathUtils.degToRad(roll), 'YXZ'));
      matrix.compose(_position.set(x, y, z), _quaternion, _scale.setScalar(scale));
      const prop = { name, surface, position: _position.clone(), quaternion: _quaternion.clone(), scale, size, small, mode, min, max, lods, level: 0, shown: true, parts: [], matrix: matrix.clone() };
      for (const [part, item] of Object.entries(lods[0])) {
        const batch = mode ? this.moving : this.batches[part];
        const id = batch.mesh.addInstance(batch.ids[item]);
        batch.mesh.setMatrixAt(id, batch.unpack(item, _matrix, matrix));
        batch.mesh.setColorAt(id, color.setRGB(r, g, b));
        prop.parts.push({ part, batch, id });
      }
      this.props.push(prop);
    }
  }

  /** Move a prop that physics controls. */
  place(prop, position, quaternion) {
    prop.position.copy(position); prop.quaternion.copy(quaternion);
    prop.matrix.compose(position, quaternion, _scale.setScalar(prop.scale));
    this.contacts.place(prop);
    this.#refresh(prop);
  }

  /** Hide or show a prop for good, for example a barrel that blew up. */
  show(prop, visible) {
    prop.gone = !visible; prop.shown = visible;
    for (const { batch, id } of prop.parts) batch.mesh.setVisibleAt(id, visible);
    this.contacts.place(prop);
  }

  #refresh(prop) {
    const lod = prop.lods[prop.level];
    for (const { part, batch, id } of prop.parts) {
      const item = lod[part]; if (item === undefined) continue;
      batch.mesh.setMatrixAt(id, batch.unpack(item, _matrix, prop.matrix));
    }
  }

  /** Choose levels of detail for some of the props. */
  update(dt) {
    this.windTime.value += dt;
    this.water.update(dt);
    this.workLights.update(dt);
    this.frame += 1;
    const { props } = this, eye = this.ctx.camera.position, zoom = 80 / Math.max(this.ctx.camera.fov, 10);
    const jumped = this.eye.distanceToSquared(eye) > 9; // A respawn or a camera cut: choose all levels at once.
    this.eye.copy(eye);
    const count = this.frame === 1 || jumped ? props.length : Math.ceil(props.length / SLICES);
    for (let n = 0; n < count; n += 1) {
      this.cursor = (this.cursor + 1) % props.length;
      const prop = props[this.cursor];
      if (prop.gone) continue;
      const distance = eye.distanceTo(prop.position) / Math.max(prop.size, 0.35) / zoom;
      const level = Math.min(prop.lods.length - 1, distance < DETAIL[0] ? 0 : distance < DETAIL[1] ? 1 : 2);
      const shown = distance < (prop.small ? 40 : 105);
      if (level !== prop.level) {
        prop.level = level;
        for (const { part, batch, id } of prop.parts) if (prop.lods[level][part] !== undefined) batch.mesh.setGeometryIdAt(id, batch.ids[prop.lods[level][part]]);
        this.#refresh(prop);
      }
      if (shown !== prop.shown) {
        prop.shown = shown;
        for (const { batch, id } of prop.parts) batch.mesh.setVisibleAt(id, shown);
        this.contacts.place(prop);
      }
    }
  }
}
