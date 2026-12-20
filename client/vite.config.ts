import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

const stampServiceWorkerBuildId = {
  name: 'stamp-service-worker-build-id',
  closeBundle() {
    const distDir = path.resolve(__dirname, 'dist');
    const swPath = path.join(distDir, 'sw.js');
    const indexPath = path.join(distDir, 'index.html');
    const rawIndex = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : '';
    const rawSw = fs.existsSync(swPath) ? fs.readFileSync(swPath, 'utf8') : '';
    if (!rawIndex && !rawSw) return;
    const seed = `${rawIndex}\n${rawSw}` || String(Date.now());
    const buildId = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 12);
    if (rawIndex) {
      fs.writeFileSync(indexPath, rawIndex.replace(/__BUILD_ID__/g, buildId), 'utf8');
    }
    if (rawSw) {
      fs.writeFileSync(swPath, rawSw.replace(/__BUILD_ID__/g, buildId), 'utf8');
    }
  },
};

export default defineConfig({
  plugins: [react(), stampServiceWorkerBuildId],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') }
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:3000' }
  },
  build: {
    target: ['es2020', 'chrome87', 'edge88', 'firefox78', 'safari14'],
    cssTarget: ['chrome87', 'safari14'],
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-excel-style': ['xlsx-js-style'],
          'vendor-icons': ['sf-symbols-lib'],
          'vendor-utils': ['clsx', 'tailwind-merge', 'zustand', 'axios'],
        }
      }
    },
    chunkSizeWarningLimit: 1000
  }
});
