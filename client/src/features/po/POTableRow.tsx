import React from 'react';
import { SFCheckmark, SFClockFill, SFExclamationmarkTriangleFill, SFFolderFill } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';
import type { POComputedStatus, PurchaseOrderRecord } from '@/types/po';
import { writeDraggedPOs } from './POFolderBar';
import { QuickCopyChip } from './QuickCopyChip';

export const PO_STATUS_BADGE: Record<POComputedStatus, { label: string; className: string }> = {
  due_today: {
    label: 'Giao hôm nay',
    className: 'bg-[#f59e0b]/15 dark:bg-[#f59e0b]/22 text-[#b45309] dark:text-[#fcd34d]',
  },
  overdue: {
    label: 'Quá hạn',
    className: 'bg-[#ff3b30]/14 dark:bg-[#ff453a]/24 text-[#c81e1e] dark:text-[#ff7b72]',
  },
  scheduled: {
    label: 'Chờ giao',
    className: 'bg-[#0071e3]/13 dark:bg-[#0a84ff]/24 text-[#0066cc] dark:text-[#64d2ff]',
  },
  partially_received: {
    label: 'Về một phần',
    className: 'bg-[#5856d6]/13 dark:bg-[#5e5ce6]/24 text-[#4c46c9] dark:text-[#b4b2ff]',
  },
  received: {
    label: 'Đã nhận đủ',
    className: 'bg-[#10b981]/14 dark:bg-[#10b981]/22 text-[#047857] dark:text-[#34d399]',
  },
  cancelled: {
    label: 'Đã huỷ',
    className: 'bg-[#eceef2] dark:bg-[#2e2e36] text-[#555558] dark:text-[#c7c7cc]',
  },
};

export interface PreparedPORow {
  po: PurchaseOrderRecord;
  status: POComputedStatus;
  cleanPoNumber: string;
  totalQty: number;
  totalQtyLabel: string;
  firstItemCode: string;
  firstItemName: string;
  deliveryDateLabel: string;
  documentDateLabel: string;
  grandTotalLabel: string;
  checkedTimeLabel: string;
  isPending: boolean;
  overdueDays: number;
  branchLabel: string;
  vendorNameTrimmed: string;
  folderName?: string;
  folderColor?: string;
  searchBlob: string;
}

interface PORowProps {
  row: PreparedPORow;
  checked: boolean;
  isBusy: boolean;
  hideVendorColumn?: boolean;
  onSelect: (id: string) => void;
  onToggleCheck: (e: React.MouseEvent, id: string) => void;
  onDragStartPO?: (e: React.DragEvent, poId: string) => void;
  onQuickMarkReceived: (e: React.MouseEvent, po: PurchaseOrderRecord) => void;
  onToggleUnreceivedChecked: (e: React.MouseEvent, po: PurchaseOrderRecord) => void;
}

