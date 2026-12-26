# Regression Test Report (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Status:** `VERIFIED` (100% pass across all runnable automated suites after all Part I & Part II fixes)

## 1. Regression Execution Summary

| Gate / Suite | Command | Result | Verified Counts |
| :--- | :--- | :--- | :--- |
| Doctor & Security Guardrails | `npm run doctor:check` | `VERIFIED` (PASS) | 0 `?key=` leaks, all static guards pass, top-5 bundle gzip within budgets |
| TypeScript & Linting | `npm run lint` | `VERIFIED` (PASS) | 0 errors, 0 warnings (`server` `node --check` + `client` `tsc --noEmit` + `oxlint src --quiet`) |
| Backend Adversarial Suite | `npm --prefix server test` | `VERIFIED` (PASS) | 1 suite (`server/src/__tests__/server.test.js`) passed |
| Client Custom Suites | `node client/scripts/run-tests.mjs` | `VERIFIED` (PASS) | 21/21 suites passed (including `motionGuardian.test.ts` Guards #1–#21) |
| Client Vitest Suites | `vitest run` | `VERIFIED` (PASS) | 11/11 files passed, 102/102 tests passed |
| Full Production Build | `npm run build:all` | `VERIFIED` (PASS) | Server ready + Vite 8 client built cleanly in `2.94s` |

## 2. New Regression Guards Added

1. **Guard #20 (`client/src/services/motionGuardian.test.ts:687-716`):**
   - Verifies `useAnimatedPresence.ts` exposes `isEntered` via two-frame `requestAnimationFrame -> requestAnimationFrame`.
   - Verifies `index.css` defines `.apple-enter-prepare` and `.apple-panel-reveal-enter`.
   - Verifies `AppShell.tsx` uses sequential staggered preloading (`loaders` + `runStep`).
   - Verifies `QuickNoteWindow.tsx` gates enter animation on `windowPresence.isEntered`.
   - Verifies `AiKeysTab.tsx` uses `advancedPanelPresence` and uniform `h-10 px-3.5` control geometry.
2. **Guard #21 (`client/src/services/motionGuardian.test.ts:718-757`):**
   - Verifies `shouldReduceMotion()` returns `false` without throwing when `document.documentElement` is undefined (`BUG-001` regression guard).
   - Verifies root `vercel.json` and `client/vercel.json` keep 100% identical `Permissions-Policy` and `Content-Security-Policy` headers (`BUG-002` regression guard).

## 3. Previously Failing Test Confirmed Fixed

- **`AppleLiquidDialog.spec.tsx` (3 tests):** Failed during initial Part I verification due to `BUG-001` (`TypeError: Cannot read properties of undefined (reading 'dataset')` at `motionGuardian.ts:15`). After adding optional chaining, all 3 tests pass cleanly in `28ms`.
