import React, { useRef, useState, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  SFLink,
  SFShieldFill,
  SFStorefront,
  SFLine3Horizontal,
  SFArrowUpRightSquare,
  SFCheckmark,
  SFSquareOnSquare,
  SFEye,
  SFEyeSlash,
  SFMappinAndEllipse,
  SFDocumentOnClipboard,
  SFPencil,
  SFTrash,
  SFPin,
  SFPinFill,
} from 'sf-symbols-lib';
import { AppleCheckbox } from '@/components/ui/AppleCheckbox';
import { EmptyState } from '@/components/ui/empty-state';
import { TableSkeleton } from '@/components/ui/loading';
import { useUiStore } from '@/stores/ui-store';
import { LinkItem, AccountItem, StoreItem } from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';
import { formatStoreSummary } from '../utils/storeFormat';
import { LinkTableRow } from './LinkTableRow';
import { AccountTableRow } from './AccountTableRow';
import { StoreTableRow } from './StoreTableRow';
import type { WorkspaceTabType } from '../hooks/useWorkspaceData';

interface WorkspaceTablesProps {
  activeTab: WorkspaceTabType;
  animationClass: string;
  loading: boolean;
  loadError: string | null;
  onRetryLoad: () => void;
  search: string;
  selectedCategory: string;
  selectedStoreType?: string;
  onClearFilters: () => void;
  onOpenAdd: () => void;
  filteredLinks: LinkItem[];
  filteredAccounts: AccountItem[];
  filteredStores: StoreItem[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, e?: React.MouseEvent) => void;
  onSelectAll: () => void;
  draggedId: string | null;
  dragOverId: string | null;
  dropPosition: 'top' | 'bottom' | null;
  dragGhostRef?: React.RefObject<HTMLDivElement | null>;
  onDragStart: (id: string, e: React.DragEvent) => void;
  onDragOver: (id: string, e: React.DragEvent) => void;
  onDragLeave: (id: string, e: React.DragEvent) => void;
  onDrop: (id: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onPointerDownRow?: (id: string, e: React.PointerEvent) => void;
  onTouchStartRow?: (id: string, e: React.TouchEvent) => void;
  onKeyboardReorder?: (id: string, direction: 'up' | 'down', orderedIds: string[]) => void;
  copiedKey: string | null;
  onCopy: (text: string, label: string, key: string) => void;
  showPasswordMap: Record<string, boolean>;
  onTogglePassword: (id: string) => void;
  onEditLink: (item: LinkItem) => void;
  onDeleteLink: (item: LinkItem) => void;
  onToggleFavoriteLink?: (id: string, e: React.MouseEvent) => void;
  onEditAccount: (item: AccountItem) => void;
  onDeleteAccount: (item: AccountItem) => void;
  onToggleFavoriteAccount?: (id: string, e: React.MouseEvent) => void;
  onPreviewMapStore: (item: StoreItem) => void;
  onEditStore: (item: StoreItem) => void;
  onDeleteStore: (item: StoreItem) => void;
  onToggleFavoriteStore?: (id: string, e: React.MouseEvent) => void;
}

export const WorkspaceTables: React.FC<WorkspaceTablesProps> = React.memo(
  ({
    activeTab,
    animationClass,
    loading,
    loadError,
    onRetryLoad,
    search,
    selectedCategory,
    selectedStoreType = 'ALL',
    onClearFilters,
    onOpenAdd,
    filteredLinks,
    filteredAccounts,
    filteredStores,
    selectedIds,
    onToggleSelect,
    onSelectAll,
    draggedId,
    dragOverId,
    dropPosition,
    dragGhostRef,
    onDragStart,
    onDragOver,
    onDragLeave,
    onDrop,
    onDragEnd,
    onPointerDownRow,
    onTouchStartRow,
    onKeyboardReorder,
    copiedKey,
    onCopy,
    showPasswordMap,
    onTogglePassword,
    onEditLink,
    onDeleteLink,
    onToggleFavoriteLink,
    onEditAccount,
    onDeleteAccount,
    onToggleFavoriteAccount,
    onPreviewMapStore,
    onEditStore,
    onDeleteStore,
    onToggleFavoriteStore,
  }) => {
    const openImportModal = () =>
      window.dispatchEvent(new CustomEvent('fm:open-import'));
    const hasActiveLinkFilter = Boolean(
      search.trim() || selectedCategory !== 'ALL'
    );
    const hasActiveAccountFilter = Boolean(search.trim());
    const hasActiveStoreFilter = Boolean(
      search.trim() || selectedStoreType !== 'ALL'
    );

    const lowPowerMode = useUiStore((s) => s.lowPowerMode);
    const tableStageRef = useRef<HTMLDivElement>(null);
    const linksBodyRef = useRef<HTMLTableSectionElement>(null);
    const accountsBodyRef = useRef<HTMLTableSectionElement>(null);
    const storesBodyRef = useRef<HTMLTableSectionElement>(null);
    const prevRowTopsRef = useRef<Map<string, number>>(new Map());
    const prevFlipContextRef = useRef<string>('');
    const [insertionRailY, setInsertionRailY] = useState<number | null>(null);

    const activeDraggedMeta = useMemo(() => {
      if (!draggedId) return null;
      if (activeTab === 'links') {
        const found = filteredLinks.find((l) => l.id === draggedId);
        return found ? { title: found.hangMuc, sub: found.category || '', favorite: !!found.favorite } : null;
      }
      if (activeTab === 'accounts') {
        const found = filteredAccounts.find((a) => a.id === draggedId);
        return found ? { title: found.software, sub: found.username || '', favorite: !!found.favorite } : null;
      }
      const found = filteredStores.find((s) => s.id === draggedId);
      return found ? { title: found.storeCode, sub: found.type || '', favorite: !!found.favorite } : null;
    }, [activeTab, draggedId, filteredLinks, filteredAccounts, filteredStores]);

    // Compute exact full-width Apple Insertion Rail Y coordinate (spans cleanly above sticky Actions column)
    useLayoutEffect(() => {
      if (!draggedId || !dragOverId || !dropPosition || draggedId === dragOverId) {
        setInsertionRailY(null);
        return;
      }
      const stage = tableStageRef.current;
      const tbody =
        activeTab === 'links'
          ? linksBodyRef.current
          : activeTab === 'accounts'
            ? accountsBodyRef.current
            : storesBodyRef.current;
      if (!stage || !tbody) {
        setInsertionRailY(null);
        return;
      }
      const targetRow = tbody.querySelector<HTMLTableRowElement>(`tr[data-row-id="${CSS.escape(dragOverId)}"]`);
      if (!targetRow) {
        setInsertionRailY(null);
        return;
      }
      const stageRect = stage.getBoundingClientRect();
      const rowRect = targetRow.getBoundingClientRect();
      const rawY = dropPosition === 'top' ? rowRect.top - stageRect.top : rowRect.bottom - stageRect.top;
      const minRailY = 12;
      const maxRailY = Math.max(minRailY, Math.round(stageRect.height) - 12);
      setInsertionRailY(Math.min(maxRailY, Math.max(minRailY, Math.round(rawY))));
    }, [activeTab, draggedId, dragOverId, dropPosition]);

    // 120fps FLIP row-glide animation when pinning/unpinning or reordering rows
    useLayoutEffect(() => {
      const contextKey = `${activeTab}|${search.trim()}|${selectedCategory}|${selectedStoreType}`;
      const tbody =
        activeTab === 'links'
          ? linksBodyRef.current
          : activeTab === 'accounts'
            ? accountsBodyRef.current
            : storesBodyRef.current;
      const activeItems: Array<{ id: string }> =
        activeTab === 'links'
          ? filteredLinks
          : activeTab === 'accounts'
            ? filteredAccounts
            : filteredStores;

      if (loading || !tbody) {
        prevRowTopsRef.current.clear();
        prevFlipContextRef.current = contextKey;
        return;
      }

      const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>(':scope > tr'));
      const nextTops = new Map<string, number>();
      const rowById = new Map<string, HTMLTableRowElement>();

      rows.forEach((tr, idx) => {
        const item = activeItems[idx];
        if (!item) return;
        // Clear any lingering transform before measuring true layout position
        if (tr.style.transform || tr.style.transition) {
          tr.style.transition = '';
          tr.style.transform = '';
        }
        nextTops.set(item.id, tr.getBoundingClientRect().top);
        rowById.set(item.id, tr);
      });

      const timers: number[] = [];
      const cleanups: Array<() => void> = [];
      const shouldAnimate =
        !lowPowerMode &&
        prevFlipContextRef.current === contextKey &&
        !draggedId &&
        prevRowTopsRef.current.size > 0 &&
        prevRowTopsRef.current.size === nextTops.size;

      if (shouldAnimate) {
        const movedRows: HTMLTableRowElement[] = [];
        nextTops.forEach((nextTop, id) => {
          const prevTop = prevRowTopsRef.current.get(id);
          if (prevTop === undefined) return;
          const dy = prevTop - nextTop;
          if (Math.abs(dy) >= 2 && Math.abs(dy) <= 1800) {
            const tr = rowById.get(id);
            if (!tr) return;
            tr.style.transition = 'none';
            tr.style.transform = `translate3d(0, ${dy}px, 0)`;
            movedRows.push(tr);
          }
        });

        if (movedRows.length > 0) {
          // Commit inverted positions before starting GPU spring glide
          void tbody.offsetHeight;
          movedRows.forEach((tr) => {
            tr.style.transition = 'transform 320ms var(--motion-ease-spring)';
            tr.style.transform = 'translate3d(0, 0, 0)';
            let cleaned = false;
            const cleanup = () => {
              if (cleaned) return;
              cleaned = true;
              tr.style.transition = '';
              tr.style.transform = '';
              tr.removeEventListener('transitionend', onEnd);
            };
            const onEnd = (ev: TransitionEvent) => {
              if (ev.target === tr && ev.propertyName === 'transform') {
                cleanup();
              }
            };
            tr.addEventListener('transitionend', onEnd);
            cleanups.push(cleanup);
            timers.push(window.setTimeout(cleanup, 360));
          });
        }
      }

      prevRowTopsRef.current = nextTops;
      prevFlipContextRef.current = contextKey;

      return () => {
        timers.forEach((id) => window.clearTimeout(id));
        cleanups.forEach((fn) => fn());
      };
    }, [activeTab, loading, lowPowerMode, search, selectedCategory, selectedStoreType, draggedId, filteredLinks, filteredAccounts, filteredStores]);

    // Sync ARIA row attributes (data-row-id, aria-selected, roving tabIndex) onto rendered <tr> elements
    useEffect(() => {
      if (loading) return;
      const syncRows = (tbody: HTMLTableSectionElement | null, items: Array<{ id: string }>) => {
        if (!tbody) return;
        const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>(':scope > tr'));
        rows.forEach((tr, idx) => {
          const item = items[idx];
          if (!item) return;
          tr.setAttribute('data-row-id', item.id);
          tr.setAttribute('aria-selected', selectedIds.has(item.id) ? 'true' : 'false');
          if (!tr.hasAttribute('tabindex')) {
            tr.setAttribute('tabindex', idx === 0 ? '0' : '-1');
          }
        });
      };

      if (activeTab === 'links') syncRows(linksBodyRef.current, filteredLinks);
      else if (activeTab === 'accounts') syncRows(accountsBodyRef.current, filteredAccounts);
      else if (activeTab === 'stores') syncRows(storesBodyRef.current, filteredStores);
    }, [activeTab, loading, filteredLinks, filteredAccounts, filteredStores, selectedIds]);

