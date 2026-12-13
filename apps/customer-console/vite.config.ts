import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/console/',
  publicDir: false,
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: {
      '/v1': 'http://127.0.0.1:8788',
    },
  },
  build: {
    outDir: 'public',
    emptyOutDir: true,
    target: 'chrome105',
    chunkSizeWarningLimit: 1000,
  },
});
