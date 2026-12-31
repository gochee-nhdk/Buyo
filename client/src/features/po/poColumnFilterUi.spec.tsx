import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { POColumnFilterPopover, PONoteOnlyFilter, type POColumnFilterPopoverProps } from './POColumnFilterPopover';
import { POListSection, POSupplierSection } from './POViewSections';
import { pickPODateRange } from './poColumnFilterUiUtils';
import { buildPoSeriesBuckets, createPoNumberMatcher, EMPTY_PO_NUMBER_FILTER, matchesPoNumberFilter } from './poNumberFilterUtils';

vi.mock('@/hooks/useAnchoredPopover', () => ({
  useAnchoredPopover: () => ({ top: 60, left: 20, width: 304, maxHeight: 600, placement: 'bottom', originX: '20px', originY: 'top' }),
}));
vi.mock('react-dom', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-dom')>(),
  createPortal: (children: React.ReactNode) => children,
}));

const noop = () => {};
const shared = {
  totalFilteredCount: 0, checkedIds: new Set<string>(), visibleCheckedCount: 0,
  quickBusyId: null, allVisibleChecked: false, someVisibleChecked: false,
  openPopover: 'poNumber' as const, sortKey: null, sortDir: 'asc' as const,
  datePreset: 'all' as const, dateFrom: '', dateTo: '', amountTier: 'all' as const,
  statusFilters: [], checkFilter: 'all' as const, isPoNumberFiltered: true,
  onToggleCheckAll: noop, onOpenColumnPopover: noop, onSelectPo: noop,
  onToggleCheck: noop, onDragStartPO: noop, onQuickMarkReceived: noop, onToggleUnreceivedChecked: noop,
};

const popoverProps: POColumnFilterPopoverProps = {
  openPopover: 'poNumber', anchorEl: null, popoverRef: { current: null },
  sortKey: null, sortDir: 'asc', onSetSort: noop,
  counts: {
    total: 433, needsReview: 0, withNotes: 433, uncheckedPending: 0, checkedUnreceived: 0,
    date: { all: 433, today: 0, next_7_days: 0, this_month: 0, overdue: 0 },
    amount: { all: 433, under_5m: 0, '5m_20m': 0, '20m_50m': 0, over_50m: 0 },
    status: { overdue: 0, due_today: 0, scheduled: 0, partially_received: 0, received: 0, cancelled: 0 },
    byDate: {},
  },
  uniqueBranches: [], branchFilter: 'all', setBranchFilter: noop,
  filteredVendors: [], vendorFilter: 'all', setVendorFilter: noop, vendorSearch: '', setVendorSearch: noop,
  datePreset: 'all', setDatePreset: noop, dateFrom: '', setDateFrom: noop, dateTo: '', setDateTo: noop,
  amountTier: 'all', setAmountTier: noop, statusFilters: [], onToggleStatus: noop, onClearStatus: noop,
  checkFilter: 'all', setCheckFilter: noop, poNumberFilter: EMPTY_PO_NUMBER_FILTER, setPoNumberFilter: noop,
  poSeriesBuckets: [{ prefix: '122xxx', count: 5 }, { prefix: '128xxx', count: 1 }],
  poNumericBounds: { min: '122879', max: '128116' }, onClose: noop,
};
function renderPopover(overrides: Partial<POColumnFilterPopoverProps> = {}) {
  // Placement and portal mounting are the only browser-specific boundaries here.
  vi.stubGlobal('document', { body: {} });
  try {
    return renderToStaticMarkup(<POColumnFilterPopover {...popoverProps} {...overrides} />);
  } finally {
    vi.unstubAllGlobals();
  }
}
function labelClass(html: string, label: string) {
  return html.match(new RegExp('<(?:div|span) class="([^"]+)"[^>]*>' + label + '<'))?.[1];
}

