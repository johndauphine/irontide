/**
 * From the repo root, after installing the build dependencies:
 *   desktop/.tools/node/node.exe desktop/tools/details.mjs
 * Builds a private web bundle for the headless Edge harness.
 * Edge draws the game's real CanvasTexture sheets at build time only.
 */
import { build, preview } from 'vite';
import { chromium } from '../.tools/node_modules/playwright-core/index.mjs';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const parts = {
  'Loading bays and freight hardware': 'yard',
  'Transfer hall machinery': 'steel',
  'Hall signs': 'stencil',
  'Mezzanine lamps': 'lamp',
  'Market counters': 'market',
  'Vehicle details': 'vehicle',
  'Berth and vessel markings': 'stencil',
};

async function extract(names) {
  const { scene, world } = window.__game.ctx;
  const parked = world.art.props.filter(p => p.parked).map(p => p.position.toArray());
  const meshes = [];
  for (const [name, finish] of Object.entries(names)) {
    const mesh = scene.getObjectByName(name);
    if (!mesh?.isMesh || mesh.isInstancedMesh) throw Error('Unexpected Saltworks mesh: ' + name);
    mesh.updateWorldMatrix(true, false);
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const { position, normal, color, uv, finish: coating } = geometry.attributes;
    const { map, color: tint, vertexColors, alphaTest, metalness, roughness } = mesh.material;
    const count = position.count;
    if (!count || !normal || (map && !uv) || (vertexColors && !color) ||
        (finish === 'vehicle' && !coating)) throw Error('Invalid attributes: ' + name);

    // PackedColorArray becomes 8-bit RGBA on the GPU. Pack dark linear tints
    // as their square root to preserve subtle variations in weathered metal.
    const colors = new Float32Array(4 * count);
    const coords = new Float32Array(2 * count);
    for (let i = 0; i < count; ++i) {
      colors[4*i] = Math.sqrt(vertexColors ? color.getX(i) : 1);
      colors[4*i+1] = Math.sqrt(vertexColors ? color.getY(i) : 1);
      colors[4*i+2] = Math.sqrt(vertexColors ? color.getZ(i) : 1);
      colors[4*i+3] = 1;
      if (uv) {
        coords[2*i] = uv.getX(i);
        coords[2*i+1] = map?.flipY ? 1 - uv.getY(i) : uv.getY(i);
      }
    }
    const index = geometry.index;
    const triangles = new Int32Array(index?.count ?? count);
    if (triangles.length % 3) throw Error('Incomplete triangle: ' + name);
    for (let i = 0; i < triangles.length; i += 3) {
      // Godot draws clockwise faces in the same Y-up, -Z-forward world.
      triangles[i] = index ? index.getX(i) : i;
      triangles[i+1] = index ? index.getX(i+2) : i+2;
      triangles[i+2] = index ? index.getX(i+1) : i+1;
    }
    const streams = [position.array, normal.array, colors, coords];
    if (coating) streams.push(coating.array);
    streams.push(triangles);
    const png = map ? await new Promise(resolve => map.image.toBlob(resolve, 'image/png')) : null;
    if (map && !png) throw Error('Missing paint: ' + name);
    if (png) streams.push(png);

    // Transfer snapshots as binary, avoiding millions of protocol numbers.
    const blob = new Blob(streams);
    const payload = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(blob);
    });
    meshes.push({name, finish, count, indices: triangles.length, coating: !!coating,
      shadow: mesh.castShadow, tint: tint.toArray(), roughness: roughness ?? 1,
      metalness: metalness ?? 0, alphaTest, png: png?.size ?? 0, payload});
  }
  return {meshes, parked};
}

// Keep the build-time web reference local to the desktop toolchain. Do
// not touch the primary distribution or consume an outdated bundle.
const buildConfig={outDir:join(root,'desktop/.tools/hardware-web'),emptyOutDir:false};
await build({root,build:buildConfig,logLevel:'error'});
const server = await preview({root,build:buildConfig, preview: {host: '127.0.0.1', port: 5198, open: false}});
let browser;
try {
  browser = await chromium.launch({channel:'msedge', headless:true,
    // Prevent driver-dependent subpixel rounding in painted salt streaks.
    args:['--enable-webgl', '--ignore-gpu-blocklist', '--disable-accelerated-2d-canvas', '--mute-audio']});
  const page = await browser.newPage({viewport:{width:320, height:180}});
  page.on('pageerror', err => console.error(err.message));
  const url = new URL(server.resolvedUrls.local[0]);
  url.search = 'harness=1&quality=high&lighting=afternoon&only=render,physics,world';
  await page.goto(url.href);
  await page.waitForFunction(() => window.__game?.ready, null, {timeout:120000});
  const {meshes, parked} = await page.evaluate(extract, parts);
  const chunks = meshes.map(({payload, name, count, coating, indices, png}) => {
    const data = Buffer.from(payload, 'base64');
    const expected = count * (coating ? 56 : 48) + indices * 4 + png;
    if (data.length !== expected) throw Error('Unexpected vertex format: ' + name);
    console.log(name, indices / 3, 'triangles,', png, 'paint bytes');
    return data;
  });
  for (const mesh of meshes) delete mesh.payload;
  const header = Buffer.from(JSON.stringify({meshes, parked}));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(header.length);
  const output = Buffer.concat([size, header, ...chunks]);
  const dir = join(root, 'desktop/data/world');
  mkdirSync(dir, {recursive:true});
  const target = join(dir, 'details.bin');
  writeFileSync(target + '.tmp', output);
  renameSync(target + '.tmp', target);
  console.log('Saltworks details:', parked.length, 'parked cars,', output.length, 'bytes');
} finally {
  await browser?.close();
  await server.close();
}
