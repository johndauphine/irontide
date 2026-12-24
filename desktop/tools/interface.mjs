/**
 * From the repo root, after installing the build dependencies:
 *   desktop/.tools/node/node.exe desktop/tools/interface.mjs
 * Copies the browser interface into desktop/data/ui, so that both clients share one design:
 *   ui.json      icons, settings, key bindings, credits and names, read from src/ui
 *   minimap.png  the floor plan that the browser paints from the level
 *   blood.png    the low-health vignette
 *   fonts, guns  the same files that the page loads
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
    map: drawn.bounds, credits: credits.creditSections(),
  };
  writeFileSync(join(target, 'ui.json'), JSON.stringify(output));
  for (const dir of ['fonts', 'guns']) {
    const from = join(root, 'public/assets/ui', dir);
    mkdirSync(join(target, dir), { recursive: true });
    for (const file of readdirSync(from).filter((name) => /\.(woff2|webp)$/.test(name))) copyFileSync(join(from, file), join(target, dir, file));
  }
  console.log('Interface:', Object.keys(output.icons).length, 'icons,', output.credits.reduce((n, s) => n + s.entries.length, 0), 'credits,', drawn.width, 'px map');
} finally {
  await browser?.close();
  await server.close();
}
