import React from 'react';
import type { SFIconProps, SFIconSize } from 'sf-symbols-lib';

export type AppleIconRenderMode = 'dualtone' | 'monochrome';

export interface AppleIconProps extends Omit<React.SVGProps<SVGSVGElement>, 'size'> {
  symbol: React.ComponentType<SFIconProps>;
  size?: SFIconSize;
  className?: string;
  renderMode?: AppleIconRenderMode;
}

/**
 * AppleIcon - Unified Apple Human Interface Guidelines (HIG) SF Symbol component.
 * Supports standard Apple optical sizing (xs, sm, md, lg, xl or number) and rendering modes.
 */
export const AppleIcon: React.FC<AppleIconProps> = ({
  symbol: SymbolComponent,
  size = 'md',
  className = '',
  ...props
}) => {
  return <SymbolComponent size={size} className={className} {...props} />;
};

// Re-export symbols & types from sf-symbols-lib for direct convenient imports
export * from 'sf-symbols-lib';

// Authentic Apple Notes Notepad Badge with macOS Yellow Header & Ruled Lines
export const AppleNotesBadge: React.FC<{ size?: number; className?: string }> = ({
  size = 20,
  className = '',
}) => (
  <div
    className={`inline-flex items-center justify-center shrink-0 rounded-[6px] overflow-hidden shadow-2xs border border-black/10 dark:border-white/20 ${className}`}
    style={{ width: size, height: size }}
  >
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <rect width="20" height="20" rx="5" fill="#FFFFFF" />
      <path d="M0 0H20V6H0V0Z" fill="url(#notes-badge-yellow)" />
      <line x1="4" y1="9.5" x2="16" y2="9.5" stroke="#E5E5EA" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="4" y1="12.5" x2="16" y2="12.5" stroke="#E5E5EA" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="4" y1="15.5" x2="12" y2="15.5" stroke="#E5E5EA" strokeWidth="1.2" strokeLinecap="round" />
      <defs>
        <linearGradient id="notes-badge-yellow" x1="0" y1="0" x2="20" y2="6" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFD60A" />
          <stop offset="1" stopColor="#FF9F0A" />
        </linearGradient>
      </defs>
    </svg>
  </div>
);

/**
 * Official Zalo Brand Logo (Latest #0068FF Blue Squircle App Badge with crisp white "Zalo" wordmark).
 * Pure inline SVG for instant 0ms render, Retina sharpness, and cross-platform consistency.
 */
export const ZaloLogo: React.FC<{ size?: number; className?: string }> = ({
  size = 18,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <rect width="48" height="48" rx="12" fill="#0068FF" />
    <path
      d="M11.1 17.5H20.3C20.9 17.5 21.2 18.2 20.8 18.7L14.2 27.6H20.4C21.1 27.6 21.6 28.1 21.6 28.8C21.6 29.5 21.1 30 20.4 30H11.1C10.5 30 10.1 29.3 10.5 28.8L17.1 19.9H11.1C10.4 19.9 9.9 19.4 9.9 18.7C9.9 18 10.4 17.5 11.1 17.5Z"
      fill="#FFFFFF"
    />
    <path
      d="M27.3 21.2C27.9 21.2 28.4 21.7 28.4 22.3V28.9C28.4 29.5 27.9 30 27.3 30C26.8 30 26.4 29.7 26.3 29.2C25.6 29.8 24.7 30.1 23.7 30.1C21.3 30.1 19.5 28.2 19.5 25.6C19.5 23 21.3 21.1 23.7 21.1C24.7 21.1 25.6 21.5 26.3 22.1C26.4 21.6 26.8 21.2 27.3 21.2ZM24 23.2C22.7 23.2 21.8 24.2 21.8 25.6C21.8 27 22.7 28 24 28C25.3 28 26.2 27 26.2 25.6C26.2 24.2 25.3 23.2 24 23.2Z"
      fill="#FFFFFF"
    />
    <path
      d="M31.2 17.2C31.9 17.2 32.4 17.7 32.4 18.4V28.9C32.4 29.5 31.9 30 31.2 30C30.5 30 30 29.5 30 28.9V18.4C30 17.7 30.5 17.2 31.2 17.2Z"
      fill="#FFFFFF"
    />
    <path
      d="M38.3 21.1C40.9 21.1 42.9 23 42.9 25.6C42.9 28.2 40.9 30.1 38.3 30.1C35.7 30.1 33.7 28.2 33.7 25.6C33.7 23 35.7 21.1 38.3 21.1ZM38.3 23.2C36.9 23.2 36 24.2 36 25.6C36 27 36.9 28 38.3 28C39.7 28 40.6 27 40.6 25.6C40.6 24.2 39.7 23.2 38.3 23.2Z"
      fill="#FFFFFF"
    />
  </svg>
);
