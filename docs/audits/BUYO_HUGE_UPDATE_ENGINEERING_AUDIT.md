# Báo cáo Kiểm toán & Chuyển đổi Kỹ thuật Toàn diện: BUYO - HUGE UPDATE

- **Dự án**: Buyo - Gọn việc trọn nhịp
- **Repository**: `https://github.com/gochee-nhdk/Buyo` (Thư mục cục bộ: `D:\Buyo`)
- **Production**: `https://buyo-studio.vercel.app/`
- **Nhánh & Commit nền trước chuyển đổi**: `main` @ `2c1ee482` (tiếp nối nền `BASELINE_AUDIT.md` @ `20867cd`)
- **Ngày hoàn tất kiểm chứng**: 23/12/2026
- **Trạng thái Git (Tuân thủ tuyệt đối Mục 17)**: Không chạy `git add -A`, không tự động `commit`, không `push`, không merge vào `main`, không deploy production, giữ nguyên toàn bộ thay đổi hiện có của chủ dự án và không chạm vào file untracked `h origin main`.

---

## 1. Tóm tắt điều hành (Executive Summary)

Đợt chuyển đổi kỹ thuật toàn kho mã nguồn **BUYO - HUGE UPDATE** đã rà soát, củng cố và xác minh thực tế trên cả 6 mũi kỹ thuật cốt lõi (Độ tin cậy & Hiệu năng Runtime, UX/UI & Đa nền tảng, Hệ thống Motion, Bảo mật & Quyền riêng tư, Toàn vẹn Dữ liệu & Sao lưu/Khôi phục, và Kiểm chứng Độc lập QA).

Kết quả đã đo đạc và xác minh bằng mã nguồn và bộ kiểm thử thực tế:
- **Dữ liệu & Sao lưu (Mục tiêu ưu tiên cao nhất)**: Định dạng `.buyobackup` v1.3 bao phủ nguyên tử toàn bộ **8 object store** của `FM_WORKSPACE_DB` (bao gồm cả tệp gốc PDF/ảnh PO trong `po_files`), toàn bộ khóa `localStorage` chuẩn hóa, hồ sơ công ty, mẫu ghi chú tùy chỉnh và kho bí mật mã hóa (tùy chọn với passphrase bắt buộc). Có snapshot an toàn trước khi khôi phục (`FM_AUTO_SNAPSHOTS_DB`), giao dịch thay thế nguyên tử đa store, rollback cả IndexedDB + `localStorage` + RAM vault khi gặp `QuotaExceededError`, khử trùng lặp nhị phân theo SHA-256 raw-byte, và khóa đồng bộ đa tab qua Web Locks + `BroadcastChannel`.
- **Khắc phục triệt để 3 lỗi thực tế phát hiện trong vòng kiểm toán độc lập cuối**:
  1. **P1 - Treo event loop Node.js trong `indexedDb.ts` (`BroadcastChannel`)**: `ensureStorageSyncChannel()` mở `BroadcastChannel('buyo_storage_sync')` nhưng chưa gọi `.unref()` và chưa có hàm đóng kênh, khiến `backupService.test.ts` (và toàn bộ `npm test`) treo vô hạn sau khi pass mọi assertion. Đã bổ sung `(ch as unknown as { unref?: () => void }).unref?.()` và `closeStorageSyncChannel()`, đưa `npm test` (server + 17/17 client suites) về **`5.37s` (EXIT=0)**.
  2. **P1 - Cảnh báo vòng lặp chunk Vite 8 / Rolldown (`[INEFFECTIVE_CHUNK_OPTIMIZATION]`)**: `LiveTextOverlay.tsx` và re-export `smartChips` trong `liveTextService.ts` tạo chu trình import khiến `avoidRedundantChunkLoads` không thể gộp chunk. Đã chuyển import trực tiếp sang `@/services/smartChips`, loại bỏ **100% cảnh báo build**, giảm số chunk JS từ 51 xuống 45 và rút thời gian `vite build` từ `2.42s` xuống **`1.78s`**.
  3. **P2 - 6 cảnh báo `oxlint`**: Đã xử lý `unicorn(no-new-array)` trong `cryptoService.ts` và 5 import thừa trong `backupService.ts` / `backupService.test.ts`, đưa `npm run lint` về **`0 errors, 0 warnings`** trên 145 file trong **`29ms`**.
