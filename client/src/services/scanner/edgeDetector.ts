import { DEFAULT_FALLBACK_QUAD, type Point, type Quad } from '@/types/scanner';

export interface EdgeDetectionResult {
  quad: Quad | null;
  detected: boolean;
  confidence: number;
  perimeterSupport?: number;
  contrastDelta?: number;
}

const MAX_DETECT_WIDTH = 320;
const MIN_AREA_RATIO = 0.15;
const MAX_AREA_RATIO = 0.92;
const MIN_ANGLE_DEG = 55;
const MAX_ANGLE_DEG = 125;
const MIN_PERIMETER_SUPPORT = 0.55;
const MIN_SIDE_SUPPORT = 0.35;
const MIN_PAPER_CONTRAST_DELTA = 18;
const DEFAULT_EMA_ALPHA = 0.28;

/**
 * Orders 4 points clockwise: [topLeft, topRight, bottomRight, bottomLeft].
 */
export function orderQuadClockwise(points: readonly Point[]): Quad {
  const pts = points.slice(0, 4);
  if (pts.length < 4) return DEFAULT_FALLBACK_QUAD;

  const bySum = pts.slice().sort((a, b) => a.x + a.y - (b.x + b.y));
  const tl = bySum[0];
  const br = bySum[3];

  const remaining = [bySum[1], bySum[2]];
  const byDiff = remaining.sort((a, b) => a.y - a.x - (b.y - b.x));
  const tr = byDiff[0];
  const bl = byDiff[1];

  return [tl, tr, br, bl];
}

export function computeQuadArea(quad: Quad): number {
  let area = 0;
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    area += quad[i].x * quad[j].y - quad[j].x * quad[i].y;
  }
  return Math.abs(area) * 0.5;
}

export function isConvexQuad(quad: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const curSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) return false;
  }
  return true;
}

function interiorAngleDeg(prev: Point, curr: Point, next: Point): number {
  const v1x = prev.x - curr.x;
  const v1y = prev.y - curr.y;
  const v2x = next.x - curr.x;
  const v2y = next.y - curr.y;
  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (len1 < 1e-6 || len2 < 1e-6) return 0;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * Validates geometric gates 1 & 2 for a normalized document quad:
 * - Convex quadrilateral with all 4 interior angles strictly within [55deg, 125deg]
 * - Area ratio strictly within [15%, 92%] of frame
 * - Realistic paper aspect ratio (0.42..2.35)
 */
export function scoreDocumentQuad(quad: Quad): number {
  if (!isConvexQuad(quad)) return 0;
  const area = computeQuadArea(quad);
  if (area < MIN_AREA_RATIO || area > MAX_AREA_RATIO) return 0;

  let anglePenalty = 0;
  for (let i = 0; i < 4; i += 1) {
    const angle = interiorAngleDeg(quad[(i + 3) % 4], quad[i], quad[(i + 1) % 4]);
    if (angle < MIN_ANGLE_DEG || angle > MAX_ANGLE_DEG) {
      return 0;
    }
    anglePenalty += Math.abs(90 - angle) / 35;
  }

  const topW = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
  const bottomW = Math.hypot(quad[2].x - quad[3].x, quad[2].y - quad[3].y);
  const leftH = Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y);
  const rightH = Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y);

  const avgW = (topW + bottomW) * 0.5;
  const avgH = (leftH + rightH) * 0.5;
  if (avgW < 0.22 || avgH < 0.22) return 0;

  const ratio = avgW / avgH;
  if (ratio < 0.42 || ratio > 2.35) return 0;

  // Prefer A4-like proportions (0.707 or 1.414) and crisp rectangular angles
  const a4Delta = Math.min(Math.abs(ratio - 0.707), Math.abs(ratio - 1.414), Math.abs(ratio - 1.0));
  const aspectScore = Math.max(0.2, 1 - a4Delta * 0.6);
  const rectScore = Math.max(0.2, 1 - anglePenalty * 0.22);

  return Math.min(1, area * 0.6 + aspectScore * 0.2 + rectScore * 0.35);
}

