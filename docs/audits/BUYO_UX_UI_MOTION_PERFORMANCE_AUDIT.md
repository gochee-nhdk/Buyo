# Báo cáo Kiểm toán Kỹ thuật UX/UI, Design System, Motion Engine & Hiệu năng: Buyo

- **Dự án**: Buyo (Gọn việc trọn nhịp)
- **Repository**: `https://github.com/gochee-nhdk/Buyo` (Workspace cục bộ: `D:\Buyo`)
- **Nhánh & Commit nền**: `main` @ `50ca3ecbeb41efba863c578e5837483545332727`
- **Ngày kiểm toán**: 23/12/2026
- **Triết lý kỹ thuật áp dụng**: Performance-First UI, Minimum Visual Overhead, Maximum Operational Stability (Solid Surfaces, Zero Glassmorphism, Local-First Data Safety)
- **Trạng thái Git**: Các thay đổi được giữ ở working tree (không `git add -A`, không commit, không push, không deploy production) để chủ dự án duyệt trực tiếp.

---

## 1. Tóm tắt điều hành

Cuộc kiểm toán toàn diện trên toàn bộ mã nguồn Buyo (138 file TypeScript/TSX trong `client/src`, file CSS toàn cục `client/src/index.css` dài 4.120 dòng, cấu hình Tailwind/Vite/PWA và bộ kiểm thử hồi quy) cho thấy kiến trúc nền tảng của Buyo đã được xây dựng rất kỷ luật:
- **Không phát hiện** `backdrop-blur` / `backdrop-filter`, `transition-all`, thẻ `<select>` / `<input type="date">` thô, hoặc Zustand whole-store subscription (`use*Store()`).
- **100% modal phụ** (`ExcelImportModal`, `QuickPasteModal`, `FilePreviewLightbox`, `NoteTemplatesModal`, `ConfirmDeleteDialog`, `MapPreviewModal`) đều kế thừa `AppleLiquidDialog` có sẵn `role="dialog"`, `aria-modal="true"`, phím `Escape` và focus trap.
- **Bảo toàn tuyệt đối kiến trúc Local-First**: Không chạm vào IndexedDB (`FM_WORKSPACE_DB`, `FM_AUTO_SNAPSHOTS_DB`), `localStorage` (`fm_*`), định dạng backup, mã hóa Account Vault, hay logic nghiệp vụ Purchase Orders.

Tuy nhiên, kiểm toán sâu phát hiện **12 vấn đề thực tế** thuộc 4 nhóm: (1) Khả năng tiếp cận bàn phím và screen reader (P1), (2) Tàn dư hiệu ứng Liquid Glass / shimmer / animation vô hạn cạnh tranh (P1/P2), (3) Phân tầng `z-index` tùy tiện và ID form dễ xung đột (P2), và (4) Nợ kỹ thuật kiến trúc có chủ đích cần theo dõi dài hạn (P3). Toàn bộ các vấn đề P1/P2 có thể xử lý an toàn đã được tối ưu hóa trên **12 file** (giảm ròng 5 dòng mã nguồn: `+108 / -113`), giảm **5,53 kB raw (-1,37%)** dung lượng bundle CSS production, bổ sung **Guard #14** vào `motionGuardian.test.ts` để chống hồi quy vĩnh viễn, và vượt qua 100% kiểm thử (`doctor:check`, `lint`, `npm test` 16/16 suites + server security tests, `npm run build:all`).

---

## 2. Phạm vi rà soát repository

### 2.1. Stack công nghệ đã xác minh từ mã nguồn thực tế
| Thành phần | Phiên bản thực tế | Nguồn xác minh |
| :--- | :--- | :--- |
| React & React Compiler | `19.3.1` + `babel-plugin-react-compiler` `1.0.0` | `client/package.json` |
| TypeScript | `7.1.2` | `client/package.json` |
| Vite | `8.4.5` | `client/package.json` |
| Tailwind CSS | `4.3.5` (`@tailwindcss/vite`) | `client/package.json` |
| Zustand | `5.1.0` | `client/package.json` |
| React Router | `7.0.0` | `client/package.json` |
| Linter / Test | `oxlint` `1.98.0`, `vitest` `5.1.2`, custom runner `run-tests.mjs` | `client/package.json` |
| PDF / OCR / Excel | `pdfjs-dist` `6.5.438`, `tesseract.js` `7.0.0`, `xlsx-js-style` `1.2.0` | `client/package.json` |
| Security & Icons | `dompurify` `3.4.17`, `sf-symbols-lib` `2.0.1` | `client/package.json` |
| Runtime | Node.js `24.21.0` (engines khai báo `26.x`) | Runtime thực tế & `package.json` |

