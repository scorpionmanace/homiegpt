import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // The CLI only wires arguments to tested functions; e2e runs it for real.
      exclude: ['src/server/cli.ts', 'src/ui/**'],
      thresholds: { statements: 95, lines: 95, functions: 95, branches: 85 },
    },
  },
});
