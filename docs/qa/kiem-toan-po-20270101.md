# Báo cáo kiểm toán thực tế Buyo — vòng sau PR #60 (01/01/2027, ICT)

## Phạm vi, mức đánh giá ban đầu
Commit main đã xác minh: `bf949b866a8c4466675992bd826c2dacab2b1999`; production build `31c8a38d0555`. CI/CodeQL/Vercel của main PASS. Frontend, Vercel API và Render API đều HTTP 200 trong lần thử đầu tiên. Buyo là PWA Local-First React/TypeScript/Vite, Zustand, IndexedDB (v10), kho bí mật Web Crypto, API AI/SMTP chuyển tiếp phi trạng thái. Đã đọc README, hướng dẫn, quy tắc release và mã nguồn PO, store, IndexedDB, bộ kiểm thử, CI.

Kiểm tra trên Chromium thật trong các hồ sơ cô lập, dữ liệu giả lập, viewport desktop/mobile/tablet, không sử dụng dữ liệu người dùng, khóa API, dịch vụ AI tính phí, SMTP hay thiết bị camera thật. Kiểm thử production không ghi dữ liệu lên backend Buyo; PO chỉ tồn tại trong IndexedDB của hồ sơ thử nghiệm. Kiểm tra độc lập theo hai lớp: giao diện thao tác thực và kiểm thử thực thi dịch vụ/IndexedDB với lỗi có kiểm soát. Không có đánh giá độc lập của người thứ hai hoặc kiểm định thiết bị vật lý trong vòng này.

## Luồng thực sự đã thực hiện
- Production: 9/9 smoke, gồm đổi sáng/tối từ ba viewport, hit testing, hai lần nhấn nhanh, bàn phím giả lập trên điện thoại/máy tính bảng, điều hướng Workspace/PO/Settings desktop, màn hình 320 px và landscape, tạo PO 2 × 12.500 đồng; kiểm tra lại sau refresh.
- Production: tạo thư mục A/B, tạo PO 2 × 12.500 đồng, chọn và chuyển PO vào A rồi B, bấm Hoàn tác của lần A. Tái hiện lỗi ghi đè thao tác mới. Hai lần chuyển làm hai lượt đọc toàn bộ kho PO.
- Production: tạo thư mục, tạo PO 4 × 25.000 đồng, check/bỏ check, nhận một phần 2, hẹn ngày mai, nhận đủ, mở lại theo dõi, hủy đơn, xóa thư mục, refresh. Desktop hoàn tất và dữ liệu đúng. Mobile thực hiện được các trạng thái nhưng menu Xóa thư mục tự đóng; tái hiện lần nữa ở bản build cục bộ trước thay đổi menu.
- Cục bộ: giữ giao dịch đọc trạng thái PO rồi xen một thao tác chuyển thư mục; trạng thái nhận đủ ban đầu ghi đè thư mục mới trong IndexedDB, cả hai promise thành công. Đây là lỗi thật ở ranh giới lưu trữ, không chỉ là giả thuyết đọc mã.
- Bản vá: thử lại các luồng trên, kiểm tra trực tiếp IndexedDB sau reload, hoàn tác cũ bị từ chối, hoàn tác mới thành công; thử thiếu thư mục nguồn, lỗi quota ở lần put thứ hai, cả nhóm dữ liệu được giữ nguyên; thử lại thành công. Thử UI menu cuộn ngang mobile với thay đổi scroll thực, không giả sự kiện click; giữ trong viewport.

## Lỗi và bản vá
| Mức | Lỗi đã tái hiện | Nguyên nhân | Thay đổi |
|---|---|---|---|
| P1 | Hoàn tác cũ đưa PO khỏi thư mục mới | UI giữ snapshot thư mục cũ; nhóm hoàn tác nhiều đích chạy từng promise và không kiểm tra phiên bản | Receipt tạo từ bản ghi thực đã commit; undo đối chiếu toàn bộ PO và thư mục trong một giao dịch. Từ chối nếu xung đột, không ghi đè chỉnh sửa mới hoặc phục sinh PO đã xóa. |
| P1 | Nhận hàng và chuyển thư mục đồng thời ghi đè lẫn nhau | Một số status mutation đọc-ghi không dùng chung khóa PO | Dùng cùng khóa với chuyển thư mục; compare-and-set trong transaction; các thay đổi nhận đủ/check chỉ cập nhật UI sau commit; không rollback cả danh sách theo snapshot cũ. Chặn ghi đè khi cập nhật PO hoặc gỡ thư mục đã có thay đổi đồng thời. |
| P2 | Menu thư mục trên điện thoại tự đóng khi cuộn nhẹ sau tap | Listener đóng menu ở mọi sự kiện scroll/resize; vị trí được tính một lần | Dùng hook định vị theo sự kiện và observer của anchor, căn lề màn hình, giữ hiệu ứng, loại bỏ listener đóng vô điều kiện; đóng khi anchor khuất hoàn toàn, hỗ trợ Escape và nhấn ngoài. |
| Hiệu năng | Chuyển một PO đọc tất cả PO | getAll + lọc ID | Đọc theo đúng ID trong một transaction, thêm CAS trong transaction ghi; bỏ đọc toàn kho cho thao tác chọn ít PO. |