### 2.2. Các phân hệ và nhóm file đã kiểm toán
- **Cấu hình & Core Shell**: `client/index.html`, `client/vite.config.ts`, `client/tailwind.config.ts`, `client/src/index.css`, `client/src/app/App.tsx`, `client/src/components/layout/AppShell.tsx`.
- **Design System & Motion**: `client/src/lib/designTokens.ts`, `client/src/lib/motion.ts`, `client/src/components/ui/*` (`AppleLiquidDialog`, `drawer`, `button`, `input`, `command-palette`, `MapPreviewModal`).
- **Nghiệp vụ cốt lõi**: `client/src/features/po/POTableRow.tsx`, `client/src/features/workspace/components/*` (`WorkspaceTables`, `TodayFocusStrip`), `client/src/components/notes/*` (`QuickNoteWindow`, `QuickNoteFloatingButton`, `SnippingToolOverlay`, `FilePreviewLightbox`, `image-editor/types.ts`).
- **Bộ kiểm soát chất lượng & bảo mật**: `scripts/doctor.mjs`, `client/src/services/motionGuardian.test.ts`, `client/src/services/releaseQa.test.ts`, `server/src/__tests__/server.test.js`.

---

## 3. Bảng tổng hợp phát hiện UX/UI (P0 / P1 / P2 / P3)

