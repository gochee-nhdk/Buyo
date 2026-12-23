# BUYO AI RESOURCE MANAGER - BÁO CÁO QA & NGHIỆM THU

## 1. Kiểm thử tự động đã thực thi
- `npm --prefix client run lint` (TypeScript + oxlint)
- `npm --prefix client test` (19 regression suites + Vitest Office Preview + Vitest AI Resource Manager)
- `npm --prefix server test` (stateless backend + adversarial security tests)
- `npm --prefix client run build` (production bundle build)

## 2. Kịch bản kiểm thử mới (`aiResourceManager.spec.ts`)
- Phân loại chi tiết 429 (RPM/TPM/RPD), spend limit, billing, 401, 403, 404, 503, timeout, payload lỗi.
- Parse `Retry-After` và Google `RetryInfo.retryDelay`.
- Tính nửa đêm `America/Los_Angeles` đúng cả mùa đông (PST, UTC-8) lẫn mùa hè (PDT, UTC-7).
- Hai khóa cùng Project chia sẻ cooldown và không xoay vòng vô ích; khóa ở Project độc lập vẫn được chọn.
- Giới hạn TPM theo model không vô hiệu hóa model khác cùng Project.
- Nhóm Project chưa xác định gom chung vào `project_unknown_default`.
- Concurrency limiter per-scope hoạt động đúng.
- Chặn tự retry với timeout không rõ kết quả trên `POST /ai/*` (chống duplicate billing).
- Thay khóa nguyên tử (`replaceGeminiKey`) từ chối khóa trùng/sai định dạng và giữ nguyên khóa cũ.
- Masking + redaction + tách token thực tế (`actual`) vs ước tính (`estimated`).

## 3. Rủi ro còn lại & giới hạn
- Google Gemini API không luôn trả về Project ID từ một khóa tùy ý, nên khóa chưa được người dùng gán Project Group sẽ dùng chung nhóm thận trọng `project_unknown_default`.
- Cần người dùng tự cấu hình giới hạn HTTP referrer / API restrictions trên Google Cloud Console.
- Chưa thực hiện kiểm thử trực quan trên trình duyệt live trong phiên này.
