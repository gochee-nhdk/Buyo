import type {
  Annotation,
  PathAnnotation,
  Point,
  ShapeAnnotation,
  TextAnnotation,
  TextCaseMode,
  TextRun,
  TextRunStyle,
} from './types';
import { applyTextCase } from './richTextHelpers';

/**
 * Ensures a newly created inline text box near the right edge of the canvas
 * has comfortable horizontal typing width (>= 240px on >= 400px canvases, or 35% of width)
 * without forcing 1-character vertical column wrapping.
 */
export function clampInlineTextBoxX(clickX: number, logicalW: number): number {
  if (!Number.isFinite(logicalW) || logicalW <= 0) return Math.max(12, clickX);
  const minComfortableW = Math.min(Math.max(120, logicalW - 24), Math.max(240, logicalW * 0.35));
  const maxStartX = Math.max(12, logicalW - minComfortableW - 12);
  return Math.max(12, Math.min(clickX, maxStartX));
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleanHex = hex.replace('#', '');
  let r = 0;
  let g = 0;
  let b = 0;
  if (cleanHex.length === 3) {
    r = parseInt(cleanHex[0] + cleanHex[0], 16);
    g = parseInt(cleanHex[1] + cleanHex[1], 16);
    b = parseInt(cleanHex[2] + cleanHex[2], 16);
  } else if (cleanHex.length === 6) {
    r = parseInt(cleanHex.substring(0, 2), 16);
    g = parseInt(cleanHex.substring(2, 4), 16);
    b = parseInt(cleanHex.substring(4, 6), 16);
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getArrowheadLength(size: number): number {
  return Math.max(14, size * 2.8);
}

export function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  size: number
): void {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  const headLength = getArrowheadLength(size);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(
    toX - headLength * Math.cos(angle - Math.PI / 6),
    toY - headLength * Math.sin(angle - Math.PI / 6)
  );
  ctx.lineTo(
    toX - headLength * Math.cos(angle + Math.PI / 6),
    toY - headLength * Math.sin(angle + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.fill();
  ctx.restore();
}

export function distToSegment(p: Point, v: Point, w: Point): number {
  const l2 = (w.x - v.x) ** 2 + (w.y - v.y) ** 2;
  if (l2 === 0) return Math.hypot(p.x - v.x, p.y - v.y);
  let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (v.x + t * (w.x - v.x)), p.y - (v.y + t * (w.y - v.y)));
}

export const MIN_TEXT_BOX_WIDTH = 48;
const DEFAULT_FONT_FAMILY =
  '"SF Pro Display", "SF Pro Text", "SF Pro", -apple-system, BlinkMacSystemFont, sans-serif';

export function getCanvasLogicalSize(canvas: HTMLCanvasElement | null): { w: number; h: number } {
  if (!canvas) return { w: 0, h: 0 };
  const lw = Number(canvas.dataset.logicalW);
  const lh = Number(canvas.dataset.logicalH);
  return {
    w: lw > 0 ? lw : canvas.width,
    h: lh > 0 ? lh : canvas.height,
  };
}

export function getCanvasInvScale(canvas: HTMLCanvasElement | null): number {
  if (!canvas) return 1;
  const { w } = getCanvasLogicalSize(canvas);
  if (w <= 0) return 1;
  const rect = canvas.getBoundingClientRect();
  if (!rect || rect.width <= 0) return 1;
  return w / rect.width;
}

export function buildTextFont(style: {
  fontSize?: number;
  fontFamily?: string;
  isBold?: boolean;
  isItalic?: boolean;
}): string {
  const fontSize = style.fontSize || 24;
  const weight = style.isBold ? '700' : '500';
  const fontStyle = style.isItalic ? 'italic' : 'normal';
  const family = style.fontFamily || DEFAULT_FONT_FAMILY;
  return `${fontStyle} ${weight} ${fontSize}px ${family}`;
}

export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth?: number
): string[] {
  const paragraphs = text.split('\n');
  if (maxWidth == null || maxWidth <= 0) {
    return paragraphs;
  }

  const wrapped: string[] = [];

  const breakLongWord = (word: string) => {
    let chunk = '';
    for (const ch of word) {
      if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
        wrapped.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    return chunk;
  };

  for (const para of paragraphs) {
    if (para === '') {
      wrapped.push('');
      continue;
    }
    if (ctx.measureText(para).width <= maxWidth) {
      wrapped.push(para);
      continue;
    }

    const tokens = para.match(/\S+\s*|\s+/g) || [para];
    let currentLine = '';

    for (const token of tokens) {
      const candidate = currentLine + token;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else if (!currentLine) {
        currentLine = breakLongWord(token);
      } else {
        wrapped.push(currentLine.replace(/\s+$/, ''));
        const trimmedToken = token.replace(/^\s+/, '');
        if (!trimmedToken) {
          currentLine = '';
        } else if (ctx.measureText(trimmedToken).width <= maxWidth) {
          currentLine = trimmedToken;
        } else {
          currentLine = breakLongWord(trimmedToken);
        }
      }
    }

    if (currentLine !== '' || wrapped.length === 0) {
      wrapped.push(currentLine);
    }
  }

  return wrapped;
}

export interface ResolvedRunSegment {
  text: string;
  width: number;
  color: string;
  fontSize: number;
  fontFamily: string;
  isBold: boolean;
  isItalic: boolean;
  isUnderline: boolean;
  isStrikethrough: boolean;
}

export interface RichLayoutLine {
  segments: ResolvedRunSegment[];
  width: number;
  lineHeight: number;
}

function resolveRunStyle(
  base: TextAnnotation,
  override?: TextRunStyle
): Omit<ResolvedRunSegment, 'text' | 'width'> {
  return {
    color: override?.color || base.color,
    fontSize: override?.fontSize || base.fontSize || 24,
    fontFamily: override?.fontFamily || base.fontFamily || DEFAULT_FONT_FAMILY,
    isBold: override?.isBold ?? Boolean(base.isBold),
    isItalic: override?.isItalic ?? Boolean(base.isItalic),
    isUnderline: override?.isUnderline ?? Boolean(base.isUnderline),
    isStrikethrough: override?.isStrikethrough ?? Boolean(base.isStrikethrough),
  };
}

function layoutRichTextLines(
  ctx: CanvasRenderingContext2D,
  t: TextAnnotation,
  maxWidth?: number
): RichLayoutLine[] {
  const baseFontSize = t.fontSize || 24;
  const baseLineHeight = baseFontSize * 1.25;
  const sourceRuns: TextRun[] =
    t.runs && t.runs.length > 0
      ? t.runs.map((r) => ({
          text: applyTextCase(r.text, t.textTransform),
          style: r.style,
        }))
      : [{ text: applyTextCase(t.text, t.textTransform) }];

  const paragraphs: Array<Array<{ text: string; style?: TextRunStyle }>> = [[]];
  for (const run of sourceRuns) {
    const parts = run.text.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) paragraphs.push([]);
      if (part.length > 0) {
        paragraphs[paragraphs.length - 1].push({ text: part, style: run.style });
      }
    });
  }

  const lines: RichLayoutLine[] = [];

  const finalizeLine = (segs: ResolvedRunSegment[]) => {
    const trimmed = [...segs];
    while (trimmed.length > 0 && /^\s+$/.test(trimmed[trimmed.length - 1].text)) {
      trimmed.pop();
    }
    if (trimmed.length > 0) {
      const last = trimmed[trimmed.length - 1];
      const rtrimmed = last.text.replace(/\s+$/, '');
      if (rtrimmed !== last.text) {
        ctx.font = buildTextFont(last);
        trimmed[trimmed.length - 1] = {
          ...last,
          text: rtrimmed,
          width: ctx.measureText(rtrimmed).width,
        };
      }
    }
    let width = 0;
    let maxFont = baseFontSize;
    for (const s of trimmed) {
      width += s.width;
      if (s.fontSize > maxFont) maxFont = s.fontSize;
    }
    lines.push({
      segments: trimmed,
      width,
      lineHeight: maxFont * 1.25,
    });
  };

  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push({ segments: [], width: 0, lineHeight: baseLineHeight });
      continue;
    }

    if (maxWidth == null || maxWidth <= 0) {
      const segs: ResolvedRunSegment[] = [];
      let totalW = 0;
      let maxFont = baseFontSize;
      for (const r of para) {
        const resolved = resolveRunStyle(t, r.style);
        ctx.font = buildTextFont(resolved);
        const w = ctx.measureText(r.text).width;
        segs.push({ text: r.text, width: w, ...resolved });
        totalW += w;
        if (resolved.fontSize > maxFont) maxFont = resolved.fontSize;
      }
      lines.push({ segments: segs, width: totalW, lineHeight: maxFont * 1.25 });
      continue;
    }

    let currentSegs: ResolvedRunSegment[] = [];
    let currentWidth = 0;

    const pushSeg = (
      txt: string,
      resolved: Omit<ResolvedRunSegment, 'text' | 'width'>,
      w: number
    ) => {
      const prev = currentSegs[currentSegs.length - 1];
      if (
        prev &&
        prev.color === resolved.color &&
        prev.fontSize === resolved.fontSize &&
        prev.fontFamily === resolved.fontFamily &&
        prev.isBold === resolved.isBold &&
        prev.isItalic === resolved.isItalic &&
        prev.isUnderline === resolved.isUnderline &&
        prev.isStrikethrough === resolved.isStrikethrough
      ) {
        prev.text += txt;
        prev.width += w;
      } else {
        currentSegs.push({ text: txt, width: w, ...resolved });
      }
      currentWidth += w;
    };

    const flushLine = () => {
      finalizeLine(currentSegs);
      currentSegs = [];
      currentWidth = 0;
    };

    for (const run of para) {
      const resolved = resolveRunStyle(t, run.style);
      ctx.font = buildTextFont(resolved);
      const tokens = run.text.match(/\S+\s*|\s+/g) || [run.text];

      for (const token of tokens) {
        const tokenW = ctx.measureText(token).width;
        if (currentWidth + tokenW <= maxWidth) {
          pushSeg(token, resolved, tokenW);
          continue;
        }

        if (currentSegs.length > 0) {
          flushLine();
          const trimmedLead = token.replace(/^\s+/, '');
          if (!trimmedLead) continue;
          const trimmedW = ctx.measureText(trimmedLead).width;
          if (trimmedW <= maxWidth) {
            pushSeg(trimmedLead, resolved, trimmedW);
            continue;
          }
          let chunk = '';
          for (const ch of trimmedLead) {
            const candidate = chunk + ch;
            if (chunk && ctx.measureText(candidate).width > maxWidth) {
              pushSeg(chunk, resolved, ctx.measureText(chunk).width);
              flushLine();
              chunk = ch;
            } else {
              chunk = candidate;
            }
          }
          if (chunk) {
            pushSeg(chunk, resolved, ctx.measureText(chunk).width);
          }
        } else {
          let chunk = '';
          for (const ch of token) {
            const candidate = chunk + ch;
            if (chunk && ctx.measureText(candidate).width > maxWidth) {
              pushSeg(chunk, resolved, ctx.measureText(chunk).width);
              flushLine();
              chunk = ch;
            } else {
              chunk = candidate;
            }
          }
          if (chunk) {
            pushSeg(chunk, resolved, ctx.measureText(chunk).width);
          }
        }
      }
    }

    if (currentSegs.length > 0) {
      finalizeLine(currentSegs);
    }
  }

  return lines.length > 0
    ? lines
    : [{ segments: [], width: 0, lineHeight: baseLineHeight }];
}

