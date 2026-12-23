# QUYẾT ĐỊNH KIẾN TRÚC ĐỘNG CƠ XEM TRƯỚC TÀI LIỆU MICROSOFT OFFICE CHO BUYO

Ngày phê duyệt kiến trúc: 23/12/2026
Phạm vi: Nghiên cứu đa phương án, đánh giá bản quyền, hạ tầng, bảo mật Local-First và quyết định kỹ thuật triển khai cho Buyo (`https://buyo-studio.vercel.app/`).

## 1. Câu hỏi kiến trúc trung tâm

Động cơ và kiến trúc hiển thị tài liệu Microsoft Office nào phù hợp nhất với Buyo để đạt độ trung thực cao nhất có thể trong thực tế, đồng thời tôn trọng tuyệt đối các ràng buộc về:

1. Quyền riêng tư Local-First: không âm thầm tải tệp báo giá, hợp đồng, PO của người dùng lên máy chủ bên thứ ba khi chưa có sự đồng ý rõ ràng.
2. Pháp lý và bản quyền phần mềm: tuân thủ đầy đủ giấy phép mã nguồn mở và chính sách thương hiệu.
3. Hạ tầng hiện có: Frontend trên Vercel, Backend Node.js phi trạng thái trên Render, chi phí vận hành thấp, không phụ thuộc máy chủ Windows hay cụm Docker nặng.
4. Hiệu năng giao diện: mở mượt tệp Excel 37.1 MB, không dùng hiệu ứng mờ kính nặng, không làm đơ luồng chính.

## 2. Phân tích đối chiếu các kiến trúc ứng viên

### 2.1. Bảng so sánh tổng hợp

| Phương án | Phân loại độ trung thực | Tương thích Local-First | Pháp lý và Bản quyền | Yêu cầu hạ tầng | Đánh giá cho Buyo |
| --- | --- | --- | --- | --- | --- |
| Microsoft 365 Web và WOPI CSPP | Native Microsoft Preview | Không (bắt buộc lưu tệp trên cloud đối tác) | Cần phê duyệt CSPP, hỗ trợ cả view và edit, không có SLA | Máy chủ WOPI Host + lưu trữ đám mây | Loại (xung đột kiến trúc Local-First và điều kiện CSPP) |
| Microsoft Office Online Server | Native Microsoft Preview | Tự chủ nội bộ nhưng không chạy trên trình duyệt | Ngừng hỗ trợ chính thức từ 01/01/2027 (EOL) | Windows Server chuyên dụng | Loại (sắp hết vòng đời, không còn bản vá bảo mật) |
| ONLYOFFICE Docs | Office-Compatible Engine | Cần tải tệp lên máy chủ ONLYOFFICE | Bản Community dùng AGPLv3 (bắt buộc mở mã nguồn app tích hợp hoặc mua Commercial) | Cụm Docker nhiều GB RAM | Không chọn làm mặc định (rủi ro AGPLv3 + chi phí hạ tầng + phá vỡ zero-upload) |
| Collabora Online | Office-Compatible Engine | Cần tải tệp lên máy chủ WOPI/Collabora | CODE chỉ cho dev/test; production cần bản COOL thương mại | Linux/Docker (`coolwsd`, `MKNOD`, tối thiểu 2 vCPU / 4 GB RAM) | Không chọn làm mặc định (chi phí hạ tầng + phá vỡ zero-upload) |
| LibreOffice Headless PDF | PDF Rendition | Cần máy chủ chuyển đổi từ xa | Miễn phí MPLv2 | Container Linux riêng (200 MB đến 1 GB, cần cô lập profile `-env:UserInstallation` và bộ phông MS) | Phù hợp làm bộ chuyển đổi mở rộng tùy chọn (opt-in) trong tương lai |
| Kiến trúc Lai Local-First Cục Bộ | Office-Compatible Engine | Tuyệt đối 100% cục bộ, không gửi tệp ra ngoài | Apache-2.0 (`docx-preview`), MIT (`jszip`), Apache-2.0 (`xlsx-js-style`) | 0 chi phí máy chủ, chạy hoàn toàn trên Vercel PWA | ĐƯỢC CHỌN LÀM KIẾN TRÚC CHÍNH |

### 2.2. Bằng chứng xác minh chính thức từ nguồn tài liệu gốc

