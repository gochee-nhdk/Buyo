# Hướng Dẫn Đóng Góp (Contributing Guide)

Cảm ơn bạn đã quan tâm và đóng góp cho dự án **Buyo - Gọn việc trọn nhịp**!

- **Ứng dụng trực tuyến:** [https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/)
- **Kho mã nguồn:** `gochee-nhdk/Buyo`

## Cấu trúc kho mã nguồn

```text
Buyo/
├── api/        # Vercel Serverless Functions (api/ai/[action].js, api/notifications/[action].js)
├── server/     # Node.js stateless AI & SMTP relay (Render) + security test suite
├── client/     # Pure Webapp / PWA Frontend (React 19 + React Compiler, TypeScript 7, Vite 8, Tailwind CSS 4, Zustand 5)
└── docs/       # Tài nguyên nhận diện thương hiệu cho GitHub
```

## Yêu cầu môi trường

- **Node.js** `26.x` (khớp `client/package.json` và CI)
- **npm** `>= 10.x`
- Ngăn xếp chính: **React 19** (+ React Compiler), **TypeScript 7**, **Vite 8**, **Tailwind CSS 4**, **Zustand 5**, **Vitest**, **Oxlint**.

## Quy trình đóng góp mã nguồn

1. **Fork** repository `gochee-nhdk/Buyo` về tài khoản GitHub của bạn.
2. Tạo nhánh mới cho tính năng hoặc bản sửa lỗi:
   ```bash
   git checkout -b feature/ten-tinh-nang
   ```
3. Cài đặt môi trường và chạy đầy đủ bộ kiểm định tự động:
   ```bash
   npm run install:ci
   npm run lint
   npm test
   npm run build:all
   npm run doctor:check
   ```
4. Thực hiện thay đổi và tuân thủ các tiêu chuẩn bắt buộc của Buyo:
   - Giao diện web tham chiếu **Apple HIG**, nội dung ưu tiên bề mặt dễ đọc (font hệ thống Apple / Inter Variable OFL, chuyển động theo ngân sách frame và tùy chọn accessibility, hỗ trợ Sáng/Tối, không dùng `backdrop-blur`, không dùng `transition-all`, không dùng OS emoji trong UI, không dùng dấu em-dash hoặc en-dash trong tiếng Việt, tiêu đề `h1`-`h4` không chứa ngoặc đơn `(...)`).
   - Giữ nguyên kiến trúc **100% Local-First** - không lưu dữ liệu cá nhân, tệp đính kèm, ảnh Camera hay bản ghi âm của người dùng lên máy chủ.
   - Giữ đồng bộ tuyệt đối (100% parity) giữa `client/api/` (Vercel Serverless) và `server/src/` (Render Node.js) cho toàn bộ 27 nhà cung cấp AI tích hợp, endpoint `/api/ai/transcribe-audio` và 7 mẫu thông báo Apple Mail.
   - Không commit thông tin nhạy cảm (API Keys, mật khẩu, email cá nhân).
5. Tạo commit theo chuẩn Conventional Commits:
   ```bash
   git commit -m "feat(po): add bulk drag-and-drop into project folders"
   ```
6. Push lên nhánh của bạn và tạo **Pull Request (PR)** vào nhánh `main`.

## Real-Time Release Sync Checklist (GitHub Docs + Privacy Policy & Terms)

**Quy tắc bắt buộc (Zero Drift):** Mọi PR hoặc commit có thay đổi về tính năng (thêm/xóa/sửa), ngăn xếp công nghệ, API endpoint, cấu trúc IndexedDB, cơ chế sao lưu/mã hóa, hoặc quyền truy cập phần cứng (Camera, Microphone, Storage...) **BẮT BUỘC** phải cập nhật đồng bộ trong **CÙNG MỘT COMMIT / RELEASE** trước khi gửi PR hoặc hoàn tất tác vụ:

