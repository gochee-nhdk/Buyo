/**
 * Pure, deterministic post-processing utilities for Buyo's local Neural OCR pipeline
 * (PP-OCRv5 DBNet text detection + SVTR/CRNN CTC recognition + frozen-bbox AI polish).
 *
 * Kept strictly free of DOM/Worker globals so every mathematical step is 100% unit-testable.
 */
import type { LiveTextBBox, LiveTextLine, LiveTextResult, LiveTextWord } from './liveTextService';

export const DBNET_DET_MAX_SIDE = 1440;
export const DBNET_THRESH = 0.3;
export const DBNET_BOX_THRESH = 0.55;
export const DBNET_UNCLIP_RATIO = 1.55;
export const DBNET_MIN_BOX_SIZE_PX = 3;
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
  if (trimmed.length <= 16) {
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

  const visited = new Uint8Array(totalPixels);
  const stack = new Int32Array(Math.min(totalPixels, 65536));
  const rawBoxes: DetectedBox[] = [];

  const scaleToOrigX = origW / resizedW;
  const scaleToOrigY = origH / resizedH;
  const validMapW = Math.min(mapW, Math.ceil(resizedW));
  const validMapH = Math.min(mapH, Math.ceil(resizedH));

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

      if (count < 4) continue;

      const boxW = maxX - minX + 1;
      const boxH = maxY - minY + 1;
      if (Math.min(boxW, boxH) < minBoxPx) continue;

      const meanScore = probSum / count;
      if (meanScore < boxThresh) continue;

      // DBNet standard unclipping: distance = (area * unclipRatio) / perimeter
      // Slightly tighter horizontal expansion than vertical so adjacent pills/buttons stay distinct
      // while Vietnamese ascenders/descenders (ệ, ấ, ộ, Đ) get clean breathing room.
      const rectArea = boxW * boxH;
      const perimeter = 2 * (boxW + boxH);
      const baseExpand = (rectArea * unclipRatio) / Math.max(1, perimeter);
      const expandY = Math.min(Math.max(1.5, baseExpand * 0.42), boxH * 0.65);
      const expandX = Math.min(Math.max(2, baseExpand * 0.34), Math.max(boxH * 0.55, 6));

      const px0 = Math.max(0, Math.floor((minX - expandX) * scaleToOrigX));
      const py0 = Math.max(0, Math.floor((minY - expandY) * scaleToOrigY));
      const px1 = Math.min(origW, Math.ceil((maxX + 1 + expandX) * scaleToOrigX));
      const py1 = Math.min(origH, Math.ceil((maxY + 1 + expandY) * scaleToOrigY));

      if (px1 - px0 < 4 || py1 - py0 < 4) continue;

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
  kept.sort((a, b) => {
    const aMidY = (a.bbox.y0 + a.bbox.y1) / 2;
    const bMidY = (b.bbox.y0 + b.bbox.y1) / 2;
    const avgH = Math.max(0.004, ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2);
    if (Math.abs(aMidY - bMidY) > avgH * 0.55) {
      return aMidY - bMidY;
    }
    return a.bbox.x0 - b.bbox.x0;
  });

  return kept;
}

/**
 * Standard PaddleOCR CTC greedy decoder with exact per-token CTC timestep spans.
 * Index 0 = CTC blank token; 1..dict.length = dictionary characters; dict.length + 1 = space.
 */
export function decodeCtcGreedy(
  logits: Float32Array,
  seqLen: number,
  vocabSize: number,
  dict: readonly string[]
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

  for (let t = 0; t < seqLen; t++) {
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
  validWidthRatio: number = 1
): LiveTextWord[] {
  const lineW = Math.max(0.001, lineBBox.x1 - lineBBox.x0);
  const clampedRatio = Math.min(1, Math.max(0.05, Number.isFinite(validWidthRatio) ? validWidthRatio : 1));
  const effectiveSeqLen = Math.max(1, decoded.seqLen * clampedRatio);

  if (decoded.tokens.length > 0 && decoded.seqLen > 0) {
    let prevX1 = lineBBox.x0;
    return decoded.tokens.map((token, idx) => {
      const rawStart = clamp01(token.startStep / effectiveSeqLen);
      const rawEnd = clamp01(Math.max(token.endStep, token.startStep + 1) / effectiveSeqLen);
      let x0 = clamp01(lineBBox.x0 + lineW * rawStart);
      let x1 = clamp01(lineBBox.x0 + lineW * rawEnd);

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
export function needsVietnameseDiacriticPolish(lines: readonly LiveTextLine[]): boolean {
  if (!Array.isArray(lines) || lines.length === 0) return false;
  for (const line of lines) {
    const text = (line.text || '').trim();
    if (!text) continue;
    if (URL_ONLY_REGEX.test(text) || EMAIL_ONLY_REGEX.test(text)) continue;
    if (LATIN_WORD_REGEX.test(text)) return true;
  }
  return false;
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
    if (!cleanText || cleanText === line.text) return line;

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

    const totalWeight = tokens.reduce((sum, token) => sum + Math.max(1, token.length), 0) + Math.max(0, tokens.length - 1) * 0.45;
    const lineWidth = Math.max(0.001, frozenBBox.x1 - frozenBBox.x0);

    let cursor = 0;
    const words: LiveTextWord[] = tokens.map((token, tokenIdx) => {
      const weight = Math.max(1, token.length);
      const startFrac = cursor / Math.max(1, totalWeight);
      cursor += weight;
      const endFrac = cursor / Math.max(1, totalWeight);
      if (tokenIdx < tokens.length - 1) {
        cursor += 0.45;
      }
      return {
        text: token,
        bbox: {
          x0: clamp01(frozenBBox.x0 + lineWidth * startFrac),
          y0: frozenBBox.y0,
          x1: clamp01(frozenBBox.x0 + lineWidth * endFrac),
          y1: frozenBBox.y1,
        },
        confidence: line.confidence,
      };
    });

    return {
      ...line,
      bbox: frozenBBox,
      text: cleanText,
      words,
    };
  });

  return {
    ...rawResult,
    lines: updatedLines,
    fullText: updatedLines.map((l) => l.text).join('\n'),
    refined: true,
    hasAccurateBBoxes: rawResult.hasAccurateBBoxes ?? true,
    bboxCalibrated: rawResult.bboxCalibrated ?? true,
    updatedAt: Date.now(),
  };
}