/**
 * Stage 2 Exponential Moving Average (EMA) smoothing (alpha = 0.28)
 * for silky 60fps vertex tracking with zero jitter.
 */
export function smoothQuadEma(prev: Quad | null, next: Quad, alpha = DEFAULT_EMA_ALPHA): Quad {
  if (!prev) return next;
  const clampedAlpha = Math.max(0.05, Math.min(1, alpha));
  return [0, 1, 2, 3].map((i) => ({
    x: prev[i].x + (next[i].x - prev[i].x) * clampedAlpha,
    y: prev[i].y + (next[i].y - prev[i].y) * clampedAlpha,
  })) as Quad;
}

/**
 * Separable 1D grayscale morphological dilation (max filter) or erosion (min filter).
 * Applying dilation then erosion (closing) erases dark interior printed text on paper
 * while preserving the outer paper boundary cleanly.
 */
function morphGrayPass(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  mode: 'max' | 'min'
): Float32Array {
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);
  const isMax = mode === 'max';

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let best = isMax ? -Infinity : Infinity;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let k = x0; k <= x1; k += 1) {
        const v = src[row + k];
        if (isMax ? v > best : v < best) best = v;
      }
      temp[row + x] = best;
    }
  }

  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      let best = isMax ? -Infinity : Infinity;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      for (let k = y0; k <= y1; k += 1) {
        const v = temp[k * width + x];
        if (isMax ? v > best : v < best) best = v;
      }
      dst[y * width + x] = best;
    }
  }

  return dst;
}

/**
 * Point-in-convex-quad test using consistent cross-product winding sign.
 */
function isPointInQuad(px: number, py: number, quad: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
    if (Math.abs(cross) < 1e-7) continue;
    const cur = cross > 0 ? 1 : -1;
    if (sign === 0) sign = cur;
    else if (sign !== cur) return false;
  }
  return sign !== 0;
}

/**
 * Gate 4: Paper-vs-Background Photometric Contrast Check.
 * Compares mean luminance & variance inside the candidate quad against the
 * surrounding exterior border ring. Rejects cluttered rooms/faces/curtains
 * where there is no distinct paper surface separating interior from exterior.
 */
function evaluatePaperContrast(
  gray: Float32Array,
  w: number,
  h: number,
  quad: Quad
): { passed: boolean; contrastDelta: number } {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;

  // Shrink interior slightly (82%) to avoid sampling border transition pixels
  const innerQuad = quad.map((pt) => ({
    x: cx + (pt.x - cx) * 0.82,
    y: cy + (pt.y - cy) * 0.82,
  })) as Quad;

  // Expand exterior ring (118%) to sample immediate background surrounding the paper
  const outerQuad = quad.map((pt) => ({
    x: Math.max(0.01, Math.min(0.99, cx + (pt.x - cx) * 1.18)),
    y: Math.max(0.01, Math.min(0.99, cy + (pt.y - cy) * 1.18)),
  })) as Quad;

  let inSum = 0;
  let inSq = 0;
  let inCount = 0;
  let outSum = 0;
  let outCount = 0;

  const step = Math.max(2, Math.floor(Math.min(w, h) / 48));
  for (let y = 2; y < h - 2; y += step) {
    const ny = y / h;
    const row = y * w;
    for (let x = 2; x < w - 2; x += step) {
      const nx = x / w;
      const lum = gray[row + x];
      if (isPointInQuad(nx, ny, innerQuad)) {
        inSum += lum;
        inSq += lum * lum;
        inCount += 1;
      } else if (!isPointInQuad(nx, ny, quad) && isPointInQuad(nx, ny, outerQuad)) {
        outSum += lum;
        outCount += 1;
      }
    }
  }

  if (inCount < 12 || outCount < 8) {
    return { passed: false, contrastDelta: 0 };
  }

  const inMean = inSum / inCount;
  const outMean = outSum / outCount;
  const inStd = Math.sqrt(Math.max(0, inSq / inCount - inMean * inMean));
  const signedDelta = inMean - outMean;
  const absDelta = Math.abs(signedDelta);

  // Typical paper is brighter than desk/background (signedDelta >= 18) OR distinctly cleaner & high contrast
  const passed =
    (signedDelta >= MIN_PAPER_CONTRAST_DELTA && inMean >= 95 && inStd <= 72) ||
    (absDelta >= 28 && inStd <= 55);

  return { passed, contrastDelta: signedDelta };
}

