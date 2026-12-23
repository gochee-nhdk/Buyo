import React from 'react';
import { cn } from '@/lib/utils';
import { SFTray } from 'sf-symbols-lib';
import { Button } from './button';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  className?: string;
  children?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  className,
  children
}) => {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col items-center justify-center p-8 md:p-12 text-center rounded-surface border border-dashed border-fm-hairline dark:border-white/12 bg-fm-pearl/50 dark:bg-white/5',
        'animate-in fade-in-0 slide-in-from-bottom-1 duration-popover ease-spring fill-mode-both',
        className
      )}
    >
      <div
        aria-hidden="true"
        className="w-12 h-12 rounded-pill bg-fm-blue/10 text-fm-blue dark:bg-fm-sky/15 dark:text-fm-sky flex items-center justify-center mb-3.5 shadow-2xs transition-transform duration-hover ease-spring hover:scale-105"
      >
        {icon || <SFTray size={20} />}
      </div>
      <h3 className="text-[16px] font-semibold text-fm-textPrimary tracking-tight mb-1">
        {title}
      </h3>
      <p className="text-[13px] text-fm-textSecondary max-w-sm mb-5 leading-normal">
        {description}
      </p>

      {children}

      {(actionLabel || secondaryActionLabel) && (
        <div className="flex items-center gap-2.5">
          {secondaryActionLabel && (
            <Button
              variant="glass"
              size="sm"
              onClick={onSecondaryAction}
            >
              {secondaryActionLabel}
            </Button>
          )}
          {actionLabel && (
            <Button
              variant="glassProminent"
              size="sm"
              onClick={onAction}
            >
              {actionLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
