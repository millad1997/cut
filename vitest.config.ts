import { defineConfig } from 'vitest/config';

const shared = { environment: 'node' as const, pool: 'forks' as const };

export default defineConfig({
  test: {
    projects: [
      { test: { ...shared, name: 'unit', include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.{ts,tsx}'], exclude: ['**/*.int.test.ts', '**/node_modules/**'], testTimeout: 30_000 } },
      { test: { ...shared, name: 'integration', include: ['packages/*/test/**/*.int.test.ts', 'apps/*/test/**/*.int.test.ts', 'tests/integration/**/*.test.ts'], testTimeout: 300_000, hookTimeout: 300_000, fileParallelism: false } },
      { test: { ...shared, name: 'acceptance', include: ['tests/acceptance/**/*.test.ts'], testTimeout: 1_800_000, hookTimeout: 1_800_000, fileParallelism: false } },
    ],
  },
});
