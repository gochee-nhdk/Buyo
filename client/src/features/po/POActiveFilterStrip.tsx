import React from 'react';
import { SFXmark } from '@/components/ui/AppleIcon';
import type { POComputedStatus } from '@/types/po';
import { formatISODateVi } from '@/services/poParser';
import { hasActivePoNumberFilter, parsePoNumberTokens, type PONumberFilterState } from './poNumberFilterUtils';

export type POSortKey = 'poNumber' | 'branch' | 'vendorName' | 'deliveryDate' | 'grandTotal' | 'status';
export type POSortDir = 'asc' | 'desc';
export type PODatePreset = 'all' | 'today' | 'next_7_days' | 'this_month' | 'overdue' | 'custom';
export type POAmountTier = 'all' | 'under_5m' | '5m_20m' | '20m_50m' | 'over_50m';
export type POUnreceivedCheckFilter = 'all' | 'unchecked' | 'checked_unreceived';

const DATE_PRESET_LABELS: Record<PODatePreset, string> = {
  all: 'Tất cả',
  today: 'Giao hôm nay',
  next_7_days: '7 ngày tới',
  this_month: 'Tháng này',
  overdue: 'Quá hạn',
  custom: 'Khoảng ngày',
};

const AMOUNT_TIER_LABELS: Record<POAmountTier, string> = {
  all: 'Tất cả',
  under_5m: 'Dưới 5 triệu',
  '5m_20m': '5 - 20 triệu',
  '20m_50m': '20 - 50 triệu',
  over_50m: 'Trên 50 triệu',
};

const STATUS_LABELS: Record<POComputedStatus, string> = {
  overdue: 'Quá hạn',
  due_today: 'Giao hôm nay',
  scheduled: 'Chờ giao',
  partially_received: 'Về một phần',
  received: 'Đã nhận đủ',
  cancelled: 'Đã huỷ',
};

const SORT_LABELS: Record<POSortKey, string> = {
  poNumber: 'Số PO',
  branch: 'Chi nhánh / Kho',
  vendorName: 'Nhà cung cấp',
  deliveryDate: 'Ngày giao',
  grandTotal: 'Tổng tiền',
  status: 'Trạng thái',
};

export interface POActiveFilterStripProps {
  branchFilter: string;
  vendorFilter: string;
  datePreset: PODatePreset;
  dateFrom: string;
  dateTo: string;
  amountTier: POAmountTier;
  statusFilters: POComputedStatus[];
  checkFilter: POUnreceivedCheckFilter;
  poNumberFilter: PONumberFilterState;
  sortKey: POSortKey | null;
  sortDir: POSortDir;
  filteredCount: number;
  totalCount: number;
  onClearBranch: () => void;
  onClearVendor: () => void;
  onClearDate: () => void;
  onClearAmount: () => void;
  onToggleStatus: (st: POComputedStatus) => void;
  onClearCheckFilter: () => void;
  onClearPoNumberFilter: (part: 'query' | 'range' | 'prefix' | 'note') => void;
  onClearSort: () => void;
  onResetAll: () => void;
}

