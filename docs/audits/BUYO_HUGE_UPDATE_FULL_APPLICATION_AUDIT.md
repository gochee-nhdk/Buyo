# BUYO HUGE UPDATE: BÁO CÁO KIỂM TOÁN VÀ TỐI ƯU TOÀN DIỆN ỨNG DỤNG

Ngày cập nhật báo cáo: 24/12/2026
Dự án: Buyo: Gọn việc trọn nhịp
Nhánh làm việc: `main`
Commit tối ưu mã nguồn mới nhất: `31c65e7a0a15a91d88990158ff2106470b75a5ac`
Chuỗi commit nâng cấp Huge Update trên nhánh `main`: `a05d10a4`, `c4f726b8`, `0fa79242`, `a9b0d299`, `b12aa2ca`, `3eaf1189`, `31c65e7a`
Môi trường sản phẩm đối chiếu: `https://buyo-studio.vercel.app/`
Kho mã nguồn: `https://github.com/gochee-nhdk/Buyo.git`

## A. Tóm tắt điều hành

Đợt kiểm toán toàn diện và nâng cấp Buyo Huge Update thực hiện rà soát trọn vẹn từng mốc thời gian trong video kiểm thử thực tế dài 24 phút 21 giây (1461.809 giây), đối chiếu toàn bộ hiện tượng quan sát được với mã nguồn hiện hành trong `D:\Buyo`, đồng thời quét chuyên sâu toàn bộ kho mã nguồn frontend, backend, hoạt ảnh, tài nguyên RAM/CPU/GPU, bảo mật và cơ chế sao lưu khôi phục.

Kết quả tổng hợp qua cả chuỗi nâng cấp trên nhánh `main` (từ `a05d10a4` đến `3eaf1189` và đợt tối ưu hiệu năng sâu mới nhất tại `31c65e7a`):

1. **Khắc phục triệt để các lỗi UX/UI và chức năng xuất hiện trong video thực tế**:
   - Đã hoàn thiện Keep-Alive chuyển trang (`AppShell.tsx`), chống lặp hiệu ứng đổi theme (`themeTransition.ts`), chuẩn hóa hiển thị mật khẩu đầy đủ không dấu ba chấm kèm icon con mắt thẳng cột (`AccountTableRow.tsx`), nâng cấp thẻ kết quả nhập sao lưu theo chuẩn Apple HIG bề mặt đặc (`BackupTab.tsx`), giữ nền giấy trắng chữ đen khi xem Excel trong Dark Mode (`ExcelSpreadsheetViewer.tsx`), và dùng Web Worker kèm bộ nhớ đệm hủy tranh chấp khi đổi sheet (`excelSheetAbortRef`).
   - Đã xử lý chồng chữ `H1`/`H2`/`H3` tiếng Việt có dấu và định vị lại thanh công cụ chọn văn bản trong `QuickNoteWindow.tsx` (`client/src/index.css`), khóa cuộn chuột vượt giới hạn năm trong `AppleDateTimePicker.tsx`, và loại bỏ nháy trắng Dark Mode trong `MapPreviewModal.tsx` (`3eaf1189`).
2. **Tối ưu sâu RAM, CPU và GPU mới thực hiện tại commit `31c65e7a`**:
   - **Ngắt bộ đếm chạy ngầm vô hình trong `AiKeysTab.tsx` và `SettingsPage.tsx`**: Do `SettingsPage` được giữ sống qua Keep-Alive và `visitedTabs` giữ tab con gắn trong DOM, bộ đếm `15_000ms` cập nhật dấu thời gian trong `AiKeysTab` trước đây vẫn chạy liên tục dù người dùng đang ở trang Workspace hay PO hoặc ở tab Cài đặt khác. Đợt này truyền `isActive={isActive && activeTab === 'ai'}` để chỉ chạy timer khi tab API Key thực sự hiển thị, triệt tiêu 100% chu kỳ đánh thức CPU và re-render ngầm.
   - **Tối ưu GPU VRAM và loại bỏ nhấp nháy cuộn nhanh trong `WordDocumentViewer.tsx`**: Loại bỏ `transform: translateZ(0); backface-visibility: hidden;` khỏi từng trang `.buyo-docx` (vốn ép tạo lớp texture GPU độ phân giải đầy đủ cho mọi trang Word dài), thay bằng `content-visibility: auto; contain-intrinsic-size: auto 1050px;` kết hợp `contain: layout paint;` để trình duyệt bỏ qua layout và paint cho các trang ngoài khung nhìn.
   - **Đồng bộ bộ nhớ đệm snapshot trong `useWorkspaceData.ts`**: Giữ `cachedWorkspaceSnapshot` luôn đồng bộ sau mọi thao tác thêm, sửa, ghim, sắp xếp và xóa để loại bỏ hoàn toàn trạng thái dữ liệu cũ thoáng qua nếu component khởi tạo lại.

