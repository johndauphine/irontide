/**
 * Decode Saltworks once, outside the game. Keep the original mesh cells and all
 * three prop LODs, plus the BC-compressed mip chains for GPU texture arrays.
 * No intermediate PNGs or giant imported editor scenes.
 */
import { readFileSync, writeFileSync, mkdirSync, openSync, closeSync, writeSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Color, Euler, Matrix4, Quaternion, Scene, Vector3 } from 'three';
import { GRAVITY, SUN_DIRECTION } from '../../src/shared/constants.js';
import { WorkLights } from '../../src/world/WorkLights.js';
import { ContactShadows } from '../../src/world/ContactShadows.js';
import { DynamicProps } from '../../src/world/DynamicProps.js';
import { materialOf } from '../../src/physics/materials.js';
import { propGroup } from '../../src/audio/catalog.js';
import { basis } from './basis.mjs';

const source = fileURLToPath(new URL('../../public/assets/level/', import.meta.url));
const folder = fileURLToPath(new URL('../data/world/', import.meta.url));
const read = file => readFileSync(join(source, file));
const scene = JSON.parse(read('scene.json'));
const level = JSON.parse(read('level.json'));
const blob = read('scene.bin');
const { layers, counts, metal, ground } = scene;
const world = {
  layers, metal, ground, sun: SUN_DIRECTION, range: JSON.parse(read('light.json')).range,
  textures: {}, images: {}, cells: [], meshes: {}, groups: [], fixtures: [], contacts: [], collision: {},
};
mkdirSync(folder, { recursive: true });
const file = openSync(join(folder, 'world.tmp'), 'w');
let offset = 0;
function write(data) {
  const start = offset;
  offset += writeSync(file, data);
  if (offset - start !== data.byteLength) throw Error('Incomplete Saltworks data');
  return [start, data.byteLength];
}

// Basis universal transcoder enum values. Normal X/Y are in green and alpha.
function texture(set, channel) {
  const alpha = (set === 'cut' && channel === 'c') || (set !== 'cut' && channel === 'n');
  const format = alpha ? 3 : 2; // BC3 / BC1
  const info = { offset, alpha, count: counts[set] };
  for (let i = 0; i < info.count; ++i) {
    const name = 'tex/' + set + String(i).padStart(2, '0') + '_' + channel + '.ktx2';
    const ktx = new basis.KTX2File(new Uint8Array(read(name)));
    const start = offset;
    try {
      if (!ktx.isValid() || !ktx.startTranscoding()) throw Error(name);
      info.width = ktx.getWidth();
      info.height = ktx.getHeight();
      const levels = ktx.getLevels();
      if (levels !== 1 + Math.log2(Math.max(info.width, info.height))) throw Error('Missing mips: ' + name);
      for (let mip = 0; mip < levels; ++mip) {
        const data = new Uint8Array(ktx.getImageTranscodedSizeInBytes(mip, 0, 0, format));
        if (!ktx.transcodeImage(data, mip, 0, 0, format, 0, -1, -1)) throw Error(name);
        write(data);
      }
    } finally {
      ktx.close();
      ktx.delete();
    }
    info.stride ??= offset - start;
    if (info.stride !== offset - start) throw Error('Unequal layer sizes in ' + name);
  }
  world.textures[set + '_' + channel] = info;
}

function decode([start, length], count, stride, Type, mode = 'ATTRIBUTES') {
  const data = new Uint8Array(count * stride);
  MeshoptDecoder.decodeGltfBuffer(data, count, stride, blob.subarray(start, start + length), mode);
  return new Type(data.buffer);
}

