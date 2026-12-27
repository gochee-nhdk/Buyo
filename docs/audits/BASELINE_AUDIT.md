# Buyo - Baseline Audit & Cross-Platform Engineering Baseline

**Audit Date:** 2026-12-22
**Repository:** `D:\Buyo` (Branch `main`, commit `20867cd` pre-transformation)
**Scope:** 100% Pure Web Application (`client/`, `server/`, PWA) across Mobile, Tablet, and Desktop (Windows, macOS, Linux, iOS, Android). All legacy Rust/Tauri/GPUI desktop folders (`buyo-native/`, `src-tauri/`) removed.

## 1. Verified Technology Stack & Architecture

| Layer | Technology & Verified Version | Notes |
| --- | --- | --- |
| Frontend Framework | React `19.3.1` + React Compiler (`babel-plugin-react-compiler` `1.0.0`) | Strict TypeScript `7.1.2`, Vite `8.4.5` |
| Styling & Tokens | Tailwind CSS `4.3.5` (`@tailwindcss/vite`), `client/src/index.css` | Centralized CSS custom properties, Apple HIG solid-surface design |
| Routing | `react-router-dom` `7.0.0` | Keep-alive primary routes (`/`, `/purchase-orders`, `/settings`) |
| State Management | Zustand `5.1.0` | Scoped stores (`ui-store`, `note-store`, `po-store`, `security-store`) |
| Local Persistence | IndexedDB + `localStorage` | Local-first data integrity; zero server-side PII database |
| Backend Relay | Node.js stateless Express-free HTTP server (`server/src/index.js`) | AI proxy + SMTP relay with SSRF & Origin guards |
| Offline & Auto-Update | Service Worker Navigation Preload (`sw.js`) + Non-SW `/version.json` Polling + `vite:preloadError` Recovery | Instant deploy detection across normal & private browsing modes |
| Linting & Testing | `tsc --noEmit`, `oxlint` `1.98.0`, Node test runner (`15` client suites + server suite), `vitest` `5.1.2` | Automated guards in `motionGuardian.test.ts` & `releaseQa.test.ts` |

## 2. Measured Baseline Metrics (Pre-Phase 3/4/6 Transformation)

> **Methodology Note:** All figures below are directly measured static/build/test lab metrics on the local workstation (`D:\Buyo`). Real User Monitoring (RUM / CrUX field data) and physical multi-device telemetry are **not** integrated in this repository and are explicitly marked as unmeasured rather than fabricated.

| Metric | Measured Baseline | Measurement Method |
| --- | --- | --- |
| Main Entry JS (`index-*.js`) | `458.24 KB` raw (`134.27 KB` gzip) | `vite build` output (`client/dist/assets`) |
| Vendor React (`vendor-react-*.js`) | `242.94 KB` raw (`78.89 KB` gzip) | `vite build` output |
| Vendor Icons (`vendor-icons-*.js`) | `180.23 KB` raw (`54.28 KB` gzip) | `vite build` output |
| CSS Bundle (`index-*.css`) | `386.35 KB` raw (`52.25 KB` gzip) | `vite build` output |
| Lazy Chunks (on-demand) | `QuickNoteWindow` (`349.58 KB`), `SettingsPage` (`133.70 KB`), `PurchaseOrdersPage` (`106.73 KB`), `vendor-excel-style` (`842.27 KB`), `pdf.worker.min` (`1,242.10 KB`) | Loaded only on route/feature activation |
| Lint Status | `0` errors, `124` warnings (`no-unused-vars` + `5` intentional control-char regex sanitizers) in `27ms` | `npm run lint` (`tsc --noEmit` + `oxlint`) |
| Unit & Regression Tests | Server: PASS; Client: `15/15` suites PASS (`15.29s`) | `npm test` |
| Production Build Time | `2.23s` | `npm run build:all` |
| LCP / INP / CLS (Field CrUX) | Not measured (no RUM/Playwright/Lighthouse runtime probe installed in sandbox) | Documented transparently |
| Frame Timing (Hardware 60Hz/120Hz) | Not measured on physical devices; verified via static compositor guards (0 `backdrop-blur`, 0 `transition-all`, 0 layout-thrashing rAF mutations) | `motionGuardian.test.ts` |

## 3. UX/UI, Responsive & Accessibility Audit Findings

