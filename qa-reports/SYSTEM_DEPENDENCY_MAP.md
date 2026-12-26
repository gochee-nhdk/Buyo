# System Dependency Map (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Status:** `VERIFIED` (extracted directly from `package.json`, `client/package.json`, `server/package.json`, and `vercel.json`)

## 1. Runtime & Build Toolchain

| Component | Package / Runtime | Version Spec | Scope |
| :--- | :--- | :--- | :--- |
| Node.js Runtime | `node` | Client: `26.x` / Server: `>=20.0.0 <27.0.0` | Local, Render, Vercel |
| Orchestrator | `concurrently` | `^10.1.0` | Root dev runner |
| UI Framework | `react`, `react-dom` | `^19.3.1` | Client SPA |
| Routing & State | `react-router-dom`, `zustand` | `^7.0.0`, `^5.1.0` | Client SPA |
| Language & Bundler | `typescript`, `vite`, `@vitejs/plugin-react`, `babel-plugin-react-compiler` | `^7.1.2`, `^8.4.5`, `^6.3.1`, `^1.0.0` | Client build |
| Styling | `tailwindcss`, `@tailwindcss/vite`, `@tailwindcss/forms`, `tailwindcss-animate` | `^4.3.5`, `^4.3.5`, `^0.5.7`, `^1.0.7` | Client CSS |
| Linting & Test | `oxlint`, `vitest`, `tsx` | `^1.98.0`, `^5.1.2`, `^4.23.15` | Client QA |

## 2. Production Library Dependencies

| Package | Version | Module Consumer | Risk / Weight Profile |
| :--- | :--- | :--- | :--- |
| `xlsx-js-style` | `^1.2.0` | `excelService.ts`, `excelParser.ts` | Heavy lazy chunk (`vendor-excel-style`: 862.48 kB raw / 317.67 kB gzip) |
| `pdfjs-dist` | `^6.5.438` | `poParser.ts`, `officePreviewEngine.ts` | Heavy lazy chunk (`vendor-pdfjs`: 444.31 kB raw / 133.74 kB gzip) |
| `onnxruntime-web` | `^1.31.1` | `liveTextService.ts` | Self-hosted WASM (`ort-wasm-simd-threaded.jsep`: 29.5 MB raw / 7.07 MB gzip, loaded on-demand only) |
| `tesseract.js` | `^7.0.0` | `liveTextService.ts` | Lazy OCR fallback; `allowScripts: false` enforced in `client/package.json` |
| `docx-preview`, `jszip` | `^0.4.1`, `^3.10.2` | `officePreviewEngine.ts` | Lazy chunk (`vendor-office-preview`: 170.95 kB raw / 49.02 kB gzip) |
| `dompurify` | `^3.4.17` | `sanitizeHtml.ts`, `WritingToolDraftPanel.tsx`, `QuickNoteWindow.tsx` | Core XSS defense |
| `zod` | `^4.6.7` | Client & Server payload validation | Strict runtime schema validation |
| `nodemailer` | `^10.2.1` | `server/src/routes/notifications.js` (also present in `client/package.json` for Vercel `api/` bundling) | SMTP relay |
| `dotenv` | `^18.0.10` | `server/src/index.js` | Server env config |
| `sf-symbols-lib` | `^2.0.1` | `client/src/components/ui/AppleIcon.tsx` | Native Apple SF Symbols SVG icons |
| `react-hot-toast` | `^2.4.1` | `client/src/app/App.tsx` | Accessible live-region toast notifications |
| `@vercel/analytics` | `^2.0.1` | Client telemetry (opt-out supported) | Privacy-respecting analytics |

## 3. External Network Endpoints (Allowlisted in CSP `connect-src`)

| Endpoint | Purpose | Client / Server Path |
| :--- | :--- | :--- |
| `https://generativelanguage.googleapis.com`, `https://aiplatform.googleapis.com` | Google Gemini / Vertex AI | Direct client or `/api/ai/*` proxy |
| `https://fm-workspace-2.onrender.com` | Fallback Render stateless backend proxy | `client/src/lib/api.ts` |
| `https://huggingface.co`, `https://*.hf.co`, `https://cdn-lfs*.hf.co`, `https://hf-mirror.com`, `https://*.hf-mirror.com`, `https://cdn.jsdelivr.net` | Self-hosted ONNX Neural OCR model weights + mirror fallback | `client/src/services/liveTextService.ts` |
| `https://tessdata.projectnaptha.com` | Tesseract.js traineddata fallback | `client/src/services/liveTextService.ts` |
| `https://vitals.vercel-insights.com`, `https://va.vercel-scripts.com` | Vercel Analytics / Speed Insights | `client/index.html` / SPA |
| `https://fonts.googleapis.com`, `https://fonts.gstatic.com` | Google Fonts (CSP-safe async via `/theme-init.js`) | `client/public/theme-init.js` |
| User-configured OpenAI / Anthropic / Custom AI Endpoints | Proxied strictly through `/api/ai/*` with `validateCustomBaseUrl` SSRF guard | `server/src/lib/aiProviders.js` |

## 4. Internal Data Flow Dependencies

- **Client UI -> Zustand Stores (`ui-store`, `note-store`, `po-store`) -> `indexedDb.ts` (IDB v10) -> `BroadcastChannel('buyo_storage_sync')`** for instant cross-tab coherence.
- **Client UI -> `api.ts` -> Vercel `/api/ai/[action].js` or `/api/notifications/[action].js` -> `server/src/app.js` -> `routes/ai.js` / `routes/notifications.js`**.
- **Client Backup -> `backupService.ts` -> `withExclusiveStorageLock` -> `idbSnapshotAllStores` + `cryptoService.ts` (AES-GCM-256 + SHA-256) -> `.buyobackup`**.
