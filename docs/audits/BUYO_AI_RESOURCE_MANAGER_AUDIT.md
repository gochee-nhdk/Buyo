# BUYO AI RESOURCE MANAGER - BÁO CÁO AUDIT

Ngày thực hiện: 2026-12-23

## 1. Bản đồ mã nguồn hiện có
- Quản lý pool khóa API: `client/src/services/geminiKeyPool.ts`
- Giám sát sức khỏe khóa: `client/src/services/apiKeyHealth.ts`
- Model registry: `client/src/services/geminiModelRegistry.ts`
- Secret Vault (AES-GCM-256 + AES-KW + PBKDF2 600.000 vòng): `client/src/services/localSecretVault.ts`
- Backend AI proxy: `server/src/routes/ai.js`
- HTTP client & retry policy: `client/src/lib/api.ts`
- Giao diện cài đặt: `client/src/features/settings/components/AiKeysTab.tsx`

## 2. Nguyên nhân gốc rễ các vấn đề đã xác minh
1. **Tiêu tốn quota do active probing liên tục**: `startApiKeyHealthMonitor()` và `AiKeysTab.tsx` (`setInterval` mỗi 5 phút) gọi `generateContent` 1-token lặp lại khi mở app, đổi tab và theo chu kỳ.
2. **Thiếu Project Group / Quota Scope**: Gemini giới hạn RPM/TPM/RPD theo Google Cloud Project, không theo từng API key. Code cũ xoay khóa mù khi 429 dù hai khóa cùng Project.
3. **Phân loại lỗi 429/403/404 chưa chi tiết**: Chưa tách RPM, TPM, RPD, spend limit, billing, permission denied, model unavailable và timeout.
4. **Reset RPD chưa theo múi giờ Pacific**: Trước đây cooldown cố định 2 phút.
5. **Rủi ro duplicate billing khi timeout**: `POST /ai/*` trước đây cho phép tự retry khi `!hasResponse` kể cả timeout không rõ trạng thái xử lý phía Google.
6. **Thiếu telemetry tách bạch thực tế và ước tính**: Chưa thống kê số request, token thực tế vs ước tính, lỗi và failover cục bộ.
