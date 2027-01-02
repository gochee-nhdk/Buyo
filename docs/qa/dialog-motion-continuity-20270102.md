# QA 2027-01-02 — dialog ownership and interrupted morphs

Runtime tree `bb2aacb8f518b4eb1f811b6021d697a2cc40e2e6`, based on PR #67 tree `2040cd663a76545b41dfe173148d13981f6e08bb`. All browser tests use isolated synthetic data, loopback only, and block external services. Chromium 158 / Node 24.24.0 (CI uses Node 26).

## Reproduction and root causes
- PO manual form date picker, 1280×800: dialog visibly mounted but keyboard focus remained on the trigger because the shared hook ran before the anchored portal existed. Mobile sheet passed the original case. Shared hook now reconciles focus when the actual panel mounts and separates the opener lifecycle from changes in scroll locking; no arbitrary delays or per-frame polling.
- Note attachment text preview: interrupting an in-flight fullscreen morph with an opposite keyboard activation started from the old target rectangle, not the visible position. At a controlled 20ms WAAPI interruption the maximum geometry discontinuity was 274.032px. The separate Writing Tools draft morph used the same faulty pattern; actual local offline summary interaction reproduced 68.345px. Both now use `readInterruptedFlipRect` to reconstruct visual geometry from the previous source/destination and actual effect-eased progress before cancellation. No motion removal or arbitrary delay.

## Reproducible evidence
Run full project lint, tests, build, Doctor. Start the built client preview at `127.0.0.1:4196`, then run `node scripts/dialog-focus-browser.mjs`, `node scripts/file-preview-motion-browser.mjs`, `node scripts/writing-draft-motion-browser.mjs`. CI invokes all three. `CHROMIUM_EXECUTABLE_PATH` can select a compatible local browser.
- Dialog: desktop 1280×800 and mobile touch simulation 390×844; 2/2 PASS initial focus, keyboard reopen, Tab/Shift+Tab, Escape restoration and PO create-to-detail handoff.
- Preview: both reversal directions desktop and touch; maximum error 0.2961px, first desktop reproduction 0.2128px. Reduced-motion desktop PASS; repeated real keyboard actions and animation cleanup PASS. Tests freeze only the animation clock at 20ms for controlled measurement, not the app's state or focus. They also exercise actual rapid keyboard toggling without intervention.
- Writing Tools: real note selection and offline summary, 68.345px → 0.4399px, discard leaves original text intact, no external providers called; no claim of paid AI quality or latency.
- No frame-rate, thermal, physical camera or native Safari claim. The metric is starting-geometry continuity, not wall-clock frame time. Apple HIG Motion and Focus/Selection plus W3C APG modal keyboard behavior guide these checks.
- Preserve prior failed baseline logs and corrected test output. No production mutation, no automatic merge.

## Final integrated run
549/549 Vitest (58 files), 29/29 standalone, 11/11 root and backend adversarial checks, lint, build and Doctor PASS. Startup JS+CSS 320.75 KiB gzip, 21 assets (<330 KiB). Nine browser smoke journeys plus sidebar regression PASS; all five selected browser suites (dialog, file preview, Writing Tools, Notes/Camera overlay, sidebar) PASS in the final serial run. Earlier focus-only candidate also passed six accessibility profiles and two complete PO tracking workflows. These are bounded verified scopes, not public-release certification.
