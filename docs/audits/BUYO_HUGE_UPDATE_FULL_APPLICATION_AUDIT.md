# BUYO HUGE UPDATE: BÁO CÁO KIỂM TOÁN TOÀN DIỆN ỨNG DỤNG

Ngày lập báo cáo: 24/12/2026
Dự án: Buyo: Gọn việc trọn nhịp
Nhánh hiện tại: `main` tại commit nền `b12aa2ca` cùng 4 tệp tối ưu hóa chưa commit theo quy định an toàn Git
Môi trường sản phẩm đối chiếu: `https://buyo-studio.vercel.app/`
Kho mã nguồn: `https://github.com/gochee-nhdk/Buyo.git`

## A. Tóm tắt điều hành

Đợt kiểm toán và nâng cấp toàn diện này thực hiện rà soát trọn vẹn video kiểm thử thực tế dài 24 phút 21 giây của người dùng, đối chiếu từng hiện tượng quan sát được với mã nguồn hiện hành tại `HEAD` (`b12aa2ca`), kiểm tra chuyên sâu kiến trúc frontend, backend, hiệu năng, bảo mật và cơ chế sao lưu khôi phục.

Kết quả đối chiếu cho thấy phần lớn lỗi lớn xuất hiện trên bản production cũ trong video đã được xử lý triệt để ở chuỗi commit nền `a05d10a4`, `c4f726b8`, `0fa79242`, `a9b0d299` và `b12aa2ca`. Tuy nhiên, quá trình kiểm toán mã nguồn sâu đã phát hiện thêm 4 lỗi gốc rễ vẫn còn tồn tại trực tiếp trong mã nguồn hiện tại và đã được khắc phục hoàn chỉnh trong đợt này:

1. **Lỗi chồng chữ và lệch thanh công cụ định dạng trong QuickNote**: Thẻ tiêu đề `H1`, `H2`, `H3` trong `client/src/index.css` có `line-height` quá hẹp và thiếu `overflow-wrap: anywhere` cùng khoảng cách khối, đồng thời `QuickNoteWindow.tsx` không tính lại tọa độ thanh công cụ chọn văn bản sau khi `applyFormatting` làm tăng chiều cao dòng.
2. **Lỗi cuộn chuột vượt giới hạn năm trong AppleDateTimePicker**: Dù danh sách lưới chọn năm đã được giới hạn về khoảng hợp lý, hai hàm `prevYear` và `nextYear` dùng cho thao tác cuộn chuột trên viên chọn năm vẫn cho phép cuộn lùi về năm `0` hoặc tăng tới năm `9999`.
3. **Lỗi nháy nền trắng Dark Mode trong MapPreviewModal**: Lớp phủ chờ tải sử dụng nền bán trong suốt `dark:bg-[#121216]/80` trong khi thẻ `<iframe>` bản đồ bên dưới hiển thị ngay lập tức ở mức `opacity-100`, gây lóe sáng nền trắng trước khi Google Maps nạp xong.
4. **Chuẩn hóa độ đọc và khoảng cách văn bản tiếng Việt có dấu**: Tăng `line-height` của `H1` lên `1.38`, `H2` lên `1.4`, `H3` lên `1.42` để tránh chạm dấu tiếng Việt và ngắt dòng gọn cho đường dẫn dài.

Toàn bộ cổng kiểm tra chất lượng sau khi sửa đều đạt 100% với mã thoát `0`: `npm run lint` đạt 0 cảnh báo và 0 lỗi trên 166 tệp, `npm test` vượt qua toàn bộ bộ kiểm thử bảo mật backend, 19/19 bộ kiểm thử client và 26/26 ca kiểm thử Vitest, `npm run build:all` đóng gói sạch trong 3.47 giây, và `npm run doctor:check` xác nhận 0 rò rỉ khóa API cùng toàn bộ gói bundle nằm trong ngân sách cho phép. Theo yêu cầu an toàn Git, mọi thay đổi đều được giữ ở trạng thái working tree sạch để người dùng rà soát trước khi commit hoặc đẩy lên kho từ xa.

## B. Phân tích toàn bộ video kiểm thử thực tế

Video kiểm thử thực tế `test lần 1 — bản tối ưu.mp4` có tổng thời lượng 1461.809 giây tương đương 24 phút 21 giây, được ghi nhận trên phiên bản production trước chuỗi bản vá gần nhất. Bảng dưới đây phân loại đầy đủ từng mốc thời gian quan sát được và trạng thái xác minh trên mã nguồn hiện tại.

