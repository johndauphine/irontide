// Equip the operator using the same gun bounds, hand rotations, finger grips
// and player-specific offsets as PlayerBody. No duplicate gun or soldier mesh.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { B, BODY_BONES, RestSkeleton } from '../../src/enemies/skeleton.js';
import { MotionLibrary } from '../../src/enemies/motion.js';
import { SoldierRig } from '../../src/enemies/SoldierRig.js';
import GRIPS from '../../src/enemies/grips.json' with { type: 'json' };
import { GunModel } from '../../src/weapons/GunModel.js';
import { WEAPONS } from '../../src/weapons/definitions.js';
import { bodyGun } from '../../src/player/bodyGuns.js';
import { SHOULDER } from '../../src/player/tuning.js';
import { gunContext } from './gun-context.mjs';

const file = path => new URL('../data/operator/' + path, import.meta.url);
const bytes = path => new Uint8Array(readFileSync(new URL('../../public/assets/' + path, import.meta.url))).buffer;
const context = gunContext(path => new GLTFLoader().parseAsync(bytes(path), ''));
const bin = bytes('enemies/rifleman.bin');
const length = new DataView(bin).getUint32(0, true);
const header = JSON.parse(new TextDecoder().decode(new Uint8Array(bin, 4, length)));
const rest = new RestSkeleton(header.bones, header.hands);

// Convert the solved hand-space grips to the unrotated bind skeleton, as
// SoldierAssets does before the player's weapon-specific offsets are applied.
const guns = {};
for (const [id, hands] of Object.entries(GRIPS)) {
  const grips = {};
  for (const [side, grip] of Object.entries(hands)) {
    const reference = rest.hands[side === 'right' ? 'R' : 'L'];
    const back = reference.clone().invert();
    const fingers = Array.from({length: grip.fingers.length / 4}, (_, i) =>
      new Quaternion().fromArray(grip.fingers, i * 4).normalize().premultiply(reference).multiply(back));
    grips[side] = {
      wrist: new Vector3(...grip.wrist),
      hand: new Quaternion(...grip.hand).normalize().multiply(back),
      fingers,
    };
  }
  guns[id] = { grips };
}
const holds = {}, live = {};
for (const [id, definition] of Object.entries(WEAPONS)) {
  const model = await new GunModel(definition).load(context);
  const hold = live[id] = bodyGun(model, guns);
  const { stock, butt, eye, sight, reach, guard, pump } = hold;
  const grips = {};
  for (const [side, g] of Object.entries(hold.grips)) {
    grips[side] = { wrist: g.wrist.toArray(), hand: g.hand.toArray(), fingers: g.fingers.map(q => q.toArray()) };
  }
  holds[id] = { stock, butt, eye, sight, reach, guard, pump, grips };
}
mkdirSync(file(''), { recursive: true });
writeFileSync(file('holds.json'), JSON.stringify({ holds, camera: SHOULDER }));

// Deterministic samples from the browser solver. The native test replays
// identical input over consecutive frames, including changes of equipment.
const motion = new MotionLibrary(bytes('enemies/motions.bin'), rest.names);
const joints = Array.from({ length: BODY_BONES }, () => new Vector3());
motion.alignPhases(pose => {
  joints[0].copy(pose.pelvis);
  rest.forward(pose.rotation, joints);
  return joints[B.L_FOOT];
});
const rig = new SoldierRig({ motion, looks: { rifleman: { rest } } }, 'rifleman');
// Neutral stance, including the initial foot locks computed during reset.
const random = Math.random;
try {
  Math.random = () => 0.5;
  rig.reset(new Vector3(), 0);
} finally {
  Math.random = random;
}
rig.phase = rig.time = 0;
const tests = [
  { name: 'idle', steps: 30 },
  { name: 'aim', aim: 1, pitch: 0.27, yaw: -0.4, target: [6, 5, -14], steps: 35 },
  { name: 'strafe', aim: 1, velocity: [2.6, 0, -1.2], lean: 0.5, steps: 31 },
  { name: 'sprint', sprint: 1, velocity: [0, 0, -5.7], steps: 27 },
  { name: 'slide', aim: 1, slide: 1, velocity: [0, 0, -3.4], steps: 20 },
  { name: 'crouch', aim: 1, crouch: 1, steps: 50 },
  { name: 'reload', aim: 1, crouch: 1, reload: 0.225, steps: 4 },
  { name: 'throw', toss: 0.53, steps: 36 },
  { name: 'melee', weapon: 'pistol', aim: 1, thrust: 0.83, steps: 32 },
  { name: 'jump', weapon: 'smg', lift: [0.15, 0.27], steps: 15 },
  { name: 'pump', weapon: 'shotgun', reload: 0.44, steps: 21 },
  { name: 'scope', weapon: 'marksman', aim: 1, pitch: -0.3, steps: 50 },
];
for (const t of tests) {
  rig.velocity.fromArray(t.velocity ?? [0,0,0]);
  rig.aimPoint = t.target ? new Vector3(...t.target) : null;
  rig.aimYaw = t.yaw ?? 0;
  rig.aimPitch = t.pitch ?? 0;
  rig.wantAim = t.aim ?? 0;
  rig.wantLean = t.lean ?? 0;
  rig.wantCrouch = t.crouch ?? 0;
  rig.wantSprint = t.sprint ?? 0;
  rig.wantSlide = t.slide ?? 0;
  rig.toss = t.toss ?? -1;
  rig.thrust = t.thrust ?? 0;
  rig.reload = t.reload ?? -1;
  [rig.ground.L, rig.ground.R] = t.lift ?? [0,0];
  for (let step = 0; step < t.steps; ++step) {
    rig.position.addScaledVector(rig.velocity, 1/60);
    rig.update(1/60, live[t.weapon ?? 'carbine']);
  }
  t.joints = rig.skeleton.position.slice(0, BODY_BONES).map(p => p.toArray());
  t.rotations = rig.skeleton.rotation.map(r => r.toArray());
  t.gun = [rig.gunPosition.toArray(), rig.gunRotation.toArray()];
}
writeFileSync(file('reference.json'), JSON.stringify(tests));
console.log('Operator:', Object.keys(holds).length, 'weapon grips,', tests.length, 'web reference poses');
