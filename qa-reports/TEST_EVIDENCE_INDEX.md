# Test Evidence Index (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Rule:** Every claim in `qa-reports/` traces to one of the verifiable artifacts or executed commands below.

## 1. Executed Command Evidence

| Evidence ID | Command | Environment | Outcome | Key Observed Output |
| :--- | :--- | :--- | :--- | :--- |
| EV-01 | `npm run doctor:check` | Local `D:\Buyo` (Node 26, PowerShell) | `VERIFIED` (Exit 0) | 0 `?key=` leaks; static guards PASS; top-5 gzip bundles within budgets |
| EV-02 | `npm run lint` | Local `D:\Buyo` | `VERIFIED` (Exit 0) | Server `node --check` PASS; Client `tsc --noEmit` + `oxlint src --quiet` 0 errors / 0 warnings |
| EV-03 | `npm test` (post-Part-I pre-SSR fix) | Local `D:\Buyo` | `REPRODUCED` (`BUG-001`) | `AppleLiquidDialog.spec.tsx` 3/3 failed with `TypeError: Cannot read properties of undefined (reading 'dataset')` at `motionGuardian.ts:15` |
| EV-04 | `npm test` (final post-fix) | Local `D:\Buyo` | `VERIFIED` (Exit 0) | Server adversarial suite PASS; Client 21/21 custom suites PASS (3.68s); Vitest 11/11 files, 102/102 tests PASS (12.26s) |
| EV-05 | `npm run build:all` | Local `D:\Buyo` | `VERIFIED` (Exit 0) | Server ready; Client Vite 8 production build succeeded in `2.94s` (`index-B7KFFxIR.js` 116.31 kB gzip, `QuickNoteWindow-BjCFLJCG.js` 81.63 kB gzip, `index-CsrwScXV.css` 59.76 kB gzip) |
| EV-06 | `node "$env:GEMINI_WORKSPACE_DIR\qa_static_scan.cjs"` | Local `D:\Buyo` | `VERIFIED` (Exit 0) | 207 client files (174 prod, 32 tests, 1 CSS), 9 server files, 2 Vercel API files; 0 `motion-reduce:`, 0 `transition-all`, 0 arbitrary `ease-[...]`, 0 raw `<select>`, 0 `eval`, 0 `as any`, 0 heading parens, 0 em/en-dashes |

## 2. Primary Source File Inspection Evidence

| Evidence ID | File Path & Lines | Finding Verified |
| :--- | :--- | :--- |
| EV-07 | `vercel.json:41, 49` vs `client/vercel.json:41, 49` | Confirmed & fixed `Permissions-Policy` (`microphone=()`) and CSP `connect-src` drift (`BUG-002`) |
| EV-08 | `client/src/services/motionGuardian.ts:13-18` | Confirmed & fixed unguarded `document.documentElement.dataset.lowPower` (`BUG-001`) |
| EV-09 | `client/src/components/notes/quick-note/WritingToolDraftPanel.tsx:43, 117` | Verified `sanitizeNoteHTML` (DOMPurify) wraps `formattedDraftHtml` prior to `dangerouslySetInnerHTML` |
| EV-10 | `client/src/components/notes/QuickNoteWindow.tsx:2614, 2896` | Verified `DOMParser` only parses sanitized local note HTML for `<img>` inspection/src replacement |
| EV-11 | `client/src/services/storage/indexedDb.ts:8` & `dbMigration.ts:59-150` | Verified IndexedDB v10 (`BUYO_WORKSPACE_DB`), 9 stores, Web Locks + `BroadcastChannel`, zero-data-loss `FM_* -> BUYO_*` migration |
| EV-12 | `client/src/services/poDateUtils.ts:13-259` | Verified `Asia/Ho_Chi_Minh` GMT+7 date logic, VN/SAP money parser, +/-1 VND reconciliation gate |
| EV-13 | `server/src/app.js:1-164` & `server/src/lib/http.js:1-120` | Verified stateless proxy, Origin allowlist, prototype-pollution & JSON depth/node sanitizer, in-memory rate limiter |
| EV-14 | `client/src/services/docsAndLegalSync.spec.ts:1-121` | Verified real-time sync across `README.md`, `HUONG_DAN_SU_DUNG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `ShieldTab.tsx` |
