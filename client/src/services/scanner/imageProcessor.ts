import {
  DEFAULT_SCAN_ADJUSTMENTS,
  getResolutionMaxEdge,
  type Point,
  type Quad,
  type ScanAdjustments,
  type ScanFilterId,
  type ScanResolutionId,
  type ScanRotation,
} from '@/types/scanner';

/**
 * 3x3 projective homography matrix stored in row-major order [h0..h8] with h8 = 1.
 */
export type HomographyMatrix = [
  number, number, number,
  number, number, number,
  number, number, number,
];

/**
 * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solveLinearSystem8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r += 1) {
      const val = Math.abs(M[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j += 1) {
      M[col][j] /= pivot;
    }
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j += 1) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes exact 2D projective homography mapping `dstPoints` -> `srcPoints`
 * (inverse mapping for artifact-free bilinear perspective warping).
 */
export function computeHomography(
  dstPoints: readonly [Point, Point, Point, Point],
  srcPoints: readonly [Point, Point, Point, Point]
): HomographyMatrix | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i += 1) {
    const x = dstPoints[i].x;
    const y = dstPoints[i].y;
    const u = srcPoints[i].x;
    const v = srcPoints[i].y;

    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const sol = solveLinearSystem8(A, b);
  if (!sol) return null;
  return [sol[0], sol[1], sol[2], sol[3], sol[4], sol[5], sol[6], sol[7], 1];
}

export function applyHomographyPoint(H: HomographyMatrix, x: number, y: number): Point {
  const w = H[6] * x + H[7] * y + H[8];
  const invW = Math.abs(w) > 1e-9 ? 1 / w : 1;
  return {
    x: (H[0] * x + H[1] * y + H[2]) * invW,
    y: (H[3] * x + H[4] * y + H[5]) * invW,
  };
}

/**
 * Computes natural warped output dimensions from the 4 quad corners capped at `maxEdge`.
 */
export function computeWarpedDimensions(
  srcWidth: number,
  srcHeight: number,
  quad: Quad,
  maxEdge: number
): { width: number; height: number } {
  const tl = { x: quad[0].x * srcWidth, y: quad[0].y * srcHeight };
  const tr = { x: quad[1].x * srcWidth, y: quad[1].y * srcHeight };
  const br = { x: quad[2].x * srcWidth, y: quad[2].y * srcHeight };
  const bl = { x: quad[3].x * srcWidth, y: quad[3].y * srcHeight };

  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottomW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  let outW = Math.max(16, Math.round(Math.max(topW, bottomW)));
  let outH = Math.max(16, Math.round(Math.max(leftH, rightH)));

  const longest = Math.max(outW, outH);
  if (longest > maxEdge) {
    const scale = maxEdge / longest;
    outW = Math.max(16, Math.round(outW * scale));
    outH = Math.max(16, Math.round(outH * scale));
  }

  return { width: outW, height: outH };
}

/**
 * Perspective-warps an RGBA pixel buffer using exact 2D projective homography
 * and bilinear interpolation.
 */
