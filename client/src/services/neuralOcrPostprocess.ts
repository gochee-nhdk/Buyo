/**
 * Pure, deterministic post-processing utilities for Buyo's local Neural OCR pipeline
 * (PP-OCRv5 DBNet text detection + SVTR/CRNN CTC recognition + frozen-bbox AI polish).
 *
 * Kept strictly free of DOM/Worker globals so every mathematical step is 100% unit-testable.
 */
import type { LiveTextBBox, LiveTextLine, LiveTextResult, LiveTextWord } from './liveTextService';

export const DBNET_DET_MAX_SIDE = 1440;
export const DBNET_DET_MAX_SIDE_WIDE = 1920;
export const DBNET_THRESH = 0.24;
export const DBNET_BOX_THRESH = 0.45;
export const DBNET_UNCLIP_RATIO = 1.55;
export const DBNET_MIN_BOX_SIZE_PX = 2;
export const DBNET_MAX_CANDIDATES = 600;

export const REC_IMG_HEIGHT = 48;
export const REC_MAX_WIDTH = 960;
export const REC_BATCH_SIZE = 16;
export const WASM_MAGIC_BYTES = [0x00, 0x61, 0x73, 0x6d] as const;

export interface DetResizeSpec {
  resizedW: number;
  resizedH: number;
  paddedW: number;
  paddedH: number;
  scaleX: number;
  scaleY: number;
}

export interface DetectedBox {
  bbox: LiveTextBBox;
  score: number;
  pixelBox: { x0: number; y0: number; x1: number; y1: number };
}

export interface CtcTokenSpan {
  text: string;
  startStep: number;
  endStep: number;
  confidence: number;
}

export interface CtcDecodeResult {
  text: string;
  confidence: number;
  seqLen: number;
  tokens: CtcTokenSpan[];
}

const LATIN_WORD_REGEX = /\p{L}{2,}/u;
const ALNUM_CHAR_REGEX = /[\p{L}\p{N}]/u;
const URL_ONLY_REGEX = /^https?:\/\/\S+$/i;
const EMAIL_ONLY_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates that a binary payload begins with the WebAssembly magic header (`\0asm`).
 * Prevents HTML 404/fallback responses from reaching ONNX Runtime session creation.
 */
export function hasValidWasmMagicHeader(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 4) return false;
  return (
    bytes[0] === WASM_MAGIC_BYTES[0] &&
    bytes[1] === WASM_MAGIC_BYTES[1] &&
    bytes[2] === WASM_MAGIC_BYTES[2] &&
    bytes[3] === WASM_MAGIC_BYTES[3]
  );
}

/** A model claiming Vietnamese must have the complete alphabet and all
 * precomposed tone/shape combinations, or all combining marks plus bases. */
export function supportsVietnameseOcrAlphabet(dict: readonly string[]): boolean {
  const alphabet = new Set(dict);
  const required = 'aàáảãạăằắẳẵặâầấẩẫậeèéẻẽẹêềếểễệiìíỉĩịoòóỏõọôồốổỗộơờớởỡợuùúủũụưừứửữựyỳýỷỹỵđ';
  const allPrecomposed = Array.from(required).every(char => alphabet.has(char) && alphabet.has(char.toLocaleUpperCase('vi')));
  if (allPrecomposed) return true;
  const decomposed = Array.from(required.normalize('NFD'));
  return [...decomposed, ...Array.from(required.toLocaleUpperCase('vi').normalize('NFD'))].every(char => alphabet.has(char));
}

/**
 * Adaptive confidence gate for Neural OCR lines.
 * Preserves short Vietnamese/numeric tokens (phone numbers, PO codes, clock times like
 * `03:36 AM`, colored UI buttons like `+ Thêm Tài khoản`) while still rejecting noise.
 */
export function shouldAcceptNeuralLine(text: string, confidence: number): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  const conf = Number.isFinite(confidence) ? confidence : 0;
  if (!ALNUM_CHAR_REGEX.test(trimmed)) {
    return conf >= 55;
  }
  if (trimmed.length <= 20) {
    return conf >= 14;
  }
  return conf >= 24;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * Raises effective DBNet detection resolution for high-res desktop screenshots
 * so small UI labels, badges, and taskbar timestamps stay above `minBoxPx`.
 */
export function computeAdaptiveDetMaxSide(srcWidth: number, srcHeight: number): number {
  const longest = Math.max(Math.round(srcWidth || 0), Math.round(srcHeight || 0));
  if (longest >= 1600) {
    return Math.min(DBNET_DET_MAX_SIDE_WIDE, longest);
  }
  return DBNET_DET_MAX_SIDE;
}

/**
 * Computes aspect-ratio-preserving DBNet resize dimensions padded to multiples of 32.
 */
export function computeDetResizeDimensions(
  srcWidth: number,
  srcHeight: number,
  maxSide: number = DBNET_DET_MAX_SIDE
): DetResizeSpec {
  const safeW = Math.max(1, Math.round(srcWidth));
  const safeH = Math.max(1, Math.round(srcHeight));
  const longest = Math.max(safeW, safeH);
  const ratio = longest > maxSide ? maxSide / longest : 1;

  const resizedW = Math.max(32, Math.round(safeW * ratio));
  const resizedH = Math.max(32, Math.round(safeH * ratio));
  const paddedW = Math.max(32, Math.ceil(resizedW / 32) * 32);
  const paddedH = Math.max(32, Math.ceil(resizedH / 32) * 32);

  return {
    resizedW,
    resizedH,
    paddedW,
    paddedH,
    scaleX: safeW / resizedW,
    scaleY: safeH / resizedH,
  };
}

