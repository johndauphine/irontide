/**
 * Headless checks for src/physics and src/player. Runs in Node, no browser needed:
 *
 *     node tools/test_movement.mjs            # all checks
 *     node tools/test_movement.mjs slide      # only checks whose name contains "slide"
 *     node tools/test_movement.mjs --verbose  # also print the measured numbers
 *
 * Each check builds a small level, drives the real PlayerSystem with fake input through the same
 * fixed-step loop as the engine, and compares the result with a range.
 */
import * as THREE from 'three';
import { EventBus } from '../src/core/events.js';
import PhysicsSystem from '../src/physics/PhysicsSystem.js';
import PlayerSystem from '../src/player/PlayerSystem.js';
import { FIXED_STEP, GROUP } from '../src/shared/constants.js';

const verbose = process.argv.includes('--verbose');
const only = process.argv.slice(2).find((argument) => !argument.startsWith('--'));
const print = (text) => process.stdout.write(`${text}\n`);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const checks = [];
const check = (name, run) => checks.push({ name, run });

/** Input with the same interface as src/core/input.js. */
class FakeInput {
  held = new Set(); hit = new Set(); look = { yaw: 0, pitch: 0 }; move = { x: 0, y: 0 };
  down(a) { return this.held.has(a); }
  pressed(a) { return this.hit.has(a); }
  press(a) { this.held.add(a); this.hit.add(a); }
  release(a) { this.held.delete(a); }
  tap(a) { this.press(a); this.release(a); }
}

/** A level with a floor and a player, plus helpers to add boxes and run frames. */
class Bench {
  static async create({ floor = true, spawn = V(0, 0, 0), yaw = 0, settings = {} } = {}) {
    const bench = new Bench();
    const values = { fov: 80, headBob: 1, adsSensitivity: 0.75, toggleCrouch: true, ...settings };
    bench.events = new EventBus();
    bench.engine = { accumulator: 0, paused: false };
    bench.ctx = {
      events: bench.events, engine: bench.engine, input: new FakeInput(), settings: { get: (key) => values[key] },
      camera: new THREE.PerspectiveCamera(80, 16 / 9, 0.05, 600), world: { spawns: { player: { position: spawn, yaw } } },
    };
    bench.physics = bench.ctx.physics = new PhysicsSystem(bench.ctx);
    await bench.physics.init();
    if (floor) bench.box(200, 1, 200, 0, -0.5, 0, 'concrete');
    return bench;
  }

  start() {
    this.player = this.ctx.player = new PlayerSystem(this.ctx);
    this.player.init();
    this.run(0.2);
    return this;
  }

  box(w, h, d, x, y, z, surface = 'concrete', turn = null) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
    mesh.position.set(x, y, z);
    if (turn) mesh.rotation.set(...turn);
    mesh.updateMatrixWorld(true);
    this.physics.addStatic(mesh, surface);
    return mesh;
  }

  /** The same box as a triangle mesh, by adding one vertex the box detection does not know. */
  tris(w, h, d, x, y, z, turn = null) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, 2, 2, 2));
    mesh.position.set(x, y, z);
    if (turn) mesh.rotation.set(...turn);
    this.physics.addStatic(mesh, 'concrete');
  }

  prop(w, h, d, x, y, z, options) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
    mesh.position.set(x, y, z);
    this.physics.addProp(mesh, options);
    return mesh;
  }

  /** Simulate `seconds` at `fps`, the way Engine.simulate does. */
  run(seconds, fps = 60, each = null) {
    const dt = 1 / fps;
    for (let i = 0; i < Math.round(seconds * fps); i += 1) {
      this.engine.accumulator += dt;
      while (this.engine.accumulator >= FIXED_STEP - 1e-9) {
        this.physics.fixedUpdate(FIXED_STEP);
        this.player?.fixedUpdate(FIXED_STEP);
        this.engine.accumulator -= FIXED_STEP;
      }
      this.physics.update(dt);
      this.player?.update(dt);
      this.ctx.input.hit.clear();
      this.ctx.input.look.yaw = this.ctx.input.look.pitch = 0;
      each?.(i * dt);
    }
    return this;
  }

  walk(x, y) { this.ctx.input.move.x = x; this.ctx.input.move.y = y; return this; }
  get feet() { return this.player.motor.position; }
  get speed() { return this.player.motor.speed; }
}