export const PODesktopRow: React.FC<PORowProps> = React.memo(
  ({ row, checked, isBusy, hideVendorColumn = false, onSelect, onToggleCheck, onDragStartPO, onQuickMarkReceived, onToggleUnreceivedChecked }) => {
    const {
      po,
      status,
      cleanPoNumber,
      totalQtyLabel,
      firstItemCode,
      firstItemName,
      deliveryDateLabel,
      documentDateLabel,
      grandTotalLabel,
      checkedTimeLabel,
      isPending,
      overdueDays,
      branchLabel,
      folderName,
      folderColor,
    } = row;
    const badge = PO_STATUS_BADGE[status];
    const isUnreceivedChecked = Boolean(isPending && po.unreceivedCheckedAt);

    return (
      <tr
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          if (onDragStartPO) {
            onDragStartPO(e, po.id);
          } else {
            writeDraggedPOs(e.dataTransfer, [po.id]);
          }
        }}
        onClick={() => onSelect(po.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(po.id);
          }
        }}
        className={cn(
          'apple-cv-row group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5AC8FA]',
          checked
            ? 'bg-[var(--fm-surface-row-selected)] hover:bg-[#dcebff] dark:hover:bg-[#1d334f]'
            : 'bg-[var(--fm-surface-card)] hover:bg-[var(--fm-surface-row-hover)]'
        )}
      >
        <td className="pl-3 pr-1.5 py-2.5 text-center align-middle" onClick={(e) => onToggleCheck(e, po.id)}>
          <input
            type="checkbox"
            checked={checked}
            onChange={() => {}}
            aria-label={`Chọn đơn ${cleanPoNumber}`}
            className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] accent-[#0071e3] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 align-middle"
          />
        </td>
        <td className="py-2.5 px-2 align-middle">
          <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {po.needsReview && (
              <span
                title="Cần kiểm tra đối soát toán học"
                className="inline-flex items-center shrink-0"
              >
                <SFExclamationmarkTriangleFill size={12.5} className="text-amber-500" />
              </span>
            )}
            <QuickCopyChip
              value={cleanPoNumber}
              copyValue={cleanPoNumber}
              label="số PO"
              size="sm"
              stopPropagation
              noTruncate
            />
          </div>
          {folderName && (
            <div className="mt-1 inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded-full bg-black/[0.045] dark:bg-white/[0.08] text-[10.5px] font-medium text-[#515154] dark:text-[#d1d1d6]">
              <SFFolderFill size={9.5} style={{ color: folderColor || '#0071e3' }} className="shrink-0" />
              <span className="truncate">{folderName}</span>
            </div>
          )}
          {!hideVendorColumn && po.note && (
            <div className="mt-0.5 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] truncate">
              {po.note}
            </div>
          )}
        </td>
        {hideVendorColumn ? (
          <td className="py-2.5 px-2 align-middle overflow-hidden">
            <div
              title={po.note || branchLabel || '-'}
              className="text-[12.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] truncate"
            >
              {po.note || branchLabel || '-'}
            </div>
            {po.note && branchLabel && branchLabel !== po.note && (
              <div
                title={branchLabel}
                className="mt-0.5 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] truncate"
              >
                {branchLabel}
              </div>
            )}
          </td>
        ) : (
          <td className="py-2.5 px-2 align-middle overflow-hidden">
            <div className="flex items-center gap-1 min-w-0">
              {po.vendorCode ? (
                <QuickCopyChip
                  value={po.vendorCode}
                  label="mã NCC"
                  size="sm"
                  stopPropagation
                  className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]"
                />
              ) : (
                <span className="text-[12.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">-</span>
              )}
            </div>
            <div
              title={po.vendorName || 'Chưa rõ NCC'}
              className="mt-0.5 text-[12px] font-medium text-[#515154] dark:text-[#c7c7cc] truncate"
            >
              {po.vendorName || 'Chưa rõ NCC'}
            </div>
          </td>
        )}
        <td className="py-2.5 px-2 align-middle whitespace-nowrap">
          <div
            className={cn(
              'font-semibold tabular-nums text-[12.5px]',
              status === 'overdue'
                ? 'text-rose-600 dark:text-rose-400'
                : status === 'due_today'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-[#1d1d1f] dark:text-[#f5f5f7]'
            )}
          >
            {deliveryDateLabel}
          </div>
          <div className="text-[11px] tabular-nums">
            {status === 'overdue' && overdueDays > 0 ? (
              <span className="font-semibold text-rose-600/85 dark:text-rose-400/90">
                Trễ {overdueDays} ngày
              </span>
            ) : (
              <span className="text-[#6e6e73] dark:text-[#a1a1a6]">Đặt: {documentDateLabel}</span>
            )}
          </div>
        </td>
        <td className="py-2.5 px-2 align-middle overflow-hidden">
          <div
            title={firstItemName}
            className="text-[#1d1d1f] dark:text-[#f5f5f7] truncate font-medium text-[12.5px]"
          >
            {firstItemName}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 min-w-0 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
            {firstItemCode && (
              <QuickCopyChip
                value={firstItemCode}
                label="mã hàng"
                size="xs"
                stopPropagation
              />
            )}
            <span className="truncate">
              {po.items.length} SKU · SL {totalQtyLabel}
            </span>
          </div>
        </td>
        <td className="py-2.5 pl-2 pr-5 align-middle text-right font-semibold tabular-nums text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
          {grandTotalLabel}
        </td>
        <td className="py-2.5 px-3 align-middle text-center whitespace-nowrap">
          <span className={cn('inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap', badge.className)}>
            {badge.label}
          </span>
        </td>
        <td className="py-2.5 pl-2 pr-4 align-middle text-right whitespace-nowrap">
          {isPending ? (
            <div className="inline-flex items-center justify-end gap-1.5">
              <button
                type="button"
                disabled={isBusy}
                title="Đánh dấu đơn đã nhận đủ hàng"
                onClick={(e) => onQuickMarkReceived(e, po)}
                className="group/btn inline-flex items-center justify-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-semibold bg-emerald-500/14 dark:bg-emerald-500/20 text-[#047857] dark:text-[#34d399] hover:bg-emerald-600 dark:hover:bg-emerald-500 hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-micro ease-spring disabled:opacity-60 cursor-pointer"
              >
                <SFCheckmark size={10} className="shrink-0" />
                <span>Đã nhận</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                aria-pressed={isUnreceivedChecked}
                title={
                  isUnreceivedChecked
                    ? checkedTimeLabel
                      ? `Đã check lúc ${checkedTimeLabel} (nhấn để bỏ đánh dấu)`
                      : 'Đã check xác nhận chưa giao (nhấn để bỏ đánh dấu)'
                    : 'Đánh dấu đã kiểm tra và xác nhận chưa giao'
                }
                onClick={(e) => onToggleUnreceivedChecked(e, po)}
                className={cn(
                  'group/btn inline-flex items-center justify-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-semibold active:scale-[0.96] transition-[background-color,color,transform] duration-micro ease-spring disabled:opacity-60 cursor-pointer',
                  isUnreceivedChecked
                    ? 'bg-amber-500/14 dark:bg-amber-500/20 text-[#b45309] dark:text-[#fbbf24] hover:bg-amber-600 dark:hover:bg-amber-500 hover:text-white'
                    : 'bg-[#eceef2] dark:bg-[#2e2e36] text-[#3a3a3c] dark:text-[#d1d1d6] hover:bg-amber-500/14 dark:hover:bg-amber-500/22 hover:text-[#b45309] dark:hover:text-[#fbbf24]'
                )}
              >
                {isUnreceivedChecked ? (
                  <SFCheckmark size={9.5} className="shrink-0" />
                ) : (
                  <SFClockFill size={9.5} className="shrink-0" />
                )}
                <span>{isUnreceivedChecked ? 'Đã check' : 'Chưa check'}</span>
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center justify-center h-7 px-3 rounded-full text-[11px] font-semibold bg-[#eceef2] dark:bg-[#2e2e36] text-[#1d1d1f] dark:text-[#f5f5f7] group-hover:bg-[#0071e3]/14 group-hover:text-[#0066cc] dark:group-hover:bg-[#0a84ff]/22 dark:group-hover:text-[#64d2ff] transition-colors duration-micro">
              Chi tiết
            </span>
          )}
        </td>
      </tr>
    );
  }
);

