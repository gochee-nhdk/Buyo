import React from 'react';
import { cn } from '@/lib/utils';
import { SFArrowClockwise } from 'sf-symbols-lib';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    | 'primary'
    | 'secondary'
    | 'outline'
    | 'ghost'
    | 'danger'
    | 'success'
    | 'glass'
    | 'glassProminent'
    | 'liquiGlass'
    | 'macosProminent'
    | 'macosBordered'
    | 'macosBorderedTinted'
    | 'macosBorderedDestructive'
    | 'macosProminentDestructive';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      loading,
      icon,
      children,
      disabled,
      style,
      ...props
    },
    ref
  ) => {
    const baseStyles =
      'group touch-manipulation transform-gpu inline-flex items-center justify-center font-medium transition-[transform,background-color,border-color,color,opacity] duration-micro ease-spring active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#1c1c21] disabled:opacity-40 disabled:cursor-not-allowed select-none hover:scale-[1.01] active:scale-[0.98] disabled:hover:scale-100 disabled:active:scale-100 relative overflow-hidden shrink-0 font-sans cursor-pointer';

    const primarySurface = 'fm-primary-pill-surface text-white rounded-pill font-semibold';
    const secondarySurface = 'liquid-lens-pill text-fm-textPrimary rounded-pill';
    const tintedSurface = 'fm-tinted-pill-surface rounded-pill font-medium';
    const dangerSurface = 'fm-danger-pill-surface text-white rounded-pill font-semibold';
    const successSurface = 'fm-success-pill-surface text-white rounded-pill font-semibold';

    const variants = {
      primary: primarySurface,
      secondary: secondarySurface,
      outline: tintedSurface,
      ghost:
        'bg-transparent text-fm-textPrimary hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:bg-black/[0.09] dark:active:bg-white/[0.14] rounded-pill',
      danger: dangerSurface,
      success: successSurface,
      // Backward-compatible aliases unified onto canonical solid-surface tokens
      glass: secondarySurface,
      glassProminent: primarySurface,
      liquiGlass: secondarySurface,
      macosProminent: `${primarySurface} macos-btn-prominent`,
      macosBordered: `${secondarySurface} macos-btn-bordered`,
      macosBorderedTinted: `${tintedSurface} macos-btn-bordered-tinted`,
      macosBorderedDestructive: 'fm-danger-glass-pill macos-btn-bordered-destructive rounded-pill font-medium',
      macosProminentDestructive: `${dangerSurface} macos-btn-prominent-destructive`,
    };

    const sizes = {
      sm: 'text-[0.8125rem] px-3.5 py-1.5 min-h-[44px] sm:min-h-8 [@media(pointer:coarse)]:min-h-11 gap-1.5',
      md: 'text-[0.875rem] px-4.5 py-2 min-h-[44px] sm:min-h-9.5 [@media(pointer:coarse)]:min-h-11 gap-2',
      lg: 'text-[1rem] px-6 py-2.5 min-h-11 gap-2.5',
      icon: 'w-11 h-11 sm:w-9 sm:h-9 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11 p-0 rounded-pill',
    };

    const contentGaps = {
      sm: 'gap-1.5',
      md: 'gap-2',
      lg: 'gap-2.5',
      icon: 'gap-0',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading ? 'true' : undefined}
        style={style}
        className={cn(baseStyles, variants[variant as keyof typeof variants] || variants.primary, sizes[size], className)}
        {...props}
      >
        <span className={cn('relative z-10 inline-flex items-center justify-center', contentGaps[size])}>
          {loading ? (
            <span className="apple-continuous-spin w-[15px] h-[15px] shrink-0" aria-hidden="true">
              <SFArrowClockwise size={15} className="text-current" />
            </span>
          ) : icon ? (
            <span className="shrink-0 transition-transform duration-hover ease-spring group-active:scale-95">{icon}</span>
          ) : null}
          {children}
        </span>
      </button>
    );
  }
);

Button.displayName = 'Button';
