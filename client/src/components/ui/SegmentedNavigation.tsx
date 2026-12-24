import React, { useRef } from 'react';
import { cn } from '@/lib/utils';
import { useAppleTabSpring, motionTokens } from '@/lib/motion';

export interface SegmentedNavigationItem {
  id: string;
  label: string;
  icon: React.ReactNode;
}

interface SegmentedNavigationProps {
  items: readonly SegmentedNavigationItem[];
  activeId: string;
  label: string;
  onChange: (id: string) => void;
  surface?: 'canvas' | 'card';
  className?: string;
}

/** Shared segmented navigation used by workspace sheets and settings sections. */
export const SegmentedNavigation: React.FC<SegmentedNavigationProps> = ({
  items,
  activeId,
  label,
  onChange,
  surface = 'canvas',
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
      ?.focus();
    onChange(nextItem.id);
  };

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={cn(
        'liquid-glass-segmented-track touch-manipulation p-[3px] inline-flex items-center self-start shrink-0 relative select-none',
        surface === 'card' && 'segmented-track-recessed',
        className
      )}
    >
      <div
        ref={indicatorRef}
        aria-hidden="true"
        className="absolute inset-y-[3px] left-0 rounded-pill pointer-events-none z-0 liquid-lens-pill-active origin-center transform-gpu opacity-0 transition-opacity duration-micro ease-spring"
      />
      {items.map((item) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            data-tab-id={item.id}
            onClick={() => onChange(item.id)}
            className={cn(
              'group touch-manipulation transform-gpu relative z-10 inline-flex h-[30px] min-w-0 sm:min-w-[100px] items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-pill px-2.5 sm:px-3.5 text-[12px] sm:text-[13px] leading-none select-none cursor-pointer active:scale-[0.98] active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] transition-[color,background-color,transform] duration-hover ease-spring',
              isActive
                ? 'font-semibold text-[#0066cc] dark:text-white'
                : cn(
                    'font-medium text-[#3a3a3f] dark:text-[#c8c8d4] hover:text-[#1d1d1f] dark:hover:text-white dark:hover:bg-white/[0.06]',
                    surface === 'card' ? 'hover:bg-black/[0.04]' : 'hover:bg-[#f2f4f8]'
                  )
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'shrink-0 transition-[color,transform] duration-hover ease-spring group-hover:scale-[1.06] group-active:scale-95',
                isActive
                  ? 'text-[#0066cc] dark:text-[#64b5ff]'
                  : 'text-[#52525b] dark:text-[#a1a1b0] group-hover:text-[#1d1d1f] dark:group-hover:text-white'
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
