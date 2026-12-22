import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { engineAliases } from './vite.aliases.js';

const root = import.meta.dirname;

/** Der Kern liest seine Tabellen beim Start aus einzelnen SQL-Dateien. */
function migrations(): Plugin {
  return {
    name: 'sonora-migrations',
    closeBundle() {
      fs.cpSync(
        path.join(root, 'vendor/sonora/db/migrations'),
        path.join(root, 'dist/engine/migrations'),
        { recursive: true },
      );
    },
  };
}

/** Der Sonora-Kern für den Betrieb ohne Server. */
export default defineConfig({
  ssr: { noExternal: true, target: 'node' },
  resolve: { alias: engineAliases },
  plugins: [migrations()],
  publicDir: false,
  build: {
    ssr: 'src/engine/index.ts',
    outDir: 'dist/engine',
    emptyOutDir: true,
    target: 'node24',
    rollupOptions: {
      output: { format: 'es', entryFileNames: 'index.js' },
    },
  },
});