| Mốc thời gian | Phân hệ | Hiện tượng quan sát trong video | Trạng thái trên mã nguồn hiện tại |
| :--- | :--- | :--- | :--- |
| 00:26 đến 00:36, 12:18 | Điều hướng trang | Nháy khung skeleton khi chuyển qua lại giữa các trang chính | Đã khắc phục bằng cơ chế Keep-Alive trong `AppShell.tsx` ở commit nền |
| 00:39 đến 00:54 | Chuyển đổi giao diện | Hiệu ứng mở vòng tròn đổi theme chạy thừa khi theme kết quả không đổi | Đã khắc phục trong `themeTransition.ts` ở commit nền |
| 01:06 đến 01:18, 24:12 đến 24:18 | Sao lưu tự động | Sinh nhiều ảnh chụp trùng lặp cách nhau vài giây và nút xuất sao lưu bị khóa khi chưa nhập mật khẩu | Đã khắc phục trong `autoBackupManager.ts` bằng chu kỳ 5 phút kết hợp chống trùng SHA-256 và tự động focus ô mật khẩu trong `BackupTab.tsx` |
| 01:21 đến 01:35, 24:21 | Quản lý API Key | Khóa Gemini hợp lệ hiển thị trạng thái lỗi xác thực 403 rồi chuyển xanh sau khi quét lại | Đã gia cố trong `apiKeyHealth.ts`: chặn lỗi 401/403 từ endpoint `generativelanguage` ghi đè trạng thái của khóa Vertex AI Express `AQ.` và tách biệt lỗi mạng với lỗi khóa hỏng |
| 02:02 đến 02:11 | Bảng tài khoản | Mật khẩu bị cắt ngắn bằng dấu ba chấm và biểu tượng con mắt lệch cột | Đã khắc phục ở commit `a9b0d299` và `b12aa2ca` trong `AccountTableRow.tsx` và `WorkspaceTables.tsx` |
| 03:08 đến 03:29 | Trình soạn thảo QuickNote | Bật `H1`, `H2`, `H3` trên dòng văn bản hoặc URL dài gây ép sát khoảng cách dòng và thanh công cụ nổi đè lên chữ | **Đã khắc phục triệt để trong đợt này** tại `client/src/index.css` và `client/src/components/notes/QuickNoteWindow.tsx` |
| 04:12 đến 04:18, 05:05 đến 05:07 | Bộ chọn ngày giờ nhắc việc | Bộ chọn năm cuộn sâu về năm 1970 không phù hợp với lịch nhắc việc tương lai | Lưới chọn năm đã giới hạn ở commit nền; **đợt này khóa nốt thao tác cuộn chuột** trong `AppleDateTimePicker.tsx` về đúng khoảng `MIN_PICKER_YEAR` đến `MAX_PICKER_YEAR` |
| 06:05 đến 06:08, 08:47 đến 09:28 | Biểu mẫu Drawer Tài khoản và Liên kết | Ô Thứ tự STT cho phép nhập số âm như `-18`, `-210000` | Đã xác minh khắc phục hoàn chỉnh trong `AccountDrawerForm.tsx` và `LinkDrawerForm.tsx` với `min={1}`, chặn phím `-`, `+`, `e`, `.` và chuẩn hóa `Math.max(1, Math.floor(...))` |
| 07:25 đến 07:27 | Phân tầng Z-Index | `Drawer` nằm gọn phía trên `QuickNoteWindow` không xung đột lớp | Hoạt động ổn định, không phát sinh lỗi |
| 10:00 | Xem trước Google Maps Dark Mode | Mở khung bản đồ trong Dark Mode bị nháy nền trắng chói trước khi iframe nạp xong | `StoreDrawerForm.tsx` đã có nền tối và fade-in; **đợt này đồng bộ khắc phục nốt** trong `MapPreviewModal.tsx` |
| 12:41 đến 12:52, 23:45 đến 23:49 | Bộ lọc cột PO | Popover lọc cột trạng thái có chiều cao lớn trên màn hình laptop 720p/768p | Đã xác minh `POColumnFilterPopover.tsx` áp dụng `maxHeight: coords.maxHeight` từ `useAnchoredPopover.ts` kèm `overflow-y-auto overscroll-contain` |
| 13:25 đến 13:36, 15:32 đến 15:36 | Công cụ viết AI | Luồng tạo bản nháp nội tuyến và thao tác Sao chép, Chèn dưới, Thay thế | Hoạt động mượt mà, không phát sinh lỗi |
| 16:02 đến 16:09, 16:22 đến 16:24 | Xem trước Excel trong Dark Mode | Chữ trong ô bảng tính bị tối trên nền tối khó đọc | Đã xác minh khắc phục bằng lớp cô lập `.excel-paper-sheet` trong `index.css` và `ExcelSpreadsheetViewer.tsx` giữ canvas giấy trắng chữ đen sắc nét |
| 16:39 đến 16:51, 21:40 đến 21:46 | Xem trước tệp không hỗ trợ | Mở tệp `.exe` và `.buyobackup` hiển thị màn hình dự phòng an toàn | Hoạt động đúng thiết kế |
| 17:20 đến 20:28 | Trình sửa ảnh nội tuyến | Vẽ nét, chèn hình khối, phông chữ tiếng Việt, hiệu ứng chữ, thu phóng và lưu | Hoạt động ổn định |
| 20:53 đến 21:32 | Chuyển sheet Excel | Chuyển qua lại giữa các trang tính gây phân tích lại và tranh chấp dữ liệu | Đã khắc phục bằng bộ nhớ đệm Web Worker và `excelSheetAbortRef` ở commit `0fa79242` |
| 22:32 đến 23:17, 23:53 đến 24:01 | Ngăn kéo chi tiết đơn PO | Chuyển trạng thái đơn, sao chép mã vạch, sửa cột Thực nhận và lưu | Hoạt động chính xác |