| ID | Mức độ | Vị trí | Mô tả vấn đề (Root Cause) | Trạng thái xử lý |
| :--- | :--- | :--- | :--- | :--- |
| UX-01 | **P1** | `client/src/features/po/POTableRow.tsx` | Dòng PO trên desktop (`<tr>`) và thẻ PO trên mobile (`<div>`) chỉ gắn `onClick`, thiếu `tabIndex={0}`, `role`, `onKeyDown` (Enter/Space) và `:focus-visible`, khiến người dùng bàn phím không thể mở chi tiết PO. | **Đã khắc phục** |
| UX-02 | **P1** | `client/src/components/notes/QuickNoteWindow.tsx` | Danh sách ghi chú ở sidebar dùng `<div>` có `onClick` nhưng không hỗ trợ bàn phím (`role="button"`, `tabIndex={0}`, `aria-current`, `onKeyDown`). | **Đã khắc phục** |
| UX-03 | **P1** | `client/src/components/layout/AppShell.tsx` | Nút logo thương hiệu trên sidebar cố tình triệt tiêu vòng focus bằng `focus-visible:outline-none ring-0 focus:ring-0`, vi phạm WCAG 2.2 SC 2.4.7 (Focus Visible). | **Đã khắc phục** |
| UX-04 | **P1** | `client/src/app/App.tsx` | `WorkspaceToaster` không gắn live region (`role="alert"` / `role="status"`, `aria-live="assertive"` / `"polite"`), khiến trình đọc màn hình không thông báo toast lỗi hoặc xác nhận. | **Đã khắc phục** |
| UX-05 | **P1** | `client/src/components/ui/input.tsx` | Thuộc tính `id` tạo từ `label.toLowerCase().replace(...)` dễ trùng lặp khi có 2 ô input cùng nhãn trong cùng view; thông báo lỗi và `helperText` chưa nối `aria-describedby`. | **Đã khắc phục** |
| UX-06 | **P2** | `client/src/app/App.tsx`, `client/src/index.css` | Tàn dư hiệu ứng Liquid Glass: toast còn thẻ trang trí `.apple-toast-shimmer`, vòng icon dùng `bg-gradient-to-b` + colored glow shadow; `.liquid-lens-pill-active` và `.liquid-glass-macos27-toast:hover` dùng `linear-gradient` và 6 lớp inset shadow gây repaint tốn kém. | **Đã khắc phục** |
| UX-07 | **P2** | `client/src/components/notes/QuickNoteWindow.tsx` | Pill trạng thái AI đang xử lý chạy đồng thời 2 animation vô hạn cạnh tranh (`animate-spin` trên vòng gradient + `animate-pulse` trên icon + chữ gradient), gây nhiễu thị giác và thiếu `role="status"`. | **Đã khắc phục** |
| UX-08 | **P2** | `client/src/components/notes/QuickNoteFloatingButton.tsx` | Nút nổi thiếu `type="button"`, dùng nền gradient hổ phách + inset glow và chuyển động thuộc tính `box-shadow` trong `transition-[...]` (gây paint trên main thread), icon thiếu `aria-hidden="true"`. | **Đã khắc phục** |
| UX-09 | **P2** | `client/src/components/ui/button.tsx`, `client/src/components/ui/input.tsx` | Spinner loading trong `Button` thiếu `aria-hidden="true"`; `Input` gắn thêm `focus:shadow-[0_0_14px_...]` dư thừa chồng lên `focus:ring-2`. | **Đã khắc phục** |
| UX-10 | **P2** | `AppShell.tsx`, `SnippingToolOverlay.tsx`, `WorkspaceTables.tsx` | Sử dụng giá trị `z-index` tùy tiện (`z-[10000]`, `z-[99999]`, `z-[100001]`, `z-[9999]`) thay vì dùng các token phân lớp chuẩn (`z-spotlight`, `z-snipping`, `z-30`). | **Đã khắc phục** |
| UX-11 | **P3** | `client/src/components/notes/QuickNoteWindow.tsx` | File nguyên khối `444 KB` (chunk lazy `358,36 kB` raw / `86,94 kB` gzip). Không ảnh hưởng TTI ban đầu do lazy-loaded, nhưng làm tăng chi phí bảo trì và độ trễ parse lần mở đầu. | **Ghi nhận đề xuất tách phase riêng** |
| UX-12 | **P3** | `client/src/components/notes/QuickNoteWindow.tsx` & thanh công cụ editor | Một số nút icon compact (`w-5/h-5`, `w-6/h-6`) trên desktop toolbar. Đã có rule `@media (pointer: coarse)` trong `index.css` hỗ trợ một phần trên cảm ứng, nhưng cần kiểm chứng thực tế trên thiết bị chạm vật lý. | **Ghi nhận kiểm chứng thiết bị thật** |

*(Không phát hiện lỗi P0 làm hỏng dữ liệu, crash runtime hoặc rò rỉ bảo mật trong quá trình kiểm toán.)*

---

## 4. Phát hiện và tối ưu hóa hệ thống Motion

### 4.1. Thực trạng kiểm toán
- Buyo đã sử dụng kiến trúc **CSS-only motion** tập trung tại `client/src/lib/motion.ts` và `client/src/index.css`, không phụ thuộc thư viện animation nặng bên thứ ba (không dùng Framer Motion / GSAP).
- Phát hiện **2 utility animation vô hạn không còn sử dụng** trong `client/tailwind.config.ts` (`liquid-float` / `liquidFloat`, `ios-caustic` / `iosCaustic`) và **3 `@keyframes` chết** trong `client/src/index.css` (`macosMorphOpen`, `macosMorphClose`, `universalSlideUp`).
- Phát hiện `box-shadow` nằm trong danh sách thuộc tính transition của `QuickNoteFloatingButton` và `.liquid-glass-macos27-toast:hover`, khiến trình duyệt phải tính toán repaint mỗi khung hình khi hover.
- Phát hiện 2 animation vô hạn chạy song song trong pill trạng thái AI của `QuickNoteWindow`.