const Chip: React.FC<{ label: string; value: string; onRemove: () => void }> = ({
  label,
  value,
  onRemove,
}) => (
  <span className="inline-flex items-center gap-1.5 h-7 pl-2.5 pr-1.5 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/20 text-[12px] font-medium transition-[background-color,transform] duration-micro ease-spring">
    <span className="text-[#555558] dark:text-[#c7c7cc] font-medium">{label}:</span>
    <span className="font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] max-w-[160px] truncate">{value}</span>
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Bỏ lọc ${label}`}
      className="w-4 h-4 rounded-full flex items-center justify-center hover:bg-black/10 dark:hover:bg-white/18 text-[#555558] dark:text-[#c7c7cc] hover:text-[#1d1d1f] dark:hover:text-white transition-colors duration-micro cursor-pointer"
    >
      <SFXmark size={9} />
    </button>
  </span>
);

export const POActiveFilterStrip: React.FC<POActiveFilterStripProps> = ({
  branchFilter,
  vendorFilter,
  datePreset,
  dateFrom,
  dateTo,
  amountTier,
  statusFilters,
  checkFilter,
  poNumberFilter,
  sortKey,
  sortDir,
  filteredCount,
  totalCount,
  onClearBranch,
  onClearVendor,
  onClearDate,
  onClearAmount,
  onToggleStatus,
  onClearCheckFilter,
  onClearPoNumberFilter,
  onClearSort,
  onResetAll,
}) => {
  const poFilterActive = hasActivePoNumberFilter(poNumberFilter);
  const poTokens = parsePoNumberTokens(poNumberFilter.query);
  const hasAny =
    branchFilter !== 'all' ||
    vendorFilter !== 'all' ||
    datePreset !== 'all' ||
    amountTier !== 'all' ||
    statusFilters.length > 0 ||
    checkFilter !== 'all' ||
    poFilterActive ||
    sortKey !== null;

  if (!hasAny) return null;

  const dateText =
    datePreset === 'custom'
      ? `${dateFrom ? formatISODateVi(dateFrom) : '...'} - ${dateTo ? formatISODateVi(dateTo) : '...'}`
      : DATE_PRESET_LABELS[datePreset];

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-[16px] bg-[var(--fm-surface-card)] shadow-[var(--fm-shadow-sm),0_0_0_1px_rgba(15,23,42,0.06)] dark:shadow-[var(--fm-shadow-sm),0_0_0_1px_rgba(255,255,255,0.08)] page-glide-enter">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1.5 mr-1">
          <span className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Đang lọc</span>
          <span className="px-1.5 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.1] text-[11px] font-semibold text-[#555558] dark:text-[#d1d1d6] tabular-nums">
            {filteredCount}/{totalCount}
          </span>
        </span>
        {branchFilter !== 'all' && (
          <Chip label="Kho" value={branchFilter} onRemove={onClearBranch} />
        )}
        {vendorFilter !== 'all' && (
          <Chip label="NCC" value={vendorFilter} onRemove={onClearVendor} />
        )}
        {datePreset !== 'all' && (
          <Chip label="Ngày giao" value={dateText} onRemove={onClearDate} />
        )}
        {amountTier !== 'all' && (
          <Chip label="Tổng tiền" value={AMOUNT_TIER_LABELS[amountTier]} onRemove={onClearAmount} />
        )}
        {statusFilters.map((st) => (
          <Chip
            key={st}
            label="Trạng thái"
            value={STATUS_LABELS[st]}
            onRemove={() => onToggleStatus(st)}
          />
        ))}
        {checkFilter !== 'all' && (
          <Chip
            label="Kiểm tra giao"
            value={checkFilter === 'checked_unreceived' ? 'Đã check · Chưa giao' : 'Chưa check'}
            onRemove={onClearCheckFilter}
          />
        )}
        {poNumberFilter.query.trim() && (
          <Chip
            label="Số PO"
            value={poTokens.length > 1 ? `${poTokens.length} mã / khoảng` : poNumberFilter.query.trim()}
            onRemove={() => onClearPoNumberFilter('query')}
          />
        )}
        {(poNumberFilter.from.trim() || poNumberFilter.to.trim()) && (
          <Chip
            label="Khoảng PO"
            value={`${poNumberFilter.from.trim() || '...'} - ${poNumberFilter.to.trim() || '...'}`}
            onRemove={() => onClearPoNumberFilter('range')}
          />
        )}
        {poNumberFilter.prefix !== 'all' && (
          <Chip
            label="Đầu số PO"
            value={poNumberFilter.prefix}
            onRemove={() => onClearPoNumberFilter('prefix')}
          />
        )}
        {poNumberFilter.hasNoteOnly && (
          <Chip
            label="Ghi chú"
            value="Có ghi chú"
            onRemove={() => onClearPoNumberFilter('note')}
          />
        )}
        {sortKey && (
          <Chip
            label="Sắp xếp"
            value={`${SORT_LABELS[sortKey]} (${sortDir === 'asc' ? 'Tăng dần' : 'Giảm dần'})`}
            onRemove={onClearSort}
          />
        )}
      </div>

      <button
        type="button"
        onClick={onResetAll}
        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[12px] font-semibold text-[#0071e3] dark:text-[#4da6ff] hover:bg-[#0071e3]/10 dark:hover:bg-[#0a84ff]/15 transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer shrink-0"
      >
        <SFXmark size={10} />
        Xoá tất cả bộ lọc
      </button>
    </div>
  );
};
