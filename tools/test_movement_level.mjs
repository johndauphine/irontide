/**
 * Walks the real level (public/assets/level/level.json) with the real player, in Node:
 *
 *     node tools/test_movement_level.mjs [seed]
 *
 * 1. Sprints along the navigation paths between all objectives, spawns and many cover spots, and
 *    reports every place where the player gets stuck.
 * 2. Presses random keys for ten minutes of game time, and reports falls out of the level, traps
 *    (no direction is free, not even with a jump) and overlaps with the geometry.
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Collision } from '../src/world/Collision.js';
import { Navigation } from '../src/world/Navigation.js';
import { Bench, V } from './test_movement_bench.mjs';

const print = (text) => process.stdout.write(`${text}\n`);
const data = JSON.parse(readFileSync(new URL('../public/assets/level/level.json', import.meta.url)));
const vec = (a) => new THREE.Vector3().fromArray(a);
const show = (p) => `(${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`;
let seed = Number(process.argv[2] ?? 7);
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const problems = [];

const bench = await Bench.create({ floor: false, spawn: vec(data.spawn.position), yaw: data.spawn.yaw });
for (const { mesh, surface } of new Collision(data.collision).meshes) bench.physics.addStatic(mesh, surface);
bench.ctx.world.ladders = (data.ladders ?? []).map((l) => ({ bottom: vec(l.bottom), top: vec(l.top), normal: vec(l.normal) }));
bench.start();
const { player, ctx: { input } } = bench;
player.invulnerable = true;
const navigation = new Navigation(data.nav);

/** Steer to one point. @returns {boolean} false when the player stopped making progress. */
function goTo(target) {
  let best = Infinity; let still = 0;
  while (still < 1.2) {
    const dx = target.x - bench.feet.x; const dz = target.z - bench.feet.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.35) return true;
    player.yaw = Math.atan2(-dx, -dz);
    bench.walk(0, Math.min(1, distance / 0.8 + 0.3)).run(0.05);
    still = distance < best - 0.05 ? 0 : still + 0.05;
    best = Math.min(best, distance);
  }
  return false;
}

const targets = [...data.objectives.map((o) => vec(o.position)), ...data.enemy.map(vec), ...data.cover.filter((_, i) => i % 4 === 0).map((c) => vec(c.position))];
let walked = 0; let failed = 0;
input.press('sprint');
for (const target of targets) {
  const path = navigation.findPath(bench.feet.clone(), target);
  if (!path.length) { problems.push(`no path from ${show(bench.feet)} to ${show(target)}`); player.teleport(target.clone().add(V(0, 0.05, 0))); continue; }
  for (const point of path) {
    const before = bench.feet.clone();
    if (goTo(point)) { walked += before.distanceTo(bench.feet); continue; }
    failed += 1;
    problems.push(`stuck at ${show(bench.feet)} on the way to ${show(point)}`);
    player.teleport(point.clone().add(V(0, 0.05, 0)));
  }
}
print(`paths: ${targets.length} targets, ${walked.toFixed(0)} m, stuck ${failed} times`);

/** True when the player can leave the spot in some direction. */
function canLeave() {
  const from = bench.feet.clone();
  for (let i = 0; i < 8; i += 1) {
    player.yaw = i * Math.PI / 4;
    bench.walk(0, 1); input.tap('jump'); bench.run(0.7);
    if (Math.hypot(bench.feet.x - from.x, bench.feet.z - from.z) > 0.8) return true;
  }
  return false;
}

let traps = 0; let falls = 0; let overlaps = 0; let mantles = 0; let slides = 0; let slowest = 0;
bench.events.on('player:mantle', () => { mantles += 1; });
bench.events.on('player:slide', () => { slides += 0.5; });
const [x0, x1, z0, z1] = data.bounds;
for (let round = 0; round < 30; round += 1) {
  player.teleport(targets[Math.floor(random() * targets.length)].clone().add(V(0, 0.05, 0)));
  for (let second = 0; second < 20; second += 1) {
    player.yaw += (random() - 0.5) * 2.5;
    if (random() < 0.4) input.tap('jump');
    if (random() < 0.3) input.tap('crouch');
    if (random() < 0.3) input.press('sprint'); else if (random() < 0.3) input.release('sprint');
    bench.walk(random() < 0.25 ? random() * 2 - 1 : 0, random() < 0.9 ? 1 : -1);
    const from = bench.feet.clone();
    const begin = performance.now();
    bench.run(1, [30, 60, 144][round % 3]);
    slowest = Math.max(slowest, performance.now() - begin);
    const p = bench.feet;
    if (p.y < -2 || p.x < x0 - 2 || p.x > x1 + 2 || p.z < z0 - 2 || p.z > z1 + 2 || !Number.isFinite(p.x + p.y + p.z)) { falls += 1; problems.push(`left the level: from ${show(from)} to ${show(p)}`); break; }
    if (!player.motor.body.fits(p, 0.95)) { overlaps += 1; problems.push(`overlap at ${show(p)}`); }
    if (from.distanceTo(p) < 0.1 && !canLeave()) { traps += 1; problems.push(`trapped at ${show(p)}`); break; }
  }
}
print(`random play: 600 s, mantles ${mantles}, slides ${slides}, traps ${traps}, falls ${falls}, overlaps ${overlaps}, slowest second ${slowest.toFixed(1)} ms`);
for (const problem of problems.slice(0, 40)) print(`  - ${problem}`);
process.exitCode = problems.length ? 1 : 0;
