/** Combat regressions. Run with node tools/test_combat.mjs. No browser required. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { EventBus } from '../src/core/events.js';
import { Brain } from '../src/enemies/Brain.js';
import EnemySystem from '../src/enemies/EnemySystem.js';
import { ScopeGlint } from '../src/enemies/ScopeGlint.js';
import { RestSkeleton, SoldierSkeleton } from '../src/enemies/skeleton.js';
import { Squad } from '../src/enemies/Squad.js';
import { TYPES } from '../src/enemies/types.js';
import PhysicsSystem from '../src/physics/PhysicsSystem.js';
import { GROUP } from '../src/shared/constants.js';
import { Ballistics } from '../src/weapons/Ballistics.js';
import { SMOKE, WEAPONS } from '../src/weapons/definitions.js';
import { Grenades } from '../src/weapons/Grenades.js';
import { Spring } from '../src/weapons/motion.js';
import { SmokeScreens } from '../src/weapons/SmokeScreens.js';
import { Viewmodel } from '../src/weapons/Viewmodel.js';
import WeaponSystem from '../src/weapons/WeaponSystem.js';

const { Vector3 } = THREE;
const forward = new Vector3(0, 0, -1);
const step = 1 / 60;

/** Use the actual joints supplied with the game, in the unanimated rest pose. */
function target(z, look = 'rifleman') {
  const data = readFileSync(new URL(`../public/assets/enemies/${look}.bin`, import.meta.url));
  const header = JSON.parse(data.subarray(4, 4 + data.readUInt32LE(0)));
  const skeleton = new SoldierSkeleton(new RestSkeleton(header.bones, header.hands));
  return {
    position: new Vector3(0, 0, z), alive: true, scale: TYPES[look].scale ?? 1,
    rig: { skeleton, hipYaw: 0 }, wounds: [], hit(wound) { this.wounds.push(wound); },
  };
}

test('head and body hits follow scale, exclusions and same-frame kills', () => {
  const enemies = new EnemySystem({});
  const near = target(-5, 'heavy'), far = target(-8);
  enemies.list.push(near, far);
  const crown = enemies.raycast(new Vector3(0, 1.86, 0), forward);
  assert.equal(crown?.bone, 'head');
  assert.equal(crown.ref, near);
  assert.ok(crown.normal.y > 0.45 && Math.abs(crown.normal.length() - 1) < 1e-5);
  assert.equal(enemies.raycast(new Vector3(0, 1.86, 0), forward, crown.distance - 0.01), null);
  const origin = new Vector3(0, 1.25, 0);
  assert.equal(enemies.raycast(origin, forward, 10, near)?.ref, far);
  near.alive = false;
  assert.equal(enemies.raycast(origin, forward)?.ref, far);
});

test('a penetrating bullet hits the soldier behind a thin board, then the next soldier just once', async () => {
  const ctx = { events: new EventBus() };
  const physics = ctx.physics = new PhysicsSystem(ctx);
  const enemies = ctx.enemies = new EnemySystem(ctx);
  await physics.init();
  try {
    const board = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 0.04));
    board.position.set(0, 1.5, -3);
    physics.addStatic(board, 'wood');
    const near = target(-3.25), far = target(-7);
    enemies.list.push(near, far);
    const rounds = new Ballistics(ctx), hits = [];
    rounds.trace(new Vector3(0, 1.22, 0), forward, WEAPONS.marksman, hits, new Vector3());
    assert.deepEqual(hits.map(h => h.exit ? 'exit' : h.kind), ['static', 'exit', 'enemy', 'enemy']);
    assert.equal(near.wounds.length, 1);
    assert.equal(far.wounds.length, 1);
    assert.ok(near.wounds[0].damage < WEAPONS.marksman.damage && far.wounds[0].damage < near.wounds[0].damage);
    const blocked = [];
    rounds.trace(new Vector3(0, 1.22, 0), forward, { ...WEAPONS.marksman, range: 3 }, blocked, new Vector3());
    assert.equal(blocked.length, 1);
  } finally { physics.queue.free(); physics.world.free(); }
});