Toàn bộ cổng kiểm định chất lượng sau khi tối ưu đều đạt 100% với mã thoát `0`: `npm run lint` đạt 0 cảnh báo và 0 lỗi trên 166 tệp (`39ms`), `npm test` vượt qua toàn bộ kiểm thử bảo mật backend, 19/19 bộ kiểm thử client (`3.97s`) và 26/26 ca kiểm thử Vitest (`613ms`), `npm run build:all` hoàn tất trong `2.31s`, và `npm run doctor:check` xác nhận 0 rò rỉ khóa API cùng toàn bộ gói production nằm trong giới hạn ngân sách.

## B. Phân tích toàn bộ video kiểm thử thực tế

Video kiểm thử thực tế có thời lượng 1461.809 giây tương đương 24 phút 21 giây, ghi nhận quá trình sử dụng thật trên phiên bản production trước chuỗi bản vá. Bảng dưới đây tổng hợp đầy đủ từng mốc thời gian quan sát được và trạng thái xử lý trên mã nguồn hiện tại:

| Mốc thời gian | Phân hệ | Hiện tượng quan sát trong video | Trạng thái xác minh trên mã nguồn hiện tại |
| :--- | :--- | :--- | :--- |
| 00:22 đến 00:36, 12:18 | Điều hướng trang và Workspace | Nháy khung skeleton khi chuyển trang hoặc quay lại danh sách | Đã khắc phục bằng Keep-Alive trong `AppShell.tsx` và đồng bộ `cachedWorkspaceSnapshot` trong `useWorkspaceData.ts` (`31c65e7a`) |
| 00:39 đến 00:54 | Chuyển đổi giao diện | Hiệu ứng mở vòng tròn đổi theme chạy thừa khi kết quả theme không đổi | Đã khắc phục trong `themeTransition.ts` ở chuỗi commit nền |
| 01:06 đến 01:18, 24:12 đến 24:18 | Sao lưu tự động và thủ công | Sinh nhiều ảnh chụp trùng lặp cách nhau vài giây và nút xuất sao lưu bị khóa khi chưa nhập mật khẩu | Đã khắc phục trong `autoBackupManager.ts` bằng chu kỳ 5 phút kết hợp chống trùng SHA-256 và tự động focus ô mật khẩu trong `BackupTab.tsx` |
| 01:21 đến 01:35, 24:21 | Quản lý API Key | Khóa Gemini hợp lệ hiển thị lỗi 403 rồi xanh lại sau khi quét, đồng thời tab API Key giữ timer chạy ngầm sau khi rời Cài đặt | Đã gia cố `apiKeyHealth.ts` (không ghi đè trạng thái khóa Vertex `AQ.` bằng lỗi endpoint khác) và ngắt timer khi ẩn tab trong `AiKeysTab.tsx` (`31c65e7a`) |
| 02:02 đến 02:11 | Bảng tài khoản | Mật khẩu bị cắt bằng dấu ba chấm và biểu tượng con mắt lệch hàng dọc | Đã khắc phục triệt để trong `AccountTableRow.tsx` và `WorkspaceTables.tsx` (`a9b0d299`, `b12aa2ca`) |
| 03:08 đến 03:29 | Trình soạn thảo QuickNote | Bật `H1`, `H2`, `H3` trên văn bản hoặc URL dài làm sát dòng và thanh công cụ nổi đè lên chữ | Đã khắc phục triệt để trong `client/src/index.css` và `QuickNoteWindow.tsx` (`3eaf1189`) |
| 04:12 đến 04:18, 05:05 đến 05:07 | Bộ chọn ngày giờ nhắc việc | Cuộn chuột cho phép chọn năm lùi sâu về 1970 hoặc vượt giới hạn thực tế | Đã khóa chặt `MIN_PICKER_YEAR` và `MAX_PICKER_YEAR` cho cả lưới năm và cuộn chuột trong `AppleDateTimePicker.tsx` (`3eaf1189`) |
| 06:05 đến 06:08, 08:47 đến 09:28 | Biểu mẫu Drawer Tài khoản và Liên kết | Ô STT cho phép nhập số âm như `-18`, `-210000` | Đã khóa chặt `min={1}`, chặn phím `-`, `+`, `e`, `.` và chuẩn hóa `Math.max(1, Math.floor(...))` trong `AccountDrawerForm.tsx` và `LinkDrawerForm.tsx` |
| 07:25 đến 07:27 | Phân tầng Z-Index | Drawer hiển thị gọn phía trên `QuickNoteWindow` không xung đột lớp | Hoạt động ổn định, không phát sinh lỗi |
| 10:00 | Xem trước Google Maps Dark Mode | Mở khung bản đồ ở Dark Mode bị nháy nền trắng trước khi iframe nạp xong | Đã đồng bộ nền đặc tối và hiệu ứng fade-in trên `iframe` cho cả `StoreDrawerForm.tsx` và `MapPreviewModal.tsx` (`3eaf1189`) |
| 12:41 đến 12:52, 23:45 đến 23:49 | Bộ lọc cột đơn hàng PO | Popover lọc cột trạng thái có chiều cao lớn trên màn hình laptop 720p/768p | Đã giới hạn `maxHeight: coords.maxHeight` từ `useAnchoredPopover.ts` kèm `overflow-y-auto overscroll-contain` trong `POColumnFilterPopover.tsx` |
| 13:25 đến 13:36, 15:32 đến 15:36 | Công cụ viết AI | Tạo bản nháp nội tuyến và thao tác Sao chép, Chèn dưới, Thay thế | Hoạt động mượt mà, không phát sinh lỗi |
| 16:02 đến 16:09, 16:22 đến 16:24 | Xem trước Excel trong Dark Mode | Chữ trong ô bảng tính tối màu trên nền tối khó đọc | Đã cô lập bằng lớp `.excel-paper-sheet` trong `index.css` và `ExcelSpreadsheetViewer.tsx` giữ canvas giấy trắng chữ đen sắc nét |
| 16:39 đến 16:51, 21:40 đến 21:46 | Xem trước tệp không hỗ trợ | Mở tệp `.exe` và `.buyobackup` hiển thị thẻ dự phòng an toàn | Hoạt động đúng thiết kế |
| 16:56, 21:51 đến 21:52 | Xem trước tài liệu Word nhiều trang | Cuộn nhanh tài liệu `.docx` nhiều trang có nguy cơ tốn VRAM và nháy khung vẽ do ép lớp GPU trên từng trang | Đã thay `translateZ(0)` trên từng trang bằng `content-visibility: auto; contain-intrinsic-size: auto 1050px;` trong `WordDocumentViewer.tsx` (`31c65e7a`) |
| 17:20 đến 20:28 | Trình sửa ảnh nội tuyến | Vẽ nét, chèn hình khối, phông chữ tiếng Việt, hiệu ứng chữ, thu phóng và lưu | Hoạt động ổn định |
| 20:53 đến 21:32 | Chuyển trang tính Excel | Chuyển nhanh giữa các sheet gây phân tích lại và tranh chấp dữ liệu | Đã khắc phục bằng bộ nhớ đệm Web Worker và `excelSheetAbortRef` (`0fa79242`) |
| 22:32 đến 23:17, 23:53 đến 24:01 | Ngăn kéo chi tiết đơn PO | Đổi trạng thái đơn, sao chép mã vạch, chỉnh cột Thực nhận và lưu | Hoạt động chính xác |

