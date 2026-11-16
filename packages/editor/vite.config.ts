import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Dev: the ddsr-flow server runs on :1890 (DDSR_FLOW_PORT); /api is proxied to it.
export default defineConfig({
  plugins: [vue()],
  server: { port: 5190, proxy: { '/api': 'http://127.0.0.1:1890' } },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
