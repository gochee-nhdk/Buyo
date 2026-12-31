# Post-PR #57 user-journey audit, 2026-12-31
Baseline production 03d954aadff8 (main da25cd989f5b03e94391ccab9dbed68534921314). Disposable profiles, synthetic data only.

## Production verification
- Camera UX/toast 4/4 PASS: physical white flash/fill in both themes, square buttons, all wheel rails, centered toast.
- Camera timer/filter, 3/4/6-shot BuyoBooth on desktop, phone portrait and landscape passed; high review tiers 2048/1440, latest selections, saved composite, recovery of interrupted capture, reload.
- Rail geometry at 1280×800, 320×640 and 640×360: complete visible cards, zero center offset and overflow, wheel boundaries, compatible shot-count review.
- 9/9 UI smoke: native theme iris, simulated keyboard viewports, responsive workspace/PO/settings routes, manual PO calculation/persistence.
- Desktop workspace account/link/store creation, editing, link pinning and reload passed; exact leading/trailing spaces in the synthetic password survive reload and the raw account credential remains sealed.
- Frontend, Vercel and Render health HTTP 200; main CI, CodeQL and Vercel success.

## Reproduced defects before patch
- A metadata write spread a decrypted/cache note into saveNote. When unseal returned an empty password for synthetic malformed ciphertext, changing color persisted an empty PIN over the existing sealed record. A concurrent title/body could similarly be overwritten by the earlier full record. Two concurrent pin toggles shared the initial value instead of toggling twice. Fix: raw authoritative metadata-only mutation under per-note serialization and IDB compare/write.
- Delayed appearance response replaced the full UI note, overwriting a newer body. Confirmed by failing store test; rollback likewise restored the entire outdated record. Fix: merge only changed appearance/pin fields, track per-field appearance revisions, preserve other optimistic edits.
- Note deletion incorrectly succeeded after an authoritative read error; the raw record could be removed despite a new concurrent edit. Patch: require authoritative read and compare-and-delete.
- Source review: PIN-change dialog treated length 6 as verified before asynchronous verification completed; modal removal relied on keydown only; callbacks referenced the active note after async work and announced success before persistence. Patch: explicit verification state, pending input barrier, session invalidation, owner-bound callbacks and expected persisted lock/credential, awaited saves.

Local regression: PIN create/change/unlock/remove/reload on desktop and mobile, injected persistence failure and canceled delayed verification; 518 Vitest tests and 29 standalone suites, lint/build and Doctor pass.

Scope: browser emulation and deterministic fault injection, not a guarantee against every defect or a physical-device/Safari certification. Genuine handwriting, actual hardware, external credentialed integrations and large multi-device/backup runs remain separate verification work.