- [ ] `README.md`: Cập nhật tổng quan tính năng, phiên bản ngăn xếp công nghệ khớp `package.json`, sơ đồ kiến trúc và hướng dẫn nhanh.
- [ ] `HUONG_DAN_SU_DUNG.md`: Cập nhật hướng dẫn sử dụng tiếng Việt khớp giao diện và luồng thao tác mới nhất (gỡ bỏ hoàn toàn hướng dẫn cho tính năng đã xóa).
- [ ] `SECURITY.md`: Cập nhật đường dẫn backend/serverless thực tế (`api/`, `server/src/`), danh sách IndexedDB stores, cơ chế bảo mật và công bố quyền Camera/Microphone/SMTP/AI.
- [ ] `CONTRIBUTING.md`: Cập nhật cấu trúc thư mục, yêu cầu môi trường và lệnh kiểm định nếu thay đổi.
- [ ] `client/src/features/settings/components/ShieldTab.tsx`: Cập nhật **Chính sách bảo mật** (Privacy Policy), **Điều khoản sử dụng** (Terms of Service) và ngày cập nhật lần cuối khớp với mọi thay đổi về dữ liệu, AI, SMTP hoặc quyền thiết bị.
- [ ] Xác minh vượt qua toàn bộ cổng kiểm định tự động (`npm run doctor:check`, `npm run lint`, `npm test` bao gồm `releaseQa.test.ts` & `docsAndLegalSync.spec.ts`, và `npm run build:all`) với 0 lỗi.


## Vận hành và phát hành

- Không thay đổi lockfile ngầm khi chạy CI; dùng `npm run install:ci`.
- Kiểm thử độc lập mới theo tên `*.test.ts` được phát hiện tự động, kiểm thử Vitest theo tên `*.spec.ts(x)`. Không cho phép suite trống báo PASS.
- Khi đổi môi trường triển khai, cập nhật URL health check đúng dịch vụ. Không bỏ qua probe vì thiếu biến cấu hình. Các probe chỉ kiểm tra GET công khai, không dùng khóa AI hay tài khoản SMTP.
- Gói phát hành phải giữ bố cục dự án, mã nguồn, lockfile, `client/dist` và SBOM; kiểm tra nội dung ZIP và SHA-256 trước khi công bố.

### Kiểm thử an toàn dữ liệu và tích hợp trước phát hành

- Kiểm thử import backup với giao dịch bị hủy trước commit, lỗi sau commit và lỗi phục hồi; phân biệt rollback xác minh được với lỗi chưa xác minh. Không dùng dữ liệu thật trên production để kiểm thử phá hủy.
- Kiểm thử gộp lượt đọc PO khởi động, bỏ kết quả cũ sau thao tác ghi, chuẩn hóa mã PO khi đọc không ghi, di trú note có PIN không tách; kiểm tra WASM Range không ghi cache thiếu, chỉ bundle runtime tiêu chuẩn/JSEP với guard tên file, tải các route lớn theo thao tác. Kiểm thử xuất/nhập Excel mật khẩu đã che, bảo toàn metadata PO, ghi chú và trạng thái lưu khi lỗi quota; xuất workbook thật kiểm tra nội dung/thẻ/nhắc việc có PIN, nhập cập nhật không ghi đè PIN/rich media/task reminders, bỏ qua placeholder, phân biệt Unicode tiêu đề, và tiêm xung đột khóa/sửa ghi chú trước giao dịch ghi nguyên tử.
- Dùng credential giả và mock network cho xác minh nhà cung cấp AI; khóa mơ hồ phải chọn nhà cung cấp trước khi truyền, không gửi email thật hoặc thực hiện inference trả phí trong CI.
- Đối chiếu ca runtime với ca unit/regression, ghi rõ trình duyệt/tính năng còn bị chặn, chỉ công bố PASS khi đã xác minh đầu ra.

### Note multimedia regression gates
- Exercise distinct image files, identical image uploads, broken/unsupported image inputs, per-occurrence edit/delete and reload; never replace a failed decode with another image.
- Exercise each Office format routed by the shared validator, TSV, empty formula cache vs legitimate zero, identical filenames/sizes and equal prefix with different suffixes, and sheet switch isolation.
- The 50k-character Markdown timing benchmark runs alone before concurrent standalone suites; its original elapsed-time thresholds and failure gate are unchanged.
- Update-toast QA: verify continuous linear rotation from ready through updating, stable DOM identity and no new network action; respect the effective motion policy.
- Verify the empty image text hint is not editable/exported, the frame and hint update during Vietnamese IME typing and clearing, and text remains WYSIWYG at multiple zoom levels.
- Verify card removal affects only the selected card and does not erase shared content-addressed attachments. Never execute uploaded macros or active SVG for preview.

**QA Google authorization key (AQ):** Kiểm thử Gemini Developer API trước, Vertex Express sau từ chối rõ ràng; khẳng định 429/503/timeout không phát sinh yêu cầu sang endpoint khác. Không dùng khóa thật trong mã, fixture hoặc log.