/** Drive the real handling state machine. Replace only the GPU model and animation clock. */
function handling() {
  const keys = new Set(), pressed = new Set();
  const ctx = {
    events: new EventBus(), player: { alive: true }, settings: { get: () => false },
    input: { down: key => keys.has(key), pressed: key => pressed.has(key) },
    camera: new THREE.PerspectiveCamera(), viewCamera: new THREE.PerspectiveCamera(),
  };
  const gun = new WeaponSystem(ctx);
  const view = gun.view = {
    rig: {}, guns: new Set(Object.keys(WEAPONS)), stop() {}, equip() {}, update() {}, kick() {},
    play(clip, seconds, callback) { this.event = callback; this.clipDone = false; },
    muzzleView: p => p.set(0, 0, -0.4), pointView() {}, directionView: (dir, p) => p.fromArray(dir),
  };
  gun.ready = true;
  const frame = (dt = step) => { gun.update(dt); gun.lateUpdate(dt); pressed.clear(); };
  const finish = (...events) => { for (const e of events) view.event(e); view.clipDone = true; gun.lateUpdate(0); };
  const press = (key) => { keys.add(key); pressed.add(key); frame(); };
  const tap = (key) => { press(key); keys.delete(key); };
  return { ctx, gun, frame, finish, press, tap };
}

test('automatic cadence and recoil recovery hold at 10, 30, 60 and 120 Hz', () => {
  for (const fps of [10, 30, 60, 120]) {
    const { gun, press, frame } = handling();
    press('fire');
    for (let i = 0; i < fps; i += 1) frame(1 / fps);
    assert.equal(gun.current.ammo, 17, `${fps} Hz automatic fire`);
    const rest = handling();
    Object.assign(rest.gun, { sinceShot: 0, shotIndex: 10, bloom: 0.018 });
    for (let i = 0; i < fps / 2; i += 1) rest.frame(1 / fps);
    assert.equal(rest.gun.shotIndex, 6);
    assert.ok(Math.abs(rest.gun.bloom - 0.018 * Math.exp(-7 * 0.34)) < 1e-6);
  }
});

test('a quick click leaving a sprint fires once, climbing blocks the trigger', () => {
  const { ctx, gun, tap, frame } = handling();
  ctx.player.sprinting = true;
  frame(); tap('fire');
  assert.equal(gun.current.ammo, 30);
  for (let i = 1; i < 12; i += 1) frame();
  assert.equal(gun.current.ammo, 29);
  for (let i = 0; i < 13; i += 1) frame();
  assert.equal(gun.current.ammo, 29);
  ctx.player.sprinting = false; ctx.player.climbing = true;
  tap('fire');
  for (let i = 0; i < 25; i += 1) frame();
  assert.equal(gun.current.ammo, 29);
});

test('an empty shotgun interrupted during loading chambers one shell, then fires once', () => {
  const { gun, tap, finish, frame } = handling();
  gun.reset(['shotgun']); finish();
  gun.current.ammo = 0;
  tap('reload'); tap('fire');
  finish(); finish('magin');
  assert.equal(gun.current.ammo, 1);
  for (let i = 0; i < 40; i += 1) frame();
  finish(); frame();
  assert.equal(gun.current.ammo, 0);
  assert.equal(gun.current.reserve, WEAPONS.shotgun.reserve - 1);
  assert.equal(gun.action, null);
});

test('checkpoint restore is synchronous and cancels stale swaps and pending bursts', () => {
  const { gun, finish } = handling();
  gun.select(1);
  gun.burstLeft = 2; gun.adsToggled = true;
  const ids = ['smg', 'marksman', 'shotgun'];
  gun.reset(ids, 2);
  assert.deepEqual(gun.slots.map(s => s.id), ids);
  assert.equal(gun.current.id, 'shotgun');
  assert.equal(gun.burstLeft, 0);
  assert.equal(gun.adsToggled, false);
  finish();
  assert.equal(gun.action, null);
  assert.equal(gun.index, 2);
});

