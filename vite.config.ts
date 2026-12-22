import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const root = import.meta.dirname;
const vendor = path.join(root, 'vendor/sonora/web/src');

/** Teile der Weboberfläche, die in der App anders arbeiten. */
const REPLACED = new Map([
  ['utils/app-features', 'src/web/app-features.ts'],
  ['player/offline-cache', 'src/web/offline-cache.ts'],
  ['utils/server-origin', 'src/web/server-origin.ts'],
]);

function desktopParts(): Plugin {
  return {
    name: 'sonora-desktop-parts',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer?.startsWith(vendor) || !source.startsWith('.')) return null;
      const target = path
        .relative(vendor, path.resolve(path.dirname(importer), source))
        .replaceAll('\\', '/')
        .replace(/\.js$/, '');
      const own = REPLACED.get(target);
      return own ? path.join(root, own) : null;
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
      input: { index: 'index.html', ui: 'ui.html' },
    },
  },
});