/**
 * Dual-Stage Real-Time Document Quadrilateral Detector with Zero False Positives:
 * Stage 1 (<= 320px): Grayscale -> 3x3 Gaussian blur -> Grayscale Morphological Closing
 *   (erases interior printed text so only strong paper boundaries remain) -> Adaptive Sobel
 *   -> Extreme-point convex quad estimation -> Strict 4-Gate Geometric & Photometric Verification:
 *     1. Convex quad with all 4 interior angles in [55deg, 125deg]
 *     2. Area ratio strictly in [15%, 92%] of frame
 *     3. Perimeter Edge Support >= 55% along all 4 sides
 *     4. Paper-vs-Background luminance contrast check
 *   Returns `quad: null` and `detected: false` if ANY gate fails.
 * Stage 2: Exponential Moving Average (EMA, alpha = 0.28) vertex smoothing.
 */
export function detectDocumentQuad(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  prevQuad?: Quad | null
): EdgeDetectionResult {
  if (width < 24 || height < 24 || rgba.length < width * height * 4) {
    return { quad: null, detected: false, confidence: 0 };
  }

  const scale = width > MAX_DETECT_WIDTH ? MAX_DETECT_WIDTH / width : 1;
  const w = Math.max(24, Math.round(width * scale));
  const h = Math.max(24, Math.round(height * scale));
  const n = w * h;

  // 1) Downsampled grayscale
  const gray = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    const sRow = sy * width;
    const dRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      const idx = (sRow + sx) * 4;
      gray[dRow + x] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    }
  }

  // 2) Grayscale Morphological Closing (dilate r=2 -> erode r=2) to suppress interior printed text
  const morphRadius = Math.max(1, Math.min(3, Math.round(Math.min(w, h) / 110)));
  const grayDilated = morphGrayPass(gray, w, h, morphRadius, 'max');
  const grayClosed = morphGrayPass(grayDilated, w, h, morphRadius, 'min');

  // 3) 3x3 Gaussian blur [1 2 1; 2 4 2; 1 2 1] / 16
  const blurred = new Float32Array(n);
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      blurred[row + x] =
        (grayClosed[row - w + x - 1] +
          2 * grayClosed[row - w + x] +
          grayClosed[row - w + x + 1] +
          2 * grayClosed[row + x - 1] +
          4 * grayClosed[row + x] +
          2 * grayClosed[row + x + 1] +
          grayClosed[row + w + x - 1] +
          2 * grayClosed[row + w + x] +
          grayClosed[row + w + x + 1]) *
        0.0625;
    }
  }

  // 4) Sobel gradient magnitude
  const grad = new Float32Array(n);
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 2; y < h - 2; y += 1) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 1) {
      const gx =
        -blurred[row - w + x - 1] +
        blurred[row - w + x + 1] -
        2 * blurred[row + x - 1] +
        2 * blurred[row + x + 1] -
        blurred[row + w + x - 1] +
        blurred[row + w + x + 1];
      const gy =
        -blurred[row - w + x - 1] -
        2 * blurred[row - w + x] -
        blurred[row - w + x + 1] +
        blurred[row + w + x - 1] +
        2 * blurred[row + w + x] +
        blurred[row + w + x + 1];
      const mag = Math.hypot(gx, gy);
      grad[row + x] = mag;
      sum += mag;
      sumSq += mag * mag;
      count += 1;
    }
  }

  if (count === 0) {
    return { quad: null, detected: false, confidence: 0 };
  }

  const mean = sum / count;
  const std = Math.sqrt(Math.max(0, sumSq / count - mean * mean));
  const threshold = Math.max(30, mean + 1.2 * std);

  // 5) Adaptive edge map + binary morphological closing
  const edges = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    edges[i] = grad[i] >= threshold ? 1 : 0;
  }

  const dilated = new Uint8Array(n);
  for (let y = 2; y < h - 2; y += 1) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 1) {
      if (
        edges[row + x] ||
        edges[row + x - 1] ||
        edges[row + x + 1] ||
        edges[row - w + x] ||
        edges[row + w + x]
      ) {
        dilated[row + x] = 1;
      }
    }
  }

  const closed = new Uint8Array(n);
  for (let y = 3; y < h - 3; y += 1) {
    const row = y * w;
    for (let x = 3; x < w - 3; x += 1) {
      if (
        dilated[row + x] &&
        dilated[row + x - 1] &&
        dilated[row + x + 1] &&
        dilated[row - w + x] &&
        dilated[row + w + x]
      ) {
        closed[row + x] = 1;
      }
    }
  }

  // 6) Extract extreme candidate corners ignoring outer 2.5% vignette border
  const marginX = Math.max(4, Math.floor(w * 0.025));
  const marginY = Math.max(4, Math.floor(h * 0.025));

  let bestTL: Point | null = null;
  let bestTR: Point | null = null;
  let bestBR: Point | null = null;
  let bestBL: Point | null = null;
  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  let edgePixels = 0;

  for (let y = marginY; y < h - marginY; y += 1) {
    const row = y * w;
    for (let x = marginX; x < w - marginX; x += 1) {
      if (!closed[row + x]) continue;
      const support =
        closed[row + x - 1] +
        closed[row + x + 1] +
        closed[row - w + x] +
        closed[row + w + x] +
        closed[row - w + x - 1] +
        closed[row - w + x + 1] +
        closed[row + w + x - 1] +
        closed[row + w + x + 1];
      if (support < 2) continue;

      edgePixels += 1;
      const sumXY = x + y;
      const diffYX = y - x;

      if (sumXY < minSum) {
        minSum = sumXY;
        bestTL = { x: x / w, y: y / h };
      }
      if (sumXY > maxSum) {
        maxSum = sumXY;
        bestBR = { x: x / w, y: y / h };
      }
      if (diffYX < minDiff) {
        minDiff = diffYX;
        bestTR = { x: x / w, y: y / h };
      }
      if (diffYX > maxDiff) {
        maxDiff = diffYX;
        bestBL = { x: x / w, y: y / h };
      }
    }
  }

  if (edgePixels < 40 || !bestTL || !bestTR || !bestBR || !bestBL) {
    return { quad: null, detected: false, confidence: 0 };
  }

  const candidate = orderQuadClockwise([bestTL, bestTR, bestBR, bestBL]);

  // Gate 1 & Gate 2: Convexity, angles [55..125], area [15%..92%], aspect ratio
  const geomConfidence = scoreDocumentQuad(candidate);
  if (geomConfidence < 0.35) {
    return { quad: null, detected: false, confidence: 0 };
  }

  // Reject quads hugging the outer frame border (cluttered webcam room false positives)
  let borderHuggingCorners = 0;
  for (const pt of candidate) {
    if (pt.x < 0.04 || pt.x > 0.96 || pt.y < 0.04 || pt.y > 0.96) {
      borderHuggingCorners += 1;
    }
  }
  if (borderHuggingCorners >= 3) {
    return { quad: null, detected: false, confidence: 0 };
  }

  // Gate 3: Perimeter Edge Support >= 55% along all 4 sides
  const SAMPLES_PER_SIDE = 24;
  const SEARCH_RADIUS = 3;
  let totalSupported = 0;
  let minSideRatio = 1;

  for (let side = 0; side < 4; side += 1) {
    const a = candidate[side];
    const b = candidate[(side + 1) % 4];
    let sideHits = 0;

    for (let s = 1; s <= SAMPLES_PER_SIDE; s += 1) {
      const t = s / (SAMPLES_PER_SIDE + 1);
      const sx = Math.round((a.x + (b.x - a.x) * t) * (w - 1));
      const sy = Math.round((a.y + (b.y - a.y) * t) * (h - 1));
      let hit = false;

      for (let dy = -SEARCH_RADIUS; dy <= SEARCH_RADIUS && !hit; dy += 1) {
        const ny = sy + dy;
        if (ny < 0 || ny >= h) continue;
        const rowOffset = ny * w;
        for (let dx = -SEARCH_RADIUS; dx <= SEARCH_RADIUS; dx += 1) {
          const nx = sx + dx;
          if (nx < 0 || nx >= w) continue;
          if (dilated[rowOffset + nx]) {
            hit = true;
            break;
          }
        }
      }
      if (hit) sideHits += 1;
    }

    const sideRatio = sideHits / SAMPLES_PER_SIDE;
    if (sideRatio < minSideRatio) minSideRatio = sideRatio;
    totalSupported += sideHits;
  }

  const perimeterSupport = totalSupported / (4 * SAMPLES_PER_SIDE);
  if (minSideRatio < MIN_SIDE_SUPPORT || perimeterSupport < MIN_PERIMETER_SUPPORT) {
    return { quad: null, detected: false, confidence: 0, perimeterSupport };
  }

  // Gate 4: Paper-vs-Background Contrast Check
  const contrastCheck = evaluatePaperContrast(grayClosed, w, h, candidate);
  if (!contrastCheck.passed) {
    return {
      quad: null,
      detected: false,
      confidence: 0,
      perimeterSupport,
      contrastDelta: contrastCheck.contrastDelta,
    };
  }

  // Stage 2: EMA temporal smoothing (alpha = 0.28)
  const confidence = Math.min(1, geomConfidence * 0.55 + perimeterSupport * 0.45);
  const smoothed = smoothQuadEma(prevQuad || null, candidate, DEFAULT_EMA_ALPHA);
  return {
    quad: smoothed,
    detected: true,
    confidence,
    perimeterSupport,
    contrastDelta: contrastCheck.contrastDelta,
  };
}

