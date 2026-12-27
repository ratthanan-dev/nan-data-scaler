import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(__dirname, 'web'),
  plugins: [react()],
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
  },
  resolve: {
    alias: {
      '@config': path.resolve(__dirname, 'config'),
      '@fb-config': path.resolve(__dirname, 'firebase-applet-config.json'),
    },
  },
  server: {
    port: 5173,
    fs: {
      allow: [path.resolve(__dirname)],
    },
    proxy: {
      '/api': 'http://localhost:8080',
      '/mcp': 'http://localhost:8080',
      '/docs': 'http://localhost:8080',
      '/openapi.json': 'http://localhost:8080',
      '/llms.txt': 'http://localhost:8080',
    },
  },
});
