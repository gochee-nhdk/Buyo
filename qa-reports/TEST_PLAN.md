# Master QA Test Plan (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Scope:** End-to-end static, unit, integration, security, performance, database, procurement logic, and build verification across `D:\Buyo`.

## 1. Test Objectives

1. Verify Part I fixes: Apple 2027 UX/UI parity (Image 1 `AiKeysTab.tsx`, Image 2 `AppShell.tsx`), Always-On 120 FPS fluid motion curves, two-frame cold-start enter choreography, and sequential chunk preloading.
2. Audit full-stack correctness across Frontend SPA, Stateless Backend Proxy (`server/` & `api/`), IndexedDB v10 storage & migration, `.buyobackup` v1.3 integrity, and Vietnamese Procurement (PO) math/parsing.
3. Enforce Zero-Tolerance invariants: Always-On Motion Policy (no `prefers-reduced-motion` media queries or `motion-reduce:`), Apple 2027 Solid-Surface HIG (no `backdrop-blur`, `transition-all`, raw `<select>`, em/en-dashes), and CodeQL 7-Rule security hygiene.
4. Maintain strict Evidence-First classification (`VERIFIED`, `REPRODUCED`, `SUSPECTED`, `NOT TESTED`, `BLOCKED`).

## 2. Test Layers & Tooling

| Layer | Command / Tool | Coverage Target | Execution Status |
| :--- | :--- | :--- | :--- |
| Static Doctor & Guardrails | `npm run doctor:check` | Secret leak scan (`?key=`), static invariants, top-5 bundle gzip budgets | `VERIFIED` |
| Static Type & Lint Gate | `npm run lint` | Server `node --check` (all `.js`), Client `tsc --noEmit` + `oxlint src --quiet` (206+ files) | `VERIFIED` |
| Custom Static QA Scanner | `qa_static_scan.cjs` (scratch) | `prefers-reduced-motion`, `backdrop-blur`, `transition-all`, `ease-[...]`, raw inputs, `DOMParser`, `innerHTML`, `eval`, `as any`, heading parens, em/en-dashes | `VERIFIED` |
| Backend Adversarial Suite | `npm --prefix server test` | Origin/CORS enforcement, rate limiting, SSRF SMTP/URL blocking, JSON depth/prototype-pollution, AI/notification handlers | `VERIFIED` |
| Client Custom Suites (21) | `node client/scripts/run-tests.mjs` | Motion Guardian (21 guards), Security Verification, Vault, Backup v1.3, DB Migration, PO Parser, OCR Benchmark, Live Text, Writing Tools, Release QA, Production Audit | `VERIFIED` |
| Client Vitest Suites (11 files / 102 tests) | `vitest run` | AI Protocol Parity (35), Office Preview (17), AI Resource Manager (11), Voice Dictation (9), QuickNote Media/Voice (7), Global Search (6), Docs/Legal Sync (5), Mobile Visual Viewport (4), PO Folder Drag (3), AppleLiquidDialog (3), SegmentedNavigation (2) | `VERIFIED` |
| Production Build | `npm run build:all` | Server readiness + `sync-ort-wasm` + `tsc` + Vite 8 production bundle generation | `VERIFIED` |
| Live External / Hardware E2E | Browser / Live Keys / Live SMTP | Real mic Talk-to-Text, real camera capture, live Gemini/OpenAI/Anthropic network calls, live SMTP inbox delivery | `BLOCKED` (no live credentials or interactive browser hardware in CLI sandbox) |

## 3. Entry & Exit Criteria

- **Entry Criteria:** Clean git baseline (`31eafce9`), local Node.js runtime available, dependencies installed.
- **Exit Criteria:**
  - 0 open P0/P1 bugs.
  - 100% pass rate on `npm run doctor:check`, `npm run lint`, `npm test`, and `npm run build:all`.
  - All 16 evidence-backed reports generated in `D:\Buyo\qa-reports\`.
  - Docs & Legal sync gate (`docsAndLegalSync.spec.ts`) passing 100%.