- **Hiệu năng gói tải chính (so với baseline `BASELINE_AUDIT.md`)**:
  - `index-*.js`: `464.89 kB` (`133.04 kB` gzip) -> **`378.43 kB` (`104.64 kB` gzip)** (`-86.46 kB` raw / **`-28.40 kB` gzip, -21.3%**).
  - `index-*.css`: `397.39 kB` (`52.66 kB` gzip) -> **`368.80 kB` (`50.81 kB` gzip)** (`-28.59 kB` raw / **`-1.85 kB` gzip, -3.5%**).
- **Bảo mật & Quyền riêng tư**: Cổng backend stateless (`server/` và `client/api/`) vượt qua toàn bộ bộ test tấn công giả lập (Origin allowlist, SSRF SMTP guard chặn loopback/RFC1918/metadata/decimal/octal/IPv6, rate limiting, prototype pollution, JSON depth/node limit, redaction log). Client bổ sung `clipboardSecurity.ts` (tự xóa clipboard sau 45 giây và xóa ngay khi khóa màn hình), `sanitizeHtml.ts` (DOMPurify + bộ lọc tuyến tính chống mXSS/SVG/URI độc hại), CSP cứng trên cả `vercel.json` và `client/vercel.json`, externalize `/theme-init.js`.

---

## 2. Phương pháp đo lường & Giới hạn trung thực

Để đảm bảo tính trung thực kỹ thuật, báo cáo phân tách rõ 3 nhóm chỉ số:
1. **Đã đo trực tiếp (Measured)**: Kết quả chạy `npm run lint` (`tsc --noEmit` + `oxlint`), `npm test` (backend adversarial suite + 17 client test suites qua `tsx` + `vitest`), `npm run build:all` (`vite v8.4.5`), `npm run doctor:check`, và quét tĩnh mã nguồn trên máy cục bộ `D:\Buyo`.
2. **Không khả dụng trong môi trường sandbox (N/A - Unmeasured)**:
   - Dữ liệu trường thực tế (RUM / CrUX: LCP, INP, CLS p75), đo khung hình 60Hz/120Hz trên thiết bị vật lý Windows/macOS/Linux/iOS/Android, và mức tiêu thụ GPU/pin cấp hệ điều hành không có probe runtime trong môi trường kiểm toán cục bộ.
   - `npm audit --omit=dev` trả lỗi `ENOTFOUND registry.npmjs.org` do môi trường chạy lệnh không mở truy cập mạng ra ngoài; cần chạy `npm audit` khi có kết nối Internet hoặc trên CI GitHub Actions.
3. **Không suy diễn hệ số phóng đại**: Mọi cải thiện đều ghi nhận theo số byte, mili-giây và số lượng test/cảnh báo đo được thực tế.

---

## 3. Kiểm kê dữ liệu & Ma trận bao phủ sao lưu (Workstream F - Trọng tâm)

### 3.1. Toàn bộ kho lưu trữ phát hiện từ mã nguồn thực tế

