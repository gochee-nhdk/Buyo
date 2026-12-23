# Báo cáo Kiểm toán Kỹ thuật UX/UI, Design System, Motion Engine & Hiệu năng: Buyo

- **Dự án**: Buyo (Gọn việc trọn nhịp)
- **Repository**: `https://github.com/gochee-nhdk/Buyo` (Workspace cục bộ: `D:\Buyo`)
- **Nhánh & Commit nền (Pass 2)**: `main` @ `6abd49ac` (tiếp nối nền Pass 1 `755eba82` và tinh chỉnh KPI không viền `aafa6799` / `6abd49ac`)
- **Ngày kiểm toán**: 23/12/2026
- **Triết lý kỹ thuật áp dụng**: Performance-First UI, Minimum Visual Overhead, Maximum Operational Stability (Solid Surfaces, Zero Glassmorphism, Borderless Tonal KPI Elevation, Local-First Data Safety)
- **Trạng thái Git**: Toàn bộ thay đổi Pass 2 được giữ nguyên tại working tree (không `git add -A`, không commit, không push, không deploy production) để chủ dự án duyệt trực tiếp.

## 1. Tóm tắt điều hành

Đợt kiểm toán và tối ưu hóa toàn diện **Pass 2** trên toàn bộ mã nguồn Buyo (139 file TypeScript/TSX/CSS trong `client/src`, cấu hình Vite/Tailwind/PWA và bộ kiểm thử hồi quy) đi sâu vào các phân hệ còn sót lại sau Pass 1: bảng dữ liệu Workspace (`AccountTableRow`, `LinkTableRow`, `StoreTableRow`), bộ lọc và chi tiết Purchase Orders (`POColumnFilterPopover`, `PurchaseOrdersPage`, `PODetailDrawer`, `POReminderSettingsModal`), trình xem và chỉnh sửa tệp/ảnh (`FilePreviewLightbox`, `ImageEditorModal`, `AppleColorSpectrum`), cửa sổ ghi chú (`QuickNoteWindow`), các modal hệ thống (`MapPreviewModal`, `ErrorBoundary`, `LocalLockScreen`, `ShieldTab`, `AiKeysTab`, `AppShell`) và CSS toàn cục (`index.css`).

Kết quả nổi bật đã xác minh:
- **Loại bỏ 100% paint-thrashing từ `box-shadow` trong `transition-[...]`**: Giảm từ **31 vị trí** xuống **0 vị trí** trên toàn bộ `client/src`.
- **Loại bỏ GPU layout thrashing**: Gỡ `will-change-[width,height,max-width,max-height,border-radius]` trên `FilePreviewLightbox.tsx` (không thúc ép GPU giữ layer cho các thuộc tính layout).
- **Thuần hóa Solid Surface & bỏ animation trang trí vô hạn**: Gỡ `apple-dropzone-icon-float` / `@keyframes appleDropIconFloat`, gỡ `ambient-glow-azure` / `ambient-glow-sunset` trên `ErrorBoundary`, gỡ specular hairline trên `QuickNoteWindow`, chuyển toàn bộ icon badge và nút CTA trên `MapPreviewModal`, `ErrorBoundary`, `LocalLockScreen`, `ShieldTab` và dropzone `QuickNoteWindow` về màu đặc chuẩn Apple HIG.
- **Khôi phục chuẩn tiếp cận bàn phím WCAG 2.2 SC 2.4.7**: Bổ sung `:focus-visible` ring cho nút logo mobile drawer (`AppShell`), các nút chọn ngày lịch và chọn khoảng ngày (`POColumnFilterPopover`), trigger chọn ngày (`AppleDatePicker`), nút mở rộng nhóm nhà cung cấp (`PurchaseOrdersPage`), chip copy tài khoản/mật khẩu (`AccountTableRow`), nút CTA `MapPreviewModal` và các ô nhập liệu (`PODetailDrawer`, `AiKeysTab`).
- **Dọn CSS chết trong `index.css`**: Xóa `.apple-dropzone-icon-float`, `@keyframes appleDropIconFloat`, `.liquid-glass-panel`, `.apple-stagger-item`, `.fm-scroll-area`, giúp **giảm mạnh `-9.92 kB` raw (-2,51%) và `-0.65 kB` gzip (-1,23%)** trên `dist/assets/index-*.css` chỉ riêng trong Pass 2 (tổng tích lũy từ baseline Pass 1 giảm **`-17.70 kB` raw / -4,38%**).
- **Bảo toàn tuyệt đối dữ liệu & quy chuẩn người dùng**: Không đụng vào IndexedDB (`FM_WORKSPACE_DB`, `FM_AUTO_SNAPSHOTS_DB`), `localStorage` (`fm_*`), Account Vault, PO logic, OCR/Excel, `lowPowerMode`, hay thẻ KPI không viền (`border-0`) trên `PurchaseOrdersPage`. Bổ sung **Guard #15** vào `motionGuardian.test.ts` khóa vĩnh viễn mọi chuẩn Pass 2.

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
| Runtime | Node.js `24.21.0` | Runtime thực tế |

