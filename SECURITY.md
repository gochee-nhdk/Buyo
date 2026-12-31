# Security Policy - Buyo (2026 Standard)

**Buyo** (*Gọn việc trọn nhịp*) operates on a **100% Local-First, Stateless Proxy** architecture: all user data stays in the browser (`IndexedDB` + Web Crypto API), while the Node.js backend (`api/ai/[action].js` and `api/notifications/[action].js` on Vercel, backed by `server/src/app.js` and `server/src/` on Render) acts strictly as a stateless AI and SMTP relay with zero server-side user database.

- **Production Web App:** [https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/)
- **Repository:** `gochee-nhdk/Buyo`

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 2.x     | Yes       |
| < 2.0   | No        |

## Security Controls Implemented (OWASP Top 10:2025 & ASVS 5.0.0)

1. **A01:2025 - Broken Access Control & SSRF Protection**
   - Strict allowlisted `Origin` enforcement on all hosted `POST` endpoints (`server/src/lib/http.js`, invoked by Vercel serverless entrypoints `api/ai/[action].js` and `api/notifications/[action].js` as well as `server/src/index.js`), anchored to `https://buyo-studio.vercel.app`.
   - Full SSRF defense on SMTP relay (`assertSafeSmtpHost` in `server/src/routes/notifications.js`): blocks private/reserved IPv4 & IPv6, octal/hex/decimal/shorthand IP notations, NAT64/6to4/link-local/cloud metadata endpoints, DNS-rebinding via resolved IP pinning, and restricts ports to `{25, 465, 587, 2525}`.
   - Strict anti-SSRF defense on multi-provider AI proxy (`validateCustomBaseUrl`, `resolveAllowlistedCustomBaseUrl`, and `fetchAllowedAiEndpoint` in `server/src/lib/aiProviders.js`, `server/src/lib/aiProtocolClient.js`, and mirrored `client/api/_lib/`): all 27 built-in providers contact hardcoded canonical HTTPS base URLs (including allowlisted regional Global/CN endpoints for Qwen, Moonshot, SiliconFlow, and MiniMax) via static endpoint paths (`ALLOWED_ENDPOINT_PATHS`) with `redirect: 'error'`; `custom` OpenAI-compatible endpoints on the cloud proxy strictly require `https:`, reject loopback, private/reserved IPv4 & IPv6, link-local, cloud metadata (`169.254.169.254`), `.local`, `.internal`, and alternative IP notations, and must match either a built-in canonical provider URL or an operator-configured `AI_CUSTOM_ALLOWED_BASE_URLS` allowlist entry. Local `http://localhost` / `http://127.0.0.1` endpoints (Ollama, LM Studio) are never proxied by cloud servers; production CSP blocks plain HTTP loopback connections. Use a permitted local development context instead.
   - Linear-time $O(n)$ ReDoS-safe checklist/bullet parsing (`parseListItemsFromText` in `server/src/routes/notifications.js` and `client/api/notifications/[action].js`) with zero backtracking regexes and a `20,000`-character input cap.
