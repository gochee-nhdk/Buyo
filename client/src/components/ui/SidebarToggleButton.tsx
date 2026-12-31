import React from 'react';
import { SFSidebarLeft } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';

type SidebarToggleButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type' | 'aria-expanded'> & {
  'aria-expanded': boolean;
  compact?: boolean;
};

/** A leading sidebar always uses the same glyph, irrespective of visibility.
 * The accessible label and expanded state identify which panel it controls. */
export const SidebarToggleButton = React.forwardRef<HTMLButtonElement, SidebarToggleButtonProps>(
  ({ compact = false, className, 'aria-expanded': expanded, ...props }, ref) => (
    <button
      {...props}
      ref={ref}
      type="button"
      aria-expanded={expanded}
      className={cn(
        'w-9 h-9 shrink-0 rounded-xl flex items-center justify-center touch-manipulation cursor-pointer outline-none [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11 active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60',
        compact && 'sm:w-7 sm:h-7 sm:rounded-lg',
        expanded
          ? 'bg-[#0071e3]/10 dark:bg-[#0a84ff]/15 text-[#0066cc] dark:text-[#64b5ff] hover:bg-[#0071e3]/15 dark:hover:bg-[#0a84ff]/22'
          : 'text-fm-textSecondary hover:text-[#0066cc] dark:hover:text-[#64b5ff] hover:bg-black/5 dark:hover:bg-white/10',
        className
      )}
    >
      <SFSidebarLeft size={16} aria-hidden="true" />
    </button>
  )
);
SidebarToggleButton.displayName = 'SidebarToggleButton';
