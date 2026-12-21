<div align="center">

<img src="docs/logo.png" alt="Buyo Logo" width="128" height="128" />

# Buyo

### **Gọn việc trọn nhịp**

**Không gian làm việc & Quản lý PO nội bộ doanh nghiệp 100% Local-First (Enterprise Work OS)**  
*Tập trung toàn bộ Quản lý Đơn mua hàng (PO), Tài khoản phần mềm, Liên kết, Danh bạ cửa hàng/chi nhánh, Ghi chú, To-do, Hồ sơ doanh nghiệp, AI Writing Tools & Live Text OCR ngay trên trình duyệt - phản hồi tức thì, bảo mật tuyệt đối, sẵn sàng cho mọi doanh nghiệp.*

**[Truy cập ứng dụng trực tuyến: https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/)**

`React 18` • `TypeScript 5` • `Vite 6` • `100% Local-First IndexedDB` • `AES-GCM-256` • `PO PDF Parser` • `PWA Đa Nền Tảng` • `MIT License`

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

**Buyo** là nền tảng không gian làm việc & theo dõi đơn mua hàng (PO) nội bộ dành cho **mọi doanh nghiệp và đội nhóm vận hành** theo triết lý **100% Local-First** - không cần tạo tài khoản đám mây, không lưu dữ liệu vận hành lên máy chủ trung tâm. Mọi dữ liệu hằng ngày (đơn mua hàng PO, tài khoản phần mềm, liên kết nội bộ, danh bạ cửa hàng/chi nhánh, hồ sơ doanh nghiệp, ghi chú đa phương tiện và việc cần làm) đều lưu trực tiếp trên thiết bị với **độ trễ dưới 50ms**, hoạt động mượt mà trên **Windows, macOS, Android và iOS**.

| Trụ cột thiết kế | Giá trị thực tế cho doanh nghiệp |
|---|---|
| **⚡ 100% Local-First & Offline-Ready** | Dữ liệu lưu trực tiếp trên **IndexedDB** của thiết bị. Mở tức thì, bấm F5 hay mất mạng vẫn vận hành bình thường. |
| **📦 Quản lý PO siêu tốc & Nhắc giao tự động** | Kéo-thả hàng loạt file PO (PDF/ảnh), tự trích xuất 100% thông tin NCC, mã hàng, barcode, số lượng, tổng tiền & tự nhắc đúng ngày giao (24h). |
| **🏢 Hồ sơ doanh nghiệp tùy chọn (White-Label Excel)** | Thiết lập tùy chọn Logo, Tên công ty, MST, Địa chỉ thuế, Người đại diện, SĐT để tự động gắn thương hiệu doanh nghiệp lên mọi file Excel xuất ra. |
| **🎨 Thẩm mỹ Apple HIG & ProMotion 120 FPS** | Bề mặt đặc chuẩn Apple HIG, tiêu đề bảng in đậm rõ nét, chuyển động lò xo mượt mà, hỗ trợ Sáng / Tối / Theo giờ / Hệ thống. |
| **🛡️ An toàn dữ liệu & Sao lưu 3-2-1** | Khóa màn hình PIN 6 số, tự xóa clipboard sau 45 giây, sao lưu toàn diện `.buyobackup` v1.2 mã hóa **AES-GCM-256** & đồng bộ thư mục cục bộ. |
| **🤖 AI Thông minh theo cơ chế BYOK** | Kết nối trực tiếp khóa Google Gemini API của doanh nghiệp/cá nhân - hỗ trợ **failover nhiều key**, 9 công cụ biên tập & **Live Text OCR v8**. |

---

## 🧩 Hệ sinh thái tính năng

