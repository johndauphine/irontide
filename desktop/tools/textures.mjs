import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
// Preseed Godot's texture importer. Preserve generated IDs on subsequent bakes.
for (const group of ['weapons','enemies']) {
  const dir = new URL('../data/' + group + '/', import.meta.url);
  for (const file of readdirSync(dir).filter(f => /\.(png|webp)$/.test(f))) {
    const sidecar = new URL(file + '.import', dir);
    const old = existsSync(sidecar) ? readFileSync(sidecar, 'utf8') : '';
    const uid = old.match(/^uid=.+/m)?.[0] ?? '';
    if (old.includes('compress/mode=2') && old.includes('mipmaps/generate=true')) continue;
    writeFileSync(sidecar, ['[remap]','importer="texture"','type="CompressedTexture2D"',uid,'',
      '[params]','compress/mode=2','mipmaps/generate=true',
      'compress/normal_map=' + (file.includes('_normal.') ? 1 : 2),''].join('\n'));
  }
}
