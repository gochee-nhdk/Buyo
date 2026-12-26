import React from 'react';
import { getAppleDocMeta } from './noteHelpers';
import { APPLE_DOC_GLYPHS, type AppleDocSvgPrimitive, type AppleDocVariant } from './appleDocGlyphs';

const renderPrimitiveElement = (primitive: AppleDocSvgPrimitive, idx: number): React.ReactNode => {
  switch (primitive.tag) {
    case 'path':
      return <path key={idx} d={primitive.d} />;
    case 'rect':
      return (
        <rect
          key={idx}
          x={primitive.x}
          y={primitive.y}
          width={primitive.width}
          height={primitive.height}
          rx={primitive.rx}
        />
      );
    case 'line':
      return (
        <line
          key={idx}
          x1={primitive.x1}
          y1={primitive.y1}
          x2={primitive.x2}
          y2={primitive.y2}
        />
      );
    case 'polyline':
      return <polyline key={idx} points={primitive.points} />;
    case 'circle':
      return <circle key={idx} cx={primitive.cx} cy={primitive.cy} r={primitive.r} />;
  }
};

const renderVariantGlyph = (variant: AppleDocVariant): React.ReactNode => {
  const spec = APPLE_DOC_GLYPHS[variant] || APPLE_DOC_GLYPHS.default;
  return (
    <svg
      width="18"
      height="18"
      viewBox={spec.viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={spec.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin={spec.strokeLinejoin}
    >
      {spec.primitives.map(renderPrimitiveElement)}
    </svg>
  );
};

export const AppleDocIcon: React.FC<{ ext: string }> = React.memo(({ ext }) => {
  const { variant, badge } = getAppleDocMeta(ext);
  const isCompact = badge.length >= 4;
  const compactClass = isCompact ? ' is-compact' : '';
  return (
    <span
      className={`apple-file-icon apple-file-icon-${variant}${compactClass}`}
      data-icon-v="5"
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
            y="8.7"
            textAnchor="middle"
            fill="currentColor"
            fontSize={isCompact ? '7.2' : '8.2'}
            fontWeight="700"
            letterSpacing={isCompact ? '0.15' : '0.4'}
          >
            {badge}
          </text>
        </svg>
      </span>
    </span>
  );
});

AppleDocIcon.displayName = 'AppleDocIcon';
