# Project Architecture Audit (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Repository:** `gochee-nhdk/Buyo` (branch `main`, production `https://buyo-studio.vercel.app/`)  
**Status:** `VERIFIED` (codebase inspection + build + static scan)

## 1. High-Level Topology

Buyo ("Gọn việc trọn nhịp") is a **100% Pure Webapp, Local-First Personal Work OS & Procurement Assistant** composed of three runtime layers:

1. **Frontend SPA (`client/`)**:
   - **Framework:** React `^19.3.1`, TypeScript `^7.1.2`, Vite `^8.4.5` (with `babel-plugin-react-compiler`), Tailwind CSS `^4.3.5`, Zustand `^5.1.0`, React Router `^7.0.0`.
   - **Source Footprint:** 207 files in `client/src/` (174 production `.ts/.tsx` modules, 32 test/spec modules, 1 CSS design system `client/src/index.css`).
   - **Persistence:** Browser-local IndexedDB v10 (`BUYO_WORKSPACE_DB` + 4 auxiliary databases) via `client/src/services/storage/indexedDb.ts`, coordinated across tabs with `BroadcastChannel('buyo_storage_sync')` and `navigator.locks` (`withExclusiveStorageLock`).
   - **Client-Side AI & Document Engines:** Self-hosted ONNX Runtime Web (`onnxruntime-web` `^1.31.1`) for Neural OCR, Tesseract.js `^7.0.0` fallback, `pdfjs-dist` `^6.5.438`, `xlsx-js-style` `^1.2.0`, `docx-preview` `^0.4.1`, `jszip` `^3.10.2`, `dompurify` `^3.4.17`.
2. **Stateless Serverless & Render Backend Proxy (`server/` & `api/`)**:
   - **Entrypoints:** `server/src/index.js` (Render standalone Node.js `>=20 <27` runtime), `server/src/app.js` (core request router), `api/ai/[action].js` and `api/notifications/[action].js` (Vercel serverless function wrappers).
   - **Architecture:** Strictly stateless (zero server-side database, zero user account persistence). Acts as CORS/Origin-enforced, SSRF-hardened proxy for multi-provider AI API calls (`/api/ai/*`) and SMTP reminder/test email relay (`/api/notifications/*`).
3. **Edge Delivery & Security Headers (`vercel.json` & `client/vercel.json`)**:
   - Serves static Vite output (`client/dist`) with strict HSTS, CSP, COOP, CORP, `X-Frame-Options: DENY`, `Permissions-Policy`, immutable `/assets/*` and `/ocr/ort/*` caching, and `no-store` on `/api/*`, `/index.html`, `/sw.js`, `/version.json`.

## 2. Frontend Module Boundaries

| Layer | Path | Responsibility | Verification |
| :--- | :--- | :--- | :--- |
| App Shell & Routing | `client/src/app/App.tsx`, `client/src/components/layout/AppShell.tsx` | Keep-alive 3-item navigation (Workspace, Purchase Orders, Settings), Lock Screen gate, Update toast, Sequential chunk preloader, Quick Note trigger | `VERIFIED` |
| Motion Engine | `client/src/index.css`, `client/src/lib/motion.ts`, `client/src/hooks/useAnimatedPresence.ts`, `client/src/services/motionGuardian.ts` | Always-On 120 FPS compositor-only CSS/spring motion (`transform`/`opacity`), two-frame `rAF -> rAF` enter activation (`isEntered`), Low-Power opt-out (`data-low-power="true"`) | `VERIFIED` |
| Procurement (PO) | `client/src/features/po/*`, `client/src/services/poParser.ts`, `client/src/services/poDateUtils.ts`, `client/src/services/poService.ts` | SAP/VN PO PDF/Excel parsing, reconciliation gate (+/-1 VND), Project Folders (`po_folders`), status calculation (`Asia/Ho_Chi_Minh`), reminders | `VERIFIED` |
| Quick Note & Media | `client/src/components/notes/QuickNoteWindow.tsx`, `client/src/components/notes/quick-note/*`, `client/src/components/notes/ImageEditorModal.tsx` | Rich HTML notes (DOMPurify sanitized), checklists, Vietnamese Talk-to-Text (`useVoiceDictation`), Live Text / Neural OCR, image editor, Writing Tools AI draft panel | `VERIFIED` |
| Security & Vault | `client/src/services/localSecretVault.ts`, `client/src/services/cryptoService.ts`, `client/src/services/backupService.ts` | AES-GCM-256 local secret vault, PBKDF2/WebCrypto key derivation, `.buyobackup` v1.3 atomic backup/restore with AAD & SHA-256 header binding | `VERIFIED` |
| AI Resource Layer | `client/src/services/aiResource/*`, `client/src/features/settings/components/AiKeysTab.tsx` | Universal Multi-Provider AI key auto-discovery (`/api/ai/discover-key`), quota/health pool, Gemini/OpenAI/Anthropic/OpenAI-compatible routing | `VERIFIED` |
| Backend Proxy | `server/src/app.js`, `server/src/lib/http.js`, `server/src/routes/ai.js`, `server/src/routes/notifications.js`, `server/src/lib/aiProtocolClient.js`, `server/src/lib/aiProviders.js` | Origin allowlist, JSON depth/complexity/prototype-pollution sanitizer, rate limiting, SSRF SMTP/URL host blocking, AI protocol normalization | `VERIFIED` |

## 3. Architectural Strengths & Observations

- **Zero-Server Data Custody (`VERIFIED`):** All workspace data, POs, notes, and attachments reside locally in IndexedDB with zero cloud telemetry of user records.
- **Keep-Alive Pane Architecture (`VERIFIED`):** Primary tabs remain mounted to eliminate tab-switch remount stutter, paired with `content-visibility: auto` (`.apple-cv-row`) on PO table rows.
- **Config Duplication Risk (`VERIFIED` -> `FIXED`):** Both root `vercel.json` and `client/vercel.json` exist; prior drift caused root `vercel.json` to block `microphone=()` and omit HuggingFace/hf-mirror CSP hosts. Both files are now synchronized and locked by automated Guard #21 in `client/src/services/motionGuardian.test.ts`.