export function warpPerspectiveRgba(
  srcRgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  quad: Quad,
  maxEdge: number
): { data: Uint8ClampedArray; width: number; height: number } {
  const { width: dstW, height: dstH } = computeWarpedDimensions(srcWidth, srcHeight, quad, maxEdge);

  const srcPts: [Point, Point, Point, Point] = [
    { x: quad[0].x * (srcWidth - 1), y: quad[0].y * (srcHeight - 1) },
    { x: quad[1].x * (srcWidth - 1), y: quad[1].y * (srcHeight - 1) },
    { x: quad[2].x * (srcWidth - 1), y: quad[2].y * (srcHeight - 1) },
    { x: quad[3].x * (srcWidth - 1), y: quad[3].y * (srcHeight - 1) },
  ];
  const dstPts: [Point, Point, Point, Point] = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 },
  ];

  const H = computeHomography(dstPts, srcPts);
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  if (!H) {
    // Degenerate quad fallback: simple nearest resize
    for (let y = 0; y < dstH; y += 1) {
      const sy = Math.min(srcHeight - 1, Math.floor((y / dstH) * srcHeight));
      for (let x = 0; x < dstW; x += 1) {
        const sx = Math.min(srcWidth - 1, Math.floor((x / dstW) * srcWidth));
        const sIdx = (sy * srcWidth + sx) * 4;
        const dIdx = (y * dstW + x) * 4;
        out[dIdx] = srcRgba[sIdx];
        out[dIdx + 1] = srcRgba[sIdx + 1];
        out[dIdx + 2] = srcRgba[sIdx + 2];
        out[dIdx + 3] = 255;
      }
    }
    return { data: out, width: dstW, height: dstH };
  }

  const maxX = srcWidth - 1;
  const maxY = srcHeight - 1;

  for (let y = 0; y < dstH; y += 1) {
    const h1y = H[1] * y + H[2];
    const h4y = H[4] * y + H[5];
    const h7y = H[7] * y + H[8];
    const dstRow = y * dstW;

    for (let x = 0; x < dstW; x += 1) {
      const w = H[6] * x + h7y;
      const invW = Math.abs(w) > 1e-9 ? 1 / w : 1;
      const sx = (H[0] * x + h1y) * invW;
      const sy = (H[3] * x + h4y) * invW;

      const x0 = Math.max(0, Math.min(maxX, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(maxY, Math.floor(sy)));
      const x1 = Math.min(maxX, x0 + 1);
      const y1 = Math.min(maxY, y0 + 1);

      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcWidth + x0) * 4;
      const i10 = (y0 * srcWidth + x1) * 4;
      const i01 = (y1 * srcWidth + x0) * 4;
      const i11 = (y1 * srcWidth + x1) * 4;

      const dIdx = (dstRow + x) * 4;
      out[dIdx] = srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11;
      out[dIdx + 1] =
        srcRgba[i00 + 1] * w00 +
        srcRgba[i10 + 1] * w10 +
        srcRgba[i01 + 1] * w01 +
        srcRgba[i11 + 1] * w11;
      out[dIdx + 2] =
        srcRgba[i00 + 2] * w00 +
        srcRgba[i10 + 2] * w10 +
        srcRgba[i01 + 2] * w01 +
        srcRgba[i11 + 2] * w11;
      out[dIdx + 3] = 255;
    }
  }

  return { data: out, width: dstW, height: dstH };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Converts sRGB [0..255] to CIE Lab (L* in [0..100], a* and b* around [-128..127]) using D65 illuminant.
 */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  let sr = r / 255;
  let sg = g / 255;
  let sb = b / 255;

  sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
  sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
  sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

  const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
  const y = sr * 0.2126729 + sg * 0.7151522 + sb * 0.072175;
  const z = (sr * 0.0193339 + sg * 0.119192 + sb * 0.9503041) / 1.08883;

  const fx = x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116;
  const fy = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116;
  const fz = z > 0.008856 ? Math.cbrt(z) : 7.787 * z + 16 / 116;

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/**
 * Converts CIE Lab (D65) back to clamped sRGB [0..255].
 */
export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const fx3 = fx * fx * fx;
  const fy3 = fy * fy * fy;
  const fz3 = fz * fz * fz;

  const x = (fx3 > 0.008856 ? fx3 : (fx - 16 / 116) / 7.787) * 0.95047;
  const y = fy3 > 0.008856 ? fy3 : (fy - 16 / 116) / 7.787;
  const z = (fz3 > 0.008856 ? fz3 : (fz - 16 / 116) / 7.787) * 1.08883;

  let sr = x * 3.2404542 - y * 1.5371385 - z * 0.4985314;
  let sg = -x * 0.969266 + y * 1.8760108 + z * 0.041556;
  let sb = x * 0.0556434 - y * 0.2040259 + z * 1.0572252;

  sr = sr > 0.0031308 ? 1.055 * Math.pow(sr, 1 / 2.4) - 0.055 : 12.92 * sr;
  sg = sg > 0.0031308 ? 1.055 * Math.pow(sg, 1 / 2.4) - 0.055 : 12.92 * sg;
  sb = sb > 0.0031308 ? 1.055 * Math.pow(sb, 1 / 2.4) - 0.055 : 12.92 * sb;

  return [clampByte(sr * 255), clampByte(sg * 255), clampByte(sb * 255)];
}

/** C1-continuous soft-knee highlight roll-off in CIE L* [0..100] */
function softKneeLabL(L: number, knee = 86, ceiling = 99.1): number {
  if (L <= knee) return L < 0 ? 0 : L;
  const span = ceiling - knee;
  const excess = (L - knee) / Math.max(1, span);
  return knee + span * (1 - Math.exp(-excess));
}

