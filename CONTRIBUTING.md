# Hướng Dẫn Đóng Góp (Contributing Guide)

Cảm ơn bạn đã quan tâm và đóng góp cho dự án **Buyo - Gọn việc trọn nhịp**!

- **Ứng dụng trực tuyến:** [https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/)
- **Kho mã nguồn:** `gochee-nhdk/Buyo`

## Quy trình đóng góp mã nguồn

1. **Fork** repository `gochee-nhdk/Buyo` về tài khoản GitHub của bạn.
2. Tạo nhánh mới cho tính năng hoặc bản sửa lỗi:
   ```bash
   git checkout -b feature/ten-tinh-nang
   ```
3. Cài đặt môi trường và chạy bộ kiểm thử tự động:
   ```bash
   npm run setup
   npm run lint
   npm test
   npm run build
   ```
4. Thực hiện thay đổi và tuân thủ các tiêu chuẩn của Buyo:
   - Giao diện tuân thủ chuẩn **Apple HIG & Liquid Glass** (font SF Pro, chuyển động spring mượt mà, hỗ trợ Sáng/Tối và Chế độ máy yếu).
   - Giữ nguyên kiến trúc **100% Local-First** - không lưu dữ liệu cá nhân hay bí mật của người dùng lên máy chủ.
   - Không commit thông tin nhạy cảm (API Keys, mật khẩu, email cá nhân).
5. Tạo commit theo chuẩn Conventional Commits:
   ```bash
   git commit -m "feat(workspace): add multi-step spotlight workflows"
   ```
6. Push lên nhánh của bạn và tạo **Pull Request (PR)** vào nhánh `main`.