test('supply swaps release dropped maps while keeping shared optics and the holstered weapon', () => {
  const view = new Viewmodel({});
  const released = [];
  const page = name => ({ dispose() { released.push(name); } });
  const optic = page('optic');
  for (const id of ['carbine', 'smg', 'pistol']) {
    const textures = new Set([page(id)]);
    if (id !== 'pistol') textures.add(optic);
    view.guns.set(id, { group: {}, parts: {}, textures, definition: WEAPONS[id] });
  }
  const arm = () => ({ shoulder: new Vector3(), pole: new Vector3() });
  view.left = arm(); view.right = arm();
  view.carried = { dropped: {}, shell: {}, frag: {} };
  const sidearm = { id: 'pistol' };
  const first = [sidearm, { id: 'carbine' }];
  view.equip('carbine', first); view.equip('pistol', first);
  assert.deepEqual(released, []);
  view.equip('smg', [sidearm, { id: 'smg' }]);
  assert.deepEqual(released, ['carbine']);
  view.equip('pistol', [sidearm]);
  assert.deepEqual(released, ['carbine', 'smg', 'optic']);
});

test('failed paths can be retried, and a marksman must line up each shot with a clear muzzle', () => {
  const eye = new Vector3(0, 1.7, -25);
  let blocked = false, shots = 0;
  const ctx = {
    player: { eye, alive: true, position: eye.clone().setY(0) }, events: new EventBus(),
    world: { findPath: () => [], lineOfSight: (a, b) => !(blocked && b === soldier.muzzle) },
  };
  const soldier = {
    ctx, position: new Vector3(), velocity: new Vector3(), system: { list: [] }, stats: TYPES.marksman,
    head: new Vector3(0, 1.6, 0), muzzle: new Vector3(0, 1.45, -1),
    rig: { hipYaw: 0, aim: 1, crouch: 0, fire() { shots++; } },
  };
  const squad = new Squad(ctx), brain = new Brain(soldier, squad);
  brain.reset(); brain.thinkTimer = 10; brain.goal = new Vector3(5, 0, 0);
  const advance = frames => { for (let i = 0; i < frames; i += 1) { squad.update(step); brain.update(step); } };
  advance(1);
  assert.equal(brain.path, null);
  ctx.world.findPath = (_, to) => [to];
  brain.goal = new Vector3(5, 0, 0); advance(1);
  assert.ok(brain.path?.length);
  squad.report(eye);
  Object.assign(brain, { state: 'engage', awareness: 1, visible: true, pause: 0, goal: null, path: null });
  advance(30); assert.equal(shots, 0);
  blocked = true; advance(10);
  assert.equal(shots, 0);
  assert.equal(squad.shooters.size, 0);
  blocked = false; advance(45);
  assert.equal(shots, 1);
});

test('scope reflection follows the lens axis and disappears on losing aim', () => {
  const glint = new ScopeGlint();
  const marksman = {
    alive: true, rig: { aim: 1, reload: -1 }, brain: { sightTime: 0.5, shotTimer: 0, pause: 0.1 },
    muzzleDirection: forward, gunMesh: new THREE.Mesh(), ctx: { camera: new THREE.PerspectiveCamera() },
  };
  marksman.ctx.camera.position.z = -20;
  glint.update(marksman); assert.ok(glint.visible);
  marksman.ctx.camera.position.x = 10;
  glint.update(marksman); assert.ok(!glint.visible);
  marksman.ctx.camera.position.x = 0; marksman.brain.sightTime = 0;
  glint.update(marksman); assert.ok(!glint.visible);
});

