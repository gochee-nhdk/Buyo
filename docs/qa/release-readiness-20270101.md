# Điều kiện phát hành công khai Buyo — kiểm định liên tục 01/01/2027

## Nguyên tắc nghiệm thu

Phân loại **PASS** chỉ khi đã kiểm chứng trên ứng viên xác định; **FAIL** khi có lỗi tái hiện; **PARTIAL** khi chỉ một phần được kiểm thử; **NOT_RUN** khi chưa thực thi; **BLOCKED** khi thiếu thiết bị, quyền hoặc dữ liệu kiểm thử. Một tiêu chí bắt buộc FAIL, PARTIAL, NOT_RUN hoặc BLOCKED không được bù bằng điểm của nhóm khác. Không tuyên bố phần mềm tuyệt đối không có lỗi tiềm ẩn. Giữ mã nguồn/commit, dữ liệu kiểm thử tổng hợp, nhật ký, cách tái hiện và phạm vi môi trường.

### Cổng bắt buộc và phạm vi kiểm chứng

| Nhóm | Điều kiện đạt | Trạng thái trước vòng này (main ed82d34, build 13a43dfc755e) |
|---|---|---|
| Build/CI/SAST | Lint/TypeScript, unit, integration, E2E, Doctor, các workflow bắt buộc CI/CodeQL/Vercel cùng chính commit PASS. | PASS PR #62, main và deployment; thiết bị thật không suy ra từ CI. |
| Dữ liệu gốc & lỗi lưu | Không thay thế nhầm, ghi thiếu hoặc báo thành công khi quota, lỗi hash, cập nhật đồng thời; giám sát lỗi và có khả năng giữ dữ liệu cũ. | PARTIAL: 14/14 production #62; mô phỏng mất blob gốc phát hiện lỗi xuất sao lưu (FAIL). |
| Sao lưu và khôi phục | Tệp đầy đủ kiểm tra từng blob + quan hệ tham chiếu, nhập toàn vẹn và rollback; phân biệt bản nhẹ. Kiểm thử bản dữ liệu lớn/đa thiết bị, khóa, lựa chọn import, xung đột và khôi phục gián đoạn. | FAIL lỗi tham chiếu; file có nguồn đã phục hồi đúng SHA-256. |
| Workspace/PO/Notes | Kiểm tra đủ CRUD, lọc/sort/search, nhập/xuất, clipboard, ghi chú khóa, checklist, file Office/ảnh, theme, navigation, toasts, các tình huống bất thường. | PARTIAL: nhiều hành trình thực production #31–62 đã PASS, chưa tất cả luồng. |
| Hiệu năng | Đo cold/warm startup, interaction, long tasks, bộ nhớ, bundle, dữ liệu lớn; không tự hạ chuẩn để đạt điểm. Thử máy cấu hình thấp và trình duyệt thật. | PARTIAL: bundle 318,90 KiB trong ngân sách 330 KiB; các phép đo browser tổng hợp; chưa đo đủ thiết bị thật. |
| Camera/BuyoBooth/animation | Đủ 3/4/6 shot, không mất frame, camera ngắt, countdown không che, màu preview và output tương ứng, hủy/lỗi/quota, tải gốc, accessibility/reduced motion. | PARTIAL: production 14/14 các luồng #62; chưa camera vật lý iOS/Android/WebKit, nhiệt/FPS, độ nét quang học. |
| Trợ lý OCR và giọng nói | Bộ dữ liệu có ground truth VI/EN, chữ in/viết tay, mờ/tối, CER/WER và độ phủ; không đoán số, kiểm thử fallback/503, quyền mic, dữ liệu nhạy cảm. | PARTIAL: các bộ mẫu OCR cục bộ và mock đã kiểm thử; chưa đầy đủ chữ viết tay và thiết bị thật. |
| Accessibility/khả năng tương thích | Bàn phím, screenreader, độ tương phản, zoom, cảm ứng, layout desktop/tablet/phone; kiểm tra native các trình duyệt tuyên bố hỗ trợ. | PARTIAL: nhiều viewport Chromium, giảm motion; screenreader/WebKit/Firefox và thiết bị vật lý chưa đầy đủ. |
| Bảo mật/quyền riêng tư | Không lộ bí mật, không gửi ảnh/PO/tài liệu ngoài ý muốn, SSRF/origin kiểm soát, vault/khóa/xuất dữ liệu/cleanup khớp chính sách; kiểm tra dependency và lịch sử git. | PARTIAL: CI/CodeQL/Doctor PASS, mock/server security và vault regressions đã PASS; cần kiểm định đầy đủ kịch bản dữ liệu thật được phép và kiểm toán bảo mật ngoài. |
| PWA/khả năng phục hồi | Offline/reload/update, mất mạng, quota, luồng gián đoạn, bảo toàn bản cũ. | PARTIAL: Chromium HTTPS offline/khôi phục kết nối PASS; cài PWA và vòng đời vật lý chưa xác minh. |
| Tích hợp | Mỗi API/provider/SMTP được công bố phải được thử trong tài khoản thử có quyền, chi phí chấp nhận và không gửi dữ liệu thực. | BLOCKED/NOT_RUN cho đường tích hợp thật chưa được cung cấp quyền/quota. Mock không thay thế kiểm chứng. |
| Phát hành | Hồ sơ chất lượng, rollback, giám sát phục hồi, chính sách và tài liệu đồng bộ; không còn lỗi tái hiện chặn nghiệp vụ và không bỏ qua kiểm định bắt buộc. | HOLD. PR thành công không đồng nghĩa toàn app đạt chuẩn phát hành công khai. |

