// Three is only needed at export time. The web rig solves finger contacts on
// the actual gun, then Godot plays the original splines, springs and arm IK live.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { Scene, PerspectiveCamera, MeshStandardMaterial, Euler, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Viewmodel } from '../../src/weapons/Viewmodel.js';
import { detailTile } from '../../src/weapons/detail.js';
import { CLIPS, clipSeconds } from '../../src/weapons/clips.js';
import { LOADOUT, MAX_SLOTS, WEAPONS, GRENADE, SMOKE, MELEE } from '../../src/weapons/definitions.js';
import { POSES } from '../../src/weapons/poses.js';
import { Debris } from '../../src/fx/Debris.js';
import { GRAVITY } from '../../src/shared/constants.js';
import { gunContext } from './gun-context.mjs';

const source = new URL('../../public/assets/', import.meta.url);
const out = new URL('../data/weapons/', import.meta.url);
const motionOnly = process.argv.includes('--motion-only');
const reference = process.argv.includes('--reference-motion');
await mkdir(out, { recursive: true });
const grain = detailTile('gun').image;
if (grain.width !== 256 || grain.height !== 256) throw new Error('Weapon detail tile size changed');
if (!motionOnly) await writeFile(new URL('grain.bin', out), grain.data);

// Browser adapters for GLB buffers and the canister paint. Only its geometry
// and UVs are needed here, its finish is applied by the native material.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }) };
const context = gunContext(async (path) => {
  const bytes = await readFile(new URL(path, source));
  return new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
}, async (path) => {
  if (!motionOnly) await copyFile(new URL(path, source), new URL(path.split('/').pop(), out));
});
const data = { weapons: WEAPONS, loadout: LOADOUT, max_slots: MAX_SLOTS, grenade: GRENADE,
  gravity: GRAVITY, smoke: SMOKE, melee: MELEE, open: [...POSES.open], relaxed: [...POSES.relaxed],
  clips: {}, rigs: {} };
// Reuse the exact bottle-necked brass geometry, including the hollow mouth.
const brass = new Debris({}, 1, 1).cases.mesh.geometry;
data.brass = { positions: [...brass.attributes.position.array], normals: [...brass.attributes.normal.array], indices: [...brass.index.array] };
const neutral = { yaw: 0, pitch: 0, grounded: true, sprint: false, tactical: false, climbing: false, ads: 0 };
const samples = {};
const matrix = object => object.matrixWorld.elements.slice(0, 15);

// Reference samples exercise the actual JS implementation independently of
// Godot. Compare hands and fingertips too: identical muzzles can hide broken IK.
function sampleMotion(vm, d, clips) {
  const frames = [];
  function step(dt, state, action, impulse, capture) {
    vm.update(dt, state);
    const entry = { dt, state: { ...state, velocity: state.velocity.toArray() }, action, impulse };
    if (capture) {
      entry.poses = [vm.rig, vm.gunSpace, vm.right.bones.hand, vm.left.bones.hand,
        vm.right.bones['index-finger-tip'], vm.left.bones['thumb-tip'],
        vm.current.parts.bolt ?? vm.current.parts.pump].filter(Boolean).map(matrix);
    }
    frames.push(entry);
  }
  let time = 0;
  for (const hz of [60, 144, 30]) {
    for (let i = 0; i < hz * 2; i++) {
      const t = i / hz;
      time += 1 / hz;
      const state = { ...neutral, yaw: Math.sin(time * 4), pitch: Math.cos(time * 7) * 0.3,
        sprint: t > 0.18 && t < 0.9, tactical: t > 0.45 && t < 0.8, climbing: t > 1.88,
        velocity: new Vector3(2, t > 0.9 && t < 1.1 ? 4 : 0, -3),
        phase: time * 6.8, grounded: t < 0.9 || t >= 1.1, headBob: 0.8,
        stance: t > 1.6 ? 'slide' : t > 1.2 ? 'crouch' : 'stand',
        ads: Math.max(0, Math.min(1, (t - 1.2) * 5, (1.85 - t) * 5)) };
      let impulse = '';
      if (i === Math.floor(hz * 0.9)) { impulse = 'jump'; vm.jump(); }
      if (i === Math.floor(hz * 1.1)) { impulse = 'land'; vm.land(6); vm.turn.z.velocity = 0; }
      if (i === Math.floor(hz * 1.42)) { impulse = 'kick'; vm.kick(d.recoil.kick, 0.8, -1); vm.rattle.snap(0, 0, 0); }
      step(1 / hz, state, '', impulse, i % 6 === 0);
    }
  }
  for (const [name, clip] of Object.entries(clips)) {
    const seconds = clipSeconds(d.timing, name);
    vm.play(clip, seconds);
    // Interrupt just before automatic completion to avoid an extra
    // transition tick that depends on the caller's action state machine.
    const n = Math.ceil(seconds * 60) - 1;
    for (let i = 0; i < n; i++) {
      step(1 / 60, { ...neutral, velocity: new Vector3() }, i === 0 ? name : '', '', i % 9 === 0 && i < n - 1);
    }
    vm.stop();
  }
  return frames;
}

