/** Third-person view: camera placement and the line of a shot. Run with node tools/test_third_person.mjs. No browser required. */
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { EventBus } from '../src/core/events.js';
import PhysicsSystem from '../src/physics/PhysicsSystem.js';
import { ShoulderCamera } from '../src/player/ShoulderCamera.js';
import { SHOULDER } from '../src/player/tuning.js';

const { Vector3 } = THREE;
const STEP = 1 / 60;
const EYE = new Vector3(0, 1.68, 0);

/** A floor, any extra boxes [size, position], and a camera that looks along -Z from the eye. */
async function scene(boxes = [], view = 'third') {
  const settings = { cameraView: view, get(key) { return this[key]; } };
  const ctx = { events: new EventBus(), settings, camera: new THREE.PerspectiveCamera(), weapons: { current: { definition: {} } } };
  const physics = ctx.physics = new PhysicsSystem(ctx);
  await physics.init();
  for (const [size, position] of [[[60, 0.2, 60], [0, -0.1, 0]], ...boxes]) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size));
    mesh.position.set(...position);
    physics.addStatic(mesh, 'concrete');
  }
  const shoulder = new ShoulderCamera(ctx);
  const state = { ads: 0, alive: true, feet: new Vector3(), body: null };
  const run = (frames, pitch = 0) => {
    for (let i = 0; i < frames; i += 1) {
      shoulder.advance(STEP, state.ads);
      ctx.camera.position.copy(EYE); ctx.camera.rotation.set(pitch, 0, 0, 'YXZ');
      shoulder.place(STEP, ctx.camera, state);
      ctx.camera.updateMatrixWorld();
    }
  };
  return { ctx, shoulder, state, run, free: () => { physics.queue.free(); physics.world.free(); } };
}

test('first person never moves the camera off the eye', async () => {
  const { ctx, shoulder, run, free } = await scene([], 'first');
  try {
    run(30);
    assert.equal(shoulder.shown, false);
    assert.ok(ctx.camera.position.equals(EYE));
  } finally { free(); }
});

test('in the open the camera settles behind the right shoulder, closer while aiming', async () => {
  const { ctx, shoulder, state, run, free } = await scene();
  try {
    run(120);
    assert.equal(shoulder.shown, true);
    const { x, y, z } = ctx.camera.position;
    assert.ok(Math.abs(x - SHOULDER.hip.side) < 0.02 && Math.abs(y - EYE.y - SHOULDER.hip.up) < 0.02 && Math.abs(z - SHOULDER.hip.back) < 0.02);
    state.ads = 1; run(120);
    assert.ok(Math.abs(ctx.camera.position.z - SHOULDER.aim.back) < 0.02);
  } finally { free(); }
});

test('walls behind, walls beside and the floor hold the camera back', async () => {
  const { ctx, run, free } = await scene([[[8, 4, 0.3], [0, 2, 1.15]], [[0.3, 4, 8], [0.6, 2, 0]]]);
  try {
    run(60);
    assert.ok(ctx.camera.position.z < 1 - 0.14, `camera at z ${ctx.camera.position.z} is in the wall behind`);
    assert.ok(ctx.camera.position.x < 0.45 - 0.14, `camera at x ${ctx.camera.position.x} is in the wall beside`);
  } finally { free(); }
  const open = await scene();
  try { open.run(120, 1.4); assert.ok(open.ctx.camera.position.y > 0.14, 'the camera went through the floor'); } finally { open.free(); }
});

test('a shot starts at the eye and lands under the crosshair', async () => {
  const { ctx, shoulder, run, free } = await scene([[[20, 6, 0.4], [0, 3, -12]]]);
  try {
    run(120);
    const origin = new Vector3(), heading = new Vector3();
    shoulder.aimLine(EYE, origin, heading);
    assert.ok(origin.equals(EYE));
    const hit = ctx.physics.raycast(origin, heading, 100);
    const screen = hit.point.clone().project(ctx.camera);
    assert.ok(Math.hypot(screen.x, screen.y) < 1e-3, `landed at ${screen.x}, ${screen.y}`);
  } finally { free(); }
});

test('the camera may see past a corner, but the shot still hits the cover in front of the operator', async () => {
  // The pillar covers the eye and leaves the view from the shoulder free.
  const { ctx, shoulder, run, free } = await scene([[[0.8, 3, 0.4], [-0.2, 1.5, -1.2]], [[20, 6, 0.4], [0, 3, -12]]]);
  try {
    run(120);
    const origin = new Vector3(), heading = new Vector3();
    const reach = shoulder.aimLine(EYE, origin, heading);
    assert.ok(reach > 11);
    assert.ok(ctx.physics.raycast(origin, heading, 100).distance < 2);
  } finally { free(); }
});

test('a magnifying scope brings the view to the eye and lets it go again', async () => {
  const { ctx, shoulder, state, run, free } = await scene();
  try {
    ctx.weapons.current.definition.scoped = true;
    state.ads = 1; run(60);
    assert.equal(shoulder.shown, false);
    assert.ok(ctx.camera.position.equals(EYE));
    state.ads = 0; run(60);
    assert.equal(shoulder.shown, true);
  } finally { free(); }
});