Mọi lần sửa tiếp theo phải cập nhật phạm vi, nguyên nhân, hồi quy và trạng thái. Không xóa dữ liệu thật để thử, không chạy API trả phí hoặc gửi SMTP thực ngoài quyền đã có. Không merge PR mới trước khi chủ dự án phê duyệt và toàn bộ checks trên head PASS.

## Vòng kiểm định tham chiếu sao lưu

### Baseline thực tế

Kiểm tra production #62: 3/3 endpoint HTTP 200, 14/14 hành trình chính trong hồ sơ [BuyoBooth HD](buyo-booth-hd-20270101.md); main CI/CodeQL/Vercel đều PASS. Chrome tổng hợp trên desktop/mobile/landscape, không phải thiết bị thật.

Tạo ảnh tổng hợp 3000×1800 trong một hồ sơ browser cô lập. Blob nguồn 141.909 byte (SHA-256 `009ed186d3ba3505174f72e50edf344addd4f72e8cee09fcf3a0176219d287d6`), lưu HD và ảnh gốc. Xuất nguyên vẹn được 214.108 byte; phục hồi profile mới đúng byte/size/hash nguồn. Sau đó gây lỗi có kiểm soát chỉ trên hồ sơ tổng hợp: xóa blob đã tham chiếu khỏi IndexedDB, giữ metadata/preview. Bản production vẫn tải 24.618 byte, ghi 0 tệp ghi chú và thông báo đã kiểm chứng SHA-256. **FAIL:** checksum của gói được tạo không chứng minh graph tham chiếu còn đầy đủ. Không có dữ liệu user bị tác động.

Hai lượt script đầu đọc IndexedDB quá sớm do predicate async trong kịch bản; điều chỉnh polling rõ ràng bằng đọc transaction thực rồi xác nhận source đã commit. Không sử dụng hai lần đó như bằng chứng lỗi ứng dụng.

### Khắc phục

Bổ sung phạm vi binary trong manifest v1.3 (trường tùy chọn tương thích cũ), xác minh quan hệ Note gốc/ thẻ tệp/ PO gốc trên snapshot đã serialize và remap, xác minh size/hash của ảnh gốc. Backup đầy đủ thiếu/mâu thuẫn nguồn bị chặn trước tải; bản nhẹ giữ phân loại bỏ binary, có thể phục hồi metadata nhưng nếu thiếu nguồn thì báo lưu ý và không ghi trạng thái verified như đủ. Nhập bản tự khai đầy đủ kiểm tra ID, kích thước, hash, đếm, graph trước write; không hạ ngưỡng khi checksum hợp lệ nhưng thiếu tệp. Kiểm tra đối chiếu tiếp sau staging, bảo toàn binary không trùng byte lúc xung đột ID, xác minh byte thực khi dedup nguồn cục bộ và từ chối ID trùng mơ hồ. Không báo đã lưu nếu file save không thành công. Schema cửa hàng không đổi, không thêm quyền hoặc gửi file lên máy chủ.


### Bằng chứng sau sửa trên ứng viên cục bộ

