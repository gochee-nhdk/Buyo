# Rà soát an toàn dữ liệu khi phục hồi và xóa ghi chú (02/01/2027)

Baseline main d3430794d5202b971bb10306ca4f3bee5eaf167b (PR #67, tree a181e5e60a2b3ca72274eadb00606f347ba05e98). Bản vá runtime và test: tree 921ead59c61192a61454107698727e5115da2de7. Chỉ kiểm thử local Chromium 158 với hồ sơ mới, dữ liệu giả lập, HTTP ngoài loopback bị chặn; không ghi dữ liệu production.

## Lỗi tái hiện và nguyên nhân

Ba trường hợp độc lập dẫn đến cùng một hậu quả: ghi chú chứa thẻ tệp nhưng IndexedDB không còn byte gốc. Dùng tệp 524288 byte, SHA-256 5f7a26e1d78cd171b1aab0208da133e996c75285b94aa8ef06c6578ea0b26903. Phép thử điều khiển thời điểm thông qua estimate() ở giao diện nhập backup sau chụp/staging và callback đọc IndexedDB trong luồng dọn tệp; thao tác chính vẫn thực hiện bằng các điều khiển UI thật giữa hai tab.

- Khi khôi phục sạch, sau thời điểm chụp dữ liệu, tab B thêm ghi chú mới tham chiếu cùng blob với ghi chú A. Bản cũ báo nhập thành công nhưng chỉ còn B nhắc đến tệp, kho attachment rỗng. Kiểm tra từng ID thay đổi không bao quát bản ghi mới ngoài kế hoạch ghi.
- Nhập “Bỏ qua trùng” tái sử dụng định danh blob đã có. Sau staging, người dùng xóa ghi chú cuối cùng còn tham chiếu blob; bản cũ báo thành công, tạo lại ghi chú A với tham chiếu thiếu byte. Tệp dedup không thuộc kế hoạch ghi nên không được khóa bằng điều kiện đọc.
- Xóa ghi chú A, dọn orphan đọc danh sách ghi chú, tab B đính kèm cùng blob sau khi đọc. Bản cũ xóa blob dựa trên danh sách cũ, làm B mất tệp. Phép kiểm tra và lệnh xóa không ở cùng một giao dịch.

## Sửa hệ thống
- Snapshot guard tùy chọn trong readwrite transaction: đọc toàn bộ tập thành viên và so sánh giá trị đã chụp, bao gồm bản ghi mới/xóa và cả kho không có delta ghi. Mọi điều kiện phải qua trước khi queue writes. Dùng kiểm tra tất cả chín kho với khôi phục sạch; kiểm tra kho tệp gốc và thư mục PO cho nhập không thay thế; rollback bảo vệ năm kho liên quan đồ thị tham chiếu. Giữ cơ chế delta và per-ID cho thao tác không yêu cầu snapshot.
- Dọn orphan theo một batch: đọc các attachment ứng viên trong một giao dịch read-only; chỉ ghi xóa khi điều kiện toàn bộ tập ghi chú và bản ghi attachment đúng trong giao dịch readwrite chung. Bất kỳ xung đột nào giữ lại toàn bộ byte ứng viên; cache URL chỉ thu hồi sau commit. Không tự xóa các orphan lịch sử và không thay đổi schema.
- Bảo toàn chỉnh sửa độc lập không thuộc kho nhạy cảm khi dùng overwrite, restore không xung đột vẫn hoạt động, file upload đang chuẩn bị khi restore xong có thể gắn vào nội dung đã khôi phục nếu note và quyền vẫn hợp lệ và ghi nguyên tử thành công. Không khẳng định mọi hành vi đồng thời bị cấm.

## Xác minh
- Bản baseline: 3 lỗi tái hiện; 4 đối chứng đạt (chỉnh sửa cùng note bị từ chối, upload đang chuẩn bị, overwrite giữ ghi chú khác, restore không xung đột). Các log ban đầu và lần thử trung gian được giữ.
- Bản vá đã gom batch cuối: 15/15 Chromium local (9 desktop, 6 mobile mô phỏng), tệp nguyên vẹn bằng SHA-256 và tải xuống thực tế; 6/6 nhóm backup binary, 6/6 nhóm đa tab/PIN, 10 nhóm smoke bản build đều PASS.
- Thử tải 96 MiB dữ liệu thật giả lập chia bốn tài liệu, backup 134234877 byte. Fresh import SHA chính xác bốn tệp; clean restore trên hồ sơ đã có 96 MiB và một ghi chú mới ngoài backup (ghi chú này thực sự bị loại theo lựa chọn clean restore), SHA bốn tệp vẫn đúng. Thời gian một lần kiểm chứng trong môi trường chia sẻ: lưu 1697 ms, xuất 9109 ms, nhập fresh 5491 ms, clean restore 5362 ms. Không có phép đo đối chứng trước-sau đồng điều kiện cho tốc độ; không tuyên bố tăng tốc.
- npm test (554/554 Vitest, 58 file; 29/29 standalone, bao gồm ba kiểm tra mới trong backup; 11/11 root, backend security PASS), npm run lint, npm run build:all, npm run doctor:check đều PASS. Startup gzip 321.70 KiB/330 KiB. CI mới phải chạy sau khi tạo PR; chưa merge/deploy.
- Bản vá không khôi phục được byte đã mất trước đây. Khi có xung đột, người dùng cần giữ tab mới nhất, ổn định dữ liệu, thử lại import; không xóa hồ sơ. Snapshot so sánh metadata và Blob size/type trong transaction; SHA nguồn được xác minh trong luồng import và trong test, không có cơ chế băm toàn bộ blob đồng bộ bên trong IDB. Chưa thử iOS/Safari thật, nhiệt/phần cứng, SMTP/AI thực hay toàn bộ kịch bản crash/mất điện. Không chứng nhận phát hành công khai.

## Tái hiện
Trong repo checkout chính xác, npm run install:ci; khởi động Vite dev tại loopback 4196, đặt CHROMIUM_EXECUTABLE_PATH vào Chromium tương thích với playwright-core; chạy:
```bash
for mode in shared-after-snapshot text-after-snapshot held-upload unrelated-overwrite replace-control skip-after-delete cleanup-after-read cleanup-control skip-control; do
  BUYO_URL=http://127.0.0.1:4196 BUYO_CASE="$mode" node scripts/backup-attachment-concurrency-browser.mjs
done
for mode in shared-after-snapshot held-upload replace-control skip-after-delete cleanup-after-read cleanup-control; do
  BUYO_URL=http://127.0.0.1:4196 BUYO_MOBILE=1 BUYO_CASE="$mode" node scripts/backup-attachment-concurrency-browser.mjs
done
npm test && npm run lint && npm run build:all && npm run doctor:check
```