export function measureTextBox(
  ctx: CanvasRenderingContext2D,
  t: TextAnnotation
): {
  textW: number;
  textH: number;
  lines: string[];
  richLines: RichLayoutLine[];
  lineHeight: number;
} {
  const fontSize = t.fontSize || 24;
  const lineHeight = fontSize * 1.25;
  const hasFixedW = t.width != null && t.width > 0;
  const boxWConstraint = hasFixedW ? Math.max(MIN_TEXT_BOX_WIDTH, t.width!) : undefined;
  const richLines = layoutRichTextLines(ctx, t, boxWConstraint);

  let maxW = 0;
  let totalH = 0;
  for (const rl of richLines) {
    if (rl.width > maxW) maxW = rl.width;
    totalH += rl.lineHeight;
  }

  return {
    textW: hasFixedW ? boxWConstraint! : Math.max(MIN_TEXT_BOX_WIDTH, Math.ceil(maxW)),
    textH: Math.max(lineHeight, totalH),
    lines: richLines.map((rl) => rl.segments.map((s) => s.text).join('')),
    richLines,
    lineHeight,
  };
}

export function measureInlineTextAutoWidth(
  canvas: HTMLCanvasElement | null,
  text: string,
  style: {
    fontSize: number;
    fontFamily: string;
    isBold: boolean;
    isItalic: boolean;
    textTransform?: TextCaseMode;
    runs?: TextRun[];
  },
  maxAvailableWidth: number
): number {
  const safeMax = Math.max(MIN_TEXT_BOX_WIDTH, Math.floor(maxAvailableWidth));
  const ctx = canvas?.getContext('2d');
  if (!ctx) return Math.min(safeMax, Math.max(MIN_TEXT_BOX_WIDTH, 120));

  ctx.save();
  if (style.runs && style.runs.length > 0 && text.length > 0) {
    const tempAnn: TextAnnotation = {
      id: '__measure__',
      type: 'text',
      color: '#FFFFFF',
      strokeWidth: 2,
      x: 0,
      y: 0,
      text,
      runs: style.runs,
      fontSize: style.fontSize,
      fontFamily: style.fontFamily,
      isBold: style.isBold,
      isItalic: style.isItalic,
      textTransform: style.textTransform,
    };
    const { textW } = measureTextBox(ctx, tempAnn);
    ctx.restore();
    return Math.min(safeMax, Math.max(MIN_TEXT_BOX_WIDTH, Math.ceil(textW) + 14));
  }

  ctx.font = buildTextFont(style);
  const sample = text.length > 0 ? applyTextCase(text, style.textTransform) : 'Nhập văn bản...';
  let maxW = 0;
  for (const line of sample.split('\n')) {
    const w = ctx.measureText(line).width;
    if (w > maxW) maxW = w;
  }
  ctx.restore();

  // Generous 14px caret/kerning room so single-line DOM editor never clips or wraps prematurely
  return Math.min(safeMax, Math.max(MIN_TEXT_BOX_WIDTH, Math.ceil(maxW) + 14));
}

