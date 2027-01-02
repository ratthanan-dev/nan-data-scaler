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
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('thailandMapPaths.json')) {
            return 'thailand-map-data';
          }
          if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
            return 'firebase-vendor';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'icons-vendor';
          }
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'react-vendor';
          }
        },
      },
    },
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
      '/robots.txt': 'http://localhost:8080',
      '/sitemap.xml': 'http://localhost:8080',
      '/sitemap-pages.xml': 'http://localhost:8080',
      '/sitemap-datasets.xml': 'http://localhost:8080',
      '/opensearch.xml': 'http://localhost:8080',
    },
  },
});