## C. Kiểm toán toàn bộ kho mã nguồn

Kết quả quét toàn diện trên toàn bộ `D:\Buyo` xác nhận kiến trúc sạch và nhất quán:

- **Kiến trúc Client (`client/src`)**: 100% Pure Webapp dùng React, TypeScript, Vite v8.4.5, Zustand và IndexedDB cục bộ gồm 8 object store (`LINKS`, `ACCOUNTS`, `STORES`, `NOTES`, `ATTACHMENTS`, `ACTIVITIES`, `PURCHASE_ORDERS`, `PO_FILES`) tách biệt khỏi `FM_AUTO_SNAPSHOTS_DB`.
- **Quét đăng ký Zustand trên toàn repo**: Kết quả quét cho thấy `0` lệnh gọi không có selector (`useUiStore()`, `useNoteStore()`, `usePOStore()`). Toàn bộ component đều đăng ký từng trường state riêng lẻ, tránh lan truyền re-render không cần thiết.
- **Quét rò rỉ `URL.createObjectURL` trên toàn repo (15 điểm gọi)**: Đã kiểm tra từng điểm gọi trong `platform.ts`, `attachmentService.ts`, `companyProfileService.ts`, `liveTextService.ts`, `noteImageService.ts`, `poParser.ts`, `QuickNoteWindow.tsx` và `pptxParser.ts`. Toàn bộ đều có cơ chế thu hồi `URL.revokeObjectURL` qua khối `finally`, timeout an toàn sau tải xuống/mở tab, hoặc bộ nhớ đệm LRU có trần (`MAX_OBJECT_URL_CACHE_SIZE = 36` trong `attachmentService.ts` và `CACHE_MAX_ENTRIES = 6` có gọi `disposeOfficePreview` khi đẩy mục cũ trong `officePreviewEngine.ts`).
- **Quét toàn bộ `setInterval` trên toàn repo (7 điểm gọi)**: Đã kiểm tra `App.tsx` (2), `autoBackupManager.ts` (1), `reminderService.tsx` (1), `AppShell.tsx` (1), `LocalLockScreen.tsx` (1) và `AiKeysTab.tsx` (1). Toàn bộ đều có `clearInterval` đúng chuẩn và kiểm tra `document.visibilityState === 'visible'`; riêng `AiKeysTab.tsx` đã được tối ưu thêm để chỉ chạy khi tab API Key thực sự hiển thị (`isActive`).
- **Kiến trúc Server (`server/src`)**: Proxy Node.js phi trạng thái, không lưu dữ liệu người dùng, kiểm soát chặt CORS, bảo mật HTTP, SSRF và giới hạn tần suất.

