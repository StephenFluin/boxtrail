import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/tests/selenium/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 120000,
  },
});