export function isHitResizeHandle(
  canvas: HTMLCanvasElement | null,
  pt: Point,
  t: TextAnnotation
): boolean {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return false;
  const invScale = getCanvasInvScale(canvas);
  const padX = 10 * invScale;
  const padY = 6 * invScale;
  const { textW, textH } = measureTextBox(ctx, t);
  const handleX = t.x + textW + padX;
  const handleY = t.y + textH + padY;
  return Math.hypot(pt.x - handleX, pt.y - handleY) <= 15 * invScale;
}

export function isHitTextRightResizeHandle(
  canvas: HTMLCanvasElement | null,
  pt: Point,
  t: TextAnnotation
): boolean {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return false;
  const invScale = getCanvasInvScale(canvas);
  const padX = 10 * invScale;
  const padY = 6 * invScale;
  const { textW, textH } = measureTextBox(ctx, t);
  const boxH = textH + padY * 2;
  const handleX = t.x + textW + padX;
  const handleY = t.y - padY + boxH / 2;
  // Avoid overlapping top-right close button and bottom-right corner knob on compact boxes
  const cornerClearance = 13 * invScale;
  if (Math.abs(pt.y - (t.y - padY)) <= cornerClearance) return false;
  if (Math.abs(pt.y - (t.y + textH + padY)) <= cornerClearance) return false;
  return (
    Math.abs(pt.x - handleX) <= 12 * invScale &&
    Math.abs(pt.y - handleY) <= Math.max(12 * invScale, Math.min(22 * invScale, boxH * 0.35))
  );
}

