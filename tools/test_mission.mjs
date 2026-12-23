/** Cold Harbour regressions. Run with node tools/test_mission.mjs, without WebGL or input devices. */
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import level from '../public/assets/level/level.json' with { type: 'json' };
import { EventBus } from '../src/core/events.js';
import GameMode from '../src/game/GameMode.js';
import { PHASES, QUAY } from '../src/game/mission.js';
import { PilotBoat } from '../src/game/PilotBoat.js';
import PlayerSystem from '../src/player/PlayerSystem.js';
import WeaponSystem from '../src/weapons/WeaponSystem.js';
import { Navigation } from '../src/world/Navigation.js';

const vec = (xyz) => new THREE.Vector3().fromArray(xyz);
const nav = new Navigation(level.nav);

/** Use actual level spawns, player, supplies, score and weapon slots. Arriving guards can be removed by the test. */
function setup(phase = 0) {
  const ctx = {
    events: new EventBus(), engine: { time: 0 }, camera: new THREE.PerspectiveCamera(),
    params: new URLSearchParams({ phase }), settings: { get: (name) => ({ quality: 'high', lighting: 'dusk' })[name] },
    world: {
      spawns: { player: { position: vec(level.spawn.position), yaw: level.spawn.yaw }, enemy: level.enemy.map(vec) },
      objectives: level.objectives.map((o) => ({ ...o, position: vec(o.position) })),
      playable: (p) => nav.nearest(p, 0.6) >= 0,
    },
    enemies: { list: [], clear() { this.list.length = 0; }, spawn(position, type) { this.list.push({ position, type, alive: true }); } },
    input: { down: (name) => name === 'use' && ctx.using },
    ui: { brief(lines) { ctx.brief = lines; } },
    physics: { createCharacter: () => ({ teleport() {}, setHeight() {} }) },
  };
  ctx.player = new PlayerSystem(ctx); ctx.player.init();
  ctx.weapons = new WeaponSystem(ctx);
  ctx.events.on('player:respawned', () => ctx.weapons.reset());
  ctx.mode = new GameMode(ctx); ctx.mode.init(); ctx.mode.restart();
  ctx.advance = (seconds) => { for (let i = 0; i < Math.round(seconds * 10); i += 1) ctx.mode.update(0.1); };
  ctx.moveToTarget = () => ctx.player.teleport(ctx.mode.place.position);
  return ctx;
}

/** Advance a wave with the director spawning real mixes. No assumptions about the random order or intervals. */
function clearWaves(ctx) {
  const start = ctx.mode.phaseIndex;
  for (let i = 0; i < 1500 && ctx.mode.phaseIndex === start; i += 1) {
    for (const enemy of ctx.enemies.list) ctx.events.emit('enemy:killed', { enemy, source: 'player' });
    ctx.enemies.clear();
    ctx.mode.update(0.1);
  }
  assert.equal(ctx.mode.phaseIndex, start + 1);
}

test('mission restart resets waves, briefing time and phase safely', () => {
  const ctx = setup('bogus');
  ctx.advance(3); assert.equal(ctx.mode.wave, 1);
  ctx.mode.start();
  assert.equal(ctx.mode.wave, 0);
  assert.equal(ctx.mode.phaseIndex, 0);
  assert.equal(ctx.brief[1], 'Kestrel Sound, 19:26');
});

test('checkpoint preserves active gun, slot order, phase-start score and time, while counting deaths', () => {
  const ctx = setup();
  const { mode, player, weapons } = ctx;
  const ids = ['shotgun', 'marksman', 'smg'];
  weapons.reset(ids, 1);
  player.teleport(new THREE.Vector3(1.5, 0, 19), 1.21);
  clearWaves(ctx);
  const elapsed = mode.elapsed, score = mode.score;
  assert.equal(mode.wave, 3); assert.equal(mode.kills, 22);
  for (let i = 1; i <= 2; i += 1) {
    ctx.moveToTarget(); ctx.advance(2);
    assert.equal(mode.wave, 4);
    weapons.reset(); ctx.events.emit('enemy:killed', { source: 'player' });
    player.damage(300); assert.equal(mode.state, 'dead');
    mode.checkpoint();
    assert.equal(mode.state, 'playing'); assert.equal(mode.stats.deaths, i);
    assert.equal(mode.wave, 3); assert.equal(mode.score, score); assert.equal(mode.elapsed, elapsed);
    assert.equal(player.yaw, 1.21); assert.deepEqual(player.position.toArray(), [1.5, 0, 19]);
    assert.deepEqual(weapons.slots.map((s) => s.id), ids); assert.equal(weapons.current.id, ids[1]);
    assert.deepEqual(ctx.world.spawns.player.position.toArray(), level.spawn.position);
  }
});

