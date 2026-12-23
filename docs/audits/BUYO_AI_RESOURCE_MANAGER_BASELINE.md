# BUYO AI RESOURCE MANAGER - BASELINE AUDIT

Ngày ghi nhận: 2026-12-23
Nhánh Git: `main`
HEAD trước khi thay đổi: `75402914` (`fix(preview): restore smooth fullscreen expand and collapse transition`)

## 1. Kết quả kiểm thử baseline

| Hạng mục | Lệnh chạy | Kết quả |
| --- | --- | --- |
| Backend tests | `npm --prefix server test` | PASS (stateless backend + adversarial security tests) |
| Client lint / TS | `npm --prefix client run lint` | PASS (0 errors, 2 cảnh báo cũ) |
| Client regression suite | `npm --prefix client test` | PASS (19/19 suites + 15/15 Vitest Office Preview) |

## 2. Phát hiện gốc rễ trước khi nâng cấp

1. **Active inference probe gây tốn quota không cần thiết**: `startApiKeyHealthMonitor()` và `AiKeysTab.tsx` tự động gọi `generateContent` 1-token sau khi mở app (3s), khi đổi tab (`visibilitychange`), khi có mạng lại (`online`), và lặp lại mỗi 5 phút trong `AiKeysTab.tsx` bằng `setInterval`. Chưa có điều phối đa tab (`BroadcastChannel`) nên mở nhiều tab sẽ gửi trùng probe.
2. **Phân loại lỗi HTTP 429 quá thô**: Cả client (`apiKeyHealth.ts`) và backend (`server/src/routes/ai.js`) gộp mọi mã 429 thành `quota_exceeded`, chưa tách RPM, TPM, RPD, hạn mức chi tiêu (`SPEND_LIMIT_EXCEEDED`), lỗi billing (`BILLING_REQUIRED`), lỗi quyền (`PERMISSION_DENIED`), hay model không khả dụng (`MODEL_UNAVAILABLE`).
3. **Thiếu khái niệm Project Group / Quota Scope**: Gemini tính quota theo Google Cloud Project chứ không theo từng API key. Hệ thống cũ chưa gắn Project Group và chưa chia sẻ trạng thái cooldown theo Project hoặc theo model.
4. **Cooldown cố định 2 phút**: Chưa phân tích `Retry-After` (giây/HTTP date), `RetryInfo.retryDelay`, hay thời điểm reset RPD theo nửa đêm múi giờ `America/Los_Angeles` (PST/PDT).
5. **Rủi ro gửi trùng request khi timeout (duplicate billing)**: `client/src/lib/api.ts` cho phép tự động retry `POST /ai/*` khi `!hasResponse`, kể cả trường hợp timeout mà máy chủ upstream có thể đã xử lý xong.
6. **Chưa có thống kê token/chi phí minh bạch**: Chưa lưu telemetry tách bạch số token thực tế (`actual`) và ước tính (`estimated`) theo credential/project/model.
7. **Bảo mật Secret Vault đạt chuẩn**: `localSecretVault.ts` đang dùng AES-GCM-256 + AES-KW + PBKDF2-HMAC-SHA256 600.000 vòng. Cần giữ nguyên cơ chế này và tuyệt đối không lưu plaintext API key ra `localStorage` thường hay Zustand.
