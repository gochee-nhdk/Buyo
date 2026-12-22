import assert from 'node:assert';
import {
  parsePOTextItems,
  reconcilePurchaseOrder,
  computePOStatus,
  getVietnamTodayISO,
  addDaysToISO,
  diffDaysISO,
  normalizeVietnameseDate,
  parseMoneyNumber,
  stripPOPrefix,
} from './poParser.js';
import type { POParseTextToken } from '../types/po.js';

console.log('=== PO PARSER & TRACKING ENGINE TESTS ===');

// Real coordinate tokens extracted from 124985 - LÀ RƯỢU VIỆT - ANTSOMI.pdf
const po124985Tokens: POParseTextToken[] = [
  { page: 1, y: 820, x: 13.9, text: "CÔNG TY TNHH THƯƠNG MẠI LARIA - FARMERS' MARKET" },
  { page: 1, y: 802, x: 258.6, text: 'ĐƠN MUA HÀNG' },
  { page: 1, y: 740, x: 402.0, text: 'Mã NCC:V0002011Tên NCC:HỘ KINH DOANH LÀ RƯỢU VIỆT' },
  { page: 1, y: 717, x: 15.8, text: 'Số hiệu chứng từ: PO-124985' },
  { page: 1, y: 717, x: 402.0, text: 'Số ĐT NCC:' },
  { page: 1, y: 706, x: 15.8, text: 'Ngày chứng từ:  13/12/2026' },
  { page: 1, y: 706, x: 402.0, text: 'Ngày giao hàng: 13/12/2026' },
  { page: 1, y: 694, x: 15.8, text: 'Ghi chú: ANTSOMI' },
  { page: 1, y: 654, x: 13.9, text: 'Chi nhánh yêu cầu:  DC02, 552 Quốc Lộ 13, P. Hiệp BìnhVN' },
  { page: 1, y: 621, x: 193.9, text: 'STT Internal Code Barcode/PLU Mặt hàng Số lượng DVT' },
  { page: 1, y: 599, x: 19.1, text: '1 I0025194 8938548214257 Rượu xoài Laruvie 500 ml (chai) 35.00 Chai 135,000.00 0.00 135,000.00 10.00 4,725,000.00' },
  // Intentionally scrambled stream order for totals (mirrors real Crystal Reports PDF stream)
  { page: 1, y: 532, x: 516.7, text: '5,197,500.00' },
  { page: 1, y: 582, x: 227.3, text: 'TỔNG CỘNG TRƯỚC THUẾ VAT' },
  { page: 1, y: 582, x: 514.3, text: '4,725,000.00' },
  { page: 1, y: 568, x: 227.3, text: 'CHIẾT KHẤU ĐƠN HÀNG 0.00 (%)' },
  { page: 1, y: 568, x: 539.1, text: '0.00' },
  { page: 1, y: 555, x: 227.3, text: 'TỔNG TIỀN SAU CHIẾT KHẤU' },
  { page: 1, y: 555, x: 516.5, text: '4,725,000.00' },
  { page: 1, y: 544, x: 229.0, text: 'TỔNG TIỀN THUẾ VAT' },
  { page: 1, y: 544, x: 522.5, text: '472,500.00' },
  { page: 1, y: 532, x: 228.0, text: 'TỔNG TIỀN HÀNG' },
  { page: 1, y: 483, x: 82.9, text: 'Người đặt hàng Người Duyệt Người Nhận Hàng' },
  { page: 1, y: 453, x: 87.7, text: 'Nguyễn Hùng Tiến' },
];

