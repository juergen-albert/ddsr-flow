import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Dev: the ddsr-flow server runs on :1890 (DDSR_FLOW_PORT); /api is proxied to it.
// A second dev setup (e.g. a worktree): DDSR_FLOW_PORT=1892 VITE_PORT=5192.
const api = `http://127.0.0.1:${process.env.DDSR_FLOW_PORT ?? 1890}`;
export default defineConfig({
  plugins: [vue()],
  server: { port: Number(process.env.VITE_PORT ?? 5190), proxy: { '/api': api } },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