/** Collects failed expectations of the running check. */
let failures = [];
let notes = [];
function between(label, value, low, high) {
  notes.push(`${label}=${Number.isFinite(value) ? value.toFixed(3) : value}`);
  if (!(value >= low && value <= high)) failures.push(`${label} is ${value}, expected ${low}..${high}`);
}
const isTrue = (label, value) => { if (!value) failures.push(label); };

// ------------------------------------------------------------------ movement

check('walk: speed, start and stop', async () => {
  const b = (await Bench.create()).start();
  b.walk(0, 1).run(0.1);
  between('speed after 0.1 s', b.speed, 4.5, 4.81);
  b.run(1);
  between('walk', b.speed, 4.75, 4.85);
  const from = b.feet.clone();
  b.walk(0, 0).run(0.5);
  between('stopping distance', b.feet.distanceTo(from), 0, 0.35);
  between('rest', b.speed, 0, 0.001);
});

check('sprint, tactical sprint, crouch, ads speeds', async () => {
  const b = (await Bench.create()).start();
  b.ctx.input.press('sprint'); b.walk(0, 1).run(1);
  between('sprint', b.speed, 6.55, 6.65);
  b.ctx.input.release('sprint'); b.run(0.1); b.ctx.input.press('sprint'); b.run(0.1); b.ctx.input.release('sprint'); b.ctx.input.press('sprint'); b.run(0.8);
  between('tactical', b.speed, 7.5, 7.65);
  b.run(5);
  between('after tactical runs out', b.speed, 6.55, 6.65);
  b.ctx.input.release('sprint'); b.run(0.6);
  between('back to walking', b.speed, 4.75, 4.85);
  b.ctx.input.tap('crouch'); b.run(0.6);
  between('crouch', b.speed, 2.55, 2.65);
  b.ctx.input.tap('crouch'); b.player.ads = 1; b.run(0.6);
  between('ads', b.speed, 2.8, 2.95);
});

check('wall: no tunnelling, no sticking', async () => {
  for (const kind of ['box', 'tris']) {
    const b = await Bench.create();
    if (kind === 'box') b.box(20, 4, 0.1, 0, 2, -3); else b.tris(20, 4, 0.1, 0, 2, -3);
    b.start();
    b.ctx.input.press('sprint');
    b.walk(0, 1).run(2, 20);
    between(`${kind} gap to wall`, b.feet.z + 2.95, 0.32, 0.36);
    // Pressing into the wall at 45 degrees keeps the full sideways part of the speed.
    b.player.yaw = Math.PI / 4;
    const from = b.feet.x;
    b.run(1);
    between(`${kind} slide along wall`, from - b.feet.x, 3.0, 5.2);
  }
});

check('corner: comes to rest without jitter', async () => {
  const b = await Bench.create();
  b.box(10, 4, 1, 0, 2, -3); b.tris(1, 4, 10, 3, 2, 0);
  b.start();
  b.player.yaw = -Math.PI / 4;
  b.walk(0, 1).run(2);
  const spots = [];
  b.run(1, 60, () => spots.push(b.feet.clone()));
  between('jitter', Math.max(...spots.map((s) => s.distanceTo(spots[0]))), 0, 0.004);
  between('x', b.feet.x, 2.1, 2.2);
  between('z', b.feet.z, -2.2, -2.1);
});

