import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 1500 },
  // Tests that play whole battles are slow on a busy machine.
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60_000 },
});