    const handleTableKeyDown = useCallback(
      (
        e: React.KeyboardEvent<HTMLTableSectionElement>,
        items: Array<{ id: string }>,
        onActivateItem: (index: number) => void
      ) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        // Only intercept row-level navigation when focus is on the <tr> itself
        if (target.tagName !== 'TR') return;

        const tbody = e.currentTarget;
        const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>(':scope > tr'));
        const currentIdx = rows.indexOf(target as HTMLTableRowElement);
        if (currentIdx === -1) return;

        const focusRowAt = (nextIdx: number) => {
          const clamped = Math.max(0, Math.min(rows.length - 1, nextIdx));
          rows.forEach((r, i) => r.setAttribute('tabindex', i === clamped ? '0' : '-1'));
          rows[clamped]?.focus();
        };

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (e.altKey && onKeyboardReorder && items[currentIdx]) {
            onKeyboardReorder(items[currentIdx].id, 'down', items.map((i) => i.id));
            focusRowAt(currentIdx + 1);
            return;
          }
          focusRowAt(currentIdx + 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (e.altKey && onKeyboardReorder && items[currentIdx]) {
            onKeyboardReorder(items[currentIdx].id, 'up', items.map((i) => i.id));
            focusRowAt(currentIdx - 1);
            return;
          }
          focusRowAt(currentIdx - 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          focusRowAt(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          focusRowAt(rows.length - 1);
        } else if (e.key === ' ') {
          e.preventDefault();
          const item = items[currentIdx];
          if (item) onToggleSelect(item.id);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          onActivateItem(currentIdx);
        }
      },
      [onKeyboardReorder, onToggleSelect]
    );

