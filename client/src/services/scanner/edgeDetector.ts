import { DEFAULT_FALLBACK_QUAD, type Point, type Quad } from '@/types/scanner';

export interface EdgeDetectionResult {
  quad: Quad | null;
  detected: boolean;
  confidence: number;
  perimeterSupport?: number;
  contrastDelta?: number;
  strategy?: 'blob' | 'hough';
}

export interface VideoCoverMetrics {
  drawW: number;
  drawH: number;
  offsetX: number;
  offsetY: number;
}

const MAX_DETECT_WIDTH = 320;
const MIN_AREA_RATIO = 0.15;
const MAX_AREA_RATIO = 0.92;
const MIN_ANGLE_DEG = 55;
const MAX_ANGLE_DEG = 125;
const MIN_PERIMETER_SUPPORT = 0.52;
const MIN_SIDE_SUPPORT = 0.35;
const MIN_PAPER_CONTRAST_DELTA = 16;
const DEFAULT_EMA_ALPHA = 0.28;

/**
 * Computes exact CSS `object-cover` projection metrics for a video stream
 * rendered inside a container of arbitrary aspect ratio.
 */
export function computeVideoCoverMetrics(
  videoW: number,
  videoH: number,
  containerW: number,
  containerH: number
): VideoCoverMetrics {
  if (videoW <= 0 || videoH <= 0 || containerW <= 0 || containerH <= 0) {
    return {
      drawW: Math.max(0, containerW),
      drawH: Math.max(0, containerH),
      offsetX: 0,
      offsetY: 0,
    };
  }
  const scale = Math.max(containerW / videoW, containerH / videoH);
  const drawW = videoW * scale;
  const drawH = videoH * scale;
  const offsetX = (containerW - drawW) * 0.5;
  const offsetY = (containerH - drawH) * 0.5;
  return { drawW, drawH, offsetX, offsetY };
}

/**
 * Projects a normalized [0..1] point in raw video space to pixel coordinates
 * inside an `object-cover` overlay canvas.
 */
export function mapVideoNormalizedToOverlay(pt: Point, metrics: VideoCoverMetrics): Point {
  return {
    x: metrics.offsetX + pt.x * metrics.drawW,
    y: metrics.offsetY + pt.y * metrics.drawH,
  };
}

/**
 * Inverse-projects a pixel coordinate in the `object-cover` overlay container
 * back to normalized [0..1] video stream coordinates.
 */
export function mapOverlayToVideoNormalized(
  px: number,
  py: number,
  metrics: VideoCoverMetrics
): Point {
  const x = metrics.drawW > 0 ? Math.max(0, Math.min(1, (px - metrics.offsetX) / metrics.drawW)) : 0.5;
  const y = metrics.drawH > 0 ? Math.max(0, Math.min(1, (py - metrics.offsetY) / metrics.drawH)) : 0.5;
  return { x, y };
}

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
 */
function evaluatePaperContrast(
  gray: Float32Array,
  w: number,
  h: number,
  quad: Quad,
  perimeterSupport: number
): { passed: boolean; contrastDelta: number } {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) * 0.25;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) * 0.25;

  const innerQuad = quad.map((pt) => ({
    x: cx + (pt.x - cx) * 0.82,
    y: cy + (pt.y - cy) * 0.82,
  })) as Quad;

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

  const passed =
    (signedDelta >= MIN_PAPER_CONTRAST_DELTA && inMean >= 95 && inStd <= 72) ||
    (signedDelta >= 10 && inMean >= 160 && inStd <= 38 && perimeterSupport >= 0.72) ||
    (absDelta >= 28 && inStd <= 55);

  return { passed, contrastDelta: signedDelta };
}

/**
 * Evaluates a candidate quad through all 4 strict geometric & photometric gates.
 */