PODesktopRow.displayName = 'PODesktopRow';

export const POMobileCard: React.FC<PORowProps> = React.memo(
  ({ row, checked, isBusy, onSelect, onToggleCheck, onDragStartPO, onQuickMarkReceived, onToggleUnreceivedChecked }) => {
    const { po, status, cleanPoNumber, firstItemCode, firstItemName, deliveryDateLabel, grandTotalLabel, isPending, overdueDays, folderName, folderColor } = row;
    const badge = PO_STATUS_BADGE[status];
    const isUnreceivedChecked = Boolean(isPending && po.unreceivedCheckedAt);

    return (
      <div
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          if (onDragStartPO) {
            onDragStartPO(e, po.id);
          } else {
            writeDraggedPOs(e.dataTransfer, [po.id]);
          }
        }}
        onClick={() => onSelect(po.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(po.id);
          }
        }}
        className={cn(
          'po-row-perf p-4 space-y-2 transition-colors duration-micro cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5AC8FA]',
          checked
            ? 'bg-[var(--fm-surface-row-selected)] hover:bg-[#dcebff] dark:hover:bg-[#1d334f]'
            : 'bg-white dark:bg-[#1c1c1e] hover:bg-[#f2f6fc] dark:hover:bg-[#26262e] active:bg-black/[0.03] dark:active:bg-white/[0.05]'
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 min-w-0">
            <span
              onClick={(e) => onToggleCheck(e, po.id)}
              className="inline-flex items-center justify-center w-6 h-6 -ml-1 rounded-full shrink-0"
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => {}}
                aria-label={`Chọn đơn ${cleanPoNumber}`}
                className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] accent-[#0071e3] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100"
              />
            </span>
            {po.needsReview && (
              <span title="Cần kiểm tra đối soát toán học" className="inline-flex items-center shrink-0">
                <SFExclamationmarkTriangleFill size={12.5} className="text-amber-500" />
              </span>
            )}
            <QuickCopyChip
              value={cleanPoNumber}
              copyValue={cleanPoNumber}
              label="số PO"
              size="sm"
              stopPropagation
              noTruncate
            />
            {folderName && (
              <span className="inline-flex items-center gap-1 max-w-[120px] px-1.5 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-[10.5px] font-medium text-[#515154] dark:text-[#d1d1d6]">
                <SFFolderFill size={9.5} style={{ color: folderColor || '#0071e3' }} className="shrink-0" />
                <span className="truncate">{folderName}</span>
              </span>
            )}
          </div>
          <span className={cn('px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap', badge.className)}>
            {badge.label}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {po.vendorCode && (
            <QuickCopyChip
              value={po.vendorCode}
              label="mã NCC"
              size="sm"
              stopPropagation
              className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]"
            />
          )}
          <span className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
            {po.vendorName || 'Chưa rõ NCC'}
          </span>
        </div>
        {firstItemCode && (
          <div className="flex items-center gap-1.5">
            <QuickCopyChip
              value={firstItemCode}
              label="mã hàng"
              size="xs"
              stopPropagation
            />
            <span className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate">
              {firstItemName}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6]">
          <span className="tabular-nums">
            Giao: {deliveryDateLabel}
            {status === 'overdue' && overdueDays > 0 && (
              <span className="ml-1.5 font-semibold text-rose-600 dark:text-rose-400">
                (Trễ {overdueDays} ngày)
              </span>
            )}
          </span>
          <span className="font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums">
            {grandTotalLabel}
          </span>
        </div>
        {isPending && (
          <div className="pt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={(e) => onQuickMarkReceived(e, po)}
              className="group/btn inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[12px] font-semibold bg-emerald-500/14 dark:bg-emerald-500/20 text-[#047857] dark:text-[#34d399] hover:bg-emerald-600 dark:hover:bg-emerald-500 hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-200 ease-spring disabled:opacity-60 cursor-pointer"
            >
              <SFCheckmark size={11} className="transition-transform duration-200 ease-spring group-hover/btn:scale-110" />
              <span>Đã nhận</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              aria-pressed={isUnreceivedChecked}
              onClick={(e) => onToggleUnreceivedChecked(e, po)}
              className={cn(
                'group/btn inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[12px] font-semibold active:scale-[0.96] transition-[background-color,color,transform] duration-200 ease-spring disabled:opacity-60 cursor-pointer',
                isUnreceivedChecked
                  ? 'bg-amber-500/14 dark:bg-amber-500/20 text-[#b45309] dark:text-[#fbbf24] hover:bg-amber-600 dark:hover:bg-amber-500 hover:text-white'
                  : 'bg-[#eceef2] dark:bg-[#2e2e36] text-[#3a3a3c] dark:text-[#d1d1d6] hover:bg-amber-500/14 dark:hover:bg-amber-500/22 hover:text-[#b45309] dark:hover:text-[#fbbf24]'
              )}
            >
              {isUnreceivedChecked ? (
                <SFCheckmark size={11} className="transition-transform duration-200 ease-spring group-hover/btn:scale-110" />
              ) : (
                <SFClockFill size={11} className="transition-transform duration-200 ease-spring group-hover/btn:scale-110 group-hover/btn:-rotate-12" />
              )}
              <span>{isUnreceivedChecked ? 'Đã check' : 'Chưa check'}</span>
            </button>
          </div>
        )}
      </div>
    );
  }
);

POMobileCard.displayName = 'POMobileCard';