    const handleTbodyPointerDown = useCallback(
      (e: React.PointerEvent<HTMLTableSectionElement>) => {
        if (!onPointerDownRow) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        const handle = target?.closest('[data-drag-handle="true"], [title*="Kéo thả"]');
        if (!handle) return;
        const rowId = handle.closest('tr')?.getAttribute('data-row-id');
        if (rowId) onPointerDownRow(rowId, e);
      },
      [onPointerDownRow]
    );

    const handleTbodyTouchStart = useCallback(
      (e: React.TouchEvent<HTMLTableSectionElement>) => {
        if (!onTouchStartRow) return;
        const target = e.target as HTMLElement | null;
        const handle = target?.closest('[data-drag-handle="true"], [title*="Kéo thả"]');
        if (!handle) return;
        const rowId = handle.closest('tr')?.getAttribute('data-row-id');
        if (rowId) onTouchStartRow(rowId, e);
      },
      [onTouchStartRow]
    );

    if (loadError && !loading) {
      return (
        <div className="relative rounded-[22px] bg-[var(--fm-surface-card)] overflow-hidden shadow-[var(--fm-shadow-md),0_0_0_1px_rgba(15,23,42,0.06)] dark:shadow-[var(--fm-shadow-md),0_0_0_1px_rgba(255,255,255,0.08)] p-8">
          <EmptyState
            icon={<SFShieldFill size={22} />}
            title="Không thể tải dữ liệu"
            description={loadError}
            actionLabel="Thử lại"
            onAction={onRetryLoad}
          />
        </div>
      );
    }

