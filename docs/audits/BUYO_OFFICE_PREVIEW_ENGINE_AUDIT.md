# BÁO CÁO KIỂM TOÁN KỸ THUẬT HỆ THỐNG XEM TRƯỚC TÀI LIỆU MICROSOFT OFFICE TRÊN BUYO

Ngày kiểm toán: 23/12/2026
Phạm vi: Toàn bộ kho mã nguồn Buyo (`D:\Buyo`), tập trung vào `FilePreviewLightbox.tsx`, `documentParsers.ts`, `QuickNoteWindow.tsx`, `attachmentService.ts`, cấu hình build Vite và chính sách bảo mật CSP.

## 1. Tổng quan kiến trúc hiện trạng của Buyo

Kiểm tra trực tiếp `package.json`, `client/package.json`, `server/package.json` và `vercel.json` xác nhận kiến trúc thực tế của Buyo là ứng dụng web Local-First:

- Frontend: React `^19.3.1`, TypeScript `^7.1.2`, Vite `^8.4.5`, Tailwind CSS `^4.3.5`, Zustand `^5.1.0`, `dompurify ^3.4.17`, `pdfjs-dist ^6.5.438`, `xlsx-js-style ^1.2.0`, `tesseract.js ^7.0.0`, `zod ^4.6.7`, Vitest `^5.1.2`, Oxlint `^1.98.0`.
- Lưu trữ tệp đính kèm: `client/src/services/attachmentService.ts` lưu trực tiếp nhị phân `Blob` trong IndexedDB (`STORES.ATTACHMENTS`) kèm chống trùng lặp bằng SHA-256 và bộ nhớ đệm LRU tối đa 36 ObjectURL.
- Backend: `server/package.json` là máy chủ Node.js phi trạng thái trên Render chỉ phục vụ AI relay và SMTP (`dotenv`, `nodemailer`, `zod`), không chạy Docker, không có LibreOffice hay máy chủ tài liệu.
- Chính sách CSP trong `vercel.json` và `client/vercel.json` đã cho phép `worker-src 'self' blob:;` và `default-src 'self'`, thuận lợi cho việc chạy Web Worker xử lý tài liệu cục bộ mà không mở rộng bề mặt tấn công mạng.

## 2. Giải mã mâu thuẫn tệp Excel 37.1 MB so với giới hạn 25 MiB

Một phát hiện quan trọng trong quá trình kiểm toán là lý do tệp Excel `30.12 11122027 BÁO GIÁ QUÀ TẾT...` dung lượng 37.1 MB vẫn mở được trong ảnh chụp màn hình dù `documentParsers.ts` định nghĩa `MAX_EXCEL_PREVIEW_BYTES = 25 * 1024 * 1024`:

1. `client/src/components/notes/quick-note/documentParsers.ts` có xuất hàm `parseExcelFromDataUrl()` chứa giới hạn 25 MiB, 20 sheet, 300 dòng, 60 cột và logic trích xuất style/gộp ô.
2. Tuy nhiên, kiểm tra trực tiếp `client/src/components/notes/QuickNoteWindow.tsx` (dòng 2787 đến 2808 bản gốc) cho thấy `QuickNoteWindow` không hề gọi `parseExcelFromDataUrl()`. Thay vào đó, nó nhập trực tiếp `xlsx-js-style` ngay trên luồng chính (main thread), đọc toàn bộ mảng byte 37.1 MB không qua bất kỳ chốt kiểm tra dung lượng hay bảo mật nào, rồi gọi `XLSX.utils.sheet_to_json({ header: 1, defval: '' })` và cắt cụt ở 300 dòng đầu tiên.
3. Hậu quả kép:
   - Hàm `parseExcelFromDataUrl` trong `documentParsers.ts` bị biến thành mã chết.
   - Tệp 37.1 MB làm đóng băng luồng chính trình duyệt trong lúc giải nén, mất toàn bộ màu nền/định dạng/gộp ô/độ rộng cột, và âm thầm cắt bỏ mọi dữ liệu sau dòng 300 mà không báo cho người dùng.

## 3. Các lỗ hổng độ trung thực và kiến trúc của hệ thống cũ

### 3.1. Tài liệu Word DOCX

- `documentParsers.ts` tự giải nén ZIP và duyệt `word/document.xml` thủ công sang mảng `DocxBlock[]` rồi dựng thành một khối `<div>` kéo dài liên tục.
- Thiếu hoàn toàn cơ chế phân trang thật (chỉ vẽ một đường kẻ ghi chữ "Ngắt trang"), không đọc kích thước khổ giấy A4/Letter/ngang/dọc, không đọc lề trang (`w:pgMar`), không hiển thị Header/Footer/Footnotes/Endnotes, không có zoom hay đếm trang.
- Ảnh nhúng được chuyển sang chuỗi Base64 (`bytesToDataUrl`) gây phình bộ nhớ RAM gấp khoảng 1.33 lần so với Blob ObjectURL.

