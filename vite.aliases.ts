import path from 'node:path';

const vendor = (part: string) =>
  path.join(import.meta.dirname, 'vendor/sonora', part);

/** Wo die Pakete von Sonora liegen und womit die App `better-sqlite3` ersetzt. */
export const engineAliases = {
  '@sonora/core': vendor('core/src/index.ts'),
  '@sonora/db': vendor('db/src/index.ts'),
  '@sonora/scanner': vendor('scanner/src/index.ts'),
  '@sonora/subsonic': vendor('subsonic/src/index.ts'),
  'better-sqlite3': path.join(import.meta.dirname, 'src/engine/sqlite.ts'),
};