### 1. Bàn làm việc hợp nhất (Unified Workspace)
| Phân hệ | Tính năng nổi bật |
|---|---|
| **🔐 Tài khoản (Account Vault)** | Lưu tài khoản phần mềm tác nghiệp doanh nghiệp (ERP, SAP, POS, Portal, Mail…), ẩn/hiện mật khẩu, sao chép 1 chạm kèm **tự xóa clipboard sau 45 giây**. |
| **🔗 Lối tắt Liên kết (Links)** | Phân nhóm theo danh mục, **ghim Yêu thích (`★`)** tự động lên đầu bảng, lọc nhanh và mở 1 chạm. |
| **🏪 Danh bạ Cửa hàng / Chi nhánh** | Tra cứu nhanh mã cửa hàng/kho, địa chỉ thực tế, phân loại khu vực và **xem bản đồ trực quan** ngay trong ứng dụng. |
| **🖱️ Thao tác đa thiết bị** | Kéo-thả sắp xếp thứ tự trên chuột, cảm ứng & bàn phím (`Alt + ↑/↓`); tự động chuyển đổi giữa **Bảng Desktop** và **Thẻ Mobile** (`< 1024px`). |

### 2. Quản lý Đơn mua hàng (PO) & Tự động nhắc giao hàng
- **Quét hàng loạt siêu tốc (Batch Upload):** Kéo-thả hoặc chọn cùng lúc nhiều file PO (`.pdf` hoặc ảnh chụp / `Ctrl + V`), tự động trích xuất offline 100% cho PDF thuần văn bản (và tự động dự phòng AI Vision cho ảnh chụp/PDF scan): **Tên NCC, Mã NCC, Số PO, Ngày chứng từ, Ngày giao hàng, Chi nhánh/Kho, Mã hàng, Barcode/PLU, Tên mặt hàng, Số lượng, ĐVT, Tổng tiền hàng**.
- **Chống trùng lặp & Đối soát thông minh:** Tự nhận diện file/số PO trùng theo SHA-256, đối soát dòng hàng vs. tổng tiền, gắn nhãn kiểm tra khi phát hiện sai lệch.
- **Theo dõi giao nhận & Nhắc lịch 24h:** Tự động phân trạng thái (*Chờ giao, Đến hạn hôm nay, Quá hạn, Về một phần, Đã nhận đủ, Đã huỷ*), hỗ trợ chọn lịch giao chuẩn Apple (`AppleDatePicker`), copy nhanh 1 chạm **Số PO (tự bỏ tiền tố `PO-`)**, **Mã NCC**, **Mã hàng**, xác nhận xoá an toàn và nhắc giao hàng qua Thông báo hệ thống + Email SMTP theo khung giờ 00:00-23:00.
- **Xuất Excel PO chuẩn Apple HIG:** Xuất 2 sheet **TỔNG HỢP PO** và **CHI TIẾT MẶT HÀNG** với định dạng số tiền `#,##0`, thẻ trạng thái màu trực quan và tự động gắn logo/thông tin doanh nghiệp.

### 3. Hồ sơ Doanh nghiệp tùy chọn & Xuất Excel chuẩn thương hiệu
- Thiết lập **tùy chọn (không bắt buộc)** tại **Cài đặt → Doanh nghiệp**: **Logo doanh nghiệp** (tự động chuẩn hoá PNG 256×256), **Tên công ty**, **Mã số thuế**, **Địa chỉ thuế**, **Người đại diện**, **Số điện thoại**.
- Khi đã thiết lập, **mọi file Excel xuất từ Buyo** (Tài khoản, Liên kết, Cửa hàng, Đơn mua hàng PO, Mẫu nhập liệu, Báo cáo tổng hợp 6 sheet) đều tự động thay thế logo & tiêu đề Buyo bằng **logo & thông tin doanh nghiệp của bạn**; khi để trống, hệ thống giữ nguyên nhận diện mặc định của Buyo.
- Tự động đồng bộ vào **Auto-Snapshots**, **Thư mục sao lưu cục bộ** và file **`.buyobackup`**.