- Browser thực 4/4: file đầy đủ 214.183 byte, nguồn 141.909 byte; lỗi mất blob bị từ chối với thông báo rõ, 0 tệp tải xuống, tham chiếu Note còn nguyên; phục hồi full backup hồ sơ mới xác minh đúng SHA-256 kích thước; tạo gói đã tái tính checksum header và payload nhưng bỏ blob, nhập bị từ chối, ảnh gốc đã lưu vẫn đúng SHA. Kịch bản loopback `scripts/backup-binary-links-browser.mjs` chạy vào giao diện thực; không truy cập data người dùng.
- Hồi quy riêng 20/20 bao gồm bản nhẹ phục hồi thiếu nguồn cảnh báo/không verified; xung đột ID khác byte không tráo tệp; hash metadata khớp nhưng byte thật khác không được dùng để dedup; chuẩn bị payload có SHA đúng nhưng thiếu binary; giữ khóa/tệp cũ. Cổng standalone ban đầu bắt trường hợp dữ liệu giả mạo chèn attachment vào bản mirror khai báo bỏ binary; giữ nguyên invariant từ chối xung đột tệp Note khóa, đổi thông báo chẩn đoán rõ lý do và bổ sung chốt trên tham chiếu khóa. Rerun 29/29 PASS.
- Manifest coverage dùng trường tùy chọn tương thích v1.3, bản cũ không có marker xử lý tương thích và cảnh báo thiếu nguồn. Bản backup không có checksum xác thực từ người đáng tin không phải chữ ký chống giả mạo; mã hóa AES-GCM vẫn cần mật khẩu người dùng. Không coi các kiểm thử tổng hợp là chứng nhận cho dữ liệu thật hoặc mọi máy.
- Kiểm tra mã hóa phát hiện lỗi UX có thật: mật khẩu sai trả thông báo bắt đầu bằng `Mật khẩu`, nhưng giao diện quyết định cho nhập lại bằng chuỗi phân biệt hoa/thường, đóng hộp thoại. Thay bằng `BackupAuthenticationError` và `passphraseRetry` có kiểu rõ ràng; lỗi metadata không bị nhầm với lỗi xác thực. Chặn thao tác nhập lặp/song song. Lần thử đầu ghi nhận lỗi này; sau sửa, 6/6 kết quả trình duyệt loopback PASS, gồm export mã hóa không lộ nội dung, sai mật khẩu không ghi dữ liệu và nhập lại đúng mật khẩu khôi phục chính xác SHA-256. Kịch bản kiểm tra tích hợp được đưa vào CI.
- Kiểm tra stress trên bản build cục bộ trước chỉnh sửa riêng giao diện mật khẩu: 4 tệp tổng hợp 24 MiB/tệp (96 MiB dữ liệu nguồn), lưu 1.996 ms, xuất 134.234.122 byte trong 9.455 ms, khôi phục hồ sơ mới 5.281 ms, 4/4 SHA-256 và kích thước chính xác, không lỗi trang. Đây là số đo một máy kiểm thử, không phải so sánh tăng tốc trước/sau hay xác nhận backup thật của người dùng. Có thể tái hiện bằng `BUYO_URL=http://127.0.0.1:4196/ node scripts/backup-scale-browser.mjs` khi phục vụ ứng viên loopback; kiểm tra stress tùy chọn vì chi phí bộ nhớ.
- Cổng cuối trên mã ứng viên: lint, build, backend, 10 kiểm tra root, 29/29 standalone, 542/542 Vitest (57/57 tệp), Doctor PASS; JS+CSS tải ban đầu 318,90 KiB gzip (20 asset), dưới ngân sách 330 KiB. CI/CodeQL/Vercel của head sẽ được xác nhận riêng trước merge; production sau merge phải kiểm tra lại. Không có phép đo đủ để kết luận hiệu năng tăng một hệ số cố định.

**Kết luận vòng này:** sửa được lỗi sao lưu thiếu nguồn và nhập lại mật khẩu trong phạm vi kiểm thử cục bộ, chưa phải nghiệm thu toàn bộ hệ thống. Phát hành công khai vẫn HOLD cho đến khi tất cả cổng bắt buộc được kiểm chứng; không dùng kết quả các cổng khác để bù trừ.

## Vòng kiểm định đa tab và ghi chú sau restore (sau PR #63)

### Baseline đã kiểm chứng

PR #63 được phê duyệt và merge vào `54104cf60f1e7c6349989df074ed14efc0a319fa`, tree `512d4e347edca57ccc5cec0eddea6e34db2395ba`, production build `bca8c95cf846`. CI push 53116815202, CodeQL 53116815130, Vercel đều PASS. Kiểm tra browser Chromium production desktop 1280×850 và mobile mô phỏng 390×844: 12/12 PASS (sáu hành trình backup trên mỗi viewport), 3/3 endpoint HTTP 200 lần đầu.

