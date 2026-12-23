import React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'info' | 'purple';
  size?: 'sm' | 'md';
  dot?: boolean;
}

export const Badge: React.FC<BadgeProps> = ({
  className,
  variant = 'default',
  size = 'md',
  dot = false,
  children,
  ...props
}) => {
  const variants = {
    default: 'bg-black/[0.055] text-[#555558] dark:bg-white/[0.1] dark:text-[#c7c7cc]',
    success: 'bg-[#34C759]/14 text-[#116b2d] dark:bg-[#30D158]/20 dark:text-[#4ade80]',
    warning: 'bg-[#FF8D28]/14 text-[#9a4405] dark:bg-[#FF9230]/20 dark:text-[#fbbf24]',
    danger: 'bg-[#FF383C]/14 text-[#b91c1c] dark:bg-[#FF4245]/20 dark:text-[#ff7875]',
    info: 'bg-[#0071e3]/12 text-[#005bb5] dark:bg-[#0091FF]/20 dark:text-[#64d2ff]',
    purple: 'bg-[#CB30E0]/12 text-[#86198f] dark:bg-[#DB34F2]/20 dark:text-[#f0abfc]'
  };

  const dotColors = {
    default: 'bg-fm-textSecondary',
    success: 'bg-macos-green',
    warning: 'bg-macos-orange',
    danger: 'bg-macos-red',
    info: 'bg-macos-blue',
    purple: 'bg-macos-purple'
  };

  const sizes = {
    sm: 'text-[11px] px-2.5 py-0.5 font-medium',
    md: 'text-[12px] px-3 py-1 font-medium'
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-pill tracking-tight select-none',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {dot && <span className={cn('w-1.5 h-1.5 rounded-pill shrink-0', dotColors[variant])} />}
      {children}
    </span>
  );
};
