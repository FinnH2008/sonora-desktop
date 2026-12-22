import path from 'node:path';
import { defineConfig } from 'vite';

/** Der Hauptprozess: eine Datei, ohne Pakete daneben. */
export default defineConfig({
  ssr: { noExternal: true, target: 'node' },
  resolve: {
    alias: {
      '@sonora/core': path.join(
        import.meta.dirname,
        'vendor/sonora/core/src/index.ts',
      ),
    },
  },
  publicDir: false,
  build: {
    ssr: 'src/main/index.ts',
    outDir: 'dist/main',
    emptyOutDir: true,
    target: 'node24',
    rollupOptions: {
      external: ['electron'],
      output: { format: 'es', entryFileNames: 'index.js' },
    },
  },
});
