import type { Quad } from '@/types/scanner';

export interface SharpnessMetrics {
  variance: number;
  width: number;
  height: number;
}

export interface StabilityState {
  stableMs: number;
  requiredMs: number;
  progress: number;
  isHoldingSteady: boolean;
  readyToCapture: boolean;
  motionDelta: number;
  quadDrift: number;
  statusText: string | null;
}

const DEFAULT_PATCH_WIDTH = 256;

/**
 * Computes fast Laplacian variance sharpness score on a grayscale center patch
 * (downsampled to <= 256px wide). Higher score = sharper focus.
 */
export function computeLaplacianVariance(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  if (width < 3 || height < 3 || rgba.length < width * height * 4) {
    return 0;
  }

  // Extract center 70% region if large, or full image if small
  const cropW = width > DEFAULT_PATCH_WIDTH ? Math.floor(width * 0.7) : width;
  const cropH = height > DEFAULT_PATCH_WIDTH ? Math.floor(height * 0.7) : height;
  const startX = Math.floor((width - cropW) / 2);
  const startY = Math.floor((height - cropH) / 2);

  const step = Math.max(1, Math.floor(cropW / DEFAULT_PATCH_WIDTH));
  const patchW = Math.max(3, Math.floor(cropW / step));
  const patchH = Math.max(3, Math.floor(cropH / step));

  const gray = new Float32Array(patchW * patchH);
  for (let py = 0; py < patchH; py += 1) {
    const sy = startY + py * step;
    const rowOffset = sy * width;
    const dstRow = py * patchW;
    for (let px = 0; px < patchW; px += 1) {
      const idx = (rowOffset + startX + px * step) * 4;
      gray[dstRow + px] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    }
  }

  // 4-neighbor discrete Laplacian kernel: [0, 1, 0; 1, -4, 1; 0, 1, 0]
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < patchH - 1; y += 1) {
    const row = y * patchW;
    for (let x = 1; x < patchW - 1; x += 1) {
      const center = gray[row + x];
      const lap =
        gray[row - patchW + x] +
        gray[row + patchW + x] +
        gray[row + x - 1] +
        gray[row + x + 1] -
        4 * center;
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }

  if (count === 0) return 0;
  const mean = sum / count;
  const variance = sumSq / count - mean * mean;
  return Number.isFinite(variance) && variance > 0 ? variance : 0;
}

/**
 * Extracts a compact grayscale buffer for fast frame-to-frame motion delta checks.
 */
export function extractCompactGrayscale(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  targetWidth = 96
): Uint8Array {
  const step = Math.max(1, Math.floor(width / targetWidth));
  const outW = Math.max(1, Math.floor(width / step));
  const outH = Math.max(1, Math.floor(height / step));
  const gray = new Uint8Array(outW * outH);

  for (let y = 0; y < outH; y += 1) {
    const sy = y * step;
    for (let x = 0; x < outW; x += 1) {
      const idx = (sy * width + x * step) * 4;
      gray[y * outW + x] = Math.round(
        0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]
      );
    }
  }
  return gray;
}

/**
 * Mean absolute intensity difference [0..255] between two equal-sized grayscale buffers.
 */
export function computeFrameMotionDelta(prev: Uint8Array | null, next: Uint8Array): number {
  if (!prev || prev.length !== next.length || next.length === 0) {
    return 255;
  }
  let totalDiff = 0;
  for (let i = 0; i < next.length; i += 1) {
    totalDiff += Math.abs(next[i] - prev[i]);
  }
  return totalDiff / next.length;
}

/**
 * Maximum Euclidean corner displacement across 4 normalized quad vertices.
 */
export function computeQuadDrift(prev: Quad | null, next: Quad | null): number {
  if (!prev || !next) return 1;
  let maxDrift = 0;
  for (let i = 0; i < 4; i += 1) {
    const dx = next[i].x - prev[i].x;
    const dy = next[i].y - prev[i].y;
    const dist = Math.hypot(dx, dy);
    if (dist > maxDrift) maxDrift = dist;
  }
  return maxDrift;
}

export class AutoCaptureStabilityTracker {
  private prevGray: Uint8Array | null = null;
  private prevQuad: Quad | null = null;
  private steadyStartMs: number | null = null;
  private readonly requiredMs: number;
  private readonly maxMotionDelta: number;
  private readonly maxQuadDrift: number;

  constructor(options?: {
    requiredMs?: number;
    maxMotionDelta?: number;
    maxQuadDrift?: number;
  }) {
    this.requiredMs = options?.requiredMs ?? 750;
    this.maxMotionDelta = options?.maxMotionDelta ?? 5.2;
    this.maxQuadDrift = options?.maxQuadDrift ?? 0.024;
  }

  reset(): void {
    this.prevGray = null;
    this.prevQuad = null;
    this.steadyStartMs = null;
  }

