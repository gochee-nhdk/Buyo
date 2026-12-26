# Master Test Cases & Execution Matrix (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Classification Legend:** `VERIFIED` (passed via real command/test), `REPRODUCED` (failure observed & confirmed), `BLOCKED` (requires live external creds/hardware), `NOT TESTED` (interactive browser-only visual/gesture check).

| TC ID | Category | Test Case Description | Automated / Evidence Reference | Result |
| :--- | :--- | :--- | :--- | :--- |
| TC-01 | Motion Engine | Zero `@media (prefers-reduced-motion: reduce)` and zero `motion-reduce:` classes across CSS/TSX | `motionGuardian.test.ts` Guard #1 + `qa_static_scan.cjs` | `VERIFIED` |
| TC-02 | Motion Engine | `shouldReduceMotion()` returns `false` when OS `prefers-reduced-motion: reduce` is active, and `true` only when `data-low-power="true"` | `motionGuardian.test.ts` Guard #4, #5, #6 | `VERIFIED` |
| TC-03 | Motion Engine | `shouldReduceMotion()` returns `false` safely without throwing when `document.documentElement` is undefined (SSR/minimal DOM) | `motionGuardian.test.ts` Guard #21 + `AppleLiquidDialog.spec.tsx` (3 tests) | `VERIFIED` |
| TC-04 | Motion Engine | Recalibrated Apple 2027 spring tokens (`micro: 150ms`, `tab: 240ms`, `popover: 280ms`, `modal: 340ms`, `drawer: 360ms`, `spatial: 400ms`, `exit: 200ms`) synced 1:1 between `index.css` and `motion.ts` | `motionGuardian.test.ts` Guard #9 | `VERIFIED` |
| TC-05 | Motion Engine | Two-frame enter activation (`rAF -> rAF` -> `isEntered`) + `.apple-enter-prepare` + sequential `warmFrequentChunks` (`loaders` + `runStep`) | `motionGuardian.test.ts` Guard #20 | `VERIFIED` |
| TC-06 | Apple 2027 UI | `AiKeysTab.tsx` Advanced Provider panel uses animated reveal (`advancedPanelPresence`) and symmetrical `h-10 px-3.5` controls | `motionGuardian.test.ts` Guard #20 + `AiKeysTab.tsx` | `VERIFIED` |
| TC-07 | Apple 2027 UI | `AppShell.tsx` Quick Note circular trigger matches sibling `liquid-lens-circle` geometry with crisp `#ff9500` icon & `min-w-[18px] h-[18px]` badge | `AppShell.tsx:920-950` + `tsc` + `oxlint` | `VERIFIED` |
| TC-08 | Apple 2027 HIG | Zero `transition-all`, zero arbitrary `ease-[...]`, zero raw `<select>`, zero `as any`, zero em/en-dashes, zero `(...)` in `h1`-`h4` | `motionGuardian.test.ts` Guard #18 + `qa_static_scan.cjs` | `VERIFIED` |
| TC-09 | Deployment Config | Root `vercel.json` and `client/vercel.json` have identical `Permissions-Policy` (`microphone=(self)`) and `Content-Security-Policy` (incl. `huggingface.co`, `hf-mirror.com`) | `motionGuardian.test.ts` Guard #21 | `VERIFIED` |
| TC-10 | Backend Security | Untrusted/missing Origin rejected (403), rate limiter enforces 429, SSRF blocks `127.0.0.1`, `169.254.169.254`, `2130706433`, `0177.0.0.1`, `localhost.`, key redaction in audit logs | `server/src/__tests__/server.test.js` | `VERIFIED` |
| TC-11 | Client Security | Secret vault AES-GCM-256 sealing/unsealing, HTML sanitization, CodeQL 7-rule static verification | `vault.test.ts` + `security-verification.test.ts` | `VERIFIED` |
| TC-12 | Database & Backup | `FM_*` to `BUYO_*` IndexedDB v10 zero-data-loss migration + `.buyobackup` v1.3 atomic export/restore/rollback | `dbMigration.test.ts` + `backupService.test.ts` | `VERIFIED` |
| TC-13 | Procurement (PO) | SAP/VN PO parser, Vietnamese money/date normalization, +/-1 VND mathematical reconciliation, PO folder drag-and-drop | `poParser.test.ts` + `poFolderDrag.spec.ts` (3 tests) | `VERIFIED` |
| TC-14 | Quick Note & Media | Rich text helpers, Markdown, checklists space preservation, rich entities, backgrounds, voice dictation hooks, media/voice bar | `richTextHelpers`, `noteMarkdown`, `checklistSpacePreservation`, `noteRichEntities`, `noteBackgrounds`, `useVoiceDictation.spec.ts` (9), `quickNoteMediaVoice.spec.ts` (7) | `VERIFIED` |
| TC-15 | AI & OCR | Multi-provider AI protocol parity (35 tests), AI resource manager (11 tests), API key health, Writing Tools, Live Text & OCR benchmark | `aiProtocolParity.spec.ts` (35), `aiResourceManager.spec.ts` (11), `apiKeyHealth`, `writingToolsService`, `liveTextService`, `ocrBenchmark` | `VERIFIED` |
| TC-16 | Office & Search | Office preview engine (17 tests), Global Inline Search (6 tests), Segmented Navigation (2 tests), Mobile Visual Viewport (4 tests) | Vitest specs (29 tests) | `VERIFIED` |
| TC-17 | Docs & Legal Sync | `README.md`, `HUONG_DAN_SU_DUNG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `ShieldTab.tsx` synchronized | `docsAndLegalSync.spec.ts` (5 tests) | `VERIFIED` |
| TC-18 | Live AI / SMTP | End-to-end live Gemini/OpenAI/Anthropic API call and live SMTP email delivery to external inbox | Requires live user API key / SMTP credentials | `BLOCKED` |
| TC-19 | Physical Browser | Live 120Hz DevTools frame-time capture after F5, real mic Talk-to-Text capture, real mobile Safari touch/pinch interaction | Requires interactive Chromium/Safari hardware session | `NOT TESTED` |