const res1 = parsePOTextItems(po124985Tokens, '124985 - LÀ RƯỢU VIỆT - ANTSOMI.pdf', 'hash_124985', 1);
assert.strictEqual(res1.record.poNumber, '124985');
assert.strictEqual(res1.record.vendorCode, 'V0002011');
assert.strictEqual(res1.record.vendorName, 'HỘ KINH DOANH LÀ RƯỢU VIỆT');
assert.strictEqual(res1.record.documentDate, '2026-12-13');
assert.strictEqual(res1.record.deliveryDate, '2026-12-13');
assert.strictEqual(res1.record.branchCode, 'DC02');
assert.strictEqual(res1.record.note, 'ANTSOMI');
assert.strictEqual(res1.record.buyerName, 'Nguyễn Hùng Tiến');
assert.strictEqual(res1.record.items.length, 1);
assert.strictEqual(res1.record.items[0].internalCode, 'I0025194');
assert.strictEqual(res1.record.items[0].barcode, '8938548214257');
assert.strictEqual(res1.record.items[0].itemName, 'Rượu xoài Laruvie 500 ml (chai)');
assert.strictEqual(res1.record.items[0].qtyOrdered, 35);
assert.strictEqual(res1.record.items[0].uom, 'Chai');
assert.strictEqual(res1.record.grandTotal, 5197500);
assert.strictEqual(res1.record.needsReview, false);
console.log('[PASS] 1. PO-124985 coordinate extraction & reconciliation passed with 0 discrepancies');

// Real coordinate tokens extracted from 124986 - JUST VIỆT - ANTSOMI.pdf (VAT rounding 77,073.92 -> 77,074)
const po124986Tokens: POParseTextToken[] = [
  { page: 1, y: 740, x: 402.0, text: 'Mã NCC:V0000344Tên NCC:CÔNG TY TNHH JUST VIET' },
  { page: 1, y: 717, x: 15.8, text: 'Số hiệu chứng từ: PO-124986' },
  { page: 1, y: 706, x: 15.8, text: 'Ngày chứng từ: 13/12/2026' },
  { page: 1, y: 706, x: 402.0, text: 'Ngày giao hàng: 16/12/2026' },
  { page: 1, y: 694, x: 15.8, text: 'Ghi chú: ANTSOMI' },
  { page: 1, y: 621, x: 193.9, text: 'STT Internal Code Barcode/PLU Mặt hàng Số lượng DVT' },
  { page: 1, y: 599, x: 19.1, text: '1 I0000862 8936191270019 Cà phê đen Just Việt 30 g 44.00 Hộp 21,896.00 0.00 21,896.00 8.00 963,424.00' },
  { page: 1, y: 582, x: 227.3, text: 'TỔNG CỘNG TRƯỚC THUẾ VAT' },
  { page: 1, y: 582, x: 518.9, text: '963,424.00' },
  { page: 1, y: 568, x: 227.3, text: 'CHIẾT KHẤU ĐƠN HÀNG 0.00 (%)' },
  { page: 1, y: 568, x: 539.1, text: '0.00' },
  { page: 1, y: 555, x: 227.3, text: 'TỔNG TIỀN SAU CHIẾT KHẤU' },
  { page: 1, y: 555, x: 521.2, text: '963,424.00' },
  { page: 1, y: 544, x: 229.0, text: 'TỔNG TIỀN THUẾ VAT' },
  { page: 1, y: 544, x: 525.6, text: '77,074.00' },
  { page: 1, y: 532, x: 228.0, text: 'TỔNG TIỀN HÀNG' },
  { page: 1, y: 532, x: 516.7, text: '1,040,498.00' },
];

const res2 = parsePOTextItems(po124986Tokens, '124986 - JUST VIỆT - ANTSOMI.pdf', 'hash_124986', 1);
assert.strictEqual(res2.record.poNumber, '124986');
assert.strictEqual(res2.record.vendorCode, 'V0000344');
assert.strictEqual(res2.record.vendorName, 'CÔNG TY TNHH JUST VIET');
assert.strictEqual(res2.record.deliveryDate, '2026-12-16');
assert.strictEqual(res2.record.items[0].qtyOrdered, 44);
assert.strictEqual(res2.record.items[0].uom, 'Hộp');
assert.strictEqual(res2.record.grandTotal, 1040498);
assert.strictEqual(res2.record.needsReview, false);
console.log('[PASS] 2. PO-124986 VAT rounding (±1 VND tolerance) passed cleanly');