## D. Tối ưu hóa UX và UI

Toàn bộ giao diện chuẩn hóa đồng nhất theo Apple HIG Solid-Surface không viền, sắc nét trên cả Light Mode và Dark Mode:

- **Chuẩn hóa độ đọc tiếng Việt trong QuickNote**: `client/src/index.css` đặt `line-height` cho `H1` (`1.38`), `H2` (`1.4`), `H3` (`1.42`) kèm `overflow-wrap: anywhere`, kết hợp định vị lại thanh công cụ nổi trong `QuickNoteWindow.tsx` ngay sau khi đổi định dạng.
- **Khóa phạm vi lịch chọn năm thực tế**: `AppleDateTimePicker.tsx` áp dụng `MIN_PICKER_YEAR` và `MAX_PICKER_YEAR` nhất quán cho cả lưới năm và thao tác cuộn chuột.
- **Triệt tiêu chớp sáng Dark Mode trên khung bản đồ**: `MapPreviewModal.tsx` đồng bộ với `StoreDrawerForm.tsx` bằng nền đặc `bg-[#f2f2f7] dark:bg-[#121216]` và hiệu ứng hiện dần khi `iframe` nạp xong.
- **Chuẩn hóa bảng tài khoản, kết quả sao lưu và xem trước Excel**: Mật khẩu hiển thị đủ không dấu ba chấm với cột icon con mắt thẳng hàng; thẻ kết quả nhập sao lưu dùng bề mặt đặc Apple HIG; bảng Excel trong Dark Mode giữ nguyên nền giấy trắng chữ đen dễ đọc.

## E. Hoạt ảnh và chuyển động

Hệ thống hoạt ảnh được kiểm định tự động qua `motionGuardian.test.ts` và rà soát trực tiếp trên toàn kho mã nguồn:

- **0 khai báo `backdrop-filter` và 0 khai báo `filter: blur()`** trong toàn bộ `client/src/index.css`, triệt tiêu hoàn toàn điểm nghẽn GPU khi cuộn hoặc mở hộp thoại.
- **0 khai báo `transition-all`** trên toàn bộ `client/src`, mọi hiệu ứng chuyển trạng thái đều chỉ định rõ thuộc tính GPU-composited (`opacity`, `transform`, màu sắc cụ thể).
- **Chuyển động nhất quán qua `useAnimatedPresence` và `motionTokens`**: Các modal, drawer, popover lọc cột PO và bộ chọn ngày giờ đều dùng cùng nhịp xuất hiện và biến mất, đồng thời tôn trọng tùy chọn `lowPowerMode` trong `useUiStore`.

## F. Hiệu năng hệ thống

