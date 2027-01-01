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
