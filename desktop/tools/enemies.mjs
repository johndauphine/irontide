// Export original skinned meshes, mocap, grips and ragdoll metadata.
// The live native solver handles blending, IK, reloading and reactions.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { createHumanoidRagdoll } from '../../src/physics/Ragdoll.js';
import { Matrix4, Quaternion, Vector3, Object3D } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { B, BODY_BONES, RestSkeleton } from '../../src/enemies/skeleton.js';
import { MotionLibrary } from '../../src/enemies/motion.js';
import { SoldierRig } from '../../src/enemies/SoldierRig.js';
import { TYPES, GUN_HOLD } from '../../src/enemies/types.js';
import GRIPS from '../../src/enemies/grips.json' with { type: 'json' };
import { bakeFalls } from './falls.mjs';
import { ktxToPng } from './basis.mjs';

const src = resolve(import.meta.dirname, '../../public/assets/enemies');
const out = resolve(import.meta.dirname, '../data/enemies');
mkdirSync(out, { recursive: true });
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const bytes = file => new Uint8Array(readFileSync(join(src, file))).buffer;
const access = (doc, type, data) => doc.createAccessor().setType(type).setArray(data).setBuffer(doc.getRoot().listBuffers()[0]);

// Keep the body at 2K for close shoulder shots. Gear and weapons share 1K
// maps. All use VRAM compression and mipmaps in the desktop importer.
const maps = new Map();
function material(doc, original, prefix) {
  const name = prefix + '_' + original.getName();
  function texture(source, suffix, limit) {
    const uri = name + '_' + suffix + '.png';
    if (!maps.has(uri)) {
      const ktx = source.getImage();
      const dims = new DataView(ktx.buffer, ktx.byteOffset);
      const max = Math.max(dims.getUint32(20, true), dims.getUint32(24, true));
      const mip = Math.min(dims.getUint32(40, true) - 1, Math.max(0, Math.ceil(Math.log2(max / limit))));
      maps.set(uri, ktxToPng(ktx, mip));
    }
    return doc.createTexture().setURI(uri).setMimeType('image/png').setImage(maps.get(uri));
  }
  const body = original.getName() === 'body';
  const orm = texture(original.getMetallicRoughnessTexture(), 'orm', body ? 1024 : 512);
  return doc.createMaterial(name)
    .setDoubleSided(original.getName() === 'body' || original.getDoubleSided())
    .setBaseColorTexture(texture(original.getBaseColorTexture(), 'color', body ? 2048 : 1024))
    .setNormalTexture(texture(original.getNormalTexture(), 'normal', body ? 2048 : 1024))
    .setOcclusionTexture(orm).setMetallicRoughnessTexture(orm);
}

