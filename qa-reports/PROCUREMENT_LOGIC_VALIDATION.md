# Procurement & Business Logic Validation (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Audited Modules:** `client/src/services/poParser.ts`, `client/src/services/poDateUtils.ts`, `client/src/services/poService.ts`, `client/src/services/excelParser.ts`, `client/src/services/excelService.ts`, `client/src/features/po/poFolderDrag.ts`.  
**Status:** `VERIFIED` (`poParser.test.ts` + `poFolderDrag.spec.ts` + static code review)

## 1. Vietnam Timezone & Date Arithmetic (`poDateUtils.ts:13-113`)

- **GMT+7 Boundary Safety (`VERIFIED`):** `getVietnamTodayISO()` uses `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })` with an explicit `UTC + 7h` fallback (`poDateUtils.ts:13-34`), preventing the classic 00:00–06:59 GMT+7 UTC-slice off-by-one-day bug.
- **Vietnamese Date Normalization (`VERIFIED`):** `normalizeVietnameseDate()` parses `YYYY-MM-DD`, `YYYY/M/D`, and `DD/MM/YYYY` / `DD.MM.YYYY` / `DD-MM-YYYY` with strict calendar range bounds (`month 1..12`, `day 1..31`, `year 2000..2100`).
- **PO Status Classification (`VERIFIED`):** `computePOStatus()` preserves terminal/manual statuses (`received`, `cancelled`, `partially_received`), classifies `deliveryDate === todayISO` as `due_today`, `< todayISO` as `overdue`, and future or missing dates as `scheduled`.

## 2. Currency & Number Parsing (`poDateUtils.ts:128-158`)

- **SAP & Vietnamese Number Formats (`VERIFIED`):** `parseMoneyNumber()` handles US/SAP (`1,040,498.00`), European/VN (`1.040.498,00`), VN multi-dot thousands (`36.900.000`), non-numeric currency symbols (`₫`, `VND`), and guards `Number.isFinite(num)` to return `0` on `NaN`/`Infinity` (zero `NaN` propagation).
- **PO Number Prefix Normalization (`VERIFIED`):** `stripPOPrefix()` cleanly normalizes `PO-124442`, `#PO-124442`, `PO 124442`, and `po_124442` to `124442` for deduplication and search.

## 3. Mathematical Reconciliation Gate (`poDateUtils.ts:199-259`)

- **Tolerance (`VERIFIED`):** `RECONCILIATION_TOLERANCE_VND = 1.01` VND absorbs VAT rounding without masking real discrepancies.
- **4-Stage Arithmetic Checks (`VERIFIED`):**
  1. Line-item sum (`items.reduce(lineTotalBeforeVat)`) vs `subtotalBeforeVat`.
  2. `subtotalBeforeVat - orderDiscountAmount` vs `subtotalAfterDiscount`.
  3. Zero-value guard: flags `items.length > 0 && grandTotal <= 0` for human review (promotional goods or missed OCR total).
  4. `subtotalAfterDiscount + vatTotal` vs `grandTotal`.
- **Confidence Scoring (`VERIFIED`):** Clamped strictly to `[0.05, 1.00]` with non-blocking `needsReview` flag and human-readable Vietnamese `discrepancyNotes`.

## 4. Boundary & Edge-Case Checks

- **Zero-Item / Empty PO (`VERIFIED`):** Flagged with penalty `+0.4` without division-by-zero errors.
- **Duplicate Source Detection (`VERIFIED`):** Raw-byte SHA-256 (`sha256HexFromBytes`) with deterministic non-WebCrypto fallback prevents duplicate PO file imports.
- **PO Folder Drag & Drop (`VERIFIED`):** `poFolderDrag.spec.ts` (3/3 tests passed) validates folder assignment and ordering invariants.
