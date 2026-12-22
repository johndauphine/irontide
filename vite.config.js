/**
 * Vite build configuration.
 * `base: './'` keeps every URL relative, so the build runs from any folder or host.
 */
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Vite's watcher and HMR would reload pages while other people save files, so both are off.
  server: { host: '127.0.0.1', port: 5173, strictPort: true, hmr: false, watch: null },
  build: { target: 'es2022', chunkSizeWarningLimit: 5000, assetsInlineLimit: 0 },
});