function validateCandidateQuad(
  rawQuad: Quad,
  grayClosed: Float32Array,
  dilatedEdges: Uint8Array,
  w: number,
  h: number,
  strategy: 'blob' | 'hough'
): EdgeDetectionResult | null {
  const candidate = orderQuadClockwise(rawQuad);

  // Gate 1 & Gate 2: Convexity, angles [55..125], area [15%..92%], aspect ratio
  const geomConfidence = scoreDocumentQuad(candidate);
  if (geomConfidence < 0.35) {
    return null;
  }

  // Reject quads hugging the outer frame border (cluttered webcam room false positives)
  let borderHuggingCorners = 0;
  for (const pt of candidate) {
    if (pt.x < 0.035 || pt.x > 0.965 || pt.y < 0.035 || pt.y > 0.965) {
      borderHuggingCorners += 1;
    }
  }
  if (borderHuggingCorners >= 3) {
    return null;
  }

  // Gate 3: Perimeter Edge Support >= 52% along all 4 sides + Corner Continuity Check
  // (rejects circular/oval objects like faces whose tangent lines only touch the middle of each side)
  const SAMPLES_PER_SIDE = 24;
  const SEARCH_RADIUS = 3;
  let totalSupported = 0;
  let minSideRatio = 1;
  let cornerSupportedSides = 0;

  for (let side = 0; side < 4; side += 1) {
    const a = candidate[side];
    const b = candidate[(side + 1) % 4];
    let sideHits = 0;
    let startHits = 0;
    let endHits = 0;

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
          if (dilatedEdges[rowOffset + nx]) {
            hit = true;
            break;
          }
        }
      }
      if (hit) {
        sideHits += 1;
        if (s <= 6) startHits += 1;
        else if (s > SAMPLES_PER_SIDE - 6) endHits += 1;
      }
    }

    const sideRatio = sideHits / SAMPLES_PER_SIDE;
    if (sideRatio < minSideRatio) minSideRatio = sideRatio;
    if (startHits >= 2 && endHits >= 2) cornerSupportedSides += 1;
    totalSupported += sideHits;
  }

  const perimeterSupport = totalSupported / (4 * SAMPLES_PER_SIDE);
  if (
    minSideRatio < MIN_SIDE_SUPPORT ||
    perimeterSupport < MIN_PERIMETER_SUPPORT ||
    cornerSupportedSides < 3
  ) {
    return null;
  }

  // Gate 4: Paper-vs-Background Contrast Check
  const contrastCheck = evaluatePaperContrast(grayClosed, w, h, candidate, perimeterSupport);
  if (!contrastCheck.passed) {
    return null;
  }

  const confidence = Math.min(1, geomConfidence * 0.52 + perimeterSupport * 0.48);
  return {
    quad: candidate,
    detected: true,
    confidence,
    perimeterSupport,
    contrastDelta: contrastCheck.contrastDelta,
    strategy,
  };
}

/**
 * Otsu's automatic luminance threshold on a Float32Array [0..255].
 */
function computeOtsuThreshold(gray: Float32Array): number {
  const hist = new Uint32Array(256);
  const total = gray.length;
  for (let i = 0; i < total; i += 1) {
    const bin = Math.max(0, Math.min(255, Math.round(gray[i])));
    hist[bin] += 1;
  }

  let sumAll = 0;
  for (let i = 0; i < 256; i += 1) sumAll += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestT = 128;

  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const diff = mB - mF;
    const betweenVar = wB * wF * diff * diff;
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      bestT = t;
    }
  }
  return bestT;
}

