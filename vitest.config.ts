import { defineConfig } from 'vitest/config';

// NOTE: package.json is CommonJS (no "type": "module"), and vite-tsconfig-paths is ESM-only, so it is loaded
// with a dynamic import inside an async config.
export default defineConfig(async () => {
  const { default: tsconfigPaths } = await import('vite-tsconfig-paths');
  return {
    plugins: [tsconfigPaths()],
    // tsconfig has `jsx: "preserve"` (Next compiles JSX itself), so tell esbuild to use the automatic runtime:
    // components rendered in tests no longer need a global `React`.
    esbuild: { jsx: 'automatic' as const },
    test: {
      environment: 'node',
      include: ['tests/**/*.test.{ts,tsx}'],
      setupFiles: ['tests/setup/env.ts'],
      globals: false,
      // mongodb-memory-server may need to download the mongod binary on first run
      testTimeout: 30_000,
      hookTimeout: 180_000,
      pool: 'forks' as const,
      poolOptions: { forks: { minForks: 1, maxForks: 4 } },
    },
  };
});