/** C1-continuous soft-knee highlight roll-off in 8-bit [0..255] */
function softKnee(v: number, knee = 222): number {
  if (v <= knee) return v < 0 ? 0 : v;
  const span = 255 - knee;
  const excess = (v - knee) / span;
  return knee + span * (1 - Math.exp(-excess));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Separable 1D local-maximum morphological dilation so dark text/tables never drag down paper luma */
function dilateMaxChannel(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.min(radius, Math.floor(Math.min(width, height) / 3)));
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let m = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      for (let k = x0; k <= x1; k += 1) {
        const v = src[row + k];
        if (v > m) m = v;
      }
      temp[row + x] = m;
    }
  }

  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      let m = 0;
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(height - 1, y + r);
      for (let k = y0; k <= y1; k += 1) {
        const v = temp[k * width + x];
        if (v > m) m = v;
      }
      dst[y * width + x] = m;
    }
  }

  return dst;
}

/** Separable 1D local-minimum morphological erosion to finish closing and suppress hot specular dots */
function erodeMinChannel(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.min(radius, Math.floor(Math.min(width, height) / 4)));
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let m = 255;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      for (let k = x0; k <= x1; k += 1) {
        const v = src[row + k];
        if (v < m) m = v;
      }
      temp[row + x] = m;
    }
  }

  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      let m = 255;
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(height - 1, y + r);
      for (let k = y0; k <= y1; k += 1) {
        const v = temp[k * width + x];
        if (v < m) m = v;
      }
      dst[y * width + x] = m;
    }
  }

  return dst;
}

/**
 * Fast separable box blur on a single-channel Float32Array (O(N) regardless of radius).
 * Used for shadow removal and local background illumination estimation.
 */
function boxBlurChannel(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.min(radius, Math.floor(Math.min(width, height) / 2)));
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);
  const windowSize = 2 * r + 1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let k = -r; k <= r; k += 1) {
      sum += src[row + Math.max(0, Math.min(width - 1, k))];
    }
    temp[row] = sum / windowSize;
    for (let x = 1; x < width; x += 1) {
      const addIdx = Math.min(width - 1, x + r);
      const subIdx = Math.max(0, x - r - 1);
      sum += src[row + addIdx] - src[row + subIdx];
      temp[row + x] = sum / windowSize;
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) {
      sum += temp[Math.max(0, Math.min(height - 1, k)) * width + x];
    }
    dst[x] = sum / windowSize;
    for (let y = 1; y < height; y += 1) {
      const addIdx = Math.min(height - 1, y + r);
      const subIdx = Math.max(0, y - r - 1);
      sum += temp[addIdx * width + x] - temp[subIdx * width + x];
      dst[y * width + x] = sum / windowSize;
    }
  }

  return dst;
}

export interface BackgroundIlluminationMap {
  /** Compact 1/16-scale illumination map in [0..255] luma units */
  data: Float32Array;
  width: number;
  height: number;
}

/**
 * Estimates a smooth spatially varying background illumination map at 1/16 scale using
 * wide morphological closing (dilation + gentle erosion) + separable box blur.
 * Shared by both CPU CIE Lab pipeline and WebGL2 GPU texture upload.
 */
export function computeBackgroundIlluminationMap(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): BackgroundIlluminationMap {
  const targetScale = Math.max(1, Math.min(16, Math.floor(Math.max(width, height) / 140) || 1));
  const sw = Math.max(8, Math.round(width / targetScale));
  const sh = Math.max(8, Math.round(height / targetScale));
  const smallLuma = new Float32Array(sw * sh);

  for (let y = 0; y < sh; y += 1) {
    const sy = Math.min(height - 1, Math.round((y / Math.max(1, sh - 1)) * (height - 1)));
    for (let x = 0; x < sw; x += 1) {
      const sx = Math.min(width - 1, Math.round((x / Math.max(1, sw - 1)) * (width - 1)));
      const idx = (sy * width + sx) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      // Paper brightness estimate: blend perceptual luma with max channel to ignore colored ink
      smallLuma[y * sw + x] = Math.max(0.299 * r + 0.587 * g + 0.114 * b, Math.max(r, g, b) * 0.94);
    }
  }

  const dilateRadius = Math.max(2, Math.round(Math.min(sw, sh) * 0.055));
  const dilated = dilateMaxChannel(smallLuma, sw, sh, dilateRadius);
  const closed = erodeMinChannel(dilated, sw, sh, Math.max(1, Math.round(dilateRadius * 0.5)));
  const blurRadius = Math.max(4, Math.round(Math.min(sw, sh) * 0.14));
  const smooth = boxBlurChannel(closed, sw, sh, blurRadius);

  return { data: smooth, width: sw, height: sh };
}

