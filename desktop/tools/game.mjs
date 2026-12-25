// Read only from the browser project. Write only into the desktop import tree.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import * as mission from '../../src/game/mission.js';
import { FieldEquipment } from '../../src/game/FieldEquipment.js';
import { PilotBoat } from '../../src/game/PilotBoat.js';
import { TYPES, BONE_DAMAGE } from '../../src/enemies/types.js';
import { CameraRig } from '../../src/player/CameraRig.js';
import { TitleCamera } from '../../src/ui/TitleCamera.js';
import { Settings } from '../../src/core/settings.js';
import { MOVE, HEALTH, CAMERA, SHOULDER } from '../../src/player/tuning.js';
import { GRAVITY } from '../../src/shared/constants.js';
import { ENEMY_GUNS } from '../../src/audio/catalog.js';

const input = file => new URL('../../public/assets/' + file, import.meta.url);
const out = file => new URL('../data/' + file, import.meta.url);
const read = file => JSON.parse(readFileSync(input(file)));
mkdirSync(out('audio'), {recursive:true});
const banks = read('audio/bank.json');
const sounds = {};
for (const id of ['shots','tails','ui','handling','impacts','steps','world','blasts','beds','spots','voices']) {
  const { file, clips } = banks[id];
  copyFileSync(input('audio/' + file), out('audio/' + file));
  for (const [key, [start, duration]] of Object.entries(clips)) {
    (sounds[key.replace(/\.\d+$/, '')] ??= []).push([file, start, duration]);
  }
}
const rig = new CameraRig({}, {});
const springs = {};
for (const [key, spring] of Object.entries({...rig,...rig.recoil})) {
  if (spring?.speed && spring.update && spring.reset) springs[key] = [spring.speed, spring.value];
}
globalThis.location = {search:''};
globalThis.localStorage = {getItem:()=>null};
const {fov, adsSensitivity, toggleCrouch, headBob} = new Settings({}).values;
const defaults = {fov,adsSensitivity,toggleCrouch,headBob};
// Sample the same title director twice per linear track. Preserve its view
// filtering, shot order, field of view, travel distance and alternating drift.
globalThis.matchMedia=()=>({matches:false});
const director=new TitleCamera({world:read('level/level.json'),engine:{applyFreeCamera(){}}},{style:{}});
director.start();
const shots=director.views.map(()=>{
  const start=director.until;
  director.update(start);
  const from=director.view.position.slice();
  const duration=director.until-start;
  director.update(start+duration*.5);
  const to=from.map((n,i)=>2*director.view.position[i]-n);
  return {from,to,target:director.view.target.slice(),fov:director.view.fov,duration};
});
delete globalThis.matchMedia;
writeFileSync(out('game.json'), JSON.stringify({ shots, ...mission, TYPES, BONE_DAMAGE, MOVE, HEALTH, CAMERA, SHOULDER, springs, defaults, GRAVITY, ENEMY_GUNS, sounds }));

// Run the existing procedural prop builders once. Godot supplies live LCD text.
const { kinds, instances } = read('level/scene.json');
const props = instances.map(([kind,x,y,z,yaw,pitch,roll]) => ({
  name:kinds[kind].name, position:new THREE.Vector3(x,y,z),
  quaternion:new THREE.Quaternion().setFromEuler(new THREE.Euler(...[pitch,yaw,roll].map(THREE.MathUtils.degToRad),'YXZ'))
}));
const objectives = read('level/level.json').objectives.map(p => ({...p,position:new THREE.Vector3(...p.position)}));
const scene = new THREE.Scene();
const paint = new THREE.MeshStandardMaterial({vertexColors:true, roughness:0.61, metalness:0.21});
const boat = new PilotBoat(scene,paint).mesh;
boat.name = 'launch';
boat.children.at(-1).name = 'Beacon';
globalThis.document = {createElement: () => ({getContext: () => ({fillRect(){}, fillText(){}})})};
const equipment = new FieldEquipment({world:{objectives,art:{props}},scene},paint);
for (const [name,mesh] of equipment.ammo) mesh.name = name;
for (const [name,{unit}] of [...equipment.terminals, ['comms', equipment.charge]]) {
  unit.name = name;
  unit.clear();
}
equipment.burnt.name = 'burnt';
delete globalThis.document;
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) { this.result = await blob.arrayBuffer(); this.onloadend(); }
};
const glb = await new GLTFExporter().parseAsync(scene,{binary:true, onlyVisible:false});
writeFileSync(out('equipment.glb'),Buffer.from(glb));
console.log('Cold Harbour:',mission.PHASES.length,'phases,',scene.children.map(o=>o.name).join(', '));