test('a screen-space scope reflection cannot enlarge a dropped rifle collider', async () => {
  const physics = new PhysicsSystem({ events: new EventBus() });
  await physics.init();
  try {
    const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.19, 1.04));
    rifle.add(new ScopeGlint());
    const mask = GROUP.STATIC | GROUP.PROP;
    const body = physics.addProp(rifle, { shape: 'box', mass: 3.5, ccd: true, mask });
    assert.equal(body.collider(0).collisionGroups() & 0xffff, mask);
    const { x, y, z } = body.collider(0).halfExtents();
    assert.ok(Math.abs(x - 0.04) < 1e-5 && Math.abs(y - 0.095) < 1e-5 && Math.abs(z - 0.52) < 1e-5);
  } finally { physics.queue.free(); physics.world.free(); }
});

test('every spring of the viewmodel comes to rest at low and high frame rates', () => {
  // [hertz, damping]: the bolt, the rattle after a shot and the recoil, as in Viewmodel.js.
  for (const [frequency, damping] of [[20, 1], [17, 0.32], [7.2, 0.52]]) for (const rate of [24, 60, 144]) {
    const spring = new Spring(frequency, damping); spring.value = 1;
    for (let t = 0; t < 2; t += 1 / rate) spring.update(1 / rate);
    assert.ok(Math.abs(spring.value) < 0.01, `${frequency} Hz at ${rate} fps ends at ${spring.value}`);
  }
});

test('a full smoke cloud blocks a look across it, not one beside it, over it or between neighbours inside', () => {
  const smoke = new SmokeScreens(), look = (a, b) => smoke.blocks(new Vector3(...a), new Vector3(...b));
  const across = [[-10, 1.6, 0], [10, 1.6, 0]];
  smoke.add(new Vector3());
  assert.equal(look(...across), false, 'the cloud needs time to fill');
  smoke.update(SMOKE.fill);
  assert.ok(look(...across));
  assert.ok(look([0, 1.6, 0], [12, 1.6, 0]), 'someone in the middle is hidden');
  assert.equal(look([-10, 1.6, 6], [10, 1.6, 6]), false);
  assert.equal(look([-10, 9, 0], [10, 9, 0]), false);
  assert.equal(look([-0.5, 1.6, 0], [0.7, 1.6, 0]), false, 'neighbours see each other');
  assert.equal(look([-10, 1.6, 0], [-6, 1.6, 0]), false, 'both in front of the cloud');
  smoke.update(SMOKE.seconds + SMOKE.linger); smoke.update(0.01);
  assert.equal(look(...across), false); assert.equal(smoke.list.length, 0);
});

test('LB throws smoke only: it spends no frag, hurts nobody and hides the player from soldiers', () => {
  const { ctx, gun, press, finish } = handling();
  ctx.scene = new THREE.Scene();
  const heard = []; for (const name of ['explosion', 'grenade:smoke']) ctx.events.on(name, () => heard.push(name));
  const model = { geometry: new THREE.BufferGeometry(), material: new THREE.Material() };
  gun.grenadesInFlight = new Grenades(ctx);
  for (const kind of ['frag', 'smoke']) gun.grenadesInFlight.build(kind, model);
  finish();
  const { grenades, smokes } = gun;
  press('smoke'); finish('pin', 'throw');
  assert.equal(gun.smokes, smokes - 1); assert.equal(gun.grenades, grenades);
  for (let t = 0; t < 6; t += step) gun.fixedUpdate(step);
  assert.deepEqual(heard, ['grenade:smoke']);
  const [cloud] = gun.grenadesInFlight.screens.list, eye = new Vector3(cloud.x - 9, 1.6, cloud.z), soldier = new Vector3(cloud.x + 9, 1.6, cloud.z);
  const squad = new Squad({ ...ctx, weapons: gun });
  assert.equal(squad.spots(soldier, eye), false); assert.equal(squad.sees(soldier, eye), true);
  for (let t = 0; t < 20; t += step) gun.fixedUpdate(step);
  assert.ok(squad.spots(soldier, eye)); assert.ok(gun.grenadesInFlight.list.every((g) => !g.active));
});
