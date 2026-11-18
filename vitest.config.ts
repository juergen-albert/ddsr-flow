import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // the editor parts of the bundles (packages/engine-*/src/editor) import the SDK of the editor
  resolve: { alias: { '@ddsr-flow/editor/sdk': fileURLToPath(new URL('./packages/editor/src/sdk.ts', import.meta.url)) } },
  test: { include: ['packages/*/test/**/*.test.ts'] },
});