- Kiểm thử vòng đời Camera/Microphone khi quyền được cấp muộn, đóng/chuyển ghi chú, dừng/hủy và ghi lỗi; kiểm tra khung ảnh đúng tỷ lệ, không lưu ảnh thất bại như thành công. Kiểm tra hiệu ứng xóa bay ra khỏi mép viewport chỉ sau ghi thành công, lớp hiển thị tạm không ghi vào HTML, không chặn lần xóa tiếp theo; kiểm tra trạng thái giảm chuyển động và trường nhập sáng/tối.
- Kiểm tra OCR trên dữ liệu ảnh tổng hợp tiếng Việt nhiều cột và nền sáng/tối; kiểm tra mã/số, độ đầy đủ, tọa độ vùng chữ, thời gian nguội/ấm, cache theo nội dung và đảm bảo quét mặc định không gọi AI. Chỉ đưa model mới vào luồng ưu tiên khi kiểm tra kích thước, tính toàn vẹn và bảng ký tự đều PASS.
- Kiểm thử Notes có nhiều task trong cửa sổ thường/thu gọn, kích thước thấp và bàn phím di động. Xác minh khả năng cuộn, bàn phím, focus và chỉ một điều khiển mở/đóng danh sách xuất hiện tại mỗi thời điểm.
- So sánh OCR theo thời gian từ thao tác mở đến kết quả xem trước, thời gian toàn bộ lượt nhận dạng, mở lại từ cache và độ chính xác nhãn/ô trên cùng ảnh tổng hợp. Báo rõ model đã tải sẵn hay chưa; không suy luận tốc độ/độ chính xác dịch vụ khác từ một video thiếu khung nhận dạng.

- Kiểm thử lỗi Voice AI 503/timeout trên cả Vercel và Render, chỉ gửi lại khi người dùng xác nhận; bản ghi tạm trong RAM được xóa khi hết hạn, bỏ hoặc đổi ghi chú.

- Đo OCR trên bộ dữ liệu có vùng chữ gốc, ghi CER/WER, tỷ lệ vùng có văn bản, độ chính xác tọa độ và thời gian lượt đầu/cuối; kiểm thử chuỗi số giống điện thoại nhưng không có ngữ cảnh. Không cache kết quả quét bổ sung chưa hoàn tất như kết quả cuối.

- Kiểm thử lưới Camera đúng vùng object-contain, torch/flash theo khả năng và trạng thái thực của thiết bị, đèn màn hình trắng toàn vùng app với preview thu nhỏ đồng bộ lưới, vòng chụp ngoài cố định và chỉ lõi nảy, một nút chụp, điều khiển icon có nhãn truy cập, thu hồi camera/đèn khi đóng, khung native/fallback đúng ghi chú, giải mã giới hạn và tự tăng nét nhẹ cục bộ, giữ ảnh độ phân giải cao nguyên gốc khi có thể, không đổi kích thước hoặc tạo chi tiết giả. BuyoBooth Studio: kiểm thử flash màn hình trước, đèn sau tự tắt, tắt flash tùy chọn và đếm ngược 2/3/5/8/10 giây; kiểm thử đủ 3/4/6 khung mới theo thời gian video, hủy/luồng bị đứng/đổi cửa sổ/đóng, timeout mã hóa, chụp Camera thường với hẹn giờ tùy chọn và filter, chỉ lưu khi xác nhận; 14 bố cục × 23 khung với ảnh ngang/dọc nằm trong ngân sách, 34 màu phim có kiểm thử khác biệt, alpha và màu trung tính; xem trước nhẹ dùng chung phép màu pixel với bản xuất, kiểm tra không mã hóa lại hoặc chạy worker xuất ảnh toàn phần khi đổi mẫu; kiểm tra bản xem lại nâng nét từ ảnh gốc có ngân sách RAM và hủy worker trước khi lưu; chạy `node scripts/camera-ux-browser.mjs` để kiểm tra đèn trắng thật cả giao diện tối, nút tròn, cuộn ngang và toast căn giữa viewport; worker pixel tải khi cần, truyền từng vùng ảnh, hủy đúng lúc và không đổi kết quả khi fallback. Kiểm tra tự cân bằng sáng/màu trên mô phỏng vùng tối, ảnh sáng đủ và màu bão hòa; kiểm tra khử nhiễu trên ảnh tổng hợp với sai số vùng tối giảm, cạnh tương phản cao và alpha nguyên vẹn; tăng nét không làm mất lợi ích giảm nhiễu. Tùy chỉnh sau chụp không tái mở camera, không làm mất ảnh trước khi xử lý lỗi, thử chuẩn bị xem trước lại đủ khung khi Canvas lỗi, lần lưu lại dùng kết quả đã xuất nếu mẫu không đổi và giải phóng ảnh tạm. Chạy `node scripts/photo-booth-browser.mjs` với bản build, camera giả lập Chromium, dữ liệu thử nghiệm, viewport desktop/điện thoại/nằm ngang; không xin quyền camera thật, không mạng ngoài. Kiểm thử callback video bị treo, đồng hồ hoặc bộ đếm đứng, dự phòng kiểm tra thay đổi pixel cục bộ có giới hạn; mô phỏng ảnh thứ ba lỗi hai lần, giữ ảnh đầu và hoàn thành phần còn lại; chuyển chế độ không tái mở luồng, Camera hẹn giờ hủy được và màu ảnh thực khớp lựa chọn. Thiết bị vật lý và chất lượng ảnh ánh sáng thật vẫn cần kiểm thử riêng.