export function isHitTextCloseBtn(
  canvas: HTMLCanvasElement | null,
  pt: Point,
  t: TextAnnotation
): boolean {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return false;
  const invScale = getCanvasInvScale(canvas);
  const padX = 10 * invScale;
  const padY = 6 * invScale;
  const { textW } = measureTextBox(ctx, t);
  const closeX = t.x + textW + padX;
  const closeY = t.y - padY;
  return Math.hypot(pt.x - closeX, pt.y - closeY) <= 14 * invScale;
}

export function isHitTextMoveHandle(
  canvas: HTMLCanvasElement | null,
  pt: Point,
  t: TextAnnotation
): boolean {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return false;
  const invScale = getCanvasInvScale(canvas);
  const padX = 10 * invScale;
  const padY = 6 * invScale;
  const { textH } = measureTextBox(ctx, t);
  const boxX = t.x - padX;
  const boxY = t.y - padY;
  const boxH = textH + padY * 2;
  const handleCx = boxX - 10 * invScale;
  const handleCy = boxY + boxH / 2;
  return (
    Math.abs(pt.x - handleCx) <= 14 * invScale &&
    Math.abs(pt.y - handleCy) <= 20 * invScale
  );
}

export function getShapeVisualBounds(shape: ShapeAnnotation): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const rawX = Math.min(shape.startX, shape.endX);
  const rawY = Math.min(shape.startY, shape.endY);
  const rawW = Math.abs(shape.endX - shape.startX);
  const rawH = Math.abs(shape.endY - shape.startY);
  const halfStroke = (shape.strokeWidth || 0) / 2;

  if (shape.shapeVariant === 'star') {
    const cx = rawX + rawW / 2;
    const cy = rawY + rawH / 2;
    const outerR = Math.min(rawW, rawH) / 2;
    // Exact tight visual bounds of a 5-pointed star oriented with top vertex at -90°
    const halfW = outerR * Math.sin((2 * Math.PI) / 5); // outerR * 0.9511
    const topExtent = outerR;
    const bottomExtent = outerR * Math.cos(Math.PI / 5); // outerR * 0.8090
    return {
      x: cx - halfW - halfStroke,
      y: cy - topExtent - halfStroke,
      w: halfW * 2 + halfStroke * 2,
      h: topExtent + bottomExtent + halfStroke * 2,
    };
  }

  return {
    x: rawX - halfStroke,
    y: rawY - halfStroke,
    w: rawW + halfStroke * 2,
    h: rawH + halfStroke * 2,
  };
}