async function uniform(doc, look, scene) {
  const bin = bytes(look + '.bin');
  const start = 4 + new DataView(bin).getUint32(0, true);
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(bin, 4, start - 4)));
  const rest = new RestSkeleton(h.bones, h.hands);
  const skin = doc.createSkin(look);
  const bones = rest.names.map((name, i) => doc.createNode(name).setTranslation(rest.offset[i].toArray()));
  bones.forEach((node, i) => {
    (bones[rest.parent[i]] ?? scene).addChild(node);
    skin.addJoint(node);
  });
  const bind = rest.joint.flatMap(p => new Matrix4().makeTranslation(-p.x, -p.y, -p.z).toArray());
  skin.setInverseBindMatrices(access(doc, 'MAT4', new Float32Array(bind))).setSkeleton(bones[0]);

  function field(name, size, scale = 1) {
    const a = h.arrays[name];
    const Type = { uint16: Uint16Array, int8: Int8Array, uint8: Uint8Array }[a.type];
    const raw = new Type(bin, start + a.offset, h.count * a.size);
    if (name === 'skinIndex') return raw;
    const data = new Float32Array(h.count * size);
    for (let i = 0; i < h.count; i++) {
      for (let k = 0; k < size; k++) {
        const value = raw[i * a.size + k] / scale;
        data[i * size + k] = name === 'position' ? h.min[k] + value * (h.max[k] - h.min[k]) : value;
      }
    }
    return data;
  }
  const position = field('position', 3, 65535), normal = field('normal', 3, 127);
  const attributes = {
    POSITION: access(doc, 'VEC3', position),
    NORMAL: access(doc, 'VEC3', normal),
    TANGENT: access(doc, 'VEC4', field('tangent', 4, 127)),
    TEXCOORD_0: access(doc, 'VEC2', field('uv', 2, 65535)),
    JOINTS_0: access(doc, 'VEC4', field('skinIndex', 4)),
    WEIGHTS_0: access(doc, 'VEC4', field('skinWeight', 4, 255)),
    COLOR_0: access(doc, 'VEC3', field('occlusion', 3, 255)),
  };
  // The bind pose stays with each vertex, so that cloth.gdshader can lay its weave at one scale on every garment.
  // Godot reads these pairs of UV sets as CUSTOM0 (position) and CUSTOM1 (normal).
  for (const [set, source] of [[2, position], [4, normal]]) {
    attributes['TEXCOORD_' + set] = access(doc, 'VEC2', Float32Array.from({ length: source.length / 3 * 2 }, (_, i) => source[(i >> 1) * 3 + i % 2]));
    attributes['TEXCOORD_' + (set + 1)] = access(doc, 'VEC2', Float32Array.from({ length: source.length / 3 * 2 }, (_, i) => i % 2 ? 0 : source[(i >> 1) * 3 + 2]));
  }
  const materials = (await io.read(join(src, look + '_maps.glb'))).getRoot().listMaterials();
  const mesh = doc.createMesh(look);
  // Start with LOD0. Godot creates its own distance LODs at import.
  for (const run of h.levels[0].filter(run => h.variants[0].includes(run.tag))) {
    const part = doc.createPrimitive().setMaterial(material(doc, materials[run.material], look));
    for (const [key, value] of Object.entries(attributes)) part.setAttribute(key, value);
    part.setIndices(access(doc, 'SCALAR', new Uint16Array(bin, start + run.offset, run.count)));
    mesh.addPrimitive(part);
  }
  scene.addChild(doc.createNode('Uniform').setSkin(skin).setMesh(mesh));
  return { rest, cloth: h.cloth };
}

