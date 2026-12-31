import { CAMERA_MAX_BYTES, getBoundedCameraSize, getContainedCameraRect, type CameraCaptureResult, type CameraSize } from './cameraCapture';

export const BOOTH_FRAMES = 3;
export const BOOTH_COUNTDOWN = 3;
const cancelled = () => new DOMException('Photo Booth cancelled', 'AbortError');
const check = (signal: AbortSignal) => { if (signal.aborted) throw cancelled(); };

function pause(signal: AbortSignal, milliseconds: number) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(cancelled()); return; }
    const abort = () => { clearTimeout(timer); reject(cancelled()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** A single sequential session; each shot follows a visible three-second countdown. */
export async function runPhotoBooth<T>(signal: AbortSignal, capture: () => Promise<T>,
  progress: (shot: number, remaining: number) => void): Promise<T[]> {
  const frames: T[] = [];
  for (let index = 0; index < BOOTH_FRAMES; index++) {
    for (let remaining = BOOTH_COUNTDOWN; remaining > 0; remaining--) {
      check(signal);
      progress(index + 1, remaining);
      await pause(signal, 1000);
    }
    check(signal);
    progress(index + 1, 0);
    frames.push(await capture());
    check(signal);
  }
  return frames;
}

/** Prefer a compact vertical strip. Every source is letterboxed rather than cropped;
 * the total image stays within the existing lossless Note insertion limits. */
export function boothLayout(frames: CameraSize[]) {
  if (frames.length !== BOOTH_FRAMES || frames.some(({width, height}) => !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)) throw new Error('Invalid Photo Booth frames');
  const width = Math.min(...frames.map(frame => frame.width));
  const height = Math.max(...frames.map(frame => Math.round(frame.height * width / frame.width)));
  const gap = Math.max(1, Math.round(width * 0.025));
  const total = getBoundedCameraSize(width + 2 * gap, BOOTH_FRAMES * height + (BOOTH_FRAMES + 1) * gap);
  const ratio = Math.min(total.width / (width + 2 * gap), total.height / (BOOTH_FRAMES * height + (BOOTH_FRAMES + 1) * gap));
  const inset = Math.max(1, Math.floor(gap * ratio));
  const cell = {width: Math.max(1, total.width - 2 * inset), height: Math.floor((total.height - (BOOTH_FRAMES + 1) * inset) / BOOTH_FRAMES)};
  if (cell.height < 1) throw new Error('Photo Booth image too small');
  return { ...total, inset, cell };
}

const luma = (data: Uint8ClampedArray, index: number) => (77 * data[index] + 150 * data[index + 1] + 29 * data[index + 2]) / 256;
const skin = (data: Uint8ClampedArray, i: number) => {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  // A limited warm-tone heuristic, not face recognition. Reject saturated,
  // very bright, shadow and neutral pixels; preserve hair/text/high contrast.
  return data[i + 3] === 255 && r > 65 && r < 249 && g > 42 && b > 26 &&
    r > g + 6 && g > b + 2 && r - b < 90 && r - g < 55;
};

/** Booth-only: gently attenuate small luminance variations in smooth warm
 * tones in the central portrait region. Never alter chroma or invent detail.
 * The strict edge and neighborhood checks leave text and background alone
 * unless they happen to meet the same warm-tone heuristic. */
export function polishPortrait(data: Uint8ClampedArray, width: number, height: number): boolean {
  if (width < 5 || height < 5 || data.length !== width * height * 4 || width * height > 4_200_000) return false;
  const original = data.slice();
  let changed = false;
  const stride = width * 4;
  const offsets = [-4, 4, -stride, stride];
  for (let y = Math.max(1, Math.ceil(height * 0.20)); y < Math.min(height - 1, height * 0.80); y++) {
    for (let x = Math.max(1, Math.ceil(width * 0.18)); x < Math.min(width - 1, width * 0.82); x++) {
      const dx = (x / width - 0.5) / 0.32, dy = (y / height - 0.5) / 0.30;
      if (dx * dx + dy * dy > 1) continue;
      const i = (y * width + x) * 4;
      if (!skin(original, i)) continue;
      const middle = luma(original, i);
      let total = 0, smooth = true;
      for (const offset of offsets) {
        const j = i + offset;
        const neighbor = luma(original, j);
        if (!skin(original, j) || Math.abs(neighbor - middle) > 16 ||
          Math.abs(original[j] - original[i]) > 20 || Math.abs(original[j + 1] - original[i + 1]) > 20 || Math.abs(original[j + 2] - original[i + 2]) > 20) {
          smooth = false; break;
        }
        total += neighbor;
      }
      if (!smooth) continue;
      const delta = Math.max(-4, Math.min(4, Math.round((total / 4 - middle) * 0.35)));
      if (delta === 0) continue;
      for (let c = 0; c < 3; c++) data[i + c] = original[i + c] + delta;
      changed = true;
    }
  }
  return changed;
}

async function decodeFrame(blob: Blob): Promise<{ image: CanvasImageSource; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { image: bitmap, release: () => bitmap.close() };
    } catch { /* Try the browser's normal image decoder. */ }
  }
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    return { image, release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export async function composePhotoBooth(frames: CameraCaptureResult[], signal: AbortSignal, portrait: boolean): Promise<CameraCaptureResult> {
  check(signal);
  const layout = boothLayout(frames);
  const canvas = document.createElement('canvas');
  canvas.width = layout.width; canvas.height = layout.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Photo Booth canvas unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (let i = 0; i < frames.length; i++) {
      check(signal);
      const { image, release } = await decodeFrame(frames[i].blob);
      try {
        check(signal);
        const rect = getContainedCameraRect(frames[i], layout.cell);
        if (!rect) throw new Error('Invalid Photo Booth image geometry');
        const x = Math.round(layout.inset + rect.left), y = Math.round(layout.inset + i * (layout.cell.height + layout.inset) + rect.top);
        const width = Math.max(1, Math.floor(rect.width)), height = Math.max(1, Math.floor(rect.height));
        ctx.drawImage(image, x, y, width, height);
        if (portrait) try {
          const data = ctx.getImageData(x, y, width, height);
          if (polishPortrait(data.data, width, height)) ctx.putImageData(data, x, y);
        } catch { /* Keep original pixels when optional processing is unavailable. */ }
      } finally { release(); }
      // Permit cancellation/repaint between tiles, not per-pixel work.
      await pause(signal, 0);
    }
    const encode = (quality: number) => new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob?.type === 'image/jpeg' && blob.size > 0 ? resolve(blob) : reject(new Error('Photo Booth export unavailable')), 'image/jpeg', quality);
    });
    let blob = await encode(0.97);
    check(signal);
    if (blob.size > CAMERA_MAX_BYTES) blob = await encode(0.93);
    check(signal);
    if (blob.size > CAMERA_MAX_BYTES) throw new Error('Photo Booth attachment too large');
    return { blob, width: layout.width, height: layout.height, source: frames.every(frame => frame.source === 'still') ? 'still' : 'video', sharpened: frames.every(frame => frame.sharpened) };
  } finally { canvas.width = 0; canvas.height = 0; }
}
