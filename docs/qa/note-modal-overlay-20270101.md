# Khắc phục thanh định dạng Ghi chú đè Camera / BuyoBooth

## Tái hiện production

Khánh báo bằng ảnh 18:10 ICT. Kiểm tra production `61db1848a037` (commit `62569bcac8d9bffe7897f32417e37156825995ba`) bằng Chromium 158, hồ sơ cô lập, fake camera, chưa dùng dữ liệu thật. Tất cả request non-GET và API bị chặn trong hành trình; TLS proxy riêng của host được xử lý chỉ trong context thử nghiệm, không thay đổi production.

Hành trình: mở Ghi chú → nhập đoạn thử → chọn văn bản → toolbar định dạng thật xuất hiện → Chèn ảnh → Chụp hình → BuyoBooth → Màu phim. Kết quả thực: toolbar vẫn trên video, browser selection vẫn chứa toàn bộ đoạn thử, computed `z-index` của toolbar = 10060, dialog camera = 10025; `elementFromPoint` xác nhận chính toolbar nhận click. Chi tiết này giải thích đúng thanh trong ảnh, không phải filter hay camera stream bị lỗi.

## Nguyên nhân, sửa hệ thống

- Thanh định dạng là portal viewport-fixed riêng trong `document.body`. Trạng thái render chỉ kiểm tra note, selection, lock, drag/resize và writing tools; không sở hữu điều kiện modal. Sự kiện selectionchange/resize/scroll tiếp tục tạo lại portal từ Range cũ sau khi chuyển sang camera.
- Lớp `z-picker` dùng chung 10060 vượt cả camera fullscreen, photo lightbox 10002, reminder 10005, image editor 10040. Việc chỉ nâng z-index camera sẽ không bảo vệ những modal lân cận.
- Bổ sung lớp `quickNoteSelection` 9991, trên note 9990 nhưng thấp hơn drawer và mọi child modal; đồng bộ design token và Tailwind, giữ picker z-index đúng nhiệm vụ. Điều kiện modal/popup riêng của note chặn portal trước khi lazy child mount, hủy listener reposition và stale rAF; không hiển thị từ editor đã mất focus, dọn native Range và hai menu con. Khi media picker mở trên đoạn đã chọn, giữ con trỏ ở cuối đoạn thay vì giữ range có thể xóa văn bản lúc chèn ảnh; không xóa đoạn thực. Sau đóng, chọn mới để định dạng vẫn hoạt động. Không đổi logic camera, filter, flash hoặc hiệu ứng chuyển theme.
- Trong kiểm thử mở ảnh sau khi chụp phát hiện thêm lỗi mobile 390px: nút Đóng xem ảnh thuộc nhóm flex shrink-0 quá rộng (7 nút 44px + status pill), nút xóa/nhóm bên cạnh intercept click. Sửa toolbar lightbox theo luồng responsive: close độc lập không bị đẩy khỏi khung, nhóm chức năng có thể xuống hàng, 44px thực cho touch, giữ dock desktop. Không giấu chức năng, không ép force-click để bỏ qua lỗi.
- Kiểm thử hồi quy `scripts/note-camera-overlay-browser.mjs` trên app chạy thật, 1280/390/320 CSS px, chọn văn bản → camera → BuyoBooth filter → đóng → chọn mới/format bold → chụp và lưu ảnh, kiểm tra text nguyên vẹn → lightbox, kiểm tra hit-test mọi nút header → đóng → reminder → đóng. Bắn selectionchange/resize/scroll trong modal để chứng minh portal không tái xuất, không dùng CSS display:none như cách che lỗi. CI nối gate hiện có. Kiểm tra token giới hạn z-layer trong Vitest và guard source.

## Giới hạn

Vẫn cần chạy toàn bộ CI đúng ứng viên, phê duyệt merge riêng, test trên production sau triển khai. Camera video trong QA được mô phỏng, chưa đánh giá sensor thật/thermal/flash phần cứng/iOS-Safari. Lỗi toolbar người dùng được tái hiện đầy đủ trên production, còn các kiểm tra modal khác trong phạm vi chỉ là kết quả nguồn/bản build cục bộ. Giữ trạng thái HOLD về phát hành công khai.

## Kết quả ứng viên cục bộ (base tree #66 lúc 18:12)

- Lint, backend, 10 root, 29 standalone, 547/547 Vitest tại 57 tệp, build và Doctor PASS sau chốt responsive lightbox. Hai static guard cũ đòi tên class rem cũ, được đổi thành hợp đồng 44px cố định + coarse override; giữ test logic button parity và 7 chức năng, bổ sung hit-test thực. Không hạ ngưỡng.
- 3/3 PASS trên dev và bản built (1280/820 desktop, 390/844 touch, 320/640 touch), Camera/BuyoBooth + 2 modal lân cận; mỗi hành trình bắn lại selection/resize/scroll trong modal, toolbar không tồn tại. Text được chọn nguyên vẹn sau khi chèn JPEG; format mới sau đóng camera PASS. Mobile close không bị nút xóa chặn; tất cả nút header lightbox ở trong viewport, tâm của chúng nhận hit đúng, touch box >=44 px.
- Camera UX/toast 4/4, smoke 9/9 + desktop/mobile sidebar motion/focus PASS trên bản built; startup 320,39 KiB gzip/20 tài sản, ngân sách CSS không đổi, deployment 92,18 MiB raw. Không đo FPS phần cứng.
- Bản sửa này độc lập PR #66 (chữ lớn/theme); nếu ghép/rebase lên candidate mới sau khi sửa race PIN cold-open, phải xác minh lại các gate. Chưa merge/chưa test production bản sửa camera.

## Ứng viên ghép PR #66
Bản vá đã ghép cục bộ lên head 402a28c sau khi được chủ dự án chấp thuận. Overlay 3/3 thực thi lại trên bản built ghép; camera UX/toast 4/4, smoke/sidebar PASS; xem báo cáo accessibility về toàn bộ gate mới. Chưa triển khai production; không bao gồm yêu cầu thiết kế lại bố cục camera tiếp theo.