## C. Kiểm toán toàn bộ kho mã nguồn

Kho mã nguồn Buyo được tổ chức sạch theo mô hình monorepo 2 phần độc lập:

- **Client tại `client/src`**: Ứng dụng Pure Webapp dùng React, TypeScript, Vite v8.4.5, Zustand và IndexedDB cục bộ. Hệ thống lưu trữ gồm 8 object store trong IndexedDB (`LINKS`, `ACCOUNTS`, `STORES`, `NOTES`, `ATTACHMENTS`, `ACTIVITIES`, `PURCHASE_ORDERS`, `PO_FILES`) tách biệt với cơ sở dữ liệu ảnh chụp tự động `FM_AUTO_SNAPSHOTS_DB`.
- **Server tại `server/src`**: Proxy Node.js hoàn toàn phi trạng thái (stateless), không lưu tài khoản hay dữ liệu nghiệp vụ người dùng. Gồm `app.js` điều phối, `lib/http.js` quản lý CORS, header bảo mật, giới hạn dung lượng, chống ô nhiễm prototype và rate-limit, cùng 2 tuyến `routes/ai.js` và `routes/notifications.js`.
- **Cổng kiểm soát tự động tại `scripts/doctor.mjs`**: Tự động quét rò rỉ `?key=`, chặn vòng lặp import giữa `autoBackupManager.ts` và `dataService.ts`, chặn `eval()` hoặc `new Function()`, kiểm tra khóa API cứng, xác minh chuẩn HSTS preload và CSP trong `vercel.json`, đồng thời kiểm soát ngân sách dung lượng gói production.

Trong quá trình rà soát kho mã nguồn, không phát hiện vòng lặp import tuần hoàn, không có mã thực thi động trái phép và không còn mã thừa từ kiến trúc desktop cũ.

## D. Cải thiện UX và UI

Toàn bộ các điểm lệch giao diện phát hiện từ video và kiểm toán mã nguồn đã được chuẩn hóa theo nguyên tắc Apple HIG Solid-Surface không viền, đồng bộ giữa Light Mode và Dark Mode:

