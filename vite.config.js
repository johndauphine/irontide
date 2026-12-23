/**
 * Vite build configuration.
 * `base: './'` keeps every URL relative, so the build runs from any folder or host.
 */
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig } from 'vite';

const ASSETS = join(import.meta.dirname, 'public', 'assets');
/** Bytes per file, so that the loading screen knows how much is still to come. Fonts and icons load outside of it. */
const sizes = Object.fromEntries(readdirSync(ASSETS, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  .map((file) => [relative(ASSETS, file).split(sep).join('/'), statSync(file).size])
  .filter(([path]) => !/^ui\/|\/basis\//.test(path)));

export default defineConfig({
  base: './',
  define: { __ASSET_SIZES__: JSON.stringify(sizes) },
  // Vite's watcher and HMR would reload pages while other people save files, so both are off.
  server: { host: '127.0.0.1', port: 5173, strictPort: true, hmr: false, watch: null },
  build: { target: 'es2022', chunkSizeWarningLimit: 5000, assetsInlineLimit: 0 },
});
