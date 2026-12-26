import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  SFMagnifyingglass,
  SFArrowUpRightSquare,
  SFArrowRight,
  SFReturn,
  SFClock,
  SFSquareOnSquare,
  SFCheckmark,
} from 'sf-symbols-lib';
import { cn } from '@/lib/utils';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import { CloseButton } from '@/components/ui/close-button';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import {
  FilterCategory,
  HighlightedText,
  SEARCH_FILTER_CATEGORIES,
  useGlobalSearch,
} from '@/components/ui/globalSearchEngine';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenImportModal?: () => void;
  initialQuery?: string;
  onQuerySync?: (query: string) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onOpenImportModal,
  initialQuery = '',
  onQuerySync,
}) => {
  const {
    shouldRender: isMounted,
    isExiting: isClosing,
    isEntered,
  } = useAnimatedPresence(isOpen, motionTokens.duration.exit);
  const [query, setQuery] = useState(initialQuery);
  const [activeCategory, setActiveCategory] = useState<FilterCategory>('all');
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const interactionModeRef = useRef<'pointer' | 'keyboard'>('pointer');
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const updateQuery = useCallback(
    (next: string) => {
      setQuery(next);
      onQuerySync?.(next);
    },
    [onQuerySync]
  );

  const handleClose = useCallback(() => {
    if (isClosing) return;
    onClose();
  }, [isClosing, onClose]);

  const {
    results,
    counts,
    recentSearches,
    popularTags,
    copiedItemId,
    clearRecentSearches,
    handleQuickCopy,
    handleExecute,
  } = useGlobalSearch({
    active: isOpen,
    query,
    activeCategory,
    maxAllResults: 24,
    onAfterExecute: handleClose,
    onOpenImportModal,
  });

  // Body scroll lock & focus restoration while Spotlight dialog is mounted
  useEffect(() => {
    if (!isMounted) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const releaseScrollLock = acquireBodyScrollLock();
    return () => {
      releaseScrollLock();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        try {
          prev.focus({ preventScroll: true });
        } catch {
          prev.focus();
        }
      }
    };
  }, [isMounted]);

  // Sync incoming initialQuery whenever CommandPalette transitions to open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setQuery(initialQuery);
    setActiveCategory('all');
    setSelectedIndex(initialQuery.trim().length > 0 ? 0 : -1);

    const focusTimer = setTimeout(() => {
      if (cancelled) return;
      const input = inputRef.current;
      if (input) {
        input.focus();
        const len = input.value.length;
        try {
          input.setSelectionRange(len, len);
        } catch {
          // Ignore selection range errors on unsupported inputs
        }
      }
      listRef.current?.scrollTo({ top: 0 });
    }, 50);

    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
    };
  }, [isOpen, initialQuery]);

  // Reset highlight & scroll on query/category change: only auto-highlight when user actively typed a query
  useEffect(() => {
    setSelectedIndex(query.trim().length > 0 && results.length > 0 ? 0 : -1);
    listRef.current?.scrollTo({ top: 0 });
  }, [query, activeCategory, results.length]);

  const handleItemMouseEnter = (idx: number) => {
    interactionModeRef.current = 'pointer';
    setSelectedIndex(idx);
  };

  // Keyboard navigation & shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'k' || e.code === 'KeyK')) {
        if (isOpen) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          handleClose();
        }
        return;
      }
      if (!isOpen || isClosing) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        handleClose();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const currentIdx = SEARCH_FILTER_CATEGORIES.indexOf(activeCategory);
        const nextIdx = e.shiftKey
          ? (currentIdx - 1 + SEARCH_FILTER_CATEGORIES.length) % SEARCH_FILTER_CATEGORIES.length
          : (currentIdx + 1) % SEARCH_FILTER_CATEGORIES.length;
        setActiveCategory(SEARCH_FILTER_CATEGORIES[nextIdx]);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        interactionModeRef.current = 'keyboard';
        setSelectedIndex((prev) => {
          if (results.length === 0) return -1;
          if (prev < 0) return 0;
          return prev < results.length - 1 ? prev + 1 : 0;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        interactionModeRef.current = 'keyboard';
        setSelectedIndex((prev) => {
          if (results.length === 0) return -1;
          if (prev <= 0) return results.length - 1;
          return prev - 1;
        });
      } else if (e.key === 'Home') {
        if (results.length > 0) {
          e.preventDefault();
          setSelectedIndex(0);
        }
      } else if (e.key === 'End') {
        if (results.length > 0) {
          e.preventDefault();
          setSelectedIndex(results.length - 1);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const targetIdx = selectedIndex >= 0 && selectedIndex < results.length ? selectedIndex : 0;
        if (results[targetIdx]) {
          handleExecute(results[targetIdx]);
        }
      } else if (
        e.key === ' ' &&
        document.activeElement !== inputRef.current &&
        selectedIndex >= 0 &&
        results[selectedIndex]
      ) {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl?.getAttribute('role') === 'option') {
          e.preventDefault();
          handleExecute(results[selectedIndex]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isClosing, results, selectedIndex, activeCategory, handleClose, handleExecute]);

  // Keep keyboard-selected result scrolled into view
  useEffect(() => {
    if (selectedIndex < 0 || !listRef.current) return;
    const activeBtn = listRef.current.querySelector<HTMLElement>(`[data-cp-index="${selectedIndex}"]`);
    activeBtn?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!isMounted) return null;

  const filterTabs: { id: FilterCategory; label: string; count: number }[] = [
    { id: 'all', label: 'Tất cả', count: counts.all },
    { id: 'po', label: 'Đơn PO', count: counts.po },
    { id: 'note', label: 'Ghi chú', count: counts.note },
    { id: 'link', label: 'Links', count: counts.link },
    { id: 'account', label: 'Tài khoản', count: counts.account },
    { id: 'store', label: 'Cửa hàng', count: counts.store },
    { id: 'setting', label: 'Cài đặt', count: counts.setting },
    { id: 'action', label: 'Tác vụ', count: counts.action },
  ];

  return createPortal(
    <div className="fixed inset-0 z-spotlight flex items-start justify-center pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] sm:pt-20 pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:px-4 pb-[env(safe-area-inset-bottom,0px)]">
      {/* Backdrop */}
      <div
        className={cn(
          'fixed inset-0 bg-black/45 dark:bg-black/70',
          isClosing
            ? 'liquid-backdrop-exit'
            : isEntered
              ? 'liquid-backdrop-enter'
              : 'apple-enter-prepare'
        )}
        onClick={handleClose}
      />

      {/* Main Spotlight Dialog */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tìm kiếm nhanh Spotlight"
        className={cn(
          'relative w-[calc(100vw-24px)] sm:w-full max-w-2xl sm:max-w-[700px] max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-7rem)] bg-white dark:bg-[#1c1c1e] rounded-[22px] shadow-[0_32px_90px_rgba(0,0,0,0.32),0_10px_30px_rgba(0,0,0,0.12),inset_0_1.5px_1px_rgba(255,255,255,1)] dark:shadow-[0_36px_100px_rgba(0,0,0,0.85),0_12px_36px_rgba(0,0,0,0.6),inset_0_1.5px_1px_rgba(255,255,255,0.14)] border border-black/10 dark:border-white/14 overflow-hidden overscroll-contain z-10 flex flex-col',
          isClosing
            ? 'liquid-droplet-exit'
            : isEntered
              ? 'liquid-droplet-enter'
              : 'apple-enter-prepare'
        )}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 sm:px-5 py-3.5 border-b border-black/[0.06] dark:border-white/10 bg-white dark:bg-[#1e1e24]">
          <div className="w-8 h-8 rounded-xl bg-[#0071e3]/10 dark:bg-[#2997ff]/15 text-[#0066cc] dark:text-[#2997ff] flex items-center justify-center shrink-0">
            <SFMagnifyingglass size={16} />
          </div>

          <input
            ref={inputRef}
            autoFocus
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-autocomplete="list"
            aria-activedescendant={selectedIndex >= 0 ? `cp-option-${selectedIndex}` : undefined}
            aria-label="Tìm ghi chú, links, tài khoản, cửa hàng, cài đặt"
            value={query}
            onChange={(e) => updateQuery(e.target.value)}
            placeholder="Tìm kiếm trong Buyo..."
            className="w-full text-[16.5px] tracking-[-0.015em] bg-transparent text-[#1d1d1f] dark:text-white placeholder:text-[#86868b] dark:placeholder:text-[#8e8e93] border-0 outline-none ring-0 p-0 shadow-none font-normal"
            style={{ outline: 'none', boxShadow: 'none', border: 'none', caretColor: '#0071e3' }}
          />

          <div className="flex items-center gap-1.5 shrink-0">
            {query && (
              <button
                type="button"
                onClick={() => {
                  updateQuery('');
                  inputRef.current?.focus();
                }}
                className="px-2.5 py-1 rounded-full text-[12px] font-medium bg-black/[0.05] dark:bg-white/10 hover:bg-black/[0.1] dark:hover:bg-white/15 text-[#555558] dark:text-[#d1d1d6] transition-colors cursor-pointer active:scale-95 touch-manipulation"
                aria-label="Xóa từ khóa tìm kiếm"
                title="Xóa từ khóa tìm kiếm"
              >
                Xóa
              </button>
            )}

            <CloseButton
              onClick={handleClose}
              size="md"
              className="ml-0.5"
              title="Đóng tìm kiếm (Esc)"
            />
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div
          role="tablist"
          aria-label="Lọc danh mục tìm kiếm"
          className="flex items-center sm:flex-wrap gap-1.5 px-4 py-2 border-b border-black/[0.05] dark:border-white/[0.07] bg-[#f9f9fb] dark:bg-white/[0.02] overflow-x-auto sm:overflow-visible scrollbar-none touch-pan-x"
        >
          {filterTabs.map((cat, catIdx, arr) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={activeCategory === cat.id}
              aria-controls="command-palette-listbox"
              onClick={() => setActiveCategory(cat.id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  setActiveCategory(arr[(catIdx + 1) % arr.length].id);
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  setActiveCategory(arr[(catIdx - 1 + arr.length) % arr.length].id);
                }
              }}
              className={cn(
                'px-2.5 py-1 rounded-full font-semibold active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer flex items-center gap-1.5 whitespace-nowrap text-[12px]',
                activeCategory === cat.id
                  ? 'bg-[#0071e3] text-white shadow-[0_2px_8px_rgba(0,113,227,0.32)]'
                  : 'bg-black/[0.045] dark:bg-white/[0.07] text-[#555558] dark:text-[#d1d1d6] hover:bg-black/[0.08] dark:hover:bg-white/[0.13] hover:text-[#1d1d1f] dark:hover:text-white'
              )}
            >
              <span>{cat.label}</span>
              <span
                className={cn(
                  'text-[10.5px] font-medium tabular-nums',
                  activeCategory === cat.id ? 'text-white/90' : 'text-[#86868b] dark:text-[#98989f]'
                )}
              >
                {cat.count}
              </span>
            </button>
          ))}
        </div>

        <div className="sr-only" role="status" aria-live="polite">
          {query ? `Có ${results.length} kết quả cho ${query}` : `${results.length} mục đề xuất`}
        </div>

        {/* Content Body */}
        <div
          ref={listRef}
          className="flex-1 min-h-0 max-h-[440px] sm:max-h-[470px] overflow-y-auto overscroll-contain apple-thin-scrollbar px-3.5 py-3 space-y-2 scroll-smooth"
        >
          {/* Single clean chip row when query is empty (Recent OR Quick Suggestions - never both stacked) */}
          {!query && (
            <div className="px-1.5 pb-1.5 space-y-3">
              {recentSearches.length > 0 ? (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                      <SFClock size={12.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                      Tìm kiếm gần đây
                    </span>
                    <button
                      type="button"
                      onClick={clearRecentSearches}
                      className="text-[11.5px] text-[#0066cc] dark:text-[#2997ff] hover:underline font-medium cursor-pointer"
                    >
                      Xóa lịch sử
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {recentSearches.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => updateQuery(term)}
                        className="px-3 py-1 text-[12px] rounded-full bg-black/[0.04] dark:bg-white/[0.08] hover:bg-[#0071e3]/10 dark:hover:bg-[#2997ff]/15 hover:text-[#0066cc] dark:hover:text-[#4da6ff] text-[#1d1d1f] dark:text-white active:scale-95 transition-[transform,background-color,color] duration-150 border border-black/[0.06] dark:border-white/10 cursor-pointer font-medium"
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-2">
                    Tìm kiếm phổ biến
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {popularTags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => updateQuery(tag)}
                        className="px-3 py-1 text-[12px] rounded-full bg-black/[0.04] dark:bg-white/[0.08] hover:bg-[#0071e3]/10 dark:hover:bg-[#2997ff]/15 hover:text-[#0066cc] dark:hover:text-[#4da6ff] text-[#1d1d1f] dark:text-[#f5f5f7] active:scale-95 transition-[transform,background-color,color] duration-150 border border-black/[0.06] dark:border-white/10 cursor-pointer font-medium"
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-black/[0.06] dark:border-white/10 pt-2.5 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                {activeCategory === 'all' ? 'Đề xuất hàng đầu' : filterTabs.find((t) => t.id === activeCategory)?.label}
              </div>
            </div>
          )}

          {/* Clean Sentence-case Results Header when searching */}
          {query && (
            <div className="px-1.5 pt-0.5 pb-1 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center justify-between">
              <span>
                Kết quả cho &ldquo;{query}&rdquo; ({results.length})
              </span>
            </div>
          )}

          {/* Results List */}
          {results.length > 0 ? (
            <div
              id="command-palette-listbox"
              role="listbox"
              aria-label="Kết quả tìm kiếm"
              className="space-y-1"
              onMouseLeave={() => {
                if (interactionModeRef.current === 'pointer') {
                  setSelectedIndex(-1);
                }
              }}
            >
              {results.map((item, idx) => {
                const isSelected = idx === selectedIndex;
                const copyKey = `${item.type}-${item.id}`;
                const isCopied = copiedItemId === copyKey;
                return (
                  <div
                    key={`${item.type}-${item.id || item.path}-${idx}`}
                    id={`cp-option-${idx}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    data-cp-index={idx}
                    onClick={() => handleExecute(item)}
                    onMouseEnter={() => handleItemMouseEnter(idx)}
                    className={cn(
                      'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left active:scale-[0.99] transition-[transform,background-color] duration-150 ease-spring group cursor-pointer',
                      isSelected
                        ? 'bg-[#0071e3]/10 dark:bg-[#0A84FF]/26 dark:ring-1 dark:ring-[#64D2FF]/25'
                        : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.06]'
                    )}
                  >
                    {/* Category Icon */}
                    <div
                      className={cn(
                        'w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150',
                        item.iconBg,
                        item.iconColor,
                        isSelected ? 'scale-105' : 'group-hover:scale-105'
                      )}
                    >
                      {item.icon}
                    </div>

                    {/* Title & Subtitle */}
                    <div className="flex-1 min-w-0">
                      <HighlightedText
                        text={item.label}
                        query={query}
                        className={cn(
                          'block truncate text-[13.5px]',
                          isSelected
                            ? 'text-[#0066cc] dark:text-white font-semibold'
                            : 'text-[#1d1d1f] dark:text-white font-medium'
                        )}
                      />
                      {item.sub && (
                        <div
                          className={cn(
                            'text-[12px] truncate mt-0.5',
                            isSelected ? 'text-[#555558] dark:text-[#e5e5ea]' : 'text-[#636366] dark:text-[#a1a1a6]'
                          )}
                        >
                          <HighlightedText text={item.sub} query={query} />
                        </div>
                      )}
                    </div>

                    {/* Right-Aligned Category Badge Column */}
                    {item.tag && (
                      <span
                        className={cn(
                          'ml-auto text-[10.5px] font-medium px-2 py-0.5 rounded-md shrink-0 whitespace-nowrap',
                          isSelected
                            ? 'bg-black/[0.06] dark:bg-white/15 text-[#555558] dark:text-white/90'
                            : 'bg-black/[0.045] dark:bg-white/[0.09] text-[#6e6e73] dark:text-[#c7c7cc]'
                        )}
                      >
                        {item.tag}
                      </span>
                    )}

                    {/* 1-Click Direct Copy Action */}
                    {item.copyText && (
                      <button
                        type="button"
                        onClick={(e) => handleQuickCopy(e, item)}
                        className={cn(
                          'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-[background-color,color,transform,opacity] duration-200 ease-spring active:scale-[0.96] cursor-pointer shrink-0',
                          isCopied
                            ? 'bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                            : 'bg-black/[0.05] dark:bg-white/[0.09] hover:bg-[#0071e3] dark:hover:bg-[#0a84ff] hover:text-white text-[#555558] dark:text-[#d1d1d6] opacity-90 group-hover:opacity-100'
                        )}
                        title={`Sao chép nhanh ${item.copyLabel || 'nội dung'}`}
                        aria-label={`Sao chép ${item.copyLabel || 'nội dung'}`}
                      >
                        {isCopied ? (
                          <SFCheckmark size={11.5} />
                        ) : (
                          <SFSquareOnSquare size={11.5} />
                        )}
                        <span className="hidden sm:inline">
                          {isCopied
                            ? 'Đã chép'
                            : item.type === 'account'
                            ? 'Chép MK'
                            : item.type === 'store'
                            ? 'Chép CH'
                            : 'Chép'}
                        </span>
                      </button>
                    )}

                    {/* Right Action Hint */}
                    {isSelected ? (
                      <div className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/16 text-[11px] font-semibold text-[#0066cc] dark:text-white shrink-0">
                        <span>Mở</span>
                        <SFReturn size={12} />
                      </div>
                    ) : item.url || item.mapsUrl ? (
                      <SFArrowUpRightSquare size={14} className="shrink-0 text-[#86868b] opacity-40 group-hover:opacity-80 transition-opacity" />
                    ) : (
                      <SFArrowRight size={14} className="shrink-0 text-[#86868b] opacity-40 group-hover:opacity-80 transition-opacity" />
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div id="command-palette-listbox" role="listbox" aria-label="Kết quả tìm kiếm" className="py-10 text-center px-4">
              <div className="w-10 h-10 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.06] dark:border-white/10 flex items-center justify-center mx-auto mb-2.5 text-[#76767b]">
                <SFMagnifyingglass size={20} className="opacity-45" />
              </div>
              <p className="text-[13.5px] font-medium text-[#1d1d1f] dark:text-white">
                Không tìm thấy kết quả cho &ldquo;{query}&rdquo;
              </p>
              <p className="text-[12px] text-[#6e6e73] dark:text-[#98989f] mt-1 max-w-sm mx-auto">
                Thử tìm theo tên ghi chú, mã cửa hàng (FM01), phần mềm (SAP, POS) hoặc cài đặt.
              </p>
              {activeCategory !== 'all' && (
                <button
                  type="button"
                  onClick={() => setActiveCategory('all')}
                  className="mt-3 px-3 py-1.5 rounded-full text-[12px] font-medium text-[#0066cc] dark:text-[#2997ff] bg-[#0071e3]/10 dark:bg-[#2997ff]/15 hover:bg-[#0071e3]/18 transition-colors cursor-pointer"
                >
                  Tìm trong tất cả danh mục
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer Navigation Bar (auto-hidden on coarse-pointer touch tablets/phones) */}
        <div className="apple-desktop-kbd hidden sm:flex px-5 py-2.5 border-t border-black/[0.06] dark:border-white/10 bg-[#f5f5f7]/90 dark:bg-[#18181c]/90 items-center justify-between text-[11.5px] text-[#636366] dark:text-[#98989f]">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-[#272729] rounded border border-black/[0.08] dark:border-white/10 shadow-2xs font-semibold text-[#1d1d1f] dark:text-white">
                ↑↓
              </kbd>
              <span>di chuyển</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-[#272729] rounded border border-black/[0.08] dark:border-white/10 shadow-2xs font-semibold text-[#1d1d1f] dark:text-white">
                ↵
              </kbd>
              <span>mở</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-[#272729] rounded border border-black/[0.08] dark:border-white/10 shadow-2xs font-semibold text-[#1d1d1f] dark:text-white">
                Tab
              </kbd>
              <span>đổi lọc</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-[#272729] rounded border border-black/[0.08] dark:border-white/10 shadow-2xs font-semibold text-[#1d1d1f] dark:text-white">
                Esc
              </kbd>
              <span>đóng</span>
            </span>
          </div>

          <span className="font-semibold text-[11px] text-[#6e6e73] dark:text-[#8e8e93]">
            Buyo Spotlight
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
};
