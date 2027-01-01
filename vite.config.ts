import { defineConfig } from 'vitest/config';
import { offline } from './tools/offline.ts';

export default defineConfig({
  base: './',
  plugins: [offline()],
  build: { chunkSizeWarningLimit: 1500 },
  // Tests that play whole battles are slow on a busy machine.
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60_000 },
});