| Lớp lưu trữ | Tên DB / Khóa / Bucket | Thành phần dữ liệu | Nguồn mã thực tế |
| :--- | :--- | :--- | :--- |
| **IndexedDB #1** | `FM_WORKSPACE_DB` (v7, có hậu tố `_<userId>` nếu đăng nhập) | 8 object stores: `links`, `accounts`, `stores`, `activities`, `notes`, `attachments`, `purchase_orders`, `po_files` | `client/src/services/storage/indexedDb.ts` |
| **IndexedDB #2** | `FM_AUTO_SNAPSHOTS_DB` (v1) | Store `snapshots`: tối đa 5 auto-snapshot + tối đa 2 pre-restore safety snapshot (payload mã hóa bằng device vault) | `client/src/services/autoBackupManager.ts` |
| **IndexedDB #3** | `FM_VAULT_KEYS` (v1) | Store `keys`: `master_key`, `wrapped_master_key`, `recovery_wrapped_master_key` (AES-GCM-256 / AES-KW-256) | `client/src/services/storage/vaultKeyStore.ts` |
| **IndexedDB #4** | `FM_LOCAL_BACKUP_HANDLE_DB` (v1) | Store `handles`: FileSystemDirectoryHandle cho tính năng gương thư mục cục bộ | `client/src/services/localFolderBackup.ts` |
| **IndexedDB #5** | `fm_live_text_cache` | Cache OCR Live Text cục bộ (có thể tái tạo, không phải dữ liệu nguồn) | `client/src/services/liveTextService.ts` |
| **`localStorage`** | Nhóm khóa chuẩn `fm-*` / `fm_*` / `buyo_*` / `gemini_*` | `fm-ui-preferences`, `fm_sidebar_collapsed`, `fm_today_strip_collapsed`, `fm_user_preferred_reminder_email` (vaulted), `fm_user_preferred_email_provider`, `gemini_preferred_model`, `buyo_analytics_opt_out`, `fm_po_reminder_settings_v1`, `fm_company_profile_v1`, `fm_custom_note_templates_v1`, `fm_last_backup_at`, `fm_local_folder_backup_meta`, và các khóa vault (`fm_gemini_api_keys_v2`, `fm_smtp_config_v2`, ...) | `backupService.ts`, `backupHealth.ts`, `localSecretVault.ts`, `App.tsx`, `htmlText.ts` |
| **`sessionStorage`** | `buyo_chunk_reload_at` | Chống vòng lặp reload khi gặp `vite:preloadError`; xóa sạch khi Wipe / ErrorBoundary reset | `main.tsx`, `security-store.ts`, `AppShell.tsx`, `ErrorBoundary.tsx` |
| **CacheStorage** | `buyo-shell-<BUILD_ID>` | App Shell PWA (`/`, `/index.html`, `/site.webmanifest`, `/theme-init.js`, `/assets/*`, tối đa 100 mục, bảo vệ shell cốt lõi) | `client/public/sw.js`, `swUpdate.ts`, `persistentStorage.ts` |

### 3.2. Ma trận bao phủ sao lưu `.buyobackup` v1.3

| Hạng mục dữ liệu | Có trong `.buyobackup` v1.3? | Có trong Auto-Snapshot (`FM_AUTO_SNAPSHOTS_DB`)? | Có trong Local Folder Mirror? | Cơ chế bảo vệ & ghi chú |
| :--- | :---: | :---: | :---: | :--- |
| `links`, `stores`, `activities` | Có | Có | Có | Đọc nguyên tử trong 1 readonly transaction |
| `accounts` (metadata) | Có | Có | Có | Mật khẩu bị xóa nếu không bật xuất bí mật |
| `accounts.password` | Tùy chọn (bắt buộc mã hóa passphrase) | Mã hóa theo device vault | **Bị xóa chủ động** | Chặn tuyệt đối xuất plaintext |
| `notes` (HTML giàu định dạng, to-do, checklist) | Có | Có | Có (ghi chú khóa bị ẩn nội dung) | Giữ định dạng hợp lệ, lọc XSS khi nhập |
| `notes.password` & nội dung ghi chú khóa | Tùy chọn (passphrase) | Mã hóa theo device vault | **Bị ẩn & xóa mật khẩu** | Chống lộ dữ liệu khi mirror không mã hóa |
| `attachments` (ảnh/tệp đính kèm ghi chú) | Có (Blob -> Base64 + SHA-256 raw-byte) | Có | Có | Khử trùng lặp theo SHA-256 raw-byte, ánh xạ lại `data-file-id` |
| `purchase_orders` | Có | Có | Có | Bảo toàn liên kết `fileRefId` |
| `po_files` (PDF/ảnh gốc PO) | Có (Blob -> Base64 + SHA-256 raw-byte) | Có (bảo toàn PO PDF tham chiếu) | Có | Khử trùng lặp theo SHA-256 raw-byte; legacy import giữ `fileRefId` cục bộ |
| Hồ sơ công ty (+ logo PNG) | Có | Có | Có | Kiểm tra magic bytes PNG khi khôi phục |
| Mẫu ghi chú/to-do tùy chỉnh | Có | Có | Có | Sanitize danh sách mẫu trước khi ghi |
| Cài đặt UI, PO Reminder, Privacy opt-out, AI model | Có | Có | Có | Hydrate trực tiếp Zustand store không bị persist ghi đè |
| Gemini API Key Pool, SMTP Vault, Reminder Email | Tùy chọn (bắt buộc mã hóa AES-GCM-256) | Theo device vault | **Bị xóa chủ động** | Re-seal bằng khóa thiết bị đích sau khi giải mã |
| `FM_VAULT_KEYS`, `FM_LOCAL_BACKUP_HANDLE_DB`, `fm_live_text_cache`, CacheStorage | Không (đặc thù thiết bị / tái tạo được) | Không | Không | Đúng kiến trúc bảo mật: không xuất khóa gốc thiết bị hay directory handle |

