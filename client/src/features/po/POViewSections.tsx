import React, { useCallback, useState } from 'react';
import { AppleCheckbox } from '@/components/ui/AppleCheckbox';
import { AppleCollapsible } from '@/components/ui/AppleCollapsible';
import {
  SFChevronDown,
  SFChevronUp,
  ZaloLogo,
} from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';
import type { POComputedStatus, PurchaseOrderRecord } from '@/types/po';
import { PODesktopRow, POMobileCard, type PreparedPORow } from './POTableRow';
import { QuickCopyChip } from '@/components/ui/QuickCopyChip';
import type {
  POAmountTier,
  PODatePreset,
  POSortDir,
  POSortKey,
  POUnreceivedCheckFilter,
} from './POActiveFilterStrip';
import type { POColumnPopoverKey } from './POColumnFilterPopover';

export interface SupplierPOGroup {
  key: string;
  vendorCode: string;
  vendorName: string;
  rows: PreparedPORow[];
  overdueCount: number;
  uncheckedCount: number;
  pendingCount: number;
  totalValue: number;
}

export const SUPPLIER_GROUP_INITIAL_ROWS = 12;
const SUPPLIER_GROUP_ROW_STEP = 20;

const PO_TABLE_COLGROUP = (
  <colgroup>
    <col className="w-[40px]" />
    <col className="w-[124px]" />
    <col className="w-[18%]" />
    <col className="w-[104px]" />
    <col />
    <col className="w-[132px]" />
    <col className="w-[132px]" />
    <col className="w-[214px]" />
  </colgroup>
);

interface POColumnHeaderButtonProps {
  label: string;
  popoverKey: POColumnPopoverKey;
  openPopover: POColumnPopoverKey | null;
  isFiltered: boolean;
  isSorted: boolean;
  sortDir: POSortDir;
  align?: 'left' | 'center' | 'right';
  onOpen: (e: React.MouseEvent<HTMLButtonElement>, key: POColumnPopoverKey) => void;
}

const POColumnHeaderButton: React.FC<POColumnHeaderButtonProps> = ({
  label,
  popoverKey,
  openPopover,
  isFiltered,
  isSorted,
  sortDir,
  align = 'left',
  onOpen,
}) => {
  const isActive = openPopover === popoverKey || isFiltered || isSorted;
  return (
    <button
      type="button"
      data-po-filter-trigger="true"
      aria-haspopup="dialog"
      onClick={(e) => onOpen(e, popoverKey)}
      aria-expanded={openPopover === popoverKey}
      className={cn(
        'inline-flex items-center gap-1.5 py-1 px-2 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 font-bold transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer',
        align === 'right'
          ? 'justify-end'
          : align === 'center'
            ? 'justify-center'
            : '-ml-2',
        isActive
          ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
          : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
      )}
    >
      <span>{label}</span>
      {isFiltered && (
        <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
      )}
      {isSorted && sortDir === 'asc' ? (
        <SFChevronUp size={9.5} />
      ) : (
        <SFChevronDown
          size={9.5}
          className={cn(
            'transition-transform duration-micro ease-spring',
            openPopover === popoverKey ? 'rotate-180' : isSorted ? '' : 'opacity-45'
          )}
        />
      )}
    </button>
  );
};

interface POListSectionProps {
  isDesktop: boolean;
  visibleRows: PreparedPORow[];
  totalFilteredCount: number;
  hasMoreRows: boolean;
  pageSize: number;
  loadMoreRef: React.RefObject<HTMLDivElement | null>;
  checkedIds: Set<string>;
  visibleCheckedCount: number;
  quickBusyId: string | null;
  allVisibleChecked: boolean;
  someVisibleChecked: boolean;
  openPopover: POColumnPopoverKey | null;
  sortKey: POSortKey | null;
  sortDir: POSortDir;
  vendorFilter: string;
  datePreset: PODatePreset;
  dateFrom: string;
  dateTo: string;
  amountTier: POAmountTier;
  statusFilters: POComputedStatus[];
  checkFilter: POUnreceivedCheckFilter;
  isPoNumberFiltered: boolean;
  onToggleCheckAll: () => void;
  onOpenColumnPopover: (e: React.MouseEvent<HTMLButtonElement>, key: POColumnPopoverKey) => void;
  onSelectPo: (id: string) => void;
  onToggleCheck: (e: React.MouseEvent, id: string) => void;
  onDragStartPO: (e: React.DragEvent, poId: string) => void;
  onQuickMarkReceived: (e: React.MouseEvent, po: PurchaseOrderRecord) => void;
  onToggleUnreceivedChecked: (e: React.MouseEvent, po: PurchaseOrderRecord) => void;
  onLoadMoreRows: () => void;
}