  update(params: {
    gray: Uint8Array;
    quad: Quad | null;
    detected: boolean;
    nowMs: number;
  }): StabilityState {
    const motionDelta = computeFrameMotionDelta(this.prevGray, params.gray);
    const quadDrift = params.detected ? computeQuadDrift(this.prevQuad, params.quad) : 1;

    this.prevGray = params.gray;
    this.prevQuad = params.detected && params.quad ? params.quad : null;

    const isSteady =
      params.detected &&
      motionDelta <= this.maxMotionDelta &&
      quadDrift <= this.maxQuadDrift;

    if (!isSteady) {
      this.steadyStartMs = null;
      return {
        stableMs: 0,
        requiredMs: this.requiredMs,
        progress: 0,
        isHoldingSteady: false,
        readyToCapture: false,
        motionDelta,
        quadDrift,
        statusText: params.detected ? 'Giữ yên máy...' : null,
      };
    }

    if (this.steadyStartMs === null) {
      this.steadyStartMs = params.nowMs;
    }

    const stableMs = Math.max(0, params.nowMs - this.steadyStartMs);
    const progress = Math.min(1, stableMs / this.requiredMs);
    const readyToCapture = stableMs >= this.requiredMs;

    return {
      stableMs,
      requiredMs: this.requiredMs,
      progress,
      isHoldingSteady: true,
      readyToCapture,
      motionDelta,
      quadDrift,
      statusText: 'Giữ yên máy...',
    };
  }
}

export interface BurstCaptureResult {
  blob: Blob;
  width: number;
  height: number;
  sharpnessScore: number;
  method: 'image-capture' | 'micro-burst';
}

function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.94): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Không thể xuất khung hình từ camera'));
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Captures the sharpest still frame from an active camera stream:
 * 1) Attempts native ImageCapture.takePhoto() first (hardware AF lock + full still sensor resolution).
 * 2) Falls back to an Anti-Blur 3-Frame Micro-Burst (~70ms spacing) scored by Laplacian Variance
 *    (critical for iOS Safari PWA and browsers without ImageCapture).
 */
export async function captureSharpestFrame(
  video: HTMLVideoElement,
  track: MediaStreamTrack | null,
  options?: { burstCount?: number; burstIntervalMs?: number; takePhotoTimeoutMs?: number }
): Promise<BurstCaptureResult> {
  const burstCount = options?.burstCount ?? 3;
  const burstIntervalMs = options?.burstIntervalMs ?? 70;
  const takePhotoTimeoutMs = options?.takePhotoTimeoutMs ?? 1800;

  // 1) Try hardware ImageCapture.takePhoto() when available
  const ImageCaptureCtor =
    typeof window !== 'undefined'
      ? (window as unknown as {
          ImageCapture?: new (t: MediaStreamTrack) => { takePhoto: () => Promise<Blob> };
        }).ImageCapture
      : undefined;

  if (track && track.readyState === 'live' && typeof ImageCaptureCtor === 'function') {
    try {
      const capturer = new ImageCaptureCtor(track);
      const photoBlob = await Promise.race<Blob>([
        capturer.takePhoto(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('takePhoto timeout')), takePhotoTimeoutMs)
        ),
      ]);
      if (photoBlob && photoBlob.size > 4096) {
        const dims = await readBlobDimensions(photoBlob);
        return {
          blob: photoBlob,
          width: dims.width,
          height: dims.height,
          sharpnessScore: 999,
          method: 'image-capture',
        };
      }
    } catch {
      // Fall through cleanly to Anti-Blur 3-Frame Micro-Burst
    }
  }

  // 2) Anti-Blur 3-Frame Micro-Burst
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const scoreCanvas = document.createElement('canvas');
  const scoreW = Math.min(256, vw);
  const scoreH = Math.max(3, Math.round((vh / vw) * scoreW));
  scoreCanvas.width = scoreW;
  scoreCanvas.height = scoreH;
  const scoreCtx = scoreCanvas.getContext('2d', { willReadFrequently: true });

  const candidates: Array<{ canvas: HTMLCanvasElement; score: number }> = [];

  try {
    for (let i = 0; i < burstCount; i += 1) {
      if (i > 0) {
        await waitMs(burstIntervalMs);
      }
      const frameCanvas = document.createElement('canvas');
      frameCanvas.width = vw;
      frameCanvas.height = vh;
      const frameCtx = frameCanvas.getContext('2d');
      if (!frameCtx) {
        releaseCanvas(frameCanvas);
        continue;
      }
      frameCtx.drawImage(video, 0, 0, vw, vh);

      let score = 0;
      if (scoreCtx) {
        scoreCtx.drawImage(frameCanvas, 0, 0, scoreW, scoreH);
        const imgData = scoreCtx.getImageData(0, 0, scoreW, scoreH);
        score = computeLaplacianVariance(imgData.data, scoreW, scoreH);
      }
      candidates.push({ canvas: frameCanvas, score });
    }

    if (candidates.length === 0) {
      throw new Error('Không thể chụp khung hình từ camera.');
    }

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    const blob = await canvasToJpegBlob(best.canvas, 0.94);

    return {
      blob,
      width: vw,
      height: vh,
      sharpnessScore: best.score,
      method: 'micro-burst',
    };
  } finally {
    releaseCanvas(scoreCanvas);
    for (const c of candidates) {
      releaseCanvas(c.canvas);
    }
  }
}

async function readBlobDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(blob);
    try {
      return { width: bmp.width, height: bmp.height };
    } finally {
      bmp.close();
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth || 1, height: img.naturalHeight || 1 });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Không thể đọc kích thước ảnh'));
    };
    img.src = url;
  });
}