### 3.2. Bảng tính Excel XLSX và XLS

- Đọc đồng bộ trên main thread gây đơ giao diện với các bảng báo giá hàng chục MB.
- Dựng toàn bộ DOM `<table>` không có ảo hóa viewport (virtualization).
- Cắt cụt âm thầm ở 300 dòng (và 20 sheet trong parser cũ) không có cảnh báo minh bạch.
- Thiếu thanh công thức chỉ đọc (Formula Bar) để kiểm tra công thức (`cell.f`) và phân biệt rõ giá trị lưu sẵn (`cached value`) so với tính toán lại động.
- Thiếu hỗ trợ định dạng `.xlsm`, `.xlsb`, `.csv` trong giao diện bảng tính; thiếu tìm kiếm trong sheet, zoom và xử lý hàng/cột ẩn hoặc freeze panes.
- Chế độ Dark Mode cũ áp nền tối lên bảng tính có thể xung đột tương phản với màu chữ/màu nền ô nguyên bản của tệp Excel.
- Kiểm chứng thực nghiệm trên `xlsx-js-style ^1.2.0`: khi gọi `XLSX.read(..., { cellStyles: true })`, thư viện đặt `patternType` và `fgColor` trực tiếp trên `cell.s` thay vì lồng trong `cell.s.fill`. Các parser chỉ đọc `cell.s.fill` sẽ bỏ sót màu nền ô thực tế.

### 3.3. Trình chiếu PowerPoint PPTX

- Bản cũ chỉ gom các thẻ `<a:t>` thành danh sách chuỗi `PptxSlide { slideNum, texts }` và hiển thị dạng thẻ văn bản gạch đầu dòng.
- Hoàn toàn không có khung canvas theo tỷ lệ slide (`16:9` hoặc `4:3`), không định vị tọa độ EMU của shape/textbox/hình ảnh/bảng biểu, không đọc bảng màu chủ đề (`ppt/theme/theme1.xml`), không có thanh slide thu nhỏ, không hỗ trợ điều hướng bàn phím hay ghi chú diễn giả.

## 4. Lỗ hổng bảo mật và quản lý tài nguyên cần khắc phục

| Hạng mục | Thực trạng trước nâng cấp | Rủi ro |
| --- | --- | --- |
| Kiểm tra chữ ký nhị phân | Chỉ tin vào phần mở rộng `.docx`/`.xlsx`/`.pptx` | Tệp đổi đuôi hoặc tệp hỏng gây lỗi không rõ ràng |
| Bảo vệ ZIP Slip | Không kiểm tra đường dẫn `../` hoặc đường dẫn tuyệt đối trong Central Directory | Nguy cơ ghi đè/truy xuất sai đường dẫn khi giải nén |
| Bảo vệ ZIP Bomb | Chỉ giới hạn số lượng và tổng byte sau khi bắt đầu giải nén | Tệp nén tỷ lệ cực cao làm tràn RAM trình duyệt |
| Chống XXE và DOCTYPE | Đưa thẳng chuỗi XML vào `DOMParser` không lọc `<!DOCTYPE` / `<!ENTITY` | Nguy cơ tấn công thực thể XML độc hại |
| Tệp đặt mật khẩu | Không nhận diện container OLE2 `EncryptedPackage` | Báo lỗi mơ hồ thay vì thông báo tệp được mã hóa mật khẩu |
| Tệp chứa Macro VBA | Không phát hiện `vbaProject.bin` để cảnh báo chế độ chỉ đọc | Người dùng không rõ trạng thái an toàn của macro |
| Hủy tác vụ khi đóng modal | Dùng cờ boolean cục bộ, không truyền `AbortSignal` | Tác vụ giải nén nền vẫn tiếp tục tốn CPU/RAM sau khi đóng hộp thoại |

## 5. Kết luận kiểm toán

Hệ thống xem trước cũ đã hoàn thành vai trò nguyên mẫu ban đầu nhưng không đáp ứng tiêu chuẩn độ trung thực, hiệu năng cho tệp 37.1 MB và chiều sâu bảo mật của một công cụ thu mua dùng hằng ngày. Cần thay thế bằng kiến trúc động cơ xem trước mô đun hóa (`client/src/services/officePreview/`) có lớp kiểm chứng bảo mật tiền xử lý, tách Web Worker cho Excel, dựng trang chuẩn OOXML cho Word (`docx-preview`) và dựng canvas tỷ lệ thật cho PowerPoint.