// 3. Reconciliation catches real arithmetic discrepancy
const badRecord = { ...res2.record, grandTotal: 1050000 };
const reconBad = reconcilePurchaseOrder(badRecord);
assert.strictEqual(reconBad.needsReview, true);
assert.ok(reconBad.discrepancyNotes.length > 0);
console.log('[PASS] 3. Reconciliation Gate flags grandTotal discrepancy cleanly');

// 4. Date & Status state machine (Vietnam timezone safe, no UTC off-by-one)
assert.strictEqual(normalizeVietnameseDate('16/12/2026'), '2026-12-16');
assert.strictEqual(addDaysToISO('2026-12-21', -1), '2026-12-20');
assert.strictEqual(diffDaysISO('2026-12-16', '2026-12-21'), 5);
assert.strictEqual(computePOStatus({ status: 'scheduled', deliveryDate: '2026-12-21' }, '2026-12-21'), 'due_today');
assert.strictEqual(computePOStatus({ status: 'scheduled', deliveryDate: '2026-12-20' }, '2026-12-21'), 'overdue');
assert.strictEqual(computePOStatus({ status: 'scheduled', deliveryDate: '2026-12-22' }, '2026-12-21'), 'scheduled');
assert.strictEqual(computePOStatus({ status: 'received', deliveryDate: '2026-12-10' }, '2026-12-21'), 'received');
assert.strictEqual(computePOStatus({ status: 'partially_received', deliveryDate: '2026-12-10' }, '2026-12-21'), 'partially_received');
assert.strictEqual(parseMoneyNumber('1,040,498.00'), 1040498);
assert.strictEqual(parseMoneyNumber('36.900.000'), 36900000);
assert.strictEqual(stripPOPrefix('PO-124442'), '124442');
assert.strictEqual(stripPOPrefix('po_998877'), '998877');
assert.strictEqual(stripPOPrefix('#PO-125816'), '125816');
assert.strictEqual(stripPOPrefix('PO 125855'), '125855');
assert.strictEqual(stripPOPrefix('PO125851'), '125851');
assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(getVietnamTodayISO()));
console.log('[PASS] 4. Date, Money, stripPOPrefix & PO Status state machine verified');

// 5. Adjacent-row Y-shifted total & zero-total reconciliation guard
const shiftedTokens: POParseTextToken[] = [
  { page: 1, y: 740, x: 402.0, text: 'Mã NCC:V0001332Tên NCC:HỢP TÁC XÃ THƯƠNG MẠI QUẬN 3 (UNILEVER)' },
  { page: 1, y: 717, x: 15.8, text: 'Số hiệu chứng từ: PO-124442' },
  { page: 1, y: 706, x: 15.8, text: 'Ngày chứng từ: 09/12/2026' },
  { page: 1, y: 706, x: 402.0, text: 'Ngày giao hàng: 15/12/2026' },
  { page: 1, y: 621, x: 193.9, text: 'STT Internal Code Barcode/PLU Mặt hàng Số lượng DVT' },
  { page: 1, y: 599, x: 19.1, text: '1 I0029304 8935001712345 Kẹo nhai trái cây hỗn hợp Mentos 105,3 g 1,476.00 Hộp 25,000.00 0.00 25,000.00 8.00 36,900,000.00' },
  // Simulate Crystal Reports bold-font baseline shift (> 4.5pt between label and amount)
  { page: 1, y: 540, x: 228.0, text: 'TỔNG TIỀN HÀNG' },
  { page: 1, y: 532, x: 516.7, text: '39,852,000.00' },
];
const resShifted = parsePOTextItems(shiftedTokens, '124442.pdf', 'hash_124442', 1);
assert.strictEqual(resShifted.record.poNumber, '124442');
assert.strictEqual(resShifted.record.grandTotal, 39852000);
const zeroCheck = reconcilePurchaseOrder({ ...resShifted.record, grandTotal: 0 });
assert.strictEqual(zeroCheck.needsReview, true);
console.log('[PASS] 5. Adjacent-row total recovery & zero-total reconciliation guard verified');
