# Fix Changelog (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Baseline Commit:** `31eafce9` (branch `main`)

## Part I: Zero-Stall Cold-Start 120 FPS Motion Engine & Apple 2027 UX/UI Polish

| File | Change Summary | Related Issue |
| :--- | :--- | :--- |
| `client/src/index.css` | Recalibrated `--motion-duration-*` tokens (`micro: 150ms`, `hover: 180ms`, `tab: 240ms`, `popover: 280ms`, `modal: 340ms`, `drawer: 360ms`, `spatial: 400ms`, `exit: 200ms`) and balanced `@supports` `linear()` spring curve (63.8% at 22% duration); synced `.apple-picker-close*` to `160ms`; added `.apple-enter-prepare`, `.apple-panel-reveal-enter`, `.apple-panel-reveal-exit`. | `BUG-003`, `BUG-004` |
| `client/src/lib/motion.ts` | Synchronized `motionTokens.duration`, `tiers`, `easing`, and `spring` (`stiffness: 420, damping: 30, mass: 0.62`) 1:1 with `index.css`. | `BUG-004` |
| `client/src/hooks/useAnimatedPresence.ts` | Added `isEntered` state activated via two-frame `requestAnimationFrame -> requestAnimationFrame` settle (immediate `true` under `shouldReduceMotion()` or SSR). | `BUG-003` |
| `client/src/components/layout/AppShell.tsx` | Replaced 5-way simultaneous `warmFrequentChunks` burst with sequential staggered preloader (`loaders` + `runStep`, `loadQuickNoteWindow` first); wired `isMobileMenuEntered` to mobile drawer; redesigned Quick Note circular header trigger button + proportioned Apple count badge (Image 2). | `BUG-003`, `BUG-005` |
| `client/src/features/settings/components/AiKeysTab.tsx` | Redesigned "Chọn nhà cung cấp / Endpoint tùy chỉnh" panel (Image 1) with `advancedPanelPresence` smooth GPU reveal, Apple grouped surface, symmetrical 2-col grid, and uniform `h-10 w-full px-3.5 rounded-xl` geometry across `AppleListbox` and `<input>` fields; removed `box-shadow` from transition property list. | `BUG-005` |
| `client/src/components/notes/QuickNoteWindow.tsx` | Wired `windowPresence.isEntered` two-frame enter choreography + `.apple-enter-prepare`; gated layout transitions until enter settles. | `BUG-003` |
| `client/src/components/ui/AppleLiquidDialog.tsx`, `command-palette.tsx`, `drawer.tsx`, `client/src/features/po/PODetailDrawer.tsx`, `client/src/components/notes/ImageEditorModal.tsx` | Wired `isEntered` + `.apple-enter-prepare` two-frame enter choreography across all modals, drawers, command palette, and image editor. | `BUG-003` |
| `client/src/components/ui/AppleListbox.tsx` | Synced popover exit duration from `110ms` to `160ms` to match recalibrated `.apple-picker-close`. | `BUG-004` |

## Part II: Controlled QA Remediation & Regression Guards

| File | Change Summary | Related Issue |
| :--- | :--- | :--- |
| `client/src/services/motionGuardian.ts` | Added optional chaining (`document.documentElement?.dataset?.lowPower === 'true'`) to prevent SSR / minimal-DOM crash. | `BUG-001` |
| `vercel.json` | Synchronized `Permissions-Policy` (`microphone=(self)`) and `Content-Security-Policy` `connect-src` (HuggingFace + `hf-mirror.com` + `cdn.jsdelivr.net`) with `client/vercel.json`. | `BUG-002` |
| `client/src/services/motionGuardian.test.ts` | Updated Guard #9 token sync table; added Guard #20 (two-frame enter, sequential preloader, Image 1 UI parity) and Guard #21 (SSR `shouldReduceMotion` safety + root/client `vercel.json` header parity). | `BUG-001`–`BUG-005` |
| `qa-reports/*.md` (16 files) | Generated complete evidence-backed Principal Full-Stack QA Command Center audit documentation suite. | Part II QA |
