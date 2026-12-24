/**
 * Pack the browser's effect flipbooks, bullet holes and per-surface recipes for weapons/blasts.gd.
 * Edge decodes the decal sheets, whose colour and opacity live in separate files.
 * Run desktop/.tools/node/node.exe desktop/tools/effects.mjs after npm ci.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '../.tools/node_modules/playwright-core/index.mjs';
import { SURFACE_FX } from '../../src/fx/impacts.js';
import { png } from './basis.mjs';

const source = resolve(import.meta.dirname, '../../public/assets/fx');
const folder = resolve(import.meta.dirname, '../data');
const read = name => readFileSync(join(source, name));
const info = JSON.parse(read('flipbooks.json')), decals = JSON.parse(read('decals.json'));
const streams = [], books = {}, bounds = [];
for (const name of ['explosion', 'puff', 'billow', 'dirt', 'burst', 'splash', 'blood', 'sprites', 'flash']) {
  const book = info.books[name], maps = {};
  for (const kind of book.kind === 'color' ? ['main'] : ['main', 'alpha', 'low', 'motion']) {
    const bytes = read(`${name}_${kind}.webp`);
    maps[kind] = bytes.length;
    streams.push(bytes);
  }
  books[name] = { start: bounds.length, count: book.count, color: book.kind === 'color', hot: book.hot, motion: book.motion, maps };
  bounds.push(...info.bounds.slice(book.start, book.start + book.count));
}

const browser = await chromium.launch({ channel: 'msedge', headless: true });
let sheets;
try {
  const page = await browser.newPage();
  sheets = await page.evaluate(async files => {
    const result = {};
    for (const [name, data] of Object.entries(files)) {
      const blob = await (await fetch('data:image/webp;base64,' + data)).blob();
      const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      let text = '';
      for (let i = 0; i < pixels.length; i += 32768) text += String.fromCharCode(...pixels.subarray(i, i + 32768));
      result[name] = { width: bitmap.width, data: btoa(text) };
    }
    return result;
  }, Object.fromEntries(['color', 'mask', 'normal'].map(k => [k, read(`decals_${k}.webp`).toString('base64')])));
} finally {
  await browser.close();
}
const { tile, columns, count } = decals, { width } = sheets.color;
const [color, mask, normal] = ['color', 'mask', 'normal'].map(k => Buffer.from(sheets[k].data, 'base64'));
const pictures = [];
for (let i = 0; i < count; i += 1) {
  const paint = Buffer.alloc(tile * tile * 4), slope = Buffer.alloc(tile * tile * 4);
  for (let y = 0; y < tile; y += 1) for (let x = 0; x < tile; x += 1) {
    const from = ((Math.floor(i / columns) * tile + y) * width + (i % columns) * tile + x) * 4, to = (y * tile + x) * 4;
    paint.set([color[from], color[from + 1], color[from + 2], mask[from]], to);
    slope.set([normal[from], normal[from + 1], mask[from + 1], mask[from + 2]], to); // Slope, height, bare metal.
  }
  const pair = [png(tile, tile, paint), png(tile, tile, slope)];
  pictures.push(pair.map(p => p.length));
  streams.push(...pair);
}
const header = Buffer.from(JSON.stringify({ books, bounds, looks: SURFACE_FX, decals: decals.surfaces, pictures }));
const size = Buffer.alloc(4);
size.writeUInt32LE(header.length);
mkdirSync(folder, { recursive: true });
const target = join(folder, 'effects.bin'), blob = Buffer.concat([size, header, ...streams]);
writeFileSync(target + '.tmp', blob);
renameSync(target + '.tmp', target);
console.log('Effects:', bounds.length, 'frames,', count, 'marks,', blob.length, 'bytes');
