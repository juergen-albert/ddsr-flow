import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Dev: the ddsr-flow server runs on :1890 (DDSR_FLOW_PORT); /api is proxied to it.
// A second dev setup (e.g. a worktree): DDSR_FLOW_PORT=1892 VITE_PORT=5192.
//
// The editor parts of the engine bundles (packages/engine-*/src/editor, bundle-loader.ts) are built
// with the editor: they import the SDK of the editor and Vue, which resolve here (one instance).
// Second entry: forms.html, the form page of the bundle forms (/forms/…, /pages/…; the server
// serves it, docs/forms-bundle.md §5.2).
const api = `http://127.0.0.1:${process.env.DDSR_FLOW_PORT ?? 1890}`;
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { '@ddsr-flow/editor/sdk': fileURLToPath(new URL('./src/sdk.ts', import.meta.url)) },
    dedupe: ['vue'],
  },
  server: { port: Number(process.env.VITE_PORT ?? 5190), proxy: { '/api': api } },
  // relative assets: the server sets <base href> to the prefix it is served below (base.ts)
  base: './',
  build: {
    outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), forms: fileURLToPath(new URL('./forms.html', import.meta.url)) },
    },
  },
});
