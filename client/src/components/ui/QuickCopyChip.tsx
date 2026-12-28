import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { SFCheckmark, SFSquareOnSquare } from 'sf-symbols-lib';
import { cn } from '@/lib/utils';

export interface QuickCopyChipProps {
  /** Text displayed on the chip */
  value: string;
  /** Optional rich visual content rendered inside the chip (preserves value/copyValue/a11y) */
  displayContent?: React.ReactNode;
  /** Optional raw value copied to clipboard (defaults to `value`, e.g. digits after "PO-") */
  copyValue?: string;
  label: string;
  size?: 'xs' | 'sm' | 'md';
  mono?: boolean;
  stopPropagation?: boolean;
  alwaysShowIcon?: boolean;
  noTruncate?: boolean;
  className?: string;
  textClassName?: string;
  title?: string;
  /** Optional controlled copied state when parent manages clipboard feedback */
  copied?: boolean;
  /** Optional custom copy handler (replaces internal clipboard write when provided) */
  onCopy?: () => void;
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const QuickCopyChip: React.FC<QuickCopyChipProps> = React.memo(({
  value,
  displayContent,
  copyValue,
  label,
  size = 'sm',
  mono = true,
  stopPropagation = false,
  alwaysShowIcon = false,
  noTruncate = false,
  className,
  textClassName,
  title,
  copied: controlledCopied,
  onCopy,
}) => {
  const [internalCopied, setInternalCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const displayText = (value || '').trim();
  const payload = (copyValue ?? displayText).trim();
  if (!displayText) {
    return <span className="text-[#86868b] dark:text-[#98989d]">-</span>;
  }

  const isCopied = controlledCopied !== undefined ? controlledCopied : internalCopied;

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (stopPropagation) e.stopPropagation();
    if (onCopy) {
      onCopy();
      return;
    }
    const ok = await copyTextSafe(payload);
    if (!ok) {
      toast.error(`Không thể sao chép ${label}`);
      return;
    }
    setInternalCopied(true);
    toast.success(`Đã sao chép ${label}: ${payload}`, { id: 'buyo-quick-copy', duration: 1800 });
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setInternalCopied(false), 1600);
  };

  const sizeStyles =
    size === 'xs'
      ? 'px-1.5 py-0.5 -ml-1.5 text-[11.5px] rounded-[7px] gap-1'
      : size === 'md'
      ? 'px-2 py-0.5 -ml-1 text-[17px] font-bold tracking-tight rounded-[10px] gap-1.5'
      : 'px-2 py-0.5 -ml-2 text-[13px] font-semibold rounded-[8px] gap-1.5';

  const iconSize = size === 'xs' ? 10 : size === 'md' ? 14 : 11.5;

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={title ?? `Nhấn để sao chép ${label}: ${payload}`}
      aria-label={`Sao chép ${label} ${payload}`}
      className={cn(
        'group/copy w-fit inline-flex items-center cursor-pointer select-none border-0 transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 touch-manipulation',
        !noTruncate && 'max-w-full min-w-0',
        mono && 'tabular-nums',
        sizeStyles,
        'bg-transparent text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#2997ff]/[0.15] hover:text-[#0066cc] dark:hover:text-[#5ac8fa]',
        className,
        isCopied &&
          'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#0f7a3a] dark:text-[#5de47a] font-semibold hover:bg-[#34c759]/18 dark:hover:bg-[#30d158]/24 hover:text-[#0f7a3a] dark:hover:text-[#5de47a]'
      )}
    >
      {displayContent ? (
        <span className={cn('inline-flex items-center shrink-0', textClassName)}>
          {displayContent}
        </span>
      ) : (
        <span className={cn(noTruncate ? 'whitespace-nowrap' : 'truncate min-w-0', textClassName)}>
          {displayText}
        </span>
      )}
      <span className="inline-flex items-center justify-center shrink-0">
        {isCopied ? (
          <SFCheckmark
            size={iconSize}
            className="shrink-0 text-[#34c759] dark:text-[#5de47a]"
          />
        ) : (
          <SFSquareOnSquare
            size={iconSize}
            className={cn(
              'shrink-0 text-current transition-opacity duration-micro',
              alwaysShowIcon
                ? 'opacity-45 group-hover/copy:opacity-100'
                : 'opacity-0 group-hover/copy:opacity-100 [@media(hover:none)]:opacity-55'
            )}
          />
        )}
      </span>
    </button>
  );
});

QuickCopyChip.displayName = 'QuickCopyChip';