### 4. Tìm kiếm & Chuỗi tác vụ - Buyo Spotlight (`Ctrl + K`)
- Tra cứu tức thì (`< 10ms`) xuyên suốt Ghi chú, Tài khoản, Links, Cửa hàng và toàn bộ mục Cài đặt.
- **Chuỗi tác vụ 1 chạm (Workflows):** Gom nhiều thao tác liên tiếp (Khởi động ca, Tập trung sâu, Sao lưu & xuất báo cáo, Kiểm tra sức khỏe AI, Đóng ca an toàn…) chỉ bằng 1 click hoặc phím `Enter`.
- Điều hướng 100% bằng bàn phím: `↑ / ↓ / Home / End`, `Tab` đổi nhóm lọc, `Enter` chạy ngay, `Esc` đóng nhanh.

### 3. Ghi chú nhanh (`Alt + N`) & Việc cần làm (To-do)
- **Cửa sổ nổi chuẩn macOS:** Linh hoạt chuyển giữa ghim góc (Docked), cửa sổ nổi kéo thả tự do (Compact) và toàn màn hình Mobile (`100dvh`).
- **Soạn thảo Rich-Text & Math Notes:** Hỗ trợ định dạng `B / I / U / S / H1-H3`, danh sách, bảng biểu, tự tính toán khi gõ `=` (ví dụ: `150 * 32000 = 4,800,000`).
- **Đa phương tiện & Khóa riêng tư:** Dán ảnh `Ctrl+V`, kéo-thả ảnh/tệp, chụp cắt vùng màn hình tích hợp (**Snipping Tool**), khóa bảo vệ từng ghi chú nhạy cảm.

### 4. Live Text OCR v8 - Nhận diện & sao chép chữ trên ảnh tức thì
> [!TIP]
> Vừa tải ảnh, dán `Ctrl + V` hay chụp màn hình xong là Buyo tự động quét chữ ngầm ngay lập tức. Khi bạn bấm mở ảnh, toàn bộ văn bản đã sẵn sàng để bôi đen hoặc nhấp đúp sao chép trong **0ms**.

- **Quét nền ngay khi vừa nạp ảnh:** Tự động kích hoạt nhận diện ngầm tức thì ở **tất cả 5 cách đưa ảnh vào** (chọn ảnh, đính kèm tệp, dán `Ctrl+V`, kéo-thả, chụp màn hình) và lưu cache bền vững trên IndexedDB (`v8`).
- **Đầy đủ & chính xác cao (FullHD 1920px):**
  - **Chế độ AI Vision (khi có Gemini API Key):** Quét toàn khung hình ở độ phân giải `1920px` với schema JSON nén gọn `{"t","b"}` và giới hạn `16.384` tokens - bắt trọn cả chữ nhỏ 10-12px trên thanh địa chỉ, nút màu, nền tối, bảng tính và dấu tiếng Việt.
  - **Chế độ Offline (không cần mạng / không cần Key):** Chạy **Tesseract.js WASM nội bộ** tích hợp **quét 2 cực sáng/tối (Dual-Polarity)** cho ảnh hỗn hợp nên vẫn nhận diện được chữ trắng trên thanh công cụ nền tối hoặc nút xanh.
- **Smart Chips tự động:** Tự trích xuất và cho phép bấm mở/gọi/copy nhanh **URL, Email, Số điện thoại/Zalo, Mã cửa hàng, Số tiền, Ngày tháng, Số tài khoản / MST**.

### 5. Trợ lý viết thương mại AI (9 công cụ Writing Tools)
Chạy trên **Google Gemini Flash** thế hệ mới nhất, tự động chuyển đổi dự phòng (failover) giữa nhiều API Key và giám sát trạng thái key theo thời gian thực:

