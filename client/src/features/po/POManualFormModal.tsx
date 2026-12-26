import React, { useEffect, useState } from 'react';
import { SFPlus, SFTrash, SFCheckmarkCircleFill, SFShippingboxFill } from 'sf-symbols-lib';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { AppleDatePicker } from '@/components/ui/AppleDatePicker';
import { AppleListbox } from '@/components/ui/AppleListbox';
import { CloseButton } from '@/components/ui/close-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { zIndexTokens } from '@/lib/designTokens';
import type { POProjectFolder, PurchaseOrderItem, PurchaseOrderRecord } from '@/types/po';
import toast from 'react-hot-toast';

interface POManualFormModalProps {
  isOpen: boolean;
  editingOrder?: PurchaseOrderRecord | null;
  folders?: POProjectFolder[];
  defaultFolderId?: string | null;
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
    folderId?: string | null;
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

const SKU_INPUT_CLASS =
  'w-full h-9 px-2.5 rounded-[10px] border border-[rgba(15,23,42,0.10)] dark:border-white/12 bg-[var(--fm-surface-input)] hover:border-[rgba(15,23,42,0.20)] dark:hover:border-white/25 focus:bg-[var(--fm-surface-input-focus)] focus:border-[#0071e3] dark:focus:border-[#2997ff] focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#2997ff]/35 focus:outline-none text-[16px] sm:text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] transition-[background-color,border-color] duration-hover ease-spring';

const SKU_NUMBER_INPUT_CLASS = `${SKU_INPUT_CLASS} tabular-nums text-right [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`;

export const POManualFormModal: React.FC<POManualFormModalProps> = ({
  isOpen,
  editingOrder,
  folders = [],
  defaultFolderId = null,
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
  const [folderId, setFolderId] = useState<string>('__none__');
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
      setFolderId(editingOrder.folderId || '__none__');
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
      setFolderId(defaultFolderId || '__none__');
      setRows([createEmptyRow()]);
    }
  }, [isOpen, editingOrder, defaultFolderId]);

  const computedItemsTotal = rows.reduce((sum, row) => {
    const qty = Number(row.qtyOrdered) || 0;
    const price = Number(row.unitPriceBeforeVat) || 0;
    return sum + Math.round(qty * price);
  }, 0);

  const parsedManualTotal = Number(manualTotal.replace(/[^\d.-]/g, '')) || 0;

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
      toast.error('Vui lòng chọn ngày giao dự kiến');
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
        folderId: folderId === '__none__' ? null : folderId,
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
      zIndex={zIndexTokens.modalNested}
      title={editingOrder ? `Chỉnh sửa PO ${editingOrder.poNumber}` : 'Tạo đơn PO thủ công'}
      overlayClassName="p-3 sm:p-5"
      contentClassName="relative bg-[#f5f5f7] dark:bg-[#1c1c1e] rounded-[24px] max-w-[780px] w-full shadow-fm-modal border border-black/[0.08] dark:border-white/[0.12] flex flex-col max-h-[90dvh] overflow-hidden"
    >
      {/* Unified Apple HIG Header with Icon Badge */}
      <div className="flex items-center justify-between px-5 sm:px-6 pt-5 pb-4 bg-white dark:bg-[#1c1c1e] border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-[13px] bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64d2ff] flex items-center justify-center shrink-0">
            <SFShippingboxFill size={19} />
          </div>
          <div className="min-w-0">
            <h2 className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.02em] leading-snug">
              {editingOrder ? 'Chỉnh sửa đơn đặt hàng PO' : 'Tạo đơn PO thủ công'}
            </h2>
            <p className="text-[12.5px] text-[#6e6e73] dark:text-[#98989f] truncate">
              Nhập trực tiếp thông tin đơn hàng và danh sách mặt hàng SKU
            </p>
          </div>
        </div>
        <CloseButton onClick={onClose} size="md" />
      </div>

      <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0">
        <div className="px-5 sm:px-6 py-4 overflow-y-auto apple-thin-scrollbar flex-1 space-y-4">
          {/* Section 1: Grouped Inset Order Information */}
          <section className="rounded-[18px] bg-white dark:bg-[#242426] border border-black/[0.06] dark:border-white/[0.08] p-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="po-manual-number"
                  className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5"
                >
                  Số PO <span className="text-[#d70015] dark:text-[#ff6961] font-bold">*</span>
                </label>
                <Input
                  id="po-manual-number"
                  type="text"
                  value={poNumber}
                  onChange={(e) => setPoNumber(e.target.value)}
                  placeholder="VD: 241201"
                  required
                  className="py-2 px-3 h-9 font-medium tabular-nums"
                />
              </div>

              <div>
                <label
                  htmlFor="po-manual-vendor"
                  className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5"
                >
                  Nhà cung cấp <span className="text-[#d70015] dark:text-[#ff6961] font-bold">*</span>
                </label>
                <Input
                  id="po-manual-vendor"
                  type="text"
                  value={vendorName}
                  onChange={(e) => setVendorName(e.target.value)}
                  placeholder="VD: Công ty TNHH Thực phẩm ABC"
                  required
                  className="py-2 px-3 h-9"
                />
              </div>

              <div>
                <label
                  htmlFor="po-manual-store"
                  className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5"
                >
                  Mã cửa hàng / Kho nhận
                </label>
                <Input
                  id="po-manual-store"
                  type="text"
                  value={storeCode}
                  onChange={(e) => setStoreCode(e.target.value)}
                  placeholder="VD: CH01"
                  className="py-2 px-3 h-9"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="po-manual-total"
                    className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight"
                  >
                    Tổng giá trị đơn (VNĐ)
                  </label>
                  {parsedManualTotal > 0 && (
                    <span className="text-[11px] font-medium text-[#6e6e73] dark:text-[#98989f] tabular-nums">
                      {parsedManualTotal.toLocaleString('vi-VN')} đ
                    </span>
                  )}
                </div>
                <Input
                  id="po-manual-total"
                  type="number"
                  min="0"
                  step="1"
                  value={manualTotal}
                  onChange={(e) => setManualTotal(e.target.value)}
                  placeholder={computedItemsTotal > 0 ? String(computedItemsTotal) : 'Tự tính theo danh sách SKU'}
                  className="py-2 px-3 h-9 tabular-nums"
                />
              </div>

              <div>
                <span className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
                  Ngày đặt hàng
                </span>
                <AppleDatePicker
                  value={orderDate}
                  onChange={setOrderDate}
                  placeholder="Chọn ngày đặt hàng"
                  ariaLabel="Chọn ngày đặt hàng"
                />
              </div>

              <div>
                <span className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
                  Ngày giao dự kiến <span className="text-[#d70015] dark:text-[#ff6961] font-bold">*</span>
                </span>
                <AppleDatePicker
                  value={deliveryDate}
                  onChange={setDeliveryDate}
                  placeholder="Chọn ngày giao dự kiến"
                  ariaLabel="Chọn ngày giao dự kiến"
                />
              </div>
            </div>

            {folders.length > 0 && (
              <div>
                <span className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5">
                  Thư mục dự án
                </span>
                <AppleListbox
                  value={folderId}
                  onChange={setFolderId}
                  options={[
                    { value: '__none__', label: 'Chưa phân loại' },
                    ...folders.map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  placeholder="Chưa phân loại"
                />
              </div>
            )}
          </section>

          {/* Section 2: Grouped Inset SKU Table */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-2">
                <h3 className="text-[13px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight">
                  Danh sách mặt hàng
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-black/[0.06] dark:bg-white/[0.1] text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums">
                  {rows.length}
                </span>
              </div>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64d2ff] hover:bg-[#0071e3] dark:hover:bg-[#0a84ff] hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-150 ease-spring cursor-pointer"
              >
                <SFPlus size={11} />
                <span>Thêm dòng SKU</span>
              </button>
            </div>

            <div className="rounded-[18px] bg-white dark:bg-[#242426] border border-black/[0.06] dark:border-white/[0.08] overflow-hidden">
              <table className="w-full border-collapse block sm:table">
                <thead className="hidden sm:table-header-group">
                  <tr className="bg-[var(--fm-surface-table-head)] border-b border-[var(--fm-border-table-head)]">
                    <th className="w-[124px] py-2.5 pl-3.5 pr-2 text-left text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
                      Mã SKU
                    </th>
                    <th className="py-2.5 px-2 text-left text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                      Tên mặt hàng
                    </th>
                    <th className="w-[84px] py-2.5 px-2 text-left text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
                      ĐVT
                    </th>
                    <th className="w-[76px] py-2.5 px-2 text-right text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
                      SL
                    </th>
                    <th className="w-[116px] py-2.5 px-2 text-right text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
                      Đơn giá (đ)
                    </th>
                    <th className="w-[46px] py-2.5 pl-1 pr-3 text-center text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                      <span className="sr-only">Xóa</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="block sm:table-row-group divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {rows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className="grid grid-cols-2 sm:table-row gap-2.5 p-3 sm:p-0 transition-colors duration-hover ease-spring hover:bg-black/[0.015] dark:hover:bg-white/[0.025]"
                    >
                      <td className="block sm:table-cell sm:py-2.5 sm:pl-3.5 sm:pr-2 align-middle">
                        <label
                          htmlFor={`po-sku-code-${row.id}`}
                          className="block sm:hidden text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1"
                        >
                          Mã SKU
                        </label>
                        <input
                          id={`po-sku-code-${row.id}`}
                          type="text"
                          value={row.internalCode}
                          onChange={(e) => handleRowChange(row.id, 'internalCode', e.target.value)}
                          placeholder={`Mã #${idx + 1}`}
                          aria-label={`Mã SKU dòng ${idx + 1}`}
                          className={`${SKU_INPUT_CLASS} tabular-nums`}
                        />
                      </td>
                      <td className="col-span-2 sm:col-span-1 block sm:table-cell sm:py-2.5 sm:px-2 align-middle">
                        <label
                          htmlFor={`po-sku-name-${row.id}`}
                          className="block sm:hidden text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1"
                        >
                          Tên mặt hàng
                        </label>
                        <input
                          id={`po-sku-name-${row.id}`}
                          type="text"
                          value={row.itemName}
                          onChange={(e) => handleRowChange(row.id, 'itemName', e.target.value)}
                          placeholder="Tên mặt hàng"
                          aria-label={`Tên mặt hàng dòng ${idx + 1}`}
                          className={SKU_INPUT_CLASS}
                        />
                      </td>
                      <td className="block sm:table-cell sm:py-2.5 sm:px-2 align-middle">
                        <label
                          htmlFor={`po-sku-uom-${row.id}`}
                          className="block sm:hidden text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1"
                        >
                          ĐVT
                        </label>
                        <input
                          id={`po-sku-uom-${row.id}`}
                          type="text"
                          value={row.uom}
                          onChange={(e) => handleRowChange(row.id, 'uom', e.target.value)}
                          placeholder="ĐVT"
                          aria-label={`Đơn vị tính dòng ${idx + 1}`}
                          className={SKU_INPUT_CLASS}
                        />
                      </td>
                      <td className="block sm:table-cell sm:py-2.5 sm:px-2 align-middle">
                        <label
                          htmlFor={`po-sku-qty-${row.id}`}
                          className="block sm:hidden text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1"
                        >
                          SL
                        </label>
                        <input
                          id={`po-sku-qty-${row.id}`}
                          type="number"
                          min="0"
                          step="any"
                          value={row.qtyOrdered}
                          onChange={(e) => handleRowChange(row.id, 'qtyOrdered', e.target.value)}
                          placeholder="0"
                          aria-label={`Số lượng dòng ${idx + 1}`}
                          className={SKU_NUMBER_INPUT_CLASS}
                        />
                      </td>
                      <td className="block sm:table-cell sm:py-2.5 sm:px-2 align-middle">
                        <label
                          htmlFor={`po-sku-price-${row.id}`}
                          className="block sm:hidden text-[11px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1"
                        >
                          Đơn giá (đ)
                        </label>
                        <input
                          id={`po-sku-price-${row.id}`}
                          type="number"
                          min="0"
                          step="1"
                          value={row.unitPriceBeforeVat}
                          onChange={(e) => handleRowChange(row.id, 'unitPriceBeforeVat', e.target.value)}
                          placeholder="0"
                          aria-label={`Đơn giá dòng ${idx + 1}`}
                          className={SKU_NUMBER_INPUT_CLASS}
                        />
                      </td>
                      <td className="flex sm:table-cell items-end justify-end sm:py-2.5 sm:pl-1 sm:pr-3 align-middle">
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(row.id)}
                          disabled={rows.length <= 1}
                          aria-label={`Xóa dòng ${idx + 1}`}
                          title={rows.length <= 1 ? 'Cần giữ ít nhất 1 dòng SKU' : 'Xóa dòng SKU này'}
                          className="w-8 h-8 sm:mx-auto rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#98989f] hover:text-[#d70015] dark:hover:text-[#ff6961] hover:bg-rose-500/10 active:scale-90 transition-[background-color,color,transform] duration-hover ease-spring disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <SFTrash size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 3: Delivery Tracking Notes */}
          <section className="rounded-[18px] bg-white dark:bg-[#242426] border border-black/[0.06] dark:border-white/[0.08] p-4">
            <label
              htmlFor="po-manual-note"
              className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight mb-1.5"
            >
              Ghi chú theo dõi giao hàng
            </label>
            <textarea
              id="po-manual-note"
              rows={2}
              value={trackingNote}
              onChange={(e) => setTrackingNote(e.target.value)}
              placeholder="Ghi chú khung giờ giao, người liên hệ hoặc lưu ý đặc biệt..."
              className="w-full p-3 rounded-[12px] bg-[#f5f5f7] dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.1] hover:border-black/[0.18] dark:hover:border-white/[0.2] focus:bg-white dark:focus:bg-[#1c1c1e] focus:border-[#0071e3] dark:focus:border-[#2997ff] focus:ring-2 focus:ring-[#0071e3]/25 dark:focus:ring-[#2997ff]/25 focus:outline-none text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] transition-[background-color,border-color] duration-150 resize-none"
            />
          </section>
        </div>

        {/* Unified Apple HIG Footer */}
        <div className="px-5 sm:px-6 py-3.5 bg-white dark:bg-[#1c1c1e] border-t border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 text-[12.5px] text-[#6e6e73] dark:text-[#98989f] tabular-nums">
            <span>
              Tạm tính SKU:{' '}
              <strong className="text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold">
                {computedItemsTotal.toLocaleString('vi-VN')} đ
              </strong>
            </span>
            {computedItemsTotal > 0 && parsedManualTotal > 0 && parsedManualTotal !== computedItemsTotal && (
              <button
                type="button"
                onClick={() => setManualTotal(String(computedItemsTotal))}
                className="text-[11.5px] font-semibold text-[#0066cc] dark:text-[#4da6ff] hover:underline cursor-pointer"
              >
                Dùng tạm tính
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="glass" size="sm" onClick={onClose} disabled={saving}>
              Hủy
            </Button>
            <Button
              type="submit"
              variant="glassProminent"
              size="sm"
              loading={saving}
              icon={<SFCheckmarkCircleFill size={14} />}
            >
              {editingOrder ? 'Lưu thay đổi' : 'Tạo đơn PO'}
            </Button>
          </div>
        </div>
      </form>
    </AppleLiquidDialog>
  );
};
