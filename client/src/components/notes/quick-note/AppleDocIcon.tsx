import React from 'react';
import { getAppleDocMeta, type AppleDocVariant } from './noteHelpers';

const renderVariantGlyph = (variant: AppleDocVariant): React.ReactNode => {
  switch (variant) {
    case 'pdf':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 2.8h6.2l3.8 3.8v10.6H5V2.8z" />
          <path d="M11 2.8v4h4" />
          <line x1="7.5" y1="10.4" x2="12.5" y2="10.4" />
          <line x1="7.5" y1="13.4" x2="11.2" y2="13.4" />
        </svg>
      );
    case 'word':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <line x1="3.5" y1="5" x2="16.5" y2="5" />
          <line x1="3.5" y1="8.4" x2="16.5" y2="8.4" />
          <line x1="3.5" y1="11.8" x2="16.5" y2="11.8" />
          <line x1="3.5" y1="15.2" x2="11.5" y2="15.2" />
        </svg>
      );
    case 'excel':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3.5" width="14" height="13" rx="2" />
          <line x1="3" y1="8" x2="17" y2="8" />
          <line x1="3" y1="12.2" x2="17" y2="12.2" />
          <line x1="8.2" y1="3.5" x2="8.2" y2="16.5" />
          <line x1="12.8" y1="3.5" x2="12.8" y2="16.5" />
        </svg>
      );
    case 'ppt':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.8" y="3.5" width="14.4" height="10.2" rx="2" />
          <line x1="10" y1="13.7" x2="10" y2="17" />
          <line x1="6.8" y1="17" x2="13.2" y2="17" />
          <line x1="6.2" y1="7.2" x2="10.8" y2="7.2" />
          <line x1="6.2" y1="10.2" x2="13.6" y2="10.2" />
        </svg>
      );
    case 'exec':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.8" y="3.6" width="14.4" height="12.8" rx="2.4" />
          <polyline points="6.2 7.5 9.2 10 6.2 12.5" />
          <line x1="11.2" y1="12.5" x2="14.2" y2="12.5" />
        </svg>
      );
    case 'archive':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.2" y="3.2" width="13.6" height="13.6" rx="2.4" />
          <line x1="10" y1="3.2" x2="10" y2="16.8" strokeDasharray="2 2.2" />
          <rect x="8.2" y="8.2" width="3.6" height="3.6" rx="0.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'backup':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 2.6l6 2.6v4.6c0 3.7-2.6 6.4-6 7.6-3.4-1.2-6-3.9-6-7.6V5.2l6-2.6z" />
          <polyline points="7.4 10.1 9.2 12 12.8 8.3" />
        </svg>
      );
    case 'image':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.8" y="3.5" width="14.4" height="13" rx="2.4" />
          <circle cx="7.2" cy="7.7" r="1.4" fill="currentColor" stroke="none" />
          <path d="M3.4 14.5l4.2-4.2 3 3 2.4-2.4 3.6 3.6" />
        </svg>
      );
    case 'video':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.5" y="4" width="15" height="12" rx="2.4" />
          <path d="M8.5 7.4l4.4 2.6-4.4 2.6V7.4z" />
        </svg>
      );
    case 'audio':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <line x1="4" y1="8.5" x2="4" y2="11.5" />
          <line x1="7" y1="6" x2="7" y2="14" />
          <line x1="10" y1="3.8" x2="10" y2="16.2" />
          <line x1="13" y1="6.5" x2="13" y2="13.5" />
          <line x1="16" y1="8.5" x2="16" y2="11.5" />
        </svg>
      );
    case 'code':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="6.6 6.5 3 10 6.6 13.5" />
          <polyline points="13.4 6.5 17 10 13.4 13.5" />
          <line x1="11.3" y1="4.8" x2="8.7" y2="15.2" />
        </svg>
      );
    case 'text':
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <line x1="3.5" y1="5.2" x2="13" y2="5.2" />
          <line x1="3.5" y1="8.6" x2="16.5" y2="8.6" />
          <line x1="3.5" y1="12" x2="16.5" y2="12" />
          <line x1="3.5" y1="15.4" x2="11" y2="15.4" />
        </svg>
      );
    default:
      return (
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5.2 3.2h6.3l3.3 3.3v10.3H5.2V3.2z" />
          <polyline points="11.2 3.2 11.2 6.8 14.8 6.8" />
        </svg>
      );
  }
};

export const AppleDocIcon: React.FC<{ ext: string }> = React.memo(({ ext }) => {
  const { variant, badge } = getAppleDocMeta(ext);
  const isCompact = badge.length >= 4;
  const compactClass = isCompact ? ' is-compact' : '';
  return (
    <span
      className={`apple-file-icon apple-file-icon-${variant}${compactClass}`}
      data-icon-v="3"
      aria-hidden="true"
    >
      <span className="apple-file-icon-fold" />
      <span className="apple-file-icon-glyph">{renderVariantGlyph(variant)}</span>
      <span className="apple-file-icon-ribbon">
        <svg
          className="apple-file-icon-badge-svg"
          viewBox="0 0 36 12"
          width="36"
          height="12"
          aria-hidden="true"
        >
          <text
            x="18"
            y="8.8"
            textAnchor="middle"
            fill="currentColor"
            fontSize={isCompact ? '7.6' : '8.2'}
            fontWeight="700"
            letterSpacing={isCompact ? '0.2' : '0.4'}
            textLength={isCompact ? 30 : undefined}
            lengthAdjust={isCompact ? 'spacingAndGlyphs' : undefined}
          >
            {badge}
          </text>
        </svg>
      </span>
    </span>
  );
});

AppleDocIcon.displayName = 'AppleDocIcon';
