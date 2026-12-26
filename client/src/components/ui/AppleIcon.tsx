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
}) => {
  const gradientId = React.useId();
  return (
    <div
      className={`inline-flex items-center justify-center shrink-0 rounded-[6px] overflow-hidden shadow-2xs border border-black/10 dark:border-white/20 ${className}`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <rect width="20" height="20" rx="5" fill="#FFFFFF" />
        <path d="M0 0H20V6.2H0V0Z" fill={`url(#${gradientId})`} />
        <line x1="3.75" y1="9.5" x2="16.25" y2="9.5" stroke="#C7C7CC" strokeWidth="1.5" strokeLinecap="round" />
        <line x1="3.75" y1="12.75" x2="16.25" y2="12.75" stroke="#C7C7CC" strokeWidth="1.5" strokeLinecap="round" />
        <line x1="3.75" y1="16" x2="12.5" y2="16" stroke="#C7C7CC" strokeWidth="1.5" strokeLinecap="round" />
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="20" y2="6.2" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFD60A" />
            <stop offset="1" stopColor="#FF9500" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  );
};

/**
 * Official Zalo Brand Logo (Latest #0068FF Blue Squircle + White Speech Bubble + Bold #0068FF "Zalo" wordmark).
 * Pure inline SVG for instant 0ms render, Retina sharpness, and cross-platform consistency.
 */
export const ZaloLogo: React.FC<{ size?: number; className?: string }> = ({
  size = 18,
  className = '',
}) => {
  const clipId = React.useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <clipPath id={clipId}>
          <rect width="48" height="48" rx="11.5" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {/* Zalo Official Blue Base */}
        <rect width="48" height="48" fill="#0068FF" />
        {/* Subtle Diagonal Fold Shadow under Speech Bubble Tail */}
        <path
          d="M7.6 39.4L16.2 48H48V35.4C44.0 39.4 37.5 42.5 29.4 42.5C23.8 42.5 18.4 41.2 13.9 38.4C12.2 39.2 10.2 39.7 7.6 39.4Z"
          fill="#005BE0"
        />
        {/* Iconic White Speech Bubble */}
        <path
          d="M14.7 0C7.5 4.5 4.8 13.5 5.2 21.5C5.5 27.5 7.2 31.8 9.4 34.8C9.8 35.8 9.1 37.8 7.6 39.4C10.2 39.7 12.2 39.2 13.9 38.4C18.4 41.2 23.8 42.5 29.4 42.5C37.5 42.5 44.0 39.4 48 35.4V0H14.7Z"
          fill="#FFFFFF"
        />
        {/* Bold #0068FF "Zalo" Wordmark */}
        {/* Z */}
        <path
          d="M11.3 15.9H20.2C20.5 15.9 20.6 16.1 20.6 16.4C20.6 16.8 20.4 17.3 20.0 17.8L13.9 25.4H20.0C20.4 25.4 20.6 25.7 20.6 26.2V26.7C20.6 27.1 20.3 27.4 19.9 27.4H11.5C11.2 27.4 11.1 27.2 11.1 26.9C11.1 26.5 11.3 26.0 11.7 25.5L17.8 17.9H11.8C11.4 17.9 11.3 17.7 11.3 17.3V15.9Z"
          fill="#0068FF"
        />
        {/* a */}
        <path
          d="M29.1 18.4C29.7 18.4 30.1 18.8 30.1 19.4V27.4H28.9C28.4 27.4 28.2 27.1 28.1 26.6C27.4 27.2 26.4 27.5 25.4 27.5C22.9 27.5 21.2 25.5 21.2 22.9C21.2 20.3 22.9 18.4 25.4 18.4C26.4 18.4 27.4 18.7 28.1 19.3C28.2 18.8 28.5 18.4 29.1 18.4ZM25.6 20.3C24.2 20.3 23.2 21.4 23.2 22.9C23.2 24.5 24.2 25.6 25.6 25.6C27.0 25.6 28.1 24.5 28.1 22.9C28.1 21.4 27.0 20.3 25.6 20.3Z"
          fill="#0068FF"
        />
        {/* l */}
        <path
          d="M31.7 15.8H33.7V26.7C33.7 27.1 33.4 27.4 33.0 27.4H32.4C32.0 27.4 31.7 27.1 31.7 26.7V15.8Z"
          fill="#0068FF"
        />
        {/* o */}
        <path
          d="M39.6 18.4C42.2 18.4 44.1 20.3 44.1 22.9C44.1 25.5 42.2 27.5 39.6 27.5C37.0 27.5 35.0 25.5 35.0 22.9C35.0 20.3 37.0 18.4 39.6 18.4ZM39.6 20.3C38.1 20.3 37.0 21.4 37.0 22.9C37.0 24.5 38.1 25.6 39.6 25.6C41.0 25.6 42.1 24.5 42.1 22.9C42.1 21.4 41.0 20.3 39.6 20.3Z"
          fill="#0068FF"
        />
      </g>
    </svg>
  );
};
