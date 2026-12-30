import type { PurchaseOrderItem } from '@/types/po';

export interface DraftItemRow {
  id: string;
  internalCode: string;
  itemName: string;
  uom: string;
  qtyOrdered: string;
  unitPriceBeforeVat: string;
  /** Immutable source line: identity survives list insertion, removal and reorder. */
  original?: PurchaseOrderItem;
}

export function draftFromPOItem(item: PurchaseOrderItem, index: number): DraftItemRow {
  return {
    id: `edit-${index}-${item.lineNo}`,
    original: { ...item },
    internalCode: item.internalCode || '',
    itemName: item.itemName || '',
    uom: item.uom || '',
    qtyOrdered: String(item.qtyOrdered),
    unitPriceBeforeVat: String(item.unitPriceBeforeVat),
  };
}

export function buildManualPOItems(rows: DraftItemRow[]): PurchaseOrderItem[] {
  let nextLineNo = Math.max(0, ...rows.map((row) => row.original?.lineNo || 0)) + 1;
  return rows
    .filter((row) => Boolean(row.original || row.itemName.trim() || row.internalCode.trim()))
    .map((row, idx) => {
      const qtyOrdered = Number(row.qtyOrdered);
      const unitPriceBeforeVat = Number(row.unitPriceBeforeVat);
      if (!row.qtyOrdered.trim() || !Number.isFinite(qtyOrdered) || qtyOrdered <= 0) {
        throw new Error(`Dòng ${idx + 1}: số lượng phải lớn hơn 0.`);
      }
      if (!row.unitPriceBeforeVat.trim() || !Number.isFinite(unitPriceBeforeVat) || unitPriceBeforeVat < 0) {
        throw new Error(`Dòng ${idx + 1}: đơn giá không hợp lệ.`);
      }
      const original = row.original;
      const internalCode = row.internalCode.trim();
      const itemName = row.itemName.trim() || internalCode;
      if (original && !itemName) throw new Error(`Dòng ${idx + 1}: thiếu tên hoặc mã mặt hàng.`);
      const sameSku = Boolean(original && internalCode === original.internalCode &&
        (Boolean(internalCode) || itemName === original.itemName));
      if (original && !sameSku && (original.qtyReceived ?? 0) > 0) {
        throw new Error(`Dòng ${idx + 1}: không thể đổi mã mặt hàng đã có số lượng nhận.`);
      }
      const discountPct = original && sameSku ? original.discountPct : 0;
      const samePrice = Boolean(original && sameSku && unitPriceBeforeVat === original.unitPriceBeforeVat);
      const unitPriceAfterDiscount = original && samePrice
        ? original.unitPriceAfterDiscount
        : unitPriceBeforeVat * (1 - discountPct / 100);
      const lineTotalBeforeVat = original && samePrice && qtyOrdered === original.qtyOrdered
        ? original.lineTotalBeforeVat
        : Math.round(qtyOrdered * unitPriceAfterDiscount);
      return {
        lineNo: original?.lineNo ?? nextLineNo++,
        internalCode,
        itemName,
        barcode: original && sameSku ? original.barcode : '',
        qtyOrdered,
        qtyReceived: original && sameSku ? original.qtyReceived : null,
        uom: row.uom.trim() || 'Cái',
        unitPriceBeforeVat,
        discountPct,
        unitPriceAfterDiscount,
        vatPct: original && sameSku ? original.vatPct : 0,
        lineTotalBeforeVat,
        ...(original && sameSku && original.expiryDate ? { expiryDate: original.expiryDate } : {}),
      };
    });
}

export function draftManualSubtotal(rows: DraftItemRow[]): number {
  try {
    return buildManualPOItems(rows).reduce((total, item) => total + item.lineTotalBeforeVat, 0);
  } catch {
    return 0;
  }
}