| Công cụ | Ứng dụng thực tế |
|---|---|
| **Tóm tắt nội dung** | Chắt lọc trọng tâm: ai, việc gì, số lượng, thời hạn, lưu ý |
| **Rút ra ý chính** | Chuyển đoạn văn dài thành danh sách gạch đầu dòng mạch lạc |
| **Viết chuyên nghiệp** | Chuẩn hóa email/thông báo gửi đối tác, nhà cung cấp |
| **Viết ngắn gọn, súc tích** | Cắt từ đệm, giữ nguyên 100% thông điệp cốt lõi |
| **Sửa chính tả & câu từ** | Hiệu đính dấu câu, ngữ pháp tiếng Việt tự nhiên |
| **Mở rộng & phát triển ý** | Bổ sung ngữ cảnh thực tế cho nghiệp vụ vận hành |
| **Liệt kê việc cần làm** | Biến đoạn trao đổi thành checklist hành động cụ thể |
| **Dịch Anh ↔ Việt** | Dịch song ngữ chuẩn thuật ngữ thương mại & logistics |

### 6. Trình sửa ảnh Apple Pro Studio
- Độ sắc nét **HiDPI Retina 2×**, hỗ trợ bút vẽ, bút dạ quang, 5 hình học, mũi tên, tẩy, cắt ảnh (Crop theo tỷ lệ) và xoay 90°.
- Hộp văn bản **WYSIWYG chuẩn tiếng Việt Telex/VNI** không nhảy chữ, tự giãn chiều cao, kéo di chuyển mượt 120 FPS và hút màu (Eyedropper).

### 7. Nhắc việc đa kênh & Đồng bộ Excel chuẩn Apple HIG
- **Nhắc hẹn 3 kênh đồng thời:** Âm thanh Apple Chime, Thông báo hệ thống và gửi **Email tự động qua Gmail SMTP** theo giao diện Buyo tối giản (cho cả Ghi chú, To-do và Đơn mua hàng PO).
- **Xuất / Nhập Excel chuẩn Apple HIG:** Xuất đơn lẻ từng phân hệ (`LINK`, `ACCOUNT`, `DS CH`, `QUẢN LÝ PO`), mẫu nhập liệu chuẩn hoặc báo cáo tổng hợp 6 Sheet (`TỔNG QUAN`, `LINK`, `ACCOUNT`, `DS CH`, `GHI CHÚ`, `VIỆC CẦN LÀM`) - tự động nhúng **logo & thông tin doanh nghiệp** (hoặc logo Buyo mặc định), tùy chọn **ẩn hoặc kèm mật khẩu**, cố định tiêu đề, AutoFilter và sẵn sàng in khổ ngang vừa 1 trang.

---

## 🏗️ Kiến trúc hệ thống & Công nghệ

```mermaid
flowchart TD
    User(["👤 Người dùng / Doanh nghiệp - Desktop / Mobile / PWA"]) --> SPA["Buyo Frontend SPA (Vercel Edge)\nReact 18 • TypeScript 5 • Vite 6 • Tailwind CSS • Zustand"]

    subgraph LocalFirst ["💾 100% Local-First trên Thiết bị (Không lưu đám mây)"]
        SPA --> MainDB[("FM_WORKSPACE_DB (IndexedDB)\nLinks • Accounts • Stores • POs & PDFs • Notes • Todos • Attachments")]
        SPA --> SnapDB[("FM_AUTO_SNAPSHOTS_DB\n5 bản snapshot mã hoá AES-GCM-256 phục hồi tự động")]
        SPA --> OcrDB[("fm_live_text_cache (v8)\nCache OCR 0ms • Dual-Polarity Tesseract WASM")]
        SPA --> LocalFolder["📂 Thư mục máy / Drive Desktop\nBuyo_AutoBackup_Latest.buyobackup (3-2-1)"]
    end

    subgraph Stateless ["☁️ Dịch vụ Ngoại vi Stateless (Không lưu dữ liệu)"]
        SPA -->|"HTTPS /api/notifications/*"| Relay["Vercel Serverless / Express Relay\nNodemailer Gmail SMTP TLS • Origin & SSRF Guard"]
        SPA -->|"HTTPS x-goog-api-key (BYOK)"| Gemini["Google Gemini Flash API\nWriting Tools • Live Text OCR v8 • PO Scan Fallback"]
    end
```