- Kiểm thử sao lưu đầy đủ thiếu/sai ảnh gốc, thẻ tệp, chứng từ PO, manifest binaryCoverage, ID đụng khác byte, dữ liệu gốc bị hỏng dù hash metadata khớp, phục hồi bản nhẹ giữ nguồn sẵn có hoặc báo chưa xác thực đầy đủ, và hủy lưu file, sai mật khẩu giữ hộp thoại thử lại, gói mã hóa sai cấu trúc không hỏi lại vô hạn, chống gửi lặp thao tác nhập. Hồ sơ phát hành phải phân biệt PASS, PARTIAL, FAIL và NOT_RUN.
- Kiểm tra ảnh HD tối đa 1280×720 hoặc 720×1280 đúng tỷ lệ, ảnh nguồn lưu riêng theo ID/SHA-256 và giao dịch atomic Note + blob, tải xuống từng ảnh đúng bytes kể cả sau reload/backup, OCR quét lại sử dụng URL tạm của ảnh gốc và thu hồi khi đóng, không tráo ảnh trùng, không ghi thành công khi quota lỗi. Kiểm tra xung đột nhập PO trống/hỏng, định danh tên tệp, bản sửa đổi thiếu dữ liệu hoặc nhiều đợt nhập, và đảm bảo chứng từ hợp lệ không thay đổi khi từ chối. Kiểm thử PWA Note offline bằng `node scripts/note-offline-browser.mjs` sau build. Kiểm tra thông báo trạng thái tự đóng khi con trỏ nằm trên vị trí toast, không chặn điều khiển phía dưới; nút Hoàn tác vẫn tương tác. Kiểm tra số đếm ngược không che vùng ảnh, camera đã ngắt trước decode/ghép, worker/fallback giữ kết quả đúng màu, mẫu có chữ cân đối và ảnh gốc tải về có chất lượng xuất đầy đủ.

- Với OCR dấu tiếng Việt, kiểm thử từ ngắn đứng riêng và các cặp Họp/Hộp/Hợp, mã/số, dấu câu, tọa độ hai biến thể; báo độ chính xác trước/sau và số vùng vốn đúng bị thay đổi. Không đánh giá độ chính xác dựa trên số vùng nhận diện đơn thuần.

- Motion QA: verify continuity at rapid retarget and resize (including unequal-width tabs), zero unnecessary horizontal/vertical ancestor scrolling, bounded animation lifetime, low-power/reduced-motion collapse and overlapping WAAPI click cancellation. Check that Settings counts do not load or rewrite the full PO list. The FPS target is not a measured device guarantee.

