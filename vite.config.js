import { defineConfig } from 'vite';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

/**
 * Optional external assets.
 *
 * The game runs entirely on procedural content. If any of the files below are
 * placed in /public, they are picked up automatically. The list of files that
 * actually exist is resolved when the dev server starts (or at build time) and
 * injected as a constant, so the game never requests a missing file and the
 * browser console stays free of 404 errors.
 */
const OPTIONAL_ASSETS = [
  'assets/models/player-ship.glb',
  'assets/audio/soundtrack.mp3',
  'assets/audio/soundtrack.ogg',
];

const publicDir = fileURLToPath(new URL('./public', import.meta.url));
const availableAssets = OPTIONAL_ASSETS.filter((file) => existsSync(join(publicDir, file)));

export default defineConfig({
  // Relative base path: the build works on Vercel, GitHub Pages (project
  // sub-paths) and when opened from any static file server.
  base: './',
  define: {
    __OPTIONAL_ASSETS__: JSON.stringify(availableAssets),
  },
  server: {
    open: false,
  },
  build: {
    outDir: 'dist',
    assetsInlineLimit: 4096,
    // three.js alone is ~700 kB minified; raise the warning threshold accordingly.
    chunkSizeWarningLimit: 1600,
    sourcemap: false,
  },
});