check('steps: climbs stairs at full speed, up and down', async () => {
  for (const kind of ['box', 'tris']) {
    const b = await Bench.create();
    for (let i = 0; i < 12; i += 1) b[kind](3, 0.18 * (i + 1), 0.3, 0, 0.09 * (i + 1), -2 - i * 0.3);
    b[kind](3, 2.16, 6, 0, 1.08, -2 - 11 * 0.3 - 3.15);
    b.start();
    b.walk(0, 1);
    let slowest = 9; let jump = 0; let eye = b.player.eye.y;
    b.run(1.6, 60, (t) => { if (t > 0.3) slowest = Math.min(slowest, b.speed); jump = Math.max(jump, Math.abs(b.player.eye.y - eye)); eye = b.player.eye.y; });
    between(`${kind} top`, b.feet.y, 2.16, 2.2);
    between(`${kind} slowest`, slowest, 4.3, 4.85);
    between(`${kind} largest eye step per frame`, jump, 0, 0.09);
    let airborne = 0;
    b.walk(0, -1).run(2.2, 60, () => { airborne += b.player.grounded ? 0 : 1; });
    between(`${kind} bottom`, b.feet.y, 0, 0.03);
    between(`${kind} airborne frames going down`, airborne, 0, 0);
  }
});

check('kerb and blocked step', async () => {
  const b = await Bench.create();
  b.box(4, 0.4, 2, 0, 0.2, -2.5); b.box(4, 0.6, 2, 6, 0.3, -2.5);
  b.start();
  b.walk(0, 1).run(0.42);
  between('on 0.4 m kerb', b.feet.y, 0.2, 0.43);
  b.player.teleport(V(6, 0.02, 0)); b.run(1.5);
  between('0.6 m is a wall', b.feet.y, 0, 0.05);
});

check('slopes: 35 degrees walkable, 60 is not', async () => {
  for (const [degrees, climbs] of [[35, true], [60, false]]) {
    const b = await Bench.create();
    const angle = THREE.MathUtils.degToRad(degrees);
    b.tris(4, 1, 20, 0, -0.5 * Math.cos(angle) + 10 * Math.sin(angle), -2 - 10 * Math.cos(angle) - 0.5 * Math.sin(angle), [angle, 0, 0]);
    b.start();
    b.walk(0, 1).run(2);
    between(`${degrees} height`, b.feet.y, climbs ? 3 : 0, climbs ? 8 : 0.35);
    if (!climbs) continue;
    between('uphill speed', b.speed, 4.6, 4.85);
    const at = b.feet.clone();
    b.walk(0, 0).run(2);
    between('no creeping on a slope', b.feet.distanceTo(at), 0, 0.35);
    let airborne = 0;
    b.ctx.input.press('sprint'); b.player.yaw = Math.PI; b.walk(0, 1).run(0.5, 60, () => { airborne += b.player.grounded ? 0 : 1; });
    between('airborne frames sprinting downhill', airborne, 0, 0);
  }
});

check('jump: height, coyote time, buffer', async () => {
  const b = await Bench.create();
  b.box(4, 3, 4, 20, 1.5, 0);
  b.start();
  let top = 0;
  b.ctx.input.tap('jump'); b.run(1, 60, () => { top = Math.max(top, b.feet.y); });
  between('height', top, 0.95, 1.05);
  // Press just before landing: the jump must still happen.
  b.ctx.input.tap('jump'); b.run(0.6); b.ctx.input.tap('jump'); b.run(0.25);
  isTrue('buffered jump happened', b.feet.y > 0.3);
  b.player.teleport(V(20, 3.02, 0)); b.run(0.1); b.walk(0, 1);
  let frames = 0;
  while (b.player.grounded && frames < 200) { b.run(1 / 60); frames += 1; }
  b.run(0.05); b.ctx.input.tap('jump'); const y = b.feet.y; b.run(0.15);
  isTrue('coyote jump happened', b.feet.y > y + 0.3);
});

check('ceiling: a jump under a low roof falls back', async () => {
  const b = await Bench.create();
  b.box(4, 0.5, 4, 0, 2.35, 0);
  b.start();
  let top = 0;
  b.ctx.input.tap('jump'); b.run(0.5, 60, () => { top = Math.max(top, b.feet.y); });
  between('head room used', top, 0.2, 0.3);
  between('back on the floor', b.feet.y, 0, 0.03);
});

