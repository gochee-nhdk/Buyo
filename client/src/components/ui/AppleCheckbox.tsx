import React, { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { SFCheckmark } from 'sf-symbols-lib';

export interface AppleCheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean, event?: React.ChangeEvent<HTMLInputElement>) => void;
  onClick?: React.MouseEventHandler<HTMLLabelElement>;
  label?: React.ReactNode;
  description?: React.ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  id?: string;
  name?: string;
  title?: string;
  className?: string;
  boxClassName?: string;
}

export const AppleCheckbox: React.FC<AppleCheckboxProps> = ({
  checked,
  indeterminate = false,
  onChange,
  onClick,
  label,
  description,
  ariaLabel,
  disabled = false,
  size = 'md',
  id,
  name,
  title,
  className,
  boxClassName,
}) => {
  const isSm = size === 'sm';
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate && !checked;
    }
  }, [indeterminate, checked]);

  const isActive = checked || indeterminate;
  const isStandalone = !label && !description;

  return (
    <label
      title={title}
      onClick={onClick}
      className={cn(
        'group relative inline-flex items-center gap-2.5 select-none transition-opacity duration-hover',
        isStandalone && 'justify-center [@media(pointer:coarse)]:min-w-[44px] [@media(pointer:coarse)]:min-h-[44px]',
        disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer',
        description && 'items-start',
        className
      )}
    >
      <input
        ref={inputRef}
        type="checkbox"
        id={id}
        name={name}
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked, e)}
        className="sr-only peer"
      />

      {/* Apple Tactile Checkbox Box */}
      <div
        className={cn(
          'relative flex items-center justify-center shrink-0 transition-[transform,background-color,border-color] duration-micro ease-spring peer-focus-visible:ring-2 peer-focus-visible:ring-macos-blue/50 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-white dark:peer-focus-visible:ring-offset-[#1c1c1e]',
          isSm ? 'w-4 h-4 rounded-[4.5px]' : 'w-[18px] h-[18px] rounded-[5.5px]',
          !disabled && 'active:scale-90 group-active:scale-90',
          isActive
            ? 'bg-macos-blue border-[1.5px] border-macos-blue text-white shadow-[0_1px_4px_rgba(0,136,255,0.35)]'
            : 'border-[1.5px] border-black/25 dark:border-white/30 bg-white dark:bg-white/[0.08] group-hover:border-macos-blue group-hover:bg-white dark:group-hover:bg-white/[0.12]',
          boxClassName
        )}
      >
        {indeterminate && !checked ? (
          <span
            aria-hidden="true"
            className="w-2.5 h-[2px] rounded-full bg-white transition-[transform,opacity] duration-micro ease-spring"
          />
        ) : (
          <SFCheckmark
            size={isSm ? 10 : 12}
            className={cn(
              'stroke-[3] text-white transition-[transform,opacity] duration-micro ease-spring drop-shadow-xs',
              checked ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
            )}
          />
        )}
      </div>

      {(label || description) && (
        <div className="min-w-0 flex-1">
          {label && (
            <div className="text-[13px] font-medium text-fm-textPrimary tracking-tight leading-snug group-hover:text-black dark:group-hover:text-white transition-colors duration-micro">
              {label}
            </div>
          )}
          {description && (
            <div className="text-[11.5px] text-fm-textTertiary leading-tight mt-0.5">
              {description}
            </div>
          )}
        </div>
      )}
    </label>
  );
};

export interface AppleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
  size?: 'sm' | 'md';
  activeColor?: 'green' | 'blue';
  id?: string;
  name?: string;
  title?: string;
  className?: string;
}

export const AppleSwitch: React.FC<AppleSwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  size = 'md',
  activeColor = 'green',
  id,
  name,
  title,
  className,
}) => {
  const isSm = size === 'sm';
  const greenClass = 'bg-macos-green';
  const blueClass = 'bg-fm-accent';
  const activeBg = activeColor === 'green' ? greenClass : blueClass;

  return (
    <label
      title={title}
      className={cn(
        'group inline-flex items-center justify-between gap-3 select-none transition-opacity duration-hover',
        disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer',
        className
      )}
    >
      <input
        type="checkbox"
        id={id}
        name={name}
        role="switch"
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only peer"
      />

      {(label || description) && (
        <div className="min-w-0 flex-1">
          {label && (
            <div className="text-[13px] font-medium text-fm-textPrimary tracking-tight leading-snug">
              {label}
            </div>
          )}
          {description && (
            <div className="text-[11.5px] text-fm-textTertiary leading-tight mt-0.5">
              {description}
            </div>
          )}
        </div>
      )}

      {/* macOS Toggle Switch Track */}
      <div
        className={cn(
          'relative p-0.5 rounded-pill transition-colors duration-hover ease-spring shrink-0 shadow-inner peer-focus-visible:ring-2 peer-focus-visible:ring-macos-blue/50 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-white dark:peer-focus-visible:ring-offset-[#1c1c1e]',
          isSm ? 'w-9 h-5' : 'w-10 h-6',
          !disabled && 'active:scale-95 group-active:scale-95',
          checked ? activeBg : 'bg-black/20 dark:bg-white/20'
        )}
      >
        {/* Toggle Knob */}
        <div
          className={cn(
            'rounded-pill bg-white shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-transform duration-popover ease-spring',
            isSm
              ? checked
                ? 'w-4 h-4 translate-x-4'
                : 'w-4 h-4 translate-x-0'
              : checked
              ? 'w-5 h-5 translate-x-4'
              : 'w-5 h-5 translate-x-0'
          )}
        />
      </div>
    </label>
  );
};
