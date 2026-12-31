# Credential mode recovery — 2027-01-01 (ICT)

## Reproduction and cause
A PIN-to-passphrase change commits the new credential wrapper in IndexedDB before
updating Zustand's localStorage settings. If interrupted between these commits,
startup sees the old enabled PIN flag and previously skipped reconciliation.
The six-digit input cannot accept the committed passphrase. The reverse
transition can leave the wrong screen as well.

A browser-backed synthetic fixture committed the new wrapper without the UI
state update. On the previous source the reported UI was `pin`, while the
wrapper was `passphrase`. The regression failed before attempting unlock.

## Fix and verification
On startup a committed wrapper determines the credential mode even when the
lock is already enabled. Stale PIN verifier metadata is discarded when the
mode changes; the cryptographic unwrap remains the authority. The lock screen
resets the input and focuses the correct control when the recovered mode changes.

`scripts/vault-mode-recovery-browser.mjs` reproduces both commit boundaries
against a loopback Vite dev server. Both directions unlock using the new
credential and recover the original encrypted synthetic setting. The existing
vault integrity browser suite passed again, as did lint, 29 standalone suites,
519 Vitest cases, build, and Doctor (316.87 KiB gzip initial JS/CSS, under budget).
The script is run in CI alongside the existing vault integrity browser suite.

PR #59 deployment verification on isolated production browser profiles:
desktop/mobile ordinary note PIN, CRUD, system PIN and exact stored account
credential roundtrip passed; desktop's second open tab prevented key rotation.
Production frontend, Vercel and Render health endpoints returned HTTP 200.
These tests do not establish physical-device FPS, camera or encrypted user
backup behavior.