test('hold and relay timers respect contest, distance, interruption, line of sight and pause', () => {
  const ctx = setup(1); const { mode, enemies } = ctx;
  ctx.moveToTarget(); ctx.advance(1);
  const held = mode.step.held;
  enemies.list.push({ position: mode.place.position.clone() }); ctx.advance(0.5);
  assert.equal(mode.step.held, held);
  enemies.clear(); ctx.player.teleport(vec(level.spawn.position)); ctx.advance(1);
  assert.equal(mode.step.held, held);
  ctx.moveToTarget(); ctx.advance(90);
  assert.equal(mode.phase.id, 'crane');
  ctx.moveToTarget(); ctx.advance(100.2);
  assert.equal(mode.phase.id, 'relay');
  ctx.moveToTarget(); ctx.using = true;
  ctx.world.lineOfSight = () => false; ctx.advance(5); assert.equal(mode.step.plant, 0);
  ctx.world.lineOfSight = () => true; ctx.advance(2); ctx.using = false; ctx.advance(1);
  assert.equal(mode.step.plant, 0);
  ctx.using = true; ctx.advance(4.3); assert.ok(mode.step.planted);
  const clock = mode.step.held;
  mode.pause(); ctx.advance(1); assert.equal(mode.step.held, clock); mode.resume();
  enemies.list.push({ position: mode.place.position.clone() }); ctx.advance(1); assert.equal(mode.step.held, clock);
  enemies.clear();
  let effects = 0, impulses = 0;
  ctx.fx = { explosion() { effects += 1; } };
  ctx.events.on('explosion', () => ctx.fx.explosion());
  ctx.physics.explode = () => { impulses += 1; };
  ctx.advance(90); assert.equal(mode.phase.id, 'assault');
  assert.equal(effects, 1); assert.equal(impulses, 1);
});

test('surviving guards cannot award an extra assault wave, extraction requires returning to the quay', () => {
  const ctx = setup(4); const { mode } = ctx;
  ctx.enemies.list.push({ position: vec([29, 0, 3]) });
  ctx.advance(24); ctx.enemies.clear(); ctx.advance(16);
  assert.equal(mode.score, 0); assert.equal(mode.wave, 0);
  let waveAwards = 0;
  ctx.events.on('mode:score', ({ reason }) => { if (reason === 'Wave cleared') waveAwards += 1; });
  ctx.moveToTarget(); clearWaves(ctx);
  assert.equal(waveAwards, 2); assert.equal(mode.wave, 3); assert.equal(mode.phase.id, 'extract');
  assert.deepEqual(mode.place.position.toArray(), QUAY);
  const market = ctx.world.objectives.find((o) => o.id === 'market').position;
  assert.ok(nav.findPath(market, mode.place.position).length > 0);
  ctx.moveToTarget(); ctx.advance(5); ctx.player.teleport(market); ctx.advance(18);
  assert.equal(mode.state, 'playing'); assert.ok(mode.step.signalled);
  ctx.moveToTarget(); ctx.advance(16); assert.equal(mode.state, 'won');
  assert.equal(mode.report.steps.length, PHASES.length);
});

test('supply stock vanishes on a refill, returns after cooldown and cannot be taken twice in one hold', () => {
  const ctx = setup(1);
  const point = ctx.mode.supplies.points[0]; point.stock = { visible: true };
  ctx.player.teleport(point.position); ctx.weapons.current.ammo = 1;
  ctx.advance(0.1); ctx.using = true; ctx.advance(2);
  assert.equal(point.stock.visible, false);
  assert.equal(ctx.weapons.current.ammo, ctx.weapons.current.magazine);
  assert.equal(ctx.weapons.slots.length, 2);
  ctx.using = false; ctx.advance(50); assert.equal(point.stock.visible, true);
});

test('a supply refill becoming available mid-interaction requires a fresh press', () => {
  const ctx = setup(1);
  const point = ctx.mode.supplies.points[0];
  point.ready = 0.5; ctx.weapons.current.ammo = 1;
  ctx.player.teleport(point.position);
  ctx.advance(0.1); ctx.using = true; ctx.advance(2);
  assert.equal(ctx.weapons.current.ammo, 1);
  ctx.using = false; ctx.advance(0.1); ctx.using = true; ctx.advance(1);
  assert.equal(ctx.weapons.current.ammo, ctx.weapons.current.magazine);
});

test('launch approaches from the open channel, stops behind the quay and never passes through the quay wall', () => {
  const launch = new PilotBoat(new THREE.Scene(), new THREE.MeshStandardMaterial());
  assert.equal(launch.mesh.visible, false);
  const bounds = new THREE.Box3();
  for (let i = 0; i <= 240; i += 1) {
    launch.update(i / 10, 20, QUAY[0]);
    bounds.setFromObject(launch.mesh, true);
    assert.ok(bounds.min.z > 46 && bounds.max.z < 59);
    assert.ok(bounds.min.y < -2 && bounds.max.y > 4);
  }
  assert.equal(launch.mesh.position.x, QUAY[0]);
});
