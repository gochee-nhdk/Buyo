import type { POTrackingStatus, PurchaseOrderItem, PurchaseOrderRecord } from '@/types/po';

function skuKey(item: PurchaseOrderItem): string {
  const code = (item.internalCode || '').trim().toUpperCase();
  const barcode = (item.barcode || '').trim();
  return code ? `SKU:${code}` : barcode ? `BAR:${barcode}` : `NAME:${(item.itemName || '').trim().toLowerCase()}`;
}

/** Never transfer quantities to a different SKU or erase receipts during a revised import. */
export function carryPOReceipts(
  previous: PurchaseOrderRecord,
  revisedItems: PurchaseOrderItem[]
): { items: PurchaseOrderItem[]; status: POTrackingStatus; receivedAt: string | null } {
  const byKey = new Map<string, PurchaseOrderItem[]>();
  for (const item of revisedItems) {
    const key = skuKey(item);
    const matches = byKey.get(key) ?? [];
    matches.push(item);
    byKey.set(key, matches);
  }
  const receipts = new Map<PurchaseOrderItem, number>();
  const used = new Set<PurchaseOrderItem>();
  const previousKeys = new Map<string, number>();
  for (const item of previous.items) {
    const key = skuKey(item);
    previousKeys.set(key, (previousKeys.get(key) || 0) + 1);
  }
  for (const item of previous.items) {
    const quantity = item.qtyReceived ?? (previous.status === 'received' ? item.qtyOrdered : 0);
    if (!(quantity > 0)) continue;
    const key = skuKey(item);
    const candidates = (byKey.get(key) || []).filter((candidate) => !used.has(candidate));
    // A changed line number is safe only for a unique SKU; repeated SKUs need the stable line number.
    const exactLine = candidates.find((candidate) => candidate.lineNo === item.lineNo);
    const matched = exactLine || (candidates.length === 1 && previousKeys.get(key) === 1 ? candidates[0] : undefined);
    if (!matched) {
      throw new Error('Bản PO mới không xác định được dòng hàng đã nhận; dữ liệu giao nhận cũ được giữ nguyên. Vui lòng kiểm tra chứng từ.');
    }
    used.add(matched);
    receipts.set(matched, quantity);
  }
  const items = revisedItems.map((item) => ({ ...item, qtyReceived: receipts.get(item) ?? null }));
  const allFull = items.length > 0 && items.every((item) => (item.qtyReceived ?? 0) >= item.qtyOrdered);
  const anyReceived = items.some((item) => (item.qtyReceived ?? 0) > 0);
  const status = previous.status === 'cancelled' ? 'cancelled' : allFull ? 'received' : anyReceived ? 'partially_received' : 'scheduled';
  return {
    items,
    status,
    receivedAt: status === 'received' ? previous.receivedAt || new Date().toISOString() : status === 'cancelled' ? previous.receivedAt ?? null : null,
  };
}