check('slide: distance, cancel and low roof', async () => {
  const b = await Bench.create();
  b.start();
  b.ctx.input.press('sprint'); b.walk(0, 1).run(1);
  const from = b.feet.clone();
  b.ctx.input.tap('crouch'); b.run(0.05);
  isTrue('slide starts', b.player.stance === 'slide');
  between('slide speed', b.speed, 8, 8.8);
  let seconds = 0;
  while (b.player.stance === 'slide' && seconds < 3) { b.run(1 / 60); seconds += 1 / 60; }
  between('slide distance', b.feet.distanceTo(from), 4, 7);
  between('slide time', seconds, 0.6, 1.2);
  // Slide cancel: out of the slide and running again at once.
  b.player.teleport(V(0, 0.02, 0)); b.ctx.input.release('sprint'); b.run(0.1); b.ctx.input.press('sprint'); b.run(1.6);
  b.ctx.input.tap('crouch'); b.run(0.25); b.ctx.input.tap('jump'); b.run(0.1);
  isTrue('cancelled into a jump', b.player.stance === 'stand' && !b.player.grounded);
  between('momentum kept', b.speed, 5.5, 8.5);
});

check('slide under a low roof stays down', async () => {
  const b = await Bench.create();
  b.box(6, 1, 8, 0, 1.8, -8);
  b.start();
  b.ctx.input.press('sprint'); b.walk(0, 1).run(0.42);
  b.ctx.input.tap('crouch'); b.run(0.7); b.ctx.input.tap('crouch'); b.run(0.3);
  isTrue('is under the roof', b.feet.z < -4.3 && b.feet.z > -12);
  isTrue('cannot stand up there', b.player.stance !== 'stand');
  b.run(3.5);
  isTrue('stands up behind it', b.player.stance === 'stand');
});

check('mantle: 1.0 and 1.35 m climb, 1.8 m from the ground does not', async () => {
  for (const [height, depth, works] of [[1.0, 3, true], [1.35, 3, true], [1.8, 3, false], [1.0, 0.25, true]]) {
    const b = await Bench.create();
    b.tris(4, height, depth, 0, height / 2, -2 - depth / 2);
    b.start();
    let mantles = 0;
    b.events.on('player:mantle', () => { mantles += 1; });
    b.walk(0, 1).run(0.6);
    b.ctx.input.tap('jump'); b.run(0.6);
    if (depth > 1) between(`${height} m, feet`, b.feet.y, works ? height : 0, works ? height + 0.05 : 0.9);
    else isTrue('vault crosses a thin wall', b.feet.z < -2.6);
    between(`${height} m, mantles`, mantles, works ? 1 : 0, works ? 1 : 0);
  }
});

check('ladder', async () => {
  const b = await Bench.create();
  b.box(4, 4, 2, 0, 2, -3);
  b.ctx.world.ladders = [{ bottom: V(0, 0, -2), top: V(0, 4, -2), normal: V(0, 0, 1) }];
  b.start();
  b.walk(0, 1).run(2);
  between('height reached', b.feet.y, 4, 4.05);
  isTrue('stands on top', b.player.grounded && b.feet.z < -2.2);
});

check('fall damage, death, respawn, regeneration', async () => {
  const b = (await Bench.create()).start();
  const log = [];
  for (const name of ['player:damaged', 'player:died', 'player:respawned', 'player:land']) b.events.on(name, () => log.push(name));
  b.player.teleport(V(0, 4, 0)); b.run(1.5);
  between('4 m fall costs nothing', b.player.health, 100, 100);
  b.player.teleport(V(0, 8, 0)); b.run(1.5);
  between('health after 8 m', b.player.health, 20, 90);
  b.run(3); const low = b.player.health; b.run(3);
  isTrue('regenerates after a delay', low < 100 && b.player.health === 100);
  b.player.damage(200, V(5, 1, 0), 'test'); b.run(1.5);
  isTrue('dies', !b.player.alive);
  between('death camera height', b.ctx.camera.position.y, 0.15, 0.4);
  b.player.respawn(); b.run(0.1);
  isTrue('respawns', b.player.alive && b.player.health === 100);
  between('camera is back up', b.ctx.camera.position.y, 1.6, 1.75);
  isTrue('events', log.includes('player:died') && log.includes('player:respawned') && log.filter((n) => n === 'player:land').length >= 2);
});

