import React from 'react';
import { SFCheckmark, SFExclamationmarkTriangleFill } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';
import type { POComputedStatus, PurchaseOrderRecord } from '@/types/po';
import { QuickCopyChip } from './QuickCopyChip';

export const PO_STATUS_BADGE: Record<POComputedStatus, { label: string; className: string }> = {
  due_today: {
    label: 'Giao hôm nay',
    className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30',
  },
  overdue: {
    label: 'Quá hạn',
    className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30',
  },
  scheduled: {
    label: 'Chờ giao',
    className: 'bg-[#0071e3]/12 text-[#0066cc] dark:text-[#4da6ff] border border-[#0071e3]/25',
  },
  partially_received: {
    label: 'Về một phần',
    className: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30',
  },
  received: {
    label: 'Đã nhận đủ',
    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
  },
  cancelled: {
    label: 'Đã huỷ',
    className: 'bg-black/[0.06] dark:bg-white/10 text-[#6e6e73] dark:text-[#a1a1a6] border border-black/10 dark:border-white/10',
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
  isPending: boolean;
  branchLabel: string;
  vendorNameTrimmed: string;
  searchBlob: string;
}

interface PORowProps {
  row: PreparedPORow;
  checked: boolean;
  isBusy: boolean;
  onSelect: (id: string) => void;
  onToggleCheck: (e: React.MouseEvent, id: string) => void;
  onQuickMarkReceived: (e: React.MouseEvent, po: PurchaseOrderRecord) => void;
}

export const PODesktopRow: React.FC<PORowProps> = React.memo(
  ({ row, checked, isBusy, onSelect, onToggleCheck, onQuickMarkReceived }) => {
    const { po, status, cleanPoNumber, totalQtyLabel, firstItemCode, firstItemName, deliveryDateLabel, documentDateLabel, grandTotalLabel, isPending } = row;
    const badge = PO_STATUS_BADGE[status];

    return (
      <tr
        onClick={() => onSelect(po.id)}
        className="po-row-perf hover:bg-[#f5f7fa]/85 dark:hover:bg-white/[0.03] transition-colors duration-micro cursor-pointer"
      >
        <td className="w-10 px-2 py-3 text-center" onClick={(e) => onToggleCheck(e, po.id)}>
          <input
            type="checkbox"
            checked={checked}
            onChange={() => {}}
            aria-label={`Chọn đơn ${cleanPoNumber}`}
            className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] accent-[#0071e3] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 align-middle"
          />
        </td>
        <td className="py-3 px-3.5 align-middle">
          <div className="flex items-center gap-1.5">
            <QuickCopyChip
              value={cleanPoNumber}
              copyValue={cleanPoNumber}
              label="số PO"
              size="sm"
              stopPropagation
            />
            {po.needsReview && (
              <span title="Cần kiểm tra đối soát toán học">
                <SFExclamationmarkTriangleFill size={13} className="text-amber-500 shrink-0" />
              </span>
            )}
          </div>
          {po.note && (
            <div className="mt-0.5 pl-1.5 text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate max-w-[155px]">
              {po.note}
            </div>
          )}
        </td>
        <td className="py-3 px-3.5 align-middle max-w-[260px]">
          <div className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
            {po.vendorName || 'Chưa rõ NCC'}
          </div>
          <div className="mt-0.5">
            {po.vendorCode ? (
              <QuickCopyChip
                value={po.vendorCode}
                label="mã NCC"
                size="xs"
                stopPropagation
              />
            ) : (
              <span className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6]">-</span>
            )}
          </div>
        </td>
        <td className="py-3 px-3.5 align-middle whitespace-nowrap">
          <div
            className={cn(
              'font-semibold tabular-nums',
              status === 'overdue'
                ? 'text-rose-600 dark:text-rose-400'
                : status === 'due_today'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-[#1d1d1f] dark:text-[#f5f5f7]'
            )}
          >
            {deliveryDateLabel}
          </div>
          <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
            Đặt: {documentDateLabel}
          </div>
        </td>
        <td className="py-3 px-3.5 align-middle max-w-[250px]">
          <div className="text-[#1d1d1f] dark:text-[#f5f5f7] truncate font-medium">
            {firstItemName}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
            {firstItemCode && (
              <QuickCopyChip
                value={firstItemCode}
                label="mã hàng"
                size="xs"
                stopPropagation
              />
            )}
            <span>
              {po.items.length} SKU · SL {totalQtyLabel}
            </span>
          </div>
        </td>
        <td className="py-3 px-3.5 align-middle text-right font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
          {grandTotalLabel}
        </td>
        <td className="py-3 px-3.5 align-middle whitespace-nowrap">
          <span className={cn('px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold', badge.className)}>
            {badge.label}
          </span>
        </td>
        <td className="py-3 px-4 align-middle text-right whitespace-nowrap border-l border-black/[0.045] dark:border-white/[0.055]">
          {isPending ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={(e) => onQuickMarkReceived(e, po)}
              className="inline-flex items-center gap-1 h-7 px-3 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] disabled:opacity-60 cursor-pointer"
            >
              <SFCheckmark size={11} />
              Đã về đủ
            </button>
          ) : (
            <span className="text-[12px] font-semibold text-[#0071e3] dark:text-[#4da6ff]">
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
  ({ row, isBusy, onSelect, onQuickMarkReceived }) => {
    const { po, status, cleanPoNumber, firstItemCode, firstItemName, deliveryDateLabel, grandTotalLabel, isPending } = row;
    const badge = PO_STATUS_BADGE[status];

    return (
      <div
        onClick={() => onSelect(po.id)}
        className="po-row-perf p-4 space-y-2 active:bg-black/[0.03] dark:active:bg-white/[0.04] cursor-pointer"
      >
        <div className="flex items-center justify-between gap-2">
          <QuickCopyChip
            value={cleanPoNumber}
            copyValue={cleanPoNumber}
            label="số PO"
            size="sm"
            stopPropagation
          />
          <span className={cn('px-2.5 py-0.5 rounded-full text-[11px] font-semibold', badge.className)}>
            {badge.label}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
            {po.vendorName || 'Chưa rõ NCC'}
          </span>
          {po.vendorCode && (
            <QuickCopyChip
              value={po.vendorCode}
              label="mã NCC"
              size="xs"
              stopPropagation
            />
          )}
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
          <span>Giao: {deliveryDateLabel}</span>
          <span className="font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums">
            {grandTotalLabel}
          </span>
        </div>
        {isPending && (
          <div className="pt-1">
            <button
              type="button"
              disabled={isBusy}
              onClick={(e) => onQuickMarkReceived(e, po)}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-emerald-600 text-white text-[12px] font-semibold transition-transform duration-micro ease-spring active:scale-[0.96] cursor-pointer"
            >
              <SFCheckmark size={11} />
              Xác nhận đã về đủ
            </button>
          </div>
        )}
      </div>
    );
  }
);

POMobileCard.displayName = 'POMobileCard';