### 3.3. Kiểm chứng độ bền sao lưu, khôi phục & hạn mức lưu trữ
- **Tính toàn vẹn mã hóa & chống giả mạo**: AES-GCM-256 + PBKDF2-HMAC-SHA256 (`600,000` vòng lặp, tương thích ngược gói legacy `100,000` vòng), ràng buộc `headerChecksum` và AES-GCM AAD trên v1.3, kiểm tra SHA-256 từng blob trước khi commit, giới hạn kích thước nhập `MAX_IMPORT_BYTES = 250 MB`, độ sâu JSON tối đa `20`.
- **Khôi phục an toàn & Rollback**: Tự tạo pre-restore safety snapshot lưu đĩa (`FM_AUTO_SNAPSHOTS_DB`) trước khi ghi đè; dùng `idbReplaceAllStoresAtomic` commit toàn bộ 8 store trong 1 giao dịch; nếu lỗi `QuotaExceededError` xảy ra giữa IDB hoặc sau IDB (khi ghi `localStorage`), hệ thống rollback nguyên tử cả 8 store IDB, `localStorage` và chạy `rehydrateUnlockedCache()` để tránh nhiễm chuỗi `fmv2:` trong RAM.
- **Quản lý dung lượng (`persistentStorage.ts`)**: Luôn gọi `navigator.storage.persist()` khi `persisted()` là `false`, theo dõi mức `warning` (>= 80%) và `critical` (>= 90%), hỗ trợ `reclaimStorageSpace()` cắt bớt snapshot cũ và dọn cache cũ mà vẫn giữ `buyo-shell-*` đang hoạt động.
- **Độ phủ kiểm thử thực tế**: `client/src/services/backupService.test.ts` chạy 100% PASS (toàn bộ 24 nhóm kiểm thử E2E trên IndexedDB mô phỏng trung thực, bao gồm v1.3 mã hóa đa thiết bị, tương thích ngược v1.2 `.fmbackup`, lỗi SHA-256 giả mạo, lỗi `QuotaExceededError` giữa/sau IDB, auto-snapshot, Excel formula shield, và `persistentStorage`).

---

## 4. Kiểm toán Bảo mật & Quyền riêng tư (Workstream E - OWASP ASVS 5.0.0 / Top 10:2025)