2. **A02:2025 - Security Misconfiguration**
   - Hardened HTTP headers on both Vercel (`vercel.json` and `client/vercel.json`) and API responses (`server/src/lib/http.js`): `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, strict `Content-Security-Policy` with `object-src 'none'` (allowing ONNX Neural OCR model mirrors `huggingface.co`, `*.hf.co`, `cdn.jsdelivr.net` for one-time local caching), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-Permitted-Cross-Domain-Policies: none`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), bluetooth=(), accelerometer=(), gyroscope=(), magnetometer=(), display-capture=()` on Vercel (and `camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), accelerometer=(), gyroscope=(), magnetometer=(), display-capture=()` on the stateless API server), immutable static caching for `/ocr/ort/(.*)`, and `Cache-Control: no-store` on APIs.
   - Production stack traces and internal error details are suppressed (`isHostedEnvironment()`).
3. **A03:2025 - Software Supply Chain Failures**
   - Locked dependencies (`package-lock.json`), CI secret scanning (Gitleaks 8.30.1, pinned SHA-256 release archive), SCA (`npm audit --audit-level=high`), SAST (`github/codeql-action@v4`), CycloneDX SBOM generation (`sbom-server.cdx.json`, `sbom-client.cdx.json`), and SHA-256 release checksums (`checksums.sha256`).
4. **A04:2025 - Cryptographic Failures**
   - Outbound SMTP enforces `minVersion: 'TLSv1.2'` and `rejectUnauthorized: true`.
   - Local secret vault (`localSecretVault.ts`), PIN/passphrase screen lock (`security-store.ts`), and encrypted `.buyobackup` exports (`cryptoService.ts`, including optional account passwords, multi-provider AI API keys, and Gmail SMTP configuration) use **AES-GCM-256** + **PBKDF2-HMAC-SHA256 (600,000 iterations)** via Web Crypto API (`SubtleCrypto`).
   - Sensitive data (passwords, API keys, SMTP credentials) can **never** be exported unencrypted into `.buyobackup`; automatic folder snapshots always strip raw secrets.
   - Static gate (`scripts/doctor.mjs`) blocks `?key=` URL leaks and hardcoded API key patterns.
5. **A05:2025 - Injection**
   - DOMPurify HTML sanitization (`sanitizeNoteHTML`) enforced at every non-empty `innerHTML` sink, safe DOM API construction (`createElement` / `createElementNS` / `replaceChildren`) eliminating raw HTML string interpolation in note media wrappers, strict URL protocol allowlist (`sanitizeUrl`), `rel="noopener noreferrer"` on all external links, AST-based math evaluator (`safeEvaluateMath` - zero `eval()` / `new Function()`), prototype-pollution stripping (`__proto__`, `constructor`, `prototype`), JSON nesting/node caps (`MAX_JSON_DEPTH=12`, `MAX_JSON_NODES=10000`), Zod schema validation, strict audio MIME allowlisting on `/api/ai/transcribe-audio`, and CRLF header-injection blocking.
6. **A06:2025 & A07:2025 - Rate Limiting & Brute-Force Protection**
   - Per-IP sliding rate limits on AI (`api/ai/[action].js` -> `server/src/routes/ai.js`) and SMTP (`api/notifications/[action].js` -> `server/src/routes/notifications.js`) endpoints with proxy-safe IP resolution (`getClientIp`).
   - Local PIN lock enforces timing-safe comparison and exponential lockout (15s -> 30s -> 1m -> 5m -> 15m) with recovery key and full local wipe (`wipeAndResetAllLocalData`).
7. **A08:2025 - Software & Data Integrity**
   - Deterministic SHA-256 checksums on `.buyobackup` archives and GitHub release artifacts, with backward-compatible verification for legacy `.fmbackup` files.
8. **A09:2025 - Security Logging & Monitoring**
   - Structured JSON security audit logs (`logSecurityEvent`) with automatic multi-provider secret redaction (`redactLogSecrets` & `redactSecrets`, redacting `AIza`, `AQ.`, `sk-`, `xai-`, `gsk_`, `pplx-`, `fw_`, `tgp_v1_`, `csk-`, `nvapi-`, `hf_`, `ghp_`, `github_pat_`, and Zhipu dot-format tokens) for `auth.origin_denied`, `ratelimit.exceeded`, `ssrf.smtp_blocked`, and `server.unhandled_error`, without logging PII, passwords, audio payloads, email bodies, or API keys.
9. **A10:2025 - Mishandling of Exceptional Conditions**
   - Fail-closed origin, SSRF, MIME validation, and decryption checks with generic user-facing error messages in production.

## Hardware Permissions & Media Privacy Disclosures

- **Camera (`getUserMedia` / native camera capture):** Photos captured via **"Chụp hình"** in Quick Note are processed and stored **100% locally in IndexedDB** (`attachments` store) on the user's device and are **never** uploaded to Buyo servers. Fullscreen viewfinder grid and white screen surround are preview-only and do not change hardware display brightness; torch/still flash is capability-gated and active only by user choice. Capture is bounded to 10 MP / 3839 px per edge / 15 MB in the enhanced modal, with automatic, bounded local luminance sharpening up to 4.2 MP, retaining eligible higher-resolution originals; no external image enhancement or synthetic detail. Device camera fallback preserves original Note identity.
- **Microphone (`Web Speech API` & `MediaRecorder`, `Permissions-Policy: microphone=(self)`):**
  - **Live browser dictation mode** runs via the browser's built-in Web Speech API (`maxAlternatives = 1`); processing may use a browser/platform speech service, so it is not guaranteed to be offline.
  - **AI transcription mode (Talk-to-Text, 64 kbps)** reads active audio-capable credentials from the AES-256-GCM encrypted key pool, filters pure-silence clips locally, and transmits recorded audio statelessly over HTTPS to `POST /api/ai/transcribe-audio` (`api/ai/[action].js` <-> `server/src/routes/ai.js`) and forwards it directly to the user's active audio-capable AI provider (**Groq `whisper-large-v3-turbo`**, **OpenAI `gpt-4o-mini-transcribe` / `whisper-1`**, or **Google Gemini Flash**) with **zero server-side audio storage, caching, or logging**. After a failed request the client may retain the bounded recording in RAM for up to five minutes for an explicit retry; discard, note change/lock/close or expiry clears it, and ambiguous provider outcomes are never replayed automatically.
- Camera and microphone requests are session-scoped: close/cancel releases active or late-granted streams; changing the Note or locking it invalidates pending dictation. Explicit AI Stop finalizes one clip (up to five minutes and a bounded request size); Cancel prevents new uploads and disregards obsolete results. Cancellation cannot retract audio already sent to a provider. Camera confirmation retains the preview until local persistence succeeds.
- Users can grant or revoke Camera and Microphone permissions at any time in browser site settings.

## Stateless SMTP Dispatch & Multi-Provider AI Proxy Scope

- **Smart Apple Mail SMTP Relay (`api/notifications/[action].js` <-> `server/src/routes/notifications.js`):** Supports 7 canonical structured notification templates (`overdue`, `due_soon`, `digest`, `note`, `po_alert`, `security_backup`, `test_smtp`, with backward-compatible legacy aliases), optionally carrying the assigned PO project folder name. Dispatch is 100% stateless over TLS using the user's configured SMTP credentials with **zero persistent storage of SMTP credentials or email body content** on backend servers.
- **Image annotation entry:** The empty text hint, focus frame and handles are presentation only. They stay outside the editable document and are not part of exported image content; typed annotations remain local.
- **Local OCR (`Tesseract.js` WASM; conditional `onnxruntime-web`):** Live Text uses Vietnamese + English recognition locally and progressively merges light/dark passes and bounded weak-region rescans (up to three dark UI regions and six faint, bright UI tiles, and up to 32 isolated Latin-script short word regions reread via two local image variants; diacritic-only consensus with matching geometry, no numeric substitutions, entirely local); incomplete quality scans are not persisted as final results. OCR telephone actions require explicit context and confidence; arbitrary numeric identifiers do not become call links; supported native `TextDetector` results are previews. Self-hosted ONNX Runtime WASM (`/ocr/ort/`) and model cache `buyo-neural-ocr-models-v2` remain available only when the model/dictionary capability checks pass. Dictionary validation precedes runtime startup; the four-byte range diagnostic cannot replace the complete WASM in CacheStorage. Only the standard SIMD and JSEP runtime pairs used by the current entry point are shipped. The v22 OCR cache is content-bound to the image. Background scans never send the image or OCR text to AI providers. An explicit **Gửi ảnh đến AI** action forwards the selected image via the configured provider for approximate supplementary boxes, which do not replace the local cache. **Gửi chữ sửa dấu** sends only uncertain text lines to `/api/ai/refine-ocr-lines`, not image bytes; code and numeric changes are rejected.
- **Universal Multi-Provider AI Relay (`api/ai/[action].js` <-> `server/src/routes/ai.js`):** Handles `/api/ai/discover-key` (provider-scoped `GET /models` discovery; ambiguous/unknown keys require explicit provider selection before credential transmission; same-provider regional discovery only, HTTP `402`/`429` balance/quota classification, OpenRouter `/auth/key` auth verification, and restricted-scope `403`/`404` fallback model auth proof), `/api/ai/verify-key`, `/api/ai/extract-image-text`, `/api/ai/refine-ocr-lines`, `/api/ai/writing-tool`, `/api/ai/transcribe-audio`, and `/api/ai/chat` across 27 canonical built-in providers (`gemini`, `anthropic`, and `openai-compatible` protocols with allowlisted regional endpoints) plus HTTPS-validated `custom` endpoints with zero server-side key, model-list, or payload retention.

## Data Privacy & Vietnam Compliance (Law 91/2025/QH15 & Law 60/2024/QH15)

- **Data Minimization & Local-First:** Zero user account database and zero server-side PII storage. Active workspace IndexedDB (`BUYO_WORKSPACE_DB`, schema v10, with backward-compatible migration from legacy `FM_WORKSPACE_DB`) stores all 9 active object stores locally: `links`, `accounts`, `stores`, `activities`, `notes`, `attachments`, `purchase_orders`, `po_files`, and `po_folders` (Thư mục Dự án PO).
- **Right to Erasure:** `dataService.clearAllData()` purges the main workspace IndexedDB (including all 9 stores: `links`, `accounts`, `stores`, `activities`, `notes`, `attachments`, `purchase_orders`, `po_files`, and `po_folders`), note cache, Live Text OCR cache (`buyo_live_text_cache` / legacy `fm_live_text_cache`), and automatic local snapshots (`BUYO_AUTO_SNAPSHOTS_DB` / legacy `FM_AUTO_SNAPSHOTS_DB`).
- **3-2-1 Backup Guidance:** Users can export AES-256-GCM encrypted `.buyobackup` archives covering all 9 stores including `po_folders` (plus optional API Keys & SMTP settings for seamless device/domain migration) alongside automatic local folder mirroring and IndexedDB snapshots.

## Secret scanning policy

- All CI triggers use the same full Git history scan with upstream Gitleaks detection rules. The executable is version-pinned and checked against the release SHA-256 digest before use.
- `.gitleaksignore` permits only individually reviewed historical false positives identified by full commit, path, rule, and line. A new commit at the same path and line is not exempt. No repository-specific path-wide, commit-wide, or regex allowlists are used; inline suppression comments are not honored.
- CI runs isolated synthetic controls to verify clean code passes, a new credential-shaped value fails, and a historical fingerprint cannot suppress a new commit. Scan reports redact detected values; a scan or policy-control failure blocks the remaining gates.
- Do not add exceptions for uncertain credentials. If genuine exposure is confirmed, revoke or rotate the credential first, investigate impact, and coordinate history remediation if necessary. Never validate a suspected credential against its provider without authorization.

## Transport reliability and live health

- The public read-only `/api/health` Vercel endpoint and the Render `/health` endpoint return service identity and readiness without exposing credentials, user content or configuration. CI validates both APIs and the frontend, failing on an invalid response instead of silently skipping missing variables.
- The CI dependency install uses the committed lockfiles. The release archive is generated from committed sources and verified build artifacts, excludes local environment and dependency folders, validates its ZIP structure, and includes checksums and SBOMs.
- The client HTTP transport does not automatically replay non-idempotent AI or email POST requests after ambiguous network errors. A confirmed missing application route is distinct from an upstream provider error.
- SMTP alternate-port delivery is restricted to confirmed pre-delivery connection errors. On ambiguous delivery, the user is asked to inspect Sent mail before retrying. Nodemailer prevents URL/file access for SMTP message content. Credential-bearing HTTP errors are not dumped into the production console.

## Reporting a Vulnerability

Please do not open a public GitHub issue for security vulnerabilities. Report privately via the repository's **Security -> Advisories** tab on GitHub or directly to the repository owner.

### Backup restoration failure handling

The application checks available storage as an advisory preflight, waits for IndexedDB transaction outcomes, avoids unnecessary full rewrites after an aborted transaction and distinguishes recovery failures from verified recovery. Backup settings and credentials are opt-in on import; retain the original encrypted backup until restoration and integrity checks succeed.

Reminder email delivery is tracked separately from reminder completion; unknown delivery outcomes must not trigger automatic replay. App-shell cache updates retain the active/previous build and exclude large OCR model binaries from startup precaching. The continuously rotating update-toast icon is local presentation only; it does not trigger a reload or transmit data.

### Note attachment identity and local preview
The local Office preview dispatcher uses the same format recognition as the validation engine; no macro or document-embedded code is executed. Preview and workbook-worker caches are keyed by complete content digest (or unique in-memory buffer identity when Web Crypto is absent), not filename plus length or a partial digest. Inline raster image occurrences carry independent IDs; undecodable or unsafe vector content remains downloadable original-only. Document-card removal must not directly delete shared content-addressed blobs. Older corrupted content cannot be reconstructed from unrelated attachments.

**Định tuyến khóa Google:** Tiền tố AQ không xác định dịch vụ Vertex. Buyo ưu tiên Gemini Developer API và chỉ thử endpoint Vertex đã cho phép sau từ chối xác thực/cấp quyền hoặc lỗi model rõ ràng; tuyệt đối không chuyển endpoint để gửi lại khi kết quả chưa xác định hoặc quota bị giới hạn. Khóa không được đưa vào URL.

**UI motion:** Spring geometry, tab scrolling and collapsible transitions remain entirely device-local; these changes add no storage, permission, telemetry or network request.

**PO column filtering:** Search terms, date range, series chips, sorting and note-presence filters run locally. PO filter typography, borderless selected-chip tint and shared leading sidebar disclosure controls only change the local presentation. Notes quick search and smart filters operate in memory; locked note bodies, attachment names, tags and reminder metadata are excluded until unlocked, and protected note bodies are never cached in the search index. Theme feedback uses an inert-to-pointer decorative layer instead of a full-document snapshot; it and note mode switches do not add a network request or permission. Resetting a PO column filter changes view state only, with no deletion, record write, new network request, or permission.

**Excel Note privacy and integrity:** A PIN-protected Note/To-do exports a masked body/checklist, blank tags and reminder timestamp. The title remains visible as in the note list. A spreadsheet update cannot change PIN-protected records, overwrite ambiguous same-title records or flatten rich media/formatting and checklist reminder bindings. Masked placeholders and overlong cells are not imported as real notes. Revision and lock checks for updated notes occur within the same IndexedDB readwrite transaction as all sheet writes; concurrent note changes abort the import before any sheet commits. Excel remains a plain-text interchange format; full-fidelity backups require .buyobackup.

**Startup integrity:** The legacy note-compartment migration never splits a PIN-protected note into an unprotected record. PO list hydration shares concurrent reads and refreshes again after a committed change; viewing a legacy PO number normalizes it in memory, without mutating a potentially newer persisted record. Opportunistic imports occur only during actual idle time and do not expose data or add permissions.
