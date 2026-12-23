/** Controller input, aim assist and vibration. Run with node tools/test_gamepad.mjs. No browser or controller required. */
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { EventBus } from '../src/core/events.js';
import { BUTTON, GamepadReader, shapeStick } from '../src/core/gamepad.js';
import { Haptics } from '../src/core/haptics.js';
import { AimAssist } from '../src/player/AimAssist.js';

const STEP = 1 / 60;
const { A, X, LB, RB, RT, MENU } = BUTTON;

/** A fake controller in slot `index`, and the snapshot that the browser would report. */
function fakePad(index = 0, mapping = 'standard') {
  const values = new Array(17).fill(0);
  const pad = { index, id: `Fake pad ${index}`, mapping, connected: true, axes: [0, 0, 0, 0] };
  Object.defineProperty(pad, 'buttons', { get: () => values.map((value) => ({ value, pressed: value > 0.1 })) });
  pad.push = (button, value = 1) => { values[button] = value; };
  return pad;
}

/** Make the browser report these controllers. */
function plugIn(...pads) { Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads: () => pads } }); }

test('every action presses once and stays held', () => {
  const pad = fakePad(); plugIn(null, pad);
  const reader = new GamepadReader(); let presses = 0;
  pad.push(RB);
  for (let i = 0; i < 10; i += 1) { reader.poll(STEP); presses += reader.pressed.has('grenade'); assert.ok(reader.held.has('grenade')); }
  pad.push(RB, 0); reader.poll(STEP);
  assert.equal(presses, 1, 'one press must throw one grenade');
  assert.ok(reader.released.has('grenade'));
});

test('the layout follows the defaults of Call of Duty', () => {
  const { B, Y, LT, L3, R3, LEFT, DOWN } = BUTTON;
  const layout = [[A, 'jump'], [B, 'crouch'], [X, 'reload'], [Y, 'swap'], [LT, 'ads'], [RT, 'fire'], [RB, 'grenade'], [L3, 'sprint'], [R3, 'melee'], [LEFT, 'firemode'], [DOWN, 'view'], [MENU, 'pause']];
  for (const [button, action] of layout) {
    const pad = fakePad(); plugIn(pad); const reader = new GamepadReader();
    pad.push(button); reader.poll(STEP); assert.ok(reader.pressed.has(action), action);
  }
  const pad = fakePad(); plugIn(pad); const reader = new GamepadReader();
  pad.push(LB); reader.poll(STEP); assert.equal(reader.pressed.size, 0, 'LB is tactical equipment, so it must not throw a grenade');
});

test('a trigger near its threshold does not flicker', () => {
  const pad = fakePad(); plugIn(pad); const reader = new GamepadReader(); let presses = 0;
  for (const value of [0.1, 0.32, 0.28, 0.32, 0.27, 0.31]) { pad.push(RT, value); reader.poll(STEP); presses += reader.pressed.has('fire'); }
  assert.equal(presses, 1);
});

test('X reloads at once, but next to something usable a tap reloads and a hold interacts', () => {
  const pad = fakePad(); plugIn(pad); const reader = new GamepadReader();
  const hold = (seconds, offered) => {
    let reloads = 0, used = 0;
    pad.push(X); for (let t = 0; t < seconds; t += STEP) { reader.poll(STEP, { offered }); reloads += reader.pressed.has('reload'); used += reader.held.has('use'); }
    pad.push(X, 0); reader.poll(STEP, { offered }); reloads += reader.pressed.has('reload');
    return { reloads, used };
  };
  assert.equal(hold(0.1, false).reloads, 1);
  assert.equal(hold(1, false).reloads, 1);
  assert.equal(hold(0.1, true).reloads, 1);
  const long = hold(1, true);
  assert.equal(long.reloads, 0); assert.ok(long.used > 50);
});

test('buttons held while a menu closes stay silent until they are let go', () => {
  const pad = fakePad(); plugIn(pad); const reader = new GamepadReader();
  pad.push(A); pad.push(MENU); reader.poll(STEP, { enabled: false });
  reader.poll(STEP); assert.equal(reader.pressed.size, 0); assert.equal(reader.held.size, 0);
  pad.push(A, 0); reader.poll(STEP); pad.push(A); reader.poll(STEP);
  assert.ok(reader.pressed.has('jump')); assert.ok(!reader.held.has('pause'));
});