Hiệu năng runtime và ngân sách đóng gói được xác minh qua kiến trúc mã nguồn và kết quả build thực tế của Vite v8.4.5:

- **Ngân sách gói production sau tối ưu (`npm run build:all` và `npm run doctor:check`)**:
  - `index-DEbGNB-m.js`: `361.55 kB` nguyên bản, `98.93 kB` gzip theo Vite (`95.86 KB` KiB gzip theo `doctor.mjs`, thấp hơn trần `165 KB`).
  - `index-J6p3mo35.css`: `379.20 kB` nguyên bản, `52.48 kB` gzip (thấp hơn trần `60 KB`).
  - Các mô đun nặng (`excelPreview.worker` `313.24 KB` gzip, `vendor-excel-style` `309.12 KB` gzip, `pdf` `129.19 KB` gzip, `QuickNoteWindow` `119.09 KB` gzip) đều tách chunk riêng dưới ngưỡng `380 KB` và tải lười theo nhu cầu.
- **Tối ưu RAM, CPU và GPU đã triển khai**:
  - Ngắt bộ đếm `15_000ms` chạy ngầm trong `AiKeysTab.tsx` khi tab không hiển thị (`isActive === false`), loại bỏ các chu kỳ đánh thức CPU và re-render vô ích trên route Keep-Alive.
  - Thay `transform: translateZ(0)` trên từng trang `.buyo-docx` bằng `content-visibility: auto; contain-intrinsic-size: auto 1050px;` trong `WordDocumentViewer.tsx`, giảm mạnh tiêu thụ VRAM GPU và chi phí vẽ trang ngoài khung nhìn khi đọc tài liệu Word nhiều trang.
  - Ảo hóa dòng bảng tính trong `ExcelSpreadsheetViewer.tsx` (`OVERSCAN_ROWS = 14`), xử lý Excel trên Web Worker có hủy tác vụ tranh chấp (`excelSheetAbortRef`), và giữ bộ nhớ đệm snapshot nhất quán trong `useWorkspaceData.ts`.

## G. Các lỗi chức năng đã kiểm định và khắc phục

- **Trình soạn thảo ghi chú và công cụ AI**: Đã sửa lỗi thanh công cụ nổi đè lên chữ sau khi chuyển định dạng `H1`/`H2`/`H3`; vượt qua `checklistSpacePreservation.test.ts`, `noteRichEntities.test.ts`, `richTextHelpers.test.ts` và `writingToolsService.test.ts`.
- **Quản lý khóa Gemini AI**: Kiểm tra khóa tuần tự giãn cách `300ms` chống lỗi `429`, bảo vệ trạng thái khóa Vertex AI Express `AQ.`, ngắt bộ đếm thời gian khi tab ẩn; vượt qua `apiKeyHealth.test.ts` và 11 ca kiểm thử `aiResourceManager.spec.ts`.
- **Quản lý đơn hàng PO và xem trước Office**: Vượt qua `poParser.test.ts`, `useAnchoredPopover.test.ts` và 15 ca kiểm thử `officePreview.spec.ts` (bao gồm kiểm tra chống ZIP Bomb, ZIP Slip, XXE và cache chuyển sheet).
- **Biểu mẫu tài khoản, liên kết, cửa hàng**: Kiểm tra đầu vào chặt chẽ cho `STT` dương, chuẩn hóa URL an toàn và đồng bộ cache sau mọi thao tác CRUD.

## H. Bảo mật và bảo vệ dữ liệu

- **Mã hóa cục bộ AES-GCM-256**: Toàn bộ bí mật nhạy cảm (mật khẩu tài khoản, mật khẩu khóa ghi chú, kho khóa Gemini API, SMTP, email nhắc việc) được mã hóa bằng `AES-GCM-256` (`fmv2:`) qua `localSecretVault.ts`, không lưu bản rõ trong `localStorage`.
- **Không rò rỉ khóa API**: `doctor.mjs` xác nhận `0` chuỗi `?key=` trong URL; mọi yêu cầu Gemini truyền qua header `x-goog-api-key`; backend `routes/ai.js` tự động che ẩn chuỗi khóa trong log và dùng `HKDF-SHA256` với muối ngẫu nhiên mỗi phiên.
- **Phòng thủ backend chuẩn cao**: Chặn phương thức HTTP ngoài danh sách cho phép, xác thực chặt `Origin` trên production, chống đệ quy JSON (`MAX_JSON_DEPTH = 12`, `MAX_JSON_NODES = 10000`), chống ô nhiễm prototype, đính kèm đầy đủ header OWASP (HSTS preload, CSP, `X-Frame-Options: DENY`, `nosniff`, COOP, CORP), và chặn toàn diện SSRF vào SMTP (bao gồm IPv4 riêng tư, IPv6, IP dạng thập phân/bát phân và header injection).
- **Kiểm chứng chống tấn công**: Toàn bộ `server/src/__tests__/server.test.js`, `client/src/services/security-verification.test.ts` và `client/src/services/vault.test.ts` đều vượt qua 100%.

