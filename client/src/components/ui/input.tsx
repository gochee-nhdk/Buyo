import React from 'react';
import { cn } from '@/lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, helperText, leftIcon, rightIcon, id, 'aria-describedby': ariaDescribedBy, ...props }, ref) => {
    const generatedId = React.useId();
    const inputId = id || (label ? generatedId : undefined);
    const feedbackId = (error || helperText) ? `${inputId || generatedId}-feedback` : undefined;
    const describedBy = [ariaDescribedBy, feedbackId].filter(Boolean).join(' ') || undefined;

    return (
      <div className="w-full space-y-1.5 font-sans">
        {label && (
          <label htmlFor={inputId} className="block text-[12px] font-semibold text-fm-textPrimary tracking-tight">
            {label}
          </label>
        )}
        <div className="group relative rounded-control shadow-2xs">
          {leftIcon && (
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-fm-textTertiary group-focus-within:text-macos-blue transition-colors duration-hover z-10">
              {leftIcon}
            </div>
          )}
          <input
            id={inputId}
            ref={ref}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={describedBy}
            className={cn(
              'block w-full min-h-[44px] sm:min-h-0 text-[16px] sm:text-[13.5px] rounded-control border-0 bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] text-fm-textPrimary placeholder:text-[#6e6e73] dark:placeholder:text-[#98989f] focus:outline-none focus:ring-2 focus:ring-[#0071e3]/35 dark:focus:ring-[#0a84ff]/40 transition-[background-color,box-shadow] duration-hover ease-spring py-2.5 px-3.5 disabled:opacity-40 disabled:cursor-not-allowed disabled:bg-fm-parchment dark:disabled:bg-white/5',
              leftIcon ? 'pl-10' : '',
              rightIcon ? 'pr-10' : '',
              error ? 'ring-2 ring-[#ff3b30]/45 dark:ring-[#ff6961]/50 focus:ring-[#ff3b30]/55 dark:focus:ring-[#ff6961]/60' : '',
              className
            )}
            {...props}
          />
          {rightIcon && (
            <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-fm-textTertiary group-focus-within:text-macos-blue transition-colors duration-hover z-10">
              {rightIcon}
            </div>
          )}
        </div>
        {error ? (
          <p id={feedbackId} role="alert" className="text-[11.5px] text-[#d70015] dark:text-[#ff6961] font-medium">{error}</p>
        ) : helperText ? (
          <p id={feedbackId} className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6]">{helperText}</p>
        ) : null}
      </div>
    );
  }
);
Input.displayName = 'Input';