### 4.2. Các tối ưu hóa đã triển khai
1. **Xóa sạch animation & keyframe chết**: Loại bỏ `liquid-float`, `ios-caustic` khỏi `tailwind.config.ts` và 3 `@keyframes` chết khỏi `index.css` (giữ nguyên `@keyframes appleGlassGleam` và các luật đang được `motionGuardian.test.ts` bảo vệ).
2. **Loại bỏ hiệu ứng shimmer & hover `box-shadow` repaint**: Bỏ `<div className="apple-toast-shimmer" />` trong `WorkspaceToaster`; bỏ `box-shadow` khỏi `transition-[...]` trên `QuickNoteFloatingButton` và `.liquid-glass-macos27-toast:hover`.
3. **Thống nhất chỉ báo tiến trình AI**: Chuyển pill AI đang xử lý về 1 spinner đơn sắc trên bề mặt solid kèm `role="status" aria-live="polite"`.
4. **Khóa hồi quy tự động**: Bổ sung **Guard #14** trong `client/src/services/motionGuardian.test.ts` để kiểm tra tự động mọi quy tắc mới sau mỗi lần chạy `npm test`.

---

## 5. Đặc tả Design System hợp nhất

Hệ thống giao diện Buyo chuẩn hóa theo các quy tắc bề mặt đặc (Solid-Surface Apple HIG):
- **Bề mặt (Surfaces)**: Sử dụng màu đặc (`bg-white`, `dark:bg-[#1c1c1e]`, `bg-[#f5f5f7]`), viền tinh gọn (`border-black/10`, `dark:border-white/10`), tuyệt đối không dùng `backdrop-blur`, `backdrop-filter`, `linear-gradient` trang trí hay nhiều lớp inset shadow kiểu Liquid Glass.
- **Màu ngữ nghĩa (Semantic Colors)**: Thành công `#34c759`, Cảnh báo/Lỗi `#ff3b30`, Thông tin/Tương tác `#0071e3`, Ghi chú nhanh `#ff9500` (solid fill, không glow shadow).
- **Kiểu chữ (Typography)**: Giữ chuẩn SF Pro thống nhất cho toàn bộ UI (`releaseQa.test.ts` kiểm soát); giữ `Be Vietnam Pro` và `JetBrains Mono` tải bất đồng bộ (`media="print" onload="this.media='all'"`) vì đang được dùng làm font lựa chọn trong Canvas của `ImageEditorModal` (`client/src/components/notes/image-editor/types.ts`).
- **Phân tầng Z-Index**: Bắt buộc sử dụng các token đã định nghĩa (`z-spotlight`, `z-snipping`, `z-30`, ...) thay vì các giá trị tùy tiện kiểu `z-[99999]`.
- **Trạng thái Focus & Form**: Mọi thành phần tương tác phải hiển thị vòng `:focus-visible` rõ ràng (`focus-visible:ring-2`); mọi `Input` dùng `React.useId()` và nối `aria-describedby` với `error` / `helperText`.

---

## 6. Đặc tả Motion System

- **Nguyên tắc cốt lõi**: Ngắn gọn, có mục đích rõ ràng, có thể ngắt quãng (interruptible), ưu tiên chỉ animate thuộc tính GPU-composited (`transform`, `opacity`). Không animate `box-shadow`, `width`, `height`, `top`, `left`.
- **Chi phí bằng 0 ở trạng thái tĩnh**: Không có animation trang trí chạy nền vô hạn (`liquid-float`, `ios-caustic`, `shimmer` sweep). Animation vô hạn chỉ được phép dùng cho chỉ báo trạng thái đang tải thực tế (như spinner) với đúng 1 chuyển động đơn nhất.
- **Kiểm soát hồi quy**: Quản lý tập trung tại `client/src/lib/motion.ts` và được bảo vệ bởi 14 guard trong `client/src/services/motionGuardian.test.ts`.
- **Chính sách chuyển động (Motion Policy)**: Buyo hiện duy trì chính sách **Always-On Motion** (không tự tắt animation theo OS `prefers-reduced-motion: reduce`, thay vào đó cung cấp chế độ `lowPowerMode` ngay trong ứng dụng). Xem phân tích chi tiết ở Mục 8.

---

## 7. Báo cáo Hiệu năng (Before / After)

