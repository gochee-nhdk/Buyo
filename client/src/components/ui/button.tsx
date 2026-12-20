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
      'group touch-manipulation transform-gpu inline-flex items-center justify-center font-medium transition-[transform,box-shadow,background-color,border-color,opacity,filter] duration-micro ease-spring active:duration-press focus:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#1c1c21] focus-visible:shadow-[0_0_12px_rgba(0,136,255,0.35)] disabled:opacity-40 disabled:cursor-not-allowed select-none hover:scale-[1.012] active:scale-[0.98] disabled:hover:scale-100 disabled:active:scale-100 disabled:hover:brightness-100 tracking-tight relative overflow-hidden shrink-0 font-sans cursor-pointer';

    const variants = {
      primary:
        'fm-primary-pill-surface text-white rounded-pill font-semibold',
      secondary:
        'liquid-lens-pill text-fm-textPrimary rounded-pill',
      outline:
        'fm-tinted-pill-surface rounded-pill font-medium',
      ghost:
        'bg-transparent text-fm-textPrimary hover:bg-black/[0.06] dark:hover:bg-white/[0.1] active:bg-black/[0.09] dark:active:bg-white/[0.14] rounded-pill',
      danger:
        'fm-danger-pill-surface text-white rounded-pill font-semibold',
      success:
        'fm-success-pill-surface text-white rounded-pill font-semibold',
      glass:
        'liquid-lens-pill text-fm-textPrimary rounded-pill',
      glassProminent:
        'fm-primary-pill-surface text-white rounded-pill font-semibold',
      liquiGlass:
        'liquid-lens-pill text-fm-textPrimary rounded-pill',
      // macOS 27 Official Layer Styles (Unified on Apple Liquid Lens 3D Pill)
      macosProminent: 'fm-primary-pill-surface macos-btn-prominent text-white rounded-pill font-semibold',
      macosBordered: 'liquid-lens-pill macos-btn-bordered text-fm-textPrimary rounded-pill',
      macosBorderedTinted: 'fm-tinted-pill-surface macos-btn-bordered-tinted rounded-pill font-medium',
      macosBorderedDestructive: 'fm-danger-glass-pill macos-btn-bordered-destructive rounded-pill font-medium',
      macosProminentDestructive: 'fm-danger-pill-surface macos-btn-prominent-destructive text-white rounded-pill font-semibold',
    };

    const sizes = {
      sm: 'text-[13px] px-3.5 py-1.5 min-h-[44px] sm:min-h-0 sm:h-8 gap-1.5',
      md: 'text-[14px] px-4.5 py-2 min-h-[44px] sm:min-h-0 sm:h-9.5 gap-2',
      lg: 'text-[16px] px-6 py-2.5 h-11 gap-2.5',
      icon: 'w-11 h-11 sm:w-9 sm:h-9 p-0 rounded-pill',
    };

    const contentGaps = {
      sm: 'gap-1.5',
      md: 'gap-2',
      lg: 'gap-2.5',
      icon: 'gap-0',
    };

    const hasSpecularSheen = variant !== 'ghost' && variant !== 'outline';

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading ? 'true' : undefined}
        style={style}
        className={cn(baseStyles, variants[variant as keyof typeof variants] || variants.primary, sizes[size], className)}
        {...props}
      >
        {hasSpecularSheen && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit] bg-gradient-to-b from-white/12 via-white/[0.02] to-transparent opacity-0 transition-opacity duration-hover ease-spring group-hover:opacity-100 group-active:opacity-0 group-disabled:opacity-0"
          />
        )}
        <span className={cn('relative z-10 inline-flex items-center justify-center', contentGaps[size])}>
          {loading ? (
            <SFArrowClockwise size={15} className="animate-spin text-current shrink-0" />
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
