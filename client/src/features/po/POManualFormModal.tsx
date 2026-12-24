import React, { useEffect, useState } from 'react';
import { SFPlus, SFTrash, SFCheckmarkCircleFill } from 'sf-symbols-lib';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { CloseButton } from '@/components/ui/close-button';
import { Button } from '@/components/ui/button';
import { PurchaseOrderItem, PurchaseOrderRecord } from '@/types/po';
import toast from 'react-hot-toast';

interface POManualFormModalProps {
  isOpen: boolean;
  editingOrder?: PurchaseOrderRecord | null;
  onClose: () => void;
  onSubmit: (payload: {
    poNumber: string;
    vendorName: string;
    vendorCode?: string;
    branchCode?: string;
    branchAddress?: string;
    documentDate?: string;
    deliveryDate: string;
    grandTotal: number;
    items: PurchaseOrderItem[];
    trackingNote?: string;
  }) => Promise<void>;
}

interface DraftItemRow {
  id: string;
  internalCode: string;
  itemName: string;
  uom: string;
  qtyOrdered: string;
  unitPriceBeforeVat: string;
}

const createEmptyRow = (): DraftItemRow => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  internalCode: '',
  itemName: '',
  uom: 'Thùng',
  qtyOrdered: '1',
  unitPriceBeforeVat: '0',
});