/**
 * Extracts tight, unclipped, 1px-accurate axis-aligned text boxes from a DBNet probability map.
 *
 * Uses iterative 4-connected component labeling (zero recursion stack risk) followed by
 * DBNet's standard unclipping formula `distance = (area * unclipRatio) / perimeter`
 * tuned (`unclipRatio = 1.55`) so Vietnamese diacritics (`ệ, ấ, ộ, Đ`) are never clipped
 * while adjacent buttons/pills remain cleanly separated.
 */
export function extractDbNetBoxes(
  probMap: Float32Array,
  mapW: number,
  mapH: number,
  origW: number,
  origH: number,
  resizedW: number,
  resizedH: number,
  options?: {
    paddedW?: number;
    paddedH?: number;
    thresh?: number;
    boxThresh?: number;
    unclipRatio?: number;
    minBoxPx?: number;
    maxCandidates?: number;
  }
): DetectedBox[] {
  if (mapW <= 0 || mapH <= 0 || origW <= 0 || origH <= 0 || resizedW <= 0 || resizedH <= 0) {
    return [];
  }
  const totalPixels = mapW * mapH;
  if (probMap.length < totalPixels) return [];

  const thresh = options?.thresh ?? DBNET_THRESH;
  const boxThresh = options?.boxThresh ?? DBNET_BOX_THRESH;
  const unclipRatio = options?.unclipRatio ?? DBNET_UNCLIP_RATIO;
  const minBoxPx = options?.minBoxPx ?? DBNET_MIN_BOX_SIZE_PX;
  const maxCandidates = options?.maxCandidates ?? DBNET_MAX_CANDIDATES;
  const paddedW = options?.paddedW && options.paddedW > 0 ? options.paddedW : mapW;
  const paddedH = options?.paddedH && options.paddedH > 0 ? options.paddedH : mapH;

  const visited = new Uint8Array(totalPixels);
  const stack = new Int32Array(Math.min(totalPixels, 65536));
  const rawBoxes: DetectedBox[] = [];

  const mapToPaddedX = paddedW / mapW;
  const mapToPaddedY = paddedH / mapH;
  const scaleToOrigX = origW / resizedW;
  const scaleToOrigY = origH / resizedH;
  const validMapW = Math.min(mapW, Math.ceil(resizedW / mapToPaddedX));
  const validMapH = Math.min(mapH, Math.ceil(resizedH / mapToPaddedY));

  for (let y = 0; y < validMapH; y++) {
    const rowOffset = y * mapW;
    for (let x = 0; x < validMapW; x++) {
      const idx = rowOffset + x;
      if (visited[idx] || probMap[idx] < thresh) continue;

      let stackTop = 0;
      stack[stackTop++] = idx;
      visited[idx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;
      let probSum = 0;

      while (stackTop > 0) {
        const curr = stack[--stackTop];
        const cy = Math.floor(curr / mapW);
        const cx = curr - cy * mapW;

        count++;
        probSum += probMap[curr];

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        // 4-connected neighbors
        if (cx + 1 < validMapW) {
          const n = curr + 1;
          if (!visited[n] && probMap[n] >= thresh) {
            visited[n] = 1;
            if (stackTop < stack.length) stack[stackTop++] = n;
          }
        }
        if (cx - 1 >= 0) {
          const n = curr - 1;
          if (!visited[n] && probMap[n] >= thresh) {
            visited[n] = 1;
            if (stackTop < stack.length) stack[stackTop++] = n;
          }
        }
        if (cy + 1 < validMapH) {
          const n = curr + mapW;
          if (!visited[n] && probMap[n] >= thresh) {
            visited[n] = 1;
            if (stackTop < stack.length) stack[stackTop++] = n;
          }
        }
        if (cy - 1 >= 0) {
          const n = curr - mapW;
          if (!visited[n] && probMap[n] >= thresh) {
            visited[n] = 1;
            if (stackTop < stack.length) stack[stackTop++] = n;
          }
        }
      }

      if (count < 3) continue;

      const boxW = maxX - minX + 1;
      const boxH = maxY - minY + 1;
      const isSmallHorizontalStrip = boxH >= 1 && boxW >= 5 && count >= 5;
      if (Math.min(boxW, boxH) < minBoxPx && !isSmallHorizontalStrip) continue;

      const meanScore = probSum / count;
      if (meanScore < boxThresh) continue;

      // Map component bounds from probability map space into padded pixel space first
      // (eliminates progressive right/bottom drift whenever mapW !== paddedW or mapH !== paddedH).
      const padX0 = minX * mapToPaddedX;
      const padY0 = minY * mapToPaddedY;
      const padX1 = (maxX + 1) * mapToPaddedX;
      const padY1 = (maxY + 1) * mapToPaddedY;
      const padBoxW = Math.max(1, padX1 - padX0);
      const padBoxH = Math.max(1, padY1 - padY0);

      // DBNet standard unclipping: distance = (area * unclipRatio) / perimeter
      // Tightly clamp horizontal expansion so adjacent icons (copy/Zalo buttons) are never swallowed,
      // while preserving vertical breathing room for Vietnamese diacritics (ệ, ấ, ộ, Đ).
      const rectArea = padBoxW * padBoxH;
      const perimeter = 2 * (padBoxW + padBoxH);
      const baseExpand = (rectArea * unclipRatio) / Math.max(1, perimeter);
      const expandY = Math.min(Math.max(1.5, baseExpand * 0.42), padBoxH * 0.62);
      const expandX = Math.min(Math.max(1.2, baseExpand * 0.22), Math.min(padBoxH * 0.32, 4.5));

      const clampedX0 = Math.max(0, Math.min(resizedW, padX0 - expandX));
      const clampedY0 = Math.max(0, Math.min(resizedH, padY0 - expandY));
      const clampedX1 = Math.max(0, Math.min(resizedW, padX1 + expandX));
      const clampedY1 = Math.max(0, Math.min(resizedH, padY1 + expandY));

      const px0 = Math.max(0, Math.floor(clampedX0 * scaleToOrigX));
      const py0 = Math.max(0, Math.floor(clampedY0 * scaleToOrigY));
      const px1 = Math.min(origW, Math.ceil(clampedX1 * scaleToOrigX));
      const py1 = Math.min(origH, Math.ceil(clampedY1 * scaleToOrigY));

      if (px1 - px0 < 3 || py1 - py0 < 4) continue;

      rawBoxes.push({
        score: meanScore,
        pixelBox: { x0: px0, y0: py0, x1: px1, y1: py1 },
        bbox: {
          x0: clamp01(px0 / origW),
          y0: clamp01(py0 / origH),
          x1: clamp01(px1 / origW),
          y1: clamp01(py1 / origH),
        },
      });

      if (rawBoxes.length >= maxCandidates) break;
    }
    if (rawBoxes.length >= maxCandidates) break;
  }

  // Non-maximum suppression for heavy duplicates (IoU >= 0.72)
  rawBoxes.sort((a, b) => b.score - a.score);
  const kept: DetectedBox[] = [];
  for (const cand of rawBoxes) {
    const cArea = Math.max(1e-6, (cand.bbox.x1 - cand.bbox.x0) * (cand.bbox.y1 - cand.bbox.y0));
    const isDup = kept.some((existing) => {
      const ix = Math.max(0, Math.min(cand.bbox.x1, existing.bbox.x1) - Math.max(cand.bbox.x0, existing.bbox.x0));
      const iy = Math.max(0, Math.min(cand.bbox.y1, existing.bbox.y1) - Math.max(cand.bbox.y0, existing.bbox.y0));
      const inter = ix * iy;
      if (inter <= 0) return false;
      const eArea = Math.max(1e-6, (existing.bbox.x1 - existing.bbox.x0) * (existing.bbox.y1 - existing.bbox.y0));
      const union = cArea + eArea - inter;
      return union > 0 && inter / union >= 0.72;
    });
    if (!isDup) kept.push(cand);
  }

  // Sort in natural reading order (top-to-bottom, then left-to-right on same visual row)
  return sortDetectedBoxesReadingOrder(kept);
}

/**
 * Sorts detected boxes in natural reading order (top-to-bottom, then left-to-right on same visual row).
 */
export function sortDetectedBoxesReadingOrder(boxes: readonly DetectedBox[]): DetectedBox[] {
  return [...boxes].sort((a, b) => {
    const aMidY = (a.bbox.y0 + a.bbox.y1) / 2;
    const bMidY = (b.bbox.y0 + b.bbox.y1) / 2;
    const avgH = Math.max(0.004, ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2);
    if (Math.abs(aMidY - bMidY) > avgH * 0.55) {
      return aMidY - bMidY;
    }
    return a.bbox.x0 - b.bbox.x0;
  });
}

/**
 * Computes Intersection-over-Union (IoU) between two normalized LiveTextBBox rectangles.
 */
export function computeBBoxIoU(a: LiveTextBBox, b: LiveTextBBox): number {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = ix * iy;
  if (inter <= 0) return 0;
  const aArea = Math.max(1e-6, (a.x1 - a.x0) * (a.y1 - a.y0));
  const bArea = Math.max(1e-6, (b.x1 - b.x0) * (b.y1 - b.y0));
  const union = aArea + bArea - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Builds an inverted + contrast-boosted CHW Float32 tensor from the detection RGBA buffer.
 * Turns white-on-blue UI buttons ("+ Thêm Tài khoản", "Ghi chú") and dark-mode taskbar text
 * ("04:29 AM", "26-Dec-26") into high-contrast dark-on-light strokes for secondary DBNet recall.
 */
export function buildInvertedDetTensorData(
  rgba: Uint8ClampedArray,
  hw: number,
  mean: readonly [number, number, number] = [0.485, 0.456, 0.406],
  std: readonly [number, number, number] = [0.229, 0.224, 0.225],
  contrastGain: number = 1.18
): Float32Array {
  const tensorData = new Float32Array(3 * hw);
  const clampByte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

  for (let i = 0; i < hw; i++) {
    const p = i * 4;
    const invR = clampByte((255 - rgba[p] - 128) * contrastGain + 128);
    const invG = clampByte((255 - rgba[p + 1] - 128) * contrastGain + 128);
    const invB = clampByte((255 - rgba[p + 2] - 128) * contrastGain + 128);

    tensorData[i] = (invR / 255 - mean[0]) / std[0];
    tensorData[hw + i] = (invG / 255 - mean[1]) / std[1];
    tensorData[2 * hw + i] = (invB / 255 - mean[2]) / std[2];
  }

  return tensorData;
}

/**
 * Merges secondary dual-polarity (inverted/contrast-boosted) DBNet boxes into the primary pass.
 * Keeps all primary detections and appends only non-overlapping secondary boxes (IoU < iouThreshold
 * and not largely contained inside an existing primary box), eliminating duplicates before CTC.
 */
export function mergeDualPolarityBoxes(
  primaryBoxes: readonly DetectedBox[],
  secondaryBoxes: readonly DetectedBox[],
  iouThreshold: number = 0.35
): DetectedBox[] {
  if (secondaryBoxes.length === 0) {
    return sortDetectedBoxesReadingOrder(primaryBoxes);
  }
  const merged: DetectedBox[] = [...primaryBoxes];
  for (const cand of secondaryBoxes) {
    const cArea = Math.max(1e-6, (cand.bbox.x1 - cand.bbox.x0) * (cand.bbox.y1 - cand.bbox.y0));
    const overlapsExisting = merged.some((existing) => {
      if (computeBBoxIoU(cand.bbox, existing.bbox) >= iouThreshold) return true;
      const ix = Math.max(0, Math.min(cand.bbox.x1, existing.bbox.x1) - Math.max(cand.bbox.x0, existing.bbox.x0));
      const iy = Math.max(0, Math.min(cand.bbox.y1, existing.bbox.y1) - Math.max(cand.bbox.y0, existing.bbox.y0));
      const inter = ix * iy;
      return inter / cArea >= 0.65;
    });
    if (!overlapsExisting) {
      merged.push(cand);
    }
  }
  return sortDetectedBoxesReadingOrder(merged);
}

function medianByte(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

/**
 * Pixel-exact glyph-ink snapping for DBNet boxes on the detection RGBA buffer.
 * - Estimates local background RGB from the box perimeter (works for dark-on-light,
 *   white-on-blue buttons, and light-on-dark taskbars).
 * - Trims horizontal unclipping spillover and rejects tiny detached icon blobs
 *   separated by a wide empty gap at the box edges (e.g., copy/Zalo icons beside phone numbers).
 * - Micro-expands into contiguous ink if the first/last glyph (e.g., "Tìm") touches the edge.
 * - Never destructively shrinks low-contrast or multi-word boxes.
 */
export function snapDbNetBoxToGlyphInk(
  rgba: Uint8ClampedArray,
  strideW: number,
  resizedW: number,
  resizedH: number,
  bbox: LiveTextBBox
): LiveTextBBox {
  if (resizedW <= 0 || resizedH <= 0 || strideW < resizedW || rgba.length < strideW * resizedH * 4) {
    return bbox;
  }

  const rawX0 = Math.max(0, Math.min(resizedW - 1, Math.floor(bbox.x0 * resizedW)));
  const rawY0 = Math.max(0, Math.min(resizedH - 1, Math.floor(bbox.y0 * resizedH)));
  const rawX1 = Math.max(rawX0 + 1, Math.min(resizedW - 1, Math.ceil(bbox.x1 * resizedW)));
  const rawY1 = Math.max(rawY0 + 1, Math.min(resizedH - 1, Math.ceil(bbox.y1 * resizedH)));

  const bw = rawX1 - rawX0 + 1;
  const bh = rawY1 - rawY0 + 1;
  if (bw < 4 || bh < 3) return bbox;

  // 1. Estimate local background color robustly from top & bottom perimeters.
  //    If top and bottom disagree sharply (e.g., header border or divider right above the box),
  //    choose whichever candidate matches the majority of interior pixels (text ink < 40%).
  const topRs: number[] = [];
  const topGs: number[] = [];
  const topBs: number[] = [];
  const botRs: number[] = [];
  const botGs: number[] = [];
  const botBs: number[] = [];
  const sampleStep = Math.max(1, Math.floor(bw / 24));
  const topY = Math.max(0, rawY0 - 1);
  const botY = Math.min(resizedH - 1, rawY1 + 1);

  for (let x = rawX0; x <= rawX1; x += sampleStep) {
    const pTop = (topY * strideW + x) * 4;
    topRs.push(rgba[pTop]);
    topGs.push(rgba[pTop + 1]);
    topBs.push(rgba[pTop + 2]);

    const pBot = (botY * strideW + x) * 4;
    botRs.push(rgba[pBot]);
    botGs.push(rgba[pBot + 1]);
    botBs.push(rgba[pBot + 2]);
  }

  const topBgR = medianByte(topRs);
  const topBgG = medianByte(topGs);
  const topBgB = medianByte(topBs);
  const botBgR = medianByte(botRs);
  const botBgG = medianByte(botGs);
  const botBgB = medianByte(botBs);

  const edgeDelta = Math.max(
    Math.abs(topBgR - botBgR),
    Math.abs(topBgG - botBgG),
    Math.abs(topBgB - botBgB)
  );

  let bgR: number;
  let bgG: number;
  let bgB: number;

  if (edgeDelta > 30) {
    let topMatches = 0;
    let botMatches = 0;
    const yStep = Math.max(1, Math.floor(bh / 8));
    for (let y = rawY0; y <= rawY1; y += yStep) {
      for (let x = rawX0; x <= rawX1; x += sampleStep) {
        const p = (y * strideW + x) * 4;
        const dTop = Math.max(
          Math.abs(rgba[p] - topBgR),
          Math.abs(rgba[p + 1] - topBgG),
          Math.abs(rgba[p + 2] - topBgB)
        );
        const dBot = Math.max(
          Math.abs(rgba[p] - botBgR),
          Math.abs(rgba[p + 1] - botBgG),
          Math.abs(rgba[p + 2] - botBgB)
        );
        if (dTop <= dBot) topMatches++;
        else botMatches++;
      }
    }
    if (topMatches >= botMatches) {
      bgR = topBgR; bgG = topBgG; bgB = topBgB;
    } else {
      bgR = botBgR; bgG = botBgG; bgB = botBgB;
    }
  } else {
    bgR = medianByte([...topRs, ...botRs]);
    bgG = medianByte([...topGs, ...botGs]);
    bgB = medianByte([...topBs, ...botBs]);
  }

  const pixelDiff = (x: number, y: number): number => {
    const p = (y * strideW + x) * 4;
    const dr = Math.abs(rgba[p] - bgR);
    const dg = Math.abs(rgba[p + 1] - bgG);
    const db = Math.abs(rgba[p + 2] - bgB);
    return Math.max(dr, dg, db);
  };

  // 2. Measure peak ink contrast inside the box (skip low-contrast surfaces safely)
  let maxContrast = 0;
  for (let y = rawY0; y <= rawY1; y++) {
    for (let x = rawX0; x <= rawX1; x++) {
      const d = pixelDiff(x, y);
      if (d > maxContrast) maxContrast = d;
    }
  }
  if (maxContrast < 22) return bbox;

  const inkThresh = Math.max(20, Math.round(maxContrast * 0.3));

  // 3. Column & row ink profiles
  const colInk = new Uint16Array(bw);
  const rowInk = new Uint16Array(bh);
  for (let y = rawY0; y <= rawY1; y++) {
    let rCount = 0;
    for (let x = rawX0; x <= rawX1; x++) {
      if (pixelDiff(x, y) >= inkThresh) {
        colInk[x - rawX0]++;
        rCount++;
      }
    }
    rowInk[y - rawY0] = rCount;
  }

  // Ignore solid single-edge horizontal divider lines (e.g., card/header border at top or bottom edge)
  const dividerMinW = Math.max(4, Math.floor(bw * 0.85));
  const emptyMaxW = Math.floor(bw * 0.12);
  if (bh >= 5) {
    if (rowInk[0] >= dividerMinW && rowInk[1] <= emptyMaxW) rowInk[0] = 0;
    if (rowInk[bh - 1] >= dividerMinW && rowInk[bh - 2] <= emptyMaxW) rowInk[bh - 1] = 0;
  }

  let left = 0;
  while (left < bw && colInk[left] === 0) left++;
  let right = bw - 1;
  while (right > left && colInk[right] === 0) right--;
  if (left >= right) return bbox;

  // 4. Reject small detached trailing icon blob separated by a wide empty gap
  //    (e.g., copy/Zalo action icon next to a phone number or label)
  const iconGapMin = Math.max(4, Math.round(bh * 0.55));
  const maxTrailingIconW = Math.max(6, Math.round(bh * 1.15));
  if (right - left > iconGapMin + 8) {
    const runEnd = right;
    let runStart = right;
    while (runStart > left && colInk[runStart - 1] > 0) runStart--;
    const trailingBlobW = runEnd - runStart + 1;
    if (trailingBlobW <= maxTrailingIconW) {
      const gapEnd = runStart - 1;
      let gapStart = gapEnd;
      while (gapStart > left && colInk[gapStart] === 0) gapStart--;
      const gapW = gapEnd - gapStart;
      if (gapW >= iconGapMin && gapStart - left >= Math.round(bw * 0.45)) {
        right = gapStart;
      }
    }
  }

  let top = 0;
  while (top < bh && rowInk[top] === 0) top++;
  let bottom = bh - 1;
  while (bottom > top && rowInk[bottom] === 0) bottom--;
  if (top >= bottom) return bbox;

  let snappedX0 = rawX0 + left;
  let snappedX1 = rawX0 + right;
  let snappedY0 = rawY0 + top;
  let snappedY1 = rawY0 + bottom;

  // 5. Micro-expand horizontally only if glyph ink touches the original box boundary
  const maxExpandPx = Math.min(6, Math.max(2, Math.round(bh * 0.45)));
  const colHasInk = (x: number): boolean => {
    for (let y = snappedY0; y <= snappedY1; y++) {
      if (pixelDiff(x, y) >= inkThresh) return true;
    }
    return false;
  };

  if (left === 0 && colInk[0] > 0) {
    for (let step = 1; step <= maxExpandPx; step++) {
      const cx = rawX0 - step;
      if (cx < 0 || !colHasInk(cx)) break;
      snappedX0 = cx;
    }
  }
  if (right === bw - 1 && colInk[bw - 1] > 0) {
    for (let step = 1; step <= maxExpandPx; step++) {
      const cx = rawX1 + step;
      if (cx >= resizedW || !colHasInk(cx)) break;
      snappedX1 = cx;
    }
  }

  // 6. Strict Anti-Jump Overlap Guardrail: enforce >= 0.65 vertical/horizontal overlap
  //    with the raw DBNet box so boxes never float above or drift off their glyphs.
  const vOverlap = Math.max(0, Math.min(snappedY1, rawY1) - Math.max(snappedY0, rawY0) + 1);
  const vOverlapRatio = vOverlap / Math.max(1, bh);
  const rawCenterY = (rawY0 + rawY1) / 2;
  const snappedCenterY = (snappedY0 + snappedY1) / 2;
  if (vOverlapRatio < 0.65 || Math.abs(snappedCenterY - rawCenterY) > bh * 0.28) {
    snappedY0 = rawY0;
    snappedY1 = rawY1;
  }

  const hOverlap = Math.max(0, Math.min(snappedX1, rawX1) - Math.max(snappedX0, rawX0) + 1);
  const hOverlapRatio = hOverlap / Math.max(1, bw);
  if (hOverlapRatio < 0.65) {
    snappedX0 = rawX0;
    snappedX1 = rawX1;
  }

  // 7. Add 1px crisp glyph breathing room and normalize to [0, 1]
  const finalX0 = Math.max(0, snappedX0 - 1);
  const finalY0 = Math.max(0, snappedY0 - 1);
  const finalX1 = Math.min(resizedW, snappedX1 + 2);
  const finalY1 = Math.min(resizedH, snappedY1 + 2);

  return {
    x0: Math.max(0, Math.min(1, finalX0 / resizedW)),
    y0: Math.max(0, Math.min(1, finalY0 / resizedH)),
    x1: Math.max(0, Math.min(1, finalX1 / resizedW)),
    y1: Math.max(0, Math.min(1, finalY1 / resizedH)),
  };
}

/**
 * Polarity-aware crop normalization for SVTR/CRNN recognition.
 * Detects light text on dark or colored backgrounds (e.g., white text on blue button
 * or dark taskbar clock) by comparing border luminance against interior luminance,
 * then inverts and contrast-normalizes to crisp dark-on-light while leaving bboxes untouched.
 */
export function normalizeRecCropPolarity(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): { rgba: Uint8ClampedArray; inverted: boolean } {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return { rgba, inverted: false };
  }

  let borderLumSum = 0;
  let borderCount = 0;
  for (let x = 0; x < width; x++) {
    const pTop = x * 4;
    borderLumSum += 0.299 * rgba[pTop] + 0.587 * rgba[pTop + 1] + 0.114 * rgba[pTop + 2];
    const pBot = ((height - 1) * width + x) * 4;
    borderLumSum += 0.299 * rgba[pBot] + 0.587 * rgba[pBot + 1] + 0.114 * rgba[pBot + 2];
    borderCount += 2;
  }
  for (let y = 1; y < height - 1; y++) {
    const pLeft = (y * width) * 4;
    borderLumSum += 0.299 * rgba[pLeft] + 0.587 * rgba[pLeft + 1] + 0.114 * rgba[pLeft + 2];
    const pRight = (y * width + (width - 1)) * 4;
    borderLumSum += 0.299 * rgba[pRight] + 0.587 * rgba[pRight + 1] + 0.114 * rgba[pRight + 2];
    borderCount += 2;
  }
  const borderLum = borderCount > 0 ? borderLumSum / borderCount : 255;

  // Only consider inversion when the crop's background perimeter is dark or mid-dark colored
  if (borderLum >= 135) {
    return { rgba, inverted: false };
  }

  let interiorLumSum = 0;
  let interiorCount = 0;
  let brightPixels = 0;
  const yStart = Math.max(1, Math.floor(height * 0.15));
  const yEnd = Math.min(height - 1, Math.ceil(height * 0.85));
  const xStart = Math.max(1, Math.floor(width * 0.05));
  const xEnd = Math.min(width - 1, Math.ceil(width * 0.95));

  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const p = (y * width + x) * 4;
      const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      interiorLumSum += lum;
      interiorCount++;
      if (lum > borderLum + 32) brightPixels++;
    }
  }

  const interiorLum = interiorCount > 0 ? interiorLumSum / interiorCount : borderLum;
  const brightRatio = interiorCount > 0 ? brightPixels / interiorCount : 0;
  const isLightOnDark = interiorLum > borderLum + 8 || brightRatio >= 0.06;
  if (!isLightOnDark) {
    return { rgba, inverted: false };
  }

  const out = new Uint8ClampedArray(rgba.length);
  let minV = 255;
  let maxV = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = 255 - rgba[i];
    const g = 255 - rgba[i + 1];
    const b = 255 - rgba[i + 2];
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = rgba[i + 3];
    if (r < minV) minV = r;
    if (g < minV) minV = g;
    if (b < minV) minV = b;
    if (r > maxV) maxV = r;
    if (g > maxV) maxV = g;
    if (b > maxV) maxV = b;
  }

  const span = maxV - minV;
  if (span > 16 && span < 210) {
    const scale = 255 / span;
    for (let i = 0; i < out.length; i += 4) {
      out[i] = Math.min(255, Math.max(0, Math.round((out[i] - minV) * scale)));
      out[i + 1] = Math.min(255, Math.max(0, Math.round((out[i + 1] - minV) * scale)));
      out[i + 2] = Math.min(255, Math.max(0, Math.round((out[i + 2] - minV) * scale)));
    }
  }

  return { rgba: out, inverted: true };
}

