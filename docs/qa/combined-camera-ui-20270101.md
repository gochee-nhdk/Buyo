# Kiểm chứng ứng viên kết hợp Camera / BuyoBooth / segmented / toast (01-01-2027)

Base production sau PR #66: commit `1503fe1af12225b738c4a10c2541f57fd42dae0b`, tree `8be733179ca07ff399c383a7f9188e8d74758b07`, build `9b8d15aa749e`. CI, CodeQL, Vercel đều PASS; 3 endpoint HTTP 200; 26/26 kiểm tra production Chromium hồ sơ riêng (theme 3, overlay notes/camera 3, cross-tab PIN 12, accessibility 6, horizontal rail 2). Lượt production đầu route.fetch bị lỗi DNS EAI_AGAIN do thiếu proxy, sau dùng proxy đúng; lượt accessibility đầu 3/6 rồi network load timeout, chạy lại toàn bộ 6/6 với domcontentloaded + assert UI. Không chỉnh sửa dữ liệu thật.

Ứng viên tích hợp ba nhóm: (i) bố cục Camera/BuyoBooth và khung xem ổn định; (ii) single-pill hover và touch PO; (iii) điều phối global notification trong Camera fullscreen, giữ action và timer. Mã thực thi được kiểm tra tại commit cục bộ `31165ddabd790ca585092424b014fd94b2305463`, tree `bf36c0711e8c67cc6b38ef189e9003de9e086f53`. Báo cáo này là tài liệu bổ sung, không đổi mã thực thi. Chi tiết root cause và baseline ở ba báo cáo tương ứng.

## Acceptance

- Lint, backend, 11 root, 29 standalone, 549/549 Vitest (58 files), production build, Doctor PASS. Initial JS+CSS 320,57 KiB gzip/21 assets (<330), CSS 61017 byte gzip (<61440 byte); deployment 92,18 MiB raw.
- Chuỗi chín script browser chạy tuần tự, mỗi script exit 0:
  - Camera stage 4/4 (1540, 390, 320, 844): 0 px lệch khi filter/timer/frame/film thay đổi, cùng video và MediaStream; đèn nền trắng thu nhỏ có chủ đích, header hit targets.
  - Camera UX/toast 4/4, camera mobile timer/cancel/Noir, chuỗi 3/4/6 BuyoBooth 3/3 (gồm phục hồi encode lỗi giữa chuỗi, chọn lại design, HD và original tải về).
  - Smoke 9/9 + sidebar motion/focus; segmented 36/36 (dark/light/touch).
  - Actionable PO toast 2/2, giữ qua 15,5s và action chính xác; Notes overlay 3/3; rail 3 viewport, center delta 0; performance instrumentation 2/2.
- Trên bản ghép, desktop Camera 1540×860 h=710 px thay vì 600 khi mở option; mobile ngang h=232 px thay vì 122; các tùy chọn không đổi hình học tại các frame được lấy mẫu. Không có camera stream restart hoặc ảnh thiếu trong các kịch bản.
- HD note / original download: 436×1280/1308×3839, 1216×720/3839×2274, 1137×720/3839×2431. Chọn design đến frame mới 17–122 ms trong các lần đo trên host tổng hợp; không đánh đồng với việc bảo đảm tức thời trên thiết bị thật.
- Perf desktop/mobile: synthetic camera 2560×1920/20 fps; rAF p95 capture 33/17 ms, review 50/50 ms, save 17/17 ms; capture 7478/7139 ms (chuỗi 3×2s), save 3557/2531 ms; countdown overlap 0, 0 canvas readback khi track live, track stopped, preview worker 6 decode, export 3 decode, không JS errors. Có đỉnh frame gap 167ms desktop, 100ms mobile khi đo; không cam kết 60/120fps hoặc nhiệt độ phần cứng.

## Audit trail và điều kiện phát hành

Các lượt trước đó giữ nguyên lỗi harness: static guard cũ yêu cầu quietInactiveHover; đã nâng hợp đồng chung chứ không hạ test. Segmented run đầu thiếu synthetic PO (empty list), sau tạo thật qua UI; một lượt dùng PO đến hạn tái hiện actionable toast chặn mode, bổ sung test riêng. Một lượt benchmark Markdown 200,86ms khi đồng thời chạy browser, sau chạy cô lập đạt gate 200ms không đổi ngưỡng. Một lượt camera UX tại candidate toast riêng bị Vite command lock vì chạy hai preview đồng thời; bản ghép chạy tuần tự và PASS. Không diễn giải các lượt fail ban đầu là PASS.

Tất cả bằng chứng trên thuộc build cục bộ và browser mô phỏng, chưa phải kiểm định iPhone/Safari thật, cảm biến/thermal, 60/120fps hay WCAG hoàn chỉnh. Không push/merge bản ứng viên nếu chưa có phê duyệt, và không merge nếu checks trên đúng head chưa PASS. Phát hành công khai vẫn HOLD khi các phạm vi chưa kiểm tra còn tồn tại.