### 7.1. Phương pháp đo và giới hạn môi trường
- **Dữ liệu đo được thực tế**: Thời gian chạy `doctor:check`, `lint` (`tsc` + `oxlint`), `npm test` (server + 16 client suites), `npm run build:all` (`vite build` v8.4.5), và kích thước chính xác từng chunk production (raw & gzip) trước và sau khi tối ưu.
- **Giới hạn trung thực**: Môi trường hiện tại không hỗ trợ chạy trình duyệt headless/CDP trên localhost, Lighthouse trực tiếp, RUM (Real User Monitoring), hoặc đo thực tế trên thiết bị di động/desktop vật lý. Do đó các chỉ số runtime trình duyệt (LCP, INP, CLS, JS Heap Memory) được ghi nhận trung thực là `N/A`.
- **Chuẩn tham chiếu mục tiêu (web.dev Core Web Vitals)**: LCP <= 2,5s, INP <= 200ms, CLS <= 0,1 ở phân vị p75 (`https://web.dev/articles/vitals`).

### 7.2. Bảng so sánh Before / After

| Chỉ số | Trước tối ưu (Baseline) | Sau tối ưu (Verified) | Thay đổi (Delta) |
| :--- | :--- | :--- | :--- |
| `dist/assets/index-*.css` (raw) | `403.74 kB` | `398.21 kB` | **`-5.53 kB` (-1,37%)** |
| `dist/assets/index-*.css` (gzip) | `53.42 kB` | `52.93 kB` | **`-0.49 kB` (-0,92%)** |
| `dist/assets/index-*.js` (raw / gzip) | `473.36 kB` / `135.56 kB` | `473.08 kB` / `135.52 kB` | `-0.28 kB` / `-0.04 kB` |
| `dist/assets/QuickNoteWindow-*.js` (raw / gzip) | `358.37 kB` / `86.95 kB` | `358.36 kB` / `86.94 kB` | `-0.01 kB` / `-0.01 kB` |
| `dist/assets/PurchaseOrdersPage-*.js` (raw / gzip) | `136.25 kB` / `30.34 kB` | `136.77 kB` / `30.47 kB` | `+0.52 kB` / `+0.13 kB` *(thêm a11y bàn phím)* |
| `dist/assets/vendor-react-*.js` (raw / gzip) | `247.91 kB` / `78.54 kB` | `247.91 kB` / `78.54 kB` | `0.00 kB` |
| `dist/assets/vendor-icons-*.js` (raw / gzip) | `184.55 kB` / `54.28 kB` | `184.55 kB` / `54.28 kB` | `0.00 kB` |
| `vite build` duration | `2.31s` | `2.21s` | `-0.10s` |
| `npm run build:all` total | `5123ms` | `5048ms` | `-75ms` |
| `npm run doctor:check` (post-build) | `EXIT=0` (`890ms`) | `EXIT=0` (`683ms`) | PASS (tất cả budget đạt) |
| `npm run lint` (`tsc` + `oxlint`) | `EXIT=0` (`2004ms`, 0 err) | `EXIT=0` (`2631ms`, 0 err) | PASS (0 warnings, 0 errors / 138 files) |
| `npm test` (Server + Client 16 suites) | `EXIT=0` (`16983ms`) | `EXIT=0` (`17850ms`) | PASS (thêm Guard #14) |
| Runtime LCP / INP / CLS / Memory | `N/A` (không có live browser) | `N/A` (không có live browser) | Cần đo bằng Lighthouse / DevTools thực tế |

---

## 8. Báo cáo Khả năng tiếp cận (Accessibility - WCAG 2.2)

### 8.1. Các cải tiến đã hoàn thành
- **Điều hướng bàn phím (WCAG 2.2 SC 2.1.1)**: Bổ sung `tabIndex={0}`, `onKeyDown` (Enter/Space) và `:focus-visible` ring cho `PODesktopRow`, `POMobileCard` (`POTableRow.tsx`) và các mục danh sách ghi chú trong sidebar (`QuickNoteWindow.tsx`).
- **Focus hiển thị rõ ràng (WCAG 2.2 SC 2.4.7)**: Khôi phục vòng `:focus-visible` trên nút logo sidebar (`AppShell.tsx`), loại bỏ `focus:shadow` dư thừa trên `Input`.
- **Live Regions & ARIA Semantics (WCAG 2.2 SC 4.1.3)**: Gắn `role="alert"` + `aria-live="assertive"` (lỗi) và `role="status"` + `aria-live="polite"` (thành công/thông tin) cho `WorkspaceToaster` (`App.tsx`) và pill trạng thái AI (`QuickNoteWindow.tsx`).
- **Liên kết nhãn và lỗi Form (WCAG 2.2 SC 1.3.1 / 3.3.1)**: Chuyển `Input` sang `React.useId()` và liên kết `aria-describedby` với thông báo lỗi/hướng dẫn.
- **Ẩn icon trang trí khỏi Screen Reader**: Thêm `aria-hidden="true"` cho spinner nút bấm (`button.tsx`), icon toast (`App.tsx`) và icon nút nổi (`QuickNoteFloatingButton.tsx`).

### 8.2. Ghi chú quan trọng về xung đột chính sách Always-On Motion
- Bộ kiểm thử `motionGuardian.test.ts` (Guard #1, #4, #5, #6) hiện thực thi nghiêm ngặt chính sách **Always-On Motion** của chủ dự án (không tự tắt animation khi hệ điều hành bật `prefers-reduced-motion: reduce`, thay vào đó cung cấp nút bật `lowPowerMode` trong cài đặt ứng dụng).
- Đối chiếu với **Apple HIG Accessibility** (`https://developer.apple.com/design/human-interface-guidelines/accessibility`) và **WCAG 2.2 SC 2.3.3**, việc bỏ qua `prefers-reduced-motion: reduce` ở mức hệ điều hành là một **quyết định sản phẩm có chủ đích (Product Owner Trade-off)**. Cuộc kiểm toán tôn trọng tuyệt đối quyết định này và không tự ý thay đổi chính sách, đồng thời ghi nhận rõ để đội ngũ cân nhắc nếu sau này cần đạt chứng nhận tuân thủ WCAG AAA cho người dùng nhạy cảm với chuyển động.

---

## 9. Danh mục các file đã thay đổi

Tổng cộng **12 file mã nguồn & kiểm thử** đã chỉnh sửa (`+108 / -113` dòng) và **1 file báo cáo** được tạo mới:

1. `client/src/components/layout/AppShell.tsx`: Khôi phục `:focus-visible` ring cho nút logo sidebar; thay `focus:z-[10000]` bằng `focus:z-spotlight`.
2. `client/src/features/po/POTableRow.tsx`: Thêm hỗ trợ bàn phím (`tabIndex={0}`, `onKeyDown` Enter/Space, `focus-visible`) cho `PODesktopRow` và `POMobileCard`.
3. `client/src/components/notes/QuickNoteWindow.tsx`: Thêm hỗ trợ bàn phím + `aria-current` cho danh sách ghi chú sidebar; đơn giản hóa pill AI đang xử lý về 1 spinner solid kèm `role="status" aria-live="polite"`.
4. `client/src/components/ui/input.tsx`: Dùng `React.useId()`, liên kết `aria-describedby` với `error`/`helperText`, bỏ `focus:shadow` dư thừa.
5. `client/src/components/ui/button.tsx`: Thêm `aria-hidden="true"` cho spinner loading.
6. `client/src/app/App.tsx`: Thêm `role`/`aria-live` cho toast trong `WorkspaceToaster`, bỏ `.apple-toast-shimmer`, chuyển vòng icon toast sang solid surface + `aria-hidden="true"`.
7. `client/tailwind.config.ts`: Xóa 2 animation vô hạn không sử dụng (`liquid-float`, `ios-caustic`).
8. `client/src/index.css`: Đơn giản hóa `.liquid-lens-pill-active` và `.liquid-glass-macos27-toast:hover` về solid surface (bỏ `linear-gradient`, 6 lớp inset shadow và hover `box-shadow` repaint); xóa 3 `@keyframes` chết (`macosMorphOpen`, `macosMorphClose`, `universalSlideUp`).
9. `client/src/components/notes/QuickNoteFloatingButton.tsx`: Thêm `type="button"`, bỏ `box-shadow` khỏi transition, chuyển sang màu đặc `bg-[#ff9500]`, thêm `aria-hidden="true"` cho icon.
10. `client/src/components/notes/SnippingToolOverlay.tsx`: Thay `z-[99999]` bằng `z-snipping` và `z-[100001]` bằng `z-30`.
11. `client/src/features/workspace/components/WorkspaceTables.tsx`: Thay `z-[9999]` trên drag ghost portal bằng `z-spotlight`.
12. `client/src/services/motionGuardian.test.ts`: Bổ sung Guard #14 kiểm soát hồi quy cho toàn bộ các tối ưu UX/UI, Motion và Accessibility mới.
13. `docs/audits/BUYO_UX_UI_MOTION_PERFORMANCE_AUDIT.md`: Tài liệu báo cáo kiểm toán kỹ thuật (file này).

---

## 10. Kết quả kiểm thử và xác minh cuối cùng

Tất cả các lệnh kiểm tra đều chạy trực tiếp trên mã nguồn sau chỉnh sửa tại `D:\Buyo`:

1. **`npm run lint`** -> `EXIT=0` (`2631ms`)
   - Server JS syntax check (`node --check`): PASS
   - Client `tsc --noEmit` + `oxlint src --quiet`: `Found 0 warnings and 0 errors. Finished in 33ms on 138 files with 96 rules using 16 threads.`
2. **`npm test`** -> `EXIT=0` (`17850ms`)
   - `fm-workspace-server`: `All stateless backend server & adversarial security tests passed.`
   - `ai-procurement-client`: `Completed 16 suites in 15.17s (concurrency=6): 16 passed, 0 failed.` (bao gồm `motionGuardian.test.ts` với Guard #14 và `releaseQa.test.ts`).
3. **`npm run build:all`** -> `EXIT=0` (`5048ms`)
   - Vite `8.4.5`: `7187 modules transformed`, `built in 2.21s`.
4. **`npm run doctor:check` (post-build)** -> `EXIT=0` (`683ms`)
   - Zero `?key=` URL leaks, all static anti-regression & 2026 security baseline guards passed, all production bundle budgets within limits.

---

## 11. Rủi ro còn tồn tại và lộ trình đề xuất

1. **Tách kiến trúc `QuickNoteWindow.tsx` (P3)**: File hiện dài `444 KB` (`358,36 kB` chunk). Đề xuất tách thành các submodule (`NoteSidebar`, `NoteEditorCanvas`, `NoteAiToolbar`, `NoteAttachmentsPanel`) trong một đợt tái cấu trúc riêng có kiểm thử tích hợp để không ảnh hưởng luồng rich-text/checklist hiện tại.
2. **Kiểm chứng thực tế trên trình duyệt & thiết bị thật**: Chạy Lighthouse (Mobile & Desktop), Chrome DevTools Performance trace (kiểm tra INP khi lọc bảng PO lớn và mở QuickNote), và kiểm tra kích thước vùng chạm 44x44 CSS px trên iOS/Android thực tế đối với các nút icon nhỏ trong thanh công cụ editor.
3. **Dọn dẹp tên class legacy trong `index.css`**: Một số tên class mang tiền tố `.liquid-glass-*` vẫn được giữ lại để tương thích ngược với `motionGuardian.test.ts` dù phần hiển thị bên trong đã được chuyển sang bề mặt đặc. Có thể đổi tên đồng bộ trong một PR dọn dẹp CSS riêng.
4. **Cân nhắc chính sách `prefers-reduced-motion`**: Nếu Buyo mở rộng sang đối tượng doanh nghiệp yêu cầu tuân thủ nghiêm ngặt WCAG 2.2 AA/AAA, có thể giữ mặc định Always-On nhưng tự động gợi ý bật `lowPowerMode` khi phát hiện hệ điều hành đang bật Reduce Motion.
