import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  SFArchivebox,
  SFArrowClockwise,
  SFCalendar,
  SFCheckmark,
  SFCheckmarkCircleFill,
  SFClock,
  SFExclamationmarkTriangleFill,
  SFEye,
  SFFolderFill,
  SFPencil,
  SFShippingboxFill,
  SFTrash,
  SFXmark,
  ZaloLogo,
} from '@/components/ui/AppleIcon';
import { AIProviderLogo } from '@/components/ui/AIProviderLogo';
import { AppleDatePicker } from '@/components/ui/AppleDatePicker';
import { AppleListbox } from '@/components/ui/AppleListbox';
import { CloseButton } from '@/components/ui/close-button';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { useDialogA11y } from '@/hooks/useDialogA11y';
import { motionTokens } from '@/lib/motion';
import { openOrDownloadBlobFile } from '@/lib/platform';
import { cn } from '@/lib/utils';
import type { POComputedStatus, PurchaseOrderRecord } from '@/types/po';
import {
  addDaysToISO,
  computePOStatus,
  formatISODateVi,
  getVietnamTodayISO,
  stripPOPrefix,
} from '@/services/poParser';
import { formatBranchDisplay, poService } from '@/services/poService';
import { usePOStore } from '@/stores/po-store';
import { QuickCopyChip } from '@/components/ui/QuickCopyChip';

interface PODetailDrawerProps {
  po: PurchaseOrderRecord | null;
  onClose: () => void;
  onEditManual?: (po: PurchaseOrderRecord) => void;
}

