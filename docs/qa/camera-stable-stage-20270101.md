# Camera và BuyoBooth: bố cục ổn định (2027-01-01)

## Phạm vi và baseline

Ảnh người dùng ngày 01/01 cho thấy toolbar Camera mở filter làm vùng chụp thu nhỏ, BuyoBooth nhiều hàng điều khiển. Chỉ dùng camera tổng hợp Chromium và dữ liệu QA cô lập, không dùng ảnh cá nhân hay dữ liệu production. Baseline: tree PR #66 đã ghép `8be733179ca07ff399c383a7f9188e8d74758b07`, chưa merge.

Đo hình chữ nhật chứa video thực theo tỉ lệ nguồn (object-contain), không chỉ box wrapper. Camera 1540×860: vùng hình cao 658 → 600 px khi mở filter/timer (−58 px). 844×390: 180 → 122 px (−32,2%). 390×844 và 320×640: ảnh vẫn cùng chiều rộng nhưng dịch xuống 31 px. BuyoBooth 1540×860 layout → film: 479 → 426,09 px; 320×640: 235 → 195 px. Root cause: hàng công cụ tùy chọn được đưa vào flex main layout (order:-1), nhóm film family là hàng bổ sung, cùng các card label dài làm chiều cao rail thay đổi. Stage flex-1 bị tính lại. Một lần sửa đầu tiên vẫn còn lệch 13,45 px khi card film bọc thêm dòng; đã đo riêng heading, context và rail, sửa chiều cao tối thiểu theo card dài. Ngoài ra ảnh chụp màn hình synthetic 320 px phát hiện nút close tràn ra bên phải: tablist flex không co theo chiều rộng còn lại.

## Sửa hệ thống

- Camera: bảng filter/timer là popover nổi ở cạnh dưới stage; không tham gia flex sizing. Khi chụp, đóng popover; giữ video/MediaStream và tỉ lệ hình, không ép crop, không mở lại camera. Bật đèn màn hình vẫn thu nhỏ có chủ đích và nền trắng, giữ đúng hành vi người dùng đã yêu cầu.
- Desktop rộng: nút công cụ bên trái cùng hàng với mode selector căn giữa và nút đổi/đóng bên phải; tăng vùng preview. Các tab studio căn giữa, context nằm bên phải; rail có kích thước thống nhất, tên và hình mẫu dùng chung.
- Mobile dọc: nhóm màu phim/context nổi ở cạnh dưới stage, không đẩy viewfinder; màn hình 320 px mode selector co hợp lệ, dùng nhãn thay icon khi thiếu chỗ. Nút header/camera tool có vùng chạm tối thiểu 44 px. Mobile ngang: sidebar cuộn và shutter cố định, ở chiều rộng đủ lớn tool lên header để timer/flash không bị cắt.
- CSS layout camera lazy riêng (`cameraStudio.css`), không thêm thư viện, giữ motion token, vòng shutter, đèn/flash và capture/render worker. Không thay đổi sắc màu filter hoặc thuật toán ảnh.

## Kiểm thử

`scripts/camera-stage-browser.mjs` chạy trên bản build thật, 1540×860 desktop, 390×844, 320×640, 844×390 touch. Mỗi lượt mở filter, chọn Golden, mở/đóng timer, bật nền trắng, mở filter khi đang trợ sáng, trả lại nền bình thường, chuyển BuyoBooth và đổi Khung/Màu phim/nhóm Chân dung/Bố cục. Đo x/y/w/h tại requestAnimationFrame trong suốt hiệu ứng (ngưỡng 1,5 CSS px), xác minh cùng element video và cùng MediaStream, nút đóng/đổi nằm trong viewport và nhận hit, touch >=44 px. Kết quả 4/4 PASS; mọi lệnh mở/chọn tùy chọn có maximumDelta=0 px ở các khung được lấy mẫu. Bật/tắt đèn trắng là chuyển động chủ đích, kiểm tra khôi phục hình học. Không suy diễn FPS thật từ số mẫu.

| Viewport | Camera baseline mở option (h) | Candidate mở option (h) | Booth baseline layout/film (h) | Candidate layout/film (h) |
|---|---:|---:|---:|---:|
| 1540×860 | 658→600 | 710→710 | 479→426,09 | 519→519 |
| 390×844 | ảnh dịch 31 px | không dịch | stage 439→386,09 | stage 429→429 |
| 320×640 | ảnh dịch 31 px | không dịch | 235→195 | 225→225 |
| 844×390 | 180→122 | 232→232 | 324→324 | 324→324 |

Lượt unit đầu 547/548 do thử đổi tỉ lệ screen-fill; giữ đúng tỉ lệ trợ sáng gốc 0,62/mobile, 0,5/desktop, không đổi test. Sau cùng lint, backend, 11 root, 29 standalone, 548/548 Vitest, build và Doctor PASS. Initial JS+CSS 320,26 KiB gzip/20 assets (<330); baseline 320,59 KiB; deployment 92,18 MiB. Không đo nhiệt, chất lượng quang học, tốc độ chụp thật hoặc Safari vật lý.

## Hồi quy chụp và lưu ảnh trên bản build chốt

- Camera UX/toast 4/4 (trắng vật lý, flash, wheel, nút tròn, save, toast); rail 3 viewport (1280/320/640), căn giữa delta 0, scroll và compatible review layout; overlay Notes 3/3 (1280/390/320), camera/booth/format/insert/lightbox/reminder, giữ nguyên văn bản.
- Camera mobile timer/cancel/live Noir/saved grayscale PASS; BuyoBooth 3/3 chuỗi: 4 tấm desktop, 6 tấm mobile có lỗi encode ở tấm thứ 3 (giữ và resume 2 tấm cũ), 3 tấm landscape. Chọn lại khung/bố cục/film, render preview, lưu rồi tải chất lượng gốc và persistence đều PASS, không JS error. Click đến khung review mới 27–69 ms trên host này (18 lựa chọn); không tuyên bố bảo đảm tức thời/FPS thiết bị.
- HD trong note và tải gốc: 436×1280 → 1308×3839; 1216×720 → 3839×2274; 1137×720 → 3839×2431.
- Instrumentation `photo-booth-performance-browser.mjs` 2/2 PASS, synthetic camera 2560×1920/20 fps, preview không bị countdown che (0 diện tích overlap), 0 canvas readback khi camera đang chạy, track đã dừng trước review, preview worker 6 decode/export 3 decode mỗi lượt. rAF p95 capture/review/save desktop 33/50/33 ms, mobile 17/33/17 ms; long tasks capture 3/2, review 3/0, save 2/1; capture 7411/7188 ms với 3×2s countdown, save 3108/2533 ms. Đây là kết quả môi trường mô phỏng, chưa phải đo phần cứng, vẫn có đỉnh rAF 150/117 ms cần theo dõi; không khẳng định mượt tuyệt đối.
- Gate geometry mới được thêm vào CI; chưa push/merge hoặc test production; chờ cấp phép PR riêng. Các thay đổi nghiệp vụ chụp/ảnh không được đưa vào phạm vi này.
