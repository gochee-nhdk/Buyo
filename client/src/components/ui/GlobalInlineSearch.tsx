import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  SFArrowRight,
  SFArrowUpLeftAndArrowDownRight,
  SFArrowUpRightSquare,
  SFCheckmark,
  SFClock,
  SFMagnifyingglass,
  SFReturn,
  SFSquareOnSquare,
  SFXmark,
} from 'sf-symbols-lib';
import {
  HighlightedText,
  PaletteItem,
  useGlobalSearch,
} from '@/components/ui/globalSearchEngine';
import { CloseButton } from '@/components/ui/close-button';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { zIndexTokens } from '@/lib/designTokens';
import { motionTokens } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface GlobalInlineSearchHandle {
  focus: () => void;
  isFocused: () => boolean;
  closeDropdown: () => void;
}

export interface GlobalInlineSearchProps {
  isMac: boolean;
  query: string;
  onQueryChange: (nextQuery: string) => void;
  onExpandToModal: (currentQuery: string) => void;
  onOpenImportModal?: () => void;
  onPrefetchModal?: () => void;
  isModalOpen?: boolean;
}

const INLINE_MAX_RESULTS = 9;

export const GlobalInlineSearch = forwardRef<GlobalInlineSearchHandle, GlobalInlineSearchProps>(
  function GlobalInlineSearch(
    {
      isMac,
      query,
      onQueryChange,
      onExpandToModal,
      onOpenImportModal,
      onPrefetchModal,
      isModalOpen = false,
    },
    ref
  ) {
    const [isFocused, setIsFocused] = useState(false);
    const [desktopDropdownOpen, setDesktopDropdownOpen] = useState(false);
    const [mobileOverlayOpen, setMobileOverlayOpen] = useState(false);
    const [instantDismissMobile, setInstantDismissMobile] = useState(false);
    const [selectedIndex, setSelectedIndex] = useState<number>(-1);
    const [mobileViewportMaxListHeight, setMobileViewportMaxListHeight] = useState<number | null>(null);
    const interactionModeRef = useRef<'pointer' | 'keyboard'>('pointer');

    const capsuleRef = useRef<HTMLDivElement>(null);
    const desktopInputRef = useRef<HTMLInputElement>(null);
    const mobileInputRef = useRef<HTMLInputElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    const isSearchActive = desktopDropdownOpen || mobileOverlayOpen;

    const closeAll = useCallback(() => {
      setDesktopDropdownOpen(false);
      setMobileOverlayOpen(false);
      setIsFocused(false);
      setSelectedIndex(-1);
    }, []);

    // Close inline dropdown immediately if the full CommandPalette modal opens
    useEffect(() => {
      if (isModalOpen) {
        closeAll();
      }
    }, [isModalOpen, closeAll]);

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
      active: isSearchActive,
      query,
      activeCategory: 'all',
      maxAllResults: INLINE_MAX_RESULTS,
      onAfterExecute: () => {
        if (mobileOverlayOpen) {
          setInstantDismissMobile(true);
        }
        closeAll();
        desktopInputRef.current?.blur();
        mobileInputRef.current?.blur();
      },
      onOpenImportModal,
    });

    const handleExpand = useCallback(() => {
      const currentQuery = query;
      if (mobileOverlayOpen) {
        setInstantDismissMobile(true);
      }
      closeAll();
      desktopInputRef.current?.blur();
      mobileInputRef.current?.blur();
      onExpandToModal(currentQuery);
    }, [query, mobileOverlayOpen, closeAll, onExpandToModal]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          onPrefetchModal?.();
          const isMobileViewport =
            typeof window !== 'undefined' && window.innerWidth < 640;
          if (isMobileViewport) {
            setInstantDismissMobile(false);
            setMobileOverlayOpen(true);
            window.setTimeout(() => {
              mobileInputRef.current?.focus();
            }, 30);
          } else {
            setDesktopDropdownOpen(true);
            setIsFocused(true);
            desktopInputRef.current?.focus();
            desktopInputRef.current?.select();
          }
        },
        isFocused: () => {
          const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
          return (
            activeEl === desktopInputRef.current ||
            activeEl === mobileInputRef.current ||
            mobileOverlayOpen
          );
        },
        closeDropdown: closeAll,
      }),
      [closeAll, mobileOverlayOpen, onPrefetchModal]
    );

    // Reset highlighted index when query or result count changes
    useEffect(() => {
      setSelectedIndex(query.trim().length > 0 && results.length > 0 ? 0 : -1);
      listRef.current?.scrollTo({ top: 0 });
    }, [query, results.length]);

    // Auto-scroll highlighted row into view during keyboard navigation
    useEffect(() => {
      if (selectedIndex < 0 || !listRef.current) return;
      const activeRow = listRef.current.querySelector<HTMLElement>(
        `[data-inline-idx="${selectedIndex}"]`
      );
      activeRow?.scrollIntoView({ block: 'nearest' });
    }, [selectedIndex]);

    // Dismiss desktop dropdown on outside pointerdown without blocking clicks on other controls
    useEffect(() => {
      if (!desktopDropdownOpen) return;
      const handleOutsidePointerDown = (e: PointerEvent) => {
        const target = e.target as Node | null;
        if (!target) return;
        if (capsuleRef.current?.contains(target)) return;
        if (dropdownRef.current?.contains(target)) return;
        setDesktopDropdownOpen(false);
        setIsFocused(false);
        setSelectedIndex(-1);
      };
      document.addEventListener('pointerdown', handleOutsidePointerDown, true);
      return () =>
        document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    }, [desktopDropdownOpen]);

    // Auto-focus mobile overlay input on open & adapt scroll height to iOS/Android virtual keyboard
    useEffect(() => {
      if (!mobileOverlayOpen) {
        setMobileViewportMaxListHeight(null);
        return;
      }
      const timer = window.setTimeout(() => {
        mobileInputRef.current?.focus();
      }, 30);

      const vv = window.visualViewport;
      const syncViewportHeight = () => {
        const available = vv ? vv.height : window.innerHeight;
        // Reserve ~132px for mobile header input + footer CTA so results stay scrollable above keyboard
        setMobileViewportMaxListHeight(Math.max(160, Math.floor(available - 132)));
      };
      syncViewportHeight();
      vv?.addEventListener('resize', syncViewportHeight, { passive: true });
      window.addEventListener('resize', syncViewportHeight, { passive: true });

      return () => {
        window.clearTimeout(timer);
        vv?.removeEventListener('resize', syncViewportHeight);
        window.removeEventListener('resize', syncViewportHeight);
      };
    }, [mobileOverlayOpen]);

    const { shouldRender: shouldRenderDesktopDropdown, isExiting: isDesktopDropdownExiting } =
      useAnimatedPresence(desktopDropdownOpen, motionTokens.duration.exit);

    const { shouldRender: shouldRenderMobileOverlay, isExiting: isMobileOverlayExiting } =
      useAnimatedPresence(mobileOverlayOpen, motionTokens.duration.exit);

    const popoverCoords = useAnchoredPopover({
      active: shouldRenderDesktopDropdown,
      anchorEl: capsuleRef.current,
      popoverWidth: 360,
      preferredHeight: 420,
      align: 'end',
      gap: 8,
      margin: 12,
      disableWhen: (vw) => vw < 640,
      onAnchorHidden: () => setDesktopDropdownOpen(false),
    });

    const handleInputKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          interactionModeRef.current = 'keyboard';
          if (!desktopDropdownOpen && !mobileOverlayOpen) {
            setDesktopDropdownOpen(true);
          }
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
        } else if (e.key === 'Enter') {
          if (results.length > 0) {
            e.preventDefault();
            const targetIdx =
              selectedIndex >= 0 && selectedIndex < results.length ? selectedIndex : 0;
            const target = results[targetIdx];
            if (target) {
              handleExecute(target);
            }
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeAll();
          desktopInputRef.current?.blur();
          mobileInputRef.current?.blur();
        }
      },
      [desktopDropdownOpen, mobileOverlayOpen, results, selectedIndex, handleExecute, closeAll]
    );

    const handleClearQuery = useCallback(
      (targetInput: React.RefObject<HTMLInputElement | null>) => {
        onQueryChange('');
        targetInput.current?.focus();
      },
      [onQueryChange]
    );

    const renderResultsBody = (isMobile: boolean) => {
      const trimmed = query.trim();
      const totalMatches = counts.all;

      return (
        <>
          <div className="sr-only" role="status" aria-live="polite">
            {trimmed
              ? `Có ${totalMatches} kết quả cho ${trimmed}`
              : `${results.length} mục đề xuất`}
          </div>

          <div
            ref={listRef}
            style={
              isMobile && mobileViewportMaxListHeight
                ? { maxHeight: `${mobileViewportMaxListHeight}px` }
                : undefined
            }
            className={cn(
              'overflow-y-auto overscroll-contain apple-thin-scrollbar px-2 pt-2.5 pb-2',
              isMobile ? 'max-h-[58dvh]' : 'max-h-[346px]'
            )}
          >
            {/* Quick chips when empty */}
            {!trimmed && (
              <div className="px-1.5 mb-1.5">
                {recentSearches.length > 0 ? (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                        <SFClock size={11.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                        Tìm kiếm gần đây
                      </span>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={clearRecentSearches}
                        className="text-[11px] text-[#0066cc] dark:text-[#2997ff] hover:underline font-medium cursor-pointer"
                      >
                        Xóa lịch sử
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {recentSearches.map((term) => (
                        <button
                          key={term}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onQueryChange(term)}
                          className="px-2.5 py-1 text-[11.5px] leading-none rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] ring-1 ring-black/[0.05] dark:ring-white/[0.08] hover:bg-[#0071e3]/12 dark:hover:bg-[#2997ff]/18 hover:text-[#0066cc] dark:hover:text-[#4da6ff] text-[#1d1d1f] dark:text-white active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer font-medium"
                        >
                          {term}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1.5">
                      Gợi ý nhanh
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {popularTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onQueryChange(tag)}
                          className="px-2.5 py-1 text-[11.5px] leading-none rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] ring-1 ring-black/[0.05] dark:ring-white/[0.08] hover:bg-[#0071e3]/12 dark:hover:bg-[#2997ff]/18 hover:text-[#0066cc] dark:hover:text-[#4da6ff] text-[#1d1d1f] dark:text-[#f5f5f7] active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer font-medium"
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-2.5 pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08] text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                  Đề xuất hàng đầu
                </div>
              </div>
            )}

            {/* Header when typing */}
            {trimmed && (
              <div className="px-2 pt-0.5 pb-1.5 text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center justify-between">
                <span>
                  Kết quả cho &ldquo;{trimmed}&rdquo; ({totalMatches})
                </span>
              </div>
            )}

            {/* Results list */}
            {results.length > 0 ? (
              <div
                id="global-inline-search-listbox"
                role="listbox"
                aria-label="Kết quả tìm kiếm nhanh"
                className="space-y-0.5"
                onMouseLeave={() => {
                  if (interactionModeRef.current === 'pointer') {
                    setSelectedIndex(-1);
                  }
                }}
              >
                {results.map((item: PaletteItem, idx: number) => {
                  const isSelected = idx === selectedIndex;
                  const copyKey = `${item.type}-${item.id}`;
                  const isCopied = copiedItemId === copyKey;
                  return (
                    <div
                      key={`${item.type}-${item.id || item.path}-${idx}`}
                      id={`inline-search-option-${idx}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={isSelected}
                      data-inline-idx={idx}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleExecute(item)}
                      onMouseEnter={() => {
                        interactionModeRef.current = 'pointer';
                        setSelectedIndex(idx);
                      }}
                      className={cn(
                        'w-full flex items-center gap-2.5 px-2 py-1.5 rounded-[12px] text-left active:scale-[0.99] transition-[transform,background-color] duration-150 ease-spring group cursor-pointer',
                        isSelected
                          ? 'bg-[#0071e3]/10 dark:bg-[#0A84FF]/24 dark:ring-1 dark:ring-[#64D2FF]/25'
                          : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      )}
                    >
                      <div
                        className={cn(
                          'w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0 transition-transform duration-150 ease-spring',
                          item.iconBg,
                          item.iconColor,
                          isSelected ? 'scale-[1.03]' : 'group-hover:scale-[1.03]'
                        )}
                      >
                        {item.icon}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <HighlightedText
                            text={item.label}
                            query={query}
                            className={cn(
                              'truncate text-[13px] leading-[1.25]',
                              isSelected
                                ? 'text-[#0066cc] dark:text-white font-semibold'
                                : 'text-[#1d1d1f] dark:text-white font-medium'
                            )}
                          />
                          {item.tag && (
                            <span
                              className={cn(
                                'text-[10px] leading-tight font-medium px-1.5 py-[1px] rounded-[5px] shrink-0',
                                isSelected
                                  ? 'bg-[#0071e3]/12 dark:bg-white/15 text-[#0066cc] dark:text-white/90'
                                  : 'bg-black/[0.05] dark:bg-white/[0.09] text-[#6e6e73] dark:text-[#c7c7cc]'
                              )}
                            >
                              {item.tag}
                            </span>
                          )}
                        </div>
                        {item.sub && (
                          <div
                            className={cn(
                              'text-[11.5px] leading-[1.3] truncate mt-0.5',
                              isSelected
                                ? 'text-[#555558] dark:text-[#e5e5ea]'
                                : 'text-[#6e6e73] dark:text-[#a1a1a6]'
                            )}
                          >
                            <HighlightedText text={item.sub} query={query} />
                          </div>
                        )}
                      </div>

                      {item.copyText && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => handleQuickCopy(e, item)}
                          className={cn(
                            'inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10.5px] font-semibold transition-[background-color,color,transform] duration-150 ease-spring active:scale-95 cursor-pointer shrink-0',
                            isCopied
                              ? 'bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                              : 'bg-black/[0.05] dark:bg-white/[0.09] hover:bg-[#0071e3] dark:hover:bg-[#0a84ff] hover:text-white text-[#555558] dark:text-[#d1d1d6]'
                          )}
                          title={`Sao chép nhanh ${item.copyLabel || 'nội dung'}`}
                          aria-label={`Sao chép ${item.copyLabel || 'nội dung'}`}
                        >
                          {isCopied ? (
                            <SFCheckmark size={11} />
                          ) : (
                            <SFSquareOnSquare size={11} />
                          )}
                          <span className="hidden sm:inline">
                            {isCopied ? 'Đã chép' : 'Chép'}
                          </span>
                        </button>
                      )}

                      {isSelected ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[6px] bg-white dark:bg-white/16 ring-1 ring-black/[0.07] dark:ring-white/15 text-[10.5px] font-semibold text-[#0066cc] dark:text-white shrink-0">
                          <SFReturn size={11} />
                        </span>
                      ) : item.url || item.mapsUrl ? (
                        <SFArrowUpRightSquare
                          size={12.5}
                          className="shrink-0 text-[#86868b] opacity-35 group-hover:opacity-80 transition-opacity"
                        />
                      ) : (
                        <SFArrowRight
                          size={12.5}
                          className="shrink-0 text-[#86868b] opacity-35 group-hover:opacity-80 transition-opacity"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                id="global-inline-search-listbox"
                role="listbox"
                aria-label="Kết quả tìm kiếm nhanh"
                className="py-7 text-center px-3"
              >
                <div className="w-9 h-9 rounded-xl bg-black/[0.035] dark:bg-white/[0.06] flex items-center justify-center mx-auto mb-2 text-[#76767b]">
                  <SFMagnifyingglass size={17} className="opacity-50" />
                </div>
                <p className="text-[13px] font-medium text-[#1d1d1f] dark:text-white">
                  Không tìm thấy kết quả cho &ldquo;{trimmed}&rdquo;
                </p>
                <p className="text-[11.5px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                  Thử tìm theo mã PO, ghi chú, cửa hàng (FM01), phần mềm hoặc cài đặt.
                </p>
              </div>
            )}
          </div>

          {/* Streamlined Full-Bleed Footer Expand CTA */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleExpand}
            className="group w-full shrink-0 flex items-center px-3.5 py-2.5 border-t border-black/[0.06] dark:border-white/[0.08] bg-[#f5f5f7] dark:bg-[#252528] hover:bg-[#0071e3]/10 dark:hover:bg-[#0a84ff]/18 active:bg-[#0071e3]/16 dark:active:bg-[#0a84ff]/26 focus-visible:bg-[#0071e3]/12 dark:focus-visible:bg-[#0a84ff]/22 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0071e3]/45 dark:focus-visible:ring-[#2997ff]/50 text-[#0066cc] dark:text-[#4da6ff] text-[12px] font-semibold transition-[background-color,color] duration-150 outline-none cursor-pointer"
          >
            <span className="w-full flex items-center justify-between gap-2 group-active:scale-[0.985] transition-transform duration-150 ease-spring">
              <span className="inline-flex items-center gap-1.5 truncate">
                <SFArrowUpLeftAndArrowDownRight size={12.5} className="shrink-0" />
                <span className="truncate">
                  {trimmed
                    ? `Mở rộng tìm kiếm nâng cao (${totalMatches})`
                    : 'Mở rộng tìm kiếm nâng cao'}
                </span>
              </span>
              <kbd className="apple-desktop-kbd hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium rounded-[6px] bg-white dark:bg-[#3a3a3c] ring-1 ring-black/[0.08] dark:ring-white/[0.12] shadow-[0_1px_0_rgba(0,0,0,0.06)] text-[#5c5c61] dark:text-[#e5e5ea] shrink-0">
                {isMac ? '⌘ K' : 'Ctrl + K'}
              </kbd>
            </span>
          </button>
        </>
      );
    };

    const isExpandedWidth = isFocused || desktopDropdownOpen || query.length > 0;

    return (
      <>
        {/* Desktop (>= 640px) Direct Inline Search Capsule */}
        <div
          ref={capsuleRef}
          onPointerEnter={() => onPrefetchModal?.()}
          className={cn(
            'liquid-lens-pill apple-inline-search-pill group relative hidden sm:flex items-center gap-2 h-9 pl-2.5 pr-1.5 rounded-full text-[13px] focus-within:ring-2 focus-within:ring-[#0071e3]/35 dark:focus-within:ring-[#2997ff]/40',
            isExpandedWidth
              ? 'sm:w-64 md:w-72 lg:w-[360px]'
              : 'sm:w-44 md:w-52 lg:w-60'
          )}
        >
          {/* Left Signature Blue Search Badge */}
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onMouseDown={(e) => {
              e.preventDefault();
              desktopInputRef.current?.focus();
              setDesktopDropdownOpen(true);
            }}
            className="w-5 h-5 rounded-full bg-[#0088FF]/15 dark:bg-[#0091FF]/20 flex items-center justify-center text-[#0088FF] dark:text-[#0091FF] group-focus-within:scale-105 transition-transform duration-150 shrink-0 cursor-text"
          >
            <SFMagnifyingglass size={12.5} />
          </button>

          {/* Center Real Inline Input */}
          <input
            ref={desktopInputRef}
            type="text"
            role="combobox"
            aria-expanded={desktopDropdownOpen}
            aria-controls="global-inline-search-listbox"
            aria-autocomplete="list"
            aria-activedescendant={
              selectedIndex >= 0 ? `inline-search-option-${selectedIndex}` : undefined
            }
            aria-label={isMac ? 'Tìm kiếm nhanh (⌘K)' : 'Tìm kiếm nhanh (Ctrl+K)'}
            value={query}
            onFocus={() => {
              setIsFocused(true);
              setDesktopDropdownOpen(true);
              onPrefetchModal?.();
            }}
            onBlur={() => {
              setIsFocused(false);
            }}
            onChange={(e) => {
              onQueryChange(e.target.value);
              if (!desktopDropdownOpen) setDesktopDropdownOpen(true);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Tìm kiếm nhanh"
            className="w-full min-w-0 bg-transparent border-0 outline-none ring-0 p-0 shadow-none text-[13px] font-normal text-[#1d1d1f] dark:text-white placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f]"
            style={{ outline: 'none', boxShadow: 'none', border: 'none', caretColor: '#0071e3' }}
          />

          {/* Right Controls Cluster */}
          <div className="flex items-center gap-1 shrink-0">
            {query.length > 0 ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleClearQuery(desktopInputRef)}
                className="w-6 h-6 rounded-full flex items-center justify-center text-[#6e6e73] dark:text-[#98989f] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/12 active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer"
                aria-label="Xóa từ khóa"
                title="Xóa từ khóa"
              >
                <SFXmark size={11} />
              </button>
            ) : (
              !isFocused &&
              !desktopDropdownOpen && (
                <kbd className="apple-desktop-kbd hidden md:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono rounded-md bg-white dark:bg-white/10 border border-black/10 dark:border-white/10 text-[#5c5c61] dark:text-[#b4b4bb] shadow-2xs pointer-events-none select-none">
                  {isMac ? '⌘ K' : 'Ctrl + K'}
                </kbd>
              )
            )}

            {/* Dedicated Expand-to-Pop-up Button */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleExpand}
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#5c5c61] dark:text-[#a1a1a6] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/[0.06] dark:hover:bg-white/12 active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50"
              aria-label="Mở rộng hộp thoại tìm kiếm"
              title="Mở rộng hộp thoại tìm kiếm"
            >
              <SFArrowUpLeftAndArrowDownRight size={13} />
            </button>
          </div>
        </div>

        {/* Mobile (< 640px) Compact Circular Search Trigger (44x44px Apple HIG touch target) */}
        <div className="sm:hidden shrink-0">
          <button
            type="button"
            onClick={() => {
              onPrefetchModal?.();
              setInstantDismissMobile(false);
              setMobileOverlayOpen(true);
            }}
            className="liquid-lens-circle w-11 h-11 flex items-center justify-center cursor-pointer active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring"
            aria-label="Tìm kiếm nhanh"
            title="Tìm kiếm nhanh"
          >
            <SFMagnifyingglass size={15} className="text-[#0088FF] dark:text-[#0091FF]" />
          </button>
        </div>

        {/* Desktop Anchored Solid-Surface Results Dropdown */}
        {shouldRenderDesktopDropdown &&
          popoverCoords &&
          !popoverCoords.isHidden &&
          createPortal(
            <div
              ref={dropdownRef}
              style={{
                position: 'fixed',
                zIndex: zIndexTokens.dropdown,
                top: popoverCoords.top,
                bottom: popoverCoords.bottom,
                left: popoverCoords.left,
                width: popoverCoords.width,
                maxHeight: Math.min(popoverCoords.maxHeight, 436),
                transformOrigin: 'top right',
              }}
              className={cn(
                'hidden sm:flex flex-col bg-white dark:bg-[#1c1c1e] rounded-[18px] ring-1 ring-black/[0.08] dark:ring-white/[0.12] shadow-[0_20px_54px_rgba(0,0,0,0.14),0_4px_16px_rgba(0,0,0,0.06)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.68),0_6px_20px_rgba(0,0,0,0.42)] overflow-hidden overscroll-contain',
                isDesktopDropdownExiting
                  ? 'apple-popover-exit pointer-events-none'
                  : 'apple-popover-enter pointer-events-auto'
              )}
            >
              {renderResultsBody(false)}
            </div>,
            document.body
          )}

        {/* Mobile (< 640px) Inline Topbar Search Overlay */}
        {shouldRenderMobileOverlay &&
          !instantDismissMobile &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Tìm kiếm nhanh"
              style={{ zIndex: zIndexTokens.shellOverlay }}
              className="fixed inset-0 sm:hidden flex flex-col"
            >
              <div
                className={cn(
                  'fixed inset-0 bg-black/45 dark:bg-black/70',
                  isMobileOverlayExiting
                    ? 'liquid-backdrop-exit pointer-events-none'
                    : 'liquid-backdrop-enter pointer-events-auto'
                )}
                onClick={closeAll}
              />

              <div
                className={cn(
                  'relative z-10 w-full bg-white dark:bg-[#1c1c1e] pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] pb-[env(safe-area-inset-bottom,0px)] rounded-b-[22px] ring-1 ring-black/[0.08] dark:ring-white/[0.12] shadow-[0_20px_54px_rgba(0,0,0,0.28)] overflow-hidden flex flex-col',
                  isMobileOverlayExiting
                    ? 'apple-popover-exit pointer-events-none'
                    : 'apple-popover-enter pointer-events-auto'
                )}
              >
                <div className="flex items-center gap-2 px-3 pb-2.5 border-b border-black/[0.06] dark:border-white/10">
                  <div className="flex-1 flex items-center gap-2 h-11 px-3 rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e] ring-1 ring-black/[0.06] dark:ring-white/[0.08] focus-within:ring-2 focus-within:ring-[#0071e3]/45">
                    <SFMagnifyingglass
                      size={14}
                      className="text-[#0088FF] dark:text-[#0091FF] shrink-0"
                    />
                    <input
                      ref={mobileInputRef}
                      type="text"
                      role="combobox"
                      aria-expanded="true"
                      aria-controls="global-inline-search-listbox"
                      aria-autocomplete="list"
                      aria-activedescendant={
                        selectedIndex >= 0 ? `inline-search-option-${selectedIndex}` : undefined
                      }
                      aria-label="Tìm kiếm nhanh"
                      value={query}
                      onChange={(e) => onQueryChange(e.target.value)}
                      onKeyDown={handleInputKeyDown}
                      placeholder="Tìm kiếm nhanh..."
                      className="w-full min-w-0 bg-transparent border-0 outline-none ring-0 p-0 text-[16px] text-[#1d1d1f] dark:text-white placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f]"
                      style={{ outline: 'none', boxShadow: 'none', border: 'none', caretColor: '#0071e3' }}
                    />
                    {query.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleClearQuery(mobileInputRef)}
                        className="w-7 h-7 rounded-full flex items-center justify-center bg-black/[0.06] dark:bg-white/12 text-[#5c5c61] dark:text-[#d1d1d6] shrink-0 cursor-pointer"
                        aria-label="Xóa từ khóa"
                        title="Xóa từ khóa"
                      >
                        <SFXmark size={11} />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleExpand}
                    className="w-11 h-11 rounded-full flex items-center justify-center bg-[#f5f5f7] dark:bg-[#2c2c2e] text-[#0071e3] dark:text-[#2997ff] active:scale-95 transition-transform duration-150 shrink-0 cursor-pointer"
                    aria-label="Mở rộng hộp thoại tìm kiếm"
                    title="Mở rộng hộp thoại tìm kiếm"
                  >
                    <SFArrowUpLeftAndArrowDownRight size={15} />
                  </button>

                  <CloseButton
                    onClick={closeAll}
                    size="md"
                    className="min-w-[44px] min-h-[44px]"
                    label="Đóng tìm kiếm"
                    title="Đóng tìm kiếm"
                  />
                </div>

                {renderResultsBody(true)}
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }
);
