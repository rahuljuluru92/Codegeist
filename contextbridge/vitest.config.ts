import { defineConfig } from 'vitest/config';

// Only the app's own tests. demo-kit/ holds a separate sample repo with its own tests.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
