import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

/** Die unveränderte Weboberfläche: Sie sehen Party-Gäste auf dem Handy. */
export default defineConfig({
  root: path.join(root, 'vendor/sonora/web'),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@sonora/core': path.join(root, 'vendor/sonora/core/src/index.ts'),
    },
  },
  build: { outDir: path.join(root, 'dist/guest'), emptyOutDir: true },
});