function calcOverdueDays(deliveryISO: string, todayISO: string): number {
  if (!deliveryISO || deliveryISO >= todayISO) return 0;
  const d1 = new Date(`${deliveryISO}T00:00:00Z`).getTime();
  const d2 = new Date(`${todayISO}T00:00:00Z`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return 0;
  return Math.max(0, Math.round((d2 - d1) / 86_400_000));
}

function getNextMondayISO(todayISO: string): string {
  const dt = new Date(`${todayISO}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return addDaysToISO(todayISO, 3);
  const day = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
  const daysUntilMon = day === 0 ? 1 : 8 - day;
  return addDaysToISO(todayISO, daysUntilMon);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const formatVND = (amount: number): string =>
  `${Math.round(amount || 0).toLocaleString('vi-VN')} ₫`;

const STATUS_META: Record<
  POComputedStatus,
  { label: string; badgeClass: string }
> = {
  due_today: {
    label: 'Giao hôm nay',
    badgeClass:
      'bg-amber-500/14 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300',
  },
  overdue: {
    label: 'Quá hạn giao',
    badgeClass:
      'bg-rose-500/14 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300',
  },
  scheduled: {
    label: 'Chờ giao hàng',
    badgeClass:
      'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64d2ff]',
  },
  partially_received: {
    label: 'Về một phần',
    badgeClass:
      'bg-indigo-500/14 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300',
  },
  received: {
    label: 'Đã nhận đủ',
    badgeClass:
      'bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
  },
  cancelled: {
    label: 'Đã hủy',
    badgeClass:
      'bg-black/[0.06] dark:bg-white/[0.1] text-[#6e6e73] dark:text-[#a1a1a6]',
  },
};

export const PODetailDrawer: React.FC<PODetailDrawerProps> = ({ po, onClose, onEditManual }) => {
  const isOpen = Boolean(po);
  const { shouldRender, isExiting, isEntered } = useAnimatedPresence(isOpen, motionTokens.duration.exit);
  const [cachedPo, setCachedPo] = useState<PurchaseOrderRecord | null>(po);
  const drawerPanelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const trackingNoteId = useId();

  const {
    folders,
    markReceived,
    toggleUnreceivedChecked,
    markPartialReceived,
    rescheduleDelivery,
    markCancelled,
    updateOrder,
    deleteOrder,
    assignPOToFolder,
  } = usePOStore(
    useShallow((s) => ({
      folders: s.folders,
      markReceived: s.markReceived,
      toggleUnreceivedChecked: s.toggleUnreceivedChecked,
      markPartialReceived: s.markPartialReceived,
      rescheduleDelivery: s.rescheduleDelivery,
      markCancelled: s.markCancelled,
      updateOrder: s.updateOrder,
      deleteOrder: s.deleteOrder,
      assignPOToFolder: s.assignPOToFolder,
    }))
  );

  const [isPartialMode, setIsPartialMode] = useState(false);
  const [receivedDraft, setReceivedDraft] = useState<Record<number, string>>({});
  const [isRescheduleOpen, setIsRescheduleOpen] = useState(false);
  const [newDeliveryDate, setNewDeliveryDate] = useState('');
  const [trackingNote, setTrackingNote] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (po) {
      setCachedPo(po);
      setIsPartialMode(false);
      setIsRescheduleOpen(false);
      setConfirmDelete(false);
      setNewDeliveryDate(po.deliveryDate || getVietnamTodayISO());
      setTrackingNote(po.trackingNote || '');
      const draft: Record<number, string> = {};
      for (const item of po.items) {
        draft[item.lineNo] = String(item.qtyReceived ?? item.qtyOrdered);
      }
      setReceivedDraft(draft);
    }
  }, [po]);

  useDialogA11y({
    active: shouldRender,
    isExiting,
    containerRef: drawerPanelRef,
    onEscape: onClose,
    closeOnEsc: true,
    lockScroll: true,
    trapFocus: true,
    initialFocus: true,
    restoreFocus: true,
    ignoreEscWhenListboxOpen: true,
  });

  const activePo = po ?? cachedPo;
  const computedStatus = useMemo<POComputedStatus>(
    () => (activePo ? computePOStatus(activePo) : 'scheduled'),
    [activePo]
  );

  if (!shouldRender || !activePo) return null;

  const statusMeta = STATUS_META[computedStatus];
  const isClosed = activePo.status === 'received' || activePo.status === 'cancelled';
  const isUnreceivedChecked = Boolean(!isClosed && activePo.unreceivedCheckedAt);

  const handleMarkReceived = async () => {
    setIsBusy(true);
    try {
      await markReceived(activePo.id, trackingNote.trim() || undefined);
      toast.success(`Đã xác nhận nhận đủ đơn ${stripPOPrefix(activePo.poNumber)}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái PO');
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleUnreceivedChecked = async () => {
    setIsBusy(true);
    try {
      const nextState = !isUnreceivedChecked;
      await toggleUnreceivedChecked(activePo.id, nextState);
      toast.success(
        nextState
          ? `Đã check xác nhận chưa giao · ${stripPOPrefix(activePo.poNumber)}`
          : `Đã bỏ đánh dấu chưa giao · ${stripPOPrefix(activePo.poNumber)}`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái kiểm tra');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSavePartial = async () => {
    setIsBusy(true);
    try {
      const receivedByLine: Record<number, number> = {};
      for (const item of activePo.items) {
        const val = parseFloat(receivedDraft[item.lineNo] ?? '0');
        receivedByLine[item.lineNo] = Number.isFinite(val) && val >= 0 ? val : 0;
      }
      await markPartialReceived(activePo.id, receivedByLine, trackingNote.trim() || undefined);
      setIsPartialMode(false);
      toast.success(`Đã cập nhật số lượng thực nhận cho ${activePo.poNumber}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật số lượng thực nhận');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveReschedule = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDeliveryDate)) {
      toast.error('Vui lòng chọn ngày giao hàng hợp lệ');
      return;
    }
    setIsBusy(true);
    try {
      await rescheduleDelivery(activePo.id, newDeliveryDate, trackingNote.trim() || undefined);
      setIsRescheduleOpen(false);
      toast.success(`Đã hẹn giao lại ${activePo.poNumber} sang ${formatISODateVi(newDeliveryDate)}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể dời ngày giao hàng');
    } finally {
      setIsBusy(false);
    }
  };

  const handleCancelOrder = async () => {
    setIsBusy(true);
    try {
      await markCancelled(activePo.id, trackingNote.trim() || undefined);
      toast.success(`Đã đánh dấu hủy đơn ${activePo.poNumber}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể hủy đơn PO');
    } finally {
      setIsBusy(false);
    }
  };

  const handleReopenOrder = async () => {
    setIsBusy(true);
    try {
      await updateOrder(activePo.id, {
        status: 'scheduled',
        receivedAt: null,
        remindedAt: {},
      });
      toast.success(`Đã mở lại theo dõi đơn ${activePo.poNumber}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể mở lại đơn PO');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveNote = async () => {
    setIsBusy(true);
    try {
      await updateOrder(activePo.id, { trackingNote: trackingNote.trim() });
      toast.success('Đã lưu ghi chú theo dõi');
    } catch {
      toast.error('Không thể lưu ghi chú');
    } finally {
      setIsBusy(false);
    }
  };

  const handleOpenSourceFile = async () => {
    try {
      if (!activePo.fileRefId) {
        toast.error('Không tìm thấy tệp gốc đính kèm trên thiết bị này');
        return;
      }
      const stored = await poService.getPOFile(activePo.fileRefId);
      if (!stored?.blob) {
        toast.error('Không tìm thấy tệp gốc đính kèm trên thiết bị này');
        return;
      }
      const poCode = stripPOPrefix(activePo.poNumber);
      const vendorLabel = (activePo.vendorName || activePo.vendorCode || '').trim();
      const poNoteLabel = (activePo.note || activePo.trackingNote || '').trim();
      const formattedTabTitle =
        [poCode, vendorLabel, poNoteLabel].filter(Boolean).join(' - ') ||
        activePo.poNumber;

      await openOrDownloadBlobFile(
        stored.blob,
        `${formattedTabTitle}.pdf`,
        stored.mimeType || stored.blob.type,
        { title: formattedTabTitle }
      );
    } catch {
      toast.error('Không thể mở tệp PO gốc');
    }
  };

  const handleDelete = async () => {
    setIsBusy(true);
    try {
      await deleteOrder(activePo.id);
      toast.success(`Đã xóa đơn ${activePo.poNumber}`);
      onClose();
    } catch {
      toast.error('Không thể xóa đơn PO');
    } finally {
      setIsBusy(false);
    }
  };

  const displayPoNumber = stripPOPrefix(activePo.poNumber);
  const todayISO = getVietnamTodayISO();
  const overdueDays =
    computedStatus === 'overdue' ? calcOverdueDays(activePo.deliveryDate, todayISO) : 0;

  const reschedulePresets = [
    { label: 'Ngày mai', iso: addDaysToISO(todayISO, 1) },
    { label: '+2 ngày', iso: addDaysToISO(todayISO, 2) },
    { label: '+3 ngày', iso: addDaysToISO(todayISO, 3) },
    { label: 'Thứ 2 tới', iso: getNextMondayISO(todayISO) },
  ];

  const handleCopyZaloReminder = async () => {
    const branchText = formatBranchDisplay(activePo.branchCode, activePo.branchAddress);
    const itemsLines = activePo.items
      .slice(0, 6)
      .map((it) => `- ${it.itemName} (SL: ${it.qtyOrdered.toLocaleString('vi-VN')} ${it.uom || ''})`.trim());
    if (activePo.items.length > 6) {
      itemsLines.push(`- ... và ${activePo.items.length - 6} mặt hàng khác`);
    }
    const statusLine =
      overdueDays > 0
        ? `Ngày giao: ${formatISODateVi(activePo.deliveryDate)} (đã trễ ${overdueDays} ngày)`
        : `Ngày giao dự kiến: ${formatISODateVi(activePo.deliveryDate)}`;
    const lines = [
      `Chào anh/chị ${activePo.vendorName || 'NCC'}, em kiểm tra tiến độ giao đơn PO ${displayPoNumber}:`,
      statusLine,
      branchText ? `Địa điểm giao: ${branchText}` : '',
      ...itemsLines,
      'Nhờ anh/chị cập nhật giúp em thời gian giao hàng dự kiến nhé. Em cảm ơn!',
    ].filter(Boolean);

    const ok = await copyTextToClipboard(lines.join('\n'));
    if (ok) {
      toast.success(`Đã sao chép tin nhắn nhắc Zalo · PO ${displayPoNumber}`);
    } else {
      toast.error('Không thể sao chép vào khay nhớ tạm');
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-drawer flex items-end md:items-stretch justify-center md:justify-end pt-[env(safe-area-inset-top,0px)] md:pt-0"
    >
      {/* Solid dark scrim (zero backdrop-filter per Apple HIG solid-surface standard) */}
      <div
        onClick={onClose}
        className={cn(
          'fixed inset-0 bg-black/45',
          isExiting
            ? 'liquid-backdrop-exit pointer-events-none'
            : isEntered
              ? 'liquid-backdrop-enter pointer-events-auto'
              : 'apple-enter-prepare'
        )}
      />

      {/* Bottom Sheet on Mobile (<768px) / Floating Apple 2027 Inspector Sheet on Desktop */}
      <div
        ref={drawerPanelRef}
        tabIndex={-1}
        className={cn(
          'relative z-10 w-full max-w-[760px] max-h-[calc(100dvh-env(safe-area-inset-top,0px)-12px)] md:max-h-none md:m-2.5 md:h-[calc(100%-1.25rem)] rounded-t-[24px] md:rounded-[24px] overflow-hidden bg-white dark:bg-[#1c1c1e] border-t md:border border-black/[0.08] dark:border-white/10 shadow-fm-modal outline-none overscroll-contain flex flex-col',
          isExiting
            ? 'apple-right-drawer-exit pointer-events-none'
            : isEntered
              ? 'apple-right-drawer-enter pointer-events-auto'
              : 'apple-enter-prepare'
        )}
      >
        {/* Balanced 2-Line Apple 2027 Header + Mobile Sheet Drag Indicator Handle */}
        <div className="shrink-0 bg-[#f8f8fa] dark:bg-[#161618] rounded-t-[24px] border-b border-black/[0.06] dark:border-white/[0.08]">
          <div aria-hidden="true" className="md:hidden flex justify-center pt-2.5 pb-1 select-none">
            <div className="w-10 h-1.5 rounded-full bg-black/20 dark:bg-white/20" />
          </div>
          <div className="px-4 sm:px-5 pt-2 md:pt-[max(0.875rem,env(safe-area-inset-top,0px))] pb-3.5 space-y-2">
            {/* Row 1: PO Identity & Status (Left) + Compact Primary Actions (Right) */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <div className="w-7.5 h-7.5 rounded-xl bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#4da6ff] flex items-center justify-center shrink-0">
                  <SFShippingboxFill size={15} aria-hidden="true" />
                </div>
                <h2 id={titleId} className="sr-only">Chi tiết đơn mua hàng {displayPoNumber}</h2>
                <QuickCopyChip
                  value={displayPoNumber}
                  copyValue={displayPoNumber}
                  label="số PO"
                  size="md"
                  alwaysShowIcon
                />
                <span className={cn('px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap', statusMeta.badgeClass)}>
                  {overdueDays > 0 ? `Trễ ${overdueDays} ngày` : statusMeta.label}
                </span>
                {activePo.extractionMethod === 'gemini-vision' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#0071e3]/10 dark:bg-[#0a84ff]/16 text-[#0066cc] dark:text-[#64d2ff]">
                    <AIProviderLogo provider="gemini" size={11} />
                    <span>Gemini Vision</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onEditManual && (
                  <button
                    type="button"
                    onClick={() => onEditManual(activePo)}
                    title="Chỉnh sửa thông tin đơn PO"
                    aria-label="Chỉnh sửa thông tin đơn PO"
                    className="inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 px-2.5 rounded-full text-[12px] font-semibold bg-black/[0.05] dark:bg-white/[0.09] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.1] dark:hover:bg-white/[0.15] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                  >
                    <SFPencil size={13} />
                    <span className="hidden sm:inline">Chỉnh sửa</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyZaloReminder}
                  title="Sao chép mẫu tin nhắn nhắc giao hàng qua Zalo"
                  aria-label="Sao chép mẫu tin nhắn nhắc giao hàng qua Zalo"
                  className="inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 px-2.5 rounded-full text-[12px] font-semibold bg-[#0068ff]/10 dark:bg-[#0a84ff]/18 text-[#0068ff] dark:text-[#64b5ff] hover:bg-[#0068ff] hover:text-white transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                >
                  <ZaloLogo size={14} />
                  <span className="hidden sm:inline">Nhắc Zalo</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenSourceFile}
                  title="Mở tệp PO gốc"
                  aria-label="Mở tệp PO gốc"
                  className="inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:h-8 px-2.5 rounded-full text-[12px] font-semibold bg-black/[0.05] dark:bg-white/[0.09] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.1] dark:hover:bg-white/[0.15] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                >
                  <SFEye size={13.5} />
                  <span className="hidden sm:inline">Tệp gốc</span>
                </button>
                <CloseButton onClick={onClose} size="md" label="Đóng chi tiết PO" title="Đóng (Esc)" />
              </div>
            </div>

            {/* Row 2: Vendor Code Chip · Vendor Name */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              {activePo.vendorCode ? (
                <>
                  <QuickCopyChip
                    value={activePo.vendorCode}
                    label="mã NCC"
                    size="sm"
                    alwaysShowIcon
                    className="!ml-0 px-2 py-0.5 rounded-[8px] bg-black/[0.05] dark:bg-white/[0.08] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] shrink-0"
                  />
                  <span aria-hidden="true" className="text-[#86868b] dark:text-[#6e6e73] select-none">·</span>
                </>
              ) : null}
              <p className="text-[13px] font-semibold leading-snug text-[#1d1d1f] dark:text-[#f5f5f7] truncate min-w-0">
                {activePo.vendorName || 'Chưa rõ nhà cung cấp'}
              </p>
            </div>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] space-y-4">
          {/* Quick 1-click Tracking Action Bar */}
          <div className="flex flex-wrap items-center gap-2 scroll-mt-4">
            {!isClosed ? (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleMarkReceived}
                  className="group/btn inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-0 h-9 sm:h-8.5 px-3.5 rounded-full text-[12.5px] font-semibold bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 dark:hover:bg-emerald-600 hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-popover ease-spring disabled:opacity-60 cursor-pointer"
                >
                  <SFCheckmarkCircleFill size={13.5} className="transition-transform duration-popover ease-spring group-hover/btn:scale-110" />
                  <span>Đã nhận</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  aria-pressed={isUnreceivedChecked}
                  onClick={handleToggleUnreceivedChecked}
                  className={cn(
                    'group/btn inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-0 h-9 sm:h-8.5 px-3.5 rounded-full text-[12.5px] font-semibold active:scale-[0.96] transition-[background-color,color,transform] duration-popover ease-spring disabled:opacity-60 cursor-pointer',
                    isUnreceivedChecked
                      ? 'bg-amber-500/14 dark:bg-amber-500/22 text-amber-700 dark:text-amber-300 hover:bg-amber-600 dark:hover:bg-amber-600 hover:text-white'
                      : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#3a3a3c] dark:text-[#e5e5ea] hover:bg-amber-500/14 dark:hover:bg-amber-500/22 hover:text-amber-700 dark:hover:text-amber-300'
                  )}
                >
                  {isUnreceivedChecked ? (
                    <SFCheckmark size={12} className="transition-transform duration-popover ease-spring group-hover/btn:scale-110" />
                  ) : (
                    <SFClock size={12.5} className="transition-transform duration-popover ease-spring group-hover/btn:scale-110 group-hover/btn:-rotate-12" />
                  )}
                  <span>{isUnreceivedChecked ? 'Đã check' : 'Chưa check'}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  aria-pressed={isPartialMode}
                  onClick={() => {
                    setIsPartialMode((v) => !v);
                    setIsRescheduleOpen(false);
                  }}
                  className={cn(
                    'group/btn inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-0 h-9 sm:h-8.5 px-3.5 rounded-full text-[12.5px] font-semibold hover:bg-[#0071e3] dark:hover:bg-[#0a84ff] hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-popover ease-spring cursor-pointer',
                    isPartialMode
                      ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                      : 'bg-[#f5f5f7] dark:bg-[#242428] text-[#1d1d1f] dark:text-[#f5f5f7]'
                  )}
                >
                  <SFArchivebox size={13} className="transition-transform duration-popover ease-spring group-hover/btn:scale-110" />
                  <span>Về một phần</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  aria-pressed={isRescheduleOpen}
                  onClick={() => {
                    setIsRescheduleOpen((v) => {
                      const next = !v;
                      if (next && (!activePo.deliveryDate || activePo.deliveryDate < todayISO)) {
                        setNewDeliveryDate(addDaysToISO(todayISO, 1));
                      }
                      return next;
                    });
                    setIsPartialMode(false);
                  }}
                  className={cn(
                    'group/btn inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-0 h-9 sm:h-8.5 px-3.5 rounded-full text-[12.5px] font-semibold hover:bg-[#0071e3] dark:hover:bg-[#0a84ff] hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-popover ease-spring cursor-pointer',
                    isRescheduleOpen
                      ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                      : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7]'
                  )}
                >
                  <SFCalendar size={12.5} className="transition-transform duration-popover ease-spring group-hover/btn:scale-110" />
                  <span>Hẹn giao lại</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleCancelOrder}
                  className="ml-auto group/btn fm-danger-glass-pill inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-0 h-9 sm:h-8.5 px-3 text-[12.5px] font-semibold active:scale-[0.96] transition-[background-color,color,transform] duration-popover ease-spring cursor-pointer"
                >
                  <SFXmark size={11.5} className="transition-transform duration-popover ease-spring group-hover/btn:scale-110" />
                  <span>Hủy đơn</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleReopenOrder}
                className="inline-flex items-center gap-1.5 h-8.5 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-[12.5px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
              >
                <SFArrowClockwise size={13} />
                Mở lại theo dõi
              </button>
            )}
          </div>

          {/* Inline Reschedule Panel (Borderless Apple 2027 layered solid surface) */}
          {isRescheduleOpen && (
            <div className="p-3.5 rounded-[16px] bg-[#f5f5f7] dark:bg-[#242428] space-y-2.5 apple-popover-enter">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                    Chọn ngày giao mới
                  </span>
                  <span className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                    Hôm nay: {formatISODateVi(todayISO)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {reschedulePresets.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setNewDeliveryDate(preset.iso)}
                      className={cn(
                        'h-7 px-2.5 rounded-full text-[11.5px] font-semibold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer',
                        newDeliveryDate === preset.iso
                          ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                          : 'bg-white dark:bg-[#1c1c20] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.07] dark:hover:bg-white/[0.12]'
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[180px]">
                  <AppleDatePicker
                    value={newDeliveryDate}
                    onChange={setNewDeliveryDate}
                    ariaLabel="Ngày giao hàng mới"
                    hideFooterPresets
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setIsRescheduleOpen(false)}
                  className="h-9 px-3 rounded-full bg-black/[0.05] dark:bg-white/[0.09] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] text-[12.5px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer shrink-0"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleSaveReschedule}
                  className="h-9 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] dark:hover:bg-[#1f8eff] text-white text-[12.5px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer shrink-0"
                >
                  Lưu lịch giao mới
                </button>
              </div>
            </div>
          )}

          {/* Reconciliation Alert */}
          {activePo.needsReview && (
            <div className="p-3 rounded-2xl bg-amber-500/10 flex items-start gap-2.5">
              <SFExclamationmarkTriangleFill size={15} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7] space-y-0.5">
                <div className="font-semibold">Cần kiểm tra đối soát toán học</div>
                {activePo.discrepancyNotes.map((note: string, idx: number) => (
                  <p key={idx} className="text-[#555558] dark:text-[#d1d1d6]">
                    {note}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Unified Compact Apple 2027 Grouped Metadata Summary Card (Borderless solid-surface) */}
          <div className="rounded-[16px] bg-[#f5f5f7] dark:bg-[#242428] divide-y divide-black/[0.05] dark:divide-white/[0.07] overflow-hidden">
            <div className="grid grid-cols-2 divide-x divide-black/[0.05] dark:divide-white/[0.07]">
              <div className="px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                  Ngày giao hàng
                </div>
                <div
                  className={cn(
                    'mt-0.5 text-[13.5px] font-bold tabular-nums flex items-center gap-1',
                    computedStatus === 'overdue'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-[#0071e3] dark:text-[#4da6ff]'
                  )}
                >
                  <SFClock size={12.5} className="shrink-0" />
                  <span>{formatISODateVi(activePo.deliveryDate)}</span>
                </div>
              </div>
              <div className="px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                  Ngày chứng từ
                </div>
                <div className="mt-0.5 text-[13.5px] font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7]">
                  {formatISODateVi(activePo.documentDate)}
                </div>
              </div>
            </div>

            {(activePo.branchCode || activePo.branchAddress) && (
              <div className="px-3.5 py-2.5">
                <div className="text-[11px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                  Địa điểm giao hàng
                </div>
                <div className="mt-0.5 text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                  {formatBranchDisplay(activePo.branchCode, activePo.branchAddress)}
                </div>
              </div>
            )}

            {(activePo.note || activePo.buyerName) && (
              <div
                className={cn(
                  'grid divide-y sm:divide-y-0 sm:divide-x divide-black/[0.06] dark:divide-white/[0.08]',
                  activePo.note && activePo.buyerName ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                )}
              >
                {activePo.note && (
                  <div className="px-3.5 py-2.5 min-w-0">
                    <div className="text-[11px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                      Ghi chú chứng từ
                    </div>
                    <div className="mt-0.5 text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                      {activePo.note}
                    </div>
                  </div>
                )}
                {activePo.buyerName && (
                  <div className="px-3.5 py-2.5 min-w-0">
                    <div className="text-[11px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                      Người phụ trách
                    </div>
                    <div className="mt-0.5 text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                      {activePo.buyerName}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                <SFFolderFill
                  size={12}
                  style={{
                    color:
                      folders.find((f) => f.id === activePo.folderId)?.color || '#86868b',
                  }}
                />
                <span>Thư mục dự án</span>
              </div>
              <div className="w-full sm:w-[220px]">
                <AppleListbox
                  compact
                  value={activePo.folderId || '__none__'}
                  triggerClassName="!border-0 !bg-white dark:!bg-[#1c1c20] shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-none"
                  onChange={async (val) => {
                    const nextFolderId = val === '__none__' ? null : val;
                    try {
                      await assignPOToFolder(activePo.id, nextFolderId);
                      const targetName = nextFolderId
                        ? folders.find((f) => f.id === nextFolderId)?.name || 'thư mục'
                        : 'Chưa phân loại';
                      toast.success(`Đã chuyển PO sang ${targetName}`);
                    } catch {
                      toast.error('Không thể cập nhật thư mục dự án');
                    }
                  }}
                  options={[
                    { value: '__none__', label: 'Chưa phân loại' },
                    ...folders.map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  placeholder="Chưa phân loại"
                />
              </div>
            </div>
          </div>

          {/* Line Items Table */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <h3 className="text-[13.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Danh sách mặt hàng
                </h3>
                <span className="text-[11.5px] font-medium px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                  {activePo.items.length} dòng
                </span>
              </div>
              {isPartialMode && (() => {
                const hasQtyChanges = activePo.items.some((item) => {
                  const parsed = parseFloat(receivedDraft[item.lineNo] ?? '0');
                  const nextQty = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
                  const baseline = activePo.status === 'partially_received' ? (item.qtyReceived ?? 0) : item.qtyOrdered;
                  return nextQty !== baseline;
                });
                const canSavePartial = activePo.status !== 'partially_received' || hasQtyChanges || trackingNote.trim() !== (activePo.trackingNote || '').trim();
                return (
                  <div className="flex items-center gap-2">
                    <span className="hidden sm:inline text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                      {hasQtyChanges ? 'Đã chỉnh số lượng' : 'Nhập số lượng thực nhận'}
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        const resetDraft: Record<number, string> = {};
                        for (const it of activePo.items) {
                          resetDraft[it.lineNo] = String(it.qtyReceived ?? it.qtyOrdered);
                        }
                        setReceivedDraft(resetDraft);
                        setIsPartialMode(false);
                      }}
                      className="h-8 px-3 rounded-full bg-black/[0.05] dark:bg-white/[0.09] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] text-[12px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || !canSavePartial}
                      onClick={handleSavePartial}
                      title={canSavePartial ? 'Lưu thay đổi số lượng thực nhận' : 'Chưa có thay đổi số lượng thực nhận'}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] dark:hover:bg-[#1f8eff] text-white text-[12px] font-semibold transition-[background-color,transform,opacity] duration-micro ease-spring active:scale-[0.97] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100"
                    >
                      <SFCheckmark size={11.5} />
                      Lưu số lượng thực nhận
                    </button>
                  </div>
                );
              })()}
            </div>

            {/* Mobile Item Cards (< sm) - zero horizontal clipping */}
            <div className="sm:hidden space-y-2">
              {activePo.items.map((item) => {
                const isReceivedOrPartial = activePo.status === 'received' || activePo.status === 'partially_received';
                const receivedQty = isReceivedOrPartial ? (item.qtyReceived ?? (activePo.status === 'received' ? item.qtyOrdered : 0)) : 0;
                const receivedClass = !isReceivedOrPartial
                  ? 'text-[#86868b] dark:text-[#8e8e93]'
                  : receivedQty >= item.qtyOrdered
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : receivedQty > 0
                  ? 'text-[#0071e3] dark:text-[#4da6ff]'
                  : 'text-[#6e6e73] dark:text-[#a1a1a6]';
                return (
                  <div
                    key={item.lineNo}
                    className="rounded-[16px] border-0 bg-[#f5f5f7] dark:bg-[#242428] p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                          {item.itemName}
                        </div>
                        <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5 tabular-nums">
                          Đơn giá: {formatVND(item.unitPriceAfterDiscount || item.unitPriceBeforeVat)} · VAT {item.vatPct}%
                        </div>
                      </div>
                      <span className="text-[13px] font-bold tabular-nums whitespace-nowrap text-[#1d1d1f] dark:text-[#f5f5f7] shrink-0">
                        {formatVND(item.lineTotalBeforeVat)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <QuickCopyChip
                        value={item.internalCode}
                        label="mã hàng"
                        size="sm"
                        className="text-[11.5px]"
                      />
                      {item.barcode ? (
                        <QuickCopyChip
                          value={item.barcode}
                          label="barcode"
                          size="xs"
                          className="bg-black/[0.035] dark:bg-white/[0.06] text-[#6e6e73] dark:text-[#a1a1a6] font-normal"
                        />
                      ) : null}
                    </div>

                    <div className="pt-2 border-t border-black/[0.05] dark:border-white/[0.07] flex items-center justify-between gap-2 text-[12px]">
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-[#6e6e73] dark:text-[#a1a1a6]">
                          SL đặt: <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">{item.qtyOrdered.toLocaleString('vi-VN')}</strong> {item.uom || ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 tabular-nums">
                        <span className="text-[#6e6e73] dark:text-[#a1a1a6]">Thực nhận:</span>
                        {isPartialMode ? (() => {
                          const draftNum = parseFloat(receivedDraft[item.lineNo] ?? '0');
                          const isOverOrdered = Number.isFinite(draftNum) && draftNum > item.qtyOrdered;
                          return (
                            <div className="flex flex-col items-end gap-0.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={receivedDraft[item.lineNo] ?? '0'}
                                onKeyDown={(e) => {
                                  if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') {
                                    e.preventDefault();
                                  }
                                }}
                                onChange={(e) =>
                                  setReceivedDraft((prev) => ({ ...prev, [item.lineNo]: e.target.value }))
                                }
                                className={cn(
                                  'w-18 h-7.5 px-2 text-right rounded-lg bg-[#f8f9fc] dark:bg-[#2c2c2e] text-[16px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
                                  isOverOrdered
                                    ? 'shadow-[0_0_0_1px_rgba(245,158,11,0.75)] focus:shadow-[0_0_0_1px_rgba(245,158,11,0.85),0_0_0_4px_rgba(245,158,11,0.22)] transition-colors duration-hover'
                                    : 'apple-input-focus'
                                )}
                              />
                              {isOverOrdered && (
                                <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                                  Vượt SL đặt
                                </span>
                              )}
                            </div>
                          );
                        })() : (
                          <span className={cn('font-semibold', receivedClass)}>
                            {receivedQty.toLocaleString('vi-VN')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Item Table (>= sm) - Borderless Apple 2027 Grouped Solid Surface */}
            <div className="hidden sm:block rounded-[16px] overflow-x-auto bg-[#f5f5f7] dark:bg-[#242428] border-0">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead className="bg-[#f5f5f7] dark:bg-[#242428] border-b border-black/[0.06] dark:border-white/[0.08] text-[11.5px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#ffffff] select-none">
                  <tr>
                    <th className="py-2.5 px-3 whitespace-nowrap min-w-[152px]">Mã Hàng / Barcode</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Tên Mặt Hàng</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap text-right">SL Đặt</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap text-right">Thực Nhận</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">ĐVT</th>
                    <th className="py-2.5 px-3 whitespace-nowrap text-right">Thành Tiền</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.07]">
                  {activePo.items.map((item) => (
                    <tr key={item.lineNo} className="hover:bg-[var(--fm-surface-row-hover)] transition-colors duration-micro">
                      <td className="py-2.5 px-3 align-top whitespace-nowrap min-w-[152px]">
                        <div className="flex flex-col items-start gap-0.5">
                          <QuickCopyChip
                            value={item.internalCode}
                            label="mã hàng"
                            size="sm"
                            className="text-[12px]"
                          />
                          {item.barcode ? (
                            <QuickCopyChip
                              value={item.barcode}
                              label="barcode"
                              size="xs"
                              className="bg-transparent dark:bg-transparent text-[#6e6e73] dark:text-[#a1a1a6] font-normal max-w-none"
                            />
                          ) : (
                            <span className="px-1.5 text-[11px] text-[#86868b]">-</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-medium text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                          {item.itemName}
                        </div>
                        <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5 tabular-nums">
                          Đơn giá: {formatVND(item.unitPriceAfterDiscount || item.unitPriceBeforeVat)} · VAT {item.vatPct}%
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 align-top text-right font-semibold tabular-nums whitespace-nowrap text-[#1d1d1f] dark:text-[#f5f5f7]">
                        {item.qtyOrdered.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-2.5 px-2.5 align-top text-right tabular-nums whitespace-nowrap">
                        {isPartialMode ? (() => {
                          const draftNum = parseFloat(receivedDraft[item.lineNo] ?? '0');
                          const isOverOrdered = Number.isFinite(draftNum) && draftNum > item.qtyOrdered;
                          return (
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={receivedDraft[item.lineNo] ?? '0'}
                                onKeyDown={(e) => {
                                  if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') {
                                    e.preventDefault();
                                  }
                                }}
                                onChange={(e) =>
                                  setReceivedDraft((prev) => ({ ...prev, [item.lineNo]: e.target.value }))
                                }
                                className={cn(
                                  'w-20 h-7.5 px-2 text-right rounded-lg bg-[#f8f9fc] dark:bg-[#2c2c2e] text-[16px] sm:text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
                                  isOverOrdered
                                    ? 'shadow-[0_0_0_1px_rgba(245,158,11,0.75)] focus:shadow-[0_0_0_1px_rgba(245,158,11,0.85),0_0_0_4px_rgba(245,158,11,0.22)] transition-colors duration-hover'
                                    : 'apple-input-focus'
                                )}
                              />
                              {isOverOrdered && (
                                <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                                  Vượt SL đặt
                                </span>
                              )}
                            </div>
                          );
                        })() : (() => {
                          const isReceivedOrPartial = activePo.status === 'received' || activePo.status === 'partially_received';
                          const displayReceived = isReceivedOrPartial
                            ? (item.qtyReceived ?? (activePo.status === 'received' ? item.qtyOrdered : 0))
                            : 0;
                          return (
                            <span
                              className={cn(
                                'font-semibold',
                                !isReceivedOrPartial
                                  ? 'text-[#86868b] dark:text-[#8e8e93]'
                                  : displayReceived >= item.qtyOrdered
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : displayReceived > 0
                                  ? 'text-[#0071e3] dark:text-[#4da6ff]'
                                  : 'text-[#6e6e73] dark:text-[#a1a1a6]'
                              )}
                            >
                              {activePo.status === 'cancelled' ? '-' : displayReceived.toLocaleString('vi-VN')}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 px-2.5 align-top whitespace-nowrap text-[#3a3a3c] dark:text-[#d1d1d6]">
                        {item.uom || '-'}
                      </td>
                      <td className="py-2.5 px-3 align-top text-right font-semibold tabular-nums whitespace-nowrap text-[#1d1d1f] dark:text-[#f5f5f7]">
                        {formatVND(item.lineTotalBeforeVat)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Financial Totals (Borderless Apple 2027 solid-surface) */}
            <div className="mt-2.5 px-4 py-3 rounded-[16px] bg-[#f5f5f7] dark:bg-[#242428] space-y-1 text-[12.5px]">
              <div className="flex justify-between">
                <span className="text-[#555558] dark:text-[#a1a1a6]">Tổng cộng trước thuế VAT</span>
                <span className="font-medium tabular-nums whitespace-nowrap text-[#1d1d1f] dark:text-[#f5f5f7]">
                  {formatVND(activePo.subtotalBeforeVat)}
                </span>
              </div>
              {activePo.orderDiscountAmount > 0 && (
                <div className="flex justify-between">
                  <span className="text-[#555558] dark:text-[#a1a1a6]">Chiết khấu đơn hàng</span>
                  <span className="font-medium tabular-nums whitespace-nowrap text-rose-600 dark:text-rose-400">
                    -{formatVND(activePo.orderDiscountAmount)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#555558] dark:text-[#a1a1a6]">Tổng tiền thuế VAT</span>
                <span className="font-medium tabular-nums whitespace-nowrap text-[#1d1d1f] dark:text-[#f5f5f7]">
                  {formatVND(activePo.vatTotal)}
                </span>
              </div>
              <div className="pt-1.5 mt-1 border-t border-black/[0.08] dark:border-white/10 flex justify-between items-center">
                <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Tổng tiền hàng</span>
                <span className="text-[15.5px] font-bold tabular-nums whitespace-nowrap text-[#0071e3] dark:text-[#4da6ff]">
                  {formatVND(activePo.grandTotal)}
                </span>
              </div>
              {(isPartialMode || activePo.status === 'partially_received') && (() => {
                const estReceivedBeforeVat = activePo.items.reduce((sum, it) => {
                  const qty = isPartialMode
                    ? (() => {
                        const n = parseFloat(receivedDraft[it.lineNo] ?? '0');
                        return Number.isFinite(n) && n >= 0 ? n : 0;
                      })()
                    : (it.qtyReceived ?? 0);
                  const unit = it.unitPriceAfterDiscount || it.unitPriceBeforeVat || 0;
                  return sum + qty * unit;
                }, 0);
                return (
                  <div className="pt-1.5 mt-1 border-t border-dashed border-black/[0.08] dark:border-white/10 flex justify-between items-center">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Giá trị thực nhận trước VAT
                    </span>
                    <span className="text-[13.5px] font-bold tabular-nums whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                      {formatVND(Math.round(estReceivedBeforeVat))}
                    </span>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Tracking Note */}
          <div>
            <label
              htmlFor={trackingNoteId}
              className="block text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1.5"
            >
              Ghi chú theo dõi giao nhận
            </label>
            {(() => {
              const isNoteDirty = trackingNote.trim() !== (activePo.trackingNote || '').trim();
              return (
                <div className="flex gap-2">
                  <input
                    id={trackingNoteId}
                    type="text"
                    value={trackingNote}
                    onChange={(e) => setTrackingNote(e.target.value)}
                    placeholder="VD: Tài xế báo giao lúc 14h, thiếu 2 thùng..."
                    className="flex-1 h-9 px-3.5 rounded-xl bg-[#f5f5f7] dark:bg-[#242428] border-0 text-[16px] sm:text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/30"
                  />
                  <button
                    type="button"
                    disabled={isBusy || !isNoteDirty}
                    onClick={handleSaveNote}
                    className={cn(
                      'h-9 px-4 rounded-xl text-[12.5px] font-semibold transition-[background-color,color,transform,opacity] duration-micro ease-spring active:scale-[0.97]',
                      isNoteDirty
                        ? 'bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] dark:hover:bg-[#1f8eff] text-white cursor-pointer'
                        : 'bg-[#f2f2f7] dark:bg-[#2c2c2e] text-[#86868b] dark:text-[#8e8e93] opacity-70 cursor-default active:scale-100'
                    )}
                  >
                    Lưu
                  </button>
                </div>
              );
            })()}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] border-t border-black/[0.06] dark:border-white/10 bg-[#f8f9fc] dark:bg-[#161618] flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate">
            Tệp nguồn: <span className="font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">{activePo.sourceFileName}</span>
          </div>
          {confirmDelete ? (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-8 px-3 rounded-full text-[12px] font-semibold text-[#555558] dark:text-[#a1a1a6] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                Thôi
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleDelete}
                className="h-8 px-3.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-semibold cursor-pointer"
              >
                Xác nhận xóa
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
            >
              <SFTrash size={12.5} />
              Xóa đơn
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