Tái hiện lỗi riêng trên production bằng trình duyệt mới, dữ liệu tổng hợp, hai tab chung IndexedDB. A/B mở cùng ghi chú `QA-BASE`; A lưu `QA-BASE QA-A-SAVED`, xác minh transaction dữ liệu thực. Sau hơn 1,8 giây tab B vẫn thấy `QA-BASE`; B gõ thêm hậu tố `QA-B-SAVED`. Đọc raw IndexedDB nhận `<p>QA-BASE QA-B-SAVED</p>`, mất nội dung đã lưu ở A. Đây là lỗi mất cập nhật, không phải chỉ chậm hiển thị, mức ưu tiên cao. Không có dữ liệu thật bị tác động.

### Nguyên nhân và sửa chữa

App đăng ký thông báo PO nhưng không đăng ký cập nhật Note; ngay cả khi dữ liệu được load lại, bộ soạn văn bản cùng ID không làm mới nguồn nội dung/tiêu đề. Compare-and-swap trước đây bảo vệ phiên bản raw lấy lúc bắt đầu ghi, không kiểm tra bản gốc người dùng nhìn thấy trước khi nhập. Bổ sung subscriber theo domain notes/all, tải authoritative (không dùng cache nếu refresh thất bại), giữ bản nháp đang nhập cùng base theo từng trường, cập nhật giao diện sạch qua đúng hai đường mount HTML đã sanitize. So sánh base ngầm định từ thời điểm bắt đầu sửa với dữ liệu có thẩm quyền trước transaction và giữ CAS trong transaction. Trường độc lập có thể hợp nhất; xung đột cùng trường chặn ghi và thông báo chưa lưu, giữ nội dung nháp đang hiển thị để sao chép/đối chiếu. Không tự động hợp nhất văn bản xung đột. Đồng bộ kết quả ghi có các trường độc lập được đổi ở tab khác. Khôi phục backup cùng ID thông báo thay đổi; kể cả khi bỏ lỡ broadcast, bản nháp trước restore không được phép ghi đè dữ liệu mới phục hồi. Quyền mở ghi chú PIN gắn với giá trị xác thực đang có; thay PIN thu hồi phiên đã mở cũ.

### Bằng chứng ứng viên cục bộ

- `scripts/note-cross-tab-browser.mjs` (loopback) chạy thao tác UI thật trong các tab chung IndexedDB: 6/6 PASS trên desktop. Hai chiều đồng bộ title/body; mô phỏng mất thông báo cross-tab và cập nhật trường khác giữ body mới, rehydrate editor; xung đột cùng trường chặn lưu, còn bản nháp tại editor; restore làm mới ghi chú cùng ID; bản nháp cũ không ghi đè dữ liệu sau restore; thay PIN buộc tab đã mở xác thực lại, PIN cũ bị từ chối, PIN mới được chấp nhận. Kịch bản mới nằm trong CI.
- Kiểm tra service/store bổ sung: stale write bị từ chối (kể cả trước lúc lấy raw CAS), idempotent đúng byte/giá trị và trường độc lập được chấp nhận, đổi lock chặn ghi từ base cũ; base title vẫn được giữ khi có một save body độc lập và một refresh. Subscriber note khóa phạm vi domain, coalesce và hủy đúng.
- Lần full gate đầu phát hiện static test yêu cầu đúng hai đường mount HTML; chuyển đường refresh về pipeline branded/sanitized hiện có thay vì thêm sink. Chạy lại test bảo mật không thay đổi tiêu chí, PASS. Lượt HMR chen giữa lần browser trước bị timeout restore; không dùng làm bằng chứng PASS. Lượt ổn định sau khi đóng băng mã PASS 6/6.
- Full gate cuối: 10/10 root, backend và kiểm thử bảo mật đối kháng PASS, 29/29 standalone, 545/545 Vitest trong 57 tệp, lint, build toàn bộ, Doctor PASS. JS+CSS startup 319,99 KiB gzip, tăng 1,09 KiB so với 318,90 KiB, dưới ngưỡng 330 KiB. Không dùng số liệu này để tuyên bố tăng tốc.
- Hồi quy chuyển Note/To-do với 400 đoạn/22 ảnh trên Chromium: 4 vòng không parse lại nội dung nặng, reuse DOM, không mất draft, đảo nhanh và kiểm tra thuộc tính không an toàn PASS. Một vòng dưới tải đồng thời có frame đầu ~873ms, các vòng khác ~39–61ms; không được coi là kiểm chứng 60/120 fps hoặc khẳng định hiệu năng không lag; cần đo riêng và thiết bị thật.
- Hồi quy PIN trên bản build: desktop + mobile mô phỏng PASS tạo/đổi/gỡ, sai PIN, hủy đang xác thực, quota và reload.