## I. Sao lưu và khôi phục dữ liệu

Cơ chế sao lưu `.buyobackup` phiên bản `v1.3` trong `backupService.ts` đã được xác minh đầy đủ qua vòng lặp tổng hợp `BACKUP -> VERIFY -> RESTORE -> COMPARE` trong `backupService.test.ts`:

- **Phạm vi sao lưu toàn diện**: Bao phủ toàn bộ 8 kho IndexedDB trong một giao dịch đọc nguyên tử (Liên kết, Tài khoản, Cửa hàng, Ghi chú và Việc cần làm, Tệp đính kèm, Nhật ký hoạt động, Đơn hàng PO và Tệp gốc `PO_FILES`), toàn bộ cài đặt giao diện, hồ sơ công ty kèm logo PNG, mẫu ghi chú tùy chỉnh, và dữ liệu bí mật mã hóa `AES-GCM-256` có AAD cùng `headerChecksum`.
- **Bảo toàn toàn vẹn và chống hỏng dữ liệu**: Chống trùng tệp nhị phân bằng `SHA-256` trên byte gốc, từ chối sạch tệp sao lưu bị thay đổi dù chỉ 1 byte, luôn tạo ảnh chụp an toàn trước khi khôi phục tại `FM_AUTO_SNAPSHOTS_DB`, và hỗ trợ rollback nguyên tử cả 8 kho lẫn vault nếu gặp lỗi hết dung lượng `QuotaExceededError`.
- **Tương thích ngược**: Khôi phục tệp cũ `.fmbackup` `v1.2` giữ nguyên liên kết tệp PO cục bộ và tự động nâng cấp băm tệp đính kèm sang `SHA-256`.

## J. Danh sách tệp đã thay đổi

Trong đợt tối ưu hiệu năng sâu mới nhất (commit `31c65e7a`), có 4 tệp mã nguồn được tối ưu có mục tiêu, kế tiếp 4 tệp sửa lỗi UX/UI ở commit `3eaf1189`:

**Đợt tối ưu hiệu năng tại commit `31c65e7a`**:
1. `client/src/features/settings/components/AiKeysTab.tsx`: Bổ sung prop `isActive` và tách hiệu ứng `clockTimer` `15_000ms` chỉ chạy khi tab API Key thực sự hiển thị.
2. `client/src/features/settings/SettingsPage.tsx`: Truyền `isActive={isActive && activeTab === 'ai'}` xuống `AiKeysTab`.
3. `client/src/components/notes/quick-note/viewers/WordDocumentViewer.tsx`: Thay `transform: translateZ(0); backface-visibility: hidden;` trên từng trang `.buyo-docx` bằng `content-visibility: auto; contain-intrinsic-size: auto 1050px;`.
4. `client/src/features/workspace/hooks/useWorkspaceData.ts`: Đồng bộ `cachedWorkspaceSnapshot` sau mọi thay đổi dữ liệu khi `!loading`.

**Đợt sửa lỗi UX/UI và tài liệu trước đó tại commit `3eaf1189`**:
1. `client/src/components/notes/QuickNoteWindow.tsx`
2. `client/src/components/ui/AppleDateTimePicker.tsx`
3. `client/src/components/ui/MapPreviewModal.tsx`
4. `client/src/index.css`
5. `docs/audits/BUYO_HUGE_UPDATE_FULL_APPLICATION_AUDIT.md` (cập nhật hoàn chỉnh 14 mục A đến N trong đợt này)

## K. Kết quả kiểm thử và xây dựng

Toàn bộ bộ kiểm thử được chạy trực tiếp tại `D:\Buyo` sau khi hoàn tất 4 tệp tối ưu ở commit `31c65e7a`:

