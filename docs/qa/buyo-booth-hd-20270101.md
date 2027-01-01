# Kiểm toán BuyoBooth, ảnh Ghi chú và luồng nhập PO — 01/01/2027

## Phạm vi và baseline

- Main `624d622b3f96a5917f8fbe356aaa857bc0f3ebf6`; production build `8afd86ff688d`.
- Buyo là SPA Local-First, React/TypeScript/Vite, IndexedDB trên thiết bị; camera và xử lý ảnh cục bộ. Backend Vercel/Render cho các tích hợp đã cấu hình. Không đưa ảnh thử hoặc dữ liệu thử sang AI/SMTP, không dùng dữ liệu thật.
- Kiểm thử trên Chromium headless với hồ sơ riêng, bộ camera giả lập, desktop và viewport cảm ứng; không phải camera/sensor, FPS hoặc nhiệt độ thực của iPhone/Android. Giá trị thời gian tại cloud chỉ dùng định hướng/cùng cấu hình tương đương, không suy rộng thành hệ số tăng tốc toàn app.

## Kiểm thử production baseline do nhóm QA thực thi

| Luồng | Kết quả |
|---|---|
| Frontend, Vercel API, Render API | 3/3 HTTP 200, lần thử đầu |
| Theme iris, tương tác, bàn phím giả lập, điều hướng workspace/PO/settings, tạo PO thủ công | 9/9 PASS, desktop/điện thoại 320–393 px/landscape/tablet; không lỗi JS |
| Ghi chú, tên và nội dung thực sự đã lưu rồi reload | 6/6 lần PASS trên desktop 1280×800 và mobile 390×844; thời gian quan sát đến trạng thái Đã lưu 610–2036 ms gồm thao tác tự động |
| File Excel tổng hợp 7.326.816 byte, 4 sheet × 3.200 dòng × 10 cột, 12 lần chuyển sheet | PASS; tải lại đúng SHA-256 byte gốc, thẻ file còn sau reload. Cold preview 5691 ms; 3 lần chuyển sheet lạnh 1277/575/447 ms; các lần lặp 132–493 ms gồm thao tác Playwright; không coi là INP hoặc FPS |
| PWA offline, sửa Note khi mất mạng, tải lại offline, kết nối lại | PASS trên Chromium mô phỏng mất mạng; SW đã kích hoạt, cache 30 mục. Lượt đầu bị proxy/certificate SW chặn; lượt thử thứ hai SW hoạt động nhưng chờ nội dung sau reload hết thời hạn. Lượt thứ ba kiểm tra Đã lưu/có reload online đối chứng rồi thử offline thành công; không khẳng định hai lượt đầu là lỗi App hoặc đã kiểm chứng thiết bị PWA vật lý. |

## BuyoBooth: nhịp chụp và tải xử lý

- **Nguyên nhân:** sau ảnh cuối, camera vẫn sống khi chuẩn bị preview; countdown nằm đè giữa khung ngắm. Hệ thống còn đọc canvas nhiều lần trên luồng UI trước khi camera ngắt.
- **Khắc phục:** đặt thông báo đếm ngược/trạng thái trong vùng điều khiển nút chụp, giữ khung ngắm không bị che. Ngắt camera ngay khi chụp đủ, trước decode/retouch/review; khi ẩn tab, tạm dừng xử lý review nền và thu hồi tài nguyên đúng vòng đời. Truyền Blob cho worker hỗ trợ decode/resize/xử lý pixel, giữ fallback cục bộ có giới hạn, giữ nguyên chuỗi chụp khi lỗi có thể phục hồi. 3 ảnh dùng ngân sách nguồn 4,2 MP/khung; 4/6 ảnh 3,5 MP/khung, giới hạn byte cũ. Callback chọn mẫu ổn định để tránh render lại Studio mỗi nhịp đếm.
- Browser đo baseline và candidate riêng (camera giả lập cung cấp 2560×1920), cùng kịch bản 3 ảnh desktop/mobile. Đếm ngược giao diện che vùng ngắm **480.000 / ~152.743 px² → 0 / 0**; số pixel preview đọc ở main thread lúc track đang live **396.900 → 0** ở mỗi viewport. Candidate dùng 6 lần giải mã worker preview và 3 lần export, 0 lần đọc pixel lớn ở main thread trong thao tác lưu. Kiểm thử đơn vị riêng 90/90 PASS.
- Quan sát thực tế cloud dùng chung (không phải benchmark phần cứng kiểm soát): desktop capture 13.284 → 8.743 ms, tổng long task capture 2.566 → 732 ms, review 1.443 → 860 ms, save 7.415 → 6.800 ms. Mobile capture 9.338 → 9.885 ms, long task capture 1.626 → 1.391 ms, review 432 → 693 ms, save 4.498 → 4.649 ms, long task save 1.127 → 751 ms. Mobile có thao tác chậm hơn trong lượt đo; chỉ kết luận loại bỏ công việc xác định, không tuyên bố tăng tốc mọi thiết bị, giảm nhiệt độ hay đạt 120 FPS.
- High review duy trì 914×2048 desktop và khoảng 643×1440 mobile. `scripts/photo-booth-performance-browser.mjs` tái hiện cấu hình và kiểm tra hình học/countdown, worker decode và vòng đời camera, không phụ thuộc ngưỡng thời gian cloud.

