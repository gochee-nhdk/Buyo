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
 * Fast separable box blur on a single-channel Float32Array (O(N) regardless of radius).
 * Used for shadow removal and local background illumination estimation.
 */
function boxBlurChannel(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.min(radius, Math.floor(Math.min(width, height) / 2)));
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);
  const windowSize = 2 * r + 1;

  // Horizontal pass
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

  // Vertical pass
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

function computeLocalBackgroundLuma(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  // Estimate background on a 1/4-scale buffer for ultra-fast O(N) shadow removal
  const scale = Math.max(1, Math.floor(Math.max(width, height) / 220));
  const sw = Math.max(8, Math.floor(width / scale));
  const sh = Math.max(8, Math.floor(height / scale));
  const smallLuma = new Float32Array(sw * sh);

  for (let y = 0; y < sh; y += 1) {
    const sy = Math.min(height - 1, y * scale);
    for (let x = 0; x < sw; x += 1) {
      const sx = Math.min(width - 1, x * scale);
      const idx = (sy * width + sx) * 4;
      // Use max(R, G, B) slightly weighted toward luma to capture paper brightness
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      smallLuma[y * sw + x] = Math.max(0.299 * r + 0.587 * g + 0.114 * b, Math.max(r, g, b) * 0.92);
    }
  }

  const radius = Math.max(6, Math.round(Math.min(sw, sh) * 0.08));
  const blurredSmall = boxBlurChannel(smallLuma, sw, sh, radius);

  // Bilinear upsample back to full resolution
  const bg = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const fy = (y / height) * (sh - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = fy - y0;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const fx = (x / width) * (sw - 1);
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
 * Applies curated document scan filter + fine brightness/contrast/sharpness adjustments in-place.
 * - `magic_color`: Brightens paper background to crisp white while preserving red stamps & blue ink signatures.
 * - `no_shadow`: Divides out uneven desk/phone shadows while preserving document colors.
 * - `lighten`: Gentle exposure lift + clarity.
 * - `bw`: Adaptive local thresholding for crisp photocopier black-on-white.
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

  if (filter === 'magic_color' || filter === 'no_shadow' || filter === 'bw') {
    const bg = computeLocalBackgroundLuma(out, width, height);

    if (filter === 'magic_color') {
      for (let i = 0; i < pixelCount; i += 1) {
        const idx = i * 4;
        const r = out[idx];
        const g = out[idx + 1];
        const b = out[idx + 2];
        const localBg = Math.max(70, bg[i]);
        const gain = Math.min(2.6, 250 / localBg);

        let nr = r * gain;
        let ng = g * gain;
        let nb = b * gain;

        // Detect red company stamp or blue ballpoint signature by chroma dominance
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const chroma = maxC - minC;
        const isRedStamp = r - g > 24 && r - b > 24;
        const isBlueInk = b - r > 22 && b - g > 10;

        if (isRedStamp || isBlueInk) {
          // Preserve & gently deepen stamp/signature ink saturation
          const avg = (nr + ng + nb) / 3;
          const satBoost = 1.24;
          nr = avg + (nr - avg) * satBoost;
          ng = avg + (ng - avg) * satBoost;
          nb = avg + (nb - avg) * satBoost;
        } else {
          // Push near-white paper pixels cleanly to white while keeping dark text crisp
          const luma = 0.299 * nr + 0.587 * ng + 0.114 * nb;
          if (luma > 218 && chroma < 24) {
            nr = 255;
            ng = 255;
            nb = 255;
          } else {
            // S-curve contrast boost for black printed text
            const contrast = 1.18;
            nr = (nr - 128) * contrast + 132;
            ng = (ng - 128) * contrast + 132;
            nb = (nb - 128) * contrast + 132;
          }
        }

        out[idx] = clampByte(nr);
        out[idx + 1] = clampByte(ng);
        out[idx + 2] = clampByte(nb);
      }
    } else if (filter === 'no_shadow') {
      for (let i = 0; i < pixelCount; i += 1) {
        const idx = i * 4;
        const localBg = Math.max(60, bg[i]);
        const gain = Math.min(2.4, 244 / localBg);
        out[idx] = clampByte(out[idx] * gain);
        out[idx + 1] = clampByte(out[idx + 1] * gain);
        out[idx + 2] = clampByte(out[idx + 2] * gain);
      }
    } else if (filter === 'bw') {
      for (let i = 0; i < pixelCount; i += 1) {
        const idx = i * 4;
        const luma = 0.299 * out[idx] + 0.587 * out[idx + 1] + 0.114 * out[idx + 2];
        const localBg = Math.max(60, bg[i]);
        const ratio = luma / localBg;
        // Soft-transition adaptive threshold avoids jagged aliasing on Vietnamese diacritics
        let val: number;
        if (ratio >= 0.86) val = 255;
        else if (ratio <= 0.62) val = 18;
        else val = Math.round(((ratio - 0.62) / 0.24) * 237 + 18);
        out[idx] = val;
        out[idx + 1] = val;
        out[idx + 2] = val;
      }
    }
  } else if (filter === 'lighten') {
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = i * 4;
      out[idx] = clampByte(Math.pow(out[idx] / 255, 0.82) * 255 * 1.04 + 6);
      out[idx + 1] = clampByte(Math.pow(out[idx + 1] / 255, 0.82) * 255 * 1.04 + 6);
      out[idx + 2] = clampByte(Math.pow(out[idx + 2] / 255, 0.82) * 255 * 1.04 + 6);
    }
  } else if (filter === 'grayscale') {
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = i * 4;
      const luma = 0.299 * out[idx] + 0.587 * out[idx + 1] + 0.114 * out[idx + 2];
      const boosted = clampByte((luma - 128) * 1.12 + 134);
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
