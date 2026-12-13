import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const appRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  resolve: {
    alias: {
      '@dingbantongshi/business-actions': `${appRoot}../../packages/business-actions/src/index.ts`,
      '@dingbantongshi/execution-logger': `${appRoot}../../packages/execution-logger/src/index.ts`,
      '@dingbantongshi/local-scheduler': `${appRoot}../../packages/local-scheduler/src/index.ts`,
      '@dingbantongshi/recorder-core': `${appRoot}../../packages/recorder-core/src/index.ts`,
      '@dingbantongshi/workflow-schema': `${appRoot}../../packages/workflow-schema/src/index.ts`,
    },
  },
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    target: 'chrome105',
    minify: mode === 'development' ? false : 'esbuild',
    sourcemap: mode === 'development',
    // Vendor chunks (antd/rc) are shared by every lazy view; keep the warning
    // useful for application code instead of tripping on framework bundles.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('@xyflow')) return 'xyflow';
            if (id.includes('i18next')) return 'i18n';
            if (
              id.includes('@ant-design/') ||
              id.includes('/antd/') ||
              id.includes('/rc-') ||
              id.includes('@rc-component')
            ) {
              return 'antd';
            }
            if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) {
              return 'react';
            }
            if (id.includes('dayjs')) return 'dayjs';
            return 'vendor';
          }
          if (id.includes('/packages/business-actions/')) return 'business-actions';
          if (id.includes('/packages/workflow-schema/')) return 'workflow-schema';
          if (id.includes('/packages/recorder-core/')) return 'recorder-core';
          return undefined;
        },
      },
    },
  },
}));