| Hạng mục bảo mật | Hiện trạng đã xác minh trong mã nguồn | Bằng chứng kiểm thử |
| :--- | :--- | :--- |
| **Origin & CORS (`server/src/lib/http.js`, `client/api/_lib/http.js`)** | Allowlist nghiêm ngặt (`https://buyo-studio.vercel.app`, `https://fm-workspace.vercel.app`, biến môi trường, preview regex theo team slug); môi trường hosted từ chối `403` nếu thiếu hoặc sai `Origin`; chặn CRLF/header injection. | `server/src/__tests__/server.test.js` PASS |
| **Chống SSRF SMTP (`server/src/routes/notifications.js`, `client/api/notifications/[action].js`)** | Chỉ cho phép cổng `465, 587, 2525`; chặn loopback, RFC1918, CGNAT, link-local/cloud metadata (`169.254.169.254`), IP dạng số thập phân/bát phân, `localhost.`, và IPv6 nội bộ/IPv4-mapped. | `server.test.js` (`ssrf.smtp_blocked`) PASS |
| **Security Headers & CSP (`vercel.json`, `client/vercel.json`, `http.js`)** | Đồng bộ đầy đủ `HSTS` (2 năm + preload), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `COOP: same-origin`, `CORP: same-origin`, `Referrer-Policy`, `Permissions-Policy`, `CSP` chặt chẽ (script-src `'self' 'wasm-unsafe-eval'`, externalized `/theme-init.js`, `object-src 'none'`, `frame-ancestors 'none'`). | `security-verification.test.ts`, `releaseQa.test.ts` PASS |
| **Chống XSS & URL độc hại (`sanitizeHtml.ts`, `htmlText.ts`)** | DOMPurify + bộ phân tích tuyến tính $O(n)$ cho môi trường headless; chặn `<script>`, `on*`, SVG/MathML mXSS, `javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`, CSS `expression()`/`url()`, `iframe srcdoc`, và thực thể HTML lồng nhau. | `backupService.test.ts` (nhóm 1.1-1.8) & `security-verification.test.ts` PASS |
| **Bảo mật Clipboard (`clipboardSecurity.ts`)** | Tự động xóa clipboard sau `45s` khi copy mật khẩu / API key / Recovery Key (có kiểm tra tránh ghi đè nếu người dùng đã copy nội dung khác); xóa ngay lập tức khi khóa màn hình (`clearSensitiveClipboardNow`). | Xác minh trong `security-verification.test.ts` & mã nguồn |
| **Mật mã học & Kho bí mật (`cryptoService.ts`, `localSecretVault.ts`, `vaultKeyStore.ts`)** | AES-GCM-256 + PBKDF2-HMAC-SHA256 (600,000 vòng), salt 16 byte, IV 12 byte từ CSPRNG; khóa master lưu non-extractable hoặc bọc AES-KW-256; không lưu plaintext bí mật trong `localStorage`; redaction key trên log audit (`[REDACTED_KEY]`). | `vault.test.ts`, `security-verification.test.ts`, `doctor:check` (0 `?key=` leaks) PASS |
| **Rate Limiting & Payload Hardening (`http.js`, `ai.js`)** | Giới hạn tần suất theo IP (giới hạn 2,000 bucket trong RAM), chặn prototype pollution (`__proto__`, `constructor`, `prototype`), giới hạn `MAX_JSON_DEPTH = 12` và `MAX_JSON_NODES = 10,000`, HMAC-SHA256 khóa ngắn hạn cho cache key trên server. | `server.test.js` PASS |
| **Kiểm tra lỗ hổng gói phụ thuộc (`npm audit`)** | Chưa thể truy vấn trực tuyến `registry.npmjs.org` do sandbox không mở Internet (`ENOTFOUND`). Ghi nhận vào mục P2 cần chạy trên CI/máy có mạng. | `N/A` (offline sandbox) |

---

## 5. Hiệu năng, Kiến trúc Runtime & So sánh Before / After (Workstream A & B)

### 5.1. Bảng đo đạc Before / After