### Hình thức khung và màu

- 23 ID khung, 14 bố cục và 34 ID màu được giữ tương thích; trang trí theo các họ contact sheet/film, bầu trời đêm, lãng mạn, họa tiết tự nhiên, graphic/art deco, postcard và journal. Đo độ rộng chữ bằng canvas, căn tâm tiêu đề/chữ phụ và giới hạn vùng footer; chỉ thêm phụ đề đủ không gian, tránh chèn vào ảnh. Thumbnail khung dọc có vùng chi tiết phóng để đọc được. Thumbnail màu dùng đúng biến đổi RGB tĩnh, không dựng hàng chục lớp CSS filter động.
- Nghiên cứu đặc tính màu tham khảo tài liệu hãng: [Fujifilm (PROVIA/ASTIA/Velvia)](https://shopusa.fujifilm-x.com/discover/the-best-film-simulations-for-everyday-photography/), [Fujifilm Classic Chrome](https://www.fujifilm-x.com/vi-vn/stories/film-simulation-classic-chrome/), [Nikon Picture Controls](https://www.nikonusa.com/learn-and-explore/c/tips-and-techniques/using-picture-controls-to-give-your-video-a-look), [Sony Creative Look](https://www.sony.com/electronics/support/articles/00273574), [Canon Picture Style](https://support.usa.canon.com/kb/s/article/ART162882). Đường cong/tông màu của Buyo là thiết kế riêng, giữ khác biệt sáng tối và tông da, không phải LUT hay hiệu chuẩn chính thức của hãng. Live preview là CSS gần đúng; review và export dùng chung phép grade RGB.
- 43/43 Vitest và TypeScript PASS trên patch riêng; 1.932 lần render Canvas thật (14×23×2 hướng ảnh×3 kích thước), 1.848 tiêu đề, 1.210 phụ đề, 0 lỗi hình học/tràn/chồng chữ trong ma trận. Kiểm tra 11 profile giữ được mức highlight 239→248→255 thay vì bệt trắng. Browser vào Camera/BuyoBooth, chọn Champagne/Nature Slide, xác nhận preview hoạt động và thẻ màu không có CSS filter, không lỗi JS.
- Microbenchmark 1 triệu pixel RGBA tổng hợp, 5 lượt xen kẽ sau warmup, median baseline → candidate: Portrait 400 83,8→88,3 ms; Nature Slide 101,7→84,9; Cinema 97,8→98,2; Night Tungsten 87,7→74,0; neutral mono 91,2→27,5. Không khẳng định tất cả màu nhanh hơn hoặc tương đương camera chuyên nghiệp.

### Nhập PO

- **P0 tái hiện production:** PO thử 990720 hợp lệ (1 SKU, 100.000đ) bị ghi đè khi nhập PDF trống đặt tên `990720 - QA BLANK.pdf`: app báo cập nhật, giữ ID nhưng tổng về 0, mất dòng hàng và thay thế/xóa fileRefId của chứng từ hợp lệ; tệp Excel xuất ra phản ánh dữ liệu đã mất. Ngoài ra, hàng đợi lần nhập mới tiếp tục tính cả lần trước.
- **Sửa nguyên nhân:** xác minh số PO/dòng hàng và giá trị số trước khi ghi; parser ghi nhận nguồn định danh từ nội dung thay vì tên tệp. Bản sửa đổi thiếu định danh/mất thông tin cần kiểm tra không được phép ghi đè hoặc xóa chứng từ gốc; trường hợp miễn phí thực được giữ (đơn mới có cảnh báo; sửa tự động 0→0 hợp lệ, không chuyển trả tiền→0 bằng dữ liệu đọc thiếu). Chỉ một đợt nhập đang chạy, hàng đợi mới riêng, báo lỗi đúng và giữ bản cũ. Ngày chứng từ/định danh không suy diễn từ tên tệp cho bản sửa đổi.
- 32/32 hồi quy riêng PASS; browser desktop 1280×800 và mobile 390×844: PDF mới, trùng byte, PDF trống/truncated/filename-only bị chặn giữ SHA và dữ liệu gốc, revision hợp lệ 150.000đ/6 đơn vị, batch trộn hợp lệ/corrupt/ảnh không có API key, reload, xuất Excel hai sheet nội dung/số lượng/tổng đúng, không lỗi JS. Lượt export local ban đầu timeout khi chia sẻ Vite cache; rerun sạch PASS hai viewport. Không gọi AI thực hay sửa dữ liệu user. `scripts/po-import-browser.mjs` tái hiện.

### Thông báo không chặn thao tác

Kịch bản tải ảnh gốc rồi bấm chỉnh sửa tái hiện toast chữ nằm trên toolbar, con trỏ dừng trên toast khiến bộ hẹn giờ của react-hot-toast tạm dừng; Playwright bị chặn hơn 30 giây. Toast trạng thái dạng chữ chuyển sang click-through (vẫn role/aria-live, căn giữa và hiệu ứng vào/ra). Toast giàu nội dung, Hoàn tác, relink và cập nhật vẫn nhận tương tác; không loại bỏ chức năng. Kiểm tra thêm bằng tọa độ hit-test và giữ con trỏ trên toast trong `scripts/camera-ux-browser.mjs`.

### Ảnh Ghi chú: hai biểu diễn, dữ liệu nguồn không bị nén mất

- **Nguyên nhân cũ:** mã nén đưa ảnh kích thước lớn về nguồn hiển thị duy nhất; tải lại từ URL ảnh đã nén, không thể đảm bảo trả ảnh đầu vào. Với ảnh nhiều pixel, editor và OCR tự động phải mang payload lớn.
- **Thiết kế mới:** giữ HD tối đa 1280×720 hoặc 720×1280, đúng tỷ lệ; nguồn khác preview dùng blob riêng trong store `attachments` có liên kết ID riêng của lần chèn, kích thước và SHA-256. Giao dịch atomic ghi note + nguồn, CAS chống lệch dữ liệu và từ chối tham chiếu dang dở. Khi lỗi quota, UI hoàn tác đúng ID ảnh chèn dù HTML đã được hydrate/chuẩn hóa. Tải xuống kiểm tra SHA thực và không tự trả bản HD thay ảnh nguồn lỗi/mất. Chỉnh sửa mở nguồn độ phân giải gốc khi cần, lưu nguồn của phiên bản chỉnh sửa mới và HD mới. Ảnh cũ đã mất chi tiết không thể phục hồi.
- Bảo toàn khóa/backup nhập/xuất, ánh xạ ID nguồn khi nhập trùng; không thêm store, API hoặc permission; vẫn local-first. Bản sao lưu nhẹ không kèm attachment không chứa blob nguồn; cần sao lưu đầy đủ kèm tệp đính kèm để khôi phục. Ảnh nguồn đã bỏ tham chiếu khi sửa/xóa có thể được giữ thay vì xóa nhầm dữ liệu dùng chung và có thể vẫn xuất hiện trong bản sao lưu đầy đủ. OCR ngầm dùng HD; quét lại thủ công giải mã nguồn có kiểm tra qua URL tạm được thu hồi khi đổi/đóng. Chưa đo lại CER/WER trên chữ viết tay hoặc bộ OCR thực tế.
- 17/17 test riêng PASS; TypeScript PASS. Browser với PNG tổng hợp 3840×2160, 9.159.270 byte: HD 1280×720 14.792 byte (-99,84% payload xem trước ở *ảnh thử cụ thể*, không giảm tương ứng tổng lưu trữ). Tải nguồn đúng SHA-256 `0177997582e695dea365869b6a075fbdf44c3a3fe05608329cb54ed81009abf6` sau reload trên desktop/mobile. Đã tiêm lỗi quota ở giao dịch nguồn + note, không tạo preview ma hoặc blob ghi dở; chỉnh sửa xoay tải nguồn 2160×3840 đúng sha byte phiên bản đã lưu. Không lỗi JS. `scripts/note-image-original-browser.mjs`.

### Kiểm thử tải lớn bổ sung

- PO production 1.001 đơn tổng hợp: desktop reload thấy dòng đầu 959 ms, tìm số chính xác 178 ms (một lượt cloud, gồm tự động hóa), không kết quả/reset, nhập ba số PO/sort giảm dần, tìm NCC bỏ dấu `banh` (501 dòng), nhóm hai NCC PASS. Điện thoại mô phỏng xác nhận mở danh sách 1.001 đơn và tìm đúng 1 dòng; các phép lọc/group/drag cảm ứng còn lại không xác minh toàn bộ vì lỗi dựng fixture và locator trong các lượt bổ sung. Không coi lỗi kịch bản là lỗi sản phẩm.
- Trên ảnh 4K thử nghiệm, pixel phải giải mã của bản HD giảm 8.294.400→921.600 (88,89%, 9× ít hơn); tổng lưu trữ vẫn phải chứa binary gốc + preview.
- Kiểm tra tương tác OCR bước quét lại (đã vô hiệu Worker/OCR ngoài để test định tuyến) PASS: từ bản HD chuyển sang URL blob nguồn; chưa chứng minh chất lượng nhận dạng.
- Cổng tích hợp lần đầu phát hiện 2 kiểm tra thất bại: ngày pháp lý chính xác đã thay đổi từ 31/12 sang 01/01 theo yêu cầu đồng bộ, cập nhật test theo ngày công bố mới; rollback HTML đã qua lọc nhưng đưa thêm bước sanitize trực tiếp tại điểm ghi DOM theo hợp đồng bảo mật. 20/20 bài kiểm tra liên quan chạy lại PASS, sau đó chạy lại toàn bộ gate trên ứng viên.

## Kết quả tích hợp và cổng phát hành cục bộ

- Node 24.24.0 trên cloud (CI dùng bản Node pin trong workflow): lint/typecheck PASS; root 10/10, backend adversarial PASS, legacy 29/29, Vitest 538/538 trong 57 tệp, build cả backend/client, Doctor PASS. Initial JS+CSS 318,90 KiB gzip/20 assets, dưới ngân sách 330 KiB (baseline 317,26 KiB, +1,64 KiB); toàn triển khai 97,16 MiB raw không phải startup transfer. Không thêm dependency mới.
- Dev-server tích hợp 5/5 script PASS: `note-image-original-browser` (desktop/mobile, quota, commit đang chờ không mở ảnh giả làm ảnh gốc, gốc tải chính xác, xoay); `photo-booth-performance-browser` (2 viewport, không che ảnh/không readback trước ngắt camera/worker decode); `photo-booth-visual-browser` (1.932 render, 0 lỗi và UI chọn); `po-import-browser` (2 viewport, original SHA, hai sheet); `po-folder-undo-browser` (Hoàn tác tương tác, chặn undo cũ).
- Build thật: `camera-ux-browser` 4/4 PASS: trắng vật lý light/dark, nút tròn, wheel, toast sát tâm và click-through/tự biến mất khi giữ con trỏ. `photo-booth-browser` Camera thường timer/cancel/filter PASS và 3/3 BuyoBooth desktop 4 ảnh, mobile 6 ảnh, landscape 3 ảnh PASS, gồm lỗi ảnh thứ ba và tiếp tục giữ hai ảnh đầu; giữ nguyên track khi mode-switch/cancel, không mã hóa lại khi đổi mẫu, worker chỉ xử lý output khi bấm lưu, kiểm tra màu Noir đã ghi vào bản HD và file tải:
  - desktop: HD 436×1280, gốc 1308×3839;
  - phone: HD 1216×720, gốc 3839×2274;
  - landscape: HD 1137×720, gốc 3839×2431.
  - Độ trễ chọn mẫu đến frame ở 18 lần tương tác đo trên build: desktop 29–50 ms; phone 27–318 ms (một outlier khi đổi màu); landscape 36–74 ms. Không phải bảo đảm 60/120 FPS; mục tiêu phản hồi tức thì vẫn cần tiếp tục đo trên thiết bị thật.
- `photo-booth-rails-browser` 3/3 viewport 1280×800, 320×640, 640×360 PASS: tâm lệch 0 px, không tràn, cuộn ngang và khôi phục lựa chọn đúng, màu đèn/flash đúng cả light/dark, không lỗi JS.
- `note-offline-browser` PASS với HTTPS loopback certificate tạm pin riêng theo SPKI, không thay trust hệ điều hành: lưu, reload, mất mạng, chỉnh sửa, reload offline và reconnect khớp tên/nội dung. Lượt loopback HTTP đầu không kích hoạt SW vì thiết kế ứng dụng chỉ đăng ký ở HTTPS; tái hiện đúng giao thức, không hạ kiểm tra bảo mật ứng dụng.

## Điều kiện phát hành, giới hạn và cách quay lui

Cần CI, CodeQL và Vercel PASS trên chính commit PR; chỉ merge khi có phê duyệt của chủ dự án. Sau merge kiểm thử production lại bằng hồ sơ riêng. Không chạm dữ liệu thật. Có thể quay lui bằng revert commit nếu phát hiện lỗi; metadata nguồn ảnh là trường tùy chọn trên store hiện hữu, không thêm schema/store nhưng bản cũ không hiểu liên kết nguồn mới, vì vậy trước rollback cần sao lưu đầy đủ kèm attachment và không dùng bản cũ để chỉnh ảnh gốc mới. Không hứa tuyệt đối hết mọi lỗi; còn cần kiểm thử camera vật lý iOS/Android, Safari/thiết bị RAM thấp, đo nhiệt/FPS/INP, chất lượng ảnh ánh sáng thật/OCR chữ nhỏ và viết tay, toàn bộ nền tảng/phụ thuộc và external AI/SMTP có thông tin xác thực. Không thử gửi email thật/tiêu hao quota AI hay thay đổi dữ liệu production.