function upsampleIlluminationMap(
  small: BackgroundIlluminationMap,
  width: number,
  height: number
): Float32Array {
  const { data: blurredSmall, width: sw, height: sh } = small;
  const bg = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const fy = (y / Math.max(1, height - 1)) * (sh - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = fy - y0;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const fx = (x / Math.max(1, width - 1)) * (sw - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = fx - x0;
      const v00 = blurredSmall[y0 * sw + x0];
      const v10 = blurredSmall[y0 * sw + x1];
      const v01 = blurredSmall[y1 * sw + x0];
      const v11 = blurredSmall[y1 * sw + x1];
      bg[dstRow + x] =
        (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy;
    }
  }
  return bg;
}

/**
 * Sauvola Adaptive Thresholding via O(1)-per-pixel Integral Image (Summed-Area Table for I and I^2).
 * Keeps thin Vietnamese diacritics and table lines in shadowed corners razor-sharp without speckles.
 */
function applySauvolaThresholdRgba(
  out: Uint8ClampedArray,
  width: number,
  height: number
): void {
  const stride = width + 1;
  const intSum = new Float64Array(stride * (height + 1));
  const intSqSum = new Float64Array(stride * (height + 1));
  const gray = new Uint8Array(width * height);

  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    let rowSqSum = 0;
    const prevRowOff = y * stride;
    const currRowOff = (y + 1) * stride;
    const pixRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = (pixRow + x) * 4;
      const luma = 0.299 * out[idx] + 0.587 * out[idx + 1] + 0.114 * out[idx + 2];
      gray[pixRow + x] = luma;
      rowSum += luma;
      rowSqSum += luma * luma;
      intSum[currRowOff + x + 1] = intSum[prevRowOff + x + 1] + rowSum;
      intSqSum[currRowOff + x + 1] = intSqSum[prevRowOff + x + 1] + rowSqSum;
    }
  }

  const radius = Math.max(7, Math.min(24, Math.round(Math.min(width, height) * 0.025)));
  const k = 0.22;
  const R = 128;

  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    const pixRow = y * width;

    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);

      const sum = intSum[r1 + x1 + 1] - intSum[r0 + x1 + 1] - intSum[r1 + x0] + intSum[r0 + x0];
      const sqSum = intSqSum[r1 + x1 + 1] - intSqSum[r0 + x1 + 1] - intSqSum[r1 + x0] + intSqSum[r0 + x0];

      const mean = sum / count;
      const variance = Math.max(0, sqSum / count - mean * mean);
      const stdDev = Math.sqrt(variance);

      // Classic Sauvola threshold T = m * (1 + k * (s / R - 1))
      const threshold = mean * (1 + k * (stdDev / R - 1));
      const g = gray[pixRow + x];

      // Anti-aliased transition band around T keeps thin Vietnamese accents crisp
      const band = Math.max(8, Math.min(20, stdDev * 0.45 + 8));
      const t = smoothstep(threshold - band * 0.55, threshold + band * 0.45, g);
      const val = Math.round(14 + t * 241);

      const idx = (pixRow + x) * 4;
      out[idx] = val;
      out[idx + 1] = val;
      out[idx + 2] = val;
    }
  }
}

/**
 * Applies curated document scan filter + fine brightness/contrast/sharpness adjustments.
 * - `magic_color`: CIE Lab luminance-only normalization with chroma-preserving red stamp & blue ink mask.
 * - `no_shadow`: CIE Lab shadow removal dividing out uneven desk lighting while preserving natural color.
 * - `lighten`: Gentle exposure lift + clarity.
 * - `bw`: Sauvola Integral-Image adaptive thresholding for crisp Vietnamese diacritics & tables.
 * - `grayscale`: Smooth luminance with white-point normalization.
 * - `original`: Keeps original RGB before fine adjustments.
 */