function batch(entry) {
  const { streams, vertices, indices } = entry;
  const pos = decode(streams.pos, vertices, 8, Int16Array);
  const nor = decode(streams.nor, vertices, 4, Int8Array);
  const uv = decode(streams.uv, vertices, 8, Float32Array);
  const light = decode(streams.uv1, vertices, 4, Uint16Array);
  const tint = decode(streams.col, vertices, 4, Uint8Array);
  const layers = decode(streams.lay, vertices, 4, Uint8Array);
  const index = decode(entry.index, indices, 4, Uint32Array, 'TRIANGLES');
  // Godot expects clockwise winding. The source and target are both Y-up, -Z forward.
  for (let i = 0; i < index.length; i += 3) [index[i], index[i + 2]] = [index[i + 2], index[i]];
  const library = ['own', 'prop', 'cut'].includes(entry.name);

  // Concatenate the vertex streams of each prop's LODs so the renderer can
  // select an index buffer directly, with no game-thread polling or swaps.
  function mesh(ids) {
    const start = offset;
    const items = ids.map(id => entry.items[id]);
    const count = items.reduce((n, {v}) => n + v[1], 0);
    const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2), uv2 = new Float32Array(count * 2);
    const colors = new Float32Array(count * 4), pages = new Uint8Array(count * 4);
    const triangles = [];
    let base = 0;
    for (const { v: [first, size], i: [at, length], o, s } of items) {
      for (let i = 0; i < size; ++i) {
        const src = first + i, dst = base + i;
        for (let k = 0; k < 3; ++k) {
          positions[dst * 3 + k] = pos[src * 4 + k] * s + o[k];
          normals[dst * 3 + k] = nor[src * 4 + k] / 127;
        }
        for (let k = 0; k < 2; ++k) {
          uvs[dst * 2 + k] = uv[src * 2 + k];
          uv2[dst * 2 + k] = light[src * 2 + k] / 65535;
        }
        for (let k = 0; k < 4; ++k) colors[dst * 4 + k] = tint[src * 4 + k] / 255;
      }
      pages.set(layers.subarray(first * 4, (first + size) * 4), base * 4);
      triangles.push(index.slice(at, at + length).map(i => i + base));
      base += size;
    }
    for (const stream of [positions, normals, uvs, uv2, colors, pages, ...triangles]) write(stream);
    return { start, count, lengths: triangles.map(t => t.length), material: entry.name };
  }
  if (!library) {
    entry.items.forEach((_, id) => world.cells.push(mesh([id])));
    return;
  }
  for (const kind of scene.kinds) {
    const ids = [...new Set(kind.lods.map(l => l[entry.name]).filter(i => i !== undefined))];
    if (!ids.length) continue;
    const size = Math.hypot(...kind.max.map((v, i) => v - kind.min[i]));
    world.meshes[kind.name + '/' + entry.name] = { ...mesh(ids), size };
  }
}

// Cells bound the visibility and LOD tests of a MultiMesh. A post at one end
// of the quay shouldn't keep every other lamp in the port at full detail.
const groups = new Map();
function instance(key, matrix, color, small = false) {
  const e = matrix.elements, tile = small ? 14 : 24;
  const id = [key, Math.floor(e[12] / tile), Math.floor(e[14] / tile)].join(':');
  if (!groups.has(id)) groups.set(id, { key, small, index: groups.size, data: [] });
  const { data, index } = groups.get(id);
  for (let r = 0; r < 3; ++r) data.push(e[r], e[4+r], e[8+r], e[12+r]);
  data.push(...color, 1);
  return [index, data.length / 16 - 1];
}
const props = scene.instances.map(([id, x,y,z, yaw,pitch,roll, scale, r,g,b,mode]) => {
  const { name, lods, small, surface } = scene.kinds[id];
  const rad = Math.PI / 180;
  const matrix = new Matrix4().makeRotationFromEuler(new Euler(pitch*rad, yaw*rad, roll*rad, 'YXZ'));
  matrix.scale(new Vector3(scale, scale, scale)).setPosition(x,y,z);
  const parts = Object.keys(lods[0]).map(part => instance(name + '/' + part, matrix, [r,g,b].map(Math.sqrt), small));
  const {min, max} = scene.kinds[id];
  const quaternion = new Quaternion().setFromEuler(new Euler(pitch*rad, yaw*rad, roll*rad, 'YXZ'));
  return { name, matrix, scale, min, max, mode, surface, parts, quaternion, position: new Vector3(x,y,z), shown: true };
});

