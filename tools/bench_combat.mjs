/**
 * Full mission, real AI and input. Run against a production preview with Playwright available.
 * node tools/bench_combat.mjs trace|time|uncapped http://127.0.0.1:4173/ shots/combat
 * Tracing and screenshots are deliberately excluded from timing runs.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { watchStorage } from './webgl_storage.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const [mode, base, out] = process.argv.slice(2);
assert.ok(['time', 'trace', 'uncapped'].includes(mode) && base && out, 'Expected mode, preview URL and output directory');
const trace = mode === 'trace';
const url = new URL('?harness=1&autostart=1&quality=high&lighting=afternoon&difficulty=regular', base);
const args = mode === 'uncapped' ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : [];
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true, chromiumSandbox: true, args });
const errors = [];
mkdirSync(out, { recursive: true });

function save(name, data) {
  writeFileSync(join(out, name + '.png'), Buffer.from(data.split(',')[1], 'base64'));
}

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const p = n => s[Math.ceil(s.length * n) - 1];
  return { frames: s.length, fps: s.length * 1000 / s.reduce((a, b) => a + b), median: p(0.5), p95: p(0.95), p99: p(0.99), worst: p(1) };
}

function seed() {
  let state = 12345;
  // Renderer allocations (e.g. three's UUIDs) and browser callbacks may consume random
  // numbers. Give each simulation tick an independent, repeatable starting point.
  window.seedTick = n => { state = 1 + (Math.imul(n + 4000, 0x9e3779b1) >>> 0) % 2147483646; };
  Math.random = () => (state = (state * 16807) % 2147483647) / 2147483647;
}

async function fight(trace) {
  const g = window.__game, c = g.ctx, { render: r, player, enemies, input, weapons } = c;
  const gl = r.renderer.getContext(), meter = window.storageCensus;
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  const snapshot = () => ({ ...meter.read(), estimate: r.textureMemory() });
  const dimensions = () => ({
    buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], scene: [r.post.width, r.post.height],
    scale: r.resolution.scale, adaptive: r.resolution.enabled, relief: r.resolution.relief,
    quality: c.settings.get('quality'), passes: { ...r.options }, lighting: c.settings.get('lighting'),
  });
  const systems = c.engine.systems.map(([key]) => key);
  // Keep the director's choices, AI and aim independent of the number of particles
  // spawned by incidental effects. Execute every original system at its usual rate.
  c.engine.systems.forEach(([, system], index) => {
    const update = system.update;
    if (!update) return;
    let tick = 0;
    system.update = function (...args) {
      window.seedTick(2000 + index * 2000 + tick++);
      return update.apply(this, args);
    };
  });
  const result = { systems, gpu: r.gpu, initial: dimensions(), samples: [], allocations: [], captures: {}, swaps: [], changes: [] };
  const counters = { shots: 0, hits: 0, incoming: 0, impacts: 0, switches: 0, particles: 0, enemies: 0, distance: 0 };
  c.events.on('weapon:fired', e => { counters.shots++; counters.impacts += e.hits.filter(Boolean).length; });
  c.events.on('enemy:fired', () => counters.incoming++);
  c.events.on('enemy:hit', () => counters.hits++);
  const swaps = [];
  c.events.on('weapon:switch', e => { counters.switches++; swaps.push({ frame: i, gun: e.weapon.id }); });
  // Invulnerability keeps all runs alive through the same sample. Normal mission waves still spawn.
  player.invulnerable = true;
  window.seedTick(-300);
  const spawn = (x, z, type) => enemies.spawn(new g.THREE.Vector3(x, 0, z), type);
  spawn(-5.8, 12.7, 'rifleman');
  spawn(3, 13.6, 'rusher');
  spawn(8, 12, 'heavy');
  const walk = player.position.clone();
  const warm = 264, length = 420;
  const press = (action, down) => { if (input.down(action) !== down) input.inject(action, down); };
  const held = (...ticks) => ticks.includes(i);
  let i = -warm;
  const advance = () => {
    window.seedTick(i);
    press('forward', i >= -120 && i < -85 || i >= 85 && i < 118);
    press('back', i >= 218 && i < 248);
    press('left', i >= 15 && i < 39 || i >= 245 && i < 267);
    press('right', i >= 44 && i < 67 || i >= 310 && i < 340);
    press('ads', i >= -185 && i < -145 || i >= 50 && i < 111 || i >= 324 && i < 370);
    press('swap', held(-132, -79, 115, 223));
    press('grenade', i >= 262 && i < 288);
    press('fire', i >= -159 && i < -144 || i >= 3 && i < 109 && i % 32 < 21
      || i >= 158 && i < 221 && i % 12 < 4 || i >= 351 && i % 26 < 17);
    // Track targets in the lane while strafing. Fire through the weapon and physics systems.
    const target = enemies.list.find(e => e.alive && e.position.x > player.eye.x + 2 && Math.abs(e.position.z - player.eye.z) < 5);
    const dx = (target?.position.x ?? 9) - player.eye.x, dz = (target?.position.z ?? 13) - player.eye.z;
    player.yaw = Math.atan2(-dx, -dz) + 0.025 * Math.sin(i / 17);
    player.pitch = Math.atan2(1.18 - player.eye.y, Math.hypot(dx, dz)) + 0.014 * Math.sin(i / 8);
    g.step(); g.render();
  };
  for (; i < 0; i++) { advance(); await frame(); }
  result.warm = { frames: warm, shots: counters.shots, hits: counters.hits, incoming: counters.incoming, switches: counters.switches };
  for (const key of Object.keys(counters)) counters[key] = 0;
  swaps.length = 0;
  walk.copy(player.position);
  if (trace) { result.start = snapshot(); meter.resetPeak(); }
  let previous = await frame();
  for (; i < length; i++) {
    advance();
    counters.particles = Math.max(counters.particles, c.fx.pool.count + c.fx.viewPool.count);
    counters.enemies = Math.max(counters.enemies, enemies.list.length);
    counters.distance += player.position.distanceTo(walk); walk.copy(player.position);
    if (r.resolution.scale !== 1 || r.post.width !== 1920 || r.post.height !== 1080 || r.resolution.relief) result.changes.push(i);
    if (trace) {
      result.allocations.push(meter.total);
      if (held(12, 68, 185, 380)) {
        result.captures['combat-' + i] = { png: c.canvas.toDataURL(), weapon: weapons.current.id, actors: enemies.list.length,
          position: c.camera.position.toArray(), rotation: c.camera.quaternion.toArray(), fov: c.camera.fov, particles: c.fx.pool.count };
      }
    }
    const now = await frame();
    if (!trace) result.samples.push(now - previous);
    previous = now;
  }
  result.fight = { ...counters };
  result.swaps = swaps.slice();
  result.final = dimensions();
  if (trace) {
    result.end = snapshot();
    meter.resetPeak();
    result.loadouts = [];
    // Normal inventory lifetimes including a third slot and replacing the held weapon.
    for (const id of ['pistol', 'smg', 'carbine', 'shotgun', 'marksman']) {
      weapons.give(id);
      for (let j = 0; j < 75; j++) { window.seedTick(500 + result.loadouts.length * 75 + j); g.step(); g.render(); if (j % 5 === 4) await frame(); }
      result.loadouts.push({ id: weapons.current.id, slots: weapons.slots.map(w => w.id), bytes: meter.total, peak: meter.read().peak });
    }
    result.busy = snapshot();
  }
  result.gl = gl.getError();
  result.audio = c.audio.info().state;
  result.log = g.logs().filter(entry => entry.level === 'error');
  return result;
}

async function still(view) {
  const g = window.__game, c = g.ctx, r = c.render;
  if (view === 'soldier') {
    c.enemies.clear(); c.fx.clear();
    window.seedTick(1000);
    c.enemies.spawn(new g.THREE.Vector3(-8, 0, 13), 'rifleman', { passive: true, yaw: Math.PI / 2 });
  }
  if (view === 'yard') c.enemies.clear();
  if (view === 'dusk') c.settings.set('lighting', 'dusk');
  if (['low', 'ultra', 'high'].includes(view)) c.settings.set('quality', view);
  const custom = { soldier: { position: [-9.18, 1.45, 13.22], target: [-8, 1.41, 13], fov: 52 },
    wall: { position: [-16.45, 1.55, 10.95], target: [-14.9, 1.6, 10], fov: 68 } };
  g.freeCamera({ ...(custom[view] ?? c.world.views[view] ?? c.world.views.yard), hideViewmodel: true });
  g.step(2); r.post.snap = 3;
  for (let i = 0; i < 12; i++) { g.render(); if (i % 4 === 2) await new Promise(requestAnimationFrame); }
  return { png: c.canvas.toDataURL(), preset: c.settings.get('quality'), lighting: c.settings.get('lighting'),
    position: c.camera.position.toArray(), rotation: c.camera.quaternion.toArray(), fov: c.camera.fov,
    scene: [r.post.width, r.post.height], shadow: [r.shadows.staticTarget.width, r.shadows.staticTarget.height],
    gl: r.renderer.getContext().getError(), bytes: window.storageCensus.total, log: g.logs().filter(e => e.level === 'error') };
}

try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => errors.push(e.stack));
  page.on('console', m => { if (m.type() === 'error' || /GL_INVALID|WebGL:|shader error/i.test(m.text())) errors.push(m.text().slice(0, 1000)); });
  page.on('response', res => { if (res.status() >= 400) errors.push(res.url() + ' ' + res.status()); });
  await page.addInitScript(seed);
  if (trace) await page.addInitScript(watchStorage);
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__game?.ready, null, { timeout: 150000 });
  await page.evaluate(seed);
  const report = await page.evaluate(fight, trace);
  Object.assign(report, { url, browser: browser.version(), errors, mode, args });
  if (!trace) report.stats = stats(report.samples);
  const record = () => writeFileSync(join(out, mode + '.json'), JSON.stringify(report, null, 2));
  const extract = (view, data) => { save(view, data.png); delete data.png; report.captures[view] = data; };
  for (const [name, data] of Object.entries(report.captures)) extract(name, data);
  record();
  process.stdout.write(JSON.stringify({ out, gpu: report.gpu, combat: report.fight, stats: report.stats,
    combatPeakBytes: report.end?.peak, inventoryPeakBytes: report.busy?.peak, errors }) + '\n');
  if (trace) {
    for (const view of ['soldier', 'yard', 'containers', 'wall', 'street', 'dusk', 'low', 'ultra', 'high']) {
      extract(view, await page.evaluate(still, view));
      record();
      assert.equal(report.captures[view].gl, 0);
      assert.deepEqual(report.captures[view].log, []);
      if (['low', 'ultra', 'high'].includes(view)) assert.equal(report.captures[view].preset, view);
    }
    assert.deepEqual(report.busy.unknown, []);
    assert.deepEqual(report.loadouts.map(item => item.id), ['pistol', 'smg', 'carbine', 'shotgun', 'marksman']);
    assert.equal(report.allocations.length, 420);
    assert.ok(report.end.peak >= Math.max(...report.allocations));
  }
  assert.equal(report.systems.length, 10);
  assert.equal(report.gl, 0);
  assert.deepEqual(report.log, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(report.initial, report.final);
  assert.deepEqual(report.changes, []);
  assert.equal(report.final.quality, 'high');
  assert.equal(report.fight.switches, 2);
  assert.equal(report.swaps.length, 2);
  assert.equal(report.final.scale, 1);
  assert.deepEqual(report.final.scene, [1920, 1080]);
  assert.equal(report.final.adaptive, false);
  assert.deepEqual(report.final.buffer, [1920, 1080]);
  for (const [key, n] of Object.entries(report.fight)) assert.ok(n > 0, 'No combat evidence for ' + key);
} finally { await browser.close(); }