Cơ chế báo lỗi quota của giao dịch ghi nguyên tử được đồng bộ với write-health; chỉ xóa cảnh báo cho kho thực sự ghi thành công. Không thay schema IndexedDB hay quyền riêng tư, không thêm phụ thuộc.

## Đo hiệu năng
Benchmark độc lập với UI, actual IndexedDB, một fixture 1.001 PO × 20 dòng, năm lần chuyển cùng một PO giữa hai thư mục, hai checkout baseline/bản vá cùng Chromium cục bộ.

| Chỉ số | Baseline | Lượt đo bản vá ban đầu |
|---|---:|---:|
| Đọc getAll kho PO | 5 | 0 |
| Đọc get theo ID (gồm kiểm tra CAS) | 0 | 10 |
| 5 mẫu ms | 267,1; 210,9; 257,9; 305,6; 275,7 | 7,1; 9,5; 2,7; 9,4; 5,9 |
| Trung vị ms | 267,1 | 7,1 |

Hai lượt đo độc lập tiếp theo trên candidate cuối cùng: baseline 160,8 ms và 229,1 ms, bản vá đều 2,9 ms (trung vị 5 thao tác mỗi lượt). Cả ba lượt giữ kết quả cuối đúng; mỗi lượt baseline 5 lần getAll, mỗi lượt bản vá 0 getAll/10 get theo ID. Bộ đo không chạy trên máy người dùng.

Đây là microbenchmark của đường ghi PO, không phải tốc độ load toàn app hoặc FPS. Tải CPU dùng chung có thể ảnh hưởng số ms; số lượt đọc là đo thực tế, không suy từ mã. Tái chạy `scripts/po-folder-benchmark-browser.mjs` với `BUYO_URL` trỏ Vite dev loopback của mỗi checkout và Chromium pin sẵn.

## Kiểm thử và tài liệu
- Browser gates mới: `po-folder-undo-browser.mjs`, `po-folder-status-race-browser.mjs`, `po-tracking-browser.mjs` trên Vite dev, dữ liệu giả lập. Benchmark được lưu thành script tái chạy riêng.
- Vitest: `workspacePoIntegrity.spec.ts` bổ sung trường hợp stale receipt, no-op, cùng tick A-B-A, thiếu thư mục, rollback quota, trạng thái đồng thời, sửa/xóa PO và bảo toàn UI. Các kiểm thử UI source cũ được cập nhật theo đường gọi mới, vẫn giữ tiêu chí hộp thoại căn vị trí/toggle/no-op; bổ sung kiểm tra geometry thực thi và browser.
- Mã thay đổi: `poService.ts`, `po-store.ts`, `indexedDb.ts`, `PurchaseOrdersPage.tsx`, `POFolderBar.tsx`, các bài test và CI. Đồng bộ 5 mục README, HUONG_DAN_SU_DUNG, SECURITY, CONTRIBUTING, ShieldTab.
- Kết quả candidate cuối: lint PASS; 10/10 root tests; backend tests PASS; 29/29 bộ kiểm thử riêng; 524/524 Vitest trong 56 bộ; build:all PASS; Doctor PASS. JS/CSS tải đầu 317,26 KiB gzip so với 316,87 KiB của bản trước (+0,39 KiB), dưới ngân sách 330 KiB. Browser: 3 script mới PASS, 2 viewport cho tracking, 1 desktop cho stale undo, các fault case IndexedDB và báo quota/xóa cảnh báo sau ghi thành công PASS.
- Điều kiện release: lint, root test, build:all, Doctor, browser gates, CI và CodeQL/Vercel trên PR phải PASS từng cổng. Chưa phát hành bản vá; phải có phê duyệt merge riêng và test production. Rollback: revert commit squash của PR khi được duyệt; không có migration schema. Nếu phát hiện xung đột dữ liệu, giữ nguyên dữ liệu và báo cho người dùng.

## Giới hạn còn lại / không được đánh đồng với PASS
Chưa kiểm thử toàn bộ tổ hợp chức năng hoặc thiết bị thật. Chưa xác minh iOS Safari/Android vật lý, FPS 60–120, camera/micro thực, chữ viết tay thật tiếng Việt/Anh, tất cả biến thể Office và dataset sao lưu lớn trên từng browser, kiểm thử mất mạng/PWA cài đặt vật lý, 27 API provider và SMTP thực, WCAG/screen reader toàn app, xung đột đa tab của toàn bộ module backup/restore. Tính năng PO import PDF/ảnh, export Excel, lọc/sort toàn bộ và kéo-thả chuột/touch với dataset lớn cần các vòng tiếp theo; không ghi PASS nếu chưa trực tiếp kiểm tra. Không có tuyên bố app tuyệt đối không lỗi hoặc benchmark bảo mật/hiệu năng 100%.