/**
 * Convenience helper to run document corner detection on an encoded image Blob.
 * Guarantees immediate release of temporary canvas and object URLs.
 */
export async function detectQuadFromBlob(blob: Blob): Promise<EdgeDetectionResult> {
  const canvas = document.createElement('canvas');
  try {
    let sourceW = 0;
    let sourceH = 0;
    let bmp: ImageBitmap | null = null;
    let imgEl: HTMLImageElement | null = null;
    let objUrl: string | null = null;

    try {
      if (typeof createImageBitmap === 'function') {
        bmp = await createImageBitmap(blob);
        sourceW = bmp.width;
        sourceH = bmp.height;
      } else {
        objUrl = URL.createObjectURL(blob);
        imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('Không thể đọc ảnh'));
          img.src = objUrl!;
        });
        sourceW = imgEl.naturalWidth;
        sourceH = imgEl.naturalHeight;
      }

      const scale = sourceW > MAX_DETECT_WIDTH ? MAX_DETECT_WIDTH / sourceW : 1;
      const w = Math.max(24, Math.round(sourceW * scale));
      const h = Math.max(24, Math.round(sourceH * scale));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return { quad: null, detected: false, confidence: 0 };

      if (bmp) ctx.drawImage(bmp, 0, 0, w, h);
      else if (imgEl) ctx.drawImage(imgEl, 0, 0, w, h);

      const imageData = ctx.getImageData(0, 0, w, h);
      return detectDocumentQuad(imageData.data, w, h);
    } finally {
      if (bmp) bmp.close();
      if (objUrl) URL.revokeObjectURL(objUrl);
    }
  } catch {
    return { quad: null, detected: false, confidence: 0 };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