### Ngăn xếp công nghệ
| Tầng | Công nghệ sử dụng |
|---|---|
| **Frontend Core** | React 18, TypeScript 5, Vite 6, Tailwind CSS, Zustand, React Router |
| **UI & Motion** | `sf-symbols-lib`, Apple ProMotion Spring Engine (`motion.ts`), `react-hot-toast` |
| **OCR & Tài liệu** | Google Gemini Flash Vision API, `tesseract.js` (self-hosted WASM), `xlsx-js-style`, `fflate` (OOXML DrawingML), `dompurify` |
| **Backend Relay** | Vercel Serverless Functions (`api/`, `client/api/`) & Node.js Express (`server/`), `nodemailer`, `helmet`, `cors` |
| **PWA & Đa nền tảng** | Service Worker chiến lược Network-First cho Icon/Manifest, bộ icon căn giữa quang học v4 (Windows Taskbar, macOS, iOS, Android) |

---

## 🛡️ Bảo mật & An toàn dữ liệu

> [!IMPORTANT]
> Buyo hoạt động theo nguyên tắc **Zero-Trust Cloud / Local-First**: toàn bộ tài khoản, đơn mua hàng (PO), hồ sơ doanh nghiệp, ghi chú, ảnh và tệp đính kèm chỉ lưu trên máy của bạn, không bao giờ lưu trữ trên máy chủ Buyo.

