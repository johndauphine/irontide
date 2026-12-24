/**
 * From the repo root, after installing the build dependencies:
 *   desktop/.tools/node/node.exe desktop/tools/interface.mjs
 * Copies the browser interface into desktop/data/ui, so that both clients share one design:
 *   ui.json      icons, settings, key bindings, credits and names, read from src/ui
 *   minimap.png  the floor plan that the browser paints from the level
 *   blood.png    the low-health vignette
 *   fonts, guns  the same files that the page loads
 * The music goes to desktop/data/audio as one WAV per layer. Only the browser's decoder
 * knows where an MP3 really starts, and the layers must loop together to the sample.
 * Nothing here is drawn by hand for the desktop. Change src/ui, then bake again.
 */
import { createServer } from 'vite';
import { chromium } from '../.tools/node_modules/playwright-core/index.mjs';
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const target = join(root, 'desktop/data/ui');
mkdirSync(target, { recursive: true });

/** The browser formats values with functions. Name the three kinds that exist, and refuse a new one. */
function formatName(format) {
  const kind = { '100%': 'percent', '1.00': 'times', '1°': 'degrees' }[format(1)];
  if (!kind) throw Error(`Unknown number format: ${format(1)}`);
  return kind;
}

const settingRow = ({ key, label, options, range, fallback, about, format }) => ({
  key, label, fallback,
  ...(options ? { options } : { range, format: formatName(format) }),
  ...(typeof about === 'string' ? { about } : {}), // The quality preset builds its text from PRESET_NOTES.
});

/** Icons as [viewBox, markup]. Letters are left out, because Godot's SVG reader has no text. */
function iconSet(icons) {
  const { MARKS, MODES, HITS } = icons;
  const kinds = Object.fromEntries(Object.entries(MARKS).map(([name, draw]) => [`mark_${name}`, draw('')]));
  const [box, plain] = MARKS.objective('X');
  return {
    ...kinds,
    mark_letter: [box, plain.replace(/<text.*<\/text>/, '')],
    edge: ['0 0 64 64', icons.EDGE], chevron_left: ['0 0 12 16', icons.CHEVRON_LEFT], chevron_right: ['0 0 12 16', icons.CHEVRON_RIGHT],
    needle: ['0 0 14 9', icons.NEEDLE], player: ['0 0 24 24', icons.PLAYER], cone: ['0 0 120 90', icons.CONE],
    grenade: ['0 0 22 25', icons.GRENADE], smoke: ['0 0 22 25', icons.SMOKE], barrel: ['0 0 22 25', icons.BARREL], skull: ['0 0 20 20', icons.SKULL],
    tick: ['0 0 20 20', icons.TICK], now: ['0 0 20 20', icons.NOW], todo: ['0 0 20 20', icons.TODO], arc: ['0 0 400 400', icons.ARC],
    ...Object.fromEntries(Object.entries(MODES).map(([name, markup]) => [`mode_${name}`, ['0 0 32 16', markup]])),
    ...Object.fromEntries(Object.entries(HITS).map(([name, markup]) => [`hit_${name}`, ['0 0 64 64', markup]])),
  };
}

/** 16-bit WAV from interleaved samples. A loop is marked, so that Godot imports it as one. */
function wav(samples, rate, channels, loop) {
  const tail = loop ? 68 : 0;
  const file = Buffer.alloc(44 + samples.length + tail);
  file.write('RIFF', 0); file.writeUInt32LE(file.length - 8, 4); file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(channels, 22); file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * channels * 2, 28); file.writeUInt16LE(channels * 2, 32); file.writeUInt16LE(16, 34);
  file.write('data', 36); file.writeUInt32LE(samples.length, 40); samples.copy(file, 44);
  if (loop) {
    const at = 44 + samples.length;
    file.write('smpl', at); file.writeUInt32LE(60, at + 4); file.writeUInt32LE(1, at + 36);
    file.writeUInt32LE(samples.length / (channels * 2) - 1, at + 56);
  }
  return file;
}