### 2.2. Các phân hệ đã kiểm toán trong Pass 2
- **Core Shell & Global CSS**: `client/src/index.css`, `client/src/components/layout/AppShell.tsx`.
- **Workspace Tables**: `AccountTableRow.tsx`, `LinkTableRow.tsx`, `StoreTableRow.tsx`.
- **Purchase Orders**: `PurchaseOrdersPage.tsx`, `POColumnFilterPopover.tsx`, `PODetailDrawer.tsx`, `POReminderSettingsModal.tsx`.
- **Notes & Media**: `QuickNoteWindow.tsx`, `FilePreviewLightbox.tsx`, `ImageEditorModal.tsx`, `AppleColorSpectrum.tsx`.
- **Shared UI, Security & Settings**: `AppleDatePicker.tsx`, `MapPreviewModal.tsx`, `ErrorBoundary.tsx`, `LocalLockScreen.tsx`, `ShieldTab.tsx`, `AiKeysTab.tsx`.
- **Regression Guards**: `client/src/services/motionGuardian.test.ts`, `client/src/services/releaseQa.test.ts`, `scripts/doctor.mjs`.

## 3. Bảng tổng hợp phát hiện UX/UI, Motion & Performance (Pass 2)

| ID | Mức độ | Vị trí | Mô tả vấn đề (Root Cause) | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| P2-01 | **P1** | 13 file UI/Table/Modal (31 vị trí) | Dùng `transition-[...,box-shadow,...]` trên hàng bảng (`AccountTableRow`, `LinkTableRow`, `StoreTableRow`), chip `QuickNoteWindow`, bộ lọc PO, input mật khẩu và thanh công cụ chỉnh ảnh, gây repaint liên tục trên main thread khi hover/focus. | **Đã khắc phục (31 -> 0)** |
| P2-02 | **P1** | `FilePreviewLightbox.tsx` | Gắn `transition-[width,height,max-width,max-height,border-radius,box-shadow]` kèm `will-change-[width,height,max-width,max-height,border-radius]`, gây ép layout reflow và lãng phí VRAM GPU. | **Đã khắc phục** |
| P2-03 | **P1** | `AppShell.tsx`, `POColumnFilterPopover.tsx`, `PurchaseOrdersPage.tsx`, `AppleDatePicker.tsx`, `AccountTableRow.tsx`, `PODetailDrawer.tsx`, `AiKeysTab.tsx`, `MapPreviewModal.tsx` | Nhiều nút và ô nhập liệu dùng `outline-none` nhưng thiếu vòng `:focus-visible:ring-2`, làm mất dấu vị trí focus khi điều hướng bằng bàn phím (WCAG 2.2 SC 2.4.7). | **Đã khắc phục** |
| P2-04 | **P2** | `MapPreviewModal.tsx`, `ErrorBoundary.tsx`, `LocalLockScreen.tsx`, `ShieldTab.tsx`, `QuickNoteWindow.tsx` | Còn tàn dư Liquid Glass: `bg-gradient-to-b` + inset specular shadows trên icon badge/CTA, 2 lớp `ambient-glow-*` trên `ErrorBoundary`, đường hairline gradient trên `QuickNoteWindow`. | **Đã khắc phục** |
| P2-05 | **P2** | `index.css`, `QuickNoteWindow.tsx` | Dropzone giữ animation vô hạn `.apple-dropzone-icon-float` (`2.4s ease-in-out infinite`) và còn 4 selector CSS chết (`.liquid-glass-panel`, `.apple-stagger-item`, `.fm-scroll-area`, `@keyframes appleDropIconFloat`). | **Đã khắc phục** |
| P2-06 | **P3** | `QuickNoteWindow.tsx` (`444 KB`), `ImageEditorModal.tsx` (`185 KB`) | Các module lazy-loaded có kích thước lớn; không ảnh hưởng TTI khởi động nhưng cần kế hoạch tách nhỏ thành sub-components ở chu kỳ kiến trúc riêng. | **Ghi nhận nợ kỹ thuật** |
| P2-07 | **P3** | `motionGuardian.test.ts` (Guard #1/#4/#5/#6) | Chính sách **Always-On Motion** cố ý bỏ qua OS `prefers-reduced-motion: reduce` và thay bằng `lowPowerMode` trong app. Có mâu thuẫn với khuyến nghị WCAG 2.2 SC 2.3.3 nếu người dùng kỳ vọng đồng bộ cài đặt OS. | **Giữ nguyên theo policy, ghi nhận minh bạch** |

*(Không phát hiện lỗi P0 làm hỏng dữ liệu, crash runtime hoặc rò rỉ bảo mật.)*

## 4. Tối ưu hóa hệ thống Motion

1. **Xóa 100% `box-shadow` khỏi danh sách `transition-[...]`** trên toàn bộ 13 file (31 vị trí), chỉ giữ các thuộc tính GPU-composited (`transform`, `opacity`) và màu sắc nhẹ (`background-color`, `border-color`, `color`).
2. **Xóa layout `will-change`** trên `FilePreviewLightbox.tsx` (`will-change-[width,height,max-width,max-height,border-radius]`).
3. **Xóa animation trang trí vô hạn** `.apple-dropzone-icon-float` và `@keyframes appleDropIconFloat` khỏi `QuickNoteWindow.tsx` và `index.css`.
4. **Khóa hồi quy bằng Guard #15** trong `client/src/services/motionGuardian.test.ts`, tự động chặn việc tái xuất hiện `box-shadow` transition, layout `will-change`, dropzone infinite float, mất focus ring hoặc thêm viền lên KPI cards.

## 5. Đặc tả Design System hợp nhất (Solid-Surface Apple HIG)

- **Bề mặt (Surfaces)**: Solid surface (`bg-white`, `dark:bg-[#1c1c1e]`, `bg-[#f5f5f7]`), không `backdrop-blur`, không `bg-gradient-to-*` trang trí, không `ambient-glow-*`, không inset specular shadow.
- **PO KPI Cards (`PurchaseOrdersPage.tsx`)**: Bắt buộc **không viền (`border-0`)**, dùng tonal elevation (nền trắng sạch khi idle, nền tinted dịu khi active), icon SF Symbol 1 lớp dạng outline và chấm chỉ báo trạng thái active.
- **Màu ngữ nghĩa**: Thành công `#34c759`, Cảnh báo/Lỗi `#ff3b30`, Tương tác `#0071e3` / `#0a84ff`, Ghi chú `#ff9500`.
- **Phân tầng Z-Index**: 0 giá trị `z-[...]` tùy tiện trên toàn bộ `client/src`; dùng 100% token chuẩn (`z-drawer`, `z-spotlight`, `z-snipping`, `z-quick-note`).
- **Focus & Keyboard**: Mọi nút, chip, ngày lịch và ô nhập liệu đều có `:focus-visible:ring-2` rõ ràng.

## 6. Đặc tả Motion System

- **Nguyên tắc**: Chỉ animate `transform` / `opacity` cho chuyển động mượt; tuyệt đối không animate `box-shadow`, `width`, `height`.
- **Trạng thái tĩnh 0 chi phí**: Không có animation trang trí chạy nền vô hạn.
- **Bảo vệ tự động**: 15 guard trong `client/src/services/motionGuardian.test.ts` chạy mỗi lần `npm test`.

## 7. Báo cáo Hiệu năng (Before / After)

### 7.1. Phương pháp đo và giới hạn trung thực
- **Đo trực tiếp trên máy cục bộ**: `npm run lint` (`tsc --noEmit` + `oxlint`), `npm test` (server + 16 client suites), `npm run build:all` (`vite v8.4.5`), `npm run doctor:check` và static code audit trên toàn bộ 139 file trong `client/src`.
- **Giới hạn môi trường**: Không có headless browser/CDP trên localhost, Lighthouse trực tiếp, RUM hay thiết bị vật lý để đo live paint/FPS. Do đó các chỉ số runtime trình duyệt (`LCP`, `INP`, `CLS`, `JS Heap`) được ghi nhận trung thực là `N/A` (chuẩn mục tiêu tham chiếu `web.dev`: LCP <= 2,5s, INP <= 200ms, CLS <= 0,1 ở p75).

### 7.2. Bảng so sánh Before / After (Pass 2)

| Chỉ số | Baseline Pass 2 (`6abd49ac`) | Sau tối ưu Pass 2 (Verified) | Thay đổi (Delta) |
| :--- | :--- | :--- | :--- |
| `dist/assets/index-*.css` (raw) | `395.96 kB` | **`386.04 kB`** | **`-9.92 kB` (-2,51%)** *(tích lũy từ Pass 1: `-17.70 kB` / -4,38%)* |
| `dist/assets/index-*.css` (gzip) | `52.78 kB` | **`52.13 kB`** | **`-0.65 kB` (-1,23%)** *(tích lũy từ Pass 1: `-1.29 kB` / -2,41%)* |
| `dist/assets/index-*.js` (raw / gzip) | `473.08 kB` / `135.65 kB` | **`472.74 kB` / `135.48 kB`** | `-0.34 kB` / `-0.17 kB` |
| `dist/assets/QuickNoteWindow-*.js` (raw / gzip) | `358.35 kB` / `86.93 kB` | **`357.75 kB` / `86.79 kB`** | `-0.60 kB` / `-0.14 kB` |
| `dist/assets/ImageEditorModal-*.js` (raw / gzip) | `127.90 kB` / `34.38 kB` | **`127.82 kB` / `34.35 kB`** | `-0.08 kB` / `-0.03 kB` |
| `dist/assets/SettingsPage-*.js` (raw / gzip) | `137.30 kB` / `31.05 kB` | **`137.25 kB` / `31.04 kB`** | `-0.05 kB` / `-0.01 kB` |
| `dist/assets/PurchaseOrdersPage-*.js` (raw / gzip) | `132.13 kB` / `30.29 kB` | **`132.46 kB` / `30.28 kB`** | `+0.33 kB` raw / `-0.01 kB` gzip *(thêm focus-visible)* |
| `transition-[...box-shadow...]` trong `client/src` | `31` | **`0`** | **`-31` (-100%)** |
| `z-[...]` tùy tiện trong `client/src` | `0` | **`0`** | Giữ sạch `0` |
| `backdrop-blur` / `backdrop-filter` trong code | `0` | **`0`** | Giữ sạch `0` |
| Thời gian `vite build` | `2.13s` | **`1.68s`** | `-0.45s` |
| Thời gian `oxlint` (138 files) | `34ms` | **`26ms`** | `-8ms` |
| `LCP / INP / CLS / JS Heap` (Live Browser/RUM) | `N/A` | `N/A` | Không đo được do không có trình duyệt thực thi |

## 8. Đánh giá Accessibility (WCAG 2.2 AA)

- **Đã củng cố**: Focus indicator (`SC 2.4.7`) trên mobile drawer logo, lịch PO, nút nhóm nhà cung cấp, chip copy bảng tài khoản, `AppleDatePicker`, `PODetailDrawer`, `AiKeysTab`, `MapPreviewModal`; `aria-hidden="true"` cho icon trang trí.
- **Điểm cần lưu ý dài hạn**: Chính sách Always-On Motion (`motionGuardian.test.ts`) không tự động theo OS `prefers-reduced-motion: reduce`, thay vào đó phụ thuộc công tắc `lowPowerMode` trong Cài đặt. Giữ nguyên theo yêu cầu sản phẩm và ghi nhận rõ để người dùng chủ động cân nhắc nếu cần chứng nhận WCAG 2.2 AA/AAA nghiêm ngặt.

## 9. Kiểm chứng ổn định & an toàn dữ liệu

- **0 thay đổi** đối với `db.ts`, IndexedDB schema (`FM_WORKSPACE_DB`, `FM_AUTO_SNAPSHOTS_DB`), `localStorage` (`fm_*`), `vaultService`, `backupService`, `poParser`, `excelService`, `liveTextService`, và toàn bộ thư mục `server/`.
- **Kết quả chạy 4 cổng kiểm tra sau tối ưu**:
  1. `npm run lint`: `EXIT=0` (`tsc --noEmit` + `oxlint`: `0 warnings`, `0 errors` trên 138 file trong `26ms`).
  2. `npm test`: `EXIT=0` (Backend security & health tests PASS + `16/16` client suites PASS trong `15.07s`, bao gồm **Guard #15** mới trong `motionGuardian.test.ts` và `releaseQa.test.ts`).
  3. `npm run build:all`: `EXIT=0` (`vite v8.4.5`, `7187 modules transformed`, built in `1.68s`).
  4. `npm run doctor:check`: `EXIT=0` (0 key leaks, static anti-regression PASS, bundle budgets PASS).

## 10. Danh sách file đã thay đổi trong Pass 2

1. `client/src/components/layout/AppShell.tsx`
2. `client/src/components/notes/ImageEditorModal.tsx`
3. `client/src/components/notes/QuickNoteWindow.tsx`
4. `client/src/components/notes/image-editor/AppleColorSpectrum.tsx`
5. `client/src/components/notes/quick-note/FilePreviewLightbox.tsx`
6. `client/src/components/security/LocalLockScreen.tsx`
7. `client/src/components/ui/AppleDatePicker.tsx`
8. `client/src/components/ui/ErrorBoundary.tsx`
9. `client/src/components/ui/MapPreviewModal.tsx`
10. `client/src/features/po/POColumnFilterPopover.tsx`
11. `client/src/features/po/PODetailDrawer.tsx`
12. `client/src/features/po/POReminderSettingsModal.tsx`
13. `client/src/features/po/PurchaseOrdersPage.tsx`
14. `client/src/features/settings/components/AiKeysTab.tsx`
15. `client/src/features/settings/components/ShieldTab.tsx`
16. `client/src/features/workspace/components/AccountTableRow.tsx`
17. `client/src/features/workspace/components/LinkTableRow.tsx`
18. `client/src/features/workspace/components/StoreTableRow.tsx`
19. `client/src/index.css`
20. `client/src/services/motionGuardian.test.ts`
21. `docs/audits/BUYO_UX_UI_MOTION_PERFORMANCE_AUDIT.md`

## 11. Rủi ro còn tồn tại & Khuyến nghị tiếp theo

1. **Chưa kiểm chứng trên trình duyệt & thiết bị vật lý**: Cần mở bản build trên Chrome/Edge/Safari desktop và iOS/Android thực tế để kiểm tra Core Web Vitals (LCP, INP, CLS), vùng chạm (`pointer: coarse`) trên thanh công cụ `QuickNoteWindow`, và độ tương phản Dark Mode.
2. **File nguyên khối lớn**: `QuickNoteWindow.tsx` (`357.75 kB` raw chunk) và `ImageEditorModal.tsx` (`127.82 kB` raw chunk) nên được tách theo sub-feature ở giai đoạn tái cấu trúc riêng để giảm chi phí parse lần mở đầu.
3. **File lạ untracked ngoài phạm vi**: Trong working tree hiện có sẵn file untracked `h origin main` (từ thao tác gõ lệnh git trước đó của người dùng); công cụ kiểm toán đã giữ nguyên không xóa để đảm bảo an toàn git.
