# 📖 Cẩm Nang Sử Dụng Toàn Diện Buyo

**Hiển thị và khả năng tiếp cận:** Buyo ưu tiên font hệ thống trên thiết bị Apple; Windows/Android và nền tảng khác dùng Inter Variable cục bộ (đủ dấu tiếng Việt). Cài đặt giao diện hỗ trợ tăng tương phản theo hệ thống và mặc định tôn trọng Giảm chuyển động ở hồ sơ mới. Tùy chọn đã lưu được giữ nguyên. Phóng to chữ và bố cục có thể khác theo thiết bị/trình duyệt; web không phải giao diện native Apple.

### Gọn việc trọn nhịp • Thiết Kế Chuẩn Apple HIG • Bảo Mật 100% Local-First (Pure Webapp / PWA)

> Chào mừng bạn đến với **Buyo** - Không gian làm việc cá nhân, trợ lý tác nghiệp và quản lý Đơn mua hàng (PO) nội bộ 100% Local-First, vận hành mượt mà trên Desktop và Mobile (iOS / Android) với điều hướng tinh gọn 3 mục: **Bàn làm việc**, **Quản lý PO** và **Cài đặt**.

---

## 📑 Mục Lục
1. [🧭 Điều hướng 3 mục & Cài đặt ứng dụng PWA](#1-dieu-huong-3-muc--cai-dat-ung-dung-pwa)
2. [⌨️ Bảng phím tắt toàn năng](#2-bang-phim-tat-toan-nang)
3. [🔍 Tìm kiếm nhanh toàn cục (`Ctrl + K` / `⌘ + K`)](#3-tim-kiem-nhanh-toan-cuc-ctrl--k--cmd--k)
4. [📦 Quản lý Đơn mua hàng (PO) & Thư mục Dự án PO](#4-quan-ly-don-mua-hang-po--thu-muc-du-an-po)
5. [🛡️ Két quản lý Tài khoản (Account Vault)](#5-ket-quan-ly-tai-khoan-account-vault)
6. [🔗 Danh mục Liên kết nhanh (Quick Links)](#6-danh-muc-lien-ket-nhanh-quick-links)
7. [🏪 Danh bạ Cửa hàng & Bản đồ 1 chạm](#7-danh-ba-cua-hang--ban-do-1-cham)
8. [📝 Ghi chú nhanh: Ảnh, Camera, Tệp đính kèm, Talk-to-Text & Nền ghi chú](#8-ghi-chu-nhanh-anh-camera-tep-dinh-kem-talk-to-text--nen-ghi-chu)
9. [🧮 Tính toán tự động Math Notes & Smart Checklist](#9-tinh-toan-tu-dong-math-notes--smart-checklist)
10. [🔍 Live Text OCR & Trình sửa ảnh Apple Pro Studio](#10-live-text-ocr--trinh-sua-anh-apple-pro-studio)
11. [🤖 Cấu hình AI đa nhà cung cấp (Tự nhận diện khóa) & 9 công cụ Writing Tools](#11-cau-hinh-ai-da-nha-cung-cap-tu-nhan-dien-khoa--9-cong-cu-writing-tools)
12. [📧 Thông báo Email SMTP chuẩn Apple Mail (7 loại thông báo)](#12-thong-bao-email-smtp-chuan-apple-mail-7-loai-thong-bao)
13. [🔒 Khóa màn hình, Khóa ghi chú riêng tư & Quyền riêng tư](#13-khoa-man-hinh-khoa-ghi-chu-rieng-tu--quyen-rieng-tu)
14. [💾 Sao lưu & Phục hồi dữ liệu mã hóa (`.buyobackup`)](#14-sao-luu--phuc-hoi-du-lieu-ma-hoa-buyobackup)
15. [📊 Nạp & Xuất bảng tính Excel (`.xlsx`) & Giao diện Sáng / Tối](#15-nap--xuat-bang-tinh-excel-xlsx--giao-dien-sang--toi)

---

## 1. 🧭 Điều hướng 3 mục & Cài đặt ứng dụng PWA

Buyo tối giản toàn bộ thao tác xoay quanh 3 khu vực chính trên thanh điều hướng:
- **Bàn làm việc:** Tập trung Tài khoản phần mềm, Liên kết nhanh và Danh bạ cửa hàng/chi nhánh.
- **Quản lý PO:** Tải lên, bóc tách, phân loại theo Thư mục Dự án PO, theo dõi lịch giao hàng và xuất báo cáo Excel PO.
- **Cài đặt:** Quản lý Hồ sơ doanh nghiệp, Khóa AI đa nhà cung cấp (Google Gemini 4 Helium, OpenAI, Claude, OpenRouter, Groq, DeepSeek...), Email SMTP, Sao lưu `.buyobackup`, Bảo vệ dữ liệu (Chính sách bảo mật & Điều khoản sử dụng) và Giao diện.

**Cài đặt thành App (PWA):** Mở trực tuyến và chờ Service Worker cài thành công. Các phân hệ lớn nên mở ít nhất một lần để có tài nguyên cache dùng ngoại tuyến.
- **Windows / macOS (Chrome, Edge):** Mở [https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/) rồi bấm biểu tượng **Install Buyo** trên thanh địa chỉ.
- **iOS / Android (Safari, Chrome):** Chọn **Chia sẻ → Thêm vào màn hình chính (Add to Home Screen)**.

---

## 2. ⌨️ Bảng phím tắt toàn năng

| Phím tắt (Windows) | Phím tắt (macOS) | Tác vụ |
|---|---|---|
| **`Ctrl + K`** | **`⌘ + K`** | Tập trung thanh **Tìm kiếm nhanh** / mở rộng tìm kiếm toàn cục |
| **`Alt + N`** hoặc **`Ctrl + J`** | **`⌥ + N`** hoặc **`⌘ + J`** | Đóng / Mở cửa sổ **Ghi chú nhanh (Quick Note)** |
| **`Ctrl + \`** | **`⌘ + \`** | Thu gọn / Mở rộng thanh điều hướng (Sidebar) |
| **`/`** | **`/`** | Đưa con trỏ vào ô lọc nhanh tại Bàn làm việc |
| **`Alt + ↑` / `Alt + ↓`** | **`⌥ + ↑` / `⌥ + ↓`** | Di chuyển thứ tự dòng lên / xuống trong bảng |
| **`Esc`** | **`Esc`** | Đóng kết quả tìm kiếm, hộp thoại hoặc cửa sổ đang mở |
| **`Tab`** | **`Tab`** | Chuyển nhanh giữa các nhóm lọc trong kết quả tìm kiếm |
| Gõ phép tính + **`=`** | Gõ phép tính + **`=`** | Tự động tính kết quả Math Notes ngay trong ghi chú |

---

## 3. 🔍 Tìm kiếm nhanh toàn cục (`Ctrl + K` / `⌘ + K`)

Thanh tìm kiếm trực tiếp (`GlobalInlineSearch`) luôn sẵn sàng ngay trên thanh tiêu đề:

- **Tìm kiếm mờ chống sai chính tả (Fuzzy Search):** Gõ số PO, tên nhà cung cấp, tên mặt hàng, mã vạch (barcode), tên **Thư mục Dự án PO**, tiêu đề ghi chú, tài khoản, liên kết hoặc mã cửa hàng để thấy kết quả ngay lập tức.
- **Mở rộng tìm kiếm:** Bấm nút **Mở rộng tìm kiếm** ở cuối khung gợi ý (hoặc nhấn `Ctrl + K` khi thanh tìm kiếm đang được chọn) để mở hộp thoại duyệt kết quả đầy đủ theo từng nhóm lọc và chạy chuỗi tác vụ 1 chạm.
- **Điều hướng 100% bàn phím:** Dùng phím mũi tên `↑` `↓` để chọn mục và bấm **Enter** để mở trực tiếp.

---

## 4. 📦 Quản lý Đơn mua hàng (PO) & Thư mục Dự án PO

### Tạo và quản lý Thư mục Dự án PO
1. Vào mục **Quản lý PO**. Trên thanh thẻ dự án phía trên bảng PO, bấm nút **+ Thư mục mới**.
2. Nhập tên dự án/chiến dịch, chọn màu nhận diện và bật **Ghim thư mục** (nếu muốn luôn ưu tiên hiển thị ở đầu thanh thư mục).
3. Để **đổi tên**, **đổi màu**, **bỏ ghim** hoặc **xóa** thư mục: bấm biểu tượng tùy chọn trên thẻ thư mục đó. Khi xóa thư mục, các đơn PO bên trong không bị mất mà tự động chuyển về trạng thái chưa phân loại. Menu tùy chọn bám nút thư mục khi cuộn nhẹ trên điện thoại và tự đóng nếu nút đi khỏi vùng hiển thị.

### Chọn nhiều / Chọn tất cả PO và kéo-thả hàng loạt vào Thư mục
1. Tích chọn từng đơn PO hoặc bấm ô **Chọn tất cả** trên tiêu đề bảng PO.
2. Nhấn giữ và **kéo-thả** cụm PO đã chọn thả thẳng vào bất kỳ thẻ **Thư mục Dự án PO** nào trên thanh thư mục phía trên (hoặc dùng thanh thao tác nhanh để gán thư mục).
3. Hoàn tác dùng trạng thái trước lần chuyển đã ghi; nếu PO hoặc thư mục đã thay đổi, Buyo báo không thể hoàn tác và giữ nguyên nhóm PO. Cập nhật trạng thái giao nhận được xác nhận sau khi giao dịch lưu thành công. Mọi thay đổi thư mục được lưu ngay vào IndexedDB (`po_folders`), đồng bộ tự động vào `.buyobackup` và xuất kèm cột **Dự án / Thư mục** khi xuất Excel PO.

### Nhập PO hàng loạt & Xem PDF trên Mobile/iOS
- Kéo-thả hoặc chọn nhiều tệp PDF/ảnh PO cùng lúc: Buyo trích xuất offline 100% với PDF thuần văn bản và tự động dùng AI Vision Google Gemini 4 Helium cho ảnh chụp hoặc PDF scan.
- Tệp trống hoặc thiếu số PO/dòng hàng hợp lệ bị từ chối không ghi dữ liệu. Nếu tệp sửa đổi chỉ có số PO từ tên tệp hoặc còn thiếu dữ liệu cần xác minh, Buyo giữ nguyên đơn và tệp gốc trước đó; hãy kiểm tra chứng từ, nhập lại bản đúng hoặc chỉnh sửa đơn thủ công. Mỗi đợt nhập có tiến độ riêng. Thông báo trạng thái thông thường tự biến mất và không chặn nút phía dưới; thông báo có nút Hoàn tác vẫn thao tác được.
- Bấm vào từng đơn PO để mở chi tiết mặt hàng và xem bản gốc PDF qua trình xem Canvas `pdfjs-dist` sắc nét trên cả Desktop lẫn iPhone/iPad.

---

## 5. 🛡️ Két quản lý Tài khoản (Account Vault)

Lưu trữ an toàn toàn bộ tài khoản tác nghiệp nội bộ (ERP, SAP, POS, Portal nhà cung cấp...):

- **Tự động che giấu mật khẩu:** Mật khẩu mặc định hiển thị dạng `••••••••`.
- **Sao chép 1 chạm & Tự xóa Clipboard sau 45 giây:** Bấm nút sao chép mật khẩu để dùng nhanh; sau 45 giây Buyo tự động xóa bộ nhớ tạm để giảm rủi ro rò rỉ.
- **Kéo-thả sắp xếp thứ tự:** Kéo biểu tượng tay cầm ở đầu dòng (hoặc dùng `Alt + ↑/↓`) để ưu tiên tài khoản hay dùng.

---

## 6. 🔗 Danh mục Liên kết nhanh (Quick Links)

- **Phân loại theo danh mục:** Tổ chức gọn theo phòng ban hoặc quy trình tác nghiệp.
- **Ghim Yêu thích (`★`):** Đánh dấu sao để luôn đưa các liên kết quan trọng nhất lên đầu danh sách.
- **Mở liên kết an toàn:** Mở tab mới với chính sách `rel="noopener noreferrer"` và lọc giao thức URL an toàn.

---

## 7. 🏪 Danh bạ Cửa hàng & Bản đồ 1 chạm

- Lưu đầy đủ mã cửa hàng/kho, tên chi nhánh, khu vực, địa chỉ thực tế và số điện thoại liên hệ.
- Bấm **Xem bản đồ** để mở trực tiếp tọa độ trên Google Maps hoặc chạm số điện thoại để gọi nhanh trên điện thoại.

---

## 8. 📝 Ghi chú nhanh: Ảnh, Camera, Tệp đính kèm, Talk-to-Text & Nền ghi chú

Nhấn **`Alt + N`** (hoặc `Ctrl + J`) ở bất kỳ màn hình nào để mở **Ghi chú nhanh**:

### Danh sách Notes và To-do
- Khi danh sách ghi chú đang đóng, bấm biểu tượng panel sidebar trong thanh tiêu đề Notes để mở. Nút mở/thu gọn dùng cùng biểu tượng với thanh điều hướng chính, không xoay biểu tượng. Khi danh sách mở, chỉ có một nút thu gọn ở góc trái cùng vị trí với nút mở, tiêu đề và số đếm ở bên phải; nút điều hướng chính của app vẫn hoạt động độc lập. Dùng phím mũi tên hoặc Home/End để đổi Notes/To-do. Khi chuyển nhanh, tiêu đề và nội dung luôn đi cùng ghi chú được chọn. Khi đổi sáng/tối, hiệu ứng hình tròn mở rộng khi sang tối, thu lại khi sang sáng, bắt đầu từ nút đổi theme. Chỉ giao diện cũ được chụp tạm để giao diện mới vẫn nhận thao tác. Trình duyệt không tương thích dùng vòng ánh sáng trong suốt, không có màn che đen. Hiệu ứng có thể ngắt khi bấm, cuộn hoặc gõ; lựa chọn mới nhất được giữ. Hộp thoại trên điện thoại và máy tính bảng co theo vùng hiển thị khi bàn phím mở, không nhầm thao tác thu phóng hai ngón với bàn phím.
- Tìm nhanh trong sidebar bằng từ khóa có dấu hoặc không dấu, nhiều từ, #tag hoặc tên tệp/ảnh; dùng các chip **Đã ghim**, **Đã khóa**, **Có tệp**, **Nhắc việc** để thu hẹp; chip đang chọn có nền xanh nhẹ, viền xanh chỉ hiện khi focus bằng bàn phím. Kết hợp bộ lọc với tìm kiếm và bấm **Xóa bộ lọc** nếu không có kết quả. Nội dung/tệp/nhắc việc của ghi chú đang khóa không được tìm hoặc lọc cho tới khi mở khóa.
- Với To-do dài, cuộn chuột hoặc vuốt ngay trong vùng danh sách để xem các việc bên dưới. Trên cửa sổ thấp hoặc khi bàn phím di động mở, vùng ghi chú chuyển sang một khung cuộn đầy đủ. Dùng Page Up/Page Down hoặc Home/End khi vùng danh sách đang được focus.

### Tách biệt Ảnh (Thiết bị / Camera) và Đính kèm tệp
- **Nút Ảnh:** Cho phép chọn một trong hai thao tác:
  - **Chọn ảnh từ thiết bị:** Tải ảnh PNG, JPG, WebP từ máy tính hoặc thư viện ảnh điện thoại. Bản xem trong Ghi chú giới hạn HD 1280×720 (ảnh dọc 720×1280), giữ tỷ lệ. Buyo lưu ảnh gốc cục bộ riêng khi cần, bấm **Tải ảnh về máy** để nhận đúng chất lượng gốc. Nếu chỉnh sửa, bản xuất chỉnh sửa chất lượng cao được giữ riêng với bản HD. Để phục hồi ảnh gốc, xuất sao lưu đầy đủ kèm tệp đính kèm. Ảnh cũ từng bị nén không thể tự khôi phục chi tiết đã mất. OCR tự động dùng ảnh HD; chọn **Quét lại OCR** để đọc ảnh gốc khi còn nguồn. Bản gốc đã sửa/xóa có thể còn trong kho và bản sao lưu đầy đủ nhằm bảo vệ dữ liệu dùng chung.
  - **Chụp hình:** Camera phủ toàn bộ vùng app, giữ tỷ lệ ảnh gốc. Các biểu tượng điều khiển lưới 3×3, đèn/flash phần cứng (nếu hỗ trợ), đèn màn hình, đổi camera và đóng có chú thích khi rê chuột. Khi bật biểu tượng mặt trời, preview thu nhỏ mượt mà để nền trắng bao quanh chiếm phần lớn màn hình; độ sáng thực phụ thuộc thiết bị, không phải flash. Chỉ có một nút chụp ở giữa, phần tròn trong nảy nhẹ còn vòng ngoài cố định. Lưới và đèn giao diện không ghi vào ảnh. Buyo tự tăng nét nhẹ cho khung phù hợp đến 4,2 MP, giữ ảnh độ phân giải cao nguyên gốc khi có thể; ưu tiên ảnh tĩnh/khung video thực, giới hạn 10 MP và cạnh 3839 px, không tạo chi tiết giả. Sau chụp dùng biểu tượng chụp lại hoặc dấu tích để chèn; nếu lưu thất bại ảnh xem trước vẫn được giữ. Camera thiết bị là lựa chọn dự phòng khi camera trực tiếp không mở được. Ảnh được xử lý và lưu 100% cục bộ trong IndexedDB, không tải lên máy chủ Buyo.
  - **BuyoBooth Studio:** Chọn BuyoBooth ở thanh chế độ phía trên. Chọn **Bố cục** (14 mẫu gồm dọc, ngang, lưới, Hero, Story, Gallery, Duo, Bento, Album), **Khung** (23 phong cách có họa tiết, chữ và trang trí riêng) và **Màu phim** (34 kiểu phân nhóm). Màu phim là thiết kế riêng lấy cảm hứng từ ảnh phim, không phải LUT hiệu chuẩn của hãng. Bấm nút chụp duy nhất để bắt đầu, mỗi ảnh đếm ngược ở vùng nút chụp, không che mặt trong khung ngắm, theo lựa chọn 2, 3, 5, 8 hoặc 10 giây và lấy khung camera mới. Flash tự động bật mặc định trong BuyoBooth (có thể tắt): camera trước dùng ánh trắng màn hình ngắn, camera sau dùng đèn phần cứng nếu trình duyệt hỗ trợ; nếu không, có thông báo và dùng ánh sáng hiện có; bấm lại để hủy. Khi xem lại, bạn có thể ẩn bảng tùy chỉnh để xem ảnh lớn hơn, hoặc đổi khung, màu hay bố cục cùng số ảnh mà không chụp lại; đổi số ảnh cần **Chụp lại**. Camera ngắt sau khung cuối rồi chuẩn bị phần xem lại; giải mã và xử lý ảnh bằng worker nếu có hỗ trợ. Phần xem lại phản hồi bằng ảnh xem trước nhẹ rồi tự nâng độ nét từ ảnh gốc trong nền; thiết bị nhỏ được giới hạn RAM. Chỉ hiện bố cục phù hợp số ảnh đã chụp. Cuộn bánh xe chuột trên dải tùy chỉnh để kéo ngang, vuốt trên điện thoại hoặc dùng nút điều hướng. Thay khung và bố cục dùng lại ảnh đã xử lý, không mã hóa JPEG khi chọn mẫu. Màu mới được áp dụng cục bộ trên các ảnh xem trước nhỏ, dùng chung đường cong màu với bản xuất. Nếu lần chuẩn bị đầu lỗi, các khung đã chụp vẫn được giữ trong phiên; dùng **Thử ghép lại** hoặc đổi mẫu. Bản xuất độ phân giải đầy đủ chỉ được xử lý khi bấm lưu, độc lập với bản xem lại sắc nét; nếu lỗi có thể thử lại mà không cần chụp lại. Bấm dấu tích **Chèn vào ghi chú** để lưu một ảnh JPEG chất lượng cao; không tự lưu từng khung. Màu phim được xem trực tiếp gần đúng trên nguồn camera; bản ảnh ghép tự cân bằng sáng/màu khi thực sự cần và giảm nhiễu độ sáng/màu nhẹ theo vùng phù hợp, làm mịn rất nhẹ vùng tông da camera trước và tăng nét cục bộ; không nhận diện khuôn mặt, không gửi ảnh đi và không áp dụng làm đẹp vào ảnh chụp thông thường. Camera thường cũng có hẹn giờ tùy chọn và 34 bộ lọc màu có xem trực tiếp. Nếu một ảnh trong chuỗi bị lỗi, các ảnh đã chụp được giữ trong phiên để bạn tiếp tục từ ảnh còn thiếu hoặc bỏ chuỗi. Chất lượng ảnh phụ thuộc độ phân giải camera, ánh sáng và kích thước bố cục; không tạo chi tiết giả.
- **Nút Đính kèm tệp:** Dùng riêng để đính kèm tài liệu (PDF, Word, Excel, PowerPoint, ZIP...). Bạn vẫn có thể dán ảnh nhanh bằng `Ctrl + V` hoặc kéo-thả tệp trực tiếp vào vùng soạn thảo.

### Nhập chữ trên ảnh
- Mở ảnh, chọn **Chỉnh sửa ảnh**, chọn công cụ chữ rồi nhấp vị trí trên ảnh. Gợi ý **Nhập văn bản…** chỉ xuất hiện khi ô trống, không được sao chép hoặc lưu vào ảnh. Nhập chữ, kéo tay nắm để đổi kích thước, bấm dấu tích để xác nhận. Dùng Shift + Enter để xuống dòng.
- Khi đã nhập chữ, nền khung trở lại trong suốt để xem đúng kết quả trên ảnh. Chữ và lớp chỉnh sửa được xử lý cục bộ.

### Chuyển giọng nói thành văn bản (Talk-to-Text)
- Bấm biểu tượng **Micro** trên thanh công cụ ghi chú để bật chế độ đọc thành chữ (hỗ trợ **tiếng Việt** và đa ngôn ngữ).
- **2 cơ chế linh hoạt:**
  - **Nhận diện trực tiếp (Web Speech API):** Hiển thị chữ khi bạn đang nói; tùy trình duyệt/hệ điều hành, nhận dạng có thể sử dụng dịch vụ trực tuyến.
  - **Nhận diện AI đa nhà cung cấp (Google Gemini 4 Helium, OpenAI Whisper, Groq Whisper):** Khi cần độ chính xác cao hơn hoặc trên trình duyệt không hỗ trợ Web Speech API, âm thanh được ghi và gửi phi trạng thái qua `/api/ai/transcribe-audio` tới khóa AI có hỗ trợ giọng nói để chuyển thành văn bản sạch dấu câu, sau đó chèn thẳng vào vị trí con trỏ.
- Bấm **Dừng** để hoàn tất đoạn ghi, sau đó đổi ngôn ngữ hoặc chế độ (**Tức thì** / **AI Chuẩn**) và bấm **Bắt đầu**. Chế độ đa ngôn ngữ tự động dùng AI nếu có khóa phù hợp. Khi **Hủy**, đóng hoặc chuyển ghi chú/chế độ, bản ghi chưa gửi bị hủy và micro được giải phóng. Chế độ AI giới hạn 5 phút mỗi đoạn hoặc khi đạt giới hạn dung lượng.
- Bạn luôn có thể cấp hoặc thu hồi quyền Camera/Microphone bất kỳ lúc nào trong phần cài đặt quyền của trình duyệt.

- Khi AI không phản hồi, chọn **Thử lại bản ghi** hoặc **Bỏ bản ghi**. Buyo giữ tạm bản ghi trong RAM tối đa 5 phút, không tự gửi lại hoặc chuyển sang nhà cung cấp khác nếu chưa biết yêu cầu trước đã xử lý hay chưa. Yêu cầu trước có thể đã tính hạn mức. Đóng/đổi/khóa ghi chú sẽ xóa bản ghi tạm; chế độ Tức thì cần ghi âm lại.

### Nền ghi chú (8 kiểu nền sáng tạo)
- Bấm biểu tượng bảng màu (**Nền ghi chú**) trên thanh công cụ để chọn nhanh 1 trong **8 kiểu nền** trực quan, giúp phân loại ghi chú họp, báo giá, ý tưởng hay việc khẩn cấp chỉ trong nháy mắt.

---

## 9. 🧮 Tính toán tự động Math Notes & Smart Checklist

- **Math Notes:** Gõ phép tính bất kỳ kết thúc bằng dấu **`=`** để Buyo tự tính kết quả ngay trong dòng văn bản. Hỗ trợ đơn vị viết tắt tiếng Việt:
  - `k` / `nghìn` = 1.000 (ví dụ: `150k + 30k =` ra `180,000`).
  - `tr` / `triệu` = 1.000.000 (ví dụ: `2.5tr * 15% =` ra `375,000`).
  - Hỗ trợ phần trăm: `1,200,000 * 8% =` ra `96,000`.
- **Smart Checklist:** Chuyển nhanh giữa văn bản giàu (Rich Text) và danh sách việc cần làm có thanh tiến độ hoàn thành theo thời gian thực.

---

## 10. 🔍 Live Text OCR & Trình sửa ảnh Apple Pro Studio

- **Live Text OCR cục bộ (cache v24):** Khi chèn hoặc dán ảnh, Buyo ưu tiên `Tesseract.js` WASM với tiếng Việt và tiếng Anh (`vie+eng`), quét cả chữ sáng/tối khi cần và cập nhật vùng chữ theo từng lượt, kể cả khi ảnh đã được quét nền; quét bổ sung tối đa 3 vùng nền tối và tối đa 6 vùng chữ mờ trên nền sáng nếu cần; các từ ngắn đứng riêng được kiểm tra tối đa 32 vùng từ ảnh gốc bằng hai lượt nhận diện đồng thuận, chỉ sửa dấu khi chữ và vị trí khớp, không thay số hay mã; hiển thị kết quả đầu trước khi hoàn tất. Với ảnh tối, mờ hoặc chữ nhỏ, hai lượt chuẩn hóa ánh sáng cục bộ bổ sung những từ khớp cả hai lượt; số/mã mâu thuẫn không bị suy đoán ghi đè. Giao diện cảnh báo phần chưa chắc chắn. Chữ viết tay vẫn có thể nhận sai; không bảo đảm đủ mọi chữ. Dấu phân cách dọc được giữ khi OCR nhận dạng rõ giữa hai từ, không suy đoán từ đường kẻ bảng. Nếu lượt bổ sung hết thời gian, app báo kết quả còn thiếu, bạn có thể chọn quét lại; `TextDetector` chỉ xem trước khi có hỗ trợ. Neural OCR `onnxruntime-web` tại `/ocr/ort/` chỉ được bật khi model và từ điển tiếng Việt đạt kiểm tra. Quét mặc định không gửi ảnh/chữ đến nhà cung cấp AI. Mở **Bảng văn bản & thực thể** ngay cả khi chưa nhận diện được chữ và tự chọn **Gửi ảnh đến AI** để bổ sung vùng chữ còn thiếu (khung chữ AI ước lượng) hoặc **Gửi chữ sửa dấu** chỉ gửi các dòng chưa chắc chắn, không gửi ảnh. Bạn vẫn có thể bật/tắt **Hiện vùng chữ**, **Sao chép tất cả**, **Chèn vào ghi chú**, **Quét lại**, nhấp đúp sao chép từng dòng và chọn chữ để dùng thao tác thông minh. Độ chính xác/thời gian phụ thuộc chất lượng ảnh, thiết bị và cache; luôn rà soát nội dung, nhất là chữ số và dấu. Chỉ gợi ý gọi hoặc Zalo khi có ngữ cảnh số điện thoại rõ ràng và độ tin cậy đủ.
- **Trình sửa ảnh Apple Pro Studio:** Bấm phím `E` khi đang xem ảnh để chú thích bằng bút vẽ, dạ quang, hình học, mũi tên, hộp chữ tiếng Việt Telex/VNI chuẩn xác, cắt (Crop) hoặc xoay ảnh 90° ở độ nét Retina 2×.

---

## 11. 🤖 Cấu hình AI đa nhà cung cấp (Tự nhận diện khóa) & 9 công cụ Writing Tools

1. Vào **Cài đặt → Khóa AI**.
2. **Dán API Key** từ 27 nhà cung cấp tích hợp (**Google Gemini 4 Helium**, **OpenAI**, **Anthropic Claude**, **OpenRouter**, **Groq**, **DeepSeek**, **xAI Grok**, **Mistral**, **Perplexity**, **Together AI**, **Fireworks AI**, **Cohere**, **Qwen**, **Moonshot Kimi**, **SiliconFlow**, **Novita AI**, **MiniMax**, **DeepInfra**, **SambaNova**, **GitHub Models**, **Zhipu GLM**, **Cerebras**, **NVIDIA NIM**, **Hugging Face**, **Replicate**, **Chutes**, **Voyage**). Nếu tiền tố xác định duy nhất nhà cung cấp, Buyo tự nhận diện; các khóa mơ hồ hoặc không nhận diện được yêu cầu người dùng chọn nhà cung cấp trước khi gửi khóa. Trong phạm vi nhà cung cấp đã chọn, Buyo tự dò vùng Global/CN cho Qwen, Moonshot, SiliconFlow, MiniMax, nhận diện chuẩn trạng thái hết số dư HTTP 402/429 và hỗ trợ cả khóa giới hạn quyền `/models`; kiểm tra model có thể phát sinh một yêu cầu tạo nội dung ngắn tùy nhà cung cấp. Hệ thống tải danh sách model thực tế qua `/api/ai/discover-key` và chọn sẵn model tối ưu để bạn bấm **Thêm khóa** trong 1 chạm hoặc đổi model ngay trong danh sách.
3. Nếu dùng máy chủ riêng (**Azure OpenAI**, **Ollama**, **LM Studio**, **vLLM**...), bấm **Chọn nhà cung cấp / Endpoint tùy chỉnh**, chọn **Endpoint tùy chỉnh** rồi nhập Base URL (Endpoint đám mây bắt buộc dùng HTTPS công khai chống SSRF; Endpoint cục bộ `http://localhost` chỉ chạy trong môi trường trình duyệt cho phép; trên production HTTPS, CSP hiện không cho phép HTTP localhost).
4. Bạn có thể thêm nhiều khóa từ nhiều nhà cung cấp khác nhau để tạo **nhóm khóa ưu tiên** - Buyo tự động phân bổ đúng năng lực (Văn bản, OCR Ảnh, Giọng nói) và chuyển dự phòng (failover) khi một khóa chạm hạn mức.
5. Trong Ghi chú nhanh, bấm nút **Writing Tools** để dùng 9 công cụ: **Tóm tắt nội dung**, **Rút ra ý chính**, **Viết chuyên nghiệp**, **Viết ngắn gọn**, **Sửa chính tả & câu từ**, **Mở rộng ý**, **Liệt kê việc cần làm**, **Dịch sang tiếng Anh** và **Dịch sang tiếng Việt**.
6. Lưu ý: Writing Tools ngoại tuyến chỉ dùng các quy tắc đơn giản và từ điển; bản dịch đầy đủ cần nhà cung cấp AI. Hãy luôn rà soát và kiểm chứng nội dung do AI chép lời (Talk-to-Text), OCR hoặc bóc tách PO trước khi sử dụng cho giao dịch vận hành chính thức.

---

## 12. 📧 Thông báo Email SMTP chuẩn Apple Mail (7 loại thông báo)

1. Vào **Cài đặt → Email SMTP**, nhập địa chỉ Gmail, Mật khẩu ứng dụng (App Password) và email nhận thông báo, rồi bấm **Kiểm tra kết nối**.
2. Hệ thống hỗ trợ gửi tự động **7 mẫu thông báo chuẩn Apple Mail** (hỗ trợ Dark Mode & Outlook/Gmail, bao gồm tên **Thư mục Dự án PO** nếu đơn đã phân loại):
   - **Quá hạn khẩn (`overdue`):** Cảnh báo đơn hàng đã quá ngày giao với thẻ đỏ nổi bật.
   - **Sắp đến hạn (`due_soon`):** Nhắc theo dõi các đơn giao trong ngày / sắp tới.
   - **Tổng hợp công việc / PO (`digest`):** Bản tin tổng hợp tiến độ PO và đầu việc quan trọng.
   - **Ghi chú / Chia sẻ (`note`):** Bố cục thẻ Apple Notes gọn gàng cho ghi chú và nhắc lịch.
   - **Cảnh báo PO (`po_alert`):** Bảng thông số thu mua chi tiết (Mã PO, Nhà cung cấp, Cửa hàng/Kho, Trạng thái, Hạn xử lý).
   - **Bảo mật & Sao lưu (`security_backup`):** Xác nhận trạng thái an toàn dữ liệu kèm dấu thời gian GMT+7.
   - **Kiểm tra kết nối Email (`test_smtp`):** Xác nhận kết nối gửi thư hoạt động ổn định.
3. Mọi thông báo được gửi trực tiếp phi trạng thái qua máy chủ SMTP của bạn, không lưu giữ mật khẩu SMTP hay nội dung email trên máy chủ Buyo.

---

**Lưu ý khi mất kết nối:** Nếu Buyo chưa xác nhận được email đã gửi hay chưa, kiểm tra lịch sử trạng thái gửi trong Cài đặt gửi mail và thư đã gửi trước khi thực hiện thao tác mới. Trình nhắc hẹn cần phiên Buyo đang hoạt động; đóng tab hoặc hệ điều hành hạn chế chạy nền có thể làm trễ nhắc hẹn. Lớp kết nối HTTP không tự gửi lại yêu cầu AI có thể phát sinh chi phí khi kết quả chưa xác định.

## 13. 🔒 Khóa màn hình, Khóa ghi chú riêng tư & Quyền riêng tư

- **Khóa màn hình PIN 6 số:** Thiết lập tại **Cài đặt → Bảo vệ dữ liệu**, hỗ trợ khóa tự động khi rời máy và lưu **Mã khôi phục (`BUYO-...`)**. Khi bật khóa bảo vệ kho, đóng các cửa sổ Buyo khác; trình duyệt phải hỗ trợ Web Locks. Nếu bị đóng đột ngột khi đổi giữa PIN và Passphrase, mở lại Buyo để giao diện tự đồng bộ với kiểu khóa đã ghi thành công. Nếu kho không đọc được khóa hoặc báo chuyển khóa chưa xong, không xóa dữ liệu; mở lại Buyo để thử phục hồi, giữ bản backup đã mã hóa.
- **Khóa từng ghi chú riêng tư:** Bấm biểu tượng **Khóa** trên ghi chú nhạy cảm để ẩn toàn bộ nội dung và ảnh đính kèm sau mã PIN 6 số. Khi đổi/gỡ PIN, chờ xác thực PIN cũ trước bước tiếp theo; chỉ báo thành công khi lưu xong. Đổi màu, nền hay ghim không thay đổi PIN hoặc nội dung.
- **Bản cập nhật mới:** Biểu tượng xoay liên tục khi thông báo xuất hiện và trong lúc áp dụng bản mới. Chữ trạng thái phân biệt phiên bản đã sẵn sàng và đang tải; bấm **Cập nhật** hoặc **Để sau**.
- **Minh bạch pháp lý trong ứng dụng:** Bạn có thể xem toàn văn **Chính sách bảo mật** và **Điều khoản sử dụng** cập nhật mới nhất ngay tại **Cài đặt → Bảo vệ dữ liệu**.

---

## 14. 💾 Sao lưu & Phục hồi dữ liệu mã hóa (`.buyobackup`)

Vào **Cài đặt → Sao lưu**:
- **Phạm vi sao lưu 100%:** Bao gồm Links, Tài khoản, Cửa hàng, **Đơn PO & Thư mục Dự án PO (`po_folders`)**, Hồ sơ doanh nghiệp, toàn bộ Ghi chú (kèm ảnh chụp Camera, ảnh tải lên và tệp đính kèm) và Cài đặt hệ thống.
- **Mã hóa AES-GCM-256 & toàn vẹn SHA-256:** Bắt buộc đặt mật khẩu mã hóa nếu có ghi chú khóa PIN, kể cả khi bỏ chọn mật khẩu tài khoản; cũng bắt buộc khi sao lưu kèm mật khẩu tài khoản, khóa API AI hoặc cấu hình SMTP. Tương thích ngược khi khôi phục tệp `.fmbackup` cũ.
- **Sao lưu 3-2-1 tự động:** Chọn **Thư mục sao lưu tự động** (nên chọn thư mục đồng bộ Google Drive / OneDrive trên máy tính) để Buyo tự động lưu `Buyo_AutoBackup_Latest.buyobackup` cùng 5 bản Auto-Snapshots cục bộ. Bản gương thư mục tự động đã che dữ liệu ghi chú khóa: không có nội dung, PIN, ảnh, thẻ hay thông tin nhắc việc. Khi nhập, app giữ ghi chú cục bộ cùng ID và tệp liên quan; nếu không có bản cục bộ, bỏ qua và cảnh báo cần dùng bản đầy đủ đã mã hóa.
- **Kiểm tra đầy đủ nguồn:** Bản sao lưu đầy đủ phải chứa đúng ảnh gốc, tệp đính kèm và chứng từ PO còn tham chiếu. Nếu app báo thiếu nguồn, không cho rằng bản sao lưu đã hoàn tất; hãy giữ dữ liệu hiện tại và tìm bản sao có tệp gốc. Bản sao nhẹ vẫn phục hồi phần dữ liệu có sẵn và báo rõ tệp gốc còn thiếu. Nếu sai mật khẩu hoặc xác thực mã hóa thất bại, hộp nhập mật khẩu vẫn cho thử lại; không ghi dữ liệu khi chưa giải mã được.
- **Tùy chọn khi nhập dữ liệu:** *Bỏ qua trùng*, *Ghi đè trùng*, *Gộp tất cả* hoặc *Khôi phục sạch* (chỉ dành cho trường hợp muốn thay thế workspace). Mặc định không khôi phục API Key AI/SMTP và cài đặt giao diện/nhắc giao PO. Nếu một bản ghi bị sửa đồng thời ở cửa sổ khác, giao dịch nhập/hoàn tác bị hủy để tránh ghi đè. Khi dung lượng không đủ, hãy giữ file gốc, kiểm tra kết quả xác minh và không tự cho rằng dữ liệu đã được phục hồi nếu app báo lỗi.

---

## 15. 📊 Nạp & Xuất bảng tính Excel (`.xlsx`) & Giao diện Sáng / Tối

- **Khởi động nhẹ:** Khi quay lại ghi chú nặng, Buyo tái sử dụng cây hiển thị sạch còn nguyên vẹn trong giới hạn bộ nhớ (không giữ ghi chú có PIN). Buyo dùng chung lượt đọc PO đồng thời, ưu tiên màn hình đang mở; Notes và tìm kiếm tải trước khi trình duyệt thật sự rảnh trên thiết bị phù hợp, PO/Cài đặt/Excel tải khi có thao tác. Animation và các tính năng giữ nguyên. Ghi chú cũ có PIN không bị tự tách thành ghi chú/to-do không bảo vệ. Neural OCR chỉ khởi tạo runtime khi từ điển đạt kiểm tra tiếng Việt; kiểm tra WASM bằng đọc phần đầu ngắn khi được hỗ trợ.

- **Nhập / Xuất Excel:** Bấm nút **Nhập / Xuất dữ liệu Excel** ở thanh bên (hoặc trong **Quản lý PO**) để nhập dữ liệu từ Excel hoặc xuất báo cáo chuẩn Apple HIG (có tùy chọn ẩn mật khẩu thành `••••••••`, tự động gắn logo Hồ sơ doanh nghiệp và kèm cột **Dự án / Thư mục** cho bảng PO).
- **Bảo vệ Ghi chú/To-do:** Khi xuất Excel, nội dung, thẻ và thời điểm nhắc của ghi chú có PIN được che; tiêu đề vẫn hiển thị như trong danh sách. Khi nhập, Buyo bỏ qua dòng đã che, nội dung vượt 20.000 ký tự, ghi chú có PIN, nhiều bản trùng tiêu đề hoặc thay đổi có thể làm mất định dạng, ảnh/tệp hay nhắc việc. App báo số dòng bỏ qua và giữ dữ liệu gốc; hãy chỉnh ghi chú trực tiếp sau khi xác thực PIN hoặc dùng .buyobackup để sao lưu đầy đủ. Tạo bản ghi mới chỉ tạo bản độc lập cho nội dung thực, không ghi đè bản được bảo vệ.
- **Tùy chỉnh giao diện:** Vào **Cài đặt → Giao diện** để chuyển đổi giữa **Sáng**, **Tối**, **Tự động theo giờ** hoặc **Theo hệ thống**, cùng Chế độ máy yếu và tùy chọn tôn trọng giảm chuyển động của hệ thống (mặc định tắt).

---

*Buyo - Gọn việc trọn nhịp, ưu tiên hiệu năng và bảo vệ dữ liệu Local-First!*

### Xem trước, chỉnh sửa và xóa tệp trong Ghi chú

- Bấm biểu tượng xem trước để mở PDF, Word hiện đại (.docx/.docm/.dotx/.dotm), Excel (.xlsx/.xlsm/.xls/.xlsb), CSV/TSV, PowerPoint hiện đại (.pptx/.pptm/.ppsx/.potx) hoặc nội dung tệp văn bản. Đây là xem chỉ đọc, không chạy macro hay thực thi mã nguồn. Excel và Word giữ bộ nhớ tạm trong phiên (có giới hạn theo thiết bị) để chuyển sheet và mở lại không phải phân tích toàn bộ khi cache còn tồn tại. Khi bộ nhớ đầy hoặc đóng phiên, tệp có thể cần phân tích lại. Ô công thức chưa có giá trị lưu sẵn hiển thị dấu gạch ngang; hãy mở Excel để tính lại.
- Các tệp .doc/.ppt/.rtf đời cũ, ODT/ODS, ZIP, âm thanh/video và định dạng khác có thể giữ và tải tệp gốc nhưng không có trình xem trực tiếp tương ứng. Nếu tệp hỏng hoặc không giải mã được, app báo giới hạn hoặc giữ bản gốc thay vì hiện dữ liệu sai.
- Nút ảnh chỉ chèn ảnh nội tuyến khi giải mã an toàn; SVG/SVGZ và các ảnh không tương thích có thể lưu ở dạng thẻ **Tệp đính kèm** để tải gốc. Ảnh nội tuyến sửa theo từng ảnh riêng; nếu mở ảnh từ thẻ tệp, chọn **Chỉnh sửa bản sao** để thêm bản sao vào ghi chú mà không sửa tệp gốc. Nếu ảnh cũ đã bị ghi đè bởi lỗi phiên bản trước, hãy phục hồi từ nguồn ảnh hoặc backup còn nguyên.
- Xóa ảnh hoặc thẻ tài liệu sẽ có hiệu ứng bay khỏi mép cửa sổ sau khi lưu thành công; thao tác mới hoặc chế độ giảm chuyển động có thể ngắt hiệu ứng. Chỉ gỡ đúng mục đã chọn, không xóa ngay blob dùng chung giữa các ghi chú.

### Khi trình duyệt từ chối lưu dữ liệu

Hạn mức trong Cài đặt chỉ là ước tính. Một giao dịch có thể bị từ chối dù phần trăm sử dụng còn thấp. Khi có lỗi QuotaExceededError khi ghi IndexedDB, Buyo hiển thị cảnh báo trong Sao lưu và cho phép dọn cache mà không xóa bản chụp, ghi chú hoặc tệp gốc. Lỗi chỉ được gỡ khỏi trạng thái theo dõi khi có giao dịch ghi đã hoàn tất ở kho bị ảnh hưởng. Điều này áp dụng cả cho kho bản chụp riêng biệt: nếu giao dịch thay thế bản chụp thất bại, các bản chụp hiện có được giữ nguyên. Thời điểm bản chụp đã lưu gần nhất chỉ phản ánh bản chụp thực sự tồn tại, không phải lần kiểm tra hoặc chờ giới hạn 5 phút. Nếu bản chụp tự động bị từ chối, Buyo giữ trạng thái chờ và thử lại sau khoảng giới hạn; có thể chọn Tạo bản chụp ngay để thử thủ công. Hãy xuất bản sao lưu, kiểm tra ổ đĩa và thử lưu lại; không xóa dữ liệu gốc để vượt hạn mức.

> **Khóa Gemini dạng AQ:** Khóa mới từ Google AI Studio dùng được trực tiếp với Gemini Developer API; không cần bật Vertex AI Express chỉ vì tiền tố AQ. Buyo sẽ không tự gửi lại yêu cầu khi kết quả chưa xác định hoặc hết hạn mức.

**Chuyển động:** Chọn liên tiếp các tab trong Bàn làm việc, Cài đặt, PO, Notes hoặc trình sửa ảnh sẽ tiếp nối chuyển động của chỉ báo đang chạy. Trên màn hình hẹp, tab bị che sẽ tự cuộn ngang trong thanh chọn, không tự cuộn trang dọc. Tùy chọn giảm chuyển động và Chế độ máy yếu bỏ thời gian chờ đóng bảng thu gọn.

**Bộ lọc cột PO:** Nhấn tên cột để sắp xếp, tìm/dán số PO, nhập khoảng số hoặc chọn đầu số. Các tiêu đề nhóm và nhãn khoảng số/ngày có màu chữ chính đồng nhất với form; số gợi ý và số đếm có màu phụ. Cần gạt **Chỉ đơn có ghi chú** bật màu xanh lá và vẫn có thể tắt khi không có kết quả. Nếu không tìm thấy đơn, bảng vẫn giữ bộ lọc để tiếp tục nhập/chỉnh sửa. Với khoảng ngày giao tuỳ chỉnh, chọn ngày đầu rồi ngày cuối; có thể chọn ngược thứ tự. Dùng **Đặt lại bộ lọc cột này** để trả về mặc định, không xóa đơn hàng.


- Ghi chú ở nhiều tab tự đồng bộ bản đã lưu; nếu cùng sửa một trường trên bản cũ, app chặn ghi đè và báo bản nháp chưa lưu. Hãy sao chép bản nháp đang hiển thị trước khi tải lại để đối chiếu. Khi mã PIN thay đổi, phiên mở khóa cũ không còn hiệu lực.
