import React, { useEffect, useState } from 'react';
import { motionTokens, useReducedMotion } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface AppleCollapsibleProps {
  /** Whether the collapsible section is expanded. */
  open: boolean;
  /** Content revealed smoothly via CSS Grid row interpolation (0fr <-> 1fr). */
  children: React.ReactNode;
  /** Optional classes on the outer grid wrapper. */
  className?: string;
  /** Extra classes applied while expanded (e.g. "mt-2.5"). */
  openClassName?: string;
  /** Extra classes applied while collapsed (default: "mt-0"). */
  closedClassName?: string;
  /** Optional classes on the inner sliding content wrapper. */
  contentClassName?: string;
  /**
   * When true, defers mounting heavy children (e.g. large tables) until opened
   * and unmounts them after the collapse transition completes.
   */
  lazyUnmount?: boolean;
}

const LAZY_UNMOUNT_MS = motionTokens.duration.modal + 40;

/**
 * AppleCollapsible - Apple 2027 60-120fps fluid height + spring reveal container.
 * Uses CSS Grid `grid-template-rows: 0fr -> 1fr` combined with GPU-composited
 * opacity and subtle Y-translation so parent cards resize smoothly with zero
 * layout snapping. Sets `inert` and `aria-hidden` while collapsed so keyboard
 * focus never traps inside hidden controls.
 */
export const AppleCollapsible: React.FC<AppleCollapsibleProps> = ({
  open,
  children,
  className,
  openClassName,
  closedClassName = 'mt-0',
  contentClassName,
  lazyUnmount = false,
}) => {
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(open);
  const [visualOpen, setVisualOpen] = useState(open);

  useEffect(() => {
    if (!lazyUnmount) return;
    if (reduce) {
      setMounted(open);
      setVisualOpen(open);
      return;
    }
    if (open) {
      setMounted(true);
      const rafId = window.requestAnimationFrame(() => {
        setVisualOpen(true);
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    setVisualOpen(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, LAZY_UNMOUNT_MS);
    return () => window.clearTimeout(timer);
  }, [open, lazyUnmount, reduce]);

  if (lazyUnmount && !open && (reduce || !mounted)) {
    return null;
  }

  const isExpanded = open && (!lazyUnmount || reduce || visualOpen);

  return (
    <div
      aria-hidden={!isExpanded}
      inert={!isExpanded || undefined}
      className={cn(
        'grid transition-[grid-template-rows,opacity,margin] duration-modal ease-spring',
        isExpanded
          ? cn('grid-rows-[1fr] opacity-100', openClassName)
          : cn('grid-rows-[0fr] opacity-0 pointer-events-none', closedClassName),
        className
      )}
    >
      <div className="overflow-hidden min-h-0">
        <div
          className={cn(
            'transition-transform duration-modal ease-spring',
            isExpanded ? 'translate-y-0' : '-translate-y-1.5',
            contentClassName
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
};
