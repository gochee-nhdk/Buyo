# Security Audit Report (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Standards:** OWASP Top 10, CodeQL 7-Rule Security Invariants, CSP / Permissions-Policy, Secret Hygiene.

## 1. CodeQL 7-Rule Security Verification

| Rule | Check Description | Verification Method | Status |
| :--- | :--- | :--- | :--- |
| 1. Zero ReDoS | No catastrophic backtracking regexes in client/server validators or email list parser | `security-verification.test.ts`, `server/src/lib/http.js` (`SAFE_HOST_HEADER_RE`, `SAFE_TEAM_SLUG_RE`), linear $O(n)$ `parseListItemsFromText` in `server/src/routes/notifications.js` & `client/api/notifications/[action].js` (verified `< 20ms` on 50,000-space payload) | `VERIFIED` |
| 2. Zero Regex HTML Sanitization | DOMPurify (`sanitizeNoteHTML`) used instead of regex stripping | `client/src/lib/sanitizeHtml.ts`, `WritingToolDraftPanel.tsx:43` (`sanitizeNoteHTML` before `dangerouslySetInnerHTML`) | `VERIFIED` |
| 3. Zero `DOMParser` XSS Sinks | Audited all `DOMParser` sites (`QuickNoteWindow.tsx:2614, 2896`) | Both sites parse already-sanitized local note HTML strictly to inspect/update `<img src>` attributes; zero untrusted external HTML injected | `VERIFIED` |
| 4. Strict URL Hostname & Anti-SSRF Allowlist | `validateCustomBaseUrl` + `resolveAllowlistedCustomBaseUrl` (`AI_CUSTOM_ALLOWED_BASE_URLS`) + `fetchAllowedAiEndpoint` (`ALLOWED_ENDPOINT_PATHS`, `redirect: 'error'`) + `evaluateOrigin` + SSRF IP/DNS blocking | `server/src/__tests__/server.test.js` (blocks `127.0.0.1`, `169.254.169.254`, `2130706433`, `0177.0.0.1`, `localhost.`, unallowlisted custom hosts; enforces `redirect: 'error'`) | `VERIFIED` |
| 5. Unbiased CSPRNG | WebCrypto `crypto.getRandomValues` / Node `crypto` | `client/src/services/cryptoService.ts`, `security-verification.test.ts` | `VERIFIED` |
| 6. Strong KDF / Encryption | AES-GCM-256 + AAD + SHA-256 header binding for vault & `.buyobackup` v1.3 | `vault.test.ts`, `backupService.test.ts` | `VERIFIED` |
| 7. Zero Cleartext Secrets | Zero `?key=` URL leaks, zero cleartext secrets in `localStorage` or test fixtures | `npm run doctor:check` (0 `?key=` leaks), `server.test.js` (`key=[REDACTED_KEY]`), `localSecretVault.ts` (`VAULT_V2_PREFIX`) | `VERIFIED` |

## 2. Backend & Transport Security (`server/src/app.js`, `server/src/lib/http.js`)

- **CORS & Origin Enforcement (`VERIFIED`):** `app.js:51-68` enforces strict allowlisted `Origin` on `OPTIONS` and all `POST` requests in hosted mode (`https://buyo-studio.vercel.app`, `https://fm-workspace.vercel.app`, env allowlists); rejects untrusted or missing `Origin` with `403` and structured `security_audit` JSON logs.
- **Payload & Prototype Pollution Protection (`VERIFIED`):** `http.js:1, 28-60` strips `__proto__`, `constructor`, `prototype`; enforces `MAX_JSON_DEPTH = 12`, `MAX_JSON_NODES = 10000`, `1 MB` default body cap (`4 MB` for `/ai/extract-image-text`).
- **Rate Limiting (`VERIFIED` with `ACCEPTED RISK`):** Per-IP token bucket (`http.js:2-4`, `MAX_RATE_LIMIT_KEYS = 2000`) returns `429` with `retryAfterSec`. Note: in-memory map resets on serverless cold start (documented shortcut).
- **Error Handling (`VERIFIED`):** In hosted environments (`app.js:149-155`), internal stack traces and error names are masked behind generic `ServerError`.

## 3. Edge Security Headers (`vercel.json` & `client/vercel.json`)

- **Headers Verified:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-Permitted-Cross-Domain-Policies: none`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `frame-ancestors 'none'`, `upgrade-insecure-requests`.
- **Remediation Completed (`BUG-002`):** Synchronized root `vercel.json` with `client/vercel.json` so `Permissions-Policy` allows `camera=(self), microphone=(self), geolocation=()` and CSP `connect-src` includes Neural OCR model hosts (`huggingface.co`, `hf-mirror.com`, `cdn.jsdelivr.net`). Locked via Guard #21.

## 4. Non-Tested / Blocked Security Checks

- **Dynamic Penetration Testing (DAST) against live production (`https://buyo-studio.vercel.app/`):** `NOT TESTED` (audit policy prohibits touching production systems).
- **External `npm audit` CVE lookup:** `BLOCKED` (offline local sandbox without network access enabled for CLI).