check('recoil climbs, settles and respects correction', async () => {
  const b = (await Bench.create()).start();
  for (let i = 0; i < 10; i += 1) { b.player.addRecoil(0.012, 0.002); b.run(0.08); }
  between('climb', b.player.pitch, 0.07, 0.12);
  b.run(1);
  between('settled', b.player.pitch, 0, 0.002);
  let low = 1;
  for (let i = 0; i < 10; i += 1) { b.player.addRecoil(0.012, 0); b.ctx.input.look.pitch = -0.012; b.run(0.08); }
  b.run(1, 60, () => { low = Math.min(low, b.player.pitch); });
  between('no sinking after manual control', low, -0.03, 0.001);
});

check('footsteps: cadence, feet and surface', async () => {
  const b = await Bench.create();
  b.box(4, 0.1, 100, 0, 0.05, 0, 'metal');
  b.start();
  const steps = [];
  b.events.on('player:step', (e) => steps.push({ ...e }));
  b.walk(0, 1).run(4);
  between('steps in 4 s', steps.length, 9, 13);
  isTrue('surface', steps.every((s) => s.surface === 'metal'));
  isTrue('feet alternate', steps.every((s, i) => i === 0 || s.foot !== steps[i - 1].foot));
});

check('frame rate: 30, 60 and 144 fps agree', async () => {
  const course = async (fps) => {
    const b = await Bench.create();
    b.box(4, 0.3, 4, 0, 0.15, -8); b.tris(20, 4, 1, 0, 2, -22, [0, 0.4, 0]);
    b.start();
    let top = 0;
    const seen = () => { top = Math.max(top, b.player.position.y); };
    b.ctx.input.press('sprint'); b.walk(0, 1).run(1, fps, seen);
    b.ctx.input.tap('jump'); b.run(1, fps, seen);
    b.ctx.input.tap('crouch'); b.run(1, fps, seen);
    b.player.addRecoil(0.05, 0.02); b.player.addShake(0.8, 0.5);
    b.run(1, fps, seen);
    return { end: b.player.position.clone(), top, camera: b.ctx.camera.position.clone(), pitch: b.player.pitch };
  };
  const base = await course(60);
  for (const fps of [30, 144]) {
    const other = await course(fps);
    between(`${fps} fps end error`, other.end.distanceTo(base.end), 0, 0.12);
    between(`${fps} fps jump error`, Math.abs(other.top - base.top), 0, 0.03);
    between(`${fps} fps camera error`, other.camera.distanceTo(base.camera), 0, 0.12);
    between(`${fps} fps pitch error`, Math.abs(other.pitch - base.pitch), 0, 0.002);
  }
});

check('no tunnelling at 20 fps with a fast fall onto a thin floor', async () => {
  const b = await Bench.create({ floor: false });
  b.tris(20, 0.05, 20, 0, 0, 0);
  b.start();
  b.player.invulnerable = true;
  b.player.teleport(V(0, 40, 0)); b.run(4, 20);
  between('feet', b.feet.y, 0.02, 0.06);
});

check('camera: smooth, bounded, no effect when freeCamera is set', async () => {
  const b = (await Bench.create()).start();
  let worst = 0; const last = V(0, 0, 0); const step = V(0, 0, 0); const lastStep = V(0, 0, 0);
  last.copy(b.ctx.camera.position);
  b.ctx.input.press('sprint');
  b.walk(0, 1).run(3, 144, (t) => {
    step.subVectors(b.ctx.camera.position, last);
    if (t > 0.5) worst = Math.max(worst, step.distanceTo(lastStep));
    lastStep.copy(step); last.copy(b.ctx.camera.position);
  });
  between('largest change of motion per frame', worst, 0, 0.004);
  b.ctx.freeCamera = {}; const still = b.ctx.camera.position.clone(); const feet = b.feet.clone();
  b.run(0.5);
  between('camera moved', b.ctx.camera.position.distanceTo(still) + b.feet.distanceTo(feet), 0, 0);
});