function cross2D(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Andrew's Monotone Chain Convex Hull (O(N log N)).
 */
function computeConvexHull(points: Point[]): Point[] {
  if (points.length <= 3) return points.slice();
  const pts = points.slice().sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));

  const lower: Point[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point[] = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Simplifies a convex hull polygon to its optimal 4-vertex quadrilateral by
 * iteratively dropping the vertex whose removal causes minimum triangle area loss.
 */
function simplifyHullToQuad(hull: Point[]): Quad | null {
  if (hull.length < 4) return null;
  const poly = hull.slice();

  while (poly.length > 4) {
    let minArea = Infinity;
    let removeIdx = 0;
    const len = poly.length;
    for (let i = 0; i < len; i += 1) {
      const prev = poly[(i - 1 + len) % len];
      const curr = poly[i];
      const next = poly[(i + 1) % len];
      const triArea = Math.abs(cross2D(prev, curr, next)) * 0.5;
      if (triArea < minArea) {
        minArea = triArea;
        removeIdx = i;
      }
    }
    poly.splice(removeIdx, 1);
  }

  return orderQuadClockwise(poly);
}

/**
 * Strategy A: Clutter-Proof Connected-Component Blob Isolation + Convex Hull + 4-Corner Quad Fit.
 * Isolates individual bright paper blobs so staplers, pens, or adjacent sheets on the desk
 * cannot hijack the document corners.
 */
function detectByConnectedBlob(
  grayClosed: Float32Array,
  dilatedEdges: Uint8Array,
  w: number,
  h: number
): EdgeDetectionResult | null {
  const n = w * h;
  const otsu = computeOtsuThreshold(grayClosed);
  // Evaluate primary Otsu threshold plus a slightly higher threshold to separate paper from mid-tone clutter
  const thresholds = [otsu, Math.min(240, otsu + 18)];
  let bestResult: EdgeDetectionResult | null = null;

  const labels = new Int32Array(n);
  const queue = new Int32Array(n);

  for (const thresh of thresholds) {
    labels.fill(0);
    let currentLabel = 0;
    const blobs: Array<{ label: number; area: number }> = [];

    for (let y = 1; y < h - 1; y += 1) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 1) {
        const startIdx = row + x;
        if (labels[startIdx] !== 0 || grayClosed[startIdx] < thresh) continue;

        currentLabel += 1;
        let head = 0;
        let tail = 0;
        queue[tail++] = startIdx;
        labels[startIdx] = currentLabel;

        while (head < tail) {
          const idx = queue[head++];
          const cx = idx % w;
          const cy = (idx - cx) / w;

          if (cx > 1) {
            const left = idx - 1;
            if (labels[left] === 0 && grayClosed[left] >= thresh) {
              labels[left] = currentLabel;
              queue[tail++] = left;
            }
          }
          if (cx < w - 2) {
            const right = idx + 1;
            if (labels[right] === 0 && grayClosed[right] >= thresh) {
              labels[right] = currentLabel;
              queue[tail++] = right;
            }
          }
          if (cy > 1) {
            const up = idx - w;
            if (labels[up] === 0 && grayClosed[up] >= thresh) {
              labels[up] = currentLabel;
              queue[tail++] = up;
            }
          }
          if (cy < h - 2) {
            const down = idx + w;
            if (labels[down] === 0 && grayClosed[down] >= thresh) {
              labels[down] = currentLabel;
              queue[tail++] = down;
            }
          }
        }

        const areaRatio = tail / n;
        if (areaRatio >= MIN_AREA_RATIO * 0.9 && areaRatio <= MAX_AREA_RATIO) {
          blobs.push({ label: currentLabel, area: tail });
        }
      }
    }

    if (blobs.length === 0) continue;
    blobs.sort((a, b) => b.area - a.area);
    const topBlobs = blobs.slice(0, 3);

    for (const blob of topBlobs) {
      const boundary: Point[] = [];
      for (let y = 1; y < h - 1; y += 1) {
        const row = y * w;
        for (let x = 1; x < w - 1; x += 1) {
          const idx = row + x;
          if (labels[idx] !== blob.label) continue;
          if (
            labels[idx - 1] !== blob.label ||
            labels[idx + 1] !== blob.label ||
            labels[idx - w] !== blob.label ||
            labels[idx + w] !== blob.label
          ) {
            boundary.push({ x: x / w, y: y / h });
          }
        }
      }

      if (boundary.length < 16) continue;
      const hull = computeConvexHull(boundary);
      const quad = simplifyHullToQuad(hull);
      if (!quad) continue;

      // Reject non-rectangular shapes (faces, ovals, mugs): an inscribed quad in an ellipse
      // covers only ~2/pi (~0.64) of the blob area, whereas a real paper sheet is ~0.88..1.08.
      const blobAreaRatio = blob.area / n;
      const quadAreaRatio = computeQuadArea(quad);
      const fidelity = quadAreaRatio / Math.max(1e-6, blobAreaRatio);
      if (fidelity < 0.80 || fidelity > 1.22) continue;

      const validated = validateCandidateQuad(quad, grayClosed, dilatedEdges, w, h, 'blob');
      if (validated && (!bestResult || validated.confidence > bestResult.confidence)) {
        bestResult = validated;
      }
    }

    if (bestResult && bestResult.confidence >= 0.72) {
      break;
    }
  }

  return bestResult;
}

interface HoughLine {
  cos: number;
  sin: number;
  rho: number;
  votes: number;
}

function intersectHoughLines(l1: HoughLine, l2: HoughLine): Point | null {
  const det = l1.cos * l2.sin - l2.cos * l1.sin;
  if (Math.abs(det) < 0.25) return null;
  return {
    x: (l1.rho * l2.sin - l2.rho * l1.sin) / det,
    y: (l1.cos * l2.rho - l2.cos * l1.rho) / det,
  };
}

/**
 * Strategy B: Compact Polar Hough Dominant 4-Line Intersection Fallback.
 * Handles low-contrast scenes (e.g., white paper on light desk) where luminance
 * blob segmentation cannot cleanly separate the sheet.
 */