/**
 * Standard PaddleOCR CTC greedy decoder with exact per-token CTC timestep spans.
 * Index 0 = CTC blank token; 1..dict.length = dictionary characters; dict.length + 1 = space.
 */
export function decodeCtcGreedy(
  logits: Float32Array,
  seqLen: number,
  vocabSize: number,
  dict: readonly string[],
  validWidthRatio = 1
): CtcDecodeResult {
  if (seqLen <= 0 || vocabSize <= 1 || logits.length < seqLen * vocabSize) {
    return { text: '', confidence: 0, seqLen: Math.max(0, seqLen), tokens: [] };
  }

  const chars: string[] = [];
  const tokens: CtcTokenSpan[] = [];
  let currentToken: {
    chars: string[];
    startStep: number;
    endStep: number;
    probSum: number;
    probCount: number;
  } | null = null;

  const flushCurrentToken = () => {
    if (!currentToken || currentToken.chars.length === 0) {
      currentToken = null;
      return;
    }
    tokens.push({
      text: currentToken.chars.join(''),
      startStep: currentToken.startStep,
      endStep: currentToken.endStep,
      confidence:
        currentToken.probCount > 0
          ? Math.round((currentToken.probSum / currentToken.probCount) * 100)
          : 0,
    });
    currentToken = null;
  };

  let prevIdx = 0;
  let scoreSum = 0;
  let scoreCount = 0;

  const validSteps = Math.max(1, Math.min(seqLen, Math.ceil(seqLen * Math.min(1, Math.max(0.05, validWidthRatio)))));
  for (let t = 0; t < validSteps; t++) {
    const offset = t * vocabSize;
    let bestIdx = 0;
    let bestVal = logits[offset];
    for (let c = 1; c < vocabSize; c++) {
      const val = logits[offset + c];
      if (val > bestVal) {
        bestVal = val;
        bestIdx = c;
      }
    }

    if (bestIdx !== 0) {
      if (bestIdx === prevIdx) {
        // Extend active glyph timestep span across consecutive repeated emissions
        if (currentToken) {
          currentToken.endStep = t + 1;
        }
      } else {
        // Handle both probability outputs (0..1) and raw logits cleanly
        const prob = bestVal >= 0 && bestVal <= 1 ? bestVal : 1 / (1 + Math.exp(-bestVal));
        if (bestIdx <= dict.length) {
          const ch = dict[bestIdx - 1];
          if (ch === ' ') {
            flushCurrentToken();
            chars.push(' ');
          } else {
            chars.push(ch);
            if (!currentToken) {
              currentToken = {
                chars: [ch],
                startStep: t,
                endStep: t + 1,
                probSum: prob,
                probCount: 1,
              };
            } else {
              currentToken.chars.push(ch);
              currentToken.endStep = t + 1;
              currentToken.probSum += prob;
              currentToken.probCount += 1;
            }
          }
        } else if (bestIdx === dict.length + 1) {
          flushCurrentToken();
          chars.push(' ');
        }
        scoreSum += prob;
        scoreCount++;
      }
    }
    prevIdx = bestIdx;
  }

  flushCurrentToken();

  const text = chars.join('').replace(/\s+/g, ' ').trim();
  const confidence = scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 100) : 0;
  return { text, confidence, seqLen, tokens };
}