export function findAnnotationAt(
  canvas: HTMLCanvasElement | null,
  annotations: Annotation[],
  pt: Point
): Annotation | null {
  const invScale = getCanvasInvScale(canvas);
  const threshold = 12 * invScale;
  for (let i = annotations.length - 1; i >= 0; i--) {
    const a = annotations[i];
    if (a.type === 'pen' || a.type === 'highlighter') {
      const path = a as PathAnnotation;
      for (let j = 0; j < path.points.length - 1; j++) {
        if (distToSegment(pt, path.points[j], path.points[j + 1]) < threshold + a.strokeWidth) {
          return a;
        }
      }
    } else if (a.type === 'rect') {
      const bounds = getShapeVisualBounds(a as ShapeAnnotation);
      if (
        pt.x >= bounds.x - threshold &&
        pt.x <= bounds.x + bounds.w + threshold &&
        pt.y >= bounds.y - threshold &&
        pt.y <= bounds.y + bounds.h + threshold
      ) {
        return a;
      }
    } else if (a.type === 'arrow') {
      const shape = a as ShapeAnnotation;
      if (
        distToSegment(pt, { x: shape.startX, y: shape.startY }, { x: shape.endX, y: shape.endY }) <
        threshold + a.strokeWidth
      ) {
        return a;
      }
    } else if (a.type === 'text') {
      const t = a as TextAnnotation;
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        const { textW, textH } = measureTextBox(ctx, t);
        const pad = 8 * invScale;
        if (
          pt.x >= t.x - pad &&
          pt.x <= t.x + textW + pad &&
          pt.y >= t.y - pad &&
          pt.y <= t.y + textH + pad
        ) {
          return a;
        }
      }
    }
  }
  return null;
}

function computeCanvasBacking(
  naturalSize: { w: number; h: number },
  rotation: number
): {
  targetW: number;
  targetH: number;
  backingScale: number;
  backingW: number;
  backingH: number;
} {
  const isRotated90or270 = rotation === 90 || rotation === 270;
  const targetW = isRotated90or270 ? naturalSize.h : naturalSize.w;
  const targetH = isRotated90or270 ? naturalSize.w : naturalSize.h;

  // Render at Retina HiDPI backing resolution (capped at 3200px) so canvas text stays razor-sharp
  const rawDpr = typeof window !== 'undefined' ? Math.max(1, window.devicePixelRatio || 1) : 1;
  const maxSafeEdge = 3200;
  const maxScaleByEdge = Math.min(
    maxSafeEdge / Math.max(1, targetW),
    maxSafeEdge / Math.max(1, targetH)
  );
  const backingScale = Math.max(1, Math.min(2, rawDpr, maxScaleByEdge));
  const backingW = Math.round(targetW * backingScale);
  const backingH = Math.round(targetH * backingScale);
  return { targetW, targetH, backingScale, backingW, backingH };
}