- **Khả năng đọc tiêu đề tiếng Việt trong QuickNote**: Cập nhật `client/src/index.css` cho `H1`, `H2`, `H3` với `line-height` lần lượt `1.38`, `1.4` và `1.42`, bổ sung khoảng cách khối dọc nhẹ và `overflow-wrap: anywhere` để đường dẫn dài không phá vỡ bố cục hoặc dính dòng.
- **Định vị lại thanh công cụ chọn văn bản**: Trong `QuickNoteWindow.tsx`, bổ sung `requestAnimationFrame(() => handleEditorSelect())` ngay sau khi thực thi `applyFormatting` để thanh công cụ luôn dịch chuyển lên phía trên khung chữ mới sau khi cỡ chữ tăng từ nội dung thường lên `H1`, `H2`, `H3`.
- **Loại bỏ chớp sáng Dark Mode trên bản đồ**: Cập nhật `MapPreviewModal.tsx` dùng lớp nền đặc `bg-[#f2f2f7] dark:bg-[#121216]` kết hợp hiệu ứng chuyển `opacity-0` sang `opacity-100` trên thẻ `<iframe>`, đồng bộ hoàn toàn với `StoreDrawerForm.tsx`.
- **Giới hạn phạm vi chọn năm thực tế**: Cập nhật `AppleDateTimePicker.tsx` định nghĩa hằng số `MIN_PICKER_YEAR` và `MAX_PICKER_YEAR`, áp dụng đồng bộ cho cả lưới chọn năm và thao tác cuộn chuột `prevYear`/`nextYear`.
- **Đồng bộ các thành phần đã hoàn thiện ở commit nền**: Bảng tài khoản hiển thị đầy đủ mật khẩu không dấu ba chấm với cột icon con mắt thẳng hàng, thẻ kết quả nhập sao lưu dùng bề mặt đặc Apple HIG và nhãn chiến lược tiếng Việt, bảng tính Excel trong Dark Mode giữ nguyên nền giấy trắng chữ đen dễ đọc.

## E. Hoạt ảnh và chuyển động

Hệ thống chuyển động của Buyo tuân thủ chặt chẽ chuẩn Solid-Surface Anti-Lag:

- **Không sử dụng `backdrop-filter` hay hiệu ứng làm mờ GPU**: Kết quả quét toàn bộ `client/src` và bài kiểm thử tự động `motionGuardian.test.ts` xác nhận `index.css` có `0` khai báo `backdrop-filter` và `0` khai báo `filter: blur()`. Mọi lớp nền nổi, popover và thanh tiêu đề đều dùng bề mặt đặc độ tương phản cao nhằm giảm tải GPU.
- **Chuyển động nhất quán bằng thuộc tính GPU-composited**: Các hộp thoại, popover lọc cột PO và bộ chọn ngày giờ đều sử dụng `useAnimatedPresence` kết hợp `motionTokens.duration.exit` và `transition-[opacity,transform]` để tránh tính toán lại layout trên luồng chính.
- **Chế độ máy yếu**: Tùy chọn `lowPowerMode` trong `useUiStore` cho phép tắt toàn bộ chuyển động khi cần tiết kiệm pin và tài nguyên, đồng thời được bảo toàn đầy đủ qua chu trình sao lưu và khôi phục.

## F. Hiệu năng hệ thống

Hiệu năng runtime và dung lượng tải xuống được xác minh qua kiến trúc mã nguồn và kết quả build thực tế của Vite v8.4.5:

- **Tách gói mã nguồn hợp lý và đạt chuẩn ngân sách**:
  - Gói JS chính `index-BDjtjxQh.js`: `361.49 kB` nguyên bản, `98.91 kB` gzip theo Vite (`95.84 KB` gzip theo chuẩn đo KiB của `doctor.mjs`), thấp hơn nhiều so với trần `165 KB`.
  - Gói CSS chính `index-J6p3mo35.css`: `379.20 kB` nguyên bản, `52.48 kB` gzip, nằm trong trần `60 KB`.
  - Các mô đun nặng như `excelPreview.worker`, `pdf.worker`, `ImageEditorModal`, `PurchaseOrdersPage`, `SettingsPage`, `QuickNoteWindow` đều được tách chunk và tải lười theo nhu cầu.
- **Tối ưu RAM, CPU và GPU**:
  - `ExcelSpreadsheetViewer.tsx` ảo hóa danh sách dòng theo cửa sổ hiển thị với `OVERSCAN_ROWS = 14`, chỉ dựng DOM cho vùng nhìn thấy thay vì toàn bộ hàng nghìn dòng Excel.
  - `useAnchoredPopover.ts` theo dõi vị trí hoàn toàn theo sự kiện (`ResizeObserver`, `scroll`, `resize`, `visualViewport`) và gom nhịp trong một `requestAnimationFrame` duy nhất, không dùng vòng lặp polling chạy ngầm.
  - Việc phân tích tệp Excel diễn ra trong Web Worker riêng biệt kèm cơ chế hủy tác vụ cũ bằng `excelSheetAbortRef` giúp luồng giao diện không bị đơ khi chuyển sheet liên tục.