async function weapon(doc, name, scene, rest) {
  const model = (await io.read(join(src, 'gun_' + name + '.glb'))).getRoot();
  const mat = material(doc, model.listMaterials()[0], name);
  const gun = { ...GUN_HOLD[name], grips: {} };
  for (const node of model.listNodes().filter(n => n.getMesh())) {
    const part = node.getMesh().listPrimitives()[0];
    const uv = part.getAttribute('TEXCOORD_0');
    const transform = part.getMaterial().getBaseColorTextureInfo().getExtension('KHR_texture_transform');
    const coords = new Float32Array(uv.getCount() * 2);
    const offset = transform.getOffset(), scale = transform.getScale();
    for (let i = 0; i < uv.getCount(); i++) {
      const pair = uv.getElement(i, []);
      for (let k = 0; k < 2; k++) coords[2*i+k] = offset[k] + pair[k] * scale[k];
    }
    const pos = part.getAttribute('POSITION');
    const normals = Float32Array.from(part.getAttribute('NORMAL').getArray(), n => n / 127);
    const primitive = doc.createPrimitive().setMaterial(mat)
      .setAttribute('POSITION', access(doc, 'VEC3', pos.getArray()))
      .setAttribute('NORMAL', access(doc, 'VEC3', normals))
      .setAttribute('TEXCOORD_0', access(doc, 'VEC2', coords))
      .setIndices(access(doc, 'SCALAR', part.getIndices().getArray()));
    const key = node.getName();
    gun[key] = doc.createNode(key).setMesh(doc.createMesh(key).addPrimitive(primitive));
    if (key === 'gun') {
      gun.stock = pos.getMax([])[2];
      gun[key].addChild(doc.createNode('Muzzle').setTranslation([0, gun.muzzleY ?? 0.045, pos.getMin([])[2]]));
    }
    scene.addChild(gun[key]);
  }
  for (const [side, grip] of Object.entries(GRIPS[name])) {
    const hand = rest.hands[side === 'right' ? 'R' : 'L'], inv = hand.clone().invert();
    const fingers = Array.from({ length: grip.fingers.length / 4 }, (_, i) =>
      new Quaternion().fromArray(grip.fingers, i * 4).normalize().premultiply(hand).multiply(inv));
    gun.grips[side] = { wrist: new Vector3(...grip.wrist), hand: new Quaternion(...grip.hand).normalize().multiply(inv), fingers };
  }
  return gun;
}
// The live GDScript rig needs unblended, phase-aligned source tracks and the
// original hand constraints. Retain the integer samples for exact interpolation.
// Ask the web physics builder for dimensions, masses and limits. These
// capsules follow the current posed bone, not a fixed standing dummy.
function ragdoll(rest) {
  const ids = {
    pelvis: 0, chest: 2, neck: 4, head: 5,
    upperArmL: 7, forearmL: 8, handL: 10, upperArmR: 12, forearmR: 13, handR: 15,
    thighL: 16, calfL: 17, footL: 18, toeL: 19, thighR: 20, calfR: 21, footR: 22, toeR: 23,
  };
  const anchors = {};
  for (const [name, id] of Object.entries(ids)) {
    anchors[name] = new Object3D();
    anchors[name].position.copy(rest.joint[id]);
  }
  const parts = createHumanoidRagdoll({ createRagdoll: actor => actor.parts }, anchors, { mass: 88 });
  return parts.map(({ name, parent, from, to, radius, mass, joint }) => {
    const here = rest.joint[ids[name]];
    return { name, id: ids[name], parent: ids[parent] ?? -1, from: from.clone().sub(here).toArray(),
      to: to.clone().sub(here).toArray(), radius, mass, swing: joint?.swing, twist: joint?.twist, hinge: joint?.max };
  });
}

function runtimeData(rest, held) {
  const { gun, magazine, grips, ...measurements } = held;
  return {
    parts: ragdoll(rest), names: rest.names, parent: rest.parent, joints: rest.joint.map(v => v.toArray()),
    gun: { ...measurements, grips: Object.fromEntries(Object.entries(grips).map(([key, grip]) =>
      [key, { wrist: grip.wrist.toArray(), hand: grip.hand.toArray(), fingers: grip.fingers.map(q => q.toArray()) }])) },
  };
}

// Golden frames come from the running browser solver, not a second copy of
// its math. Switch locomotion, reload and lean mid-stride, just as in play.
function reference(assets, look, gun) {
  const actor = new SoldierRig(assets, look);
  for (const key in actor.style) actor.style[key] = key === 'rate' ? 1 : 0;
  actor.phase = actor.time = 0;
  for (const side of ['L','R']) {
    const foot = actor.feet[side];
    foot.world.set(side === 'L' ? -0.115 : 0.115, actor.ankle, 0);
    foot.yaw = side === 'L' ? 0.16 : -0.34;
  }
  const frames = [];
  for (let i = 0; i < 450; i++) {
    const dt = 1 / 60;
    const v = [[0,0],[0,-1.35],[0,-3.3],[0,-5],[-1.8,0],[1.8,0],[0,1.6],[0,0],[0,-1.5],[0,0],
      [0,0],[0,0],[0,0],[0,-4.1],[0,0]][Math.floor(i / 30)];
    actor.velocity.set(v[0], 0, v[1]);
    actor.position.addScaledVector(actor.velocity, dt);
    actor.aimYaw = i < 120 ? 0 : 0.30 * Math.sin(i * 0.021);
    actor.aimPitch = 0.25 * Math.sin(i * 0.035);
    actor.wantAim = i >= 120 && i < 430 ? 1 : 0;
    actor.wantSprint = i >= 90 && i < 120 ? 1 : 0;
    actor.wantCrouch = i >= 210 && i < 290 ? 1 : 0;
    actor.wantLean = i >= 225 && i < 270 ? -0.8 : 0;
    actor.reload = i >= 300 && i < 390 ? (i - 300) / 90 : -1;
    actor.wantSlide = i >= 390 && i < 415 ? 1 : 0;
    actor.toss = i >= 420 ? (i - 420) / 30 : -1;
    if (i === 185) actor.recoil.kick(1.1, 0.2, 1.5);
    if (i === 265) actor.hit(new Vector3(0, 0, 1), 'legL', 0.9);
    actor.update(dt, gun);
    const values = [v[0], v[1], actor.aimYaw, actor.aimPitch, actor.wantAim, actor.wantSprint,
      actor.wantCrouch, actor.wantLean, actor.reload, actor.wantSlide, actor.toss];
    if (i % 15 === 0 || i === 449) values.push({
      hips: actor.hipYaw, phase: actor.phase, gun: actor.gunPosition.toArray(), q: actor.gunRotation.toArray(),
      joints: actor.skeleton.position.map(p => p.toArray()), rotation: actor.skeleton.rotation.map(q => q.toArray()),
      magazine: actor.magazineInHand,
    });
    frames.push(values);
  }
  return frames;
}