- Microsoft 365 Web / WOPI / CSPP: Chương trình Cloud Storage Partner Program yêu cầu dữ liệu người dùng phải được lưu trữ tĩnh trên đám mây do đối tác sở hữu hoặc thuê, bắt buộc triển khai đầy đủ giao thức xem và chỉnh sửa WOPI và cần xét duyệt riêng từ Microsoft. Nguồn: `https://learn.microsoft.com/en-au/answers/questions/5843153/what-are-the-requirements-to-integrate-microsoft-o` và `https://www.mckennaconsultants.com/does-your-product-qualify-for-the-cloud-storage-partner-program/`.
- Microsoft Office Online Server (OOS): Microsoft công bố ngày ngừng hỗ trợ chính thức là **01/01/2027** (không còn bản vá bảo mật hay sửa lỗi). Nguồn: `https://learn.microsoft.com/en-us/lifecycle/products/office-online-server` và `https://techcommunity.microsoft.com/blog/officeeos/announcing-the-retirement-for-office-online-server/4462402`.
- ONLYOFFICE Docs: Phiên bản Community phát hành theo giấy phép AGPLv3 (Điều 13 yêu cầu công khai mã nguồn ứng dụng web tích hợp, Điều 7 cấm xóa logo) và chính sách thương hiệu chặt chẽ; triển khai thương mại cần mua giấy phép Developer/Enterprise. Nguồn: `https://www.onlyoffice.com/license-faq` và `https://www.onlyoffice.com/blog/2026/05/onlyoffice-license-and-trademark-policy`.
- Collabora Online: Bản CODE dành cho môi trường phát triển/thử nghiệm; môi trường production yêu cầu giấy phép COOL và máy chủ Docker riêng cấp quyền `MKNOD`. Nguồn: `https://forum.collaboraonline.com/t/questions-about-using-collabora-code-in-production-licensing-branding-nextcloud/4033` và `https://railyard.run/blog/self-host-collabora-online/`.
- LibreOffice Headless PDF: Hỗ trợ tốt cả định dạng nhị phân cũ (`.doc`, `.xls`, `.ppt`) nhưng không chạy được trên Vercel Serverless, cần cô lập thư mục profile người dùng (`-env:UserInstallation`) để tránh treo tiến trình đồng thời. Nguồn: `https://thelibreoffice.com/libreoffice-headless-convert/` và `https://dev.to/nice0ness/batch-docx-to-pdf-with-libreoffice-headless-5-things-that-silently-break-k2e`.
- `docx-preview` (`VolodymyrBaydalka/docxjs`, Apache-2.0): Hỗ trợ dựng trực tiếp phân trang theo `sectPr` và `lastRenderedPageBreak`, khổ giấy, lề, header/footer, bảng biểu, ảnh nhúng và style kế thừa OOXML trên trình duyệt. Nguồn: `https://github.com/VolodymyrBaydalka/docxjs`.

## 3. Kiến trúc được chọn cho Buyo

Buyo áp dụng **Kiến trúc Xem trước Lai Local-First Theo Lớp** đặt tại `client/src/services/officePreview/`:

1. **Lớp Cổng Bảo Mật Tiền Xử Lý (`officeSecurity.ts`)**:
   - Kiểm tra chữ ký nhị phân (magic bytes: `PK\x03\x04`, OLE2 `D0 CF 11 E0`, `%PDF-`, `{\rtf`).
   - Quét trực tiếp ZIP Central Directory trước khi giải nén để chặn **ZIP Slip**, **ZIP Bomb** (tỷ lệ nén > 140:1 trên tệp giải nén > 4 MiB hoặc vượt ngưỡng bộ nhớ an toàn), nhận diện tệp mã hóa mật khẩu (`EncryptedPackage`), và phát hiện Macro VBA (`vbaProject.bin`).
   - Kiểm tra chống XXE (`<!DOCTYPE`, `<!ENTITY`, `SYSTEM "file:`) trước khi phân tích XML.
   - Đóng băng hoàn toàn chế độ chỉ đọc và lọc sạch liên kết `javascript:` / `data:text/html`.

