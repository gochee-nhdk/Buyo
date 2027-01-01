<div align="center">

<img src="docs/logo.png" alt="Buyo Logo" width="128" height="128" />

# Buyo

### **Gọn việc trọn nhịp**

**Không gian làm việc & Quản lý PO nội bộ doanh nghiệp 100% Local-First (Pure Webapp / PWA)**  
*Tập trung toàn bộ Quản lý Đơn mua hàng (PO) & Thư mục Dự án PO, Tài khoản phần mềm, Liên kết, Danh bạ cửa hàng/chi nhánh, Ghi chú nhanh đa phương tiện + Talk-to-Text, Việc cần làm, Hồ sơ doanh nghiệp, AI đa nhà cung cấp (Google Gemini 4 Helium, OpenAI, Anthropic Claude, OpenRouter, Groq, DeepSeek, Grok...) & Live Text OCR ngay trên trình duyệt - ưu tiên phản hồi nhanh và bảo vệ dữ liệu, sẵn sàng cho mọi doanh nghiệp.*

**[Truy cập ứng dụng trực tuyến: https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/)**

`React 19 + React Compiler` • `TypeScript 7` • `Vite 8` • `Tailwind CSS 4` • `Zustand 5` • `100% Local-First IndexedDB` • `AES-GCM-256` • `Multi-Provider AI (27 Presets + Custom)` • `Local Vietnamese OCR` • `Pure Webapp / PWA`