// ------------------------------------------------------------------ rigid bodies

check('stack of crates rests, wakes and makes sounds', async () => {
  const b = await Bench.create();
  const crates = Array.from({ length: 5 }, (_, i) => b.prop(0.8, 0.8, 0.8, 0, 0.4 + i * 0.802, 0, { surface: 'wood', awake: true }));
  let impacts = 0;
  b.events.on('prop:impact', () => { impacts += 1; });
  b.run(4);
  between('sideways drift', Math.hypot(crates[4].position.x, crates[4].position.z), 0, 0.01);
  between('top height', crates[4].position.y, 3.55, 3.63);
  between('awake', b.physics.info().awake, 0, 0);
  const hit = b.physics.raycast(V(5, 3.6, 0), V(-1, 0, 0), 20);
  isTrue('ray finds the crate', hit?.kind === 'prop' && hit.ref === crates[4] && hit.surface === 'wood');
  for (let i = 0; i < 12; i += 1) b.physics.applyImpulse(hit, 60);
  b.run(3);
  isTrue('top crate fell', crates[4].position.y < 1.5);
  between('impact events', impacts, 1, 30);
});

check('explosion: falloff, cover and limits', async () => {
  const b = await Bench.create();
  b.box(0.3, 3, 4, 3, 1.5, 0);
  const near = b.prop(0.6, 0.6, 0.6, 0, 0.3, -2); const far = b.prop(0.6, 0.6, 0.6, 0, 0.3, 5);
  const hidden = b.prop(0.6, 0.6, 0.6, 4, 0.3, 0); const can = b.prop(0.1, 0.12, 0.1, -1, 0.06, 0, { surface: 'metal' });
  b.run(0.1);
  b.physics.explode(V(0, 0.1, 0), 6, 700);
  let fastest = 0;
  b.run(2, 60, () => b.physics.world.forEachRigidBody((body) => { fastest = Math.max(fastest, V(0, 0, 0).copy(body.linvel()).length()); }));
  isTrue('near crate flies', near.position.distanceTo(V(0, 0.3, -2)) > 1.5);
  isTrue('far crate moves less', far.position.distanceTo(V(0, 0.3, 5)) < near.position.distanceTo(V(0, 0.3, -2)));
  between('crate behind the wall', hidden.position.distanceTo(V(4, 0.3, 0)), 0, 0.5);
  between('fastest', fastest, 3, 20);
  isTrue('can stays in the level', can.position.y > 0);
});

check('player pushes light props and stops at heavy ones', async () => {
  const b = await Bench.create();
  const light = b.prop(0.4, 0.5, 0.4, 0, 0.25, -2, { mass: 6 });
  const heavy = b.prop(1.2, 1.2, 1.2, 10, 0.6, -2, { mass: 600 });
  b.start();
  b.walk(0, 1).run(1.5);
  isTrue('light prop is pushed', light.position.z < -3.5);
  between('player keeps moving', -b.feet.z, 5.5, 8);
  b.player.teleport(V(10, 0.02, 0)); b.run(2);
  between('heavy prop holds', heavy.position.z, -2.25, -1.99);
});