export const POManualFormModal: React.FC<POManualFormModalProps> = ({
  isOpen,
  editingOrder,
  onClose,
  onSubmit,
}) => {
  const [poNumber, setPoNumber] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [storeCode, setStoreCode] = useState('');
  const [orderDate, setOrderDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [deliveryDate, setDeliveryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [manualTotal, setManualTotal] = useState('');
  const [trackingNote, setTrackingNote] = useState('');
  const [rows, setRows] = useState<DraftItemRow[]>([createEmptyRow()]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingOrder) {
      setPoNumber(editingOrder.poNumber || '');
      setVendorName(editingOrder.vendorName || '');
      setStoreCode(editingOrder.branchCode || '');
      setOrderDate(editingOrder.documentDate || new Date().toISOString().slice(0, 10));
      setDeliveryDate(editingOrder.deliveryDate || new Date().toISOString().slice(0, 10));
      setManualTotal(editingOrder.grandTotal > 0 ? String(editingOrder.grandTotal) : '');
      setTrackingNote(editingOrder.trackingNote || '');
      setRows(
        editingOrder.items.length > 0
          ? editingOrder.items.map((it, idx) => ({
              id: `edit-${idx}-${it.internalCode || idx}`,
              internalCode: it.internalCode || '',
              itemName: it.itemName || '',
              uom: it.uom || 'Cái',
              qtyOrdered: String(it.qtyOrdered || 1),
              unitPriceBeforeVat: String(it.unitPriceBeforeVat || 0),
            }))
          : [createEmptyRow()]
      );
    } else {
      const today = new Date().toISOString().slice(0, 10);
      setPoNumber('');
      setVendorName('');
      setStoreCode('');
      setOrderDate(today);
      setDeliveryDate(today);
      setManualTotal('');
      setTrackingNote('');
      setRows([createEmptyRow()]);
    }
  }, [isOpen, editingOrder]);

  const computedItemsTotal = rows.reduce((sum, row) => {
    const qty = Number(row.qtyOrdered) || 0;
    const price = Number(row.unitPriceBeforeVat) || 0;
    return sum + Math.round(qty * price);
  }, 0);

  const handleRowChange = (id: string, field: keyof DraftItemRow, value: string) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const handleAddRow = () => {
    setRows((prev) => [...prev, createEmptyRow()]);
  };

  const handleRemoveRow = (id: string) => {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPo = poNumber.trim();
    const cleanVendor = vendorName.trim();
    if (!cleanPo) {
      toast.error('Vui lòng nhập số PO');
      return;
    }
    if (!cleanVendor) {
      toast.error('Vui lòng nhập tên nhà cung cấp');
      return;
    }
    if (!deliveryDate) {
      toast.error('Vui lòng chọn ngày giao hàng');
      return;
    }

    const items: PurchaseOrderItem[] = rows
      .filter((r) => r.itemName.trim() || r.internalCode.trim())
      .map((r, idx) => {
        const qtyOrdered = Math.max(0, Number(r.qtyOrdered) || 0);
        const unitPriceBeforeVat = Math.max(0, Number(r.unitPriceBeforeVat) || 0);
        const lineTotalBeforeVat = Math.round(qtyOrdered * unitPriceBeforeVat);
        return {
          lineNo: idx + 1,
          internalCode: r.internalCode.trim(),
          barcode: '',
          itemName: r.itemName.trim() || r.internalCode.trim(),
          qtyOrdered: qtyOrdered || 1,
          qtyReceived: editingOrder?.items[idx]?.qtyReceived ?? null,
          uom: r.uom.trim() || 'Cái',
          unitPriceBeforeVat,
          discountPct: 0,
          unitPriceAfterDiscount: unitPriceBeforeVat,
          vatPct: 0,
          lineTotalBeforeVat,
        };
      });

    const parsedManualTotal = Number(manualTotal.replace(/[^\d.-]/g, '')) || 0;
    const grandTotal = parsedManualTotal > 0 ? parsedManualTotal : computedItemsTotal;

    try {
      setSaving(true);
      await onSubmit({
        poNumber: cleanPo,
        vendorName: cleanVendor,
        branchCode: storeCode.trim(),
        documentDate: orderDate,
        deliveryDate,
        grandTotal,
        items,
        trackingNote: trackingNote.trim(),
      });
      onClose();
    } catch (err: any) {
      toast.error(err?.message || 'Không thể lưu đơn PO');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={() => {
        if (!saving) onClose();
      }}
      closeOnEsc={!saving}
      closeOnBackdropClick={!saving}
      zIndex={10025}
      title={editingOrder ? `Chỉnh sửa PO ${editingOrder.poNumber}` : 'Tạo đơn PO thủ công'}
      overlayClassName="p-3 sm:p-5"
      contentClassName="relative bg-[#f5f5f7] dark:bg-[#1c1c1e] rounded-[24px] max-w-[740px] w-full shadow-fm-modal border border-black/[0.08] dark:border-white/[0.12] flex flex-col max-h-[90dvh] overflow-hidden"
    >
      <div className="flex items-center justify-between px-5 sm:px-6 pt-5 pb-4 bg-white dark:bg-[#1c1c1e] border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
        <div>
          <h2 className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight">
            {editingOrder ? 'Chỉnh sửa đơn đặt hàng PO' : 'Tạo đơn PO thủ công'}
          </h2>
          <p className="text-[12.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
            Nhập trực tiếp thông tin đơn hàng và danh sách mặt hàng SKU
          </p>
        </div>
        <CloseButton onClick={onClose} size="md" />
      </div>

      <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0">
        <div className="px-5 sm:px-6 py-4 overflow-y-auto flex-1 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1">
                Số PO *
              </label>
              <input
                type="text"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                placeholder="VD: 241201"
                required
                className="w-full h-9 px-3 rounded-[10px] bg-white dark:bg-[#2c2c2e] border border-black/12 dark:border-white/15 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] focus:outline-none focus:ring-2 focus:ring-[#0071e3]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1">
                Nhà cung cấp *
              </label>
              <input
                type="text"
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder="VD: Công ty TNHH Thực phẩm ABC"
                required
                className="w-full h-9 px-3 rounded-[10px] bg-white dark:bg-[#2c2c2e] border border-black/12 dark:border-white/15 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] focus:outline-none focus:ring-2 focus:ring-[#0071e3]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1">
                Mã cửa hàng / Kho nhận
              </label>
              <input
                type="text"
                value={storeCode}
                onChange={(e) => setStoreCode(e.target.value)}
                placeholder="VD: CH01"
                className="w-full h-9 px-3 rounded-[10px] bg-white dark:bg-[#2c2c2e] border border-black/12 dark:border-white/15 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] focus:outline-none focus:ring-2 focus:ring-[#0071e3]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1">
                Tổng giá trị đơn (VNĐ)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={manualTotal}
                onChange={(e) => setManualTotal(e.target.value)}
                placeholder={computedItemsTotal > 0 ? String(computedItemsTotal) : 'Tự tính theo danh sách SKU'}
                className="w-full h-9 px-3 rounded-[10px] bg-white dark:bg-[#2c2c2e] border border-black/12 dark:border-white/15 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0071e3]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1">
                Ngày đặt hàng
              </label>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="w-full h-9 px-3 rounded-[10px] bg-white dark:bg-[#2c2c2e] border border-black/12 dark:border-white/15 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] focus:outline-none focus:ring-2 focus:ring-[#0071e3]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1">
                Ngày giao dự kiến *
              </label>
              <input
                type="date"
                value={deliveryDate}
                onChange={(e) => setDeliveryDate(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-[10px] bg-white dark:bg-[#2c2c2e] border border-black/12 dark:border-white/15 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] focus:outline-none focus:ring-2 focus:ring-[#0071e3]"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Danh sách mặt hàng ({rows.length})
              </span>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[12px] font-semibold bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64d2ff] hover:bg-[#0071e3] hover:text-white transition-colors cursor-pointer"
              >
                <SFPlus size={11} />
                Thêm dòng SKU
              </button>
            </div>

            <div className="space-y-2">
              {rows.map((row, idx) => (
                <div
                  key={row.id}
                  className="grid grid-cols-12 gap-2 p-2.5 rounded-[12px] bg-white dark:bg-[#242426] border border-black/[0.06] dark:border-white/[0.08] items-center"
                >
                  <input
                    type="text"
                    value={row.internalCode}
                    onChange={(e) => handleRowChange(row.id, 'internalCode', e.target.value)}
                    placeholder={`Mã #${idx + 1}`}
                    aria-label={`Mã SKU dòng ${idx + 1}`}
                    className="col-span-3 h-8 px-2.5 rounded-[8px] bg-[#f5f5f7] dark:bg-[#1c1c1e] text-[12px] text-[#1d1d1f] dark:text-[#f5f5f7] focus:outline-none focus:ring-1 focus:ring-[#0071e3]"
                  />
                  <input
                    type="text"
                    value={row.itemName}
                    onChange={(e) => handleRowChange(row.id, 'itemName', e.target.value)}
                    placeholder="Tên mặt hàng"
                    aria-label={`Tên mặt hàng dòng ${idx + 1}`}
                    className="col-span-4 h-8 px-2.5 rounded-[8px] bg-[#f5f5f7] dark:bg-[#1c1c1e] text-[12px] text-[#1d1d1f] dark:text-[#f5f5f7] focus:outline-none focus:ring-1 focus:ring-[#0071e3]"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={row.qtyOrdered}
                    onChange={(e) => handleRowChange(row.id, 'qtyOrdered', e.target.value)}
                    placeholder="SL"
                    aria-label={`Số lượng dòng ${idx + 1}`}
                    className="col-span-2 h-8 px-2 rounded-[8px] bg-[#f5f5f7] dark:bg-[#1c1c1e] text-[12px] text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums focus:outline-none focus:ring-1 focus:ring-[#0071e3]"
                  />
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={row.unitPriceBeforeVat}
                    onChange={(e) => handleRowChange(row.id, 'unitPriceBeforeVat', e.target.value)}
                    placeholder="Đơn giá"
                    aria-label={`Đơn giá dòng ${idx + 1}`}
                    className="col-span-2 h-8 px-2 rounded-[8px] bg-[#f5f5f7] dark:bg-[#1c1c1e] text-[12px] text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums focus:outline-none focus:ring-1 focus:ring-[#0071e3]"
                  />
                  <div className="col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(row.id)}
                      disabled={rows.length <= 1}
                      aria-label={`Xóa dòng ${idx + 1}`}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[#6e6e73] hover:text-rose-600 hover:bg-rose-500/10 disabled:opacity-30 cursor-pointer"
                    >
                      <SFTrash size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1">
              Ghi chú theo dõi giao hàng
            </label>
            <textarea
              rows={2}
              value={trackingNote}
              onChange={(e) => setTrackingNote(e.target.value)}
              placeholder="Ghi chú khung giờ giao, người liên hệ hoặc lưu ý đặc biệt..."
              className="w-full p-2.5 rounded-[10px] bg-white dark:bg-[#2c2c2e] border border-black/12 dark:border-white/15 text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] focus:outline-none focus:ring-2 focus:ring-[#0071e3] resize-none"
            />
          </div>
        </div>

        <div className="px-5 sm:px-6 py-3.5 bg-white dark:bg-[#1c1c1e] border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[12px] text-[#6e6e73] dark:text-[#98989f] tabular-nums">
            Tạm tính SKU: <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">{computedItemsTotal.toLocaleString('vi-VN')} đ</strong>
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="glass" size="sm" onClick={onClose} disabled={saving}>
              Hủy
            </Button>
            <Button type="submit" variant="glassProminent" size="sm" loading={saving} icon={<SFCheckmarkCircleFill size={14} />}>
              {editingOrder ? 'Lưu thay đổi' : 'Tạo đơn PO'}
            </Button>
          </div>
        </div>
      </form>
    </AppleLiquidDialog>
  );
};