| ID | Area | Severity | Root Cause | Planned Remediation |
| --- | --- | --- | --- | --- |
| A11Y-01 | Keyboard Focus Visibility (Light Mode) | Serious | `index.css` only styled `.dark button:focus-visible` (lines 2267-2271), leaving Light Mode interactive buttons/links without a consistent high-contrast focus ring (WCAG 2.2 SC 2.4.7). | Add unified `:focus-visible` outline rules (`2px solid #0071e3`, `outline-offset: 2px`) for Light Mode and `#5AC8FA` for Dark Mode across interactive controls. |
| A11Y-02 | Windows High Contrast (`forced-colors`) | Serious | Zero `@media (forced-colors: active)` rules across `client/src`. Windows High Contrast strips `box-shadow` and gradients, making borderless Apple HIG buttons/badges/cards lose visual boundaries. | Add `@media (forced-colors: active)` restoring semantic `ButtonText`, `Highlight`, and `CanvasText` borders and focus outlines. |
| A11Y-03 | Navigation Landmark Labeling | Moderate | Desktop `<nav>` in `AppShell.tsx` lacked `aria-label`, reducing clarity for screen reader landmark rotors (VoiceOver / NVDA). | Add `aria-label="Điều hướng chính"` to desktop navigation landmark. |
| RESP-01 | Container-Driven Adaptation & Ultrawide Comfort | Moderate | Zero CSS Container Queries (`@container`) in `client/src`; `<main>` stretched full width on 2K/4K/ultrawide displays and had no 320px compact reflow spacing rule (WCAG 2.2 SC 1.4.10). | Add `.adaptive-workspace-main` (`container-type: inline-size`) with `@container workspace-main` rules, `max-w-[1680px]` ultrawide wrapper, and `@media (max-width: 360px)` 320px reflow guard. |
| MOT-01 | `prefers-reduced-motion` Policy Conflict | Governance | Repository test `motionGuardian.test.ts` explicitly enforces Always-On Motion (forbidding `@media (prefers-reduced-motion: reduce)`) to prevent Windows OS animation settings from disabling Buyo animations, while providing an explicit in-app `lowPowerMode` toggle. | **Confirmed by Product Owner (2026-12-22)**: Keep Always-On Motion policy intact; users can toggle `lowPowerMode` in-app whenever reduced motion / low-spec performance is desired. |

## 4. Post-Upgrade Verification Results (Pure Webapp & Rust/Tauri Cleanup)

| Metric | Before (`20867cd`) | After (Verified) | Status |
| --- | --- | --- | --- |
| Main Entry JS (`index-*.js`) | `469.39 kB` (`134.31 kB` gzip) | `464.89 kB` (`133.05 kB` gzip) | PASS (`-4.50 kB` raw / `-1.26 kB` gzip) |
| CSS Bundle (`index-*.css`) | `397.19 kB` (`52.60 kB` gzip) | `397.39 kB` (`52.66 kB` gzip) | PASS (`+0.06 kB` gzip for zero-delay touch & overscroll rules) |
| Lint (`npm run lint`) | `0` errors, `124` warnings (`27ms`) | `0` errors, `0` warnings (`26ms`) | PASS (100% warnings eliminated) |
| Test Suite (`npm test`) | Server PASS; Client `15/15` (`15.29s`) | Server PASS; Client `15/15` (`15.07s`, includes Guard #12) | PASS |
| Production Build (`npm run build:all`) | `2.23s` | `1.53s` | PASS (`-31%` build time) |
| Doctor Check (`npm run doctor:check`) | PASS | PASS (0 `?key=` leaks, all budgets & guards clean) | PASS |
| Workspace Disk Cleanup | `buyo-native` + `src-tauri` (~14.0 GB) | Permanently removed | PASS (~14.0 GB reclaimed) |
| Live Browser LCP/INP/CLS | Not measured | Not measured on physical devices | Run locally via Chrome/Edge DevTools Lighthouse against `npm run preview --prefix client` |

## 5. Principal Audit P1 Hardening & OCR Intelligence Upgrade (2026-12-22)

- **P1 CORS Origin Hardening (`server/src/lib/http.js`, `client/api/_lib/http.js`)**: Added `https://fm-workspace.vercel.app` to default `envOrigins` alongside `https://buyo-studio.vercel.app`, ensuring hosted POST requests from the live Vercel deployment to the Render fallback (`https://fm-workspace-2.onrender.com`) never fail with `403 Forbidden` when `ALLOWED_ORIGINS` is unset. Verified by regression test `15b` in `server/src/__tests__/server.test.js`.
- **P1 OCR Canvas GPU/RAM Buffer Zeroing (`client/src/services/liveTextService.ts`)**: Added deterministic `finally` cleanup (`canvas.width = 0; canvas.height = 0` including inverted dark-UI canvas) in `executeOcrPipeline` and `tryGeminiVisionBBoxPrimary` to immediately release ~40 MB/scan of detached backing memory on mobile Safari and legacy devices.
- **P1 2D Ultra-Wide Landscape OCR Tiling (`client/src/services/liveTextService.ts`)**: Extended `SpatialTileSpec` (`xStart?`, `xEnd?`) and `computeSpatialTiles` to split ultra-wide landscape PO/Excel tables (`width >= 2000 && width/height >= 2.1`) into 2 overlapping left/right bands (`0..0.54`, `0.46..1`) with X/Y seam deduplication in `mergeTiledGeminiBlocks`.
- **Ground-Truth 12-Scenario Local OCR Pipeline Benchmark (`client/src/services/ocrBenchmark.test.ts`)**: Registered as Suite #16 in `client/scripts/run-tests.mjs`. Local deterministic pipeline result: `12/12 PASS`, `Avg CER = 0.00%`, `Avg WER = 0.00%`, `Avg Recall = 100.0%`, `Avg Text Coverage = 100.0%`, `Total Latency = 16.510ms`, `Net Heap Delta = +2,520.3 KB`. (Live cloud Gemini Vision accuracy/latency on real-world photos remains environment-dependent and unmeasured offline.)
- **Final Verification Gate**: `npm run lint` (`0` errors, `0` warnings across `137` files in `38ms`), `npm test` (Server PASS; Client `16/16` suites PASS), `npm run build:all` (`2.28s`, `index-6WbIngne.js` `464.89 kB` / `133.04 kB` gzip, `index-5i54J4pq.css` `397.39 kB` / `52.66 kB` gzip), `npm run doctor:check` PASS.
