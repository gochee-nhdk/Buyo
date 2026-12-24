import React from 'react';
import { cn } from '@/lib/utils';

export interface CloseButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  label?: string;
  forceDark?: boolean;
}

/**
 * Apple HIG circular close button.
 * Visual geometry stays compact on desktop while expanding its hit target to
 * 44x44px via a transparent pseudo-element on coarse touch pointers.
 */
export const CloseButton = React.forwardRef<HTMLButtonElement, CloseButtonProps>(
  (
    {
      size = 'sm',
      className,
      label = 'Đóng',
      title = 'Đóng (Esc)',
      forceDark = false,
      onClick,
      ...props
    },
    ref
  ) => {
    // Exact Apple HIG sizing dimensions:
    // xs: 20x20px, icon 10px (for compact inputs)
    // sm: 26x26px, icon 12px (for standard modals/drawers)
    // md: 30x30px, icon 13px (for dialogs/popovers)
    // lg: 34x34px, icon 15px (for preview modals)
    const sizeConfig = {
      xs: {
        btn: 'w-5 h-5 min-w-[20px] min-h-[20px]',
        icon: 'w-2.5 h-2.5',
        stroke: '2.4',
      },
      sm: {
        btn: 'w-6.5 h-6.5 min-w-[26px] min-h-[26px]',
        icon: 'w-3 h-3',
        stroke: '2.2',
      },
      md: {
        btn: 'w-7.5 h-7.5 min-w-[30px] min-h-[30px]',
        icon: 'w-3.5 h-3.5',
        stroke: '2.2',
      },
      lg: {
        btn: 'w-8.5 h-8.5 min-w-[34px] min-h-[34px]',
        icon: 'w-4 h-4',
        stroke: '2.2',
      },
    }[size];

    return (
      <button
        ref={ref}
        type="button"
        onClick={onClick}
        aria-label={label}
        title={title}
        className={cn(
          'group relative inline-flex items-center justify-center rounded-pill shrink-0 select-none cursor-pointer',
          forceDark
            ? 'bg-white/14 hover:bg-white/22 active:bg-white/28 text-[#e5e5ea] hover:text-white focus-visible:ring-[#5ac8fa]'
            : 'bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 active:bg-black/15 dark:active:bg-white/25 text-fm-textSecondary hover:text-fm-textPrimary focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]',
          'focus:outline-none focus-visible:ring-2',
          'disabled:opacity-40 disabled:cursor-not-allowed',
          'transition-[transform,background-color,color] duration-micro ease-spring active:scale-95 touch-manipulation',
          "[@media(pointer:coarse)]:after:content-[''] [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:left-1/2 [@media(pointer:coarse)]:after:top-1/2 [@media(pointer:coarse)]:after:-translate-x-1/2 [@media(pointer:coarse)]:after:-translate-y-1/2 [@media(pointer:coarse)]:after:w-11 [@media(pointer:coarse)]:after:h-11 [@media(pointer:coarse)]:after:rounded-full",
          sizeConfig.btn,
          className
        )}
        {...props}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth={sizeConfig.stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={cn(
            'pointer-events-none transition-transform duration-micro group-active:scale-95',
            sizeConfig.icon
          )}
        >
          <path d="M3.75 3.75L12.25 12.25M12.25 3.75L3.75 12.25" />
        </svg>
      </button>
    );
  }
);

CloseButton.displayName = 'CloseButton';
export default CloseButton;
