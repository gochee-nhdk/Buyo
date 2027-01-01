import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  SFMagnifyingglass,
  SFLine3HorizontalDecreaseCircle,
  SFChevronDown,
  SFCheckmark,
} from 'sf-symbols-lib';
import { CloseButton } from '@/components/ui/close-button';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import type { LinkItem } from '@/types/workspace';
import type { WorkspaceTabType } from '../hooks/useWorkspaceData';

interface WorkspaceSearchBarProps {
  activeTab: WorkspaceTabType;
  search: string;
  onSearchChange: (value: string) => void;
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  categories: string[];
  links: LinkItem[];
  selectedStoreType?: string;
  onSelectStoreType?: (storeType: string) => void;
  storeTypes?: string[];
  storeTypeCounts?: Record<string, number>;
  totalStoresCount?: number;
  resultCount: number;
  loading?: boolean;
}

export const WorkspaceSearchBar: React.FC<WorkspaceSearchBarProps> = React.memo(
  ({
    activeTab,
    search,
    onSearchChange,
    selectedCategory,
    onSelectCategory,
    categories,
    links,
    selectedStoreType = 'ALL',
    onSelectStoreType,
    storeTypes = [],
    storeTypeCounts = {},
    totalStoresCount = 0,
    resultCount,
    loading = false,
  }) => {
    const [categoryDropdownOpen, setCategoryDropdownOpen] = useState(false);
    const [storeTypeDropdownOpen, setStoreTypeDropdownOpen] = useState(false);
    const categoryPresence = useAnimatedPresence(categoryDropdownOpen, motionTokens.duration.exit);
    const storeTypePresence = useAnimatedPresence(storeTypeDropdownOpen, motionTokens.duration.exit);
    const categoryDropdownRef = useRef<HTMLDivElement>(null);
    const storeTypeDropdownRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const categoryCountMap = useMemo(() => {
      const counts = new Map<string, number>();
      for (const link of links) {
        if (link.category) {
          counts.set(link.category, (counts.get(link.category) || 0) + 1);
        }
      }
      return counts;
    }, [links]);

    useEffect(() => {
      if (!categoryDropdownOpen && !storeTypeDropdownOpen) return;
      const handleClickOutside = (event: MouseEvent) => {
        if (
          categoryDropdownRef.current &&
          !categoryDropdownRef.current.contains(event.target as Node)
        ) {
          setCategoryDropdownOpen(false);
        }
        if (
          storeTypeDropdownRef.current &&
          !storeTypeDropdownRef.current.contains(event.target as Node)
        ) {
          setStoreTypeDropdownOpen(false);
        }
      };
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }, [categoryDropdownOpen, storeTypeDropdownOpen]);

    useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          setCategoryDropdownOpen(false);
          setStoreTypeDropdownOpen(false);
        } else if (
          event.key === '/' &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          const target = event.target as HTMLElement | null;
          const isEditable =
            target &&
            (target.tagName === 'INPUT' ||
              target.tagName === 'TEXTAREA' ||
              target.tagName === 'SELECT' ||
              target.isContentEditable);
          if (!isEditable) {
            event.preventDefault();
            searchInputRef.current?.focus();
          }
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    }, []);


    return (
      <div className={`relative ${categoryDropdownOpen || storeTypeDropdownOpen ? 'z-dropdown' : 'z-sticky'} glass-material rounded-[20px] p-3 sm:p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 shadow-xs`}>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
          <div className="relative w-full sm:w-80 md:w-96 shrink-0 group">
            <SFMagnifyingglass
              size={16}
              className="text-[#76767b] dark:text-[#a1a1a6] group-focus-within:text-[#0071e3] dark:group-focus-within:text-[#2997ff] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none transition-colors"
            />
            <input
              ref={searchInputRef}
              type="text"
              aria-label={
                activeTab === 'links'
                  ? 'Tìm nhanh liên kết'
                  : activeTab === 'accounts'
                  ? 'Tìm nhanh tài khoản'
                  : 'Tìm nhanh cửa hàng'
              }
              placeholder={
                activeTab === 'links'
                  ? 'Tìm link, hạng mục, ghi chú...'
                  : activeTab === 'accounts'
                  ? 'Tìm phần mềm, tài khoản, link...'
                  : 'Tìm mã CH, địa chỉ, khu vực...'
              }
              className="glass-input apple-input-focus w-full text-[max(1rem,16px)] sm:text-[0.8125rem] [@media(pointer:coarse)]:text-[max(1rem,16px)] [@media(pointer:coarse)]:min-h-[44px] rounded-full pl-9 pr-9 py-2 overflow-hidden text-ellipsis placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f]"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  if (search) {
                    e.preventDefault();
                    onSearchChange('');
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
            />
            {search ? (
              <CloseButton
                onClick={() => onSearchChange('')}
                size="xs"
                className="absolute right-2.5 inset-y-0 my-auto"
                label="Xóa"
                title="Xóa"
              />
            ) : (
              <kbd
                aria-hidden="true"
                className="hidden md:inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-mono rounded-md bg-black/[0.04] dark:bg-white/[0.08] text-[#86868b] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              >
                /
              </kbd>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {activeTab === 'links' && (
            <>

            {categories.length > 0 && (
              <div className="relative" ref={categoryDropdownRef}>
                <button
                  type="button"
                  aria-expanded={categoryDropdownOpen}
                  aria-haspopup="listbox"
                  onClick={() => setCategoryDropdownOpen((prev) => !prev)}
                  className={`group h-9 flex items-center gap-2 px-3.5 rounded-full text-[12.5px] font-medium transform-gpu transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring active:duration-press hover:scale-[1.015] active:scale-[0.96] cursor-pointer select-none touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
                    selectedCategory !== 'ALL'
                      ? 'fm-tinted-pill-surface font-semibold'
                      : 'liquid-lens-pill text-[#1d1d1f] dark:text-[#f5f5f7]'
                  }`}
                >
                  <SFLine3HorizontalDecreaseCircle
                    size={14}
                    className={selectedCategory !== 'ALL' ? 'text-current' : 'text-[#8e8e93]'}
                  />
                  <span className="max-w-[160px] truncate tabular-nums">
                    {selectedCategory === 'ALL'
                      ? `Tất cả nhóm (${links.length})`
                      : `${selectedCategory} (${categoryCountMap.get(selectedCategory) || 0})`}
                  </span>
                  <SFChevronDown
                    size={12.5}
                    className={`transition-[transform,color,opacity] duration-popover ease-spring shrink-0 ${
                      selectedCategory !== 'ALL'
                        ? `text-current ${categoryDropdownOpen ? 'rotate-180 opacity-100' : 'opacity-80 group-hover:opacity-100'}`
                        : categoryDropdownOpen
                          ? 'rotate-180 text-[#0071e3] dark:text-[#2997ff]'
                          : 'text-[#8e8e93]'
                    }`}
                  />
                </button>

                {categoryPresence.shouldRender && (
                  <div
                    role="listbox"
                    aria-label="Lọc theo nhóm liên kết"
                    className={`absolute left-0 top-full mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-[18px] bg-white dark:bg-[#272733] p-1.5 shadow-fm-popover dark:shadow-fm-popover-dark z-dropdown isolate select-none ${categoryPresence.isExiting ? 'apple-popover-close-tl pointer-events-none' : 'apple-popover-tl'}`}
                  >
                    <div className="max-h-60 overflow-y-auto space-y-0.5 scrollbar-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      <button
                        type="button"
                        role="option"
                        aria-selected={selectedCategory === 'ALL'}
                        onClick={() => {
                          onSelectCategory('ALL');
                          setCategoryDropdownOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[11px] text-[13px] tracking-[-0.01em] active:scale-[0.98] transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer text-left ${
                          selectedCategory === 'ALL'
                            ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.18] text-[#0071e3] dark:text-[#2997ff] font-semibold'
                            : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.08] font-normal'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="w-4 flex items-center justify-center shrink-0">
                            {selectedCategory === 'ALL' && (
                              <SFCheckmark size={11.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                            )}
                          </span>
                          <span className="truncate">Tất cả nhóm</span>
                        </span>
                        <span
                          className={`text-[11.5px] tabular-nums min-w-[20px] text-right shrink-0 ${
                            selectedCategory === 'ALL'
                              ? 'text-[#0071e3]/85 dark:text-[#2997ff]/90 font-semibold'
                              : 'text-[#86868b] dark:text-[#98989f] font-medium'
                          }`}
                        >
                          {links.length}
                        </span>
                      </button>

                      {categories.map((c) => {
                        const count = categoryCountMap.get(c) || 0;
                        const isSelected = selectedCategory === c;
                        return (
                          <button
                            key={c}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              onSelectCategory(c);
                              setCategoryDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[11px] text-[13px] tracking-[-0.01em] active:scale-[0.98] transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer text-left ${
                              isSelected
                                ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.18] text-[#0071e3] dark:text-[#2997ff] font-semibold'
                                : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.08] font-normal'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="w-4 flex items-center justify-center shrink-0">
                                {isSelected && (
                                  <SFCheckmark size={11.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                                )}
                              </span>
                              <span className="truncate">{c}</span>
                            </span>
                            <span
                              className={`text-[11.5px] tabular-nums min-w-[20px] text-right shrink-0 ${
                                isSelected
                                  ? 'text-[#0071e3]/85 dark:text-[#2997ff]/90 font-semibold'
                                  : 'text-[#86868b] dark:text-[#98989f] font-medium'
                              }`}
                            >
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            </>
          )}

          {activeTab === 'stores' && storeTypes.length > 0 && onSelectStoreType && (
            <div className="relative" ref={storeTypeDropdownRef}>
              <button
                type="button"
                aria-expanded={storeTypeDropdownOpen}
                aria-haspopup="listbox"
                onClick={() => setStoreTypeDropdownOpen((prev) => !prev)}
                className={`group h-9 flex items-center gap-2 px-3.5 rounded-full text-[12.5px] font-medium transform-gpu transition-[transform,opacity,background-color,border-color,color] duration-hover ease-spring active:duration-press hover:scale-[1.015] active:scale-[0.96] cursor-pointer select-none touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
                  selectedStoreType !== 'ALL'
                    ? 'fm-tinted-pill-surface font-semibold'
                    : 'liquid-lens-pill text-[#1d1d1f] dark:text-[#f5f5f7]'
                }`}
              >
                <SFLine3HorizontalDecreaseCircle
                  size={14}
                  className={selectedStoreType !== 'ALL' ? 'text-current' : 'text-[#8e8e93]'}
                />
                <span className="max-w-[160px] truncate tabular-nums">
                  {selectedStoreType === 'ALL'
                    ? `Tất cả loại (${totalStoresCount})`
                    : `${selectedStoreType} (${storeTypeCounts[selectedStoreType] || 0})`}
                </span>
                <SFChevronDown
                  size={12.5}
                  className={`transition-[transform,color,opacity] duration-popover ease-spring shrink-0 ${
                    selectedStoreType !== 'ALL'
                      ? `text-current ${storeTypeDropdownOpen ? 'rotate-180 opacity-100' : 'opacity-80 group-hover:opacity-100'}`
                      : storeTypeDropdownOpen
                        ? 'rotate-180 text-[#0071e3] dark:text-[#2997ff]'
                        : 'text-[#8e8e93]'
                  }`}
                />
              </button>

              {storeTypePresence.shouldRender && (
                <div
                  role="listbox"
                  aria-label="Lọc theo loại cửa hàng"
                  className={`absolute left-0 top-full mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-[18px] bg-white dark:bg-[#272733] p-1.5 shadow-fm-popover dark:shadow-fm-popover-dark z-dropdown isolate select-none ${storeTypePresence.isExiting ? 'apple-popover-close-tl pointer-events-none' : 'apple-popover-tl'}`}
                >
                  <div className="max-h-60 overflow-y-auto space-y-0.5 scrollbar-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    <button
                      type="button"
                      role="option"
                      aria-selected={selectedStoreType === 'ALL'}
                      onClick={() => {
                        onSelectStoreType('ALL');
                        setStoreTypeDropdownOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[11px] text-[13px] tracking-[-0.01em] active:scale-[0.98] transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer text-left ${
                        selectedStoreType === 'ALL'
                          ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.18] text-[#0071e3] dark:text-[#2997ff] font-semibold'
                          : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.08] font-normal'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-4 flex items-center justify-center shrink-0">
                          {selectedStoreType === 'ALL' && (
                            <SFCheckmark size={11.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                          )}
                        </span>
                        <span className="truncate">Tất cả loại</span>
                      </span>
                      <span
                        className={`text-[11.5px] tabular-nums min-w-[20px] text-right shrink-0 ${
                          selectedStoreType === 'ALL'
                            ? 'text-[#0071e3]/85 dark:text-[#2997ff]/90 font-semibold'
                            : 'text-[#86868b] dark:text-[#98989f] font-medium'
                        }`}
                      >
                        {totalStoresCount}
                      </span>
                    </button>

                    {storeTypes.map((st) => {
                      const count = storeTypeCounts[st] || 0;
                      const isSelected = selectedStoreType === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            onSelectStoreType(st);
                            setStoreTypeDropdownOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[11px] text-[13px] tracking-[-0.01em] active:scale-[0.98] transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer text-left ${
                            isSelected
                              ? 'bg-[#0071e3]/[0.1] dark:bg-[#2997ff]/[0.18] text-[#0071e3] dark:text-[#2997ff] font-semibold'
                              : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.045] dark:hover:bg-white/[0.08] font-normal'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="w-4 flex items-center justify-center shrink-0">
                              {isSelected && (
                                <SFCheckmark size={11.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                              )}
                            </span>
                            <span className="truncate">{st}</span>
                          </span>
                          <span
                            className={`text-[11.5px] tabular-nums min-w-[20px] text-right shrink-0 ${
                              isSelected
                                ? 'text-[#0071e3]/85 dark:text-[#2997ff]/90 font-semibold'
                                : 'text-[#86868b] dark:text-[#98989f] font-medium'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-start gap-1.5 text-xs text-[#76767b] dark:text-[#a1a1a6] shrink-0">
          {loading && resultCount === 0 ? (
            <span className="inline-block h-3.5 w-24 rounded-full bg-black/[0.06] dark:bg-white/[0.08]" aria-hidden="true" />
          ) : (
            <div className="flex items-center gap-1.5">
              <span>Hiển thị:</span>
              <span className="font-semibold tabular-nums text-[#1d1d1f] dark:text-white">{resultCount}</span>
              <span>kết quả</span>
            </div>
          )}
        </div>
      </div>
    );
  }
);
