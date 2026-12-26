export type AppleDocVariant =
  | 'pdf'
  | 'word'
  | 'excel'
  | 'ppt'
  | 'exec'
  | 'archive'
  | 'backup'
  | 'image'
  | 'video'
  | 'audio'
  | 'code'
  | 'text'
  | 'default';

export type AppleDocSvgPrimitive =
  | { tag: 'path'; d: string }
  | { tag: 'rect'; x: number; y: number; width: number; height: number; rx?: number }
  | { tag: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { tag: 'polyline'; points: string }
  | { tag: 'circle'; cx: number; cy: number; r: number };

export interface AppleDocGlyphSpec {
  viewBox: string;
  strokeWidth: number;
  strokeLinejoin?: 'round';
  primitives: readonly AppleDocSvgPrimitive[];
}

export const APPLE_DOC_GLYPHS: Record<AppleDocVariant, AppleDocGlyphSpec> = {
  // Spreadsheet grid with header bar & cells
  excel: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.55,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'rect', x: 2.5, y: 3, width: 15, height: 14, rx: 2.4 },
      { tag: 'line', x1: 2.5, y1: 7.5, x2: 17.5, y2: 7.5 },
      { tag: 'line', x1: 8, y1: 7.5, x2: 8, y2: 17 },
      { tag: 'line', x1: 2.5, y1: 12.25, x2: 17.5, y2: 12.25 },
    ],
  },
  // Adobe PDF trefoil ribbon loop
  pdf: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.6,
    strokeLinejoin: 'round',
    primitives: [
      {
        tag: 'path',
        d: 'M10 3.2c-1.4 0-2 1.3-1.4 2.7.7 1.7 2.5 4.2 4.3 5.5 1.3.9 2.6.8 2.9-.1.3-.9-.6-1.8-2.3-1.7-2.2.1-5.2 1.2-7.3 2.5-1.5.9-2.2 2-1.7 2.7.5.8 1.9.4 3.2-1.3 1.5-2 2.9-5.5 3.3-8.1.2-1.3-.3-2.2-1-2.2z',
      },
    ],
  },
  // Editorial word-processing lines with bold heading block
  word: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.65,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'rect', x: 3, y: 3.5, width: 6, height: 4.5, rx: 1 },
      { tag: 'line', x1: 11.5, y1: 4.7, x2: 17, y2: 4.7 },
      { tag: 'line', x1: 11.5, y1: 7.7, x2: 17, y2: 7.7 },
      { tag: 'line', x1: 3, y1: 11.2, x2: 17, y2: 11.2 },
      { tag: 'line', x1: 3, y1: 14.5, x2: 13.5, y2: 14.5 },
    ],
  },
  // Presentation slide chart
  ppt: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.6,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'rect', x: 2.5, y: 3.2, width: 15, height: 10.8, rx: 2 },
      { tag: 'path', d: 'M10 8.6V5.5a3.1 3.1 0 1 1-3.1 3.1H10z' },
      { tag: 'line', x1: 10, y1: 14, x2: 10, y2: 17.2 },
      { tag: 'line', x1: 6.8, y1: 17.2, x2: 13.2, y2: 17.2 },
    ],
  },
  // Executable / App microchip + terminal core
  exec: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.55,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'rect', x: 5.2, y: 5.2, width: 9.6, height: 9.6, rx: 2.2 },
      { tag: 'polyline', points: '7.8 8.3 9.7 10 7.8 11.7' },
      { tag: 'line', x1: 10.8, y1: 11.7, x2: 12.5, y2: 11.7 },
      { tag: 'line', x1: 8, y1: 2.6, x2: 8, y2: 5.2 },
      { tag: 'line', x1: 12, y1: 2.6, x2: 12, y2: 5.2 },
      { tag: 'line', x1: 8, y1: 14.8, x2: 8, y2: 17.4 },
      { tag: 'line', x1: 12, y1: 14.8, x2: 12, y2: 17.4 },
      { tag: 'line', x1: 2.6, y1: 8, x2: 5.2, y2: 8 },
      { tag: 'line', x1: 2.6, y1: 12, x2: 5.2, y2: 12 },
      { tag: 'line', x1: 14.8, y1: 8, x2: 17.4, y2: 8 },
      { tag: 'line', x1: 14.8, y1: 12, x2: 17.4, y2: 12 },
    ],
  },
  // Archive zipper track & puller
  archive: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.6,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'rect', x: 7.5, y: 10.2, width: 5, height: 6.2, rx: 1.5 },
      { tag: 'circle', cx: 10, cy: 13.7, r: 0.9 },
      { tag: 'line', x1: 8.5, y1: 3.2, x2: 10.2, y2: 3.2 },
      { tag: 'line', x1: 9.8, y1: 5.6, x2: 11.5, y2: 5.6 },
      { tag: 'line', x1: 8.5, y1: 8, x2: 10.2, y2: 8 },
    ],
  },
  // Encrypted Buyo backup vault shield
  backup: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.6,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'path', d: 'M10 2.6l6 2.3v4.5c0 3.7-2.5 6.8-6 8-3.5-1.2-6-4.3-6-8V4.9l6-2.3z' },
      { tag: 'polyline', points: '7.5 10 9.3 11.8 12.8 8.3' },
    ],
  },
  // Image landscape frame
  image: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.55,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'rect', x: 2.6, y: 3.6, width: 14.8, height: 12.8, rx: 2.4 },
      { tag: 'circle', cx: 7.2, cy: 7.8, r: 1.3 },
      { tag: 'path', d: 'M3.2 14.4l4.1-4.1 2.9 2.8 2.4-2.2 4.2 3.5' },
    ],
  },
  // Video film frame + play triangle
  video: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.55,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'rect', x: 2.5, y: 4, width: 15, height: 12, rx: 2.4 },
      { tag: 'path', d: 'M8.5 7.4l4.4 2.6-4.4 2.6V7.4z' },
    ],
  },
  // Audio waveform bars
  audio: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.7,
    primitives: [
      { tag: 'line', x1: 4, y1: 8.5, x2: 4, y2: 11.5 },
      { tag: 'line', x1: 7, y1: 6, x2: 7, y2: 14 },
      { tag: 'line', x1: 10, y1: 3.8, x2: 10, y2: 16.2 },
      { tag: 'line', x1: 13, y1: 6.5, x2: 13, y2: 13.5 },
      { tag: 'line', x1: 16, y1: 8.5, x2: 16, y2: 11.5 },
    ],
  },
  // Source code brackets
  code: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.65,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'polyline', points: '6.6 6.5 3 10 6.6 13.5' },
      { tag: 'polyline', points: '13.4 6.5 17 10 13.4 13.5' },
      { tag: 'line', x1: 11.3, y1: 4.8, x2: 8.7, y2: 15.2 },
    ],
  },
  // Ruled text document
  text: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.6,
    primitives: [
      { tag: 'line', x1: 3.5, y1: 5.2, x2: 13, y2: 5.2 },
      { tag: 'line', x1: 3.5, y1: 8.6, x2: 16.5, y2: 8.6 },
      { tag: 'line', x1: 3.5, y1: 12, x2: 16.5, y2: 12 },
      { tag: 'line', x1: 3.5, y1: 15.4, x2: 11, y2: 15.4 },
    ],
  },
  // Generic file
  default: {
    viewBox: '0 0 20 20',
    strokeWidth: 1.6,
    strokeLinejoin: 'round',
    primitives: [
      { tag: 'path', d: 'M5.2 3.2h6.3l3.3 3.3v10.3H5.2V3.2z' },
      { tag: 'polyline', points: '11.2 3.2 11.2 6.8 14.8 6.8' },
    ],
  },
};