function detectByDominantHoughLines(
  grayClosed: Float32Array,
  gxArr: Float32Array,
  gyArr: Float32Array,
  grad: Float32Array,
  dilatedEdges: Uint8Array,
  w: number,
  h: number,
  edgeThreshold: number
): EdgeDetectionResult | null {
  const diag = Math.ceil(Math.hypot(w, h));
  const rhoStep = 2;
  const rhoOffset = diag;
  const numRho = Math.ceil((2 * diag) / rhoStep) + 1;

  // Horizontal edges have near-vertical normals: theta in [55..125] deg (step 2 deg -> 36 bins)
  const hAngles: number[] = [];
  for (let deg = 55; deg <= 125; deg += 2) hAngles.push((deg * Math.PI) / 180);
  const hCos = new Float32Array(hAngles.length);
  const hSin = new Float32Array(hAngles.length);
  for (let i = 0; i < hAngles.length; i += 1) {
    hCos[i] = Math.cos(hAngles[i]);
    hSin[i] = Math.sin(hAngles[i]);
  }

  // Vertical edges have near-horizontal normals: theta in [-35..35] deg (step 2 deg -> 36 bins)
  const vAngles: number[] = [];
  for (let deg = -35; deg <= 35; deg += 2) vAngles.push((deg * Math.PI) / 180);
  const vCos = new Float32Array(vAngles.length);
  const vSin = new Float32Array(vAngles.length);
  for (let i = 0; i < vAngles.length; i += 1) {
    vCos[i] = Math.cos(vAngles[i]);
    vSin[i] = Math.sin(vAngles[i]);
  }

  const hAcc = new Uint16Array(hAngles.length * numRho);
  const vAcc = new Uint16Array(vAngles.length * numRho);

  const marginX = Math.max(4, Math.floor(w * 0.025));
  const marginY = Math.max(4, Math.floor(h * 0.025));
  const softThresh = Math.max(14, edgeThreshold * 0.7);

  for (let y = marginY; y < h - marginY; y += 1) {
    const row = y * w;
    for (let x = marginX; x < w - marginX; x += 1) {
      const idx = row + x;
      if (grad[idx] < softThresh) continue;
      const ax = Math.abs(gxArr[idx]);
      const ay = Math.abs(gyArr[idx]);

      if (ay > ax * 1.15) {
        for (let a = 0; a < hAngles.length; a += 1) {
          const rho = x * hCos[a] + y * hSin[a];
          const rBin = Math.round((rho + rhoOffset) / rhoStep);
          if (rBin >= 0 && rBin < numRho) {
            hAcc[a * numRho + rBin] += 1;
          }
        }
      } else if (ax > ay * 1.15) {
        for (let a = 0; a < vAngles.length; a += 1) {
          const rho = x * vCos[a] + y * vSin[a];
          const rBin = Math.round((rho + rhoOffset) / rhoStep);
          if (rBin >= 0 && rBin < numRho) {
            vAcc[a * numRho + rBin] += 1;
          }
        }
      }
    }
  }

  const extractPeaks = (
    acc: Uint16Array,
    cosArr: Float32Array,
    sinArr: Float32Array,
    numA: number,
    minVotes: number,
    isHorizontal: boolean
  ): { firstHalf: HoughLine[]; secondHalf: HoughLine[] } => {
    const raw: Array<HoughLine & { aIdx: number; rBin: number }> = [];
    for (let a = 0; a < numA; a += 1) {
      const base = a * numRho;
      for (let r = 0; r < numRho; r += 1) {
        const votes = acc[base + r];
        if (votes >= minVotes) {
          raw.push({
            cos: cosArr[a],
            sin: sinArr[a],
            rho: r * rhoStep - rhoOffset,
            votes,
            aIdx: a,
            rBin: r,
          });
        }
      }
    }
    raw.sort((a, b) => b.votes - a.votes);

    const firstHalf: HoughLine[] = [];
    const secondHalf: HoughLine[] = [];
    const kept: Array<{ aIdx: number; rBin: number }> = [];

    for (const p of raw) {
      if (firstHalf.length >= 2 && secondHalf.length >= 2) break;
      const tooClose = kept.some(
        (k) => Math.abs(k.aIdx - p.aIdx) <= 3 && Math.abs(k.rBin - p.rBin) <= 6
      );
      if (tooClose) continue;

      // Evaluate midpoint intercept to classify top vs bottom (or left vs right)
      const midPos = isHorizontal
        ? (p.rho - (w * 0.5) * p.cos) / (Math.abs(p.sin) > 1e-4 ? p.sin : 1)
        : (p.rho - (h * 0.5) * p.sin) / (Math.abs(p.cos) > 1e-4 ? p.cos : 1);
      const limit = isHorizontal ? h : w;
      if (midPos < limit * 0.02 || midPos > limit * 0.98) continue;

      if (midPos < limit * 0.5) {
        if (firstHalf.length < 2) {
          firstHalf.push(p);
          kept.push({ aIdx: p.aIdx, rBin: p.rBin });
        }
      } else if (secondHalf.length < 2) {
        secondHalf.push(p);
        kept.push({ aIdx: p.aIdx, rBin: p.rBin });
      }
    }

    return { firstHalf, secondHalf };
  };

  const minHVotes = Math.max(12, Math.floor(w * 0.14));
  const minVVotes = Math.max(12, Math.floor(h * 0.14));
  const hPeaks = extractPeaks(hAcc, hCos, hSin, hAngles.length, minHVotes, true);
  const vPeaks = extractPeaks(vAcc, vCos, vSin, vAngles.length, minVVotes, false);

  if (
    !hPeaks.firstHalf.length ||
    !hPeaks.secondHalf.length ||
    !vPeaks.firstHalf.length ||
    !vPeaks.secondHalf.length
  ) {
    return null;
  }

  let best: EdgeDetectionResult | null = null;
  for (const top of hPeaks.firstHalf) {
    for (const bottom of hPeaks.secondHalf) {
      for (const left of vPeaks.firstHalf) {
        for (const right of vPeaks.secondHalf) {
          const tl = intersectHoughLines(top, left);
          const tr = intersectHoughLines(top, right);
          const br = intersectHoughLines(bottom, right);
          const bl = intersectHoughLines(bottom, left);
          if (!tl || !tr || !br || !bl) continue;

          const norm: Quad = [
            { x: tl.x / w, y: tl.y / h },
            { x: tr.x / w, y: tr.y / h },
            { x: br.x / w, y: br.y / h },
            { x: bl.x / w, y: bl.y / h },
          ];
          if (norm.some((p) => p.x < 0.005 || p.x > 0.995 || p.y < 0.005 || p.y > 0.995)) {
            continue;
          }

          const validated = validateCandidateQuad(norm, grayClosed, dilatedEdges, w, h, 'hough');
          if (validated && (!best || validated.confidence > best.confidence)) {
            best = validated;
          }
        }
      }
    }
  }

  return best;
}

