# BUYO AI RESOURCE MANAGER - BÁO CÁO BẢO MẬT

## 1. Bảo toàn Local Secret Vault
- Giữ nguyên mã hóa AES-GCM-256 + AES-KW + PBKDF2-HMAC-SHA256 600.000 vòng trong `client/src/services/localSecretVault.ts`.
- Không ghi API key dạng plaintext vào `localStorage` thường, Zustand persistence, URL query string hay console log.

## 2. Bảo vệ dữ liệu mới thêm
- `buyo_ai_quota_scopes_v1`: Chỉ lưu `scopeKey`, `projectGroupId`, `model`, `dimension`, `lastErrorCategory`, `cooldownUntilMs`, `resetAtIso`. Tuyệt đối không chứa raw API key.
- `buyo_ai_usage_v1`: Chỉ lưu `credentialId`, `projectGroupId`, `provider`, `model`, số lượng request, token, độ trễ. Không chứa raw key hay prompt/dữ liệu kinh doanh.
- `BroadcastChannel`: Chỉ phát metadata cooldown không nhạy cảm.
- `redactApiSecrets()`: Che mọi chuỗi khớp `AIza...`, `AQ....`, `sk-...` trong thông báo lỗi trước khi hiển thị hoặc ghi log.

## 3. Chính sách chống lách quota & bảo vệ API key
- Không tự tạo tài khoản, không tự tạo Project, không tự sinh API key, không xoay khóa trong cùng Project đã cạn quota.
- Khuyến nghị người dùng cấu hình API restrictions và HTTP referrer restrictions (trình duyệt) hoặc IP restrictions (backend) trên Google Cloud Console theo tài liệu chính thức của Google.
