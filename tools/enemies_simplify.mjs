/** Reduce a triangle list with meshoptimizer. Called by enemies_build.py: node enemies_simplify.mjs in.bin out.bin */
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';

await MeshoptSimplifier.ready;
const file = readFileSync(process.argv[2]);
const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
const [vertices, indices, levels] = new Uint32Array(data, 0, 3);
const targets = new Uint32Array(data, 12, levels);
let cursor = 12 + levels * 4;
const take = (Type, length) => { const view = new Type(data, cursor, length); cursor += length * 4; return view; };
const positions = take(Float32Array, vertices * 3);
const attributes = take(Float32Array, vertices * 5); // Normal and UV.
const index = take(Uint32Array, indices);
const parts = [];
for (const target of targets) {
  // Permissive collapses across UV seams would tear the atlas, so seams only slide along themselves.
  let [result] = MeshoptSimplifier.simplifyWithAttributes(index, positions, 3, attributes, 5, [0.35, 0.35, 0.35, 1.5, 1.5], null, target * 3, 0.08, ['Prune']);
  // Small rigid parts resist seam-aware collapses. A sloppy pass finishes the farthest level.
  if (result.length > target * 3 * 1.35) [result] = MeshoptSimplifier.simplifySloppy(result, positions, 3, null, target * 3, 0.05);
  parts.push(new Uint32Array([result.length]), result);
}
writeFileSync(process.argv[3], Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))));
