import React from 'react';
import { SFCheckmark, SFClockFill, SFExclamationmarkTriangleFill } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';
import type { POComputedStatus, PurchaseOrderRecord } from '@/types/po';
import { QuickCopyChip } from './QuickCopyChip';

export const PO_STATUS_BADGE: Record<POComputedStatus, { label: string; className: string }> = {
  due_today: {
    label: 'Giao hôm nay',
    className: 'bg-amber-500/14 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300',
  },
  overdue: {
    label: 'Quá hạn',
    className: 'bg-rose-500/14 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300',
  },
  scheduled: {
    label: 'Chờ giao',
    className: 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64d2ff]',
  },
  partially_received: {
    label: 'Về một phần',
    className: 'bg-indigo-500/14 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300',
  },
  received: {
    label: 'Đã nhận đủ',
    className: 'bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
  },
  cancelled: {
    label: 'Đã huỷ',
    className: 'bg-black/[0.06] dark:bg-white/[0.1] text-[#6e6e73] dark:text-[#a1a1a6]',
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
  overdueDays: number;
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
  onToggleUnreceivedChecked: (e: React.MouseEvent, po: PurchaseOrderRecord) => void;
}

function formatShortCheckTime(iso?: string | null): string {
  if (!iso) return '';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const PODesktopRow: React.FC<PORowProps> = React.memo(
  ({ row, checked, isBusy, onSelect, onToggleCheck, onQuickMarkReceived, onToggleUnreceivedChecked }) => {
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
      isPending,
      overdueDays,
    } = row;
    const badge = PO_STATUS_BADGE[status];
    const isUnreceivedChecked = Boolean(isPending && po.unreceivedCheckedAt);
    const checkedTimeLabel = isUnreceivedChecked ? formatShortCheckTime(po.unreceivedCheckedAt) : '';

    return (
      <tr
        tabIndex={0}
        onClick={() => onSelect(po.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(po.id);
          }
        }}
        className={cn(
          'group transition-colors duration-micro cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5AC8FA]',
          checked
            ? 'bg-[#ebf3fc] dark:bg-[#172536] hover:bg-[#e1eefc] dark:hover:bg-[#1e324a]'
            : 'bg-white dark:bg-[#141418] hover:bg-[#f2f5fa] dark:hover:bg-[#262630]'
        )}
      >
        <td className="w-11 min-w-[44px] pl-4 pr-2 py-2.5 text-center" onClick={(e) => onToggleCheck(e, po.id)}>
          <input
            type="checkbox"
            checked={checked}
            onChange={() => {}}
            aria-label={`Chọn đơn ${cleanPoNumber}`}
            className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] accent-[#0071e3] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 align-middle"
          />
        </td>
        <td className="w-[118px] max-w-[136px] py-2.5 px-2.5 align-middle whitespace-nowrap">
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
            <div className="mt-0.5 pl-1.5 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] truncate max-w-[116px]">
              {po.note}
            </div>
          )}
        </td>
        <td className="min-w-[220px] max-w-[320px] xl:max-w-[380px] py-2.5 px-2.5 align-middle">
          <div className="flex items-center gap-1.5">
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
          <div className="mt-0.5 text-[12px] font-medium text-[#515154] dark:text-[#c7c7cc] truncate">
            {po.vendorName || 'Chưa rõ NCC'}
          </div>
        </td>
        <td className="w-[116px] py-2.5 px-2.5 align-middle whitespace-nowrap">
          <div
            className={cn(
              'font-semibold tabular-nums text-[13px]',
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
        <td className="min-w-[220px] max-w-[320px] xl:max-w-[380px] py-2.5 px-2.5 align-middle">
          <div className="text-[#1d1d1f] dark:text-[#f5f5f7] truncate font-medium text-[13px]">
            {firstItemName}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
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
        <td className="w-[132px] py-2.5 px-2.5 align-middle text-right font-semibold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
          {grandTotalLabel}
        </td>
        <td className="w-[156px] py-2.5 px-2.5 align-middle whitespace-nowrap">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn('px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold', badge.className)}>
              {badge.label}
            </span>
            {isUnreceivedChecked && (
              <span
                title={checkedTimeLabel ? `Đã kiểm tra xác nhận chưa giao lúc ${checkedTimeLabel}` : 'Đã kiểm tra xác nhận chưa giao'}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-500/12 text-amber-700 dark:text-amber-300"
              >
                <SFClockFill size={9} />
                Đã check
              </span>
            )}
          </div>
        </td>
        <td
          className={cn(
            'sticky right-0 z-10 py-2.5 px-4 align-middle text-center whitespace-nowrap border-l border-black/[0.06] dark:border-white/[0.08] dark:group-hover:border-white/[0.13] transition-colors duration-micro',
            checked
              ? 'bg-[#ebf3fc] dark:bg-[#172536] group-hover:bg-[#e1eefc] dark:group-hover:bg-[#1e324a]'
              : 'bg-white dark:bg-[#141418] group-hover:bg-[#f2f5fa] dark:group-hover:bg-[#262630]'
          )}
        >
          {isPending ? (
            <div className="inline-flex items-center justify-center gap-2">
              <button
                type="button"
                disabled={isBusy}
                title="Đánh dấu đơn đã nhận đủ hàng"
                onClick={(e) => onQuickMarkReceived(e, po)}
                className="group/btn inline-flex items-center justify-center gap-1.5 min-w-[88px] h-7 px-3 rounded-full text-[11.5px] font-semibold bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 dark:hover:bg-emerald-600 hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-200 ease-spring disabled:opacity-60 cursor-pointer"
              >
                <SFCheckmark size={10.5} className="transition-transform duration-200 ease-spring group-hover/btn:scale-110 shrink-0" />
                <span>Đã nhận</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                aria-pressed={isUnreceivedChecked}
                title={isUnreceivedChecked ? 'Đã check xác nhận chưa giao (nhấn để bỏ đánh dấu)' : 'Đánh dấu đã kiểm tra và xác nhận chưa giao'}
                onClick={(e) => onToggleUnreceivedChecked(e, po)}
                className={cn(
                  'group/btn inline-flex items-center justify-center gap-1.5 min-w-[88px] h-7 px-3 rounded-full text-[11.5px] font-semibold hover:bg-amber-600 dark:hover:bg-amber-600 hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-200 ease-spring disabled:opacity-60 cursor-pointer',
                  isUnreceivedChecked
                    ? 'bg-amber-500/16 dark:bg-amber-500/24 text-amber-700 dark:text-amber-300'
                    : 'bg-black/[0.05] dark:bg-white/[0.09] text-[#3a3a3c] dark:text-[#e5e5ea]'
                )}
              >
                {isUnreceivedChecked ? (
                  <SFCheckmark size={10} className="transition-transform duration-200 ease-spring group-hover/btn:scale-110 shrink-0" />
                ) : (
                  <SFClockFill size={10} className="transition-transform duration-200 ease-spring group-hover/btn:scale-110 group-hover/btn:-rotate-12 shrink-0" />
                )}
                <span>{isUnreceivedChecked ? 'Đã check' : 'Chưa giao'}</span>
              </button>
            </div>
          ) : (
            <span className="inline-flex items-center justify-center h-7 px-3 rounded-full text-[11.5px] font-semibold bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 text-[#0071e3] dark:text-[#64b5ff]">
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
  ({ row, isBusy, onSelect, onQuickMarkReceived, onToggleUnreceivedChecked }) => {
    const { po, status, cleanPoNumber, firstItemCode, firstItemName, deliveryDateLabel, grandTotalLabel, isPending, overdueDays } = row;
    const badge = PO_STATUS_BADGE[status];
    const isUnreceivedChecked = Boolean(isPending && po.unreceivedCheckedAt);

    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(po.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(po.id);
          }
        }}
        className="po-row-perf p-4 space-y-2 hover:bg-[#f5f7fa] dark:hover:bg-[#22222b] active:bg-black/[0.03] dark:active:bg-white/[0.05] transition-colors duration-micro cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5AC8FA]"
      >
        <div className="flex items-center justify-between gap-2">
          <QuickCopyChip
            value={cleanPoNumber}
            copyValue={cleanPoNumber}
            label="số PO"
            size="sm"
            stopPropagation
          />
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {isUnreceivedChecked && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-500/12 text-amber-700 dark:text-amber-300">
                <SFClockFill size={9.5} />
                Đã check
              </span>
            )}
            <span className={cn('px-2.5 py-0.5 rounded-full text-[11px] font-semibold', badge.className)}>
              {badge.label}
            </span>
          </div>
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
              className="group/btn inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[12px] font-semibold bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 dark:hover:bg-emerald-600 hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-200 ease-spring disabled:opacity-60 cursor-pointer"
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
                'group/btn inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[12px] font-semibold hover:bg-amber-600 dark:hover:bg-amber-600 hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-200 ease-spring disabled:opacity-60 cursor-pointer',
                isUnreceivedChecked
                  ? 'bg-amber-500/16 dark:bg-amber-500/24 text-amber-700 dark:text-amber-300'
                  : 'bg-black/[0.05] dark:bg-white/[0.09] text-[#3a3a3c] dark:text-[#e5e5ea]'
              )}
            >
              {isUnreceivedChecked ? (
                <SFCheckmark size={11} className="transition-transform duration-200 ease-spring group-hover/btn:scale-110" />
              ) : (
                <SFClockFill size={11} className="transition-transform duration-200 ease-spring group-hover/btn:scale-110 group-hover/btn:-rotate-12" />
              )}
              <span>{isUnreceivedChecked ? 'Đã check' : 'Chưa giao'}</span>
            </button>
          </div>
        )}
      </div>
    );
  }
);

POMobileCard.displayName = 'POMobileCard';