/**
 * Maps CTC decoded token timestep spans directly onto exact glyph X-positions inside
 * a DBNet line bounding box (eliminating linear character-ratio drift).
 *
 * `validWidthRatio` (`cropWidth / paddedBatchWidth`) compensates for right zero-padding
 * in batched SVTR/CRNN recognition.
 */
export function buildCtcAlignedWords(
  lineBBox: LiveTextBBox,
  decoded: CtcDecodeResult,
  validWidthRatio: number = 1,
  cropBBox: LiveTextBBox = lineBBox
): LiveTextWord[] {
  const lineW = Math.max(0.001, lineBBox.x1 - lineBBox.x0);
  const clampedRatio = Math.min(1, Math.max(0.05, Number.isFinite(validWidthRatio) ? validWidthRatio : 1));
  const effectiveSeqLen = Math.max(1, Math.ceil(decoded.seqLen * clampedRatio));
  const cropW = Math.max(0.001, cropBBox.x1 - cropBBox.x0);

  if (decoded.tokens.length > 0 && decoded.seqLen > 0) {
    let prevX1 = lineBBox.x0;
    return decoded.tokens.map((token, idx) => {
      const rawStart = clamp01(token.startStep / effectiveSeqLen);
      const rawEnd = clamp01(Math.max(token.endStep, token.startStep + 1) / effectiveSeqLen);
      let x0 = Math.max(lineBBox.x0, Math.min(lineBBox.x1, cropBBox.x0 + cropW * rawStart));
      let x1 = Math.max(lineBBox.x0, Math.min(lineBBox.x1, cropBBox.x0 + cropW * rawEnd));

      if (x1 <= x0) {
        x0 = clamp01(cropBBox.x0 + cropW * rawStart);
        x1 = clamp01(cropBBox.x0 + cropW * rawEnd);
      }
      if (idx > 0 && x0 < prevX1) {
        x0 = Math.min(lineBBox.x1 - 0.001, prevX1);
      }
      if (x1 <= x0) {
        x1 = Math.min(lineBBox.x1, x0 + Math.max(0.002, lineW / Math.max(1, decoded.tokens.length * 4)));
      }
      prevX1 = x1;

      return {
        text: token.text,
        bbox: {
          x0,
          y0: lineBBox.y0,
          x1,
          y1: lineBBox.y1,
        },
        confidence: token.confidence || decoded.confidence,
      };
    });
  }

  // Fallback for synthetic or empty-span results
  const fallbackTokens = decoded.text.split(' ').filter(Boolean);
  if (fallbackTokens.length === 0) return [];
  const totalWeight =
    fallbackTokens.reduce((sum, t) => sum + Math.max(1, t.length), 0) +
    Math.max(0, fallbackTokens.length - 1) * 0.45;
  let cursor = 0;
  return fallbackTokens.map((token, idx) => {
    const w = Math.max(1, token.length);
    const s = cursor / Math.max(1, totalWeight);
    cursor += w;
    const e = cursor / Math.max(1, totalWeight);
    if (idx < fallbackTokens.length - 1) cursor += 0.45;
    return {
      text: token,
      bbox: {
        x0: clamp01(lineBBox.x0 + lineW * s),
        y0: lineBBox.y0,
        x1: clamp01(lineBBox.x0 + lineW * e),
        y1: lineBBox.y1,
      },
      confidence: decoded.confidence,
    };
  });
}

