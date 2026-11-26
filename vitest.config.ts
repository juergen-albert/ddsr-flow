import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // the published OCL packages ship source maps without their sources: Vite warns for each file
  logLevel: 'error',
  // the editor parts of the bundles (packages/engine-*/src/editor) import the SDK of the editor
  resolve: { alias: { '@ddsr-flow/editor/sdk': fileURLToPath(new URL('./packages/editor/src/sdk.ts', import.meta.url)) } },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    // the OCL packages import without file extensions (Node cannot load them): Vite transforms them
    // (the OCL language server of the editor, test/ocl-server.test.ts)
    server: { deps: { inline: [/@emfts\/ocl\./] } },
    // each test worker is locked down like the server (FLOW_SES, default on; docs/bundle-store.md §12):
    // lockdown() runs here, after vitest has started its worker (vitest itself does not run when the
    // process is locked down before it starts)
    setupFiles: ['packages/server/test/ses-setup.ts'],
  },
});