export function applyScanFilterRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  filter: ScanFilterId,
  adjustments: ScanAdjustments = DEFAULT_SCAN_ADJUSTMENTS
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  const pixelCount = width * height;

  if (filter === 'magic_color' || filter === 'no_shadow') {
    const smallBg = computeBackgroundIlluminationMap(out, width, height);
    const bg = upsampleIlluminationMap(smallBg, width, height);

    if (filter === 'magic_color') {
      for (let i = 0; i < pixelCount; i += 1) {
        const idx = i * 4;
        const r = out[idx];
        const g = out[idx + 1];
        const b = out[idx + 2];

        const [L, a, bCh] = rgbToLab(r, g, b);
        const bgLuma = Math.max(95, bg[i]);
        // Approximate CIE L* of local paper background
        const bgL = Math.max(42, Math.min(99, (bgLuma / 255) * 100));

        // Chroma magnitude in CIE Lab
        const chroma = Math.hypot(a, bCh);
        const isRedStamp = a > 12 && bCh > -14 && chroma > 15;
        const isBlueInk = bCh < -10 && chroma > 12;
        const chromaProtection = smoothstep(10, 26, chroma);

        // Normalize ONLY luminance relative to local background illumination
        const targetPaperL = 98.2; // maps cleanly to ~248..253 white without clipping
        const lGain = Math.max(0.95, Math.min(1.65, targetPaperL / bgL));
        const ratio = L / bgL;

        let newL = softKneeLabL(L * lGain, 84, 99.2);
        let newA = a;
        let newB = bCh;

        if (chroma < 14 && ratio > 0.84) {
          // Neutral paper background: smoothly whiten to clean neutral white (~249..253)
          const paperWeight =
            smoothstep(0.84, 0.96, ratio) * (1 - chromaProtection);
          newL = newL + (98.8 - newL) * paperWeight;
          newA = a * (1 - paperWeight * 0.88);
          newB = bCh * (1 - paperWeight * 0.88);
        } else if (isRedStamp || isBlueInk || chromaProtection > 0.35) {
          // Attenuate background whitening on stamps, signatures, and logos to preserve natural hue/chroma
          const dampGain = 1 + (lGain - 1) * (1 - chromaProtection * 0.55);
          newL = softKneeLabL(L * dampGain, 86, 98.5);
          const chromaScale = isRedStamp || isBlueInk ? 1.04 : 1.0;
          newA = a * chromaScale;
          newB = bCh * chromaScale;
        } else {
          // Crisp dark printed ink with subtle luminance contrast
          newL = softKneeLabL((newL - 52) * 1.1 + 52, 85, 99.0);
        }

        const [nr, ng, nb] = labToRgb(newL, newA, newB);
        out[idx] = nr;
        out[idx + 1] = ng;
        out[idx + 2] = nb;
      }
    } else {
      // `no_shadow`: CIE Lab luminance-only shadow equalization preserving natural document color
      for (let i = 0; i < pixelCount; i += 1) {
        const idx = i * 4;
        const [L, a, bCh] = rgbToLab(out[idx], out[idx + 1], out[idx + 2]);
        const bgLuma = Math.max(95, bg[i]);
        const bgL = Math.max(42, Math.min(99, (bgLuma / 255) * 100));
        const chroma = Math.hypot(a, bCh);
        const chromaProtection = smoothstep(12, 30, chroma);
        const lGain = Math.max(0.95, Math.min(1.55, 96.5 / bgL));
        const dampGain = 1 + (lGain - 1) * (1 - chromaProtection * 0.3);
        const newL = softKneeLabL(L * dampGain, 86, 98.8);
        const [nr, ng, nb] = labToRgb(newL, a, bCh);
        out[idx] = nr;
        out[idx + 1] = ng;
        out[idx + 2] = nb;
      }
    }
  } else if (filter === 'bw') {
    applySauvolaThresholdRgba(out, width, height);
  } else if (filter === 'lighten') {
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = i * 4;
      const r = Math.pow(out[idx] / 255, 0.84) * 255;
      const g = Math.pow(out[idx + 1] / 255, 0.84) * 255;
      const b = Math.pow(out[idx + 2] / 255, 0.84) * 255;
      out[idx] = clampByte((r - 128) * 1.05 + 128);
      out[idx + 1] = clampByte((g - 128) * 1.05 + 128);
      out[idx + 2] = clampByte((b - 128) * 1.05 + 128);
    }
  } else if (filter === 'grayscale') {
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = i * 4;
      const luma = 0.299 * out[idx] + 0.587 * out[idx + 1] + 0.114 * out[idx + 2];
      const boosted = clampByte(softKnee((luma - 128) * 1.08 + 132));
      out[idx] = boosted;
      out[idx + 1] = boosted;
      out[idx + 2] = boosted;
    }
  }

  // Apply fine Brightness (-30..+30) & Contrast (-30..+30)
  const brightnessOffset = (adjustments.brightness || 0) * 1.8;
  const contrastFactor = 1 + (adjustments.contrast || 0) / 55;
  if (Math.abs(brightnessOffset) > 0.1 || Math.abs(contrastFactor - 1) > 0.005) {
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = i * 4;
      out[idx] = clampByte((out[idx] - 128) * contrastFactor + 128 + brightnessOffset);
      out[idx + 1] = clampByte((out[idx + 1] - 128) * contrastFactor + 128 + brightnessOffset);
      out[idx + 2] = clampByte((out[idx + 2] - 128) * contrastFactor + 128 + brightnessOffset);
    }
  }

  // Apply Unsharp Mask Sharpness (0..100)
  const sharpness = Math.max(0, Math.min(100, adjustments.sharpness || 0));
  if (sharpness > 4 && width >= 3 && height >= 3) {
    const amount = (sharpness / 100) * 0.85;
    const copy = new Uint8ClampedArray(out);
    for (let y = 1; y < height - 1; y += 1) {
      const row = y * width;
      for (let x = 1; x < width - 1; x += 1) {
        const c = (row + x) * 4;
        const up = (row - width + x) * 4;
        const down = (row + width + x) * 4;
        const left = (row + x - 1) * 4;
        const right = (row + x + 1) * 4;
        for (let ch = 0; ch < 3; ch += 1) {
          const blur =
            (copy[c + ch] * 4 + copy[up + ch] + copy[down + ch] + copy[left + ch] + copy[right + ch]) *
            0.125;
          out[c + ch] = clampByte(copy[c + ch] + (copy[c + ch] - blur) * amount);
        }
      }
    }
  }

  return out;
}