// Reuse the web port's procedural cranes, ships, industrial fittings and lamps.
const decor = new Scene(), powers = new Map();
const location = p => p.toArray().map(v => v.toFixed(3)).join(',');
const render = { fixtures: { bake(lamps) {
  for (const lamp of lamps) powers.set(location(lamp.position), lamp.range);
} } };
new WorkLights({scene: decor, render, settings: {get:() => 'dusk'}, events: {on() {}}}, props, null);
function metalwork(mesh, key) {
  const m = new Matrix4(), c = new Color();
  for (let i = 0; i < mesh.count; ++i) {
    mesh.getMatrixAt(i, m);
    mesh.getColorAt(i, c);
    instance(key, m, c.convertLinearToSRGB().toArray());
  }
}
metalwork(decor.getObjectByName('Port steelwork'), 'box');
metalwork(decor.getObjectByName('Quay fittings'), 'pipe');
metalwork(decor.getObjectByName('Floodlight panels'), 'lens');
const { source: at, tint, sizePhase } = decor.getObjectByName('Quayside lighting').geometry.attributes;
for (let i = 0; i < at.count; ++i) {
  const v = new Vector3().fromBufferAttribute(at, i);
  const color = new Color().fromBufferAttribute(tint, i).convertLinearToSRGB();
  world.fixtures.push([v.toArray(), color.toArray(), powers.get(location(v)) || 0, sizePhase.getX(i), sizePhase.getY(i)]);
}
const {centre, footprint, axis} = new ContactShadows(decor, props).data;
for (let i = 0; i < centre.count; ++i) {
  world.contacts.push([centre, footprint, axis].map(a => Array.from(a.array.subarray(i*a.itemSize, (i+1)*a.itemSize))));
}

// Run the browser's proxy construction against a recorder. Reuse each
// existing MultiMesh slot instead of drawing duplicate moving geometry.
const dynamic = new DynamicProps({
  events: { on() {} }, physics: { addProp(_proxy, options) { return options; } },
}, { props });
world.dynamic = dynamic.entries.map(({ prop, body, explosive }) => {
  const { name, min, max, scale, parts, contact, position, quaternion } = prop;
  const { friction, restitution } = materialOf(body.surface);
  return { name, parts, min, max, scale, explosive, ...body, friction, restitution,
    gravity: -GRAVITY, bounce: propGroup(body.surface), contact: contact?.i ?? -1,
    position: position.toArray(), rotation: quaternion.toArray() };
});

await MeshoptDecoder.ready;
for (const entry of scene.batches) batch(entry);
for (const { key, small, data } of groups.values()) {
  world.groups.push({ key, small, buffer: write(Float32Array.from(data)) });
}
for (const [name, { position, index }] of Object.entries(level.collision)) {
  const faces = new Float32Array(index.length * 3);
  for (let i = 0; i < index.length; ++i) {
    const from = index[i - i % 3 + 2 - i % 3] * 3;
    faces.set(position.slice(from, from + 3), i * 3);
  }
  world.collision[name] = write(faces);
}
for (const name of ['noise','ground','light','sky']) {
  world.images[name] = write(read(name === 'sky' ? '../sky/sky.webp' : name + '.webp'));
}
for (const set of ['arch', 'prop', 'cut']) {
  for (const channel of set === 'cut' ? 'cn' : 'cnr') texture(set, channel);
}
closeSync(file);
renameSync(join(folder, 'world.tmp'), join(folder, 'world.bin'));
writeFileSync(join(folder, 'world.json'), JSON.stringify(world));
writeFileSync(join(folder, 'level.json'), read('level.json'));
console.log('Saltworks:', world.cells.length, 'cells,', props.length, 'props,', world.dynamic.length, 'movable,',
  world.groups.length, 'instanced groups,', Math.round(offset / 1048576), 'MiB');
