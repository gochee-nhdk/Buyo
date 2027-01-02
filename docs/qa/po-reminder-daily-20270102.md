# QA nhắc lịch PO theo ngày – 02/01/2027

## Nhận diện và phạm vi

Baseline PR #67 `0da259f4e58e8b6fa77ae0219b529811f0c53406` (tree `9c2385cc4b7f6418dbad21356f45a04c3af40a22`). Bản vá local, chưa đẩy hoặc merge. Runtime tree `75d302fac8f8c4799a2f1ec65366cb4c3268b8f0`. Dữ liệu PO giả lập ở Chromium 158.0.8127.0, Node 24.24.0; `page.clock.setFixedTime` xác định giờ Việt Nam. Trang PO thực chạy Vite local; kiểm tra thao tác dịch vụ thật, thông báo thật trong UI, IndexedDB thật, 2 tab; tạo fixture trực tiếp qua `poService` và mô phỏng restore bằng transaction IDB, không thay cho việc test màn hình restore đầy đủ. Chặn yêu cầu API/SMTP và truy cập ngoài loopback.

## Lỗi và nguyên nhân gốc

- Tính năng được mô tả là tổng hợp một lần mỗi sáng. Baseline: gửi tổng hợp cho PO quá hạn A; thêm B quá hạn, chuyển giờ +11 phút và mở lại trang; B lại nhận `lastOverdueDate` cùng ngày. `FIRED_DEDUPE_TTL_MS` chỉ 10 phút trong khi ý nghĩa nhắc PO theo lịch ngày. Đánh dấu từng PO không ngăn tổng hợp thứ hai khi phát sinh PO mới hoặc restore bản trước thông báo.
- Khi restore dữ liệu cũ của PO đến hạn sau 12 phút, D-0 bị phát lại: ca đối kháng FAIL trên bản sửa tổng hợp trung gian. Sau đó mở rộng chính sách khử lặp đến cả D-0/D-1.
- Luồng tổng hợp cũ đánh dấu đã phát trước khi từng ghi PO hoàn tất; việc cập nhật từng dòng độc lập tạo lỗi ghi một phần và chặn thử lại. Tái hiện trên baseline chính xác: lỗi QuotaExceededError ở PO thứ hai, PO thứ nhất giữ marker, PO thứ hai không có marker, log đã ghi; thử lại sau khi bỏ lỗi vẫn không xử lý PO thứ hai. Luồng nhắc D-0/D-1 cũ truyền snapshot `remindedAt` đã đọc trước đó vào cập nhật PO; reschedule, nhận hàng hoặc sửa metadata có thể khiến dấu nhắc lỗi thời. Bản vá kiểm tra lại trạng thái, lịch giao, workspace và khóa trước khi ghi thật.

## Sửa hệ thống

Giữ dấu khử lặp PO theo ngày Việt Nam và phạm vi DB workspace, giữ TTL riêng của nhắc ghi chú; lấy lại dữ liệu hiện hành, kiểm tra điều kiện trước khi claim, cập nhật lịch nhắc của toàn bộ tổng hợp bằng một transaction nguyên tử có điều kiện so sánh dữ liệu. Chỉ đánh dấu đã phát sau khi commit thành công; các ghi thất bại hoặc bị hủy không được ngăn thử lại. Giữ sắp xếp PO và dấu nhắc trước, không đổi logic tính giá hay các thao tác bắt buộc khác. Không đổi schema hoặc migration cơ sở dữ liệu.

## Kết quả đã đo

Baseline trước sửa: ca trùng tổng hợp FAIL, ca trùng D-0 sau restore FAIL (bản sửa tổng hợp trung gian). Bản cuối: lần đầu, +11 phút reload, hai tab, restore metadata cũ, workspace giả lập riêng, ngày tiếp theo, D-0, D-1 lúc 16:00, reschedule, lỗi QuotaExceededError thật trong IDB transaction và thử lại đều PASS. 3 hồi quy unit thêm: nguyên tử + một lần/ngày, reschedule/đã nhận + bảo toàn metadata, workspace/khóa. Full local lint, root 11/11, server, 29/29 standalone, 552/552 Vitest/58 files, build, Doctor PASS trên runtime tree cuối. Camera/toast 2/2 desktop và mobile giả lập PASS (giữ thông báo trong 15,5 giây và mở đúng PO); 9/9 browser-smoke và hồi quy sidebar desktop/mobile PASS, lần thử đầu không chạy do Vite preview trùng tiến trình, lần tiếp theo thiếu trình duyệt Playwright mặc định; dùng biến `BUYO_CHROMIUM_EXECUTABLE` chính thức, không đổi assertion. Startup 321.03 KiB gzip/21 assets (<330). Lần full local trước đó trên cùng tree: `noteMarkdown.test.ts` 260.16 ms >200 ms (FAIL, giữ log), lần tiếp theo bị ngắt do môi trường/network npm update notifier (không tính PASS); chạy lại không thay ngưỡng, tắt update notifier của npm, PASS. Không suy diễn nguyên nhân lỗi timing khi chưa cô lập hoàn toàn.

Benchmark 253 PO tối giản, 3 hồ sơ mới mỗi bản: trước 2774/2791/1888 ms (median 2774), sau 835/653/575 ms (median 653); 253→1 readwrite transactions, 255→3 readonly transactions trong một lần scan; 253/253 PO có marker đúng. Đây là một benchmark Chromium local trên máy chia sẻ, không phải INP toàn app/thiết bị thật. Có lần thử ban đầu sau sửa đo 751 ms rồi timeout điều hướng trang ở lần 2; giữ log, không dùng làm bộ 3 lần cuối. Thời gian đo phụ thuộc tải, số transaction là kết quả trực tiếp.

## Giới hạn

Không gửi thư thật, không đo hiệu suất điện thoại thật, không kiểm thử Safari/iOS/Android thực. Khử lặp trong profile local có Web Locks; nếu browser mất Web Locks hoặc localStorage hỏng, việc phối hợp giữa tab khác nhau với tập PO không giao nhau/restore toàn bộ chưa được chứng minh. Không bảo đảm exactly-once của hệ thống SMTP nối mạng hoặc trường hợp ứng dụng bị tắt sau commit trước notification; bản vá ưu tiên không gửi trùng. Một digest gồm snapshot hợp lệ ở thời điểm gửi; PO phát sinh sau đó chờ ngày tiếp theo. Không chạm dữ liệu thật. Không báo release hoàn toàn sẵn sàng.

## Tái hiện

`npm run lint && npm run test && npm run build:all && npm run doctor:check`. Trong `client`, chạy `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4196 --strictPort`, chạy từ repo `BUYO_URL=http://127.0.0.1:4196/ node scripts/po-reminder-daily-browser.mjs` (Chromium Playwright, có thể đặt `CHROMIUM_EXECUTABLE_PATH`). Các log của baseline, thử lại, raw benchmark và patch được lưu trong gói QA. Bản test thêm vào CI Vite dev theo workflow hiện hành.