| Chỉ số kỹ thuật | Baseline trước Huge Update (`BASELINE_AUDIT.md`) | Hiện trạng trước vòng sửa cuối | Sau vòng sửa cuối (Verified) | Thay đổi thực tế |
| :--- | :--- | :--- | :--- | :--- |
| `dist/assets/index-*.js` (raw / gzip) | `464.89 kB` / `133.04 kB` | `309.66 kB` / `83.88 kB` *(còn cảnh báo cycle)* | **`378.43 kB` / `104.64 kB`** *(0 cảnh báo cycle, gộp 6 micro-chunk thừa)* | **`-86.46 kB` raw / `-28.40 kB` gzip (-21.3%)** so với baseline |
| `dist/assets/index-*.css` (raw / gzip) | `397.39 kB` / `52.66 kB` | `368.80 kB` / `50.81 kB` | **`368.80 kB` / `50.81 kB`** | **`-28.59 kB` raw / `-1.85 kB` gzip (-3.5%)** so với baseline |
| `dist/index.html` (raw / gzip) | `~4.65 kB` / `1.32 kB` | `4.65 kB` / `1.32 kB` | **`4.16 kB` / `1.22 kB`** | `-0.49 kB` raw (`-10.5%`, giảm preload dư thừa) |
| Cảnh báo vòng lặp chunk Vite 8 | `N/A` | `1` (`[INEFFECTIVE_CHUNK_OPTIMIZATION]`) | **`0`** | **-100% cảnh báo build** |
| Thời gian `vite build` | `2.28s` | `2.42s` | **`1.78s`** | **`-0.50s` (-21.9%)** so với baseline |
| `npm run lint` (`tsc` + `oxlint`) | `0` errors, `0` warnings (`38ms`) | `0` errors, `6` warnings (`49ms`) | **`0` errors, `0` warnings (`29ms` / 145 file)** | **Sạch 0 warning, nhanh hơn 24%** |
| `npm test` (Server + Client) | `16/16` client suites (`15.07s`) | **Treo vô hạn** tại `backupService.test.ts` | **Server PASS + `17/17` client suites PASS trong `3.53s`** (tổng `5.37s`) | **Khắc phục 100% lỗi treo, nhanh hơn 76% client runner** |
| `npm run doctor:check` | PASS | PASS | **PASS (`542ms`)** | 0 `?key=` leak, đạt mọi budget |
| `LCP / INP / CLS / FPS / Pin` (Thực địa) | `N/A` | `N/A` | **`N/A`** | Không đo được trong sandbox không có trình duyệt thực thi |

### 5.2. Tối ưu hóa Runtime & PWA đã xác minh
- **Khởi động & Cập nhật PWA (`client/public/sw.js`, `swUpdate.ts`)**: Cài đặt nhanh chỉ 4 URL cốt lõi (`CORE_SHELL_URLS`), bật `navigationPreload`, chiến lược network-first cho điều hướng và icon thương hiệu, cache-first cho `/assets/*`, giới hạn `MAX_CACHE_ENTRIES = 100` nhưng không bao giờ đẩy `PROTECTED_SHELL_PATHS` ra khỏi cache.
- **Vòng đời tài nguyên & Đa tab**: Đồng bộ giữa các tab qua `BroadcastChannel('buyo_storage_sync')` (đã thêm `.unref()` và `closeStorageSyncChannel()` để không rò rỉ handle), khóa thao tác nhạy cảm bằng `navigator.locks` với fallback mutex trong tiến trình, bộ đếm dọn dẹp timer trong `ThemeSync` (`App.tsx`) và `clipboardSecurity.ts`.
- **Phân tách leaf modules chống kéo nặng bundle khởi đầu**: `sanitizeHtml.ts`, `smartChips.ts`, `geminiKeyPool.ts`, `poDateUtils.ts`, `todayFocusHelpers.ts`, `clipboardSecurity.ts` tách độc lập khỏi các dịch vụ nặng (`backupService`, `liveTextService`, `excelService`).

---

## 6. UX/UI, Design System, Đa nền tảng & Hệ thống Motion (Workstream C & D)