function drawAnnotationAndSelection(
  ctx: CanvasRenderingContext2D,
  item: Annotation,
  selectedAnnotationId: string | null,
  invScale: number
): void {
  if (item.type === 'pen') {
    const path = item as PathAnnotation;
    if (path.points.length < 2) return;
    ctx.save();
    ctx.strokeStyle = path.color;
    ctx.lineWidth = path.strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(path.points[0].x, path.points[0].y);
    for (let i = 1; i < path.points.length; i++) {
      ctx.lineTo(path.points[i].x, path.points[i].y);
    }
    ctx.stroke();
    ctx.restore();
  } else if (item.type === 'highlighter') {
    const path = item as PathAnnotation;
    if (path.points.length < 2) return;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = hexToRgba(path.color, 0.45);
    ctx.lineWidth = Math.max(16, path.strokeWidth * 3);
    ctx.lineCap = 'square';
    ctx.lineJoin = 'bevel';
    ctx.beginPath();
    ctx.moveTo(path.points[0].x, path.points[0].y);
    for (let i = 1; i < path.points.length; i++) {
      ctx.lineTo(path.points[i].x, path.points[i].y);
    }
    ctx.stroke();
    ctx.restore();
  } else if (item.type === 'rect') {
    const shape = item as ShapeAnnotation;
    ctx.save();
    ctx.strokeStyle = shape.color;
    ctx.lineWidth = shape.strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const x = Math.min(shape.startX, shape.endX);
    const y = Math.min(shape.startY, shape.endY);
    const w = Math.abs(shape.endX - shape.startX);
    const h = Math.abs(shape.endY - shape.startY);
    const variant = shape.shapeVariant || 'rect';

    ctx.beginPath();
    if (variant === 'roundRect') {
      ctx.roundRect(x, y, w, h, Math.min(16, w / 4, h / 4));
    } else if (variant === 'circle' || variant === 'ellipse') {
      ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
    } else if (variant === 'triangle') {
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
    } else if (variant === 'star') {
      const cx = x + w / 2;
      const cy = y + h / 2;
      const outerR = Math.min(w, h) / 2;
      const innerR = outerR * 0.42;
      const points = 5;
      for (let pIdx = 0; pIdx < points * 2; pIdx++) {
        const r = pIdx % 2 === 0 ? outerR : innerR;
        const angle = (pIdx * Math.PI) / points - Math.PI / 2;
        const px = cx + r * Math.cos(angle);
        const py = cy + r * Math.sin(angle);
        if (pIdx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else {
      ctx.rect(x, y, w, h);
    }
    ctx.stroke();
    ctx.restore();
  } else if (item.type === 'arrow') {
    const shape = item as ShapeAnnotation;
    const dx = shape.endX - shape.startX;
    const dy = shape.endY - shape.startY;
    const len = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const headLength = getArrowheadLength(shape.strokeWidth);
    // Retract shaft inside the arrowhead base so the rounded stroke cap never pokes past the sharp tip
    const shaftRetract = Math.min(len, headLength * 0.72);
    const shaftEndX = shape.endX - shaftRetract * Math.cos(angle);
    const shaftEndY = shape.endY - shaftRetract * Math.sin(angle);
    ctx.save();
    ctx.strokeStyle = shape.color;
    ctx.lineWidth = shape.strokeWidth;
    ctx.lineCap = 'round';
    if (len > headLength * 0.55) {
      ctx.beginPath();
      ctx.moveTo(shape.startX, shape.startY);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.stroke();
    }
    drawArrowhead(ctx, shape.startX, shape.startY, shape.endX, shape.endY, shape.strokeWidth);
    ctx.restore();
  } else if (item.type === 'text') {
    const textItem = item as TextAnnotation;
    if (!textItem.text.trim()) return;

    ctx.save();
    const { textW: boxW, richLines } = measureTextBox(ctx, textItem);
    const align = textItem.textAlign || 'left';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const eff = textItem.effects;
    if (eff?.blurEnabled && (eff.blurRadius || 0) > 0) {
      ctx.filter = `blur(${eff.blurRadius}px)`;
    } else {
      ctx.filter = 'none';
    }

    if (eff?.shadowEnabled) {
      const angleRad = ((eff.shadowAngle || 45) * Math.PI) / 180;
      const dist = eff.shadowOffset || 2;
      ctx.shadowColor = eff.shadowColor || 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = eff.shadowBlur ?? 4;
      ctx.shadowOffsetX = Math.round(dist * Math.cos(angleRad));
      ctx.shadowOffsetY = Math.round(dist * Math.sin(angleRad));
    } else {
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }

    const hasStroke = Boolean(eff?.strokeEnabled && (eff.strokeWidth || 0) > 0);

    let cursorY = textItem.y;
    for (const rl of richLines) {
      const lineCenterY = cursorY + rl.lineHeight / 2;
      const lineStartX =
        align === 'center'
          ? textItem.x + (boxW - rl.width) / 2
          : align === 'right'
          ? textItem.x + boxW - rl.width
          : textItem.x;

      let cursorX = lineStartX;
      for (const seg of rl.segments) {
        ctx.font = buildTextFont(seg);

        if (hasStroke) {
          ctx.strokeStyle = eff!.strokeColor || '#000000';
          ctx.lineWidth = (eff!.strokeWidth || 2) * 2;
          ctx.lineJoin = 'round';
          ctx.miterLimit = 2;
          ctx.strokeText(seg.text, cursorX, lineCenterY);
        }

        ctx.fillStyle = seg.color;
        ctx.fillText(seg.text, cursorX, lineCenterY);

        // Draw per-segment Underline and/or Strikethrough decorations
        if (seg.isUnderline || seg.isStrikethrough) {
          const decLineW = Math.max(1.2, seg.fontSize * 0.065);
          ctx.save();
          ctx.strokeStyle = seg.color;
          ctx.lineWidth = decLineW;
          ctx.lineCap = 'round';
          if (seg.isUnderline) {
            const uY = lineCenterY + seg.fontSize * 0.44;
            ctx.beginPath();
            ctx.moveTo(cursorX, uY);
            ctx.lineTo(cursorX + seg.width, uY);
            ctx.stroke();
          }
          if (seg.isStrikethrough) {
            const sY = lineCenterY + seg.fontSize * 0.03;
            ctx.beginPath();
            ctx.moveTo(cursorX, sY);
            ctx.lineTo(cursorX + seg.width, sY);
            ctx.stroke();
          }
          ctx.restore();
        }

        cursorX += seg.width;
      }

      cursorY += rl.lineHeight;
    }
    ctx.restore();
  }

  if (selectedAnnotationId === item.id) {
    ctx.save();
    const pad = 6 * invScale;
    ctx.strokeStyle = '#007AFF';
    ctx.lineWidth = 1.5 * invScale;

    if (item.type === 'rect') {
      ctx.setLineDash([5 * invScale, 5 * invScale]);
      const bounds = getShapeVisualBounds(item as ShapeAnnotation);
      ctx.beginPath();
      ctx.roundRect(
        bounds.x - pad,
        bounds.y - pad,
        bounds.w + pad * 2,
        bounds.h + pad * 2,
        6 * invScale
      );
      ctx.stroke();
    } else if (item.type === 'text') {
      const t = item as TextAnnotation;
      const { textW, textH } = measureTextBox(ctx, t);
      const padX = 10 * invScale;
      const padY = 6 * invScale;
      const boxX = t.x - padX;
      const boxY = t.y - padY;
      const boxW = textW + padX * 2;
      const boxH = textH + padY * 2;
      const radius = 8 * invScale;

      // 100% transparent interior - subtle white contrast halo + crisp Apple Blue border
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 3 * invScale;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, radius);
      ctx.stroke();

      ctx.strokeStyle = '#007AFF';
      ctx.lineWidth = 1.5 * invScale;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, radius);
      ctx.stroke();

      // Sleek LEFT-side Apple vertical move grip pill (12×24px with 6-dot grip)
      const gripW = 12 * invScale;
      const gripH = 24 * invScale;
      const gripX = boxX - gripW - 4 * invScale;
      const gripY = boxY + boxH / 2 - gripH / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx.shadowBlur = 6 * invScale;
      ctx.shadowOffsetY = 2 * invScale;
      ctx.fillStyle = 'rgba(22, 22, 27, 0.90)';
      ctx.beginPath();
      ctx.roundRect(gripX, gripY, gripW, gripH, 6 * invScale);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1 * invScale;
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      const dotR = 1.05 * invScale;
      const colOffsets = [-2 * invScale, 2 * invScale];
      const rowOffsets = [-4.5 * invScale, 0, 4.5 * invScale];
      for (const ox of colOffsets) {
        for (const oy of rowOffsets) {
          ctx.beginPath();
          ctx.arc(gripX + gripW / 2 + ox, gripY + gripH / 2 + oy, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Right-edge vertical pill handle for horizontal width/wrap adjustment (shown when box has clearance)
      const pillH = Math.min(16 * invScale, Math.max(0, boxH - 28 * invScale));
      if (pillH >= 8 * invScale) {
        const pillW = 4.5 * invScale;
        const pillX = boxX + boxW - pillW / 2;
        const pillY = boxY + boxH / 2 - pillH / 2;
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.2)';
        ctx.shadowBlur = 4 * invScale;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, 3 * invScale);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = '#007AFF';
        ctx.lineWidth = 1.5 * invScale;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, 3 * invScale);
        ctx.stroke();
      }

      // Top-right quick-delete × button (18px dark Apple glass circle - shown in Canvas Selected Mode)
      const closeX = boxX + boxW;
      const closeY = boxY;
      const closeRadius = 9 * invScale;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx.shadowBlur = 6 * invScale;
      ctx.shadowOffsetY = 2 * invScale;
      ctx.fillStyle = 'rgba(22, 22, 27, 0.90)';
      ctx.beginPath();
      ctx.arc(closeX, closeY, closeRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 1.1 * invScale;
      ctx.stroke();

      const crossHalf = 2.9 * invScale;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.lineWidth = 1.55 * invScale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(closeX - crossHalf, closeY - crossHalf);
      ctx.lineTo(closeX + crossHalf, closeY + crossHalf);
      ctx.moveTo(closeX + crossHalf, closeY - crossHalf);
      ctx.lineTo(closeX - crossHalf, closeY + crossHalf);
      ctx.stroke();

      // Bottom-right circular scale handle (11px crisp white circle with #007AFF border)
      const handleRadius = 5.5 * invScale;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.24)';
      ctx.shadowBlur = 5 * invScale;
      ctx.shadowOffsetY = 1.5 * invScale;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(boxX + boxW, boxY + boxH, handleRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = '#007AFF';
      ctx.lineWidth = 2 * invScale;
      ctx.beginPath();
      ctx.arc(boxX + boxW, boxY + boxH, handleRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function renderDragBackdropCanvas(params: {
  backdropCanvas: HTMLCanvasElement;
  img: HTMLImageElement;
  naturalSize: { w: number; h: number };
  rotation: number;
  annotations: Annotation[];
  hiddenAnnotationId: string | null;
}): { backingScale: number; logicalW: number; logicalH: number } {
  const { backdropCanvas, img, naturalSize, rotation, annotations, hiddenAnnotationId } = params;
  const { targetW, targetH, backingScale, backingW, backingH } = computeCanvasBacking(
    naturalSize,
    rotation
  );

  if (backdropCanvas.width !== backingW || backdropCanvas.height !== backingH) {
    backdropCanvas.width = backingW;
    backdropCanvas.height = backingH;
  }

  const ctx = backdropCanvas.getContext('2d');
  if (!ctx) return { backingScale, logicalW: targetW, logicalH: targetH };

  ctx.setTransform(backingScale, 0, 0, backingScale, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, targetW, targetH);

  ctx.save();
  ctx.translate(targetW / 2, targetH / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -naturalSize.w / 2, -naturalSize.h / 2, naturalSize.w, naturalSize.h);
  ctx.restore();

  const baseToDraw = hiddenAnnotationId
    ? annotations.filter((a) => a.id !== hiddenAnnotationId)
    : annotations;
  for (const item of baseToDraw) {
    drawAnnotationAndSelection(ctx, item, null, 1);
  }

  return { backingScale, logicalW: targetW, logicalH: targetH };
}

export function renderFastDragFrame(params: {
  canvas: HTMLCanvasElement;
  backdropCanvas: HTMLCanvasElement;
  backingScale: number;
  invScale: number;
  activeAnnotation: Annotation;
  selectedAnnotationId: string | null;
}): void {
  const { canvas, backdropCanvas, backingScale, invScale, activeAnnotation, selectedAnnotationId } =
    params;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // 1:1 GPU-accelerated pixel blit from cached static scene (no image resampling, no other annotations)
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(backdropCanvas, 0, 0);

  // Draw ONLY the moving/resizing annotation + its selection frame
  ctx.setTransform(backingScale, 0, 0, backingScale, 0, 0);
  drawAnnotationAndSelection(ctx, activeAnnotation, selectedAnnotationId, invScale);
}

export function renderEditorCanvas(params: {
  canvas: HTMLCanvasElement;
  img: HTMLImageElement;
  naturalSize: { w: number; h: number };
  rotation: number;
  annotations: Annotation[];
  selectedAnnotationId: string | null;
  hiddenAnnotationId?: string | null;
  extraAnnotation?: Annotation | null;
}): void {
  const {
    canvas,
    img,
    naturalSize,
    rotation,
    annotations,
    selectedAnnotationId,
    hiddenAnnotationId,
    extraAnnotation,
  } = params;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { targetW, targetH, backingScale, backingW, backingH } = computeCanvasBacking(
    naturalSize,
    rotation
  );

  canvas.dataset.logicalW = String(targetW);
  canvas.dataset.logicalH = String(targetH);

  if (canvas.width !== backingW || canvas.height !== backingH) {
    canvas.width = backingW;
    canvas.height = backingH;
  }

  ctx.setTransform(backingScale, 0, 0, backingScale, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, targetW, targetH);

  ctx.save();
  ctx.translate(targetW / 2, targetH / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -naturalSize.w / 2, -naturalSize.h / 2, naturalSize.w, naturalSize.h);
  ctx.restore();

  const invScale = getCanvasInvScale(canvas);
  // Filter hiddenAnnotationId ONLY from committed annotations - never hide extraAnnotation (live drag/resize preview!)
  const baseToDraw = hiddenAnnotationId
    ? annotations.filter((a) => a.id !== hiddenAnnotationId)
    : annotations;
  const allToDraw = extraAnnotation ? [...baseToDraw, extraAnnotation] : baseToDraw;

  for (const item of allToDraw) {
    drawAnnotationAndSelection(ctx, item, selectedAnnotationId, invScale);
  }
}