| Lớp bảo vệ | Cơ chế kỹ thuật |
|---|---|
| **1. Lưu trữ 100% cục bộ** | Toàn bộ dữ liệu nằm trong **IndexedDB** của trình duyệt. Không có tài khoản đăng nhập máy chủ, không đặt cookie quảng cáo, tôn trọng `Do Not Track` và cho phép tắt đo lường ẩn danh trong Cài đặt. |
| **2. Sao lưu `.buyobackup` v1.2 toàn diện** | Sao lưu chi tiết 100% dữ liệu: Links, Tài khoản, Cửa hàng, **Đơn PO & lịch nhắc giao**, **Hồ sơ doanh nghiệp (Logo PNG, Tên công ty, MST, Địa chỉ thuế, Người đại diện, SĐT)**, Ghi chú đầy đủ định dạng HTML/checklist/ảnh/tệp đính kèm, Cài đặt hệ thống; hỗ trợ mã hóa **AES-GCM-256** (**PBKDF2 600.000 vòng**) + **SHA-256 checksum**. Tương thích ngược 100% với `.fmbackup`. |
| **3. Sao lưu 3-2-1 & Auto-Snapshots** | Tự động ghi gương `Buyo_AutoBackup_Latest.buyobackup` ra thư mục máy tính (hoặc Google Drive / OneDrive Desktop) và tự lưu **5 bản snapshot** mã hoá cục bộ; bản tự động luôn tự lọc bỏ mật khẩu thô & bí mật. |
| **4. Khóa màn hình (Screen Shield)** | Mã PIN 6 số băm **PBKDF2 / SHA-256**, chống dò mật khẩu (anti brute-force backoff), khóa tự động khi rời máy và mã khôi phục **Recovery Key (`BUYO-...`)**. |
| **5. Chống lộ bí mật & XSS** | Tự xóa mật khẩu khỏi clipboard sau **45 giây**; khóa Gemini API & SMTP lưu mã hóa cục bộ và gửi qua header `x-goog-api-key` (không lộ trên URL); làm sạch 100% HTML bằng **DOMPurify**. |
| **6. Phòng thủ hạ tầng (OWASP)** | HTTP Security Headers chuẩn production (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`), chặn SSRF cho SMTP, kiểm soát Trusted Origin và tự che bí mật trong log (`redactSecrets`). |

---

## 📖 Hướng dẫn sử dụng nhanh

### Bước 1: Mở ứng dụng & cài thành App trên máy tính / điện thoại (30 giây)
1. Truy cập **[https://buyo-studio.vercel.app/](https://buyo-studio.vercel.app/)** trên Chrome, Edge hoặc Safari.
2. Trên **Chrome / Edge Desktop**, bấm biểu tượng **Cài đặt ứng dụng (Install Buyo)** trên thanh địa chỉ để ghim Buyo ra **Taskbar / Desktop** như phần mềm gốc.
3. Trên **iOS / Android**, chọn **Chia sẻ → Thêm vào màn hình chính (Add to Home Screen)**.

### Bước 2: Bắt đầu lưu & quản lý dữ liệu
- **Thêm nhanh dữ liệu:** Tại màn hình **Bàn làm việc**, chọn tab **Tài khoản**, **Links** hoặc **DS Cửa hàng** rồi bấm nút **+ Thêm** (hoặc **Dán nhanh** để nhập nhiều dòng cùng lúc).
- **Nhập từ Excel hoặc file sao lưu cũ:** Bấm **Import / Export Excel** ở góc dưới thanh bên trái, hoặc vào **Cài đặt & Dữ liệu → Sao lưu** để nhập file `.buyobackup` (hoặc `.fmbackup` cũ).
- **Ghi chú & Chụp ảnh lấy chữ:** Nhấn `Alt + N` để mở Ghi chú nhanh → dán ảnh (`Ctrl + V`), chọn ảnh hoặc bấm biểu tượng **Cắt màn hình** → Buyo tự động nhận diện chữ ngay lập tức → bấm vào ảnh để bôi đen hoặc nhấp đúp sao chép bất kỳ dòng nào.

### Bước 3: Bật AI Writing Tools & Live Text OCR siêu chuẩn (Khuyên dùng)
1. Vào **Cài đặt & Dữ liệu → Khóa AI (Gemini)**.
2. Dán khóa **Google Gemini API** (có thể lấy miễn phí tại Google AI Studio - hỗ trợ thêm nhiều key để tự động chuyển dự phòng khi hết hạn mức).
3. Từ lúc này, cả **9 công cụ AI Writing Tools** và **Live Text OCR v8 (1920px)** sẽ hoạt động tự động.

### Bước 4: Thiết lập sao lưu an toàn 3-2-1 (Không lo mất dữ liệu)
1. Vào **Cài đặt & Dữ liệu → Bảo vệ dữ liệu**, bấm bật **Lưu trữ bền vững (Persistent Storage)** để trình duyệt không tự dọn IndexedDB.
2. Vào **Cài đặt & Dữ liệu → Sao lưu**, chọn **Thư mục sao lưu tự động** (nên chọn thư mục đồng bộ Google Drive hoặc OneDrive trên máy) để Buyo tự động lưu `Buyo_AutoBackup_Latest.buyobackup` mỗi khi có thay đổi.
3. Định kỳ xuất file **`.buyobackup` có mã hóa AES-GCM-256** nếu cần lưu kèm mật khẩu tài khoản.

---

## ⌨️ Bảng phím tắt

| Phím tắt | Tác vụ | Phạm vi |
|---|---|---|
| `Ctrl + K` | Mở tìm kiếm nhanh **Buyo Spotlight** | Toàn ứng dụng |
| `Alt + N` / `Ctrl + J` | Mở hoặc thu gọn cửa sổ **Ghi chú nhanh** | Toàn ứng dụng |
| `Ctrl + \` | Thu gọn / mở rộng thanh điều hướng Sidebar | Toàn ứng dụng |
| `/` | Đưa con trỏ vào ô lọc dữ liệu hiện tại | Bàn làm việc |
| `Alt + ↑` / `Alt + ↓` | Di chuyển thứ tự dòng lên / xuống | Bảng Workspace |
| `Phép tính + =` | Tự động tính nhẩm và chèn kết quả | Nội dung Ghi chú |
| `Ctrl + Shift + C` | Sao chép toàn bộ văn bản nhận diện trên ảnh | Lightbox xem ảnh |
| `E` | Mở nhanh **Trình sửa ảnh** từ ảnh đang xem | Lightbox xem ảnh |
| `Ctrl + Z` / `Ctrl + Y` | Hoàn tác / Làm lại thao tác | Trình sửa ảnh |
| `Esc` | Đóng nhanh cửa sổ, hộp thoại hoặc Spotlight | Toàn ứng dụng |

---

## 📂 Cấu trúc dự án

```text
Buyo/
├── api/                        # Vercel Serverless Functions (SMTP & AI relay)
├── client/                     # Ứng dụng Frontend SPA (React 18 + TypeScript + Vite 6)
│   ├── api/                    # Bản đồng bộ Serverless Functions cho root client
│   ├── public/                 # Bộ icon Buyo v4, PWA manifest, sw.js, OCR WASM & SF Pro
│   └── src/
│       ├── app/                # Root App, Routes, ThemeSync, LowPowerSync, Toaster HUD
│       ├── components/
│       │   ├── layout/         # AppShell (228px Sidebar), Header, Mobile Drawer
│       │   ├── notes/          # QuickNoteWindow, ImageEditorModal, LiveTextOverlay, SnippingTool
│       │   └── ui/             # AppleLiquidDialog, CommandPalette, AppleDatePicker, AppleDateTimePicker
│       ├── features/
│       │   ├── workspace/      # UnifiedWorkspacePage, WorkspaceTables, Drag & Drop, MapPreview
│       │   ├── po/             # PurchaseOrdersPage, PODetailDrawer, POReminderModal
│       │   └── settings/       # BackupTab, CompanyProfileTab, ShieldTab, SmtpTab, AiKeysTab, AppearanceTab
│       ├── services/           # dataService, poParser, poService, companyProfileService, backupService, excelService
│       └── stores/             # Zustand stores (ui-store, note-store, po-store, security-store)
├── server/                     # Express stateless SMTP & AI relay + security test suite
├── docs/                       # Logo nhận diện thương hiệu Buyo cho GitHub
├── vercel.json                 # Cấu hình Rewrite & HTTP Security Headers / CSP
└── package.json                # Script điều phối monorepo (setup, dev, lint, test, build)
```

---

## 🛠️ Cài đặt, Phát triển & Kiểm thử

### Yêu cầu môi trường
- **Node.js** `>= 18.x`
- **npm** `>= 9.x`

### 1. Chạy cục bộ (Local Development)
```bash
# Clone kho mã nguồn (GitHub: gochee-nhdk/Buyo)
git clone git@github.com:gochee-nhdk/Buyo.git
cd Buyo

# Cài đặt toàn bộ dependencies cho cả Client & Server
npm run setup

# Khởi chạy đồng thời Frontend (Vite) và Backend Relay (Express)
npm run dev
```

### 2. Kiểm định chất lượng & đóng gói Production
```bash
# Kiểm tra TypeScript (tsc --noEmit) & cú pháp Server
npm run lint

# Chạy toàn bộ bộ kiểm thử tự động (Server Security + toàn bộ Client test suite)
npm test

# Chạy kiểm thử riêng cho Live Text OCR v8
npx --prefix client tsx client/src/services/liveTextService.test.ts

# Biên dịch gói Production tối ưu
npm run build
```

---

<div align="center">
  <p><b>Buyo</b> - <i>Gọn việc trọn nhịp</i></p>
  <p>Phát hành theo giấy phép MIT • © 2026 Buyo Workspace</p>
</div>