/**
 * Rotates an RGBA pixel buffer by 0, 90, 180, or 270 degrees clockwise.
 */
export function rotateRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rotation: ScanRotation
): { data: Uint8ClampedArray; width: number; height: number } {
  if (rotation === 0) {
    return { data: rgba, width, height };
  }
  const outW = rotation === 90 || rotation === 270 ? height : width;
  const outH = rotation === 90 || rotation === 270 ? width : height;
  const out = new Uint8ClampedArray(outW * outH * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let dx = x;
      let dy = y;
      if (rotation === 90) {
        dx = height - 1 - y;
        dy = x;
      } else if (rotation === 180) {
        dx = width - 1 - x;
        dy = height - 1 - y;
      } else if (rotation === 270) {
        dx = y;
        dy = width - 1 - x;
      }
      const sIdx = (y * width + x) * 4;
      const dIdx = (dy * outW + dx) * 4;
      out[dIdx] = rgba[sIdx];
      out[dIdx + 1] = rgba[sIdx + 1];
      out[dIdx + 2] = rgba[sIdx + 2];
      out[dIdx + 3] = rgba[sIdx + 3];
    }
  }

  return { data: out, width: outW, height: outH };
}

export interface ProcessPipelineInput {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  quad: Quad;
  filter: ScanFilterId;
  rotation: ScanRotation;
  adjustments: ScanAdjustments;
  maxEdge: number;
}

export interface ProcessPipelineOutput {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export function runScanPipelineSync(input: ProcessPipelineInput): ProcessPipelineOutput {
  const warped = warpPerspectiveRgba(
    input.rgba,
    input.width,
    input.height,
    input.quad,
    input.maxEdge
  );
  const filtered = applyScanFilterRgba(
    warped.data,
    warped.width,
    warped.height,
    input.filter,
    input.adjustments
  );
  return rotateRgba(filtered, warped.width, warped.height, input.rotation);
}

// ---------------------------------------------------------------------------
// Dedicated Web Worker Bridge (with automatic main-thread fallback)
// ---------------------------------------------------------------------------

let workerInstance: Worker | null = null;
let workerFailed = false;
let jobCounter = 0;

function getScannerWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;
  try {
    workerInstance = new Worker(new URL('./scanner.worker.ts', import.meta.url), {
      type: 'module',
    });
    return workerInstance;
  } catch {
    workerFailed = true;
    return null;
  }
}

export function terminateScannerWorker(): void {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {}
    workerInstance = null;
  }
}

