# BUYO AI RESOURCE MANAGER - KIẾN TRÚC

## 1. Các module mới (`client/src/services/aiResource/`)
- `quotaClassifier.ts`: Phân loại 15 trạng thái (`ACTIVE`, `RATE_LIMITED_RPM`, `RATE_LIMITED_TPM`, `DAILY_QUOTA_EXHAUSTED`, `PROJECT_QUOTA_EXHAUSTED`, `SPEND_LIMIT_EXCEEDED`, `BILLING_REQUIRED`, `INVALID_KEY`, `PERMISSION_DENIED`, `MODEL_UNAVAILABLE`, `NETWORK_ERROR`, `UPSTREAM_OVERLOAD`, `TIMEOUT`, `DISABLED`, `UNKNOWN`), phân tích `Retry-After` / `RetryInfo.retryDelay`, tính nửa đêm `America/Los_Angeles` theo DST (`PST`/`PDT`).
- `quotaScopeManager.ts`: Quản lý cooldown theo phạm vi `provider::projectGroupId::model` (tách biệt với tính hợp lệ của credential), đồng bộ đa tab qua `BroadcastChannel('buyo-ai-resource-v1')`. Khóa chưa xác định Project Group dùng chung nhóm thận trọng `project_unknown_default`.
- `apiKeyScheduler.ts`: Thuật toán chọn credential xác định, ưu tiên khóa chính đủ điều kiện, không xoay sang khóa cùng Project đã hết quota, cô lập lỗi theo model, và giới hạn concurrency theo scope.
- `aiUsageService.ts`: Theo dõi sử dụng AI cục bộ, tách riêng `actualInputTokens`/`actualOutputTokens` và `estimatedInputTokens`/`estimatedOutputTokens`. Không lưu raw API key.

## 2. Tích hợp tương thích ngược
- `geminiKeyPool.ts`: Mở rộng optional metadata trên `GeminiKeyItem`, thêm `maskApiKey`, `hasDuplicateGeminiKey`, `replaceGeminiKey` (nguyên tử, giữ khóa cũ khi khóa mới lỗi/trùng).
- `apiKeyHealth.ts`: Chuyển `startApiKeyHealthMonitor()` sang chế độ passive-first (chỉ kiểm tra khóa `unchecked` một lần khi khởi động/mở vault), bỏ quét chủ động lặp lại khi đổi tab.
- `api.ts`: Bổ sung cờ `isTimeout` vào `isSafeRetryableRequest()` để chặn tự động retry với timeout không rõ kết quả trên `POST /ai/*`.
- `server/src/routes/ai.js`: Bổ sung `errorCategory` chi tiết trong JSON lỗi nhưng giữ nguyên `errorCode` cũ.
- `AiKeysTab.tsx`: Bỏ `setInterval` 5 phút gọi probe chủ động, hiển thị badge Project Group + bảng tổng quan token thực tế vs ước tính, và ghi rõ nút "Quét tất cả" tiêu thụ 1 token/khóa.