export const POListSection: React.FC<POListSectionProps> = React.memo(
  ({
    isDesktop,
    visibleRows,
    totalFilteredCount,
    hasMoreRows,
    loadMoreRef,
    checkedIds,
    visibleCheckedCount,
    quickBusyId,
    allVisibleChecked,
    someVisibleChecked,
    openPopover,
    sortKey,
    sortDir,
    vendorFilter,
    datePreset,
    dateFrom,
    dateTo,
    amountTier,
    statusFilters,
    checkFilter,
    isPoNumberFiltered,
    onToggleCheckAll,
    onOpenColumnPopover,
    onSelectPo,
    onToggleCheck,
    onDragStartPO,
    onQuickMarkReceived,
    onToggleUnreceivedChecked,
    onLoadMoreRows,
  }) => {
    return (
      <div className="[contain:layout_style]">
        {isDesktop ? (
          <div className="overflow-x-auto apple-thin-scrollbar">
            <table className="w-full min-w-[1060px] table-fixed text-left border-collapse text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7]">
              {PO_TABLE_COLGROUP}
              <thead className="bg-[var(--fm-surface-table-head)] border-b border-[var(--fm-border-table-head)] text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#ffffff] select-none">
                <tr>
                  <th className="pl-3 pr-1.5 py-2.5 text-center">
                    <AppleCheckbox
                      size="sm"
                      checked={allVisibleChecked}
                      indeterminate={someVisibleChecked}
                      disabled={totalFilteredCount === 0}
                      onChange={() => onToggleCheckAll()}
                      ariaLabel={allVisibleChecked ? 'Bỏ chọn tất cả đơn PO' : 'Chọn tất cả đơn PO'}
                      className="align-middle"
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">
                    <POColumnHeaderButton
                      label="Số PO"
                      popoverKey="poNumber"
                      openPopover={openPopover}
                      isFiltered={isPoNumberFiltered}
                      isSorted={sortKey === 'poNumber'}
                      sortDir={sortDir}
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">
                    <POColumnHeaderButton
                      label="Nhà Cung Cấp"
                      popoverKey="vendor"
                      openPopover={openPopover}
                      isFiltered={vendorFilter !== 'all'}
                      isSorted={sortKey === 'vendorName'}
                      sortDir={sortDir}
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">
                    <POColumnHeaderButton
                      label="Ngày Giao"
                      popoverKey="deliveryDate"
                      openPopover={openPopover}
                      isFiltered={datePreset !== 'all' || Boolean(dateFrom || dateTo)}
                      isSorted={sortKey === 'deliveryDate'}
                      sortDir={sortDir}
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">Mặt Hàng &amp; Mã Hàng</th>
                  <th className="py-2.5 pl-2 pr-5 whitespace-nowrap text-right">
                    <POColumnHeaderButton
                      label="Tổng Tiền Hàng"
                      popoverKey="grandTotal"
                      openPopover={openPopover}
                      isFiltered={amountTier !== 'all'}
                      isSorted={sortKey === 'grandTotal'}
                      sortDir={sortDir}
                      align="right"
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap text-center">
                    <POColumnHeaderButton
                      label="Trạng Thái"
                      popoverKey="status"
                      openPopover={openPopover}
                      isFiltered={statusFilters.length > 0 || checkFilter !== 'all'}
                      isSorted={sortKey === 'status'}
                      sortDir={sortDir}
                      align="center"
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 pl-2 pr-4 whitespace-nowrap text-right">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.055]">
                {visibleRows.map((row) => (
                  <PODesktopRow
                    key={row.po.id}
                    row={row}
                    checked={checkedIds.has(row.po.id)}
                    isBusy={quickBusyId === row.po.id}
                    onSelect={onSelectPo}
                    onToggleCheck={onToggleCheck}
                    onDragStartPO={onDragStartPO}
                    onQuickMarkReceived={onQuickMarkReceived}
                    onToggleUnreceivedChecked={onToggleUnreceivedChecked}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div>
              <div className="px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fb] dark:bg-[#222226] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={onToggleCheckAll}
                    disabled={totalFilteredCount === 0}
                    className={cn(
                      'inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full text-[12px] font-semibold tabular-nums disabled:opacity-40 disabled:cursor-not-allowed transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer touch-manipulation',
                      allVisibleChecked || someVisibleChecked
                        ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                        : 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7]'
                    )}
                  >
                    <span>
                      {allVisibleChecked
                        ? 'Bỏ chọn'
                        : someVisibleChecked
                        ? `Đã chọn ${visibleCheckedCount}/${totalFilteredCount}`
                        : `Chọn tất cả (${totalFilteredCount})`}
                    </span>
                  </button>
                  {visibleCheckedCount > 0 && !allVisibleChecked && (
                    <button
                      type="button"
                      onClick={onToggleCheckAll}
                      className="text-[12px] font-semibold text-[#0071e3] dark:text-[#2997ff] px-2.5 py-1.5 rounded-full active:scale-95 transition-transform duration-micro ease-spring touch-manipulation cursor-pointer"
                    >
                      Chọn tất cả ({totalFilteredCount})
                    </button>
                  )}
                </div>
                {/* Mobile Filter & Sort Pill Rail (100% Desktop Column Header Parity) */}
                <div
                  role="toolbar"
                  aria-label="Bộ lọc và sắp xếp đơn PO trên điện thoại"
                  className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5 -mx-0.5 px-0.5"
                >
                  {([
                    { key: 'poNumber' as POColumnPopoverKey, label: 'Số PO', isFiltered: isPoNumberFiltered, isSorted: sortKey === 'poNumber' },
                    { key: 'vendor' as POColumnPopoverKey, label: 'Nhà cung cấp', isFiltered: vendorFilter !== 'all', isSorted: sortKey === 'vendorName' },
                    { key: 'deliveryDate' as POColumnPopoverKey, label: 'Ngày giao', isFiltered: datePreset !== 'all' || Boolean(dateFrom || dateTo), isSorted: sortKey === 'deliveryDate' },
                    { key: 'grandTotal' as POColumnPopoverKey, label: 'Tổng tiền', isFiltered: amountTier !== 'all', isSorted: sortKey === 'grandTotal' },
                    { key: 'status' as POColumnPopoverKey, label: 'Trạng thái', isFiltered: statusFilters.length > 0 || checkFilter !== 'all', isSorted: sortKey === 'status' },
                  ]).map((pill) => {
                    const active = openPopover === pill.key || pill.isFiltered || pill.isSorted;
                    return (
                      <button
                        key={pill.key}
                        type="button"
                        data-po-filter-trigger="true"
                        aria-haspopup="dialog"
                        aria-expanded={openPopover === pill.key}
                        onClick={(e) => onOpenColumnPopover(e, pill.key)}
                        className={cn(
                          'inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-pill text-[12px] font-semibold whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transform-gpu transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] touch-manipulation cursor-pointer',
                          active
                            ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
                            : 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7]'
                        )}
                      >
                        <span>{pill.label}</span>
                        {pill.isFiltered && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
                        )}
                        {pill.isSorted && sortDir === 'asc' ? (
                          <SFChevronUp size={9.5} />
                        ) : (
                          <SFChevronDown
                            size={9.5}
                            className={cn(
                              'transition-transform duration-micro ease-spring',
                              openPopover === pill.key ? 'rotate-180' : pill.isSorted ? '' : 'opacity-45'
                            )}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
              {visibleRows.map((row) => (
                <POMobileCard
                  key={row.po.id}
                  row={row}
                  checked={checkedIds.has(row.po.id)}
                  isBusy={quickBusyId === row.po.id}
                  onSelect={onSelectPo}
                  onToggleCheck={onToggleCheck}
                  onDragStartPO={onDragStartPO}
                  onQuickMarkReceived={onQuickMarkReceived}
                  onToggleUnreceivedChecked={onToggleUnreceivedChecked}
                />
              ))}
            </div>
          </div>
        )}
        {hasMoreRows && (
          <div
            ref={loadMoreRef}
            className="py-3 px-4 border-t border-black/[0.05] dark:border-white/[0.07] flex items-center justify-center bg-[#f5f6fa] dark:bg-[#222228]"
          >
            <button
              type="button"
              onClick={onLoadMoreRows}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full bg-black/[0.05] dark:bg-white/[0.09] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
            >
              Hiển thị thêm ({visibleRows.length}/{totalFilteredCount} đơn PO)
            </button>
          </div>
        )}
      </div>
    );
  }
);
POListSection.displayName = 'POListSection';

interface POSupplierSectionProps {
  isDesktop: boolean;
  visibleSupplierGroups: SupplierPOGroup[];
  totalSupplierCount: number;
  hasMoreGroups: boolean;
  groupPageSize: number;
  loadMoreGroupsRef: React.RefObject<HTMLDivElement | null>;
  checkedIds: Set<string>;
  visibleCheckedCount: number;
  totalFilteredCount: number;
  quickBusyId: string | null;
  allVisibleChecked: boolean;
  someVisibleChecked: boolean;
  openPopover: POColumnPopoverKey | null;
  sortKey: POSortKey | null;
  sortDir: POSortDir;
  branchFilter: string;
  datePreset: PODatePreset;
  dateFrom: string;
  dateTo: string;
  amountTier: POAmountTier;
  statusFilters: POComputedStatus[];
  checkFilter: POUnreceivedCheckFilter;
  isPoNumberFiltered: boolean;
  formatVND: (amount: number) => string;
  isVendorGroupExpanded: (key: string, index: number) => boolean;
  onToggleCheckAll: () => void;
  onOpenColumnPopover: (e: React.MouseEvent<HTMLButtonElement>, key: POColumnPopoverKey) => void;
  onToggleVendorGroup: (key: string, currentExpanded: boolean) => void;
  onCopySupplierZalo: (e: React.MouseEvent, group: SupplierPOGroup) => void;
  onSelectPo: (id: string) => void;
  onToggleCheck: (e: React.MouseEvent, id: string) => void;
  onDragStartPO: (e: React.DragEvent, poId: string) => void;
  onQuickMarkReceived: (e: React.MouseEvent, po: PurchaseOrderRecord) => void;
  onToggleUnreceivedChecked: (e: React.MouseEvent, po: PurchaseOrderRecord) => void;
  onLoadMoreGroups: () => void;
}

export const POSupplierSection: React.FC<POSupplierSectionProps> = React.memo(
  ({
    isDesktop,
    visibleSupplierGroups,
    totalSupplierCount,
    hasMoreGroups,
    groupPageSize,
    loadMoreGroupsRef,
    checkedIds,
    visibleCheckedCount,
    totalFilteredCount,
    quickBusyId,
    allVisibleChecked,
    someVisibleChecked,
    openPopover,
    sortKey,
    sortDir,
    branchFilter,
    datePreset,
    dateFrom,
    dateTo,
    amountTier,
    statusFilters,
    checkFilter,
    isPoNumberFiltered,
    formatVND,
    isVendorGroupExpanded,
    onToggleCheckAll,
    onOpenColumnPopover,
    onToggleVendorGroup,
    onCopySupplierZalo,
    onSelectPo,
    onToggleCheck,
    onDragStartPO,
    onQuickMarkReceived,
    onToggleUnreceivedChecked,
    onLoadMoreGroups,
  }) => {
    const [groupRowLimits, setGroupRowLimits] = useState<Record<string, number>>({});

    const handleShowMoreGroupRows = useCallback((groupKey: string, total: number) => {
      setGroupRowLimits((prev) => ({
        ...prev,
        [groupKey]: Math.min((prev[groupKey] ?? SUPPLIER_GROUP_INITIAL_ROWS) + SUPPLIER_GROUP_ROW_STEP, total),
      }));
    }, []);

    return (
      <div className="[contain:layout_style]">
        {!isDesktop && (
          <div className="px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fb] dark:bg-[#222226] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onToggleCheckAll}
                disabled={totalFilteredCount === 0}
                className={cn(
                  'inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-full text-[12px] font-semibold tabular-nums disabled:opacity-40 disabled:cursor-not-allowed transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer touch-manipulation',
                  allVisibleChecked || someVisibleChecked
                    ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                    : 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7]'
                )}
              >
                <span>
                  {allVisibleChecked
                    ? 'Bỏ chọn'
                    : someVisibleChecked
                    ? `Đã chọn ${visibleCheckedCount}/${totalFilteredCount}`
                    : `Chọn tất cả (${totalFilteredCount})`}
                </span>
              </button>
            </div>
            {/* Mobile Filter & Sort Pill Rail (100% Desktop Supplier Column Parity) */}
            <div
              role="toolbar"
              aria-label="Bộ lọc và sắp xếp đơn PO theo nhà cung cấp trên điện thoại"
              className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5 -mx-0.5 px-0.5"
            >
              {([
                { key: 'poNumber' as POColumnPopoverKey, label: 'Số PO', isFiltered: isPoNumberFiltered, isSorted: sortKey === 'poNumber' },
                { key: 'branch' as POColumnPopoverKey, label: 'Chi nhánh', isFiltered: branchFilter !== 'all', isSorted: sortKey === 'branch' },
                { key: 'deliveryDate' as POColumnPopoverKey, label: 'Ngày giao', isFiltered: datePreset !== 'all' || Boolean(dateFrom || dateTo), isSorted: sortKey === 'deliveryDate' },
                { key: 'grandTotal' as POColumnPopoverKey, label: 'Tổng tiền', isFiltered: amountTier !== 'all', isSorted: sortKey === 'grandTotal' },
                { key: 'status' as POColumnPopoverKey, label: 'Trạng thái', isFiltered: statusFilters.length > 0 || checkFilter !== 'all', isSorted: sortKey === 'status' },
              ]).map((pill) => {
                const active = openPopover === pill.key || pill.isFiltered || pill.isSorted;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    data-po-filter-trigger="true"
                    aria-haspopup="dialog"
                    aria-expanded={openPopover === pill.key}
                    onClick={(e) => onOpenColumnPopover(e, pill.key)}
                    className={cn(
                      'inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-pill text-[12px] font-semibold whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 transform-gpu transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] touch-manipulation cursor-pointer',
                      active
                        ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0071e3] dark:text-[#64b5ff]'
                        : 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7]'
                    )}
                  >
                    <span>{pill.label}</span>
                    {pill.isFiltered && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#64b5ff]" />
                    )}
                    {pill.isSorted && sortDir === 'asc' ? (
                      <SFChevronUp size={9.5} />
                    ) : (
                      <SFChevronDown
                        size={9.5}
                        className={cn(
                          'transition-transform duration-micro ease-spring',
                          openPopover === pill.key ? 'rotate-180' : pill.isSorted ? '' : 'opacity-45'
                        )}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {/* Shared Interactive Column Header - 1:1 identical surface, height, and column alignment with POListSection */}
        {isDesktop && (
          <div className="overflow-x-auto scrollbar-none bg-[var(--fm-surface-table-head)] border-b border-[var(--fm-border-table-head)]">
            <table className="w-full min-w-[1060px] table-fixed text-left border-collapse text-[12px] select-none">
              {PO_TABLE_COLGROUP}
              <thead className="bg-[var(--fm-surface-table-head)] text-[#1d1d1f] dark:text-[#ffffff] font-bold tracking-[0.01em]">
                <tr>
                  <th className="pl-3 pr-1.5 py-2.5 text-center">
                    <AppleCheckbox
                      size="sm"
                      checked={allVisibleChecked}
                      indeterminate={someVisibleChecked}
                      disabled={totalFilteredCount === 0}
                      onChange={() => onToggleCheckAll()}
                      ariaLabel={allVisibleChecked ? 'Bỏ chọn tất cả đơn PO' : 'Chọn tất cả đơn PO'}
                      className="align-middle"
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">
                    <POColumnHeaderButton
                      label="Số PO"
                      popoverKey="poNumber"
                      openPopover={openPopover}
                      isFiltered={isPoNumberFiltered}
                      isSorted={sortKey === 'poNumber'}
                      sortDir={sortDir}
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">
                    <POColumnHeaderButton
                      label="Chi Nhánh / Ghi Chú"
                      popoverKey="branch"
                      openPopover={openPopover}
                      isFiltered={branchFilter !== 'all'}
                      isSorted={sortKey === 'branch'}
                      sortDir={sortDir}
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">
                    <POColumnHeaderButton
                      label="Ngày Giao"
                      popoverKey="deliveryDate"
                      openPopover={openPopover}
                      isFiltered={datePreset !== 'all' || Boolean(dateFrom || dateTo)}
                      isSorted={sortKey === 'deliveryDate'}
                      sortDir={sortDir}
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 px-2 whitespace-nowrap">Mặt Hàng &amp; Mã Hàng</th>
                  <th className="py-2.5 pl-2 pr-5 whitespace-nowrap text-right">
                    <POColumnHeaderButton
                      label="Tổng Tiền Hàng"
                      popoverKey="grandTotal"
                      openPopover={openPopover}
                      isFiltered={amountTier !== 'all'}
                      isSorted={sortKey === 'grandTotal'}
                      sortDir={sortDir}
                      align="right"
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap text-center">
                    <POColumnHeaderButton
                      label="Trạng Thái"
                      popoverKey="status"
                      openPopover={openPopover}
                      isFiltered={statusFilters.length > 0 || checkFilter !== 'all'}
                      isSorted={sortKey === 'status'}
                      sortDir={sortDir}
                      align="center"
                      onOpen={onOpenColumnPopover}
                    />
                  </th>
                  <th className="py-2.5 pl-2 pr-4 whitespace-nowrap text-right">Thao Tác</th>
                </tr>
              </thead>
            </table>
          </div>
        )}

        <div className="divide-y divide-[rgba(15,23,42,0.08)] dark:divide-white/[0.09]">
          {visibleSupplierGroups.map((group, groupIdx) => {
            const isExpanded = isVendorGroupExpanded(group.key, groupIdx);
            const rowLimit = groupRowLimits[group.key] ?? SUPPLIER_GROUP_INITIAL_ROWS;
            const visibleGroupRows = isExpanded ? group.rows.slice(0, rowLimit) : [];
            const remainingGroupRows = group.rows.length - visibleGroupRows.length;

            return (
              <div
                key={group.key}
                className={cn(
                  'bg-[var(--fm-surface-card)]',
                  !isExpanded && '[content-visibility:auto] [contain-intrinsic-size:auto_52px]'
                )}
              >
                <div
                  className={cn(
                    'px-3 sm:px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-2.5 transition-colors duration-micro select-none',
                    isExpanded
                      ? 'bg-[var(--fm-surface-table-group)] hover:bg-[var(--fm-surface-table-group-hover)] border-l-[3px] border-l-[#0071e3] dark:border-l-[#0a84ff]'
                      : 'bg-[var(--fm-surface-card)] hover:bg-[var(--fm-surface-row-hover)]'
                  )}
                >
                  <div className="flex items-start sm:items-center gap-2 min-w-0 sm:flex-1">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-label={isExpanded ? `Thu gọn ${group.vendorName}` : `Mở rộng ${group.vendorName}`}
                      onClick={() => onToggleVendorGroup(group.key, isExpanded)}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#a1a1a6] hover:bg-black/[0.06] dark:hover:bg-white/[0.1] hover:text-[#1d1d1f] dark:hover:text-white transition-[background-color,color,transform] duration-micro ease-spring active:scale-90 shrink-0 cursor-pointer mt-0.5 sm:mt-0"
                    >
                      <SFChevronDown
                        size={11}
                        className={cn(
                          'transition-transform duration-popover ease-spring',
                          !isExpanded && '-rotate-90'
                        )}
                      />
                    </button>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
                      <div className="flex flex-col items-start sm:flex-row sm:items-center gap-1 sm:gap-2 min-w-0 flex-1">
                        {group.vendorCode && (
                          <QuickCopyChip
                            value={group.vendorCode}
                            label="mã NCC"
                            size="sm"
                            alwaysShowIcon
                            noTruncate
                            className="!ml-0 px-2 py-0.5 rounded-[7px] bg-black/[0.05] dark:bg-white/[0.09] text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] shrink-0"
                          />
                        )}
                        <button
                          type="button"
                          data-no-motion
                          aria-expanded={isExpanded}
                          onClick={() => onToggleVendorGroup(group.key, isExpanded)}
                          className="min-w-0 flex-1 py-0.5 text-left bg-transparent border-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/45 cursor-pointer"
                        >
                          <span className="block text-[13.5px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] line-clamp-2 sm:truncate">
                            {group.vendorName}
                          </span>
                        </button>
                      </div>
                      <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                        <span className="px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.09] text-[11px] font-semibold text-[#555558] dark:text-[#d1d1d6] tabular-nums shrink-0">
                          {group.rows.length} đơn
                        </span>
                        {group.overdueCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/14 text-rose-600 dark:text-rose-400 text-[11px] font-semibold tabular-nums shrink-0">
                            {group.overdueCount} quá hạn
                          </span>
                        )}
                        {group.uncheckedCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/14 text-amber-700 dark:text-amber-300 text-[11px] font-semibold tabular-nums shrink-0">
                            {group.uncheckedCount} chưa check
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pl-9 sm:pl-0">
                    <span className="text-[13px] font-bold tabular-nums text-[#1d1d1f] dark:text-[#f5f5f7] whitespace-nowrap">
                      {formatVND(group.totalValue)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => void onCopySupplierZalo(e, group)}
                      title="Sao chép danh sách các đơn PO chờ giao của NCC này để gửi Zalo"
                      className="inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-full text-[11.5px] font-semibold bg-[#0068ff]/10 dark:bg-[#0a84ff]/18 text-[#0068ff] dark:text-[#64b5ff] hover:bg-[#0068ff] hover:text-white transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
                    >
                      <ZaloLogo size={13} />
                      <span>Nhắc Zalo</span>
                    </button>
                  </div>
                </div>

                <AppleCollapsible open={isExpanded} lazyUnmount>
                  <div>
                    {isDesktop ? (
                      <div className="overflow-x-auto apple-thin-scrollbar border-t border-black/[0.045] dark:border-white/[0.06]">
                        <table className="w-full min-w-[1060px] table-fixed text-left border-collapse text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                          {PO_TABLE_COLGROUP}
                          <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.055]">
                            {visibleGroupRows.map((row) => (
                              <PODesktopRow
                                key={row.po.id}
                                row={row}
                                checked={checkedIds.has(row.po.id)}
                                isBusy={quickBusyId === row.po.id}
                                hideVendorColumn
                                onSelect={onSelectPo}
                                onToggleCheck={onToggleCheck}
                                onDragStartPO={onDragStartPO}
                                onQuickMarkReceived={onQuickMarkReceived}
                                onToggleUnreceivedChecked={onToggleUnreceivedChecked}
                              />
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08] border-t border-black/[0.045] dark:border-white/[0.06]">
                        {visibleGroupRows.map((row) => (
                          <POMobileCard
                            key={row.po.id}
                            row={row}
                            checked={checkedIds.has(row.po.id)}
                            isBusy={quickBusyId === row.po.id}
                            onSelect={onSelectPo}
                            onToggleCheck={onToggleCheck}
                            onDragStartPO={onDragStartPO}
                            onQuickMarkReceived={onQuickMarkReceived}
                            onToggleUnreceivedChecked={onToggleUnreceivedChecked}
                          />
                        ))}
                      </div>
                    )}
                    {remainingGroupRows > 0 && (
                      <div className="py-2 px-4 border-t border-black/[0.04] dark:border-white/[0.06] flex items-center justify-center bg-[#f5f6fa] dark:bg-[#222228]">
                        <button
                          type="button"
                          onClick={() => handleShowMoreGroupRows(group.key, group.rows.length)}
                          className="inline-flex items-center h-7 px-3 rounded-full bg-black/[0.05] dark:bg-white/[0.09] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97] cursor-pointer"
                        >
                          Xem thêm {Math.min(SUPPLIER_GROUP_ROW_STEP, remainingGroupRows)} đơn ({visibleGroupRows.length}/{group.rows.length})
                        </button>
                      </div>
                    )}
                  </div>
                </AppleCollapsible>
              </div>
            );
          })}
        </div>

        {hasMoreGroups && (
          <div
            ref={loadMoreGroupsRef}
            className="py-3 px-4 border-t border-black/[0.05] dark:border-white/[0.07] flex items-center justify-center gap-3 bg-[#f5f6fa] dark:bg-[#222228]"
          >
            <span className="text-[12px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
              Đang hiển thị {visibleSupplierGroups.length}/{totalSupplierCount} nhà cung cấp
            </span>
            <button
              type="button"
              onClick={onLoadMoreGroups}
              className="inline-flex items-center h-7.5 px-3 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 hover:bg-[#0071e3]/18 dark:hover:bg-[#0a84ff]/28 text-[12px] font-semibold text-[#0071e3] dark:text-[#64b5ff] transition-[background-color,transform] duration-micro ease-spring active:scale-[0.96] cursor-pointer"
            >
              Tải thêm {Math.min(groupPageSize, totalSupplierCount - visibleSupplierGroups.length)} NCC
            </button>
          </div>
        )}
      </div>
    );
  }
);
POSupplierSection.displayName = 'POSupplierSection';