/**
 * Determines whether detected OCR lines contain Latin/Vietnamese text that may benefit
 * from non-blocking text-only AI diacritic polish. Skips pure numbers, dates, URLs, and symbols.
 */
/** Text-only AI cannot recover missing glyphs. Refine only uncertain
 * letter lines, or likely unaccented Vietnamese, not every English/Latin word. */
export function shouldPolishOcrLine(line: LiveTextLine): boolean {
  const text = (line.text || '').trim();
  if (!text || URL_ONLY_REGEX.test(text) || EMAIL_ONLY_REGEX.test(text) || !LATIN_WORD_REGEX.test(text)) return false;
  if (typeof line.confidence === 'number' && line.confidence >= 90) return false;
  if (typeof line.confidence === 'number' && line.confidence < 80) return true;
  return /\b(?:them|tai khoan|ghi chu|don hang|kiem tra|ngay|giao hang|so luong|ma hang|tong cong|cua hang|viec can lam|thanh toan)\b/i.test(text);
}
export function needsVietnameseDiacriticPolish(lines: readonly LiveTextLine[]): boolean {
  return Array.isArray(lines) && lines.some(shouldPolishOcrLine);
}

/** Restrict text-only AI to accent/case polish of the same visible tokens.
 * Reject paraphrasing, invented names, numbers, URL/punctuation changes, and
 * word-count changes which would destroy the original word geometry. */
