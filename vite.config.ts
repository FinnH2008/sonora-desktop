import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig, normalizePath, type Plugin } from 'vite';

const root = import.meta.dirname;
/** Vite schreibt Pfade auch unter Windows mit `/`. */
const vendor = normalizePath(path.join(root, 'vendor/sonora/web/src'));

/** Teile der Weboberfläche, die in der App anders arbeiten. */
const REPLACED = new Map([
  ['utils/app-features', 'src/web/app-features.ts'],
  ['player/offline-cache', 'src/web/offline-cache.ts'],
  ['utils/server-origin', 'src/web/server-origin.ts'],
  ['utils/speaker-offer', 'src/web/speaker-offer.ts'],
  ['utils/pick-folder', 'src/web/pick-folder.ts'],
  ['utils/burn-disc', 'src/web/burn-disc.ts'],
  ['utils/own-ai', 'src/web/own-ai.ts'],
]);

function desktopParts(): Plugin {
  const missing = new Set(REPLACED.keys());
  return {
    name: 'sonora-desktop-parts',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null;
      if (!normalizePath(importer).startsWith(vendor)) return null;
      const target = normalizePath(
        path.relative(vendor, path.resolve(path.dirname(importer), source)),
      ).replace(/\.js$/, '');
      const own = REPLACED.get(target);
      if (!own) return null;
      missing.delete(target);
      // Genauso geschrieben wie bei jedem anderen Import. Mit `\` lüde Windows
      // das Modul ein zweites Mal, und beide wüssten nichts voneinander.
      return normalizePath(path.join(root, own));
    },
    // Ohne sie liefe die App, aber mit den Eigenheiten eines Browsers.
    buildEnd(error) {
      if (!error && missing.size > 0) {
        this.error(`Nicht ersetzt: ${[...missing].join(', ')}`);
      }
    },
  };
}

export default defineConfig({
  root,
  publicDir: 'vendor/sonora/web/public',
  plugins: [desktopParts(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@sonora/core': path.join(root, 'vendor/sonora/core/src/index.ts'),
    },
  },
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
    target: 'chrome140',
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        index: 'index.html',
        ui: 'ui.html',
        mini: 'mini.html',
        print: 'print.html',
      },
    },
  },
});
