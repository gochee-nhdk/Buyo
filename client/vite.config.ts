import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

// Collect Vite's actual emitted entry/static dependency graph and the lock screen.
// Optional routes, notes, OCR models and previews remain warm-on-use to bound
// installation bandwidth and CacheStorage pressure.
let serviceWorkerCoreAssets: string[] = [];
const stampServiceWorkerBuildId = {
  name: 'stamp-service-worker-build-id',
  generateBundle(_options: unknown, bundle: Record<string, any>) {
    const files = new Set<string>();
    const visited = new Set<string>();
    const visit = (fileName: string) => {
      if (visited.has(fileName)) return;
      visited.add(fileName);
      const output = bundle[fileName];
      if (!output || output.type !== 'chunk') return;
      files.add('/' + fileName);
      for (const css of output.viteMetadata?.importedCss || []) files.add('/' + css);
      for (const imported of output.imports || []) visit(imported);
    };
    for (const [fileName, output] of Object.entries(bundle)) {
      if (output.type !== 'chunk') continue;
      const facade = String(output.facadeModuleId || '').replace(/\\/g, '/');
      if (output.isEntry || /\/LocalLockScreen\.tsx$/.test(facade)) {
        visit(fileName);
      }
    }
    serviceWorkerCoreAssets = [...files].sort();
  },
  closeBundle() {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    const swPath = path.join(distDir, 'sw.js');
    const indexPath = path.join(distDir, 'index.html');
    const rawIndex = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : '';
    const rawSw = fs.existsSync(swPath) ? fs.readFileSync(swPath, 'utf8') : '';
    if (!rawIndex && !rawSw) return;
    // Include HTML-declared stylesheet and module preload assets as a safety net.
    for (const match of rawIndex.matchAll(/(?:src|href)=["'](\/assets\/[^"'?#]+)["']/g)) {
      if (!serviceWorkerCoreAssets.includes(match[1])) serviceWorkerCoreAssets.push(match[1]);
    }
    serviceWorkerCoreAssets.sort();
    const seed = `${rawIndex}\n${rawSw}\n${JSON.stringify(serviceWorkerCoreAssets)}` || String(Date.now());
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
      fs.writeFileSync(swPath, rawSw.replace(/__BUILD_ID__/g, buildId).replace('/* __PRECACHE_ASSETS__ */ []', JSON.stringify(serviceWorkerCoreAssets)), 'utf8');
    }
    fs.writeFileSync(
      path.join(distDir, 'version.json'),
      JSON.stringify({ buildId }),
      'utf8'
    );
  },
};

const copyPdfjsAssets = {
  name: 'copy-pdfjs-assets',
  configureServer(server: any) {
    const candidates = [
      path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist'),
      path.resolve(import.meta.dirname, '../node_modules/pdfjs-dist'),
    ];
    const pdfjsRoot = candidates.find((p) => fs.existsSync(p));
    if (!pdfjsRoot) return;
    server.middlewares.use('/pdfjs', (req: any, res: any, next: any) => {
      const cleanPath = (req.url || '').split('?')[0].replace(/^\/+/, '');
      if (!cleanPath || cleanPath.includes('..')) return next();
      const target = path.resolve(pdfjsRoot, cleanPath);
      if (!target.startsWith(pdfjsRoot) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return next();
      }
      if (target.endsWith('.bcmap')) res.setHeader('Content-Type', 'application/octet-stream');
      else if (target.endsWith('.pfb') || target.endsWith('.ttf')) res.setHeader('Content-Type', 'font/ttf');
      fs.createReadStream(target).pipe(res);
    });
  },
  closeBundle() {
    const candidates = [
      path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist'),
      path.resolve(import.meta.dirname, '../node_modules/pdfjs-dist'),
    ];
    const pdfjsRoot = candidates.find((p) => fs.existsSync(p));
    if (!pdfjsRoot) return;
    const distPdfjs = path.resolve(import.meta.dirname, 'dist/pdfjs');
    for (const sub of ['cmaps', 'standard_fonts']) {
      const src = path.join(pdfjsRoot, sub);
      const dest = path.join(distPdfjs, sub);
      if (fs.existsSync(src)) {
        fs.mkdirSync(dest, { recursive: true });
        fs.cpSync(src, dest, { recursive: true });
      }
    }
  },
};

const copyOrtAssets = {
  name: 'copy-ort-assets',
  configureServer(server: any) {
    const candidates = [
      path.resolve(import.meta.dirname, 'node_modules/onnxruntime-web/dist'),
      path.resolve(import.meta.dirname, '../node_modules/onnxruntime-web/dist'),
    ];
    const ortRoot = candidates.find((p) => fs.existsSync(p));
    if (!ortRoot) return;
    server.middlewares.use('/ocr/ort', (req: any, res: any, next: any) => {
      const cleanPath = (req.url || '').split('?')[0].replace(/^\/+/, '');
      if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('/')) return next();
      const target = path.resolve(ortRoot, cleanPath);
      if (!target.startsWith(ortRoot) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return next();
      }
      if (target.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
      else if (target.endsWith('.mjs') || target.endsWith('.js')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      }
      fs.createReadStream(target).pipe(res);
    });
  },
  closeBundle() {
    const candidates = [
      path.resolve(import.meta.dirname, 'node_modules/onnxruntime-web/dist'),
      path.resolve(import.meta.dirname, '../node_modules/onnxruntime-web/dist'),
    ];
    const ortRoot = candidates.find((p) => fs.existsSync(p));
    if (!ortRoot) return;
    const distOrt = path.resolve(import.meta.dirname, 'dist/ocr/ort');
    const files = [
      'ort-wasm-simd-threaded.wasm',
      'ort-wasm-simd-threaded.mjs',
      'ort-wasm-simd-threaded.jsep.wasm',
      'ort-wasm-simd-threaded.jsep.mjs',
    ];
    fs.mkdirSync(distOrt, { recursive: true });
    for (const file of files) {
      const src = path.join(ortRoot, file);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(distOrt, file));
      }
    }
  },
};

export default defineConfig({
  plugins: [
    tailwindcss(),
    react({
      babel: {
        plugins: [['babel-plugin-react-compiler', { target: '19' }]],
      },
    }),
    copyPdfjsAssets,
    copyOrtAssets,
    stampServiceWorkerBuildId,
  ],
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  worker: {
    format: 'es',
  },
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') }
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
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/node_modules/')) return undefined;
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/react-router') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (normalized.includes('/node_modules/xlsx-js-style/')) {
            return 'vendor-excel-style';
          }
          if (normalized.includes('/node_modules/pdfjs-dist/')) {
            return 'vendor-pdfjs';
          }
          if (
            normalized.includes('/node_modules/docx-preview/') ||
            normalized.includes('/node_modules/jszip/')
          ) {
            return 'vendor-office-preview';
          }
          if (
            normalized.includes('/node_modules/clsx/') ||
            normalized.includes('/node_modules/tailwind-merge/') ||
            normalized.includes('/node_modules/zustand/') ||
            normalized.includes('/node_modules/zod/') ||
            normalized.includes('/node_modules/dompurify/')
          ) {
            return 'vendor-utils';
          }
          return undefined;
        }
      }
    },
    chunkSizeWarningLimit: 1000
  }
});
