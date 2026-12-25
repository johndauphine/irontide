/**
 * Copies the light that the browser game measures when a level loads: the ambient probe grid, the lamp field, the outline
 * of the far shore and the sky's tone. The desktop client reads the same numbers, so that soldiers, props
 * and rooms get the same light in both. Writes desktop/data/world/light.bin and light.json.
 */
import { createServer } from 'vite';
import { chromium } from '../.tools/node_modules/playwright-core/index.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const folder = join(root, 'desktop/data/world');
mkdirSync(folder, { recursive: true });
const server = await createServer({ root, logLevel: 'error', cacheDir: join(root, 'desktop/.tools/vite-light'), server: { host: '127.0.0.1', port: 5195, open: false } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist', '--mute-audio'] });
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  page.on('pageerror', (error) => console.error(error.message));
  await page.goto(new URL('?harness=1&quality=high&lighting=afternoon&only=render,physics,world', server.resolvedUrls.local[0]).href);
  await page.waitForFunction(() => window.__game?.ready, null, { timeout: 180000 });
  const light = await page.evaluate(() => {
    const { probes, sky, fixtures } = window.__game.ctx.render;
    const { image } = probes.texture, coast = sky.material.uniforms.coast.value.image;
    const code = (array) => { // In blocks, because a call takes a limited number of arguments.
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength); let text = '';
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    };
    return {
      grid: code(image.data), size: [image.width, image.height, image.depth], origin: probes.origin.toArray(), spacing: probes.spacing.toArray(),
      mean: code(probes.mean), coast: code(coast.data), coastWidth: coast.width, lamps: code(fixtures.texture.image.data), lampSize: [fixtures.texture.image.width, fixtures.texture.image.height, fixtures.texture.image.depth], haze: sky.haze,
      ground: sky.material.uniforms.ground.value.toArray(), below: sky.material.uniforms.below.value,
    };
  });
  const parts = ['grid', 'mean', 'coast', 'lamps'].map((key) => Buffer.from(light[key], 'base64'));
  const [width, height, depth] = light.size;
  if (parts[0].length !== width * height * depth * 8 || parts[1].length !== width * height * depth * 2 || parts[2].length !== light.coastWidth * 2 || parts[3].length !== 128 * 24 * 120 * 4) throw Error('Unexpected layout of the browser light grid');
  writeFileSync(join(folder, 'light.bin'), Buffer.concat(parts));
  const { size, origin, spacing, coastWidth, lampSize, haze, ground, below } = light;
  writeFileSync(join(folder, 'light.json'), JSON.stringify({ size, origin, spacing, coastWidth, lampSize, haze, ground, below }));
  console.log('Light:', size.join(' x '), 'probe texture,', coastWidth, 'shore samples');
} finally {
  await browser?.close();
  await server.close();
}