## G. Các vấn đề chức năng

Kiểm tra các luồng nghiệp vụ trọng yếu cho kết quả như sau:

- **Trình soạn thảo ghi chú và công cụ viết AI**: Lỗi nhảy bố cục thanh công cụ khi chuyển định dạng `H1`, `H2`, `H3` đã được xử lý triệt để. Cơ chế bảo toàn khoảng trắng trong danh sách kiểm tra (`checklistSpacePreservation.test.ts`) và thực thể văn bản phong phú (`noteRichEntities.test.ts`) đều vượt qua kiểm thử.
- **Quản lý hạn mức và sức khỏe khóa AI Gemini**: `apiKeyHealth.ts` kiểm tra khóa tuần tự với độ trễ giãn cách `300ms` để tránh tự gây lỗi `429`, lưu mô hình hoạt động tốt nhất theo từng khóa, và không cho phép phản hồi `401`/`403` từ endpoint `generativelanguage` làm hỏng trạng thái của khóa Vertex AI Express `AQ.`. Bộ kiểm thử `apiKeyHealth.test.ts` và 11 ca kiểm thử trong `aiResourceManager.spec.ts` đều đạt.
- **Quản lý đơn hàng PO**: Bộ lọc đa cột, sắp xếp, phân tích tệp PO (`poParser.test.ts`) và tính toán ngày giao hàng tiếng Việt hoạt động chính xác, popover bị giới hạn chiều cao theo viewport và cô lập cuộn bằng `overscroll-contain`.
- **Biểu mẫu tài khoản, liên kết, cửa hàng**: Kiểm tra đầu vào chặt chẽ cho trường `STT`, chuẩn hóa URL và chống trùng mã cửa hàng trước khi lưu.

## H. Bảo mật và bảo vệ dữ liệu

Kiểm toán bảo mật đối chiếu theo các tiêu chuẩn phòng thủ chủ động cho cả client và backend:

- **Mã hóa bí mật cục bộ trên trình duyệt**: Mật khẩu tài khoản, mật khẩu ghi chú khóa, kho khóa Gemini API, cấu hình SMTP và email nhắc việc đều được niêm phong bằng `AES-GCM-256` với tiền tố `fmv2:` thông qua `localSecretVault.ts`. Không lưu bí mật dạng bản rõ trong `localStorage`.
- **Chống rò rỉ khóa API**: `doctor.mjs` xác nhận 0 đường dẫn chứa `?key=`, mọi lệnh gọi Gemini đều truyền khóa qua header `x-goog-api-key`. Backend `routes/ai.js` che ẩn tự động chuỗi khóa `AIza...`, `sk-...`, `AQ....` trong log bằng `redactSecrets` và dẫn xuất khóa cache bằng `HKDF-SHA256` kèm muối ngẫu nhiên mỗi phiên.
- **Phòng vệ backend toàn diện**:
  - `server/src/app.js` và `lib/http.js` áp đặt `ALLOWED_HTTP_METHODS`, kiểm tra chặt chẽ `Origin` trên môi trường production, chặn đệ quy JSON quá sâu (`MAX_JSON_DEPTH = 12`, `MAX_JSON_NODES = 10000`), lọc khóa ô nhiễm prototype (`__proto__`, `constructor`, `prototype`), và đính kèm đầy đủ header bảo mật OWASP (`Strict-Transport-Security` có `includeSubDomains; preload`, `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`).
  - `server/src/routes/notifications.js` chặn triệt để tấn công SSRF vào SMTP bằng cách kiểm tra IPv4 riêng tư, IPv6 mở rộng, địa chỉ ánh xạ IPv4-trong-IPv6, ký hiệu IP thay thế dạng thập phân hoặc bát phân (`2130706433`, `0177.0.0.1`), và chặn header injection (`\r`, `\n`, `\0`).
- **Kiểm chứng chống tấn công**: Bộ kiểm thử `server/src/__tests__/server.test.js`, `client/src/services/security-verification.test.ts` và `client/src/services/vault.test.ts` đều vượt qua 100%.