test('a controller that disconnects lets go of the trigger', () => {
  const pad = fakePad(); plugIn(pad); const reader = new GamepadReader();
  pad.push(RT); pad.axes = [0, -1, 0, 0]; reader.poll(STEP); assert.ok(reader.held.has('fire'));
  plugIn(null);
  assert.equal(reader.poll(STEP), false); assert.ok(reader.released.has('fire'));
  assert.equal(reader.held.size, 0); assert.ok(reader.left.y === 0);
  assert.equal(reader.poll(STEP), true, 'the loss is reported once');
});

test('the controller in use wins over other devices', () => {
  const headset = fakePad(0, ''), idle = fakePad(1), used = fakePad(2);
  plugIn(headset, idle, used); const reader = new GamepadReader();
  reader.poll(STEP); assert.equal(reader.pad.index, 1);
  used.push(A); reader.poll(STEP); assert.equal(reader.pad.index, 2);
  used.push(A, 0); reader.poll(STEP); assert.equal(reader.pad.index, 2);
});

test('the dead zone is round and the full range is reachable', () => {
  const out = { x: 0, y: 0 };
  assert.deepEqual(shapeStick(0.08, 0.05, 0.12, out), { x: 0, y: 0 });
  shapeStick(1, 0, 0.12, out); assert.equal(out.x, 1);
  shapeStick(0.8, 0.8, 0.12, out);
  assert.ok(Math.abs(out.x - out.y) < 1e-9 && Math.hypot(out.x, out.y) <= 1 + 1e-9);
});

/** A soldier 12 m ahead of a player who looks at the chest. */
function duel({ usingPad = true, on = true, visible = true } = {}) {
  const enemy = { alive: true, position: new THREE.Vector3(0, 0, -12), head: new THREE.Vector3(0, 1.65, -12), velocity: new THREE.Vector3(2, 0, 0) };
  const player = { eye: new THREE.Vector3(0, 1.32, 0), yaw: 0, pitch: 0, velocity: new THREE.Vector3() };
  const ctx = {
    input: { usingPad, enabled: true, move: { x: 0, y: 0 }, look: { yaw: 0.01, pitch: 0 } }, settings: { get: () => on },
    enemies: { list: [enemy] }, camera: new THREE.PerspectiveCamera(), world: { lineOfSight: () => visible },
  };
  return { ctx, player, enemy, assist: new AimAssist(ctx, player) };
}

test('aim assist slows the stick over a target and follows its motion', () => {
  const { ctx, player, enemy, assist } = duel();
  assist.update(STEP);
  assert.ok(assist.slow < 0.6);
  // The soldier walks to the right, so the view has to turn right, which is a smaller yaw, and by less than the full motion.
  const full = Math.atan2(-enemy.velocity.x * STEP, 12);
  assert.ok(assist.yaw < 0 && assist.yaw > full, `yaw ${assist.yaw} against ${full}`);
  ctx.input.look.yaw = 0; assist.update(STEP);
  assert.ok(assist.yaw === 0, 'hands off the sticks must not move the view');
  player.yaw = 0.5; assist.update(STEP); assert.equal(assist.slow, 1);
});

test('aim assist ignores the mouse, the setting, and soldiers behind walls', () => {
  for (const options of [{ usingPad: false }, { on: false }, { visible: false }]) {
    const { assist } = duel(options); assist.update(STEP);
    assert.ok(assist.slow === 1 && assist.yaw === 0, JSON.stringify(options));
  }
});

test('vibration follows events, respects the setting and survives a controller that refuses', () => {
  const played = [];
  const motor = { effects: ['dual-rumble', 'trigger-rumble'], playEffect: (type, params) => { played.push({ type, ...params }); return Promise.reject(new Error('busy')); } };
  const events = new EventBus(); const settings = { vibration: true, get(key) { return this[key]; } };
  const input = { usingPad: true, pad: { vibrationActuator: motor } };
  assert.ok(new Haptics({ events, settings, input, player: { eye: new THREE.Vector3() } }));
  events.emit('weapon:fired', { weapon: { definition: { flash: 1 } } });
  assert.equal(played[0].type, 'trigger-rumble'); assert.ok(played[0].rightTrigger > 0);
  events.emit('explosion', { position: new THREE.Vector3(3, 0, 0), radius: 6 });
  assert.equal(played.length, 2);
  events.emit('weapon:empty', {}); assert.equal(played.length, 2, 'a weak effect must not cut off a strong one');
  settings.vibration = false; events.emit('player:died', {}); assert.equal(played.length, 2);
  settings.vibration = true; input.usingPad = false; events.emit('player:died', {}); assert.equal(played.length, 2);
});
