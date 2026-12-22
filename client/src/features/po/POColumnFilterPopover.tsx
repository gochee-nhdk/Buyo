import React from 'react';
import { SFCheckmark, SFMagnifyingglass, SFXmark } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';
import type { POComputedStatus } from '@/types/po';
import type { POAmountTier, PODatePreset } from './POActiveFilterStrip';

export type POColumnPopoverKey = 'branch' | 'vendor' | 'deliveryDate' | 'grandTotal' | 'status';

export interface POColumnFilterPopoverProps {
  openPopover: POColumnPopoverKey | null;
  popoverPos: { top: number; left: number };
  popoverRef: React.RefObject<HTMLDivElement | null>;
  uniqueBranches: string[];
  branchFilter: string;
  setBranchFilter: (v: string) => void;
  filteredVendors: string[];
  vendorFilter: string;
  setVendorFilter: (v: string) => void;
  vendorSearch: string;
  setVendorSearch: (v: string) => void;
  datePreset: PODatePreset;
  setDatePreset: (v: PODatePreset) => void;
  dateFrom: string;
  setDateFrom: (v: string) => void;
  dateTo: string;
  setDateTo: (v: string) => void;
  amountTier: POAmountTier;
  setAmountTier: (v: POAmountTier) => void;
  statusFilters: POComputedStatus[];
  onToggleStatus: (st: POComputedStatus) => void;
  onClearStatus: () => void;
  onlyNeedsReview: boolean;
  setOnlyNeedsReview: (v: boolean) => void;
  onClose: () => void;
}

const DATE_OPTIONS: Array<{ id: PODatePreset; label: string }> = [
  { id: 'all', label: 'Tất cả ngày giao' },
  { id: 'today', label: 'Giao hôm nay' },
  { id: 'next_7_days', label: 'Trong 7 ngày tới' },
  { id: 'this_month', label: 'Trong tháng này' },
  { id: 'overdue', label: 'Đã quá hạn giao' },
];

const AMOUNT_OPTIONS: Array<{ id: POAmountTier; label: string }> = [
  { id: 'all', label: 'Tất cả giá trị' },
  { id: 'under_5m', label: 'Dưới 5 triệu' },
  { id: '5m_20m', label: 'Từ 5 đến 20 triệu' },
  { id: '20m_50m', label: 'Từ 20 đến 50 triệu' },
  { id: 'over_50m', label: 'Trên 50 triệu' },
];

const STATUS_OPTIONS: Array<{ id: POComputedStatus; label: string; dot: string }> = [
  { id: 'overdue', label: 'Quá hạn', dot: 'bg-rose-500' },
  { id: 'due_today', label: 'Giao hôm nay', dot: 'bg-amber-500' },
  { id: 'scheduled', label: 'Chờ giao', dot: 'bg-[#0071e3]' },
  { id: 'partially_received', label: 'Nhận một phần', dot: 'bg-indigo-500' },
  { id: 'received', label: 'Đã nhận đủ', dot: 'bg-emerald-500' },
  { id: 'cancelled', label: 'Đã huỷ', dot: 'bg-slate-400' },
];

const TITLES: Record<POColumnPopoverKey, string> = {
  branch: 'Lọc theo Kho & Đối soát',
  vendor: 'Lọc theo Nhà Cung Cấp',
  deliveryDate: 'Lọc theo Ngày Giao',
  grandTotal: 'Lọc theo Tổng Tiền Hàng',
  status: 'Lọc theo Trạng Thái',
};