## I. Sao lưu và khôi phục dữ liệu

Cơ chế sao lưu phiên bản `v1.3` định dạng `.buyobackup` trong `client/src/services/backupService.ts` đã được kiểm toán và xác minh qua vòng lặp tổng hợp `BACKUP -> VERIFY -> RESTORE -> COMPARE` trong `backupService.test.ts`:

- **Độ phủ toàn bộ dữ liệu người dùng**:
  - Toàn bộ 8 kho IndexedDB được chụp ảnh nhất quán trong một giao dịch đọc nguyên tử: Liên kết, Tài khoản, Cửa hàng, Ghi chú kèm việc cần làm, Tệp đính kèm, Nhật ký hoạt động, Đơn hàng PO và Tệp gốc PO (`PO_FILES`).
  - Toàn bộ cấu hình `localStorage` và trạng thái Zustand: Hồ sơ công ty kèm logo PNG, mẫu ghi chú tùy chỉnh, cài đặt nhắc nhở PO, giao diện sáng tối, chế độ máy yếu, trạng thái thanh bên, tùy chọn xuất mật khẩu Excel, nhà cung cấp email, mô hình AI ưu tiên và tùy chọn ẩn danh thống kê.
  - Dữ liệu bí mật tùy chọn mã hóa bắt buộc bằng mật khẩu người dùng với `AES-GCM-256` gắn AAD và `headerChecksum`.
- **Toàn vẹn dữ liệu và chống hỏng cơ sở dữ liệu**:
  - Chống trùng tệp nhị phân bằng băm `SHA-256` trên byte gốc cho cả tệp đính kèm và PDF PO, đồng thời cập nhật lại tham chiếu `data-file-id` và `fileRefId`.
  - Mọi tệp sao lưu bị sửa đổi dù chỉ 1 byte ở blob nhị phân đều bị từ chối sạch sẽ trước khi chạm vào dữ liệu hiện có.
  - Trước khi khôi phục, hệ thống luôn tạo ảnh chụp an toàn lưu trên đĩa tại `FM_AUTO_SNAPSHOTS_DB`. Nếu xảy ra lỗi hết dung lượng `QuotaExceededError` giữa chừng khi ghi IndexedDB hoặc `localStorage`, cơ chế rollback nguyên tử khôi phục nguyên trạng cả 8 kho dữ liệu lẫn bộ nhớ đệm vault mà không gây nhiễm chuỗi mã hóa `fmv2:`.
- **Tương thích ngược**: Khôi phục tệp sao lưu cũ `v1.2` định dạng `.fmbackup` không chứa `poFiles` vẫn giữ nguyên liên kết `fileRefId` cục bộ sẵn có và tự động nâng cấp mã băm tệp đính kèm lên `SHA-256` byte gốc.

## J. Danh sách tệp đã thay đổi

Trong đợt kiểm toán và tối ưu hóa trực tiếp này, có đúng 4 tệp mã nguồn được chỉnh sửa tối giản, tập trung vào nguyên nhân gốc rễ, cộng thêm tệp báo cáo kiểm toán này:

1. `client/src/components/notes/QuickNoteWindow.tsx` (+4 dòng): Bổ sung `requestAnimationFrame(() => handleEditorSelect())` sau `applyFormatting` để định vị lại thanh công cụ nổi ngay khi áp dụng định dạng `H1`, `H2`, `H3` hoặc danh sách.
2. `client/src/components/ui/AppleDateTimePicker.tsx` (+5 dòng, -3 dòng): Khai báo `MIN_PICKER_YEAR` và `MAX_PICKER_YEAR`, đồng bộ giới hạn cho cả danh sách lưới chọn năm và thao tác cuộn chuột `prevYear`/`nextYear`.
3. `client/src/components/ui/MapPreviewModal.tsx` (+5 dòng, -3 dòng): Chuyển lớp phủ chờ tải bản đồ sang màu nền đặc `bg-[#f2f2f7] dark:bg-[#121216]` và ẩn `<iframe>` bằng `opacity-0` cho tới khi `onLoad` hoàn tất để triệt tiêu nháy trắng Dark Mode.
4. `client/src/index.css` (+21 dòng, -3 dòng): Tăng `line-height` cho `H1` (`1.38`), `H2` (`1.4`), `H3` (`1.42`) trong trình soạn thảo QuickNote, thêm khoảng cách khối dọc và `overflow-wrap: anywhere`.
5. `docs/audits/BUYO_HUGE_UPDATE_FULL_APPLICATION_AUDIT.md` (tệp mới): Báo cáo kiểm toán toàn diện tiếng Việt từ Mục A đến Mục L.

