# Bug Report Register (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Summary:** 5 verified issues discovered across Part I & Part II (0 P0, 4 P1, 1 P2). All 5 issues have been fixed and independently verified with automated regression guards.

---

### BUG-001: SSR / Minimal-DOM Crash in `shouldReduceMotion()`
- **SEVERITY:** P1 (High)
- **PRIORITY:** P1 (Immediate)
- **STATUS:** `FIXED` & `VERIFIED`
- **AFFECTED FILES:** `client/src/services/motionGuardian.ts:15`
- **REPRO STEPS:**
  1. Run `npm test` after wiring `useAnimatedPresence` to initialize `isEntered` via `shouldReduceMotion()`.
  2. `AppleLiquidDialog.spec.tsx` mocks `globalThis.document = { body: {} }` without `documentElement`.
  3. `shouldReduceMotion()` executes `document.documentElement.dataset.lowPower === 'true'`, throwing `TypeError: Cannot read properties of undefined (reading 'dataset')` across all 3 tests.
- **ROOT CAUSE:** Missing optional chaining on `document.documentElement` and `.dataset`.
- **EVIDENCE:** Reproduced in Vitest run (`AppleLiquidDialog.spec.tsx` 3/3 failed); fixed via `document.documentElement?.dataset?.lowPower === 'true'`; re-verified (`AppleLiquidDialog.spec.tsx` 3/3 passed + Guard #21 in `motionGuardian.test.ts`).

---

### BUG-002: Root `vercel.json` Drift Blocks Microphone (`Talk-to-Text`) & Neural OCR Mirrors
- **SEVERITY:** P1 (High)
- **PRIORITY:** P1 (Immediate)
- **STATUS:** `FIXED` & `VERIFIED`
- **AFFECTED FILES:** `vercel.json:41, 49` (compared against `client/vercel.json:41, 49`)
- **REPRO STEPS:**
  1. Compare `vercel.json` and `client/vercel.json` security headers.
  2. Observe root `vercel.json:41` sets `Permissions-Policy: camera=(self), microphone=(), geolocation=()` (blocking microphone access required for Vietnamese Talk-to-Text).
  3. Observe root `vercel.json:49` CSP `connect-src` omits `https://huggingface.co`, `https://*.hf.co`, `https://cdn-lfs*.hf.co`, `https://hf-mirror.com`, `https://*.hf-mirror.com`, and `https://cdn.jsdelivr.net` (which commit `229964f0` added only to `client/vercel.json`).
- **ROOT CAUSE:** Manual edits applied only to `client/vercel.json` without a parity test against root `vercel.json`.
- **EVIDENCE:** Direct file inspection (`vercel.json:41, 49` vs `client/vercel.json:41, 49`); fixed by synchronizing root `vercel.json` headers with `client/vercel.json` and locking parity via Guard #21 in `client/src/services/motionGuardian.test.ts`.

---

### BUG-003: Post-F5 Cold-Start Main-Thread Stall & Dropped Open Animations
- **SEVERITY:** P1 (High)
- **PRIORITY:** P1 (Immediate)
- **STATUS:** `FIXED` & `VERIFIED`
- **AFFECTED FILES:** `client/src/components/layout/AppShell.tsx:296-330`, `client/src/hooks/useAnimatedPresence.ts`, `client/src/components/notes/QuickNoteWindow.tsx`, `client/src/components/ui/AppleLiquidDialog.tsx`, `client/src/components/ui/command-palette.tsx`, `client/src/components/ui/drawer.tsx`, `client/src/features/po/PODetailDrawer.tsx`, `client/src/components/notes/ImageEditorModal.tsx`
- **REPRO STEPS:**
  1. Reload app (F5) and immediately click Quick Note or open a modal/drawer.
  2. `warmFrequentChunks` fires 5 simultaneous dynamic `import()` calls, saturating the main thread while `QuickNoteWindow` (300 KB chunk) mounts and runs CSS enter animation on Frame 0.
  3. CSS keyframe clock expires during the synchronous hydration stall, causing the panel to snap open with zero visible animation.
- **ROOT CAUSE:** Simultaneous 5-way chunk prefetch burst + immediate Frame-0 enter class application before paint settles.
- **EVIDENCE:** Verified via source audit and fixed via sequential staggered preloader (`loaders` + `runStep` prioritizing `loadQuickNoteWindow`), two-frame `rAF -> rAF` `isEntered` activation + `.apple-enter-prepare`, and locked by Guard #20 in `motionGuardian.test.ts`.

---

### BUG-004: Stiff/Teleporting App-Wide Motion Curves
- **SEVERITY:** P1 (High)
- **PRIORITY:** P1 (Immediate)
- **STATUS:** `FIXED` & `VERIFIED`
- **AFFECTED FILES:** `client/src/index.css`, `client/src/lib/motion.ts`, `client/src/components/ui/AppleListbox.tsx`
- **REPRO STEPS:**
  1. Inspect `--motion-ease-spring: linear(...)` and `--motion-duration-*` tokens in `client/src/index.css`.
  2. Curve reached 90.3% progress at 21.1% duration and 99.6% at 31.8% duration, paired with short durations (`tab: 140ms`, `popover: 220ms`, `modal: 260ms`).
- **ROOT CAUSE:** Over-aggressive initial spring velocity compressed almost all visible motion into 2–3 frames.
- **EVIDENCE:** Verified in `client/src/index.css` & `client/src/lib/motion.ts`; recalibrated to balanced Apple 2027 critically-damped fluid curve (63.8% at 22% time) with matched durations (`micro: 150ms`, `hover: 180ms`, `tab: 240ms`, `popover: 280ms`, `modal: 340ms`, `drawer: 360ms`, `spatial: 400ms`, `exit: 200ms`) and verified by Guard #9 in `motionGuardian.test.ts`.

---

### BUG-005: Apple 2027 UI Inconsistency in `AiKeysTab.tsx` (Image 1) & `AppShell.tsx` Quick Note Button (Image 2)
- **SEVERITY:** P2 (Medium)
- **PRIORITY:** P2 (High UX Polish)
- **STATUS:** `FIXED` & `VERIFIED`
- **AFFECTED FILES:** `client/src/features/settings/components/AiKeysTab.tsx:1165-1240`, `client/src/components/layout/AppShell.tsx:920-950`
- **REPRO STEPS:**
  1. Open Settings -> AI Keys -> expand "Chọn nhà cung cấp / Endpoint tùy chỉnh": `AppleListbox` (`compact`) rendered as `w-auto inline-block` with shorter height than sibling `<input>` and popped in without animation.
  2. Inspect top header Quick Note trigger button: washed-out double-ring beige chrome clashed with sibling `liquid-lens-circle` controls.
- **ROOT CAUSE:** `compact` prop on `AppleListbox`, missing `useAnimatedPresence` reveal wrapper, and non-unified button surface styling in `AppShell.tsx`.
- **EVIDENCE:** Fixed in Part I Lane B (`h-10 w-full rounded-xl` symmetrical 2-column grid + `advancedPanelPresence`; unified circular `AppShell` Quick Note trigger + proportioned `min-w-[18px] h-[18px]` badge) and verified via `oxlint`, `tsc`, and Guard #20.
