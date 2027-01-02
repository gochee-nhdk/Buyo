# Đồng nhất lựa chọn dạng pill

## Baseline đã kiểm chứng

Production sau PR #66, build `9b8d15aa749e`, 1540×900 Chromium, dark mode, hồ sơ cô lập. Rê chuột API Key khi Giao diện đang chọn: nền nút API Key từ rgba(0,0,0,0) thành rgba(255,255,255,0.08); đúng hai mặt pill như ảnh người dùng. Theme Theo giờ khi Tối đang chọn vẫn transparent. Mỗi track chỉ có một aria-selected, kích thước pill/nút đã chọn 30/30 px, nên đây không phải lỗi state chọn hai tab. Root cause: `quietInactiveHover` chỉ áp dụng ở AppearanceTab; common SegmentedNavigation và PO custom vẫn gắn hover:bg, với lớp dark global chuyển hover đen thành trắng 8%; forceDark/forceLight và BuyoBooth countdown cũng có hover fill riêng.

## Bản sửa

- Quy tắc chung của SegmentedNavigation: duy nhất một indicator di chuyển; tất cả nút chọn phải trong suốt, hover đổi màu chữ/icon và giữ motion/focus ring. Bỏ cờ chỉ áp dụng Theme, áp dụng mặc định cho Settings, Workspace, QuickPaste, Excel, Camera và BuyoBooth ở cả forceDark/forceLight. Không thay đổi cơ chế theme iris, route, logic lựa chọn hoặc quyền truy cập.
- Kiểm tra các triển khai pill khác: PO status/view, PO column sort và BuyoBooth countdown loại bỏ nền hover thứ hai. PO status/view và sort có min-height 30/44px và nội dung tự nở, không cố định chiều cao nhỏ hơn pill touch. Không thay đổi filter độc lập, danh sách, card, truy vấn hay các nút action vốn cần hover surface riêng. Note/To-do, Shield lock method, template type, Excel duplicate strategy, OCR inspector và alignment image editor đã không dùng hover fill ở nút pill; giữ các màu active có chủ đích.
- Thêm marker `data-single-pill` cho đường dẫn thay đổi; SSR kiểm tra cả default, forced dark, forced light không còn hover:bg, chỉ một selected và một tabbable. Static release gate cũ đòi prop quietInactiveHover, thay bằng điều kiện mạnh hơn ở primitive chung (không hover:bg và vẫn dùng shared track/indicator), giữ kiểm tra off-brand color. Thêm gate browser thực tế.

## Xác minh local đang tiếp tục

Lint/backend/11 root, 29 standalone, 548/548 Vitest tại 57 files, build, Doctor PASS; startup 320,53 KiB gzip (20 refs) so với baseline 320,59; deployment 92,18 MiB raw. Lượt đầu standalone 28/29 do static guard yêu cầu prop cũ; sau cập nhật hợp đồng, chạy lại toàn bộ PASS. Lượt browser đầu: Settings/Appearance/Workspace/QuickPaste/Excel dark PASS, PO sort fixture thất bại vì danh sách trống không render column headers. Bổ sung tạo PO synthetic qua UI, không bỏ assertion, chạy lại. Không khẳng định đạt tuyệt đối Apple native hoặc mọi thiết bị phần cứng.

## Kết quả browser cuối

36/36 PASS trên 1540 dark desktop, 1280 light desktop và 390 dark touch: Settings header (đúng hover API Key), Appearance, Workspace, QuickPaste, Excel, PO sort/status/view, Camera dark/physical-white, BuyoBooth tabs và countdown. Kiểm tra một selected, background transparent cả hover, pill geometry <=1,5 CSS px, vùng chạm 44px, chọn qua nút thật. Fixture PO qua UI chọn ngày tương lai để cô lập gate. Lượt PO có ngày giao hôm nay đã phát hiện một lỗi khác: actionable reminder HUD chặn camera mode selector; không bỏ qua, bổ sung cơ chế độc lập và bộ test riêng. Gate mới chạy trên bản build thử nghiệm, chưa push/merge.
