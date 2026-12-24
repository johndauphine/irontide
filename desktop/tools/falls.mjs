// Record local-space death responses directly from the game's production
// Soldier and Rapier systems. Only a small clear patch is simulated here.
// Native collisions are used instead when the level would change the fall.
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BoxGeometry, BufferGeometry, BufferAttribute, MeshBasicMaterial, Vector3, Quaternion, Scene, PerspectiveCamera } from 'three';
import { raycastSoldiers } from '../../src/enemies/hitboxes.js';
import { Soldier } from '../../src/enemies/Soldier.js';
import { Collision } from '../../src/world/Collision.js';
import Physics from '../../src/physics/PhysicsSystem.js';
import { TYPES, BONE_DAMAGE } from '../../src/enemies/types.js';
import { FIXED_STEP } from '../../src/shared/constants.js';

const parts = [0, 2, 5, 7, 8, 12, 13, 16, 17, 18, 20, 21, 22];
const zones = { torso: 2, head: 5, armL: 7, armR: 12, legL: 16, legR: 20 };
const sample = (v, scale) => v.toArray().map(x => Math.max(-32767, Math.min(32767, Math.round(x * scale))));
// Use the same clear asphalt patch as the browser motion comparison. Rapier
// uses single-precision coordinates, so translating physics to (0,0,0) *before*
// simulation can change which part of the body touches the ground first.
const at = new Vector3(-9, 0, 13.25);
const yaw = Math.PI / 2;
const turn = new Quaternion().setFromAxisAngle(new Vector3(0,1,0), yaw);
const unturn = turn.clone().invert();
const local = v => v.sub(at).applyQuaternion(unturn);
const cases = [];
const tape = [];
const references = [];
const direction = yaw => new Vector3(Math.sin(yaw), 0, Math.cos(yaw));

function specs() {
  const list = [];
  const add = (pose, zone, damage, degrees, v = [0, 0, 0]) =>
    list.push({ pose, zone, damage, direction: direction(degrees * Math.PI / 180).toArray(), velocity: v });
  for (const angle of [0, 90, 180, 270]) {
    // Rifle finishing rounds, high energy rounds, crouching, and running.
    for (const power of [34, 120]) add('aim', 'torso', power, angle);
    add('aim', 'head', 160, angle);
    add('crouch', 'torso', 34, angle);
    add('crouch', 'head', 160, angle);
    add('idle', 'torso', 34, angle);
    add('advance', 'torso', 34, angle, [0, 0, -2.9]);
    add('run', 'torso', 80, angle, [0, 0, -5]);
    add('advance', 'head', 160, angle, [0, 0, -2.9]);
  }
  for (const zone of ['armL', 'armR', 'legL', 'legR']) {
    for (const angle of [0, 90, 180, 270]) add('aim', zone, 34, angle);
  }
  for (const v of [-2, 2]) {
    add('strafe', 'torso', 34, 0, [v, 0, 0]);
    add('strafe', 'head', 160, 0, [v, 0, 0]);
  }
  return list;
}

// Only geometry used by the physics system is needed for this non-rendering
// run. The dropped weapon uses the original, meshopt-decoded position stream.
function makeSoldier(ctx, assets, kind, held) {
  const { look, gun } = TYPES[kind];
  const material = new MeshBasicMaterial();
  const gunGeometry = new BufferGeometry();
  const pos = held.gun.getMesh().listPrimitives()[0].getAttribute('POSITION').getArray();
  gunGeometry.setAttribute('position', new BufferAttribute(pos, 3));
  const hold = { ...held, gun: gunGeometry, material,
    muzzle: new Vector3(0, held.muzzleY ?? 0.045, 0) };
  const geometry = new BoxGeometry(.5, 1.8, .5);
  geometry.computeBoundingSphere();
  const outfit = { rest: assets.looks[look].rest, variants: [[geometry]], materials: [material] };
  return new Soldier(ctx, { ...assets, tinted: () => [material], looks: { [look]: outfit }, guns: { [gun]: hold } }, look);
}

// Generate independent raycast fixtures with the production geometry tests.
// Include near and long shots, oblique shots, exposed joints and clear misses.
function shotChecks(soldier) {
  const shots = [];
  for (const angle of [0.3, 2.6, -1.5]) {
    const eye = direction(angle).multiplyScalar(angle === 2.6 ? 58 : 3);
    eye.y = 1.54;
    const origin = eye.clone().applyQuaternion(turn).add(at);
    const targets = soldier.rig.skeleton.position.slice(0,24).map(p => local(p.clone().applyMatrix4(soldier.mesh.matrix)));
    for (let i = 0; i < 9; i++) targets.push(new Vector3(-0.6 + i * 0.15, 1.1, 0));
    for (const p of targets) {
      const d = p.clone().sub(eye).normalize();
      const hit = raycastSoldiers([soldier], origin, d.clone().applyQuaternion(turn), 80);
      shots.push([eye.toArray(), d.toArray(), hit?.bone ?? '', hit?.distance ?? 0]);
    }
  }
  return shots;
}

