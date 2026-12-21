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
    const appOrigin = (
      process.env.VITE_PUBLIC_APP_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : '')
    ).replace(/\/+$/, '');
    if (rawIndex) {
      const stampedIndex = rawIndex.replace(/__BUILD_ID__/g, buildId).replace(/__APP_ORIGIN__/g, appOrigin);
      fs.writeFileSync(indexPath, stampedIndex, 'utf8');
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
    target: ['es2022', 'chrome111', 'edge111', 'firefox128', 'safari16.4'],
    cssTarget: ['chrome111', 'safari16.4'],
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
