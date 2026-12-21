import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { SFCheckmark, SFSquareOnSquare } from 'sf-symbols-lib';
import { cn } from '@/lib/utils';

export interface QuickCopyChipProps {
  value: string;
  label: string;
  size?: 'xs' | 'sm' | 'md';
  mono?: boolean;
  stopPropagation?: boolean;
  alwaysShowIcon?: boolean;
  className?: string;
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

export const QuickCopyChip: React.FC<QuickCopyChipProps> = ({
  value,
  label,
  size = 'sm',
  mono = true,
  stopPropagation = false,
  alwaysShowIcon = false,
  className,
}) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const cleanValue = (value || '').trim();
  if (!cleanValue) {
    return <span className="text-[#86868b] dark:text-[#98989d]">—</span>;
  }

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (stopPropagation) e.stopPropagation();
    const ok = await copyTextSafe(cleanValue);
    if (!ok) {
      toast.error(`Không thể sao chép ${label}`);
      return;
    }
    setCopied(true);
    toast.success(`Đã sao chép ${label}: ${cleanValue}`, { duration: 1800 });
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  const sizeStyles =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[11px] rounded-[7px] gap-1'
      : size === 'md'
      ? 'px-2.5 py-1 text-[16px] font-bold tracking-tight rounded-[10px] gap-1.5'
      : 'px-2 py-0.5 text-[12.5px] font-semibold rounded-[8px] gap-1.5';

  const iconSize = size === 'xs' ? 10 : size === 'md' ? 14 : 11.5;

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`Nhấn để sao chép ${label}: ${cleanValue}`}
      aria-label={`Sao chép ${label} ${cleanValue}`}
      className={cn(
        'group/copy inline-flex items-center max-w-full cursor-pointer select-none transition-[background-color,color,border-color,transform] duration-micro ease-spring active:scale-[0.97] outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 border',
        mono && 'font-mono',
        sizeStyles,
        copied
          ? 'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#1d8348] dark:text-[#5de47a] border-[#34c759]/30 dark:border-[#30d158]/35'
          : 'bg-black/[0.035] dark:bg-white/[0.06] text-[#1d1d1f] dark:text-[#f5f5f7] border-transparent hover:bg-[#0071e3]/10 dark:hover:bg-[#0a84ff]/18 hover:text-[#0066cc] dark:hover:text-[#5ac8fa] hover:border-[#0071e3]/20',
        className
      )}
    >
      <span className="truncate">{cleanValue}</span>
      {copied ? (
        <SFCheckmark
          size={iconSize}
          className="shrink-0 text-[#34c759] dark:text-[#5de47a] transition-transform duration-micro ease-spring scale-105"
        />
      ) : (
        <SFSquareOnSquare
          size={iconSize}
          className={cn(
            'shrink-0 transition-opacity duration-micro',
            alwaysShowIcon
              ? 'opacity-65 group-hover/copy:opacity-100'
              : 'opacity-40 group-hover/copy:opacity-100'
          )}
        />
      )}
    </button>
  );
};