    return (
      <div className="relative z-0 isolate rounded-[22px] bg-[var(--fm-surface-card)] overflow-hidden shadow-[var(--fm-shadow-md),0_0_0_1px_rgba(15,23,42,0.06)] dark:shadow-[var(--fm-shadow-md),0_0_0_1px_rgba(255,255,255,0.08)]">

        <div ref={tableStageRef} className="relative">
          {/* Full-Width 120fps Apple Insertion Rail (renders cleanly above sticky Actions column) */}
          {insertionRailY !== null && (
            <div
              aria-hidden="true"
              className="hidden lg:block pointer-events-none absolute top-0 left-2.5 right-2.5 z-20 will-change-transform"
              style={{
                transform: `translate3d(0, ${insertionRailY - 1}px, 0)`,
                transition: 'transform 140ms var(--motion-ease-spring)',
              }}
            >
              <div className="relative h-[2.5px] w-full rounded-full bg-[#0071e3] dark:bg-[#0A84FF] shadow-[0_0_10px_rgba(0,113,227,0.45)]">
                <span className="absolute -left-1 -top-[3.75px] w-[10px] h-[10px] rounded-full bg-white dark:bg-[#1c1c1e] border-[2.5px] border-[#0071e3] dark:border-[#0A84FF] shadow-[0_1px_4px_rgba(0,113,227,0.4)]" />
                <span className="absolute right-4 -top-[10px] px-2.5 py-[1.5px] rounded-full bg-[#0071e3] dark:bg-[#0A84FF] text-white text-[10px] font-semibold tracking-[0.01em] shadow-[0_2px_8px_rgba(0,113,227,0.38)]">
                  Chèn tại đây
                </span>
              </div>
            </div>
          )}

          {/* 1. SHEET: QUICK LINKS */}
          {activeTab === 'links' && (
          <div
            role="tabpanel"
            aria-label="Danh sách Quick Links"
            className={`${animationClass} block`}
          >
            {!loading && filteredLinks.length === 0 ? (
              <div className="py-10 px-4">
                <EmptyState
                  icon={<SFLink size={20} />}
                  title={hasActiveLinkFilter ? 'Không tìm thấy kết quả' : 'Chưa có link nào'}
                  description={
                    hasActiveLinkFilter
                      ? 'Thử tìm với từ khoá khác hoặc xóa bộ lọc'
                      : 'Nhấn «Thêm Link» hoặc nhập từ file Excel để bắt đầu'
                  }
                  actionLabel={!hasActiveLinkFilter ? 'Thêm Link' : 'Xóa bộ lọc'}
                  onAction={!hasActiveLinkFilter ? onOpenAdd : onClearFilters}
                  secondaryActionLabel={!hasActiveLinkFilter ? 'Nhập từ Excel' : undefined}
                  onSecondaryAction={!hasActiveLinkFilter ? openImportModal : undefined}
                />
              </div>
            ) : (
              <>
                {/* Mobile/Tablet Card Layout (< 1024px) - zero horizontal table scroll */}
                <div className="lg:hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {!loading && filteredLinks.length > 0 && (
                    <div className="px-3.5 py-2 bg-[#f8f9fb] dark:bg-[#222226] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={onSelectAll}
                        className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full text-[12px] font-semibold tabular-nums transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] touch-manipulation cursor-pointer ${
                          selectedIds.size > 0
                            ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                            : 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7]'
                        }`}
                      >
                        <span>
                          {selectedIds.size === filteredLinks.length
                            ? 'Bỏ chọn'
                            : selectedIds.size > 0
                              ? `Đã chọn ${selectedIds.size}/${filteredLinks.length}`
                              : `Chọn tất cả (${filteredLinks.length})`}
                        </span>
                      </button>
                      <span className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                        {filteredLinks.length} liên kết
                      </span>
                    </div>
                  )}
                  {loading ? (
                    <div className="p-4 space-y-3">
                      {[1, 2, 3].map((k) => (
                        <div key={k} className="h-24 rounded-2xl bg-black/[0.04] dark:bg-white/[0.05]" />
                      ))}
                    </div>
                  ) : (
                    filteredLinks.map((item) => {
                      const safeHref = sanitizeUrl(item.link);
                      return (
                        <div
                          key={item.id}
                          className={`list-row-perf p-3.5 space-y-2.5 transition-colors duration-popover ease-spring ${
                            selectedIds.has(item.id)
                              ? 'bg-[var(--fm-surface-row-selected)]'
                              : 'bg-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <div className="pt-0.5 shrink-0">
                                <AppleCheckbox
                                  size="sm"
                                  checked={selectedIds.has(item.id)}
                                  onChange={() => onToggleSelect(item.id)}
                                  ariaLabel={`Chọn liên kết ${item.hangMuc}`}
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-[14.5px] font-semibold text-[#1d1d1f] dark:text-white leading-snug break-words">
                                  {item.hangMuc}
                                </p>
                                {item.category && (
                                  <span className="inline-block mt-1 text-[11px] px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/10 text-[#6e6e73] dark:text-[#a1a1a6] font-medium">
                                    {item.category}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {onToggleFavoriteLink && (
                                <button
                                  type="button"
                                  onClick={(e) => onToggleFavoriteLink(item.id, e)}
                                  className={`w-10 h-10 rounded-full flex items-center justify-center transition-[color,background-color,transform] duration-popover ease-spring active:scale-90 touch-manipulation cursor-pointer ${
                                    item.favorite
                                      ? 'text-[#FF9500] dark:text-[#FF9F0A] bg-[#FF9500]/[0.12] dark:bg-[#FF9F0A]/[0.16]'
                                      : 'text-[#8e8e93] hover:text-[#FF9500] hover:bg-[#FF9500]/[0.08]'
                                  }`}
                                  aria-label={item.favorite ? 'Bỏ ghim' : 'Ghim lên đầu'}
                                  aria-pressed={Boolean(item.favorite)}
                                >
                                  <span key={item.favorite ? 'pinned' : 'unpinned'} className={item.favorite ? 'apple-pin-pop inline-flex' : 'inline-flex'}>
                                    {item.favorite ? <SFPinFill size={14} /> : <SFPin size={14} />}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onEditLink(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Chỉnh sửa"
                              >
                                <SFPencil size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteLink(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:text-rose-600 hover:bg-rose-500/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Xóa link"
                              >
                                <SFTrash size={15} />
                              </button>
                            </div>
                          </div>

                          {item.note && (
                            <p className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6] line-clamp-2">
                              {item.note}
                            </p>
                          )}

                          <div className="flex items-center gap-2 pt-0.5 flex-wrap">
                            {safeHref ? (
                              <>
                                <a
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  draggable={false}
                                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-full text-[12.5px] font-semibold bg-[#0071e3] text-white active:scale-95 touch-manipulation [-webkit-user-drag:none]"
                                >
                                  <span>Mở link</span>
                                  <SFArrowUpRightSquare size={12} />
                                </a>
                                <button
                                  type="button"
                                  onClick={() => onCopy(item.link, 'đường dẫn', `link-${item.id}`)}
                                  className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-full text-[12.5px] transition-[background-color,color,transform] duration-micro ease-spring active:scale-95 touch-manipulation cursor-pointer ${
                                    copiedKey === `link-${item.id}`
                                      ? 'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#0f7a3a] dark:text-[#5de47a] font-semibold'
                                      : 'font-medium bg-black/[0.05] dark:bg-white/10 text-[#1d1d1f] dark:text-white'
                                  }`}
                                >
                                  {copiedKey === `link-${item.id}` ? (
                                    <SFCheckmark size={13} className="text-[#34c759] dark:text-[#5de47a]" />
                                  ) : (
                                    <SFSquareOnSquare size={13} />
                                  )}
                                  <span>{copiedKey === `link-${item.id}` ? 'Đã chép' : 'Sao chép'}</span>
                                </button>
                              </>
                            ) : (
                              <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">Chưa có URL</span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table Layout (>= 1024px) */}
                <div className="hidden lg:block overflow-x-auto apple-thin-scrollbar overscroll-y-auto">
                  <table
                    role="grid"
                    aria-label="Bảng liên kết nhanh"
                  aria-rowcount={filteredLinks.length + 1}
                  aria-multiselectable="true"
                  className="w-full lg:table-fixed text-left text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7]"
                >
                  <thead className="bg-[var(--fm-surface-table-head)] border-b border-[var(--fm-border-table-head)] text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#ffffff] select-none sticky top-0 z-20">
                    <tr>
                      <th className="w-[44px] pl-4 pr-2 py-3 text-center">
                        <AppleCheckbox
                          size="sm"
                          checked={filteredLinks.length > 0 && selectedIds.size === filteredLinks.length}
                          indeterminate={selectedIds.size > 0 && selectedIds.size < filteredLinks.length}
                          onChange={() => onSelectAll()}
                          title="Chọn tất cả mục để thao tác hàng loạt"
                          ariaLabel="Chọn tất cả liên kết"
                          className="align-middle"
                        />
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap w-[260px]">Tên hạng mục</th>
                      <th className="px-3.5 py-3 whitespace-nowrap w-[144px]">Đường dẫn</th>
                      <th className="px-3.5 py-3 whitespace-nowrap w-[152px]">Danh mục</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Ghi chú</th>
                      <th className="sticky right-0 z-20 px-4 py-3 text-right whitespace-nowrap w-[96px] bg-[var(--fm-surface-table-head)]">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody
                    ref={linksBodyRef}
                    onKeyDown={(e) =>
                      handleTableKeyDown(e, filteredLinks, (idx) => {
                        const item = filteredLinks[idx];
                        if (item) onEditLink(item);
                      })
                    }
                    onPointerDown={handleTbodyPointerDown}
                    onTouchStart={handleTbodyTouchStart}
                    className="divide-y divide-black/[0.045] dark:divide-white/[0.055]"
                  >
                    {loading && filteredLinks.length === 0 ? (
                      <TableSkeleton colSpan={6} rows={6} />
                    ) : (
                      filteredLinks.map((item) => (
                        <LinkTableRow
                          key={item.id}
                          item={item}
                          isDragged={draggedId === item.id}
                          isDragOver={dragOverId === item.id}
                          dropPosition={dragOverId === item.id ? dropPosition : null}
                          copiedKey={copiedKey && copiedKey.endsWith(item.id) ? copiedKey : null}
                          isSelected={selectedIds.has(item.id)}
                          onToggleSelect={onToggleSelect}
                          onToggleFavorite={onToggleFavoriteLink}
                          onDragStart={onDragStart}
                          onDragOver={onDragOver}
                          onDragLeave={onDragLeave}
                          onDrop={onDrop}
                          onDragEnd={onDragEnd}
                          onCopy={onCopy}
                          onEdit={onEditLink}
                          onDelete={onDeleteLink}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
          )}

          {/* 2. SHEET: ACCOUNT VAULT */}
          {activeTab === 'accounts' && (
          <div
            role="tabpanel"
            aria-label="Danh sách Tài khoản & Phần mềm"
            className={`${animationClass} block`}
          >
            {!loading && filteredAccounts.length === 0 ? (
              <div className="py-10 px-4">
                <EmptyState
                  icon={<SFShieldFill size={20} />}
                  title={hasActiveAccountFilter ? 'Không tìm thấy tài khoản nào' : 'Chưa có tài khoản nào'}
                  description={
                    hasActiveAccountFilter
                      ? 'Thử tìm với từ khoá khác hoặc xóa bộ lọc'
                      : 'Lưu trữ thông tin đăng nhập và mật khẩu an toàn trên thiết bị'
                  }
                  actionLabel={!hasActiveAccountFilter ? 'Thêm Tài khoản' : 'Xóa bộ lọc'}
                  onAction={!hasActiveAccountFilter ? onOpenAdd : onClearFilters}
                  secondaryActionLabel={!hasActiveAccountFilter ? 'Nhập từ Excel' : undefined}
                  onSecondaryAction={!hasActiveAccountFilter ? openImportModal : undefined}
                />
              </div>
            ) : (
              <>
                {/* Mobile/Tablet Card Layout (< 1024px) */}
                <div className="lg:hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {!loading && filteredAccounts.length > 0 && (
                    <div className="px-3.5 py-2 bg-[#f8f9fb] dark:bg-[#222226] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={onSelectAll}
                        className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full text-[12px] font-semibold tabular-nums transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] touch-manipulation cursor-pointer ${
                          selectedIds.size > 0
                            ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                            : 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7]'
                        }`}
                      >
                        <span>
                          {selectedIds.size === filteredAccounts.length
                            ? 'Bỏ chọn'
                            : selectedIds.size > 0
                              ? `Đã chọn ${selectedIds.size}/${filteredAccounts.length}`
                              : `Chọn tất cả (${filteredAccounts.length})`}
                        </span>
                      </button>
                      <span className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                        {filteredAccounts.length} tài khoản
                      </span>
                    </div>
                  )}
                  {loading ? (
                    <div className="p-4 space-y-3">
                      {[1, 2, 3].map((k) => (
                        <div key={k} className="h-28 rounded-2xl bg-black/[0.04] dark:bg-white/[0.05]" />
                      ))}
                    </div>
                  ) : (
                    filteredAccounts.map((item) => {
                      const safeHref = sanitizeUrl(item.link);
                      const isShown = !!showPasswordMap[item.id];
                      return (
                        <div
                          key={item.id}
                          className={`list-row-perf p-3.5 space-y-2.5 transition-colors duration-popover ease-spring ${
                            selectedIds.has(item.id)
                              ? 'bg-[var(--fm-surface-row-selected)]'
                              : 'bg-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <AppleCheckbox
                                size="sm"
                                checked={selectedIds.has(item.id)}
                                onChange={() => onToggleSelect(item.id)}
                                ariaLabel={`Chọn tài khoản ${item.software}`}
                              />
                              <p className="text-[14.5px] font-semibold text-[#1d1d1f] dark:text-white truncate">
                                {item.software}
                              </p>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {onToggleFavoriteAccount && (
                                <button
                                  type="button"
                                  onClick={(e) => onToggleFavoriteAccount(item.id, e)}
                                  className={`w-10 h-10 rounded-full flex items-center justify-center transition-[color,background-color,transform] duration-popover ease-spring active:scale-90 touch-manipulation cursor-pointer ${
                                    item.favorite
                                      ? 'text-[#FF9500] dark:text-[#FF9F0A] bg-[#FF9500]/[0.12] dark:bg-[#FF9F0A]/[0.16]'
                                      : 'text-[#8e8e93] hover:text-[#FF9500] hover:bg-[#FF9500]/[0.08]'
                                  }`}
                                  aria-label={item.favorite ? 'Bỏ ghim' : 'Ghim lên đầu'}
                                  aria-pressed={Boolean(item.favorite)}
                                >
                                  <span key={item.favorite ? 'pinned' : 'unpinned'} className={item.favorite ? 'apple-pin-pop inline-flex' : 'inline-flex'}>
                                    {item.favorite ? <SFPinFill size={14} /> : <SFPin size={14} />}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onEditAccount(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Chỉnh sửa"
                              >
                                <SFPencil size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteAccount(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:text-rose-600 hover:bg-rose-500/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Xóa tài khoản"
                              >
                                <SFTrash size={15} />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-1.5">
                            <button
                              type="button"
                              onClick={() => onCopy(item.username, 'tài khoản', `user-${item.id}`)}
                              className={`w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-left transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] touch-manipulation cursor-pointer ${
                                copiedKey === `user-${item.id}`
                                  ? 'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#0f7a3a] dark:text-[#5de47a]'
                                  : 'bg-[var(--fm-surface-input)] text-[#1d1d1f] dark:text-white'
                              }`}
                            >
                              <div className="min-w-0">
                                <span className={`block text-[10.5px] font-medium ${copiedKey === `user-${item.id}` ? 'text-[#0f7a3a]/80 dark:text-[#5de47a]/85' : 'text-[#86868b]'}`}>Tài khoản</span>
                                <span className={`block tabular-nums text-[13px] truncate ${copiedKey === `user-${item.id}` ? 'font-semibold text-[#0f7a3a] dark:text-[#5de47a]' : 'text-[#1d1d1f] dark:text-white'}`}>
                                  {item.username}
                                </span>
                              </div>
                              {copiedKey === `user-${item.id}` ? (
                                <SFCheckmark size={14} className="text-[#34c759] dark:text-[#5de47a] shrink-0" />
                              ) : (
                                <SFSquareOnSquare size={14} className="text-[#86868b] shrink-0" />
                              )}
                            </button>

                            {item.password && item.password.trim() ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onCopy(item.password || '', 'mật khẩu', `pass-${item.id}`)}
                                  className={`flex-1 min-w-0 min-h-[40px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-left transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.98] touch-manipulation cursor-pointer ${
                                    copiedKey === `pass-${item.id}`
                                      ? 'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#0f7a3a] dark:text-[#5de47a]'
                                      : 'bg-[var(--fm-surface-input)] text-[#1d1d1f] dark:text-white'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <span className={`block text-[10.5px] font-medium ${copiedKey === `pass-${item.id}` ? 'text-[#0f7a3a]/80 dark:text-[#5de47a]/85' : 'text-[#86868b]'}`}>Mật khẩu</span>
                                    {isShown ? (
                                      <span className={`block tabular-nums text-[13px] break-all ${copiedKey === `pass-${item.id}` ? 'font-semibold text-[#0f7a3a] dark:text-[#5de47a]' : 'text-[#1d1d1f] dark:text-white'}`}>
                                        {item.password}
                                      </span>
                                    ) : (
                                      <span
                                        className={`inline-flex items-center gap-[3.5px] h-[18px] ${copiedKey === `pass-${item.id}` ? 'text-[#0f7a3a] dark:text-[#5de47a]' : 'text-[#1d1d1f] dark:text-white'}`}
                                        aria-hidden="true"
                                      >
                                        {Array.from({ length: 8 }).map((_, idx) => (
                                          <span key={idx} className="w-[4.5px] h-[4.5px] rounded-full bg-current shrink-0" />
                                        ))}
                                      </span>
                                    )}
                                  </div>
                                  {copiedKey === `pass-${item.id}` ? (
                                    <SFCheckmark size={14} className="text-[#34c759] dark:text-[#5de47a] shrink-0" />
                                  ) : (
                                    <SFSquareOnSquare size={14} className="text-[#86868b] shrink-0" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onTogglePassword(item.id)}
                                  className="w-10 h-10 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] flex items-center justify-center text-[#555558] dark:text-[#d1d1d6] shrink-0 active:scale-90 touch-manipulation cursor-pointer"
                                  aria-label={isShown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                                >
                                  {isShown ? <SFEyeSlash size={16} /> : <SFEye size={16} />}
                                </button>
                              </div>
                            ) : (
                              <div className="min-h-[40px] flex items-center justify-between px-3 py-1.5 rounded-xl bg-[var(--fm-surface-input)]">
                                <div>
                                  <span className="block text-[10.5px] font-medium text-[#86868b]">Mật khẩu</span>
                                  <span className="block text-[13px] text-[#86868b] dark:text-[#98989f]">-</span>
                                </div>
                              </div>
                            )}
                          </div>

                          {item.note && (
                            <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] line-clamp-2">{item.note}</p>
                          )}

                          {safeHref && (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              draggable={false}
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-full text-[12.5px] font-semibold bg-[#0071e3] text-white active:scale-95 touch-manipulation [-webkit-user-drag:none]"
                            >
                              <span>Trang đăng nhập</span>
                              <SFArrowUpRightSquare size={12} />
                            </a>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table Layout (>= 1024px) */}
                <div className="hidden lg:block overflow-x-auto apple-thin-scrollbar overscroll-y-auto">
                  <table
                    role="grid"
                    aria-label="Bảng Tài khoản & Phần mềm"
                  aria-rowcount={filteredAccounts.length + 1}
                  aria-multiselectable="true"
                  className="w-full lg:table-fixed text-left text-[13px] text-[#1d1d1f] dark:text-white"
                >
                  <thead className="bg-[var(--fm-surface-table-head)] border-b border-[var(--fm-border-table-head)] text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#ffffff] select-none sticky top-0 z-20">
                    <tr>
                      <th className="w-[44px] pl-4 pr-2 py-3 text-center">
                        <AppleCheckbox
                          size="sm"
                          checked={filteredAccounts.length > 0 && selectedIds.size === filteredAccounts.length}
                          indeterminate={selectedIds.size > 0 && selectedIds.size < filteredAccounts.length}
                          onChange={() => onSelectAll()}
                          title="Chọn tất cả mục để thao tác hàng loạt"
                          ariaLabel="Chọn tất cả tài khoản"
                          className="align-middle"
                        />
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap w-[168px]">Phần mềm</th>
                      <th className="px-3.5 py-3 whitespace-nowrap w-[180px]">Tên đăng nhập</th>
                      <th className="px-3.5 py-3 whitespace-nowrap w-[176px]">Mật khẩu</th>
                      <th className="px-3.5 py-3 whitespace-nowrap w-[152px]">Trang đăng nhập</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Ghi chú</th>
                      <th className="sticky right-0 z-20 px-4 py-3 text-right whitespace-nowrap w-[96px] bg-[var(--fm-surface-table-head)]">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody
                    ref={accountsBodyRef}
                    onKeyDown={(e) =>
                      handleTableKeyDown(e, filteredAccounts, (idx) => {
                        const item = filteredAccounts[idx];
                        if (item) onEditAccount(item);
                      })
                    }
                    onPointerDown={handleTbodyPointerDown}
                    onTouchStart={handleTbodyTouchStart}
                    className="divide-y divide-black/[0.045] dark:divide-white/[0.055]"
                  >
                    {loading && filteredAccounts.length === 0 ? (
                      <TableSkeleton colSpan={7} rows={6} />
                    ) : (
                      filteredAccounts.map((item) => (
                        <AccountTableRow
                          key={item.id}
                          item={item}
                          isDragged={draggedId === item.id}
                          isDragOver={dragOverId === item.id}
                          dropPosition={dragOverId === item.id ? dropPosition : null}
                          copiedKey={copiedKey && copiedKey.endsWith(item.id) ? copiedKey : null}
                          showPassword={!!showPasswordMap[item.id]}
                          isSelected={selectedIds.has(item.id)}
                          onToggleSelect={onToggleSelect}
                          onToggleFavorite={onToggleFavoriteAccount}
                          onTogglePassword={onTogglePassword}
                          onDragStart={onDragStart}
                          onDragOver={onDragOver}
                          onDragLeave={onDragLeave}
                          onDrop={onDrop}
                          onDragEnd={onDragEnd}
                          onCopy={onCopy}
                          onEdit={onEditAccount}
                          onDelete={onDeleteAccount}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
          )}

          {/* 3. SHEET: STORE DIRECTORY */}
          {activeTab === 'stores' && (
          <div
            role="tabpanel"
            aria-label="Danh sách Cửa hàng"
            className={`${animationClass} block`}
          >
            {!loading && filteredStores.length === 0 ? (
              <div className="py-10 px-4">
                <EmptyState
                  icon={<SFStorefront size={20} />}
                  title={hasActiveStoreFilter ? 'Không tìm thấy cửa hàng nào' : 'Chưa có cửa hàng nào'}
                  description={
                    hasActiveStoreFilter
                      ? 'Thử tìm theo mã CH, địa chỉ hoặc xóa bộ lọc'
                      : 'Danh sách hệ thống cửa hàng và vị trí Google Maps'
                  }
                  actionLabel={!hasActiveStoreFilter ? 'Thêm Cửa hàng' : 'Xóa bộ lọc'}
                  onAction={!hasActiveStoreFilter ? onOpenAdd : onClearFilters}
                  secondaryActionLabel={!hasActiveStoreFilter ? 'Nhập từ Excel' : undefined}
                  onSecondaryAction={!hasActiveStoreFilter ? openImportModal : undefined}
                />
              </div>
            ) : (
              <>
                {/* Mobile/Tablet Card Layout (< 1024px) */}
                <div className="lg:hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {!loading && filteredStores.length > 0 && (
                    <div className="px-3.5 py-2 bg-[#f8f9fb] dark:bg-[#222226] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={onSelectAll}
                        className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full text-[12px] font-semibold tabular-nums transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.96] touch-manipulation cursor-pointer ${
                          selectedIds.size > 0
                            ? 'bg-[#0071e3] dark:bg-[#0a84ff] text-white'
                            : 'bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-[#f5f5f7]'
                        }`}
                      >
                        <span>
                          {selectedIds.size === filteredStores.length
                            ? 'Bỏ chọn'
                            : selectedIds.size > 0
                              ? `Đã chọn ${selectedIds.size}/${filteredStores.length}`
                              : `Chọn tất cả (${filteredStores.length})`}
                        </span>
                      </button>
                      <span className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                        {filteredStores.length} cửa hàng
                      </span>
                    </div>
                  )}
                  {loading ? (
                    <div className="p-4 space-y-3">
                      {[1, 2, 3].map((k) => (
                        <div key={k} className="h-24 rounded-2xl bg-black/[0.04] dark:bg-white/[0.05]" />
                      ))}
                    </div>
                  ) : (
                    filteredStores.map((item) => {
                      const safeMaps = sanitizeUrl(item.googleMaps);
                      return (
                        <div
                          key={item.id}
                          className={`list-row-perf p-3.5 space-y-2.5 transition-colors duration-popover ease-spring ${
                            selectedIds.has(item.id)
                              ? 'bg-[var(--fm-surface-row-selected)]'
                              : 'bg-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              <AppleCheckbox
                                size="sm"
                                checked={selectedIds.has(item.id)}
                                onChange={() => onToggleSelect(item.id)}
                                ariaLabel={`Chọn cửa hàng ${item.storeCode}`}
                              />
                              <button
                                type="button"
                                onClick={() => onCopy(item.storeCode || '', 'mã cửa hàng', `store-code-${item.id}`)}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold text-[13px] transition-[background-color,color,transform] duration-micro ease-spring active:scale-95 touch-manipulation cursor-pointer ${
                                  copiedKey === `store-code-${item.id}`
                                    ? 'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#0f7a3a] dark:text-[#5de47a]'
                                    : 'bg-[var(--fm-surface-input)] text-[#1d1d1f] dark:text-[#f5f5f7]'
                                }`}
                              >
                                <span>{item.storeCode}</span>
                                {copiedKey === `store-code-${item.id}` ? (
                                  <SFCheckmark size={12} className="text-[#34c759] dark:text-[#5de47a]" />
                                ) : (
                                  <SFSquareOnSquare size={11} className="opacity-60" />
                                )}
                              </button>
                              {item.type && (
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/10 text-[#6e6e73] dark:text-[#a1a1a6] font-medium">
                                  {item.type}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {onToggleFavoriteStore && (
                                <button
                                  type="button"
                                  onClick={(e) => onToggleFavoriteStore(item.id, e)}
                                  className={`w-10 h-10 rounded-full flex items-center justify-center transition-[color,background-color,transform] duration-popover ease-spring active:scale-90 touch-manipulation cursor-pointer ${
                                    item.favorite
                                      ? 'text-[#FF9500] dark:text-[#FF9F0A] bg-[#FF9500]/[0.12] dark:bg-[#FF9F0A]/[0.16]'
                                      : 'text-[#8e8e93] hover:text-[#FF9500] hover:bg-[#FF9500]/[0.08]'
                                  }`}
                                  aria-label={item.favorite ? 'Bỏ ghim' : 'Ghim lên đầu'}
                                  aria-pressed={Boolean(item.favorite)}
                                >
                                  <span key={item.favorite ? 'pinned' : 'unpinned'} className={item.favorite ? 'apple-pin-pop inline-flex' : 'inline-flex'}>
                                    {item.favorite ? <SFPinFill size={14} /> : <SFPin size={14} />}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onEditStore(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Chỉnh sửa"
                              >
                                <SFPencil size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteStore(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:text-rose-600 hover:bg-rose-500/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Xóa cửa hàng"
                              >
                                <SFTrash size={15} />
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onCopy(item.address || '', 'địa chỉ', `store-${item.id}`)}
                            className={`w-full flex items-start justify-between gap-2 text-left text-[13.5px] leading-relaxed rounded-xl px-2.5 py-1.5 -mx-2.5 transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.99] touch-manipulation cursor-pointer ${
                              copiedKey === `store-${item.id}`
                                ? 'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#0f7a3a] dark:text-[#5de47a] font-semibold'
                                : 'text-[#1d1d1f] dark:text-[#f5f5f7]'
                            }`}
                          >
                            <span className="min-w-0 flex-1">{item.address}</span>
                            {copiedKey === `store-${item.id}` ? (
                              <SFCheckmark size={14} className="text-[#34c759] dark:text-[#5de47a] shrink-0 mt-1" />
                            ) : (
                              <SFSquareOnSquare size={13} className="text-[#86868b] opacity-55 shrink-0 mt-1" />
                            )}
                          </button>

                          <div
                            className={`grid ${
                              safeMaps ? 'grid-cols-3' : 'grid-cols-2'
                            } gap-1.5 w-full sm:flex sm:items-center sm:gap-2 sm:flex-wrap sm:w-auto pt-0.5`}
                          >
                            {(item.googleMaps || item.address) && (
                              <button
                                type="button"
                                onClick={() => onPreviewMapStore(item)}
                                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2 sm:px-3.5 py-1.5 rounded-full text-[12px] sm:text-[12.5px] font-semibold bg-[#0071e3] text-white whitespace-nowrap active:scale-95 touch-manipulation cursor-pointer"
                              >
                                <SFMappinAndEllipse size={12} className="shrink-0" />
                                <span className="sm:hidden">Bản đồ</span>
                                <span className="hidden sm:inline">Xem bản đồ</span>
                              </button>
                            )}
                            {safeMaps && (
                              <a
                                href={safeMaps}
                                target="_blank"
                                rel="noopener noreferrer"
                                draggable={false}
                                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2 sm:px-3 py-1.5 rounded-full text-[12px] sm:text-[12.5px] font-medium bg-black/[0.05] dark:bg-white/10 text-[#1d1d1f] dark:text-white whitespace-nowrap active:scale-95 touch-manipulation [-webkit-user-drag:none]"
                              >
                                <span className="sm:hidden">Maps</span>
                                <span className="hidden sm:inline">Google Maps</span>
                                <SFArrowUpRightSquare size={12} className="shrink-0" />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => onCopy(formatStoreSummary(item), 'thông tin cửa hàng', `store-summary-${item.id}`)}
                              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2 sm:px-3 py-1.5 rounded-full text-[12px] sm:text-[12.5px] font-medium bg-black/[0.05] dark:bg-white/10 text-[#1d1d1f] dark:text-white whitespace-nowrap active:scale-95 touch-manipulation cursor-pointer"
                            >
                              {copiedKey === `store-summary-${item.id}` ? (
                                <SFCheckmark size={13} className="text-[#34c759] shrink-0" />
                              ) : (
                                <SFDocumentOnClipboard size={13} className="shrink-0" />
                              )}
                              <span className="sm:hidden">
                                {copiedKey === `store-summary-${item.id}` ? 'Đã chép' : 'Chép'}
                              </span>
                              <span className="hidden sm:inline">
                                {copiedKey === `store-summary-${item.id}` ? 'Đã chép' : 'Chép chuẩn'}
                              </span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table Layout (>= 1024px) */}
                <div className="hidden lg:block overflow-x-auto apple-thin-scrollbar overscroll-y-auto">
                  <table
                    role="grid"
                    aria-label="Bảng danh sách cửa hàng"
                  aria-rowcount={filteredStores.length + 1}
                  aria-multiselectable="true"
                  className="w-full lg:table-fixed text-left text-[13px] text-[#1d1d1f] dark:text-white"
                >
                  <thead className="bg-[var(--fm-surface-table-head)] border-b border-[var(--fm-border-table-head)] text-[12px] font-bold tracking-[0.01em] text-[#1d1d1f] dark:text-[#ffffff] select-none sticky top-0 z-20">
                    <tr>
                      <th className="w-[44px] pl-4 pr-2 py-3 text-center">
                        <AppleCheckbox
                          size="sm"
                          checked={filteredStores.length > 0 && selectedIds.size === filteredStores.length}
                          indeterminate={selectedIds.size > 0 && selectedIds.size < filteredStores.length}
                          onChange={() => onSelectAll()}
                          title="Chọn tất cả mục để thao tác hàng loạt"
                          ariaLabel="Chọn tất cả cửa hàng"
                          className="align-middle"
                        />
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap w-[180px]">Mã cửa hàng</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Địa chỉ cửa hàng</th>
                      <th className="px-3.5 py-3 whitespace-nowrap w-[120px]">Khu vực / Loại</th>
                      <th className="px-3.5 py-3 whitespace-nowrap w-[164px]">Google Maps</th>
                      <th className="sticky right-0 z-20 px-4 py-3 text-right whitespace-nowrap w-[120px] bg-[var(--fm-surface-table-head)]">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody
                    ref={storesBodyRef}
                    onKeyDown={(e) =>
                      handleTableKeyDown(e, filteredStores, (idx) => {
                        const item = filteredStores[idx];
                        if (item) onEditStore(item);
                      })
                    }
                    onPointerDown={handleTbodyPointerDown}
                    onTouchStart={handleTbodyTouchStart}
                    className="divide-y divide-black/[0.045] dark:divide-white/[0.055]"
                  >
                    {loading && filteredStores.length === 0 ? (
                      <TableSkeleton colSpan={6} rows={6} />
                    ) : (
                      filteredStores.map((item) => (
                        <StoreTableRow
                          key={item.id}
                          item={item}
                          isDragged={draggedId === item.id}
                          isDragOver={dragOverId === item.id}
                          dropPosition={dragOverId === item.id ? dropPosition : null}
                          copiedKey={copiedKey && copiedKey.endsWith(item.id) ? copiedKey : null}
                          isSelected={selectedIds.has(item.id)}
                          onToggleSelect={onToggleSelect}
                          onToggleFavorite={onToggleFavoriteStore}
                          onDragStart={onDragStart}
                          onDragOver={onDragOver}
                          onDragLeave={onDragLeave}
                          onDrop={onDrop}
                          onDragEnd={onDragEnd}
                          onCopy={onCopy}
                          onPreviewMap={onPreviewMapStore}
                          onEdit={onEditStore}
                          onDelete={onDeleteStore}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
          )}
        </div>

        {/* Floating Apple Drag Preview Pill (120fps direct translate3d via portal to document.body) */}
        {activeDraggedMeta && typeof document !== 'undefined' && createPortal(
          <div
            ref={dragGhostRef}
            aria-hidden="true"
            className="fixed top-0 left-0 z-spotlight pointer-events-none will-change-transform"
          >
            <div className="apple-drag-lift-in flex items-center gap-2 max-w-[300px] px-3.5 py-2 rounded-[14px] bg-white dark:bg-[#24242a] shadow-[0_14px_34px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,113,227,0.16)]">
              <span className="w-5 h-5 rounded-md bg-[#0071e3]/12 dark:bg-[#2997ff]/20 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center shrink-0">
                <SFLine3Horizontal size={11.5} />
              </span>
              {activeDraggedMeta.favorite && (
                <SFPinFill size={11.5} className="text-[#D97706] dark:text-[#FFB340] rotate-[32deg] shrink-0" />
              )}
              <span className="text-[13px] font-semibold text-[#1d1d1f] dark:text-white truncate tracking-[-0.01em]">
                {activeDraggedMeta.title}
              </span>
              {activeDraggedMeta.sub && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.1] text-[#6e6e73] dark:text-[#a1a1a6] truncate max-w-[90px] shrink-0">
                  {activeDraggedMeta.sub}
                </span>
              )}
            </div>
          </div>,
          document.body
        )}
      </div>
    );
  }
);