/** Runs in the page: cut every music clip out of the bank, as base64 of 16-bit samples. */
async function cutMusic() {
  const { SoundBank } = await import('/src/audio/SoundBank.js');
  const context = new OfflineAudioContext(2, 1, 44100), folder = 'assets/audio/';
  const index = await (await fetch(folder + 'bank.json')).json();
  // Only the music bank: the index is narrowed before the bank reads it.
  const assets = { json: async () => ({ music: index.music }), buffer: async (path) => (await fetch(path)).arrayBuffer() };
  const bank = new SoundBank(assets, folder);
  await bank.load(context);
  return bank.groups.map((name) => {
    const { buffer, start, length, loop } = bank.pick(name), channels = buffer.numberOfChannels;
    const from = Math.round(start * buffer.sampleRate), count = Math.round(length * buffer.sampleRate);
    const samples = new Int16Array(count * channels);
    for (let c = 0; c < channels; c += 1) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < count; i += 1) samples[i * channels + c] = Math.max(-1, Math.min(1, data[from + i] ?? 0)) * 32767;
    }
    const bytes = new Uint8Array(samples.buffer); let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { name, channels, loop, rate: buffer.sampleRate, data: btoa(text) };
  });
}

/** The browser's credits with the engine that only the desktop uses. Its licence asks for this text in every copy. */
function withEngine(sections) {
  sections.find((s) => s.title === 'Software').entries.unshift({ title: 'Godot Engine', by: 'Juan Linietsky, Ariel Manzur and the Godot Engine contributors, MIT', links: ['https://godotengine.org/license'] });
  sections.find((s) => s.title === 'Licence texts').entries.push({ text: 'Godot Engine: Copyright (c) 2014-present Godot Engine contributors. Copyright (c) 2007-2014 Juan Linietsky, Ariel Manzur. '
    + 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: '
    + 'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. '
    + 'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.' });
  return sections;
}

const server = await createServer({ root, logLevel: 'error', cacheDir: join(root, 'desktop/.tools/vite-ui'), server: { host: '127.0.0.1', port: 5196, open: false } });
let browser;
try {
  await server.listen();
  const [icons, settings, credits, screens, hud] = await Promise.all(['icons', 'settingsRows', 'creditsText', 'Screens', 'Hud'].map((name) => server.ssrLoadModule(`/src/ui/${name}.js`)));
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist', '--mute-audio'] });
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  page.on('pageerror', (error) => console.error(error.message));
  await page.goto(new URL('?harness=1&quality=high&lighting=afternoon&only=render,physics,world,ui', server.resolvedUrls.local[0]).href);
  await page.waitForFunction(() => window.__game?.ready, null, { timeout: 180000 });
  const drawn = await page.evaluate(() => {
    const { hud } = window.__game.ctx.ui; const { canvas, bounds } = hud.minimap;
    return { map: canvas.toDataURL(), blood: hud.blood.toDataURL(), bounds, width: canvas.width };
  });
  if (drawn.width < 100) throw Error('The browser did not draw its map');
  for (const name of ['map', 'blood']) writeFileSync(join(target, name === 'map' ? 'minimap.png' : 'blood.png'), Buffer.from(drawn[name].split(',')[1], 'base64'));
  const output = {
    icons: iconSet(icons),
    settings: settings.SETTINGS.map(({ tab, rows }) => ({ tab, rows: rows.map(settingRow) })),
    presets: settings.PRESETS, preset_notes: settings.PRESET_NOTES,
    difficulties: settings.DIFFICULTIES, difficulty_notes: screens.DIFFICULTY_NOTES,
    binds: screens.BINDS, foes: hud.FOES,
    guns: icons.GUNS.map(([pattern, file]) => [pattern.source, file]),
    map: drawn.bounds, credits: withEngine(credits.creditSections()),
  };
  writeFileSync(join(target, 'ui.json'), JSON.stringify(output));
  for (const dir of ['fonts', 'guns']) {
    const from = join(root, 'public/assets/ui', dir);
    mkdirSync(join(target, dir), { recursive: true });
    for (const file of readdirSync(from).filter((name) => /\.(woff2|webp)$/.test(name))) copyFileSync(join(from, file), join(target, dir, file));
  }
  const music = await page.evaluate(cutMusic);
  if (music.length < 11) throw Error(`The browser decoded ${music.length} music clips`);
  mkdirSync(join(root, 'desktop/data/audio'), { recursive: true });
  for (const { name, channels, loop, rate, data } of music) {
    writeFileSync(join(root, 'desktop/data/audio', `${name}.wav`), wav(Buffer.from(data, 'base64'), rate, channels, loop));
  }
  console.log('Interface:', music.length, 'music clips,', Object.keys(output.icons).length, 'icons,', output.credits.reduce((n, s) => n + s.entries.length, 0), 'credits,', drawn.width, 'px map');
} finally {
  await browser?.close();
  await server.close();
}
