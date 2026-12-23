import React from 'react';
import { cn } from '@/lib/utils';
import { SFArrowClockwise } from 'sf-symbols-lib';

export interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  label?: string;
}

export const Spinner: React.FC<SpinnerProps> = ({ size = 'md', className, label }) => {
  const sizes = {
    sm: 16,
    md: 24,
    lg: 32,
  };

  return (
    <div role="status" aria-live="polite" className={cn('flex flex-col items-center justify-center gap-2', className)}>
      <SFArrowClockwise size={sizes[size]} aria-hidden="true" className="animate-spin text-fm-blue dark:text-fm-sky" />
      {label && (
        <span className="text-[12px] text-fm-textSecondary font-medium">
          {label}
        </span>
      )}
    </div>
  );
};

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({ className, ...props }) => {
  return (
    <div
      aria-busy="true"
      aria-hidden="true"
      className={cn('apple-skeleton-shimmer rounded-control bg-[#e5e5ea]/80 dark:bg-white/[0.08]', className)}
      {...props}
    />
  );
};

export interface TableSkeletonProps {
  colSpan: number;
  rows?: number;
}

export const TableSkeleton: React.FC<TableSkeletonProps> = ({ colSpan, rows = 5 }) => {
  return (
    <>
      {[...Array(rows)].map((_, i) => (
        <tr key={i} className="border-b border-black/[0.04] dark:border-white/5">
          <td colSpan={colSpan} className="py-4 px-4">
            <div className="flex items-center gap-4">
              <div className="apple-skeleton-shimmer w-5 h-5 rounded-md bg-black/[0.06] dark:bg-white/10 shrink-0" />
              <div className="apple-skeleton-shimmer h-4 bg-black/[0.06] dark:bg-white/10 rounded-full w-1/4" />
              <div className="apple-skeleton-shimmer h-4 bg-black/[0.06] dark:bg-white/10 rounded-full w-1/3" />
              <div className="apple-skeleton-shimmer h-4 bg-black/[0.06] dark:bg-white/10 rounded-full w-1/5" />
              <div className="apple-skeleton-shimmer ml-auto h-4 bg-black/[0.06] dark:bg-white/10 rounded-full w-16" />
            </div>
          </td>
        </tr>
      ))}
    </>
  );
};

export interface ContextualLoadingProps {
  step: string;
  detail?: string;
  progress?: number;
  className?: string;
}

export const ContextualLoading: React.FC<ContextualLoadingProps> = ({
  step,
  detail,
  progress,
  className
}) => {
  return (
    <div role="status" aria-live="polite" className={cn('p-6 rounded-lg-panel border border-fm-blue/20 dark:border-fm-sky/20 bg-fm-blue/5 dark:bg-fm-sky/10 text-center space-y-3', className)}>
      <div className="flex justify-center">
        <SFArrowClockwise size={24} aria-hidden="true" className="text-fm-blue dark:text-fm-sky animate-spin" />
      </div>
      <div>
        <p className="text-[14px] font-semibold text-fm-textPrimary">{step}</p>
        {detail && <p className="text-[12px] text-fm-textSecondary mt-1">{detail}</p>}
      </div>
      {progress !== undefined && (
        <div className="w-full max-w-xs mx-auto bg-fm-hairline dark:bg-white/15 h-1.5 rounded-pill overflow-hidden">
          <div
            className="bg-fm-blue dark:bg-fm-sky w-full h-full origin-left transition-transform duration-modal ease-fluid rounded-pill"
            style={{ transform: `scaleX(${Math.min(100, Math.max(0, progress)) / 100})` }}
          />
        </div>
      )}
    </div>
  );
};