// Same 32-thread ripstop, deterministic seed, 8-thread rib and central
// differences as SoldierAssets.clothTexture. Build the tile once for all looks.
function weave() {
  const n = 128, h = new Float32Array(n*n);
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const warp = Array.from({length:32}, random), weft = Array.from({length:32}, random);
  const roll = i => Math.sin(((i + 0.5) % 4) * Math.PI / 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x >> 2, v = y >> 2;
    const height = (u + v) % 2 ? roll(y) * (0.75 + weft[v]*0.5) : roll(x) * (0.75 + warp[u]*0.5);
    h[y*n+x] = height + (u%8 === 0 || v%8 === 0 ? 1.1 : 0) + random()*0.25;
  }
  const at = (x,y) => h[(y & 127)*n + (x & 127)];
  const rgb = Buffer.alloc(n*n*3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y*n + x)*3;
    rgb[i] = 128 + 42*(at(x-1,y) - at(x+1,y));
    rgb[i+1] = 128 + 42*(at(x,y-1) - at(x,y+1));
    rgb[i+2] = Math.min(255, 128 + 62*(at(x,y) - 0.95));
  }
  return rgb.toString('base64');
}

const actors = { weave: weave() };
const models = [];
const rigOnly = process.argv.includes('--rig-only');
for (const [kind, { look, gun }] of Object.entries(TYPES)) {
  const doc = new Document();
  doc.createBuffer().setURI(kind + '.bin');
  const scene = doc.createScene(kind);
  doc.getRoot().setDefaultScene(scene);
  const { rest, cloth } = await uniform(doc, look, scene);
  const held = await weapon(doc, gun, scene, rest);
  const motion = new MotionLibrary(bytes('motions.bin'), rest.names);
  const joints = Array.from({ length: BODY_BONES }, () => new Vector3());
  motion.alignPhases(pose => {
    joints[0].copy(pose.pelvis);
    rest.forward(pose.rotation, joints);
    return joints[B.L_FOOT];
  });
  const assets = { motion, looks: { [look]: { rest } } };
  actors[kind] = { ...runtimeData(rest, held), cloth };
  models.push([kind, assets, held]);
  if (kind === 'rifleman') {
    actors.motion = Object.fromEntries(Object.entries(motion.clips).map(([key, clip]) =>
      [key, { frames: clip.frames, speed: clip.speed ?? 0, duration: clip.duration, phase: clip.phaseOffset,
        rotations: Array.from(clip.rotations), pelvis: Array.from(clip.pelvis) }]));
    actors.motion.tracks = motion.tracks;
    actors.motion.twists = motion.twists;
    writeFileSync(join(out, 'reference.json'), JSON.stringify(reference(assets, look, held)));
  }
  if (rigOnly) continue;
  await io.write(join(out, kind + '.gltf'), doc);
  console.log('Baked', kind, 'with', gun);
}
writeFileSync(join(out, 'rig.json'), JSON.stringify(actors));
await bakeFalls(out, models);