Chi tiết kiểm toán chuyên sâu Pass 1-2 đã được ghi nhận tại `docs/audits/BUYO_UX_UI_MOTION_PERFORMANCE_AUDIT.md` (không nhân bản trùng lặp). Tóm lược trạng thái xác minh hiện tại:
- **Solid-Surface Apple HIG**: `0` `backdrop-blur` / `backdrop-filter`, `0` `transition-[...box-shadow...]`, `0` `z-[...]` tùy tiện, `0` hiệu ứng Liquid Glass / Glassmorphism / animation trang trí vô hạn.
- **Thẻ KPI Purchase Orders (`PurchaseOrdersPage.tsx`)**: Duy trì chuẩn không viền (`rounded-[18px] border-0`), hệ màu ngữ nghĩa thống nhất giữa thẻ KPI, tab lọc và badge trạng thái, bỏ dấu chấm thừa trên thẻ KPI.
- **Khả năng tiếp cận (WCAG 2.2 AA)**: Bổ sung `useDialogA11y.ts` (focus trap, trả focus khi đóng, `Escape`), vòng `:focus-visible:ring-2` đầy đủ cho Light/Dark mode, hỗ trợ `@media (forced-colors: active)` cho Windows High Contrast, container queries và bảo vệ reflow ở chiều rộng `320px`.
- **Hệ thống Motion (`client/src/lib/motion.ts`, `motionGuardian.test.ts`)**: Chuẩn hóa token thời lượng/easing, chỉ animate `transform` và `opacity`, khóa hồi quy tự động bằng 15 guard trong `motionGuardian.test.ts` (bao gồm chính sách Always-On Motion kết hợp công tắc `lowPowerMode` trong app theo xác nhận của chủ dự án).

---

## 7. Kết quả Cổng Kiểm chứng Độc lập (Workstream G - QA Gate)

Toàn bộ 4 cổng kiểm tra được chạy tuần tự sau lần chỉnh sửa cuối cùng và đều đạt `EXIT=0`:

1. **`npm run lint`**: `EXIT=0` (`2.00s`)
   - `server`: kiểm tra cú pháp toàn bộ file `.js` PASS.
   - `client`: `tsc --noEmit` PASS; `oxlint src --quiet` -> **`0 warnings, 0 errors`** trên `145` file (`29ms`).
2. **`npm test`**: `EXIT=0` (`5.37s`)
   - `server`: `node src/__tests__/server.test.js` -> PASS (Health probe + toàn bộ test bảo mật Origin, CORS, SSRF, Rate Limit, Redaction).
   - `client`: `17/17` suite PASS trong `3.53s` (`concurrency=6`), gồm `api`, `swUpdate`, `vault`, `productionAudit`, `writingToolsService`, `liveTextService`, `ocrBenchmark`, `motionGuardian`, `apiKeyHealth`, `richTextHelpers`, `poParser`, `noteRichEntities`, `useAnchoredPopover`, `TodayFocusStrip`, `releaseQa`, `security-verification`, và `backupService` (`3504ms`, thoát tiến trình sạch sẽ).
3. **`npm run build:all`**: `EXIT=0` (`3.76s`, `vite build` `1.78s`)
   - `7196 modules transformed`, **0 cảnh báo**, `45` chunk JS tối ưu, `dist/index.html` `4.16 kB` (`1.22 kB` gzip).
4. **`npm run doctor:check`**: `EXIT=0` (`0.54s`)
   - `0` rò rỉ `?key=`, toàn bộ static anti-regression & 2026 security baseline guards PASS, toàn bộ production bundle budgets PASS.

---

## 8. Danh sách file đã sửa trong vòng kiểm chứng & hoàn thiện cuối