const renderPrimitiveHtml = (primitive: AppleDocSvgPrimitive): string => {
  switch (primitive.tag) {
    case 'path':
      return `<path d="${primitive.d}"/>`;
    case 'rect':
      return primitive.rx !== undefined
        ? `<rect x="${primitive.x}" y="${primitive.y}" width="${primitive.width}" height="${primitive.height}" rx="${primitive.rx}"/>`
        : `<rect x="${primitive.x}" y="${primitive.y}" width="${primitive.width}" height="${primitive.height}"/>`;
    case 'line':
      return `<line x1="${primitive.x1}" y1="${primitive.y1}" x2="${primitive.x2}" y2="${primitive.y2}"/>`;
    case 'polyline':
      return `<polyline points="${primitive.points}"/>`;
    case 'circle':
      return `<circle cx="${primitive.cx}" cy="${primitive.cy}" r="${primitive.r}"/>`;
  }
};

export const renderAppleDocGlyphHtml = (variant: AppleDocVariant): string => {
  const spec = APPLE_DOC_GLYPHS[variant] || APPLE_DOC_GLYPHS.default;
  const linejoinAttr = spec.strokeLinejoin ? ` stroke-linejoin="${spec.strokeLinejoin}"` : '';
  const body = spec.primitives.map(renderPrimitiveHtml).join('');
  return `<svg width="18" height="18" viewBox="${spec.viewBox}" fill="none" stroke="currentColor" stroke-width="${spec.strokeWidth}" stroke-linecap="round"${linejoinAttr}>${body}</svg>`;
};
