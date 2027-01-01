import React, { useRef, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { useAppleTabSpring, motionTokens } from '@/lib/motion';
import { getMotionScrollBehavior } from '@/lib/reducedMotion';

export interface SegmentedNavigationItem {
  id: string;
  label: string;
  icon: React.ReactNode;
}

interface SegmentedNavigationProps {
  items: readonly SegmentedNavigationItem[];
  activeId: string;
  label: string;
  onChange: (id: string, event?: React.MouseEvent<HTMLButtonElement>) => void;
  fullWidth?: boolean;
  forceDark?: boolean;
  /** Optical light sources need literal light controls, independent of app theme. */
  forceLight?: boolean;
  disabled?: boolean;
  /** Theme controls use one visible selected surface; inactive hover only changes ink. */
  quietInactiveHover?: boolean;
  className?: string;
}

/** Keep already-visible tabs stationary; center only clipped tabs inside their
 * horizontal owner. Do not move the page or a vertical ancestor. */
export function segmentedScrollTarget(tabLeft: number, tabWidth: number, ownerLeft: number, ownerWidth: number, currentLeft: number, scrollWidth: number): number | null {
  const relativeLeft = tabLeft - ownerLeft;
  if (relativeLeft >= 0 && relativeLeft + tabWidth <= ownerWidth) return null;
  return Math.min(Math.max(0, scrollWidth - ownerWidth), Math.max(0, currentLeft + relativeLeft + tabWidth / 2 - ownerWidth / 2));
}

/** Shared segmented navigation used by workspace sheets and settings sections. */
export const SegmentedNavigation: React.FC<SegmentedNavigationProps> = ({
  items,
  activeId,
  label,
  onChange,
  fullWidth = false,
  forceDark = false,
  forceLight = false,
  disabled = false,
  quietInactiveHover = false,
  className,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);

  useAppleTabSpring(trackRef, indicatorRef, activeId, {
    ...motionTokens.spring,
    allowDeformation: true,
    orientation: 'horizontal',
  });

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const currentIndex = items.findIndex((item) => item.id === activeId);
    if (currentIndex < 0 || items.length === 0) return;

    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % items.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + items.length) % items.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = items.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextItem = items[nextIndex];
    trackRef.current
      ?.querySelector<HTMLButtonElement>(`[data-tab-id="${nextItem.id}"]`)
      ?.focus({ preventScroll: true });
    onChange(nextItem.id);
  };

  // Auto-center active tab inside horizontal scroll containers on mobile
  useEffect(() => {
    if (fullWidth) return;
    const activeBtn = trackRef.current?.querySelector<HTMLButtonElement>(`[data-tab-id="${activeId}"]`);
    // Scroll the segmented track's horizontal owner only. scrollIntoView
    // also scrolls ancestors/the page, making mobile tabs jump vertically.
    const owner = trackRef.current?.parentElement;
    if (!activeBtn || !owner || owner.scrollWidth <= owner.clientWidth) return;
    const overflow = getComputedStyle(owner).overflowX;
    if (overflow !== 'auto' && overflow !== 'scroll') return;
    const tab = activeBtn.getBoundingClientRect();
    const bounds = owner.getBoundingClientRect();
    const left = segmentedScrollTarget(tab.left, tab.width, bounds.left, owner.clientWidth, owner.scrollLeft, owner.scrollWidth);
    if (left !== null) owner.scrollTo({ left, behavior: getMotionScrollBehavior() });
  }, [activeId, fullWidth]);

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={cn(
        'touch-manipulation p-[3px] items-center relative select-none rounded-pill min-h-[36px] h-auto [@media(pointer:coarse)]:min-h-[50px] gap-[2px]',
        forceDark
          ? 'bg-[#2c2c2e]'
          : forceLight ? 'bg-[#e9e9ed]' : 'liquid-glass-segmented-track',
        fullWidth
          ? 'flex w-full max-w-full'
          : 'inline-flex w-max shrink-0 self-start',
        className
      )}
    >
      <div
        ref={indicatorRef}
        aria-hidden="true"
        className={cn(
          'absolute inset-y-[3px] left-0 rounded-pill pointer-events-none z-0 origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring',
          forceDark
            ? 'bg-[#48484a] shadow-[0_2px_6px_rgba(0,0,0,0.42),0_1px_2px_rgba(0,0,0,0.24)]'
            : forceLight ? 'camera-physical-white shadow-[0_2px_6px_rgba(0,0,0,0.12)]' : 'liquid-lens-pill-active'
        )}
      />
      {items.map((item) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={disabled}
            tabIndex={isActive && !disabled ? 0 : -1}
            data-tab-id={item.id}
            onClick={(event) => { if (!disabled) onChange(item.id, event); }}
            className={cn(
              'group touch-manipulation transform-gpu relative z-10 inline-flex min-h-[30px] [@media(pointer:coarse)]:min-h-11 py-1 items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-pill px-2.5 sm:px-3.5 text-[0.8125rem] leading-snug select-none cursor-pointer disabled:cursor-default active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] transition-[color,background-color,transform] duration-hover ease-spring',
              fullWidth ? 'flex-1 min-w-0 justify-center' : 'shrink-0 sm:min-w-[96px]',
              forceDark
                ? isActive
                  ? 'font-semibold text-white'
                  : 'font-medium text-[#b5b5be] hover:text-white hover:bg-white/[0.06]'
                : forceLight
                  ? isActive?'font-semibold text-[#0066cc]':'font-medium text-[#48484d] hover:bg-black/[0.04]'
                : isActive
                ? 'font-semibold text-[#0066cc] dark:text-white'
                : cn('font-medium text-[#48484d] dark:text-[#c4c4ce] hover:text-[#1d1d1f] dark:hover:text-white', !quietInactiveHover && 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]')
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'shrink-0 transition-[color,transform] duration-hover ease-spring group-hover:scale-[1.06] group-active:scale-95',
                forceDark
                  ? isActive
                    ? 'text-white'
                    : 'text-[#9898a6] group-hover:text-white'
                  : forceLight
                    ? isActive?'text-[#0071e3]':'text-[#636366]'
                  : isActive
                  ? 'text-[#0071e3] dark:text-white'
                  : 'text-[#636366] dark:text-[#9898a6] group-hover:text-[#1d1d1f] dark:group-hover:text-white'
              )}
            >
              {item.icon}
            </span>
            <span className="inline-grid">
              <span
                aria-hidden="true"
                className="col-start-1 row-start-1 invisible font-semibold select-none pointer-events-none"
              >
                {item.label}
              </span>
              <span className="col-start-1 row-start-1">{item.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
};
