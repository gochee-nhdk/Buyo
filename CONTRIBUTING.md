# Hướng Dẫn Đóng Góp (Contributing Guide)

Cảm ơn bạn đã quan tâm và đóng góp cho dự án **Buyo - Gọn việc trọn nhịp**!

- **Ứng dụng trực tuyến:** [https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/)
- **Kho mã nguồn:** `gochee-nhdk/Buyo`

## Cấu trúc kho mã nguồn

```text
Buyo/
├── api/        # Vercel Serverless Functions (api/ai/[action].js, api/notifications/[action].js)
├── server/     # Node.js stateless AI & SMTP relay (Render) + security test suite
├── client/     # Pure Webapp / PWA Frontend (React 19 + React Compiler, TypeScript 7, Vite 8, Tailwind CSS 4, Zustand 5)
└── docs/       # Tài nguyên nhận diện thương hiệu cho GitHub
```

## Yêu cầu môi trường

- **Node.js** `>= 20.x` (khuyến nghị `26.x` theo `client/package.json`)
- **npm** `>= 10.x`
- Ngăn xếp chính: **React 19** (+ React Compiler), **TypeScript 7**, **Vite 8**, **Tailwind CSS 4**, **Zustand 5**, **Vitest**, **Oxlint**.

## Quy trình đóng góp mã nguồn

1. **Fork** repository `gochee-nhdk/Buyo` về tài khoản GitHub của bạn.
2. Tạo nhánh mới cho tính năng hoặc bản sửa lỗi:
   ```bash
   git checkout -b feature/ten-tinh-nang
   ```
3. Cài đặt môi trường và chạy đầy đủ bộ kiểm định tự động:
   ```bash
   npm run setup
   npm run doctor:check
   npm run lint
   npm test
   npm run build:all
   ```
4. Thực hiện thay đổi và tuân thủ các tiêu chuẩn bắt buộc của Buyo:
   - Giao diện tuân thủ chuẩn **Apple HIG** bề mặt đặc (font SF Pro, chuyển động 120fps, hỗ trợ Sáng/Tối, không dùng `backdrop-blur`, không dùng `transition-all`, không dùng OS emoji trong UI, không dùng dấu em-dash hoặc en-dash trong tiếng Việt, tiêu đề `h1`-`h4` không chứa ngoặc đơn `(...)`).
   - Giữ nguyên kiến trúc **100% Local-First** - không lưu dữ liệu cá nhân, tệp đính kèm, ảnh Camera hay bản ghi âm của người dùng lên máy chủ.
   - Giữ đồng bộ tuyệt đối (100% parity) giữa `client/api/` (Vercel Serverless) và `server/src/` (Render Node.js) cho toàn bộ 27 nhà cung cấp AI tích hợp, endpoint `/api/ai/transcribe-audio` và 7 mẫu thông báo Apple Mail.
   - Không commit thông tin nhạy cảm (API Keys, mật khẩu, email cá nhân).
5. Tạo commit theo chuẩn Conventional Commits:
   ```bash
   git commit -m "feat(po): add bulk drag-and-drop into project folders"
   ```
6. Push lên nhánh của bạn và tạo **Pull Request (PR)** vào nhánh `main`.

## Real-Time Release Sync Checklist (GitHub Docs + Privacy Policy & Terms)

**Quy tắc bắt buộc (Zero Drift):** Mọi PR hoặc commit có thay đổi về tính năng (thêm/xóa/sửa), ngăn xếp công nghệ, API endpoint, cấu trúc IndexedDB, cơ chế sao lưu/mã hóa, hoặc quyền truy cập phần cứng (Camera, Microphone, Storage...) **BẮT BUỘC** phải cập nhật đồng bộ trong **CÙNG MỘT COMMIT / RELEASE** trước khi gửi PR hoặc hoàn tất tác vụ:

- [ ] `README.md`: Cập nhật tổng quan tính năng, phiên bản ngăn xếp công nghệ khớp `package.json`, sơ đồ kiến trúc và hướng dẫn nhanh.
- [ ] `HUONG_DAN_SU_DUNG.md`: Cập nhật hướng dẫn sử dụng tiếng Việt khớp giao diện và luồng thao tác mới nhất (gỡ bỏ hoàn toàn hướng dẫn cho tính năng đã xóa).
- [ ] `SECURITY.md`: Cập nhật đường dẫn backend/serverless thực tế (`api/`, `server/src/`), danh sách IndexedDB stores, cơ chế bảo mật và công bố quyền Camera/Microphone/SMTP/AI.
- [ ] `CONTRIBUTING.md`: Cập nhật cấu trúc thư mục, yêu cầu môi trường và lệnh kiểm định nếu thay đổi.
- [ ] `client/src/features/settings/components/ShieldTab.tsx`: Cập nhật **Chính sách bảo mật** (Privacy Policy), **Điều khoản sử dụng** (Terms of Service) và ngày cập nhật lần cuối khớp với mọi thay đổi về dữ liệu, AI, SMTP hoặc quyền thiết bị.
- [ ] Xác minh vượt qua toàn bộ cổng kiểm định tự động (`npm run doctor:check`, `npm run lint`, `npm test` bao gồm `releaseQa.test.ts` & `docsAndLegalSync.spec.ts`, và `npm run build:all`) với 0 lỗi.