Ngoài tập thay đổi nền đang nằm sẵn trong working tree của chủ dự án (đã được kiểm toán và giữ nguyên hoàn toàn), vòng kiểm chứng độc lập này đã thực hiện **7 chỉnh sửa tối thiểu, chính xác theo nguyên nhân gốc**:
1. `client/src/services/storage/indexedDb.ts`: Gọi `.unref?.()` trên `BroadcastChannel` và export `closeStorageSyncChannel()` để chấm dứt lỗi treo event loop Node.js.
2. `client/src/services/backupService.test.ts`: Dọn 4 import không sử dụng (`rewriteNotesAttachmentIds`, `restoreBackupSecrets`, `buildBackupManifest`, `BackupImportResult`) và gọi `closeStorageSyncChannel()` trong `finally`.
3. `client/src/services/backupService.ts`: Xóa import `removeCachedLocalSecret` không sử dụng.
4. `client/src/services/cryptoService.ts`: Thay `new Array(hashArray.length)` bằng `Array.from({ length: hashArray.length })` để hết cảnh báo `oxlint`.
5. `client/src/components/notes/LiveTextOverlay.tsx`: Import `extractSmartChipsFromText` và `SmartOcrChip` trực tiếp từ `@/services/smartChips`.
6. `client/src/services/liveTextService.ts`: Gỡ re-export thừa `extractSmartChipsFromText` / `SmartOcrChip` gây vòng lặp chunk Vite 8.
7. `client/src/services/liveTextService.test.ts` & `client/src/services/ocrBenchmark.test.ts`: Cập nhật import `extractSmartChipsFromText` trực tiếp từ `./smartChips`.
8. `docs/audits/BUYO_HUGE_UPDATE_ENGINEERING_AUDIT.md`: Tài liệu báo cáo kiểm toán kỹ thuật tổng hợp này.

---

## 9. Hạng mục chưa xử lý, Rủi ro còn tồn tại & Khuyến nghị ưu tiên (P0 - P3)

| Mức độ | Mã | Mô tả vấn đề / Giới hạn | Khuyến nghị hành động tiếp theo |
| :--- | :--- | :--- | :--- |
| **P0** | - | Không phát hiện lỗi P0 (mất dữ liệu, crash runtime, lỗ hổng bảo mật nghiêm trọng) trong phạm vi mã nguồn và 17 bộ test hiện tại. | Duy trì chạy đầy đủ 4 cổng kiểm tra trước mọi đợt phát hành. |
| **P1** | `QA-E2E-01` | Chưa có kiểm thử trình duyệt thực (Playwright / Lighthouse trên Chromium, WebKit, Gecko) để đo live Core Web Vitals (`LCP`, `INP`, `CLS`), cuộn thực tế ở danh sách PO lớn, và trải nghiệm chạm trên iOS/Android thật. | Chạy `npm run preview --prefix client` và kiểm tra Lighthouse + DevTools Performance trên máy thật / CI Playwright. |
| **P2** | `SEC-DEP-01` | Chưa chạy được `npm audit --omit=dev` trực tuyến do môi trường sandbox ngắt Internet (`ENOTFOUND registry.npmjs.org`). | Chạy `npm --prefix server audit --omit=dev` và `npm --prefix client audit --omit=dev` trên máy có mạng hoặc GitHub Actions. |
| **P2** | `SEC-RL-01` | Bộ giới hạn tần suất (rate limiter) ở `server/src/lib/http.js` và `client/api/_lib/http.js` lưu trong RAM tiến trình, sẽ reset khi serverless cold start. | Nếu lưu lượng production tăng cao hoặc bị tấn công phân tán, cân nhắc chuyển sang Upstash Redis / Vercel KV. |
| **P3** | `ARCH-SPLIT-01` | Hai module lazy-loaded `QuickNoteWindow` (`421.47 kB` raw / `106.77 kB` gzip) và `ImageEditorModal` (`142.92 kB` raw / `39.82 kB` gzip) còn nguyên khối lớn; không ảnh hưởng TTI ban đầu nhưng tăng chi phí parse khi mở lần đầu. | Tách thành sub-components theo tính năng ở chu kỳ tái cấu trúc riêng. |
| **P3** | `A11Y-MOT-01` | Chính sách Always-On Motion (`motionGuardian.test.ts`) chủ động bỏ qua OS `prefers-reduced-motion: reduce` và thay bằng công tắc `lowPowerMode` trong app. | Đã được chủ dự án phê duyệt; giữ nguyên và ghi nhận rõ ràng nếu sau này cần kiểm định WCAG 2.2 AA tự động nghiêm ngặt. |
| **P3** | `GIT-HYG-01` | File untracked `h origin main` (từ thao tác gõ nhầm lệnh git trước đó) vẫn nằm ở thư mục gốc `D:\Buyo`. | Chủ dự án có thể xóa thủ công trước khi commit nếu không cần giữ. |