for (const d of Object.values(WEAPONS)) {
  const viewScene = new Scene();
  const vm = new Viewmodel({ ...context, viewScene, viewCamera: new PerspectiveCamera() });
  await vm.load({ [d.id]: d });
  vm.equip(d.id, [d]);
  const clips = { ...CLIPS.any, ...CLIPS[d.clip] };
  data.clips[d.id] = Object.fromEntries(Object.entries(clips).map(([name, clip]) =>
    [name, { ...clip, seconds: clipSeconds(d.timing, name), hold: clip.hold ?? 1 }]));
  if (reference) {
    const test = new Viewmodel({ ...context, viewScene: new Scene(), viewCamera: new PerspectiveCamera() });
    await test.load({ [d.id]: d });
    test.equip(d.id, [d]);
    samples[d.id] = sampleMotion(test, d, clips);
  }
  const anchors = {};
  for (const [name, a] of Object.entries(vm.set)) {
    anchors[name] = { space: a.space, at: a.position.toArray(), q: a.quaternion.toArray(), pose: [...a.pose] };
  }
  const arm = a => ({ shoulder: a.shoulder.toArray(), pole: a.pole.toArray() });
  const rig = data.rigs[d.id] = { anchors, left: arm(vm.left), right: arm(vm.right) };
  if (!data.joints) {
    data.joints = vm.right.chains.flatMap(chain => chain.slice(0, 3).map(j => [j.bone.name, j.rest.toArray()]));
    const smoke = vm.grenades.smoke.geometry;
    data.canister = { positions: [...smoke.attributes.position.array], normals: [...smoke.attributes.normal.array],
      uv: [...smoke.attributes.uv.array], indices: [...smoke.index.array] };
    data.springs = {};
    for (const [key, value] of Object.entries(vm)) {
      const s = value?.x ?? value;
      if (s?.frequency && s?.damping) data.springs[key] = [s.frequency, s.damping];
    }
  }
  // Sample the exact authored offsets for this weapon class from Viewmodel.
  vm.frozen = true;
  for (const name of ['sprint', 'tactical']) {
    vm.sprint = 1;
    vm.tactical = Number(name === 'tactical');
    vm.update(0, neutral);
    const rot = new Euler().setFromQuaternion(vm.gunSpace.quaternion, 'YXZ');
    rig[name] = [...vm.gunSpace.position.toArray().map((v, i) => v - d.hip.position[i]),
      ...rot.toArray().slice(0, 3).map((v, i) => v * 180 / Math.PI - d.hip.rotation[i])];
    rig.indexed = [...vm.rightPose.slice(5, 9)];
  }
  vm.sprint = vm.tactical = 0;
  vm.update(0, neutral);
  console.log(d.name, Object.keys(clips).length, 'actions,', Object.keys(anchors).length, 'IK anchors');
  if (motionOnly) continue;
  vm.current.glass?.group.removeFromParent();
  vm.carried.dropped.removeFromParent();
  vm.gunSpace.name = 'Grip';
  const materials = new Map();
  for (const [prefix, arm] of [['Right', vm.right], ['Left', vm.left]]) {
    for (const bone of Object.values(arm.bones)) bone.name = prefix + bone.name;
  }
  viewScene.traverse(node => {
    if (!node.isMesh) return;
    const name = node.material.name;
    if (!materials.has(name)) materials.set(name, new MeshStandardMaterial({ name }));
    node.material = materials.get(name);
    node.name = 'Model_' + name;
    if (!node.geometry.attributes.tangent) node.geometry.computeTangents();
  });
  const buffer = await new GLTFExporter().parseAsync(viewScene, { binary: true, onlyVisible: false });
  await writeFile(new URL(d.id + '.glb', out), new Uint8Array(buffer));
}
if (!motionOnly) {
  await copyFile(new URL('weapons/frag.glb', source), new URL('frag.glb', out));
  for (const file of ['flash_main.webp','explosion_main.webp','explosion_alpha.webp','billow_main.webp','billow_alpha.webp','puff_alpha.webp','puff_main.webp','flipbooks.json']) {
    await copyFile(new URL('fx/' + file, source), new URL(file, out));
  }
}
await writeFile(new URL('arsenal.json', out), JSON.stringify(data));
if (reference) await writeFile(new URL('reference.json', out), JSON.stringify(samples));
