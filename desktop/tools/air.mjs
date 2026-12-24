/**
 * Sample the real web emitter schedule and the nine-texel ParticlePool format.
 * Godot replays only births; flight, animation and lighting stay live on the GPU.
 * Run desktop/.tools/node/node.exe desktop/tools/air.mjs after npm ci.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Scene, PerspectiveCamera, Vector3 } from 'three';
import { harbourDetail } from '../../src/world/Harbour.js';
import FxSystem from '../../src/fx/FxSystem.js';
import { Atmosphere } from '../../src/fx/Atmosphere.js';
import { ParticlePool } from '../../src/fx/ParticlePool.js';

const assets = resolve(import.meta.dirname, '../../public/assets');
const folder = resolve(import.meta.dirname, '../data/world');
const read = name => readFileSync(join(assets, name));
const { books, columns, bounds } = JSON.parse(read('fx/flipbooks.json'));
const { emitters } = JSON.parse(read('level/level.json'));
const sources = [...emitters, ...harbourDetail().emitters];
const fires = emitters.filter(e => e.type === 'barrel' || e.type === 'fire');
const period = 48, fps = 60;
const rows = { billow: [], fire: [], sprites: [] };
const pools = new Map();
const scene = new Scene(), camera = new PerspectiveCamera();
const world = { fxEmitters: sources };
const fx = new FxSystem({ scene, camera, world });
fx.density = 1;
fx.pool = new ParticlePool({books}, 8192);

// Stable bakes, including random life, angular velocity, flips and wind spread.
// The build runs in its own Node process; restore random after sampling.
const random = Math.random;
let seed = 1637;
Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
try {
  // Record even distant emitters. The live camera applies their distance gates.
  fx.eye.distanceTo = () => 0;
  // Haze spawns relative to the eye in web. Use the yard floor as the reference
  // plane. In Godot it wraps in world space, so it doesn't stick to the camera.
  fx.ray = (p, d) => d.y < -0.8
    ? { point: new Vector3(p.x, 0, p.z), normal: new Vector3(0, 1, 0) } : null;
  fx.light = (p, color, intensity) => {
    const key = p.toArray().join(',');
    if (!pools.has(key)) pools.set(key, {position:p.toArray(), color, pulses:[]});
    pools.get(key).pulses.push([fx.pool.time, intensity]);
  };
  const air = new Atmosphere(fx);
  air.placeEmitters();
  const emit = fx.pool.emit.bind(fx.pool);
  fx.pool.emit = p => {
    // Wrapped negative birth times already prefill the chimneys at time zero.
    if (p.delay < 0) return;
    const slot = fx.pool.count;
    emit(p);
    if (fx.pool.count !== slot + 1 || !rows[p.book]) throw Error('Unexpected atmospheric particle');
    const row = Array.from(fx.pool.data.subarray(slot * 36, slot * 36 + 36));
    if (row.some(v => !Number.isFinite(v)) || p.life >= period) throw Error('Bad particle record');
    const haze = p.ground > -1e5;
    const nearFire = fires.some(({position: [x,,z]}) => Math.hypot(x-p.x, z-p.z) < 0.5);
    const distance = p.book === 'sprites' ? 40 : p.life > 15 ? 520 :
      haze ? 34 : nearFire ? 60 : 90;
    rows[p.book].push([...row, distance, Number(haze), 0, 0]);
  };
  for (let tick = 0; tick < period * fps; ++tick) {
    fx.pool.time = tick / fps;
    air.update(1 / fps, fx.pool.time);
  }
} finally {
  Math.random = random;
}

const streams = [], batches = [];
for (const [name, records] of Object.entries(rows)) {
  const book = books[name], count = records.length;
  if (!count) throw Error('Empty particle stream: ' + name);
  // Spread a reduced-density prefix across the whole timeline. A MultiMesh
  // can then change its visible count without rewriting any instance data.
  records.sort((a,b) => (a[3] * 1.61803 % 1) - (b[3] * 1.61803 % 1));
  const texture = new Float32Array(Math.ceil(count / 32) * 32 * 40);
  texture.set(records.flat());
  streams.push(Buffer.from(texture.buffer));
  const maps = {};
  for (const kind of book.kind === 'color' ? ['main'] : ['main','alpha','low','motion']) {
    const bytes = read('fx/' + name + '_' + kind + '.webp');
    maps[kind] = bytes.length;
    streams.push(bytes);
  }
  batches.push({ name, count, maps, start:book.start, grid:[columns, Math.ceil(book.count/columns)] });
}
const header = Buffer.from(JSON.stringify({period, batches, lights:[...pools.values()],
  wind:fx.wind.toArray(), layers:bounds.length}));
const size = Buffer.alloc(4);
size.writeUInt32LE(header.length);
const blob = Buffer.concat([size, header, Buffer.from(Float32Array.from(bounds.flat()).buffer), ...streams]);
mkdirSync(folder, {recursive:true});
const target = join(folder, 'air.bin');
writeFileSync(target + '.tmp', blob);
renameSync(target + '.tmp', target);
console.log('Saltworks atmosphere:', sources.length, 'sources,', pools.size, 'flickering lights,',
  batches.map(b => b.count + ' ' + b.name).join(', '), 'in', blob.length, 'bytes');