async function runScanPipelineInWorker(
  input: ProcessPipelineInput
): Promise<ProcessPipelineOutput> {
  const worker = getScannerWorker();
  if (!worker) {
    return runScanPipelineSync(input);
  }

  const jobId = ++jobCounter;
  const copy = new Uint8ClampedArray(input.rgba);

  return new Promise<ProcessPipelineOutput>((resolve) => {
    const handleMessage = (ev: MessageEvent) => {
      if (!ev.data || ev.data.jobId !== jobId) return;
      cleanup();
      if (ev.data.error) {
        resolve(runScanPipelineSync(input));
      } else {
        resolve({
          data: new Uint8ClampedArray(ev.data.buffer),
          width: ev.data.width,
          height: ev.data.height,
        });
      }
    };

    const handleError = () => {
      cleanup();
      workerFailed = true;
      terminateScannerWorker();
      resolve(runScanPipelineSync(input));
    };

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    try {
      worker.postMessage(
        {
          jobId,
          buffer: copy.buffer,
          width: input.width,
          height: input.height,
          quad: input.quad,
          filter: input.filter,
          rotation: input.rotation,
          adjustments: input.adjustments,
          maxEdge: input.maxEdge,
        },
        [copy.buffer]
      );
    } catch {
      cleanup();
      resolve(runScanPipelineSync(input));
    }
  });
}

// ---------------------------------------------------------------------------
// High-Level Blob <-> Canvas Pipeline (Zero Memory Leaks)
// ---------------------------------------------------------------------------

async function decodeBlobToRgba(
  blob: Blob,
  maxInputEdge = 2800
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const canvas = document.createElement('canvas');
  let bmp: ImageBitmap | null = null;
  let objUrl: string | null = null;

  try {
    let rawW = 1;
    let rawH = 1;
    let imgEl: HTMLImageElement | null = null;

    if (typeof createImageBitmap === 'function') {
      bmp = await createImageBitmap(blob);
      rawW = bmp.width;
      rawH = bmp.height;
    } else {
      objUrl = URL.createObjectURL(blob);
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Không thể giải mã ảnh'));
        img.src = objUrl!;
      });
      rawW = imgEl.naturalWidth;
      rawH = imgEl.naturalHeight;
    }

    const scale = Math.max(rawW, rawH) > maxInputEdge ? maxInputEdge / Math.max(rawW, rawH) : 1;
    const width = Math.max(16, Math.round(rawW * scale));
    const height = Math.max(16, Math.round(rawH * scale));
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh 2D');
    if (bmp) ctx.drawImage(bmp, 0, 0, width, height);
    else if (imgEl) ctx.drawImage(imgEl, 0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    return { rgba: imgData.data, width, height };
  } finally {
    if (bmp) bmp.close();
    if (objUrl) URL.revokeObjectURL(objUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function encodeRgbaToJpegBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  quality = 0.88,
  targetMaxEdge?: number
): Promise<Blob> {
  const srcCanvas = document.createElement('canvas');
  let outCanvas: HTMLCanvasElement | null = null;
  try {
    srcCanvas.width = width;
    srcCanvas.height = height;
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) throw new Error('Không thể tạo canvas xuất ảnh');
    const clamped = new Uint8ClampedArray(rgba);
    srcCtx.putImageData(new ImageData(clamped, width, height), 0, 0);

    let encodeSource = srcCanvas;
    if (targetMaxEdge && Math.max(width, height) > targetMaxEdge) {
      const scale = targetMaxEdge / Math.max(width, height);
      outCanvas = document.createElement('canvas');
      outCanvas.width = Math.max(16, Math.round(width * scale));
      outCanvas.height = Math.max(16, Math.round(height * scale));
      const outCtx = outCanvas.getContext('2d');
      if (outCtx) {
        outCtx.imageSmoothingEnabled = true;
        outCtx.imageSmoothingQuality = 'high';
        outCtx.drawImage(srcCanvas, 0, 0, outCanvas.width, outCanvas.height);
        encodeSource = outCanvas;
      }
    }

    return await new Promise<Blob>((resolve, reject) => {
      encodeSource.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Không thể nén ảnh JPEG'));
        },
        'image/jpeg',
        quality
      );
    });
  } finally {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    if (outCanvas) {
      outCanvas.width = 0;
      outCanvas.height = 0;
    }
  }
}

export interface ProcessScanPageOptions {
  quad: Quad;
  filter: ScanFilterId;
  rotation?: ScanRotation;
  adjustments?: ScanAdjustments;
  resolution?: ScanResolutionId;
  maxEdgeOverride?: number;
  jpegQuality?: number;
}

export interface ProcessScanPageResult {
  processedBlob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
}

