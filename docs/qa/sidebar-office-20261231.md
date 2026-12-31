# Desktop & phone motion / Office preview QA (2026-12-31)

Reference: [Apple HIG Motion](https://developer.apple.com/design/human-interface-guidelines/motion), [Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars), [Animate with springs](https://developer.apple.com/videos/play/wwdc2023/10158/). These guide the web implementation, not a claim of native Apple animation or guaranteed frame rate.

## Measured browser checks

- Actual headless Chromium (isolated test profile, synthetic data), desktop 1280×850 and touch-emulated phone 390×844: main sidebar rapid reversal, stable Note disclosure location/hit target, immediate inert state/focus restore, no stale exit panel, mobile menu Tab trap, and low-power snap. The animation captures only explicit motion scopes; it does not scan the workspace table/editor or poll geometry after settlement.
- Responsive workspace, PO and Settings routes: desktop 1440×900, compact touch viewport 320×640 and landscape 844×390. Existing browser gates also exercise real pointer theme changes and simulated keyboard occlusion on phone and tablet. No physical iOS, Android, Windows or macOS hardware frame-rate measurements were performed.
- Office benchmark, same synthetic 5,072,403-byte three-sheet Excel and 4,842,380-byte Word (13 pages, 1 embedded image); headless Chromium/Vite, no production/customer files. Times are individual observations, not robust percentile estimates.

| Case | Previous | New |
|---|---:|---:|
| Excel cold parse | 2,874 ms | 3,292 ms (another new run 2,290 ms) |
| Excel cached reopen | 53 ms | 39 ms |
| Initially uncached sheet 1 | 381 ms | 223 ms |
| Initially uncached sheet 2 | 165 ms | 197 ms |
| Word first render | 434 ms | 868 ms |
| Word repeat render | 454 ms | 111 ms |

Word repeated preview reduced measured time by about 75.6%; first render was slower in this test. Browser rendering and memory can vary. Excel sheet 2 did not improve in this run. No claim that all lag is eliminated. Word text, 13 pages and decoded embedded image matched; read-only cache and abort behavior checked. Node worker-pool benchmark used two independent workbooks and found hot sheet load 181 ms and prior workbook reuse after another file 592 ms, versus multi-second cold parses. Workbooks and sheets have bounded in-memory budgets, with older content reloaded after eviction; cache is invalidated on lock.

## Reproduction

`npm run lint`, `npm test`, `npm run build:all`, `npm run doctor:check`, `node scripts/browser-smoke.mjs`. The browser script launches its isolated loopback preview, performs route and theme checks, then launches `sidebar-motion-browser.mjs`. No production account, user backup, physical device permission, or external API calls needed. Office metadata/worksheet/cache tests are in `client/src/services/officePreview/officePreview.spec.ts`. The separate 5 MB measurements used temporary generated fixtures; they are informational, not CI latency thresholds. OCR measurements are documented in [ocr-v23](ocr-v23/README.md).

## Remaining gates

Physical-device Safari iOS, Android Chrome, installed PWA behavior on Windows/macOS, 60/120 Hz measured frame-time percentiles, real handwritten OCR, cold heavy Word parse and multi-tab real-world workload remain separate verification tasks.
