import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@sonora/core': path.join(
        import.meta.dirname,
        'vendor/sonora/core/src/index.ts',
      ),
    },
  },
  test: { include: ['tests/**/*.test.ts'] },
});
