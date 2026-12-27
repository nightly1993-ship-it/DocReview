import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.mjs'],
    // Let `?raw` CSS imports return the real stylesheet (tests/ui/sidebar-css.test.ts).
    css: { include: [/src\/ui\/sidebar\.css/u] },
  },
});