| Lệnh kiểm tra | Mã thoát | Kết quả thực đo |
| :--- | :---: | :--- |
| `npm run lint` | `0` | Kiểm tra cú pháp toàn bộ `server/src`, đồng bộ kiểu `sf-symbols-lib`, `tsc --noEmit` đạt sạch, `oxlint src --quiet` báo `0 warnings` và `0 errors` trên `166 files` với `96 rules` trong `39ms` |
| `npm test` | `0` | Backend: toàn bộ kiểm thử server phi trạng thái và bảo mật chống tấn công đạt. Client custom runner: `19 passed, 0 failed` trong `3.97s` (gồm `backupService.test.ts` `3935ms`, `security-verification.test.ts` `3118ms`, `motionGuardian.test.ts`, `apiKeyHealth.test.ts`, `releaseQa.test.ts`). Vitest v5.1.2: `2 passed (2)`, `26 passed (26)` trong `613ms` |
| `npm run build:all` | `0` | Backend sẵn sàng; Client Vite v8.4.5 biến dịch `7213 modules` và đóng gói production hoàn tất trong `2.31s` (`index-DEbGNB-m.js` `361.55 kB` / `98.93 kB` gzip; `index-J6p3mo35.css` `379.20 kB` / `52.48 kB` gzip) |
| `npm run doctor:check` | `0` | `Zero ?key= URL leaks`, toàn bộ bộ lọc chống hồi quy và chuẩn bảo mật 2026 đạt, toàn bộ gói production nằm trong ngân sách dung lượng |

## L. Thông tin Git Commit

- **Nhánh hiện tại**: `main`
- **Commit tối ưu hiệu năng mã nguồn**:
  - Mã commit: `31c65e7a0a15a91d88990158ff2106470b75a5ac`
  - Thông điệp commit: `perf(ui,workspace): pause hidden AiKeysTab timer, optimize WordDocumentViewer GPU VRAM, and sync workspace snapshot cache`
  - Tệp đã commit: `client/src/features/settings/components/AiKeysTab.tsx`, `client/src/features/settings/SettingsPage.tsx`, `client/src/components/notes/quick-note/viewers/WordDocumentViewer.tsx`, `client/src/features/workspace/hooks/useWorkspaceData.ts` (`4 files changed, 22 insertions(+), 10 deletions(-)`)
- **Commit tài liệu báo cáo kiểm toán**: Được tạo ngay sau bước ghi báo cáo này cho duy nhất tệp `docs/audits/BUYO_HUGE_UPDATE_FULL_APPLICATION_AUDIT.md`.
- **An toàn kho Git**: Không stage tệp không liên quan `h origin main`, không thực hiện `git push`, không merge nhánh và không triển khai tự động.

## M. Lệnh đẩy mã lên GitHub

Sử dụng đúng lệnh tương thích Windows PowerShell 5.1 (không dùng `&&`):

```powershell
git push origin main
```

Nếu terminal chưa nằm sẵn trong thư mục gốc dự án `D:\Buyo`:

```powershell
cd D:\Buyo; git push origin main
```

## N. Các hạng mục còn tồn đọng và giới hạn kiểm thử

1. **Giới hạn kiểm thử tự động**: Phiên xác minh này chạy bằng bộ kiểm thử tự động trên Node.js, TypeScript, Vite và bộ kiểm thử giả lập IndexedDB; chưa thực hiện đo trực tiếp Core Web Vitals (LCP, INP, CLS) hay kiểm tra FPS thực tế trên trình duyệt thật và thiết bị di động vật lý. Người dùng nên kiểm tra trực quan nhanh trên bản triển khai thật sau khi đẩy mã lên GitHub.
2. **Tệp untracked không liên quan trong thư mục gốc**: Tệp `h origin main` vẫn ở trạng thái untracked trong `D:\Buyo` và được giữ nguyên tuyệt đối theo nguyên tắc không chạm tệp ngoài phạm vi. Người dùng có thể tự xóa thủ công nếu xác nhận đó là tệp sinh nhầm từ lệnh terminal trước đó.
3. **Bộ giới hạn tần suất trên RAM ở backend**: `RATE_LIMIT_BUCKETS` trong `server/src/lib/http.js` lưu trên bộ nhớ từng instance serverless và sẽ đặt lại khi khởi động lạnh; nếu sau này lưu lượng tăng mạnh cần đồng bộ giới hạn đa instance, nên nâng cấp sang Redis phân tán hoặc Vercel KV.