/** World positions of a standing soldier's joints, 1.75 m tall. */
const JOINTS = {
  pelvis: [0, 1, 0], chest: [0, 1.22, 0.02], neck: [0, 1.5, 0], head: [0, 1.58, -0.02],
  upperArmL: [-0.2, 1.45, 0], forearmL: [-0.26, 1.18, -0.02], handL: [-0.2, 1.1, -0.24], upperArmR: [0.2, 1.45, 0], forearmR: [0.27, 1.18, 0], handR: [0.18, 1.12, -0.22],
  thighL: [-0.1, 0.95, 0], calfL: [-0.12, 0.52, -0.06], footL: [-0.12, 0.09, 0.02], thighR: [0.1, 0.95, 0], calfR: [0.12, 0.52, 0.02], footR: [0.12, 0.09, 0.14],
};
function soldier(position, yaw = 0) {
  const root = new THREE.Object3D();
  root.position.copy(position); root.rotation.y = yaw;
  const bones = {};
  for (const [name, at] of Object.entries(JOINTS)) { bones[name] = new THREE.Object3D(); bones[name].position.fromArray(at); root.add(bones[name]); }
  root.updateMatrixWorld(true);
  return bones;
}

check('ragdolls: settle, hold together, stay above the floor', async () => {
  const b = await Bench.create();
  b.tris(0.3, 3, 10, 6, 1.5, 0); b.tris(4, 0.9, 1.5, -6, 0.45, 0);
  for (let i = 0; i < 8; i += 1) b.box(3, 0.18 * (i + 1), 0.3, 0, 0.09 * (i + 1), -4 - i * 0.3);
  const cases = [
    ['shot', V(0, 0, 0), 0, V(0, 0, 0), V(0, 20, 130)], ['running', V(3, 0, 0), 0, V(0, 0, -6), V(20, 0, 0)],
    ['against a wall', V(5.45, 0, 0), 1, V(4, 0, 0), V(200, 60, 0)], ['over a low wall', V(-6, 0.02, 1.4), 0, V(0, 0, -4), V(0, 40, -150)],
    ['on stairs', V(0, 0.9, -5.2), 2, V(0, 0, 0), V(0, 10, 90)], ['blast', V(-2, 0, 4), 0, V(0, 0, 0), V(600, 900, 0)],
  ];
  const dolls = cases.map(([name, at, yaw, velocity, impulse]) => {
    const doll = b.physics.createHumanoidRagdoll(soldier(at, yaw), { velocity });
    doll.applyImpulse('chest', null, impulse);
    return { name, doll };
  });
  let fastest = 0; let ms = 0;
  const begin = performance.now();
  b.run(8, 60, () => { for (const { doll } of dolls) for (const part of doll.parts) fastest = Math.max(fastest, part.velocity.length()); });
  ms = (performance.now() - begin) / 480;
  between('fastest part', fastest, 1, 22);
  between('ms per step for 6 bodies', ms, 0, 6);
  for (const { name, doll } of dolls) {
    isTrue(`${name}: settled`, doll.settled);
    let gap = 0; let lowest = 9;
    for (const part of doll.parts) {
      lowest = Math.min(lowest, part.collider.translation().y);
      if (!part.joint) continue;
      const first = V(0, 0, 0).copy(part.joint.anchor1()).applyQuaternion(part.parent.turn).add(part.parent.current);
      gap = Math.max(gap, first.distanceTo(V(0, 0, 0).copy(part.joint.anchor2()).applyQuaternion(part.turn).add(part.current)));
    }
    between(`${name}: joint gap`, gap, 0, 0.03);
    between(`${name}: lowest part`, lowest, 0.02, 2);
    const before = doll.parts.map((part) => part.current.clone());
    b.run(0.5);
    between(`${name}: movement at rest`, Math.max(...doll.parts.map((part, i) => part.current.distanceTo(before[i]))), 0, 0.002);
  }
});

check('ragdoll knees and elbows bend the right way', async () => {
  const b = await Bench.create();
  const doll = b.physics.createHumanoidRagdoll(soldier(V(0, 0, 0)), {});
  doll.applyImpulse('chest', null, V(30, 0, -160));
  let worst = 0;
  const angle = (part) => {
    const world = (p) => p.direction.clone().applyQuaternion(p.start.clone().invert()).applyQuaternion(p.turn);
    return world(part.parent).angleTo(world(part));
  };
  for (const part of doll.parts) part.start = part.turn.clone();
  b.run(4, 60, () => { for (const name of ['calfL', 'calfR', 'forearmL', 'forearmR']) worst = Math.max(worst, angle(doll.byName.get(name))); });
  between('largest bend', worst, 0.05, 2.6);
});