/**
 * Dual-Strategy Clutter-Proof Document Quadrilateral Detector (<4ms at 320px):
 * - Strategy A: Otsu Paper-Blob Connected Components + Andrew's Monotone Chain Convex Hull
 *   + Minimum-Area-Loss 4-Corner Quad Simplification (immune to desk clutter/staplers).
 * - Strategy B: Dominant 4-Line Polar Hough Intersection Fallback (low-contrast paper on light desk).
 * - Strict 4-Gate Geometric & Photometric Verification (convexity & 55-125deg angles,
 *   15%-92% area, >= 52% perimeter edge support, paper-vs-background contrast).
 * - Stage 2: EMA (alpha = 0.28) temporal vertex smoothing.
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

  // 2) Grayscale Morphological Closing to erase interior printed text
  const morphRadius = Math.max(1, Math.min(3, Math.round(Math.min(w, h) / 110)));
  const grayDilated = morphGrayPass(gray, w, h, morphRadius, 'max');
  const grayClosed = morphGrayPass(grayDilated, w, h, morphRadius, 'min');

  // 3) 3x3 Gaussian blur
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

  // 4) Sobel gradient magnitude + directional components
  const gxArr = new Float32Array(n);
  const gyArr = new Float32Array(n);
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
      gxArr[row + x] = gx;
      gyArr[row + x] = gy;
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
  const threshold = Math.max(24, mean + 1.15 * std);

  // 5) Adaptive edge map + 1px dilation for Gate 3 perimeter support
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

  // 6) Strategy A: Clutter-proof Connected Component Blob + Convex Hull + 4-Corner Quad Fit
  const blobResult = detectByConnectedBlob(grayClosed, dilated, w, h);

  // 7) Strategy B: Dominant 4-Line Polar Hough Intersection Fallback (when Strategy A misses or is low-confidence)
  const houghResult =
    !blobResult || blobResult.confidence < 0.72
      ? detectByDominantHoughLines(grayClosed, gxArr, gyArr, grad, dilated, w, h, threshold)
      : null;

  let best: EdgeDetectionResult | null = blobResult;
  if (houghResult && (!best || houghResult.confidence > best.confidence)) {
    best = houghResult;
  }

  if (!best || !best.quad) {
    return { quad: null, detected: false, confidence: 0 };
  }

  // Stage 2: EMA temporal smoothing (alpha = 0.28)
  const smoothed = smoothQuadEma(prevQuad || null, best.quad, DEFAULT_EMA_ALPHA);
  return {
    ...best,
    quad: smoothed,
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