export const POColumnFilterPopover: React.FC<POColumnFilterPopoverProps> = ({
  openPopover,
  popoverPos,
  popoverRef,
  uniqueBranches,
  branchFilter,
  setBranchFilter,
  filteredVendors,
  vendorFilter,
  setVendorFilter,
  vendorSearch,
  setVendorSearch,
  datePreset,
  setDatePreset,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  amountTier,
  setAmountTier,
  statusFilters,
  onToggleStatus,
  onClearStatus,
  onlyNeedsReview,
  setOnlyNeedsReview,
  onClose,
}) => {
  if (!openPopover) return null;

  const optionBtn = (active: boolean) =>
    cn(
      'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[11px] text-[13px] text-left transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer',
      active
        ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64b5ff] font-semibold'
        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] font-medium'
    );

  return (
    <div
      ref={popoverRef}
      style={{ top: popoverPos.top, left: popoverPos.left }}
      className="fixed z-50 w-[272px] rounded-[18px] bg-white dark:bg-[#1c1c1e] border border-black/[0.09] dark:border-white/[0.14] shadow-[0_18px_46px_rgba(0,0,0,0.14)] dark:shadow-[0_18px_46px_rgba(0,0,0,0.55)] p-3 animate-fade-in-up"
    >
      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-black/[0.06] dark:border-white/[0.08]">
        <span className="text-[12.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.01em]">
          {TITLES[openPopover]}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng bộ lọc"
          className="w-6 h-6 rounded-full flex items-center justify-center text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors duration-micro cursor-pointer"
        >
          <SFXmark size={10} />
        </button>
      </div>

      {openPopover === 'branch' && (
        <div className="space-y-1 max-h-64 overflow-y-auto scrollbar-thin">
          <button
            type="button"
            onClick={() => { setBranchFilter('all'); onClose(); }}
            className={optionBtn(branchFilter === 'all')}
          >
            <span>Tất cả kho nhận</span>
            {branchFilter === 'all' && <SFCheckmark size={12} />}
          </button>
          {uniqueBranches.map((br) => (
            <button
              key={br}
              type="button"
              onClick={() => { setBranchFilter(br); onClose(); }}
              className={optionBtn(branchFilter === br)}
            >
              <span className="truncate">{br}</span>
              {branchFilter === br && <SFCheckmark size={12} />}
            </button>
          ))}
          <div className="pt-2 mt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => setOnlyNeedsReview(!onlyNeedsReview)}
              className={optionBtn(onlyNeedsReview)}
            >
              <span>Chỉ hiện đơn cần kiểm tra</span>
              {onlyNeedsReview && <SFCheckmark size={12} />}
            </button>
          </div>
        </div>
      )}

      {openPopover === 'vendor' && (
        <div className="space-y-2">
          <div className="relative">
            <SFMagnifyingglass
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6e6e73] pointer-events-none"
            />
            <input
              type="text"
              value={vendorSearch}
              onChange={(e) => setVendorSearch(e.target.value)}
              placeholder="Tìm nhanh NCC..."
              className="w-full h-8 pl-8 pr-2.5 rounded-[10px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-transparent focus:border-[#0071e3] text-[12.5px] text-[#1d1d1f] dark:text-[#f5f5f7] outline-none"
            />
          </div>
          <div className="space-y-0.5 max-h-56 overflow-y-auto scrollbar-thin">
            <button
              type="button"
              onClick={() => { setVendorFilter('all'); onClose(); }}
              className={optionBtn(vendorFilter === 'all')}
            >
              <span>Tất cả nhà cung cấp</span>
              {vendorFilter === 'all' && <SFCheckmark size={12} />}
            </button>
            {filteredVendors.length === 0 ? (
              <div className="py-4 text-center text-[12px] text-[#6e6e73] dark:text-[#a1a1a6]">
                Không có NCC phù hợp
              </div>
            ) : (
              filteredVendors.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => { setVendorFilter(v); onClose(); }}
                  className={optionBtn(vendorFilter === v)}
                >
                  <span className="truncate">{v}</span>
                  {vendorFilter === v && <SFCheckmark size={12} />}
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {openPopover === 'deliveryDate' && (
        <div className="space-y-1">
          {DATE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => { setDatePreset(opt.id); onClose(); }}
              className={optionBtn(datePreset === opt.id)}
            >
              <span>{opt.label}</span>
              {datePreset === opt.id && <SFCheckmark size={12} />}
            </button>
          ))}
          <div className="pt-2 mt-1.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
            <div className="text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
              Chọn khoảng ngày tuỳ chỉnh
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => { setDateFrom(e.target.value); setDatePreset('custom'); }}
                aria-label="Từ ngày giao"
                className="h-8 px-2 rounded-[9px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.1] text-[11.5px] text-[#1d1d1f] dark:text-[#f5f5f7] outline-none focus:border-[#0071e3]"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => { setDateTo(e.target.value); setDatePreset('custom'); }}
                aria-label="Đến ngày giao"
                className="h-8 px-2 rounded-[9px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border border-black/[0.08] dark:border-white/[0.1] text-[11.5px] text-[#1d1d1f] dark:text-[#f5f5f7] outline-none focus:border-[#0071e3]"
              />
            </div>
          </div>
        </div>
      )}

      {openPopover === 'grandTotal' && (
        <div className="space-y-1">
          {AMOUNT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => { setAmountTier(opt.id); onClose(); }}
              className={optionBtn(amountTier === opt.id)}
            >
              <span>{opt.label}</span>
              {amountTier === opt.id && <SFCheckmark size={12} />}
            </button>
          ))}
        </div>
      )}

      {openPopover === 'status' && (
        <div className="space-y-1">
          {STATUS_OPTIONS.map((opt) => {
            const checked = statusFilters.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onToggleStatus(opt.id)}
                className={optionBtn(checked)}
              >
                <span className="inline-flex items-center gap-2">
                  <span className={cn('w-2 h-2 rounded-full shrink-0', opt.dot)} />
                  <span>{opt.label}</span>
                </span>
                {checked && <SFCheckmark size={12} />}
              </button>
            );
          })}
          {statusFilters.length > 0 && (
            <button
              type="button"
              onClick={onClearStatus}
              className="w-full mt-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08] text-center text-[12px] font-semibold text-[#0071e3] dark:text-[#4da6ff] hover:underline cursor-pointer"
            >
              Hiện tất cả trạng thái
            </button>
          )}
        </div>
      )}
    </div>
  );
};