- Workspace CRUD QA: run `node scripts/workspace-crud-browser.mjs` on the local built app, using isolated synthetic records, edit/pin/delete/reload and sealed credential preservation, desktop and mobile card layout.
- Vault fault QA: run `node scripts/vault-integrity-browser.mjs` on loopback Vite dev. Test transient key-read failure, missing key with ciphertext, lock during startup, simultaneous first tabs without Web Locks, quota during key conversion, mixed-ciphertext crash rollback, snapshot preservation, successful wrapped commit and another active tab blocking conversion. Only synthetic fixtures. Run `node scripts/vault-mode-recovery-browser.mjs` on the same loopback Vite dev server to test interrupted PIN/passphrase changes in both directions and ciphertext preservation.
- Note DOM QA: unchanged unlocked heavy editor must reuse sanitized detached nodes; changed DOM, locked/deleted owner and mismatched content must discard cache.
- Note PIN QA: run `node scripts/note-pin-browser.mjs` against the local built app with synthetic PINs, desktop and touch input, delayed verification, wrong PIN, change, unlock, remove and reload; inject ciphertext-decode loss, stale credential, rapid pin toggles and delayed metadata writes to verify unrelated body/PIN preservation.
- Notes rapid-switch QA: verify selected title/body/checklist and save indicator across rapid switching, draft flush, keyboard tab navigation; run `scripts/note-mode-switch-browser.mjs` against loopback Vite dev server (synthetic heavy note + checklist, isolated OCR Worker support, timing diagnostic not FPS certification); search accents, tags, filenames, zero results, and locked metadata privacy. Theme QA: verify only-old snapshot circular reveal/withdraw from the toggle, new root not captured, actual control hit-testing, translucent pointer-transparent lens fallback (no blank frame), rapid real pointer switches, keyboard/scroll, reduced motion, latest theme and no stale cleanup. Touch viewport QA: verify portrait and landscape phones, coarse-pointer tablets (including attached mouse), keyboard occlusion, visible panel scroll, pinch zoom and resize; no layout-height clipping. CI runs `node scripts/browser-smoke.mjs` against the local production build and pinned Playwright Chromium, with synthetic storage only, native iris in both directions, consecutive real pointer input, keyboard activation, and simulated phone/tablet keyboard occlusion, and manual PO total/persistence with no source-file action when none exists. Physical iOS/Android performance remains a separate QA requirement. Backup QA: require encryption for manual export with locked notes, verify raw PIN/body/tag/reminder absence in folder mirrors, preserve local locked note and binary references under each import strategy, abort conflicting concurrent writes/rollback and forged attachment identity collisions; ensure metadata scans retain atomic quota rollback and never bulk-materialize ciphertext.
- Sidebar QA: main navigation and Notes/To-do use the same non-rotating panel icon; keep independent aria-controls/labels, a single Notes disclosure endpoint in the same leading header slot, title to its right, and focus return.
- PO filter QA: verify borderless selected tint with separate keyboard-focus outline in Light/Dark, primary text tokens for range/series/date titles, legible actionable zero-count options, green ON/neutral OFF note switch, all six column popovers, 44px touch targets, keyboard sort, selected series across empty folders, first/second date clicks in either order, live zero-result-to-match recovery without unmounting desktop/mobile headers in list and supplier views; reset must never write/delete records.

- Regression QA: mixed legacy Notes must survive an aborted atomic migration and repeated retry, preserve rich body/image IDs, tasks and locked notes, reject autosave after missing/unreadable records or conflicting write. Check reminder recovery after stale scans and multi-tab PO notifications.
- Office QA: use synthetic ~5 MB Excel/Word files, compare cold/hot preview latency, switch sheets while retaining the prior grid until ready, reopen without repeated parse while within cache budgets, verify content, cancel obsolete loads and clear preview caches on lock.
- OCR QA: [v23 bilingual synthetic fixture benchmark](docs/qa/ocr-v23/README.md) measures per-region coverage, CER and WER in clear, dim, blurry and handwriting-style samples; no accuracy guarantee for real handwriting. Verify ambiguous digits/IDs not overwritten and empty local OCR permits only explicit AI requests.
- Desktop/mobile QA: run responsive route entry-point checks at 1440×900, 320×640 and 844×390, including viewport clipping; compare sidebar rapid reversal and system/low-power behavior. [Apple HIG Motion](https://developer.apple.com/design/human-interface-guidelines/motion), [Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars). Chromium emulation is not a physical iPhone/Android FPS benchmark.

- PO folder regression: run `node scripts/po-folder-undo-browser.mjs` and `node scripts/po-folder-status-race-browser.mjs` on loopback Vite dev. Verifies real UI stale undo, latest undo, persistence, selected-ID reads, concurrent receipt/move, and mixed-folder atomic rollback with real IndexedDB fault injection.

- Kiểm tra hồi quy đa tab trên Vite loopback bằng `BUYO_URL=http://127.0.0.1:4196/ node scripts/note-cross-tab-browser.mjs`: đồng bộ bản sạch, xung đột cùng trường, hợp nhất trường độc lập, restore và đổi PIN; không dùng dữ liệu thật.