function capture(ctx, soldier, kind, spec) {
  const { pose, zone, damage, velocity } = spec;
  const v = new Vector3(...velocity).applyQuaternion(turn);
  soldier.spawn(kind, at, yaw);
  soldier.scale = TYPES[kind].scale ?? 1;
  const rig = soldier.rig;
  for (const key in rig.style) rig.style[key] = key === 'rate' ? 1 : 0;
  rig.phase = rig.time = 0;
  for (const side of ['L','R']) {
    const foot = rig.feet[side];
    foot.world.set(side === 'L' ? -0.115 : 0.115, rig.ankle, 0).applyQuaternion(turn).add(at);
    foot.yaw = yaw + (side === 'L' ? 0.16 : -0.34);
  }
  rig.aim = rig.wantAim = ['idle','run'].includes(pose) ? 0 : 1;
  rig.crouch = rig.wantCrouch = pose === 'crouch' ? 1 : 0;
  rig.sprint = rig.wantSprint = pose === 'run' ? 1 : 0;
  soldier.velocity.copy(v);
  for (let i = 0; i < 90; i++) soldier.update(FIXED_STEP, 0, 0, 0);
  const { position, rotation } = rig.skeleton;
  const point = position[zones[zone]].clone().applyAxisAngle(new Vector3(0,1,0), rig.hipYaw).multiplyScalar(soldier.scale);
  if (pose === 'aim' && zone === 'torso') point.set(0, 1.18 * soldier.scale, 0);
  point.add(at);
  if (zone === 'head') point.y += 0.08;
  const shots = zone === 'torso' && damage <= 80 && spec.direction[2] === 1 ? shotChecks(soldier) : null;
  soldier.health = 1;
  const raw = damage / BONE_DAMAGE[zone] / (zone === 'head' ? 1 : soldier.stats.armour);
  soldier.hit({ damage: raw, point, direction: new Vector3(...spec.direction).applyQuaternion(turn), bone: zone });
  const start = tape.length;
  const joint = i => local(position[i].clone().applyMatrix4(soldier.mesh.matrix));
  const snapshots = [];
  const gunPos = new Vector3(), gunQ = new Quaternion(), scale = new Vector3();
  let released = null, settled = null;
  for (let frame = 1; frame <= 725; frame++) {
    ctx.physics.fixedUpdate(FIXED_STEP);
    ctx.physics.update();
    soldier.update(FIXED_STEP, 0, 0, 0);
    if (frame < 6) continue;
    if (soldier.gunBody && released === null) released = frame;
    if (soldier.settled && settled === null) settled = frame;
    if (soldier.gunMesh.matrixAutoUpdate) soldier.gunMesh.updateMatrix();
    soldier.gunMesh.matrix.decompose(gunPos, gunQ, scale);
    local(gunPos);
    gunQ.premultiply(unturn);
    const root = joint(0);
    const world = new Quaternion().setFromRotationMatrix(soldier.mesh.matrix.clone().scale(
      new Vector3(1,1,1).divideScalar(soldier.scale))).premultiply(unturn);
    tape.push(...sample(root, 2048));
    for (const id of parts) tape.push(...sample(world.clone().multiply(rotation[id]).normalize(), 32767));
    tape.push(...sample(gunPos, 2048), ...sample(gunQ.normalize(), 32767));
    if ([6,7,10,16,20,21,24,30,46,60,90,120,180,240].includes(frame) || settled === frame) {
      snapshots.push({ frame, points: [0,2,5,10,15,18,22].map(i => joint(i).toArray()), gun: gunPos.toArray() });
    }
    if (settled && (soldier.gunBody?.isSleeping() || frame > settled + 60)) break;
  }
  if (!settled || !released) throw Error('Fall did not finish: ' + JSON.stringify({ kind, spec }));
  const probes = [[0, 0]];
  for (const pose of snapshots.filter(p => [24,46,settled].includes(p.frame))) {
    for (const [x, , z] of [...pose.points, pose.gun]) {
      if (probes.every(([a,b]) => (a-x)**2 + (b-z)**2 > 0.04)) {
        probes.push([+x.toFixed(3), +z.toFixed(3)]);
      }
    }
  }
  const entry = { kind, ...spec, probes, start, frames: (tape.length - start) / 62, released, settled, point: local(point).toArray(), scale: soldier.scale };
  cases.push(entry);
  references.push({ snapshots, shots });
  soldier.remove();
}

export async function bakeFalls(out, models) {
  const ctx = { scene: new Scene(), camera: new PerspectiveCamera(), events: { emit() {} }, engine: { accumulator: 0 } };
  ctx.physics = new Physics(ctx);
  await ctx.physics.init();
  const { collision } = JSON.parse(readFileSync(new URL('../../public/assets/level/level.json', import.meta.url)));
  const { meshes } = new Collision({ asphalt: collision.asphalt });
  for (const { mesh, surface } of meshes) ctx.physics.addStatic(mesh, surface);
  const saved = Math.random;
  try {
    // Middle stance, grip release and spin so recordings are reproducible.
    Math.random = () => 0.5;
    for (const [kind, assets, held] of models) {
      const soldier = makeSoldier(ctx, assets, kind, held);
      for (const spec of specs()) capture(ctx, soldier, kind, spec);
      console.log('Sampled', kind, cases.length, 'responses so far');
    }
  } finally {
    Math.random = saved;
    ctx.physics.world.free();
  }
  writeFileSync(join(out, 'falls.json'), JSON.stringify({ parts, cases }));
  writeFileSync(join(out, 'falls.bin'), new Int16Array(tape));
  writeFileSync(join(out, 'deaths_reference.json'), JSON.stringify(references));
}