Tổng biến động mã nguồn theo `git diff --stat`: `4 files changed, 35 insertions(+), 9 deletions(-)`.

## K. Kết quả kiểm thử và xây dựng

Toàn bộ lệnh kiểm chứng được thực thi trực tiếp tại thư mục gốc `D:\Buyo` sau khi hoàn tất chỉnh sửa:

| Lệnh kiểm tra | Mã thoát | Kết quả thực đo |
| :--- | :---: | :--- |
| `npm run lint` | `0` | Kiểm tra cú pháp toàn bộ `server/src`, đồng bộ kiểu `sf-symbols-lib`, `tsc --noEmit` đạt sạch, `oxlint src --quiet` báo `0 warnings` và `0 errors` trên `166 files` với `96 rules` trong `80ms` |
| `npm test` | `0` | Backend: toàn bộ kiểm thử server phi trạng thái và bảo mật chống tấn công đạt. Client custom runner: `19 passed, 0 failed` trong `3.96s`, bao gồm `backupService.test.ts` (3930ms), `security-verification.test.ts` (3060ms), `motionGuardian.test.ts`, `apiKeyHealth.test.ts`, `releaseQa.test.ts`. Vitest v5.1.2: `2 passed (2)`, `26 passed (26)` trong `908ms` |
| `npm run build:all` | `0` | Backend sẵn sàng; Client Vite v8.4.5 biến dịch `7213 modules` và đóng gói production hoàn tất trong `3.47s` |
| `npm run doctor:check` | `0` | `Zero ?key= URL leaks`, toàn bộ bộ lọc chống hồi quy và chuẩn bảo mật 2026 đạt, toàn bộ gói production nằm trong ngân sách dung lượng |

**Giới hạn kiểm thử được ghi nhận trung thực**:
- Phiên kiểm chứng này chạy hoàn toàn trên môi trường tự động cục bộ bằng Node.js, TypeScript, Vite và bộ kiểm thử đơn vị/tích hợp giả lập IndexedDB, chưa thực hiện đo Core Web Vitals (LCP, INP, CLS) trực tiếp trên trình duyệt thật hay kiểm thử tương tác tay trên thiết bị di động vật lý.
- Quá trình kiểm chứng video dựa trên bản ghi thực tế do người dùng cung cấp đối chiếu trực tiếp với mã nguồn hiện hành tại `D:\Buyo`.

## L. Các hạng mục còn tồn đọng và đề xuất tiếp theo

1. **Tệp chưa theo dõi không liên quan trong thư mục gốc**: Tệp `h origin main` đang ở trạng thái untracked trong `git status`. Theo quy tắc an toàn, tệp này được giữ nguyên không xóa; người dùng nên tự kiểm tra và xóa thủ công nếu đây là tệp phát sinh nhầm từ lệnh terminal trước đó.
2. **Giới hạn của bộ giới hạn tần suất lưu trên RAM ở backend**: `RATE_LIMIT_BUCKETS` trong `server/src/lib/http.js` chạy trên bộ nhớ từng instance và sẽ đặt lại khi serverless khởi động lạnh. Khi lưu lượng tăng cao cần triển khai đa instance chặt chẽ hơn, nên chuyển sang kho phân tán như Upstash Redis hoặc Vercel KV.
3. **Kiểm thử trình duyệt thực tế sau khi triển khai**: Sau khi người dùng rà soát diff, tự commit và triển khai lên `https://buyo-studio.vercel.app/`, nên kiểm tra nhanh lại 4 điểm vừa chỉnh trên trình duyệt thật gồm: định dạng `H1`/`H2`/`H3` trên văn bản dài trong QuickNote, cuộn chuột chọn năm trên `AppleDateTimePicker`, mở `MapPreviewModal` ở Dark Mode, và xác nhận lại danh sách API Key thực tế.
4. **Trạng thái Git theo quy định an toàn**: Chưa thực hiện `git commit`, `git push`, `git merge` hay triển khai sản phẩm tự động. Người dùng toàn quyền kiểm tra `git diff` trước khi lưu commit.