check('bones follow the ragdoll', async () => {
  const b = await Bench.create();
  const bones = soldier(V(2, 0, 1), 0.7);
  bones.pelvis.parent.scale.setScalar(1);
  const doll = b.physics.createHumanoidRagdoll(bones, { velocity: V(1, 0, 1) });
  b.run(3, 60, () => doll.apply());
  const position = V(0, 0, 0); const turn = new THREE.Quaternion();
  doll.read('pelvis', position, turn);
  bones.pelvis.updateWorldMatrix(true, false);
  between('pelvis error', position.distanceTo(V(0, 0, 0).setFromMatrixPosition(bones.pelvis.matrixWorld)), 0, 0.001);
  between('pelvis turn error', turn.angleTo(bones.pelvis.getWorldQuaternion(new THREE.Quaternion())), 0, 0.01);
  const before = b.physics.info().colliders;
  doll.dispose();
  isTrue('dispose frees the bodies', b.physics.info().colliders === before - doll.parts.length && b.physics.info().ragdolls === 0);
});

check('debris: pool cap, bounce and rest', async () => {
  const b = await Bench.create();
  let bounces = 0;
  for (let i = 0; i < 70; i += 1) b.physics.debris.spawn({ position: V(i * 0.1, 1, 0), velocity: V(1, 2, 0), life: 4, onBounce: () => { bounces += 1; } });
  between('bodies', b.physics.debris.items.length, 1, 48);
  b.run(2);
  isTrue('they bounce', bounces > 20);
  between('lowest', Math.min(...b.physics.debris.items.map((i) => i.position.y)), 0, 0.1);
  b.run(3);
  isTrue('they expire', b.physics.debris.items.every((i) => !i.active));
});

check('raycast: masks, exclusion, enemies and cost', async () => {
  const b = await Bench.create();
  const wall = b.box(4, 4, 0.2, 0, 2, -10, 'brick');
  b.start();
  const from = V(0, 1.5, 0); const ahead = V(0, 0, -1);
  isTrue('wall', b.physics.raycast(from, ahead, 50).ref === wall);
  isTrue('surface', b.physics.raycast(from, ahead, 50).surface === 'brick');
  isTrue('exclude', b.physics.raycast(from, ahead, 50, { exclude: wall }) === null);
  isTrue('player is not hit by default', b.physics.raycast(V(0, 1.5, 3), ahead, 5) === null);
  isTrue('player mask', b.physics.raycast(V(0, 1.2, 3), ahead, 5, { mask: GROUP.PLAYER | GROUP.STATIC })?.kind === 'player');
  b.ctx.enemies = { raycast: (o, d, max) => (max > 4 ? { kind: 'enemy', distance: 4, point: V(0, 1, -4), normal: V(0, 0, 1), surface: 'flesh', ref: 1, bone: 'head' } : null) };
  isTrue('enemy in front of the wall', b.physics.raycast(from, ahead, 50).kind === 'enemy');
  isTrue('enemy masked out', b.physics.raycast(from, ahead, 50, { mask: GROUP.STATIC }).kind === 'static');
  const begin = performance.now();
  for (let i = 0; i < 5000; i += 1) b.physics.raycast(from, ahead, 50);
  between('microseconds per ray', (performance.now() - begin) / 5, 0, 60);
});

let failed = 0;
for (const { name, run } of checks) {
  if (only && !name.includes(only)) continue;
  failures = []; notes = [];
  try { await run(); } catch (error) { failures.push(error.stack); }
  if (failures.length) failed += 1;
  print(`${failures.length ? 'FAIL' : 'ok  '} ${name}${verbose || failures.length ? `\n       ${notes.join(', ')}` : ''}`);
  for (const failure of failures) print(`       - ${failure}`);
}
print(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
