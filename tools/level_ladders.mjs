/** Climbs every ladder of the level with the real player, in Node: `node tools/level_ladders.mjs`. */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Collision } from '../src/world/Collision.js';
import { Bench } from './test_movement_bench.mjs';

const data = JSON.parse(readFileSync(new URL('../public/assets/level/level.json', import.meta.url)));
const vec = (a) => new THREE.Vector3().fromArray(a);
const bench = await Bench.create({ floor: false, spawn: vec(data.spawn.position), yaw: 0 });
for (const { mesh, surface } of new Collision(data.collision).meshes) bench.physics.addStatic(mesh, surface);
bench.ctx.world.ladders = data.ladders.map((l) => ({ bottom: vec(l.bottom), top: vec(l.top), normal: vec(l.normal) }));
bench.start();
for (const { bottom, top, normal } of bench.ctx.world.ladders) {
  bench.player.teleport(bottom.clone().addScaledVector(normal, 0.9).add(new THREE.Vector3(0, 0.05, 0)));
  bench.player.yaw = Math.atan2(normal.x, normal.z);
  bench.walk(0, 1).run(2.6); bench.walk(0, 0).run(0.8);
  const { x, y, z } = bench.feet, beyond = (top.x - x) * normal.x + (top.z - z) * normal.z;
  const passed = beyond > 0 && y > top.y - 1.1;
  process.stdout.write(`${passed ? 'ok  ' : 'FAIL'} ladder at ${bottom.x}, ${bottom.z}: ended at ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}\n`);
  if (!passed) process.exitCode = 1;
}