export async function processScanPage(
  originalBlob: Blob,
  options: ProcessScanPageOptions
): Promise<ProcessScanPageResult> {
  const maxEdge = options.maxEdgeOverride ?? getResolutionMaxEdge(options.resolution || 'standard');
  const decoded = await decodeBlobToRgba(originalBlob, Math.max(maxEdge, 2400));

  const processed = await runScanPipelineInWorker({
    rgba: decoded.rgba,
    width: decoded.width,
    height: decoded.height,
    quad: options.quad,
    filter: options.filter,
    rotation: options.rotation || 0,
    adjustments: options.adjustments || DEFAULT_SCAN_ADJUSTMENTS,
    maxEdge,
  });

  const [processedBlob, thumbBlob] = await Promise.all([
    encodeRgbaToJpegBlob(processed.data, processed.width, processed.height, options.jpegQuality ?? 0.88),
    encodeRgbaToJpegBlob(processed.data, processed.width, processed.height, 0.72, 360),
  ]);

  return {
    processedBlob,
    thumbBlob,
    width: processed.width,
    height: processed.height,
  };
}

/**
 * Instant (<15ms) 90/180/270-degree canvas rotation directly on an existing image Blob
 * without re-running perspective warp or color filter passes. Always releases canvas & handles.
 */
export async function rotateImageBlobClockwise(
  blob: Blob,
  degrees: ScanRotation = 90,
  jpegQuality = 0.9
): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = document.createElement('canvas');
  let bmp: ImageBitmap | null = null;
  let objUrl: string | null = null;

  try {
    let srcW = 1;
    let srcH = 1;
    let imgEl: HTMLImageElement | null = null;

    if (typeof createImageBitmap === 'function') {
      bmp = await createImageBitmap(blob);
      srcW = bmp.width;
      srcH = bmp.height;
    } else {
      objUrl = URL.createObjectURL(blob);
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Không thể xoay ảnh'));
        img.src = objUrl!;
      });
      srcW = imgEl.naturalWidth;
      srcH = imgEl.naturalHeight;
    }

    if (degrees === 0) {
      return { blob, width: srcW, height: srcH };
    }

    const swap = degrees === 90 || degrees === 270;
    const outW = swap ? srcH : srcW;
    const outH = swap ? srcW : srcH;
    canvas.width = outW;
    canvas.height = outH;

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ xoay ảnh 2D');

    ctx.translate(outW / 2, outH / 2);
    ctx.rotate((degrees * Math.PI) / 180);
    if (bmp) {
      ctx.drawImage(bmp, -srcW / 2, -srcH / 2, srcW, srcH);
    } else if (imgEl) {
      ctx.drawImage(imgEl, -srcW / 2, -srcH / 2, srcW, srcH);
    }

    const rotatedBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Không thể xuất ảnh sau khi xoay'))),
        'image/jpeg',
        jpegQuality
      );
    });

    return { blob: rotatedBlob, width: outW, height: outH };
  } finally {
    if (bmp) bmp.close();
    if (objUrl) URL.revokeObjectURL(objUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Generates compact preview thumbnails for all requested scan filters from ONE single
 * downsampled decode + warp + rotate pass (<25ms total), eliminating the 6-worker CPU storm.
 */
export async function generateFilterThumbnails(
  originalBlob: Blob,
  options: {
    quad: Quad;
    rotation?: ScanRotation;
    filters: readonly ScanFilterId[];
    maxEdge?: number;
    jpegQuality?: number;
  }
): Promise<Partial<Record<ScanFilterId, Blob>>> {
  const maxEdge = options.maxEdge ?? 180;
  const quality = options.jpegQuality ?? 0.72;
  const decoded = await decodeBlobToRgba(originalBlob, Math.max(maxEdge * 2, 360));
  const warped = warpPerspectiveRgba(
    decoded.rgba,
    decoded.width,
    decoded.height,
    options.quad,
    maxEdge
  );
  const rotated = rotateRgba(warped.data, warped.width, warped.height, options.rotation || 0);

  const result: Partial<Record<ScanFilterId, Blob>> = {};
  for (const filterId of options.filters) {
    const filtered = applyScanFilterRgba(
      rotated.data,
      rotated.width,
      rotated.height,
      filterId,
      DEFAULT_SCAN_ADJUSTMENTS
    );
    result[filterId] = await encodeRgbaToJpegBlob(filtered, rotated.width, rotated.height, quality);
  }
  return result;
}