2. **Lớp Điều Phối Trung Tâm (`officePreviewEngine.ts`)**:
   - Điều tuyến theo định dạng thực tế, quản lý `AbortSignal` để hủy tác vụ ngay khi đóng hộp thoại, và lưu đệm LRU tối đa 6 tài liệu theo SHA-256 giúp mở lại trong dưới 5ms.
   - Tích hợp sẵn biên mở rộng `RemoteConversionAdapter` (mặc định `enabled: false`, bắt buộc `requiresExplicitUserConsent: true`) để trong tương lai nếu Buyo triển khai dịch vụ chuyển đổi LibreOffice Headless PDF tự chủ có thể gắn vào mà không phá vỡ mã nguồn hiện tại.

3. **Động cơ Word (`wordPreview.ts` + `WordDocumentViewer.tsx`)**:
   - Dùng `docx-preview` (tải lười vào chunk `vendor-office-preview`, không ảnh hưởng bundle chính) để dựng phân trang thực tế, khổ giấy, lề, header/footer, footnotes, bảng và ảnh nhúng.
   - Chẩn đoán phông chữ tiếng Việt cũ (`VNI-*`, `.Vn*`) qua `word/fontTable.xml` và bảo toàn nền giấy trắng trong chế độ Dark Mode.

4. **Động cơ Excel (`excelParser.ts` + `excelPreview.worker.ts` + `ExcelSpreadsheetViewer.tsx`)**:
   - Chạy giải nén và trích xuất bảng tính trên **Web Worker** chuyên biệt ngoài luồng chính, nâng ngưỡng tệp an toàn lên **65 MiB** để mở mượt tệp báo giá 37.1 MB.
   - Đọc danh sách toàn bộ sheet (bỏ giới hạn ẩn 20 sheet), nạp lười từng sheet khi chuyển tab, nâng giới hạn hiển thị lên **5.000 dòng × 120 cột** kèm **ảo hóa viewport** (chỉ dựng khoảng 40 dòng đang hiển thị trong DOM) và thông báo cắt cụt minh bạch nếu vượt ngưỡng.
   - Bổ sung thanh công thức chỉ đọc (`fx`), tìm kiếm trong sheet, zoom, hàng/cột ẩn, freeze panes, hỗ trợ `.csv` UTF-8 BOM và bảo toàn nền trắng bảng tính ở chế độ Dark Mode.

5. **Động cơ PowerPoint (`pptxParser.ts` + `PowerPointSlideViewer.tsx`)**:
   - Dựng canvas slide theo đúng tỷ lệ `p:sldSz` (`16:9`, `4:3`), đọc bảng màu chủ đề (`ppt/theme/theme1.xml`), định vị chính xác shape/textbox/hình ảnh (ObjectURL có thu hồi)/bảng biểu theo tọa độ EMU, kèm thanh slide thu nhỏ, điều hướng bàn phím và ghi chú diễn giả.

6. **Xử lý trung thực định dạng cũ và giới hạn**:
   - Các định dạng nhị phân cũ `.doc`, `.ppt`, `.rtf` được phân loại trung thực là `UNSUPPORTED_LEGACY_BINARY` kèm nút tải tệp gốc, không giả lập sai lệch.
   - Gắn nhãn độ trung thực minh bạch `Chuẩn Office Cục Bộ` (Office-Compatible Engine) và ghi rõ giới hạn về phông chữ hệ thống, SmartArt/biểu đồ phức tạp và giá trị công thức lưu sẵn.

## 4. Rủi ro còn lại và lộ trình nâng cấp tùy chọn

- Phông chữ đặc thù Windows (Calibri, Cambria, VNI) trên macOS/Linux/iOS có thể thay thế bằng phông Unicode tương đương dẫn đến sai lệch ngắt dòng nhỏ so với Microsoft Office desktop.
- Biểu đồ phức tạp, SmartArt, PivotTable động và định dạng nhị phân cũ (`.doc`, `.ppt`) không thể đạt tương đương 100% chỉ bằng mã chạy trên trình duyệt.
- Khi cần độ trung thực cấp bản in cho `.doc`/`.ppt` hoặc biểu đồ nâng cao, bước mở rộng tiếp theo là triển khai một microservice Docker chạy LibreOffice Headless PDF độc lập và kết nối qua `RemoteConversionAdapter` với hộp thoại xin phép người dùng rõ ràng trước khi tải tệp lên.