### Giới hạn và quyết định

Không tuyên bố hoàn tất đồng bộ toàn app. Bản nháp xung đột giữ trong editor cho đến khi người dùng sao chép/đối chiếu; chưa có lưu bền vững phục hồi bản nháp xung đột qua đóng tab. Khi bản ghi bị xóa hoặc đổi khóa/loại, không ghi nháp cũ; cần kiểm định tiếp trải nghiệm cứu bản nháp, mọi luồng bất đồng bộ media/reminder và tính nguyên tử giữa IDB và localStorage trong rollback. Tất cả cổng chưa xác minh trong bảng trên vẫn HOLD phát hành công khai. Cần CI/CodeQL/Vercel exact head PASS và phê duyệt riêng trước merge.

### Yêu cầu UX thanh lọc ghi chú (01/01/2027)

Thanh lọc nhanh chuyển sang đúng một hàng, nút không co/không xuống dòng, vùng cuộn ngang độc lập, thanh cuộn mảnh, giữ kích thước chạm tối thiểu 44 px trên mobile; dùng lại cơ chế rail BuyoBooth tránh xung đột trackpad/zoom, tự hiện nút được focus/chọn, không làm cuộn nhảy. Trình duyệt thật mô phỏng: desktop viewport rail 255 px / nội dung 348 px, wheel cuộn 93 px; mobile 263 / 348 px, vuốt touch cuộn 85 px. Cả 5 nút cùng offsetTop=4, chiều cao 28 px desktop/44 px mobile, chọn bộ lọc cuối và trở về đầu PASS, không page error. Kịch bản `scripts/note-filter-rail-browser.mjs` chạy trong CI. Lần harness đầu gọi disclosure trước khi render, không dùng để suy ra lỗi app; sửa chờ control xuất hiện rồi chạy thành công.

Regression bổ sung cho đa tab: mobile Chromium 390×844 mô phỏng, 6/6 hành trình như desktop PASS. Hồi quy ảnh gốc 5 kết quả PASS bao gồm quota giữ nguyên, không giả ảnh HD thành gốc, tải đúng hash desktop/mobile và thay phiên bản ảnh sửa độ phân giải đầy đủ; backup 6/6 PASS. Mẫu synthetic không thay thế thiết bị vật lý.

Kiểm định typography và ngôn ngữ thiết kế toàn app là vòng riêng: static inventory có 23 tệp OTF SF Pro (5.980.884 byte), 31 khai báo font-face, nhiều stack ưu tiên bản font tĩnh; chữ mẫu tiếng Việt NFC có glyph trong hai font regular, nên không kết luận thiếu glyph chỉ do cảm nhận. Cần dùng font hệ thống Apple tại thiết bị Apple theo hướng dẫn [Typography](https://developer.apple.com/design/human-interface-guidelines/typography), [Managing fonts](https://developer.apple.com/documentation/technologyoverviews/managing-the-fonts-for-your-app) và xem xét quyền phân phối [Apple Fonts](https://developer.apple.com/fonts/). Kiểm định thực tế các màn hình/kiểu font, ngưỡng đọc tiếng Việt, phóng to, tương phản, motion và thiết bị riêng theo [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) và [Motion](https://developer.apple.com/design/human-interface-guidelines/motion). Không công bố chứng nhận hoặc tương đương native khi chưa đủ bằng chứng.
- Sau thay đổi thanh lọc một hàng và chốt base bản nháp khi người dùng sửa rồi hoàn nguyên ngay trước chuyển ghi chú: rerun lint, 10/10 root, backend, 29/29 standalone, 545/545 Vitest (57 tệp), build và Doctor PASS. Startup JS+CSS cuối 320,01 KiB gzip/20 asset, không vượt budget 330 KiB. Desktop đa tab rerun 6/6, rail desktop/mobile 2/2. Không cộng gộp các lần chạy để suy ra số người dùng hay chứng nhận thiết bị thật.