export function isSafeOcrPolish(original: string, refined: string): boolean {
  const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLocaleLowerCase('vi').replace(/\s+/g, ' ').trim();
  if (!original || !refined || fold(original) !== fold(refined)) return false;
  // Codes/URLs and numeric-containing tokens must be exact, including case.
  const before = original.trim().split(/\s+/);
  const after = refined.trim().split(/\s+/);
  return before.length === after.length && before.every((token, i) =>
    !/[\d@:/_.-]/.test(token) || token === after[i]);
}

/**
 * Projects a refined text string proportionally inside a line's FROZEN 1px-exact DBNet bounding box.
 * Never alters `line.bbox.x0`, `y0`, `x1`, or `y1`.
 */
export function mergeRefinedTextPreservingBoxes(
  rawResult: LiveTextResult,
  refinedTexts: readonly string[],
  maxLines?: number
): LiveTextResult {
  const limit = Math.min(rawResult.lines.length, refinedTexts.length, maxLines ?? rawResult.lines.length);

  const updatedLines: LiveTextLine[] = rawResult.lines.map((line, index) => {
    if (index >= limit) return line;
    const candidate = refinedTexts[index];
    if (typeof candidate !== 'string') return line;
    const cleanText = candidate.replace(/\s+/g, ' ').trim();
    if (!cleanText || cleanText === line.text || !isSafeOcrPolish(line.text, cleanText)) return line;

    // Preserve exact frozen DBNet line.bbox coordinates
    const frozenBBox: LiveTextBBox = {
      x0: line.bbox.x0,
      y0: line.bbox.y0,
      x1: line.bbox.x1,
      y1: line.bbox.y1,
    };

    const tokens = cleanText.split(' ').filter(Boolean);

    // If token count matches 1:1, preserve exact CTC-aligned word bounding boxes without drift
    if (line.words.length === tokens.length && line.words.length > 0) {
      return {
        ...line,
        bbox: frozenBBox,
        text: cleanText,
        words: line.words.map((word, idx) => ({
          ...word,
          text: tokens[idx],
          bbox: { ...word.bbox },
        })),
      };
    }

    // No trustworthy alignment for a different token count. Keep the source line.
    return line;
  });

  return {
    ...rawResult,
    lines: updatedLines,
    fullText: updatedLines.map((l) => l.text).join('\n'),
    refined: true,
    hasAccurateBBoxes: rawResult.hasAccurateBBoxes ?? true,
    bboxCalibrated: rawResult.bboxCalibrated,
    updatedAt: Date.now(),
  };
}