[Giới thiệu](#-giới-thiệu-dự-án) •
[Tính năng](#-hệ-sinh-thái-tính-năng) •
[Kiến trúc & Công nghệ](#-kiến-trúc-hệ-thống--công-nghệ) •
[Bảo mật & An toàn dữ liệu](#-bảo-mật--an-toàn-dữ-liệu) •
[Hướng dẫn sử dụng](#-hướng-dẫn-sử-dụng-nhanh) •
[Phím tắt](#-bảng-phím-tắt) •
[Cài đặt Dev](#-cài-đặt-phát-triển--kiểm-thử)

</div>

---

## ✨ Giới thiệu dự án

**Buyo** là nền tảng không gian làm việc và theo dõi đơn mua hàng (PO) nội bộ theo kiến trúc **100% Pure Webapp / PWA Local-First** với điều hướng tinh gọn 3 mục (**Bàn làm việc**, **Quản lý PO**, **Cài đặt**). Không cần tạo tài khoản đám mây, không lưu dữ liệu vận hành lên máy chủ trung tâm: mọi dữ liệu hằng ngày (đơn mua hàng PO, thư mục dự án PO, tài khoản phần mềm, liên kết nội bộ, danh bạ cửa hàng/chi nhánh, hồ sơ doanh nghiệp, ghi chú đa phương tiện và việc cần làm) đều lưu trực tiếp trên **IndexedDB** của thiết bị với mục tiêu giảm độ trễ, vận hành trên **Windows, macOS, Android và iOS**.

| Trụ cột thiết kế | Giá trị thực tế cho doanh nghiệp |
|---|---|
| **⚡ 100% Pure Webapp / PWA Local-First** | Dữ liệu lưu trực tiếp trên **IndexedDB (v10)** của thiết bị. Có khả năng hoạt động ngoại tuyến khi app và tài nguyên cần thiết đã được cache. Hiệu năng phụ thuộc trình duyệt, thiết bị và dữ liệu. |
| **📦 Quản lý PO & Thư mục Dự án PO** | Phân nhóm PO vào thư mục dự án tùy chỉnh, Chọn tất cả + kéo-thả hàng loạt PO vào thư mục, trích xuất PDF/ảnh siêu tốc và tự nhắc giao hàng 24h. |
| **📝 Ghi chú nhanh đa phương tiện & Talk-to-Text** | Tách biệt rõ Đính kèm ảnh (Chọn ảnh từ thiết bị / Chụp hình trực tiếp bằng Camera) vs. Đính kèm tệp, chuyển giọng nói thành văn bản đa ngôn ngữ & tiếng Việt, cùng 8 kiểu nền ghi chú sáng tạo. |
| **🎨 Thẩm mỹ Apple HIG & tối ưu chuyển động** | Chuyển động theo [Apple HIG Motion](https://developer.apple.com/design/human-interface-guidelines/motion), bố cục responsive desktop/điện thoại, tối ưu Mobile zero-auto-zoom, trình xem PDF Canvas `pdfjs-dist` mượt mà trên iOS/Mobile. |
| **🛡️ An toàn dữ liệu & Sao lưu 3-2-1** | Khóa màn hình PIN 6 số, tự xóa clipboard sau 45 giây, sao lưu toàn diện `.buyobackup` mã hóa **AES-GCM-256** (gồm cả thư mục PO) và đồng bộ thư mục cục bộ. |
| **🤖 AI đa nhà cung cấp & Tự nhận diện khóa (BYOK)** | Hỗ trợ 27 nhà cung cấp AI (Google Gemini 4 Helium, OpenAI, Anthropic Claude, OpenRouter, Groq, DeepSeek, xAI Grok, Mistral, Qwen, Moonshot, SiliconFlow, GitHub Models, Replicate, Chutes, Voyage...) + vùng Global/CN + Endpoint tùy chỉnh HTTPS; chỉ tự dò khóa khi tiền tố xác định rõ một nhà cung cấp, còn khóa mơ hồ phải chọn nhà cung cấp trước; chỉ dò regional Global/CN trong cùng nhà cung cấp, nhận diện chuẩn HTTP 402/429 và xác thực khóa giới hạn quyền qua `/api/ai/discover-key` kèm failover đa khóa cho PO, 9 công cụ biên tập, **Live Text OCR** và **Talk-to-Text**. |

---

## 🧩 Hệ sinh thái tính năng

### 1. Bàn làm việc hợp nhất (Unified Workspace)
| Phân hệ | Tính năng nổi bật |
|---|---|
| **🔐 Tài khoản (Account Vault)** | Lưu tài khoản phần mềm tác nghiệp doanh nghiệp (ERP, SAP, POS, Portal, Mail...), ẩn/hiện mật khẩu, sao chép 1 chạm kèm **tự xóa clipboard sau 45 giây**. |
| **🔗 Lối tắt Liên kết (Links)** | Phân nhóm theo danh mục, **ghim Yêu thích (`★`)** tự động lên đầu bảng, lọc nhanh và mở 1 chạm an toàn. |
| **🏪 Danh bạ Cửa hàng / Chi nhánh** | Tra cứu nhanh mã cửa hàng/kho, địa chỉ thực tế, phân loại khu vực và **xem bản đồ trực quan** ngay trong ứng dụng. |
| **🖱️ Thao tác đa thiết bị** | Kéo-thả sắp xếp thứ tự trên chuột, cảm ứng & bàn phím (`Alt + ↑/↓`); tự động chuyển đổi giữa **Bảng Desktop** và **Thẻ Mobile** (`< 1024px`). |

### 2. Quản lý Đơn mua hàng (PO) & Thư mục Dự án PO
- **Thư mục Dự án PO (`po_folders`):** Tạo, đổi tên, ghim lên đầu, đổi màu và xóa thư mục dự án PO; hiển thị dưới dạng thanh thẻ không viền (borderless folder pills) gọn gàng. Hỗ trợ **Chọn tất cả** và **kéo-thả hàng loạt nhiều PO** cùng lúc vào thư mục dự án, đồng bộ trọn vẹn trong `.buyobackup`. Hoàn tác chuyển thư mục chỉ thực hiện khi bản ghi và thư mục đích khôi phục vẫn hợp lệ; nhiều PO được hoàn tác nguyên tử hoặc giữ nguyên cả nhóm. Chuyển thư mục đọc đúng các PO đã chọn, không quét toàn kho.
- **Quét hàng loạt siêu tốc (Batch Upload):** Kéo-thả hoặc chọn cùng lúc nhiều file PO (`.pdf` hoặc ảnh chụp / `Ctrl + V`), tự động trích xuất offline 100% cho PDF thuần văn bản (và tự động dự phòng AI Vision Google Gemini 4 Helium cho ảnh chụp/PDF scan): **Tên NCC, Mã NCC, Số PO, Ngày chứng từ, Ngày giao hàng, Chi nhánh/Kho, Mã hàng, Barcode/PLU, Tên mặt hàng, Số lượng, ĐVT, Tổng tiền hàng**.
- **Trình xem PDF Canvas gốc trên iOS/Mobile:** Sử dụng `pdfjs-dist` dựng trực tiếp trên Canvas giúp xem rõ nét từng trang chứng từ PO ngay trên Safari iOS và điện thoại mà không bị lỗi khung iframe.
- **Chống trùng lặp & Đối soát thông minh:** Tự nhận diện file/số PO trùng theo SHA-256, đối soát dòng hàng vs. tổng tiền, gắn nhãn kiểm tra khi phát hiện sai lệch.
- **Theo dõi giao nhận & Nhắc lịch 24h:** Tự động phân trạng thái (*Chờ giao, Đến hạn hôm nay, Quá hạn, Về một phần, Đã nhận đủ, Đã huỷ*), chọn lịch giao chuẩn Apple (`AppleDatePicker`), copy nhanh 1 chạm **Số PO (tự bỏ tiền tố `PO-`)**, **Mã NCC**, **Mã hàng** và nhận cảnh báo đa kênh.
- **Xuất Excel PO chuẩn Apple HIG:** Xuất 2 sheet **TỔNG HỢP PO** (có kèm cột **Dự án / Thư mục**) và **CHI TIẾT MẶT HÀNG** với định dạng số tiền `#,##0`, thẻ trạng thái màu trực quan và tự động gắn logo/thông tin doanh nghiệp.

### 3. Hồ sơ Doanh nghiệp tùy chọn & Xuất Excel chuẩn thương hiệu
- Thiết lập **tùy chọn (không bắt buộc)** tại **Cài đặt → Doanh nghiệp**: **Logo doanh nghiệp** (tự động chuẩn hoá PNG 256×256), **Tên công ty**, **Mã số thuế**, **Địa chỉ thuế**, **Người đại diện**, **Số điện thoại**.
- Khi đã thiết lập, **mọi file Excel xuất từ Buyo** (Tài khoản, Liên kết, Cửa hàng, Đơn mua hàng PO, Mẫu nhập liệu, Báo cáo tổng hợp 6 sheet) đều tự động thay thế logo & tiêu đề Buyo bằng **logo & thông tin doanh nghiệp của bạn**; khi để trống, hệ thống giữ nguyên nhận diện mặc định của Buyo.
- Tự động đồng bộ vào **Auto-Snapshots**, **Thư mục sao lưu cục bộ** và file **`.buyobackup`**.

### 4. Tìm kiếm toàn cục trực tiếp (`GlobalInlineSearch` & `Ctrl + K`)
- **Tìm kiếm mờ chống sai chính tả (Fuzzy Search):** Tra cứu tức thì xuyên suốt **Đơn PO, mặt hàng chi tiết, mã vạch (barcode), Thư mục Dự án PO, Ghi chú, Tài khoản, Liên kết và Cửa hàng**.
- **Trải nghiệm "Mở rộng tìm kiếm" tinh gọn:** Gõ nhanh trực tiếp trên thanh tìm kiếm tích hợp ở Header hoặc nhấn `Ctrl + K` (`⌘ + K`), sau đó bấm **Mở rộng tìm kiếm** khi cần duyệt kết quả chuyên sâu và chuỗi tác vụ 1 chạm (Workflows).
- Điều hướng 100% bằng bàn phím: `↑ / ↓ / Home / End`, `Tab` đổi nhóm lọc, `Enter` mở ngay, `Esc` đóng nhanh.

### 5. Ghi chú nhanh (`Alt + N`) nâng cấp, Talk-to-Text & Việc cần làm
- **Ảnh HD & ảnh gốc:** Ảnh mới chèn từ thiết bị, Camera và BuyoBooth hiển thị bằng bản HD tối đa 1280×720 (ảnh dọc tối đa 720×1280), không kéo giãn. Nếu bản xem trước khác ảnh đầu vào, ảnh gốc được giữ dạng blob cục bộ riêng trong IndexedDB, liên kết theo ID/kích thước/SHA-256 và ghi cùng giao dịch lưu ghi chú. Bấm tải về để nhận đúng bytes của nguồn gốc hoặc ảnh đã chỉnh sửa ở chất lượng xuất cao nhất; ảnh chụp vẫn chịu giới hạn chất lượng camera/ghép hữu hạn. Bản sao lưu đầy đủ kèm tệp đính kèm cần thiết để phục hồi ảnh gốc; không thể tái tạo ảnh gốc đã mất từ ghi chú cũ. OCR tự động dùng HD; **Quét lại** đọc ảnh gốc cục bộ khi có, không bảo đảm nhận diện tuyệt đối. Ảnh gốc bị bỏ tham chiếu khi sửa/xóa có thể vẫn được lưu và xuất trong sao lưu đầy đủ để tránh xóa nhầm dữ liệu dùng chung. Không tải ảnh lên máy chủ.
- **An toàn nhập PO:** Tệp trống/không có số PO hoặc dòng hàng hợp lệ không được ghi thành đơn; bản sửa đổi thiếu định danh từ nội dung hoặc cần kiểm tra không ghi đè bản PO và chứng từ gốc đang có. Tên tệp chỉ là gợi ý. Mỗi đợt nhập có hàng đợi riêng; chỉ một đợt được xử lý tại một thời điểm. Thông báo trạng thái chữ vẫn căn giữa và giữ animation, không chiếm thao tác của nút nằm dưới; thông báo có hành động vẫn tương tác.
- **Danh sách Notes & To-do:** Một nút mở/đóng danh sách theo ngữ cảnh, riêng biệt với điều hướng chính. Danh sách dài cuộn độc lập và thích ứng với chiều cao cửa sổ. Khi chuyển To-do sang nội dung ghi chú lớn, ưu tiên vẽ trạng thái tab rồi dựng trình soạn thảo, tái sử dụng kết quả chuẩn hóa theo đúng nội dung và ID ghi chú khi an toàn; bảo toàn bản nháp và kiểm tra khóa riêng tư. Chuyển động của thanh điều hướng và danh sách Notes phản hồi khi đóng/mở liên tục, tuân theo lựa chọn giảm chuyển động.
- **Tách biệt rạch ròi Ảnh vs. Tệp đính kèm:**
  - Nút **Ảnh** riêng biệt với 2 tùy chọn: **Chọn ảnh từ thiết bị** và **Chụp hình** trực tiếp qua Camera (toàn màn hình app với điều khiển icon, lưới 3×3, đèn/flash đúng khả năng thiết bị; đèn màn hình nền trắng và thu nhỏ preview; ưu tiên độ phân giải camera thực tới 10 MP và 3839 px mỗi cạnh, tự tăng nét nhẹ cục bộ cho khung phù hợp tới 4,2 MP; xem lại/chụp lại trước khi lưu, ảnh không tải lên máy chủ). BuyoBooth Studio (thanh chế độ Camera / BuyoBooth phía trên): 14 bố cục với 3/4/6 ảnh dọc, ngang, lưới và các kiểu Hero, Story, Duo, Bento, Album; 23 khung vector với họa tiết, nhịp chữ và trang trí riêng, 34 màu phim cảm hứng ảnh kỹ thuật số/ảnh phim phân theo nhóm. Màu trực tiếp trên camera dùng bản gần đúng nhanh; bản xem lại dùng cùng phép biến đổi tông màu với ảnh xuất. Các màu phim do Buyo thiết kế, không phải LUT đã hiệu chuẩn của hãng. Đếm ngược tùy chọn 2/3/5/8/10 giây đặt ở vùng điều khiển ngoài ảnh xem trước, lấy khung video mới (tối đa 4,2 MP cho 3 ảnh hoặc 3,5 MP cho 4/6 ảnh, 6 MB mỗi khung; flash tự động tùy chọn: màn hình nháy trắng khi dùng camera trước, đèn phần cứng camera sau khi thiết bị hỗ trợ), ghép một JPEG tối đa 10 MP / cạnh 3839 px / 15 MB. Đổi khung, màu phim hoặc bố cục cùng số ảnh ngay trên bản xem trước nhẹ (tối đa 1100 px / 650.000 pixel), sau đó tự nâng độ nét từ ảnh gốc trong nền bằng worker riêng, tối đa 2048 px / 2,4 MP trên desktop hoặc 1440 px / 1,45 MP trên thiết bị gọn nhẹ. Chỉ hiển thị bố cục đúng số ảnh đã chụp; cuộn ngang bằng chuột, cảm ứng hoặc nút điều hướng. Ngắt camera sau khung cuối trước khi chuẩn bị xem lại, xử lý giải mã/đổi kích thước bằng worker khi trình duyệt hỗ trợ, không mã hóa JPEG khi đổi mẫu; dừng tác vụ xem trước khi xuất JPEG độ phân giải cao lúc bấm lưu. Nền đèn và nháy màn hình trắng thật ngay cả chế độ tối; các nút biểu tượng giữ hình tròn. Giữ ảnh gốc khi tùy chỉnh hoặc xuất lỗi. Lỗi giữa chuỗi chỉ thử lại một lần nếu an toàn; còn lỗi thì giữ ảnh đã chụp để tiếp tục từ khung thiếu; hủy/bỏ chuỗi không tạo ảnh ghép, không tự lưu. Tự cân bằng sáng/màu có điều kiện và giảm nhiễu độ sáng/màu nhẹ theo vùng tương đồng (ưu tiên giữ cạnh và chi tiết), làm mịn nhẹ vùng tông da camera trước trước khi tăng nét cục bộ, xử lý từng vùng ảnh bằng Web Worker khi hỗ trợ; không nhận diện khuôn mặt, không gửi ảnh đi, Camera thường có hẹn giờ tùy chọn và 34 bộ lọc có xem trực tiếp, lưu màu đã chọn vào ảnh thực.
  - Nút **Đính kèm tệp** riêng biệt cho PDF, Word, Excel, PowerPoint, ZIP... cùng hỗ trợ dán ảnh `Ctrl + V` và kéo-thả trực tiếp.
- **Chuyển giọng nói thành văn bản (Talk-to-Text):** Hỗ trợ đọc chính tả tiếng Việt (`maxAlternatives = 1`, chống lặp sự kiện theo chỉ số kết quả, giữ các từ được nói lặp lại có chủ ý) và đa ngôn ngữ với **cơ chế 2 động cơ**:
  - **Nhận diện trực tiếp (Web Speech API):** Hiển thị chữ theo thời gian thực; xử lý âm thanh có thể phụ thuộc dịch vụ của trình duyệt/hệ điều hành, tự gợi ý chuyển sang chế độ AI nếu Web Speech gặp lỗi.
  - **Nhận diện AI tốc độ cao (`/api/ai/transcribe-audio`, 64 kbps):** Đọc khóa từ kho mã hóa AES-256-GCM, lọc bỏ đoạn im lặng và gửi âm thanh phi trạng thái (stateless) qua HTTPS tới **Groq (`whisper-large-v3-turbo`)**, **OpenAI (`gpt-4o-mini-transcribe` / `whisper-1`)** hoặc **Google Gemini Flash** với gợi ý thuật ngữ nghiệp vụ tiếng Việt.
- **Điều khiển giọng nói:** Dừng để hoàn tất nhận dạng, chọn lại ngôn ngữ/chế độ rồi bấm Bắt đầu; Hủy/đóng ghi chú ngắt phiên và không tự mở lại micro. Mỗi đoạn AI tối đa 5 phút hoặc đến giới hạn dung lượng. Nếu dịch vụ AI lỗi tạm thời, bản ghi được giữ trong bộ nhớ phiên tối đa 5 phút để người dùng chủ động thử lại hoặc bỏ; không tự gửi lại, yêu cầu trước có thể đã tính hạn mức.
- **Nhập chữ trên ảnh:** Khung chỉnh sửa có một viền xanh, gợi ý chữ tương phản và tay nắm thu nhỏ; gợi ý chỉ hiển thị khi trống, không phải nội dung ảnh. Chữ đã nhập giữ nền trong suốt.
- **8 kiểu nền ghi chú sáng tạo (`NoteBackgroundPicker`):** Tùy biến nhanh giao diện từng ghi chú theo ngữ cảnh công việc và mức độ ưu tiên.
- **Soạn thảo Rich-Text, Math Notes & Khóa riêng tư:** Hỗ trợ định dạng `B / I / U / S / H1-H3`, checklist tương tác, tự tính toán khi gõ `=` (ví dụ: `150 * 32000 = 4,800,000`) và khóa mã PIN 6 số cho từng ghi chú nhạy cảm. Đổi màu, nền và ghim chỉ cập nhật đúng metadata, không ghi đè nội dung hoặc PIN; đổi/gỡ PIN chờ xác thực hoàn thành, đối chiếu trạng thái khóa hiện hành và chỉ báo thành công sau khi ghi dữ liệu.

### 6. Live Text OCR - Nhận diện & sao chép chữ trên ảnh tức thì
> [!TIP]
> Vừa chọn ảnh từ thiết bị, chụp hình từ Camera, dán `Ctrl + V` hay kéo-thả ảnh xong là Buyo tự động bắt đầu quét chữ trên thiết bị bằng OCR cục bộ ưu tiên tiếng Việt. Khi bạn bấm mở ảnh, văn bản đã nhận diện sẽ sẵn sàng để bôi đen liên mạch, nhấp đúp sao chép hoặc chèn trực tiếp vào ghi chú khi quá trình nhận dạng hoàn tất. Độ chính xác và thời gian quét tùy ảnh và thiết bị.

- **OCR tiếng Việt và tiếng Anh cục bộ (cache v24):** Ưu tiên `Tesseract.js` WASM với mô hình `vie+eng`, quét hai cực nếu ảnh có cả chữ sáng và tối, hiển thị kết quả từng lượt và ghép theo vị trí; khi mở ảnh đang quét nền, tiếp nhận lại kết quả xem trước ngay. Vùng chữ nhỏ trên nền tương phản yếu được quét bổ sung có giới hạn; ảnh giao diện sáng dày chữ có tối đa 6 vùng quét độ tương phản ở độ phân giải cao hơn. Tối đa 32 từ ngắn đứng riêng có thể được kiểm tra lại bằng hai vùng cắt theo pixel gốc với cùng mô hình cục bộ; chỉ sửa dấu khi cả hai lượt đủ tin cậy, trùng chữ cái và vị trí, không suy đoán số/định danh. Với ảnh tối hoặc chữ mờ, hai cách chuẩn hóa ánh sáng cục bộ có thể tìm thêm chữ; chỉ bổ sung các từ có kết quả và vị trí khớp nhau, không ghi đè số/định danh mâu thuẫn. Chế độ tiết kiệm điện bỏ qua lượt bổ sung chất lượng. Buyo cảnh báo vùng chưa đọc đủ hoặc từ còn không chắc chắn; chữ viết tay vẫn có thể sai vì bộ nhận dạng cục bộ ưu tiên chữ in. Kết quả xem trước xuất hiện trước các lượt này; nếu hết thời gian, Buyo báo kết quả còn thiếu và không lưu làm cache hoàn chỉnh. `TextDetector` nếu có chỉ cung cấp kết quả xem trước, không thay thế việc quét đầy đủ. Cache dùng nội dung ảnh để tránh vùng chữ bị lệch sau chỉnh ảnh. Dấu phân cách dọc chỉ được giữ khi mô hình nhận dạng trực tiếp với độ tin cậy cao và có từ liền kề hai bên, không tự tạo dấu từ đường kẻ bảng. Luồng Neural OCR `onnxruntime-web` (PP-OCRv5, `/ocr/ort/`) chỉ được bật khi bộ mô hình/từ điển đạt kiểm tra năng lực tiếng Việt; hiện ưu tiên engine đã xác minh.
- **AI tùy chọn, không tự gửi ảnh hoặc văn bản:** Trong **Bảng văn bản & thực thể** (mở được ngay cả khi OCR cục bộ không đọc ra chữ), chọn **Gửi ảnh đến AI** để tìm vùng chữ còn thiếu (tọa độ ước lượng, không ghi đè cache tọa độ cục bộ) hoặc **Gửi chữ sửa dấu** qua `POST /api/ai/refine-ocr-lines` để gửi các dòng chưa chắc chắn, không gửi ảnh. Kết quả phải được đối chiếu trước dùng.
- **Trải nghiệm Lightbox Apple 2027 tối giản (Icon-Only Studio Dock):** Thanh công cụ nổi dạng viên thuốc 100% biểu tượng gọn gàng (chỉnh sửa ảnh, bật/tắt **Hiện vùng chữ** Spotlight cutout ôm sát nét chữ, **Sao chép tất cả**, **Chèn vào ghi chú**, **Quét lại OCR**, mở **Bảng văn bản & thực thể** kèm huy hiệu đếm số dòng), chấm trạng thái kèm chú giải tốc độ quét (`ms`), nhấp đúp sao chép nhanh và thanh nổi chọn chữ tích hợp **Sao chép**, **Chèn ghi chú** cùng thao tác thông minh cho **URL, Email, SĐT, Mã PO**. Gợi ý gọi/Zalo trong OCR yêu cầu ngữ cảnh số điện thoại rõ ràng và độ tin cậy đủ; mã đơn, ngày và chuỗi số mơ hồ không tự tạo liên kết.

### 7. AI đa nhà cung cấp (27 Presets + Endpoint tùy chỉnh) & 9 công cụ Writing Tools
Hỗ trợ toàn diện **27 nhà cung cấp AI tích hợp** (**Google Gemini 4 Helium**, **OpenAI**, **Anthropic Claude**, **OpenRouter**, **Groq**, **DeepSeek**, **xAI Grok**, **Mistral**, **Perplexity**, **Together AI**, **Fireworks AI**, **Cohere**, **Alibaba Qwen**, **Moonshot Kimi**, **SiliconFlow**, **Novita AI**, **MiniMax**, **DeepInfra**, **SambaNova**, **GitHub Models**, **Zhipu GLM**, **Cerebras**, **NVIDIA NIM**, **Hugging Face**, **Replicate**, **Chutes**, **Voyage**) kèm tự dò vùng Global/CN (`Qwen`, `Moonshot`, `SiliconFlow`, `MiniMax`) và **Endpoint tùy chỉnh chuẩn OpenAI** (Azure OpenAI, Ollama, LM Studio, vLLM...) thông qua 3 giao thức chuẩn (`gemini`, `anthropic`, `openai-compatible`). Dán API Key có tiền tố đặc trưng để nhận diện; với khóa không rõ nhà cung cấp, chọn nhà cung cấp hoặc endpoint tùy chỉnh trước khi gửi yêu cầu. `POST /api/ai/discover-key` chỉ xác minh nhà cung cấp đã xác định (dò vùng trong cùng nhà cung cấp, nhận diện chuẩn HTTP `402`/`429` hết số dư/hạn mức, xác thực OpenRouter `/auth/key`, dự phòng tới 2 model nhẹ cho khóa giới hạn quyền `403`/`404` và đồng bộ 100% giữa Vercel & Render), tự động lọc theo năng lực (Văn bản, OCR Ảnh, Giọng nói) và failover xuyên suốt nhóm khóa ưu tiên cho bóc tách PO, Live Text OCR, Talk-to-Text và 9 công cụ biên tập:

| Công cụ | Ứng dụng thực tế |
|---|---|
| **Tóm tắt nội dung** | Chắt lọc trọng tâm: ai, việc gì, số lượng, thời hạn, lưu ý |
| **Rút ra ý chính** | Chuyển đoạn văn dài thành danh sách gạch đầu dòng mạch lạc |
| **Viết chuyên nghiệp** | Chuẩn hóa email/thông báo gửi đối tác, nhà cung cấp |
| **Viết ngắn gọn, súc tích** | Cắt từ đệm, giữ nguyên 100% thông điệp cốt lõi |
| **Sửa chính tả & câu từ** | Hiệu đính dấu câu, ngữ pháp tiếng Việt tự nhiên |
| **Mở rộng & phát triển ý** | Bổ sung ngữ cảnh thực tế cho nghiệp vụ vận hành |
| **Liệt kê việc cần làm** | Biến đoạn trao đổi thành checklist hành động cụ thể |
| **Dịch sang tiếng Anh** | Dịch tiếng Việt sang tiếng Anh bằng nhà cung cấp AI hỗ trợ dịch |
| **Dịch sang tiếng Việt** | Dịch tiếng Anh sang tiếng Việt bằng nhà cung cấp AI hỗ trợ dịch |

### 8. Trình sửa ảnh Apple Pro Studio
- Độ sắc nét **HiDPI Retina 2×**, hỗ trợ bút vẽ, bút dạ quang, 5 hình học, mũi tên, tẩy, cắt ảnh (Crop theo tỷ lệ) và xoay 90°.
- Hộp văn bản **WYSIWYG chuẩn tiếng Việt Telex/VNI** không nhảy chữ, tự giãn chiều cao, kéo di chuyển ưu tiên mượt trên thiết bị hỗ trợ và hút màu (Eyedropper).

### 9. Thông báo Email chuẩn Apple Mail thông minh & Đồng bộ Excel
- **7 mẫu thông báo Email chuẩn Apple Mail thông minh (Dark Mode + Outlook/Gmail safe):** Gửi qua SMTP do người dùng tự cấu hình (không lưu trên máy chủ, đồng bộ 100% giữa Vercel & Render), hỗ trợ đầy đủ 7 loại thông báo:
  1. `overdue`: Cảnh báo khẩn cấp PO quá hạn giao (kèm tên Thư mục Dự án PO nếu có).
  2. `due_soon`: Nhắc lịch giao PO sắp đến hạn / đến hạn hôm nay.
  3. `digest`: Bản tin tổng hợp công việc và tiến độ đơn PO.
  4. `note`: Ghi chú / chia sẻ nội dung theo phong cách Apple Notes.
  5. `po_alert`: Cảnh báo PO / Đơn hàng với bảng thông số thu mua chi tiết.
  6. `security_backup`: Thông báo bảo mật & sao lưu kèm huy hiệu xác thực.
  7. `test_smtp`: Xác nhận kiểm tra kết nối SMTP gọn nhẹ.
- **Nhắc hẹn 3 kênh đồng thời:** Âm thanh Apple Chime, Thông báo hệ thống và Email SMTP tự động.
- **Xuất / Nhập Excel chuẩn Apple HIG:** Xuất đơn lẻ từng phân hệ (`LINK`, `ACCOUNT`, `DS CH`, `QUẢN LÝ PO` kèm cột **Dự án / Thư mục**), mẫu nhập liệu chuẩn hoặc báo cáo tổng hợp 6 Sheet (`TỔNG QUAN`, `LINK`, `ACCOUNT`, `DS CH`, `GHI CHÚ`, `VIỆC CẦN LÀM`), tự động nhúng **logo & thông tin doanh nghiệp**, tùy chọn ẩn/hiện mật khẩu, AutoFilter và sẵn sàng in khổ ngang. Tệp Excel không phải bản sao lưu đầy đủ của Notes: ghi chú/to-do có PIN chỉ xuất tiêu đề và thông tin không nhạy cảm, che nội dung/thẻ/nhắc việc. Nhập cập nhật không ghi đè ghi chú PIN, định dạng hay ảnh/tệp/nhắc việc có thể mất, không nhập dòng đã che hoặc vượt 20.000 ký tự; phân biệt dấu tiếng Việt và tiêu đề trùng nhiều bản. Dùng .buyobackup để bảo toàn đầy đủ.

---

## 🏗️ Kiến trúc hệ thống & Công nghệ

Typography: trên thiết bị Apple ưu tiên phông chữ hệ thống; nền tảng khác dùng Inter Variable 4.1 tự lưu trong app, giấy phép SIL OFL 1.1. Không phân phối tệp phông Apple. Thiết lập Giảm chuyển động của OS được tôn trọng mặc định với hồ sơ mới; lựa chọn đã lưu không bị thay đổi. Giao diện web tham chiếu Apple HIG, không phải thành phần native hay chứng nhận Apple.

```mermaid
flowchart TD
    User(["👤 Người dùng / Doanh nghiệp - Desktop / Mobile / PWA"]) --> SPA["Buyo Frontend SPA (Vercel Edge)\nReact 19 + React Compiler • TypeScript 7 • Vite 8 • Tailwind CSS 4 • Zustand 5"]

    subgraph LocalFirst ["💾 100% Local-First trên Thiết bị (Không lưu đám mây)"]
        SPA --> MainDB[("BUYO_WORKSPACE_DB (IndexedDB v10)\nLinks • Accounts • Stores • POs & PO Folders • Notes • Attachments")]
        SPA --> SnapDB[("BUYO_AUTO_SNAPSHOTS_DB\n5 bản snapshot mã hoá AES-GCM-256 phục hồi tự động")]
        SPA --> OcrDB[("buyo_live_text_cache\nCache OCR • Dual-Polarity Tesseract WASM")]
        SPA --> LocalFolder["📂 Thư mục máy / Drive Desktop\nBuyo_AutoBackup_Latest.buyobackup (3-2-1)"]
    end

    subgraph Stateless ["☁️ Dịch vụ Ngoại vi Stateless (Không lưu dữ liệu)"]
        SPA -->|"HTTPS /api/notifications/*"| Relay["Vercel Serverless api/ + Render server/\nNodemailer Gmail SMTP TLS • 7 Smart Apple Mail Templates • SSRF Guard"]
        SPA -->|"HTTPS /api/ai/* (discover-key, verify-key, chat, ocr, audio)"| Gemini["Multi-Provider AI Relay (Gemini 4 Helium + 27 Presets + HTTPS Custom)\nPO Parsing • Writing Tools • Live Text OCR • Talk-to-Text • Anti-SSRF"]
    end
```

### Ngăn xếp công nghệ (Đã xác minh từ `package.json`)
| Tầng | Công nghệ sử dụng |
|---|---|
| **Frontend Core** | **React 19** (`19.3.x`) + **React Compiler** (`babel-plugin-react-compiler`), **TypeScript 7**, **Vite 8**, **Tailwind CSS 4** (`@tailwindcss/vite`), **Zustand 5**, React Router 7 |
| **UI, Mobile & Motion** | `sf-symbols-lib`, ngữ pháp chuyển động web theo Apple HIG, tối ưu frame và giảm chuyển động theo hệ thống (`motion.ts`), Mobile zero-auto-zoom (`>= 16px`), `react-hot-toast` |
| **PDF, OCR, Voice & Tài liệu** | `pdfjs-dist` (trình xem PDF Canvas gốc cho iOS/Mobile & bóc tách PO offline), `tesseract.js` (WASM offline OCR), Web Speech API + `/api/ai/transcribe-audio` (Talk-to-Text), `xlsx-js-style`, `docx-preview`, `jszip`, `dompurify` |
| **AI đa nhà cung cấp (BYOK)** | **27 nhà cung cấp tích hợp** (`Google Gemini 4 Helium`, `OpenAI`, `Anthropic Claude`, `OpenRouter`, `Groq`, `DeepSeek`, `xAI Grok`, `Qwen`, `Moonshot`, `SiliconFlow`, `GitHub Models`, `Replicate`, `Chutes`, `Voyage`...) kèm tự dò vùng Global/CN + **Endpoint tùy chỉnh** (HTTPS công khai chống SSRF; endpoint loopback chỉ dùng trực tiếp từ môi trường trình duyệt cho phép, production HTTPS hiện chặn HTTP localhost) với dán khóa tự nhận diện `/api/ai/discover-key` |
| **Backend Stateless Relay** | Vercel Serverless Functions (`api/ai/[action].js`, `api/notifications/[action].js`) & Render Node.js Server (`server/src/`), `nodemailer`, `zod` |
| **Kiểm thử & Chất lượng (QA)** | `vitest`, `oxlint`, `tsx` (`scripts/run-tests.mjs`), bộ kiểm thử hồi quy `releaseQa.test.ts`, `nineDefectRegression.test.ts` & `docsAndLegalSync.spec.ts` |
| **PWA & Đa nền tảng** | 100% Pure Webapp/PWA với Service Worker chuẩn Network-First, bộ icon Buyo v4 tối ưu Windows, macOS, iOS và Android |

---

## 🛡️ Bảo mật & An toàn dữ liệu

> [!IMPORTANT]
> Buyo hoạt động theo nguyên tắc **Zero-Trust Cloud / 100% Local-First**: toàn bộ tài khoản, đơn mua hàng (PO), thư mục dự án PO, hồ sơ doanh nghiệp, ghi chú, ảnh chụp Camera và tệp đính kèm chỉ lưu trên thiết bị của bạn, không bao giờ lưu trữ trên máy chủ Buyo. Chi tiết kỹ thuật xem tại [`SECURITY.md`](./SECURITY.md).

| Lớp bảo vệ | Cơ chế kỹ thuật |
|---|---|
| **1. Lưu trữ 100% cục bộ** | Toàn bộ dữ liệu nằm trong **IndexedDB** (`BUYO_WORKSPACE_DB`, gồm cả `po_folders`). Không có tài khoản đăng nhập máy chủ, không đặt cookie quảng cáo, tôn trọng `Do Not Track` và cho phép tắt đo lường ẩn danh trong Cài đặt. |
| **2. Quyền Camera & Microphone** | Ảnh chụp từ nút **Chụp hình** lưu 100% cục bộ trong IndexedDB, không tải lên máy chủ Buyo. **Talk-to-Text** dùng Web Speech API của trình duyệt (cách xử lý âm thanh phụ thuộc trình duyệt/hệ điều hành, có thể dùng dịch vụ nhận dạng bên ngoài) hoặc gửi âm thanh phi trạng thái (stateless) qua `/api/ai/transcribe-audio` tới Google Gemini API với **0 lưu trữ, 0 cache, 0 log âm thanh** trên máy chủ. |
| **3. Sao lưu `.buyobackup` toàn diện** | Sao lưu 100% dữ liệu: Links, Tài khoản, Cửa hàng, **Đơn PO & Thư mục Dự án PO (`po_folders`)**, Hồ sơ doanh nghiệp, Ghi chú đầy đủ định dạng/ảnh/tệp đính kèm, Cài đặt; hỗ trợ mã hóa **AES-GCM-256** (**PBKDF2 600.000 vòng**) + **SHA-256 checksum**. Ghi chú khóa PIN bắt buộc mã hóa toàn bộ bản xuất thủ công, kể cả khi bỏ chọn mật khẩu tài khoản. Tương thích ngược với `.fmbackup`. |
| **4. Sao lưu 3-2-1 & Auto-Snapshots** | Tự động ghi gương `Buyo_AutoBackup_Latest.buyobackup` ra thư mục máy tính (hoặc Google Drive / OneDrive Desktop) và tự lưu **5 bản snapshot** mã hoá cục bộ; bản gương thư mục lọc mật khẩu thô, bí mật và nội dung/thẻ/nhắc việc của ghi chú PIN. Khi nhập bản đã che, giữ nguyên dữ liệu cục bộ cùng ID, không phục hồi giả ghi chú thiếu nội dung/PIN; duyệt metadata theo từng bản, tránh tải đồng thời nhiều payload mã hóa vào RAM. |
| **5. Khóa màn hình (Screen Shield)** | Mã PIN 6 số băm **PBKDF2 / SHA-256**, chống dò mật khẩu (anti brute-force backoff), khóa tự động khi rời máy và mã khôi phục **Recovery Key (`BUYO-...`)**. |
| **6. Phòng thủ hạ tầng (OWASP 2025)** | HTTP Security Headers chuẩn production (`CSP`, `HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`), chặn SSRF cho SMTP, kiểm soát Trusted Origin (`server/src/lib/http.js`), DOMPurify và tự che bí mật trong log (`redactLogSecrets`). |

---

## 📖 Hướng dẫn sử dụng nhanh

Xem hướng dẫn chi tiết từng bước tại **[`HUONG_DAN_SU_DUNG.md`](./HUONG_DAN_SU_DUNG.md)**.

### Bước 1: Mở ứng dụng & cài thành App PWA trên máy tính / điện thoại (30 giây)
1. Truy cập **[https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/)** trên Chrome, Edge hoặc Safari.
2. Trên **Chrome / Edge Desktop**, bấm biểu tượng **Cài đặt ứng dụng (Install Buyo)** trên thanh địa chỉ để ghim Buyo ra Taskbar / Desktop.
3. Trên **iOS / Android**, chọn **Chia sẻ → Thêm vào màn hình chính (Add to Home Screen)**.

### Bước 2: Làm quen điều hướng 3 mục & bắt đầu tác nghiệp
- **Bàn làm việc:** Quản lý **Tài khoản**, **Liên kết** và **Danh bạ cửa hàng**; thêm nhanh bằng nút **+ Thêm**, **Dán nhanh** hoặc **Nhập / Xuất Excel**.
- **Quản lý PO:** Tải hàng loạt PDF/ảnh PO, tạo **Thư mục Dự án PO**, dùng **Chọn tất cả** và kéo-thả nhiều PO vào thư mục dự án, xem chứng từ PDF trực tiếp trên Mobile/Desktop.
- **Giao diện và chuyển động:** Các thanh thao tác, menu, ô nhập và hiệu ứng xuất hiện/xóa dùng token chuyển động chung. Chế độ máy yếu hoặc tùy chọn giảm chuyển động hệ thống được kích hoạt rõ ràng sẽ giảm hiệu ứng, không thay đổi cài đặt máy yếu của người dùng.
- **Ghi chú nhanh (`Alt + N`):** Dùng nút **Ảnh** (**Chọn ảnh từ thiết bị** / **Chụp hình**), nút **Đính kèm tệp**, biểu tượng **Micro (Talk-to-Text)** để đọc thành chữ và chọn **Nền ghi chú** (8 kiểu nền).

### Bước 3: Bật nhóm khóa AI đa nhà cung cấp & Email SMTP thông minh
1. Vào **Cài đặt → Khóa AI** và dán một hoặc nhiều API Key bất kỳ (Google Gemini, OpenAI, Anthropic Claude, OpenRouter, Groq, DeepSeek, xAI Grok hoặc Endpoint tùy chỉnh). Buyo tự nhận diện khóa có tiền tố đặc trưng; với khóa mơ hồ, bạn chọn nhà cung cấp trước khi xác minh. Sau đó hệ thống nạp danh sách model khả dụng và bật failover cho PO Parsing, Writing Tools, Live Text OCR và Talk-to-Text AI.
2. Vào **Cài đặt → Email SMTP** để cấu hình Gmail SMTP và bật 6 mẫu thông báo chuẩn Apple Mail.

### Bước 4: Thiết lập sao lưu an toàn 3-2-1
1. Vào **Cài đặt → Bảo vệ dữ liệu**, bật **Lưu trữ bền vững (Persistent Storage)**.
2. Vào **Cài đặt → Sao lưu**, chọn **Thư mục sao lưu tự động** và định kỳ xuất file **`.buyobackup` mã hóa AES-GCM-256**.

---

## ⌨️ Bảng phím tắt

| Phím tắt | Tác vụ | Phạm vi |
|---|---|---|
| `Ctrl + K` / `⌘ + K` | Tập trung thanh **Tìm kiếm toàn cục** / mở rộng tìm kiếm | Toàn ứng dụng |
| `Alt + N` / `Ctrl + J` | Mở hoặc thu gọn cửa sổ **Ghi chú nhanh** | Toàn ứng dụng |
| `Ctrl + \` | Thu gọn / mở rộng thanh điều hướng Sidebar | Toàn ứng dụng |
| `/` | Đưa con trỏ vào ô lọc dữ liệu hiện tại | Bàn làm việc |
| `Alt + ↑` / `Alt + ↓` | Di chuyển thứ tự dòng lên / xuống | Bảng Workspace |
| `Phép tính + =` | Tự động tính nhẩm và chèn kết quả | Nội dung Ghi chú |
| `Ctrl + Shift + C` | Sao chép toàn bộ văn bản nhận diện trên ảnh | Lightbox xem ảnh |
| `E` | Mở nhanh **Trình sửa ảnh** từ ảnh đang xem | Lightbox xem ảnh |
| `Ctrl + Z` / `Ctrl + Y` | Hoàn tác / Làm lại thao tác | Trình sửa ảnh |
| `Esc` | Đóng nhanh cửa sổ, hộp thoại hoặc kết quả tìm kiếm | Toàn ứng dụng |

---

## 📂 Cấu trúc dự án

```text
Buyo/
├── api/                        # Vercel Serverless Functions (api/ai/[action].js, api/notifications/[action].js)
├── server/                     # Node.js stateless AI & SMTP relay (Render) + security test suite
│   └── src/
│       ├── app.js              # Request router dùng chung cho Vercel Serverless & Render
│       ├── index.js            # HTTP server entrypoint (Render / local dev)
│       ├── lib/                # http.js (Origin, Rate Limit, SSRF, Security Audit), writingPrompts.js
│       ├── routes/             # ai.js (Gemini 4 Helium & transcribe-audio), notifications.js (6 Smart Apple Mail templates)
│       └── __tests__/          # server.test.js (Security, SSRF, MIME, AI & SMTP tests)
├── client/                     # Ứng dụng Frontend Pure Webapp/PWA (React 19 + TypeScript 7 + Vite 8 + Tailwind CSS 4)
│   ├── public/                 # Bộ icon Buyo v4, PWA manifest, sw.js, pdfjs cmaps, OCR WASM & Inter Variable (OFL)
│   └── src/
│       ├── app/                # Root App, Routes (3-item nav), ThemeSync, LowPowerSync, Toaster HUD
│       ├── components/
│       │   ├── layout/         # AppShell (Sidebar & Mobile Nav), Header
│       │   ├── notes/          # QuickNoteWindow, QuickNoteCameraModal, NoteBackgroundPicker, ImageEditorModal, LiveTextOverlay
│       │   └── ui/             # GlobalInlineSearch, CommandPalette, AppleLiquidDialog, SegmentedNavigation, AppleDatePicker
│       ├── features/
│       │   ├── workspace/      # UnifiedWorkspacePage (Tài khoản, Liên kết, Cửa hàng), Drag & Drop, MapPreview
│       │   ├── po/             # PurchaseOrdersPage, POFolderBar, POFolderModal, PODetailDrawer, PDF Canvas Viewer
│       │   └── settings/       # BackupTab, CompanyProfileTab, ShieldTab (Privacy & Terms), SmtpTab, AiKeysTab, AppearanceTab
│       ├── hooks/              # useVoiceDictation (Talk-to-Text dual engine), useAnchoredPopover, useMobileVisualViewport
│       ├── services/           # storage/indexedDb.ts (v10 + po_folders), poParser, poService, backupService, excelService, releaseQa.test.ts, docsAndLegalSync.spec.ts
│       └── stores/             # Zustand 5 stores (ui-store, note-store, po-store, security-store)
├── docs/                       # Logo nhận diện thương hiệu Buyo cho GitHub
├── AGENTS.md                   # Quy tắc đồng bộ tài liệu/pháp lý thời gian thực & Git workflow
├── SECURITY.md                 # Chính sách bảo mật, OWASP 2025 & quyền riêng tư thiết bị
├── HUONG_DAN_SU_DUNG.md        # Cẩm nang sử dụng tiếng Việt chi tiết
├── CONTRIBUTING.md             # Quy trình đóng góp & checklist đồng bộ phát hành
├── vercel.json                 # Cấu hình Rewrite & HTTP Security Headers / CSP
└── package.json                # Script điều phối monorepo (setup, dev, lint, test, build:all)
```

---

## 🛠️ Cài đặt, Phát triển & Kiểm thử

### Yêu cầu môi trường
- **Node.js** `26.x` (khớp `client/package.json` và CI)
- **npm** `>= 10.x`

### 1. Chạy cục bộ (Local Development)
```bash
# Clone kho mã nguồn (GitHub: gochee-nhdk/Buyo)
git clone git@github.com:gochee-nhdk/Buyo.git
cd Buyo

# Cài đặt toàn bộ dependencies cho cả Client & Server và biên dịch thử
npm run setup

# Khởi chạy đồng thời Frontend (Vite 8) và Backend Relay (Node.js)
npm run dev
```

### 2. Kiểm định chất lượng & đóng gói Production
```bash
# Kiểm tra cú pháp Server, TypeScript 7 (tsc --noEmit) và Oxlint
npm run lint

# Chạy toàn bộ bộ kiểm thử tự động (Server Security + Client tsx suites + Vitest docsAndLegalSync)
npm test

# Biên dịch toàn bộ gói Production (Server + Client)
npm run build:all
```

---

<div align="center">
  <p><b>Buyo</b> - <i>Gọn việc trọn nhịp</i></p>
  <p>© 2026 Buyo Workspace</p>
</div>


### 3. Kiểm tra môi trường Production và gói phát hành

- Startup dùng chung lượt đọc IndexedDB và giải mã tài khoản giữa prefetch và giao diện; các yêu cầu PO đồng thời dùng chung một lượt đọc, yêu cầu làm mới sau ghi được xếp lượt kế tiếp; PO cũ chỉ chuẩn hóa mã khi hiển thị thay vì ghi lại khi đọc. Chỉ tải trước Notes và tìm kiếm trong thời gian rảnh thật sự trên thiết bị phù hợp; PO, Cài đặt và Excel tải theo ý định sử dụng. Runtime Neural OCR giữ cặp WASM tiêu chuẩn/JSEP cần thiết, kiểm tra từ điển trước và đọc 4 byte magic header bằng Range khi hỗ trợ; không thay mô hình nhận dạng. Doctor kiểm soát tổng JS + CSS khởi động 330 KiB gzip, gói triển khai 110 MiB raw và runtime OCR self-host 46 MiB raw.
- CI cài đặt đúng lockfile bằng `npm run install:ci`, tự phát hiện các bộ kiểm thử độc lập và chạy đầy đủ Vitest.
- `node scripts/check-production-health.mjs` xác minh ba bề mặt thực tế: giao diện Buyo, `/api/health` trên Vercel và `/health` trên backend Render. URL mặc định là các địa chỉ Production đã xác minh; nếu thay đổi tên miền, có thể ghi đè bằng biến `FRONTEND_URL`, `VERCEL_HEALTH_URL` và `BACKEND_HEALTH_URL`.
- Gói `Buyo-Release.zip` chứa mã nguồn đã commit, lockfile, thư mục `client/dist` đã build, SBOM và hướng dẫn. Sau khi giải nén, chạy `npm run install:ci` rồi `npm run dev` nếu cần khởi chạy cục bộ. Gói không chứa `node_modules`, thông tin đăng nhập hay tệp môi trường cục bộ.
- Ngày 30/12/2026: đồng bộ thư viện Tailwind Merge 3 với Tailwind CSS 4, Nodemailer 11 ở cả hai backend, cùng các bản cập nhật phụ thuộc và GitHub Actions đã kiểm định.

### Kiểm thử và vận hành an toàn sau kiểm toán

- Khi khôi phục backup, tùy chọn **Khôi phục API Key AI & cấu hình SMTP** và **Khôi phục cài đặt giao diện & nhắc giao PO từ backup** mặc định tắt. Chỉ bật khi chủ workspace thực sự muốn khôi phục các cấu hình đó. App kiểm tra dung lượng khả dụng trước ghi và phân biệt giao dịch bị hủy, phục hồi thành công và phục hồi chưa xác minh.
- Kho khóa chỉ tạo khóa gốc khi xác minh chưa có bản mã; lỗi đọc khóa không được coi là kho trống. Chuyển khóa PIN có nhật ký khôi phục chứa tay nắm khóa không thể xuất, phục hồi dữ liệu khi giao dịch bị gián đoạn và dọn nhật ký nguyên tử sau khi thành công. Cần đóng các cửa sổ Buyo khác và dùng trình duyệt hỗ trợ Web Locks để bật bảo vệ kho. Mở lại ứng dụng sau khi đổi PIN/Passphrase bị gián đoạn sẽ dùng kiểu mở khóa của bản khóa đã ghi thực tế. Xóa một hoặc nhiều mục Workspace chỉ cập nhật giao diện sau giao dịch nguyên tử, hủy nếu dữ liệu thay đổi đồng thời.
- Bản sao lưu đầy đủ xác minh liên kết ảnh gốc, thẻ tệp ghi chú và tệp PO với binary thực, không chỉ checksum gói; thiếu/sai nguồn chặn xuất hoặc nhập bản khai đầy đủ. Manifest phân biệt bản nhẹ bỏ binary; khôi phục thiếu nguồn báo lưu ý, không xác nhận toàn vẹn tệp. Xung đột ID không thay thế tệp khác byte. Sai mật khẩu giải mã cho phép thử lại, không ghi dữ liệu; chỉ một lượt nhập xử lý đồng thời. [Hồ sơ điều kiện phát hành](docs/qa/release-readiness-20270101.md).
- Nhập/hoàn tác kiểm tra các bản ghi bị tác động ngay trong giao dịch, hủy nếu đã có chỉnh sửa đồng thời; bản gương đã che không ghi đè PIN/nội dung/tệp gốc của ghi chú đang giữ. Dữ liệu gốc còn ở tệp backup; nếu báo lỗi quota hoặc lỗi phục hồi, không xóa tệp backup, không thử xóa dữ liệu để vượt hạn mức. Hạn mức trình duyệt là ước tính, không phải bảo đảm mọi giao dịch có thể ghi thành công. Cài đặt Sao lưu hiển thị lỗi ghi quota thực tế ngay cả khi phần trăm thấp; tùy chọn dọn cache không xóa bản chụp hay dữ liệu gốc.
- Writing Tools offline chỉ xử lý quy tắc ngôn ngữ đơn giản và tra từ điển; dịch đầy đủ cần nhà cung cấp hỗ trợ. Kiểm tra kết quả OCR/AI trước dùng.
- PWA lưu app shell khởi động và màn hình khóa sau khi cài Service Worker thành công; các phân hệ lớn được cache khi sử dụng, nên cần mở trước để dùng ngoại tuyến. Trình nhắc hẹn chỉ được bảo đảm trong phạm vi phiên Buyo đang hoạt động; lịch gửi email có trạng thái riêng, không tự gửi lại khi chưa xác định kết quả.

### Định dạng xem trước tài liệu và an toàn ảnh

- Xem trước Excel lưu tối đa hai workbook đã phân tích trong worker với giới hạn bộ nhớ tùy thiết bị; Word tái sử dụng DOM chỉ đọc đã xử lý an toàn trong phiên. Khi bộ nhớ đạt giới hạn, tài liệu cũ có thể cần tải lại. File gốc không thay đổi, lần mở đầu vẫn tùy dung lượng và thiết bị.
- Note có xem trước cục bộ PDF, DOCX/DOCM/DOTX/DOTM, XLSX/XLSM/XLS/XLSB, CSV/TSV, PPTX/PPTM/PPSX/POTX và tệp văn bản/mã nguồn thông dụng. Office luôn chỉ đọc, không chạy macro và không tự tính công thức; dấu gạch ngang trong ô công thức nghĩa là chưa có kết quả lưu sẵn. Các định dạng DOC/PPT/RTF, ODT/ODS, ZIP, âm thanh/video và định dạng ngoài phạm vi có chế độ giữ/tải tệp gốc, không giả lập bản xem trước.
- Ảnh nội tuyến cần giải mã thành công và thuộc định dạng raster an toàn. Ảnh phía trình xem không hỗ trợ (ví dụ TIFF/HEIC chưa giải mã được, SVG/SVGZ, hoặc tệp ảnh hỏng) được giữ dưới dạng tệp gốc thay vì thay bằng ảnh khác. Mỗi lần chèn ảnh có ID riêng kể cả nội dung trùng nhau. Khi chỉnh sửa ảnh từ một thẻ tệp đính kèm, Buyo tạo bản sao ảnh nội tuyến và giữ tệp gốc. Không tự khôi phục ảnh cũ bị hỏng bằng ảnh không liên quan.
- Xóa ảnh/thẻ tệp có hiệu ứng bay về mép màn hình sau khi ghi dữ liệu thành công, trên lớp hiển thị tạm không lưu vào HTML, không chặn thao tác tiếp theo; xóa thẻ tệp khỏi Note không xóa ngay blob dùng chung; ưu tiên an toàn dữ liệu cho các ghi chú khác đang giữ tham chiếu. Chưa có cam kết tự động thu hồi toàn bộ dung lượng gốc khi xóa thẻ.

> **Khóa Google AQ:** Google AI Studio dùng định dạng khóa xác thực AQ. Buyo ưu tiên Gemini Developer API, chỉ thử Vertex AI Express của cùng nhà cung cấp sau phản hồi từ chối xác thực/cấp quyền hoặc model không tương thích. Không tự gửi lại khi không biết kết quả hoặc hết hạn mức.

**Motion và phản hồi tương tác:** Biểu tượng thông báo phiên bản mới dùng vòng quay liên tục, cùng một phần tử trước và trong lúc cập nhật; không thay đổi cơ chế cập nhật. Thanh chọn dùng một spring chung, giữ kích thước/động lượng khi chọn liên tiếp hoặc đổi kích thước cửa sổ; chỉ cập nhật transform trong vòng lặp. Kiểm thử thời gian Markdown 50k ký tự chạy riêng để không cạnh tranh CPU với kiểm thử khác, giữ nguyên ngưỡng nghiệm thu. Tab trên màn hình hẹp cuộn ngang trong vùng chứa khi bị che, không kéo trang dọc. Các bảng thu gọn bỏ hiệu ứng opacity lồng và gợi ý tăng tốc GPU thường trực; chế độ giảm chuyển động bỏ thời gian chờ thu gọn. Cài đặt dùng đếm bản ghi IndexedDB thay vì tải/sắp xếp toàn bộ PO chỉ để hiển thị số lượng. Mục tiêu là chuyển động nhẹ, phù hợp Apple HIG; tốc độ khung hình thực tế phụ thuộc thiết bị.

**Sidebar:** Thanh điều hướng chính và danh sách Notes/To-do dùng chung nút panel leading, cùng trạng thái tương tác, nhưng điều khiển độc lập. Chuyển động đảo chiều từ vị trí đang hiển thị và chỉ đo phần tử trong phạm vi điều khiển; không quét bảng hay văn bản ghi chú khi nhấn sidebar. [Kết quả QA desktop/điện thoại và Office](docs/qa/sidebar-office-20261231.md). Mỗi panel Notes chỉ có một nút mở hoặc thu gọn ở cùng góc trái; tiêu đề/số đếm đặt bên phải nút và nút tạo mới ở đầu bên phải. Chuyển Notes/To-do đồng bộ tiêu đề và nội dung trước khi vẽ; giữ tối đa một cây DOM ghi chú không khóa, đã làm sạch, không thay đổi và nằm trong giới hạn bộ nhớ để tái sử dụng khi chuyển lại; bỏ ngay nếu nội dung/ảnh/định danh thay đổi hoặc ghi chú khóa/xóa; đổi sáng/tối dùng iris mở rộng/thu lại từ nút bấm, chỉ giữ ảnh chụp cũ cục bộ để giao diện mới thực vẫn nhận thao tác; trên trình duyệt không tương thích, dùng viền tròn ánh sáng trong suốt, đổi màu ngay, không che mất nội dung. Khi bàn phím nổi trên thiết bị cảm ứng, khung hộp thoại/biểu mẫu giới hạn theo vùng nhìn được và không nhầm thao tác pinch zoom là bàn phím.

**Tìm nhanh trong Notes:** Tìm nhiều từ không dấu, tiêu đề, nội dung, thẻ # và tên tệp/ảnh đính kèm. Lọc nhanh Đã ghim, Đã khóa, Có tệp và Nhắc việc ngay trong sidebar. Nội dung và metadata nhạy cảm của ghi chú khóa chỉ được tìm sau khi mở khóa.

**Bộ lọc cột PO:** Bảng lọc đồng nhất với switch xanh lá của Buyo, ô nhập có viền nhẹ, tiêu đề dùng màu chữ chính theo theme, chip đếm, nền xanh nhẹ không viền khi chọn và bàn phím/motion theo design system. Cột và điểm neo luôn còn khi không có kết quả (Danh sách/Theo NCC, desktop/mobile); có thể tiếp tục gõ hoặc chọn ngày kết thúc. Reset chỉ xoá điều kiện lọc, không xoá đơn. Truy vấn số PO theo lô được phân tích một lần cho mỗi lượt lọc.


- Ghi chú ở nhiều tab tự đồng bộ bản đã lưu; nếu cùng sửa một trường trên bản cũ, app chặn ghi đè và báo bản nháp chưa lưu. Hãy sao chép bản nháp đang hiển thị trước khi tải lại để đối chiếu. Khi mã PIN thay đổi, phiên mở khóa cũ không còn hiệu lực.
