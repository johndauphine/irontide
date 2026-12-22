/**
 * Compresses the vertex streams of level_export.py with meshoptimizer into scene.bin and scene.json.
 * Usage: node tools/level_pack.mjs <work dir> <output dir>. MESHOPT points to meshoptimizer's index.js
 * (npm i meshoptimizer in any folder), because it is a build tool and not a dependency of the game.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { MeshoptEncoder } = await import(process.env.MESHOPT ?? 'meshoptimizer');
await MeshoptEncoder.ready;
const [work, out] = process.argv.slice(2);
const data = JSON.parse(readFileSync(join(work, 'raw.json'), 'utf8'));
const raw = readFileSync(join(work, 'raw.bin'));
const parts = []; let offset = 0;
const push = (bytes) => { parts.push(bytes); const at = [offset, bytes.length]; offset += bytes.length; return at; };

for (const batch of data.batches) {
  const index = new Uint32Array(raw.buffer.slice(raw.byteOffset + batch.index[0], raw.byteOffset + batch.index[0] + batch.index[1]));
  const strides = Object.fromEntries(Object.entries(batch.streams).map(([k, [, size]]) => [k, size / batch.vertices]));
  const streams = Object.fromEntries(Object.entries(batch.streams).map(([k, [at, size]]) => [k, new Uint8Array(raw.buffer.slice(raw.byteOffset + at, raw.byteOffset + at + size))]));
  for (const item of batch.items) {
    // Order every geometry for the vertex cache, then its vertices in order of use.
    const [i0, count] = item.i, [v0, vertices] = item.v;
    const [remap] = MeshoptEncoder.reorderMesh(index.subarray(i0, i0 + count), true, false);
    for (const [k, bytes] of Object.entries(streams)) {
      const s = strides[k], old = bytes.slice(v0 * s, (v0 + vertices) * s);
      for (let v = 0; v < vertices; v += 1) if (remap[v] !== 0xffffffff) bytes.set(old.subarray(v * s, v * s + s), (v0 + remap[v]) * s);
    }
  }
  batch.streams = Object.fromEntries(Object.entries(streams).map(([k, bytes]) => [k, push(MeshoptEncoder.encodeVertexBuffer(bytes, batch.vertices, strides[k]))]));
  batch.index = push(MeshoptEncoder.encodeIndexBuffer(new Uint8Array(index.buffer), index.length, 4));
}
writeFileSync(join(out, 'scene.bin'), Buffer.concat(parts));
writeFileSync(join(out, 'scene.json'), JSON.stringify(data));
process.stdout.write(`scene.bin ${(offset / 1e6).toFixed(1)} MB`);