describe('PO filter design and interaction', () => {
  it('renders all number range and series labels in the same readable primary type as app form labels', () => {
    const html = renderPopover();
    for (const label of ['Khoảng số PO', 'Từ số', 'Đến số', 'Đầu số']) {
      const classes = labelClass(html, label);
      expect(classes, label).toContain('text-fm-textPrimary');
      expect(classes, label).toContain('font-semibold');
      expect(classes, label).toContain('text-[12px]');
      expect(classes, label).not.toContain('text-[#6e6e73]');
    }
    expect(html.match(/placeholder:text-fm-textPrimary\/70/g)).toHaveLength(3);
    expect(html).toContain('placeholder="122879"');
    expect(html).toContain('placeholder="128116"');
  });
  it('keeps inactive date endpoint labels primary and zero-count filters fully legible and actionable', () => {
    const calendar = renderPopover({ openPopover: 'deliveryDate', datePreset: 'custom' });
    expect(labelClass(calendar, 'Từ ngày')).toContain('text-[#0066cc]');
    expect(labelClass(calendar, 'Đến ngày')).toContain('text-fm-textPrimary');
    for (const [openPopover, label] of [['deliveryDate', 'Giao hôm nay'], ['grandTotal', 'Dưới 5 triệu'], ['status', 'Quá hạn']] as const) {
      const html = renderPopover({ openPopover });
      const row = Array.from(html.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g), m => m[0]).find(btn => btn.includes('>' + label + '<'));
      expect(row, label).toContain('text-fm-textPrimary');
      expect(row, label).toContain('aria-pressed="false"');
      expect(row, label).not.toContain('disabled=""');
    }
  });
  it('renders the shared green switch, count, checked state and subtle surface', () => {
    const html = renderToStaticMarkup(<PONoteOnlyFilter checked count={430} onChange={noop} />);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('bg-macos-green');
    expect(html).not.toContain('bg-fm-accent');
    expect(html).toContain('Chỉ đơn có ghi chú');
    expect(html).toContain('430');
    expect(html).toContain('border-[var(--fm-border-hairline)]');
  });
  it('does not hide the active switch when counts become zero', () => {
    const on = renderToStaticMarkup(<PONoteOnlyFilter checked count={0} onChange={noop} />);
    const off = renderToStaticMarkup(<PONoteOnlyFilter checked={false} count={0} onChange={noop} />);
    expect(on).toContain('aria-checked="true"');
    expect(off).toContain('aria-checked="false"');
    expect(off).not.toContain('bg-macos-green');
    expect(off).toContain('bg-black/20');
  });
  it('keeps the PO list column filters present with zero results, on desktop and mobile', () => {
    for (const isDesktop of [true, false]) {
      const html = renderToStaticMarkup(<POListSection {...shared} isDesktop={isDesktop} visibleRows={[]} hasMoreRows={false}
        pageSize={20} loadMoreRef={{ current: null }} vendorFilter="all" onLoadMoreRows={noop} />);
      expect(html.match(/data-po-filter-trigger="true"/g)).toHaveLength(5);
      expect(html).toContain('Số PO');
      expect(html).toContain('aria-expanded="true"');
      expect(html).toMatch(/disabled=""/);
    }
  });
  it('keeps supplier-view filter anchors present with zero groups, on desktop and mobile', () => {
    for (const isDesktop of [true, false]) {
      const html = renderToStaticMarkup(<POSupplierSection {...shared} isDesktop={isDesktop} visibleSupplierGroups={[]} totalSupplierCount={0}
        hasMoreGroups={false} groupPageSize={10} loadMoreGroupsRef={{ current: null }} branchFilter="all" formatVND={String}
        isVendorGroupExpanded={() => false} onToggleVendorGroup={noop} onCopySupplierZalo={noop} onLoadMoreGroups={noop}/>);
      expect(html.match(/data-po-filter-trigger="true"/g)).toHaveLength(5);
      expect(html).toContain('Số PO');
      expect(html).toContain('aria-expanded="true"');
      expect(html).toMatch(/disabled=""/);
    }
  });
  it('retains the selected series when switching to an empty or single-series folder', () => {
    expect(buildPoSeriesBuckets([], '123xxx')).toEqual([{ prefix: '123xxx', count: 0 }]);
    expect(buildPoSeriesBuckets(['123001', '123002'], '123xxx')).toEqual([{ prefix: '123xxx', count: 2 }]);
    expect(buildPoSeriesBuckets(['123001', '123002'])).toEqual([]);
    expect(buildPoSeriesBuckets(Array.from({ length: 10 }, (_, n) => `${120+n}001`), '129xxx')).toHaveLength(8);
    expect(buildPoSeriesBuckets(Array.from({ length: 10 }, (_, n) => `${120+n}001`), '129xxx').at(-1)).toEqual({ prefix: '129xxx', count: 1 });
  });
  it('completes the date range in both directions and permits a new range', () => {
    const first = pickPODateRange('2026-12-20', '', 'from');
    expect(first).toEqual({ from: '2026-12-20', to: '2026-12-20', next: 'to' });
    expect(pickPODateRange('2026-12-25', first.from, first.next)).toEqual({ from: '2026-12-20', to: '2026-12-25', next: 'from' });
    expect(pickPODateRange('2026-12-10', first.from, first.next)).toEqual({ from: '2026-12-10', to: '2026-12-20', next: 'from' });
    expect(pickPODateRange('2027-01-02', first.from, 'from')).toEqual({ from: '2027-01-02', to: '2027-01-02', next: 'to' });
  });
  it('still filters note presence and respects query/range/prefix intersections', () => {
    const f = { ...EMPTY_PO_NUMBER_FILTER, hasNoteOnly: true, query: '123001, 123002', from: '123000', to: '123001', prefix: '123xxx' };
    expect(matchesPoNumberFilter('123001', true, f)).toBe(true);
    expect(matchesPoNumberFilter('123001', false, f)).toBe(false);
    expect(matchesPoNumberFilter('123002', true, f)).toBe(false);
  });
  it('compiles the batch/range matcher once and filters a 430-record fixture', () => {
    const filter = { ...EMPTY_PO_NUMBER_FILTER, query: '123010-123020, PO123030', hasNoteOnly: true };
    const compiled = createPoNumberMatcher(filter);
    const fixture = Array.from({ length: 430 }, (_, i) => ({ id: String(123000+i), note: i % 2 === 0 }));
    const ids = fixture.filter(row => compiled(row.id, row.note)).map(row => row.id);
    expect(ids).toEqual(['123010','123012','123014','123016','123018','123020','123030']);
    expect(createPoNumberMatcher({ ...filter, from: '123019', to: '123011' })('123016', true)).toBe(true);
    expect(createPoNumberMatcher({ ...EMPTY_PO_NUMBER_FILTER, query: 'QA-ABC' })('QA-ABC', false)).toBe(true);
  });
  it('wires the stable header, opening-event calendar guard and neutral reset', () => {
    const page = fs.readFileSync(new URL('./PurchaseOrdersPage.tsx', import.meta.url), 'utf8');
    const popover = fs.readFileSync(new URL('./POColumnFilterPopover.tsx', import.meta.url), 'utf8');
    expect(page).toMatch(/orders\.length > 0 && \([\s\S]*?<POListSection[\s\S]*?<POSupplierSection[\s\S]*?filteredOrders\.length === 0 &&/);
    expect(popover).toContain('if (openPopover && openingNewColumn)');
    expect(popover).toContain('setPickingEnd(next.next)');
    expect(popover).toContain('variant="secondary" size="sm" onClick={handleResetCurrentColumn}');
    expect(popover).toContain('tabIndex={active ? 0 : -1}');
    expect(popover).toContain('if (sortKey === sortCfg.sortKey) onSetSort(null, \'asc\')');
  });
});
