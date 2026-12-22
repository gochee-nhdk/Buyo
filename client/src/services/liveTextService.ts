import type { Worker as TesseractWorker, PSM as TesseractPSM } from 'tesseract.js';
import {
  extractLiveTextBlocksWithGeminiFailover,
  extractTextFromImageWithFailover,
  getActiveGeminiKeys,
  refineOcrLinesWithAi,
} from '@/services/writingToolsService';

export interface LiveTextBBox {
  x0: number; // normalized [0..1]
  y0: number; // normalized [0..1]
  x1: number; // normalized [0..1]
  y1: number; // normalized [0..1]
}

export interface LiveTextWord {
  text: string;
  bbox: LiveTextBBox;
  confidence?: number;
}

export interface LiveTextLine {
  text: string;
  bbox: LiveTextBBox;
  words: LiveTextWord[];
  confidence?: number;
}

export type LiveTextEngine = 'gemini' | 'native' | 'tesseract';

export interface SmartOcrChip {
  type: 'url' | 'email' | 'phone' | 'store' | 'money' | 'date' | 'bank';
  label: string;
  value: string;
}

export interface LiveTextResult {
  lines: LiveTextLine[];
  fullText: string;
  refined: boolean;
  updatedAt: number;
  /** True when line/word bboxes come from real OCR coordinates (false for plain-text fallback). */
  hasAccurateBBoxes?: boolean;
  /** True when Gemini Vision box_2d coordinates were produced with calibrated native spatial grounding. */
  bboxCalibrated?: boolean;
  /** True when line & word bounding boxes were pixel-snapped to actual rendered glyph ink. */
  wordPixelSnapped?: boolean;
  /** Which OCR engine produced this result. */
  engine?: LiveTextEngine;
}

export interface RecognizeLiveTextOptions {
  signal?: AbortSignal;
  forceRefresh?: boolean;
  onRawResult?: (result: LiveTextResult) => void;
  onRefiningStart?: () => void;
  onRefinedResult?: (result: LiveTextResult) => void;
  onRefiningEnd?: () => void;
}

const IDB_NAME = 'fm_live_text_cache';
const IDB_VERSION = 1;
const IDB_STORE = 'entries';
const IDB_LRU_LIMIT = 200;
const MEMORY_LRU_LIMIT = 40;
const CACHE_KEY_VERSION = 'v13';
const MAX_IMAGE_EDGE = 2200;
const FAST_SCAN_EDGE = 2200;
const MIN_UPSCALE_TRIGGER_EDGE = 1200;
const MAX_UPSCALE_EDGE = 2000;
const MAX_REFINE_LINES = 200;
const MAX_PREFETCH_IMAGES = 8;
const OCR_EDGE_PAD = 16;
const WORKER_INIT_TIMEOUT_MS = 20000;
const RECOGNIZE_TIMEOUT_MS = 25000;
const WORKER_IDLE_TIMEOUT_MS = 45_000;

const MIN_WORD_CONFIDENCE = 34;
const MIN_MULTI_CHAR_WORD_CONFIDENCE = 22;
const MIN_LINE_CONFIDENCE = 26;
const MIN_SINGLE_CHAR_CONFIDENCE = 65;
const ALNUM_REGEX = /[\p{L}\p{N}]/u;
const MASKED_DOTS_ONLY_REGEX = /^[•●*·.…\-\s]{2,}$/;
const ALNUM_GLOBAL_REGEX = /[\p{L}\p{N}]/gu;

const SELF_HOSTED_WORKER_PATH = '/ocr/worker.min.js';
const SELF_HOSTED_CORE_PATH = '/ocr';
const FAST_TESSDATA_PATH = 'https://tessdata.projectnaptha.com/4.0.0_fast';

interface CacheRecord {
  cacheKey: string;
  result: LiveTextResult;
  lastAccessedAt: number;
}

// Fast in-memory LRU mirror on top of IndexedDB for instant (<1ms) repeat opens
const memoryCache = new Map<string, LiveTextResult>();
// Active OCR scan promises keyed by cacheKey for in-flight deduplication
const inFlightScans = new Map<string, Promise<LiveTextResult>>();

let workerPromise: Promise<TesseractWorker> | null = null;
let workerQueue: Promise<unknown> = Promise.resolve();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let activeWorkerJobs = 0;
let idleTerminateTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleTerminateTimer(): void {
  if (idleTerminateTimer !== null) {
    clearTimeout(idleTerminateTimer);
    idleTerminateTimer = null;
  }
}

function scheduleIdleWorkerTermination(): void {
  clearIdleTerminateTimer();
  if (!workerPromise || activeWorkerJobs > 0) return;
  idleTerminateTimer = setTimeout(() => {
    idleTerminateTimer = null;
    if (activeWorkerJobs === 0 && workerPromise) {
      void terminateLiveTextWorker();
    }
  }, WORKER_IDLE_TIMEOUT_MS);
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Live Text operation aborted', 'AbortError');
  }
  const err = new Error('Live Text operation aborted');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const maybe = err as { name?: string; code?: string };
  return maybe.name === 'AbortError' || maybe.name === 'CanceledError' || maybe.code === 'ERR_CANCELED';
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function fnv1aHash(input: string): string {
  // Sample head, middle, and tail for very large data URLs so hashing stays <1ms
  let sample = input;
  if (input.length > 4096) {
    const mid = Math.floor(input.length / 2);
    sample = `${input.slice(0, 1536)}|${input.slice(mid - 512, mid + 512)}|${input.slice(-1536)}`;
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < sample.length; i++) {
    hash ^= sample.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function buildLiveTextCacheKey(_imageId: string, imageUrl: string): string {
  // Content-addressed key so identical images hit 0ms cache even if note imageId changes on re-render/paste
  return `${CACHE_KEY_VERSION}::${imageUrl.length}::${fnv1aHash(imageUrl)}`;
}

// ---------------------------------------------------------------------------
// IndexedDB Cache (fm_live_text_cache, LRU cap 200)
// ---------------------------------------------------------------------------

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const store = db.createObjectStore(IDB_STORE, { keyPath: 'cacheKey' });
          store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {}
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function closeLiveTextCacheDb(): Promise<void> {
  memoryCache.clear();
  if (!dbPromise) return;
  const current = dbPromise;
  dbPromise = null;
  try {
    const db = await current;
    db?.close();
  } catch {
    // Ignore close errors during reset
  }
}

function setMemoryCache(cacheKey: string, result: LiveTextResult): void {
  if (memoryCache.has(cacheKey)) {
    memoryCache.delete(cacheKey);
  }
  memoryCache.set(cacheKey, result);
  while (memoryCache.size > MEMORY_LRU_LIMIT) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    memoryCache.delete(oldestKey);
  }
}

/**
 * 0ms synchronous cache lookup from the in-memory LRU cache.
 * Allows LiveTextOverlay to render text cutouts immediately with zero spinner flash
 * when an image was already scanned or pre-scanned in the background.
 */
export function getCachedLiveTextSync(imageId: string, imageUrl: string): LiveTextResult | null {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  const cacheKey = buildLiveTextCacheKey(imageId, imageUrl);
  const memHit = memoryCache.get(cacheKey);
  if (!memHit) return null;
  if (memHit.lines.length === 0 && memHit.fullText.trim().length === 0) return null;
  setMemoryCache(cacheKey, memHit);
  return memHit;
}

async function readCache(cacheKey: string): Promise<LiveTextResult | null> {
  const memHit = memoryCache.get(cacheKey);
  if (memHit) {
    setMemoryCache(cacheKey, memHit);
    return memHit;
  }

  const db = await openCacheDb();
  if (!db) return null;

  return new Promise<LiveTextResult | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(cacheKey);
      getReq.onsuccess = () => {
        const record = getReq.result as CacheRecord | undefined;
        if (!record?.result) {
          resolve(null);
          return;
        }
        // Refresh LRU timestamp in background
        try {
          store.put({
            cacheKey,
            result: record.result,
            lastAccessedAt: Date.now(),
          } satisfies CacheRecord);
        } catch {
          // Ignore non-critical LRU touch failure
        }
        setMemoryCache(cacheKey, record.result);
        resolve(record.result);
      };
      getReq.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeCache(cacheKey: string, result: LiveTextResult): Promise<void> {
  setMemoryCache(cacheKey, result);

  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put({
        cacheKey,
        result,
        lastAccessedAt: Date.now(),
      } satisfies CacheRecord);

      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - IDB_LRU_LIMIT;
        if (excess <= 0) return;

        const idx = store.index('lastAccessedAt');
        let deleted = 0;
        const cursorReq = idx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || deleted >= excess) return;
          cursor.delete();
          deleted += 1;
          cursor.continue();
        };
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearLiveTextCache(): Promise<void> {
  memoryCache.clear();
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ---------------------------------------------------------------------------
// Tesseract.js Singleton Web Worker (self-hosted worker + WASM core)
// ---------------------------------------------------------------------------

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

async function configureWorkerForFastDocuments(
  worker: TesseractWorker,
  psmAuto: TesseractPSM
): Promise<void> {
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: psmAuto,
      user_defined_dpi: '300',
      preserve_interword_spaces: '1',
    });
  } catch {
    // Non-fatal: continue with default parameters if runtime rejects any option
  }
}

async function getOrCreateWorker(): Promise<TesseractWorker> {
  if (workerPromise) return workerPromise;

  workerPromise = (async () => {
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    try {
      const worker = await withTimeout(
        createWorker('vie+eng', OEM.LSTM_ONLY, {
          workerPath: SELF_HOSTED_WORKER_PATH,
          corePath: SELF_HOSTED_CORE_PATH,
          langPath: FAST_TESSDATA_PATH,
          workerBlobURL: false,
          gzip: true,
          legacyCore: false,
          legacyLang: false,
          errorHandler: () => {},
        }),
        WORKER_INIT_TIMEOUT_MS,
        'Khởi tạo bộ nhận diện OCR quá thời gian.'
      );
      await configureWorkerForFastDocuments(worker, PSM.AUTO);
      return worker;
    } catch {
      // Fallback to default CDN worker/core if self-hosted assets fail to load
      const worker = await withTimeout(
        createWorker('vie+eng', OEM.LSTM_ONLY, {
          langPath: FAST_TESSDATA_PATH,
          gzip: true,
          legacyCore: false,
          legacyLang: false,
          errorHandler: () => {},
        }),
        WORKER_INIT_TIMEOUT_MS,
        'Không thể tải bộ nhận diện OCR.'
      );
      await configureWorkerForFastDocuments(worker, PSM.AUTO);
      return worker;
    }
  })().catch((err) => {
    workerPromise = null;
    throw err;
  });

  return workerPromise;
}

/**
 * Lazily pre-warms the shared Tesseract.js worker in the background.
 * Safe to call multiple times; failures are swallowed until an active scan runs.
 */
export function warmupLiveTextWorker(): void {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return;
  clearIdleTerminateTimer();
  void getOrCreateWorker()
    .then(() => {
      scheduleIdleWorkerTermination();
    })
    .catch(() => {
      // Will retry cleanly when user opens an image
    });
}

export async function terminateLiveTextWorker(): Promise<void> {
  clearIdleTerminateTimer();
  const current = workerPromise;
  workerPromise = null;
  if (!current) return;
  try {
    const worker = await current;
    await worker.terminate();
  } catch {
    // Ignore termination errors
  }
}

function enqueueWorkerTask<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  clearIdleTerminateTimer();
  activeWorkerJobs += 1;

  const run = async (): Promise<T> => {
    try {
      if (signal?.aborted) throw createAbortError();
      return await task();
    } finally {
      activeWorkerJobs = Math.max(0, activeWorkerJobs - 1);
      if (activeWorkerJobs === 0) {
        scheduleIdleWorkerTermination();
      }
    }
  };

  const next = workerQueue.then(run, run);
  // Keep queue chain alive even if an individual task rejects/aborts
  workerQueue = next.catch(() => undefined);
  return next;
}

// ---------------------------------------------------------------------------
// Image Preprocessing (Offscreen/Detached Canvas, max edge <= 1600px)
// ---------------------------------------------------------------------------

function loadImageElement(imageUrl: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const img = new Image();
    const isRemoteHttp = /^https?:\/\//i.test(imageUrl);
    if (isRemoteHttp) {
      img.crossOrigin = 'anonymous';
    }

    let settled = false;
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    img.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(img);
    };

    img.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Không thể tải ảnh để nhận diện văn bản.'));
    };

    img.src = imageUrl;
  });
}

function analyzeBackgroundPolarity(img: HTMLImageElement): { isDarkBg: boolean; isMixedPolarity: boolean } {
  try {
    const sampleSize = 32;
    const sc = document.createElement('canvas');
    sc.width = sampleSize;
    sc.height = sampleSize;
    const sctx = sc.getContext('2d', { willReadFrequently: true });
    if (!sctx) return { isDarkBg: false, isMixedPolarity: false };
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, sampleSize, sampleSize);
    sctx.drawImage(img, 0, 0, sampleSize, sampleSize);
    const data = sctx.getImageData(0, 0, sampleSize, sampleSize).data;
    let sumLum = 0;
    let darkPixels = 0;
    let saturatedDarkPixels = 0;
    const pixels = sampleSize * sampleSize;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sumLum += lum;
      if (lum < 115) darkPixels += 1;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      if (lum < 165 && maxC - minC >= 70) saturatedDarkPixels += 1;
    }
    const darkRatio = darkPixels / pixels;
    const accentRatio = saturatedDarkPixels / pixels;
    const isDarkBg = sumLum / pixels < 95 && darkRatio > 0.72;
    // Trigger dual-polarity pass even on light screenshots with slim dark browser bars or blue pill buttons
    const isMixedPolarity = !isDarkBg && (darkRatio >= 0.04 || accentRatio >= 0.025) && darkRatio <= 0.85;
    return { isDarkBg, isMixedPolarity };
  } catch {
    return { isDarkBg: false, isMixedPolarity: false };
  }
}

async function preprocessImageToCanvas(
  imageUrl: string,
  signal?: AbortSignal
): Promise<{ canvas: HTMLCanvasElement; invertedCanvas: HTMLCanvasElement | null; width: number; height: number; pad: number }> {
  let img: HTMLImageElement;
  let tempObjectUrl: string | null = null;

  try {
    img = await loadImageElement(imageUrl, signal);
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) throw err;
    // Fallback for remote/blob URLs that failed direct Image load: fetch as Blob -> ObjectURL
    if (typeof fetch !== 'undefined' && !imageUrl.startsWith('data:')) {
      const res = await fetch(imageUrl, { signal });
      if (!res.ok) throw err;
      const blob = await res.blob();
      tempObjectUrl = URL.createObjectURL(blob);
      img = await loadImageElement(tempObjectUrl, signal);
    } else {
      throw err;
    }
  }

  try {
    if (signal?.aborted) throw createAbortError();

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    if (!naturalWidth || !naturalHeight) {
      throw new Error('Ảnh không có kích thước hợp lệ.');
    }

    const longestEdge = Math.max(naturalWidth, naturalHeight);
    let scale = 1;
    const targetMaxEdge = Math.min(MAX_IMAGE_EDGE, FAST_SCAN_EDGE);
    if (longestEdge > targetMaxEdge) {
      scale = targetMaxEdge / longestEdge;
    } else if (longestEdge < MIN_UPSCALE_TRIGGER_EDGE) {
      // Gently upscale small/low-DPI snippets for sharper OCR accuracy
      scale = Math.min(2, MAX_UPSCALE_EDGE / longestEdge);
    }
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    const pad = OCR_EDGE_PAD;
    const { isDarkBg, isMixedPolarity } = analyzeBackgroundPolarity(img);

    const renderFilteredCanvas = (invert: boolean): HTMLCanvasElement => {
      const c = document.createElement('canvas');
      c.width = width + pad * 2;
      c.height = height + pad * 2;
      const cx = c.getContext('2d', { willReadFrequently: false });
      if (!cx) {
        throw new Error('Không thể khởi tạo canvas xử lý ảnh.');
      }
      cx.fillStyle = '#ffffff';
      cx.fillRect(0, 0, c.width, c.height);
      cx.imageSmoothingEnabled = true;
      cx.imageSmoothingQuality = 'high';
      if ('filter' in cx) {
        cx.filter = invert
          ? 'grayscale(100%) invert(100%) contrast(165%) brightness(106%)'
          : 'grayscale(100%) contrast(130%)';
      }
      cx.drawImage(img, pad, pad, width, height);
      if ('filter' in cx) {
        cx.filter = 'none';
      }
      return c;
    };

    const canvas = renderFilteredCanvas(isDarkBg);
    // Mixed light+dark screenshots (e.g. light app + dark browser bar/blue buttons) also prepare an inverted pass
    const invertedCanvas = isMixedPolarity ? renderFilteredCanvas(true) : null;

    return { canvas, invertedCanvas, width, height, pad };
  } finally {
    if (tempObjectUrl) {
      URL.revokeObjectURL(tempObjectUrl);
    }
  }
}

function canvasToFastBlob(canvas: HTMLCanvasElement): Promise<Blob | HTMLCanvasElement> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(canvas);
      return;
    }
    try {
      // Lossless PNG preserves 1px Vietnamese diacritic dots cleanly for Tesseract/Leptonica
      canvas.toBlob((pngBlob) => resolve(pngBlob || canvas), 'image/png');
    } catch {
      resolve(canvas);
    }
  });
}

// ---------------------------------------------------------------------------
// Optional Non-Blocking AI Vietnamese Diacritic Refinement
// ---------------------------------------------------------------------------

function applyRefinedLineText(line: LiveTextLine, refinedText: string): LiveTextLine {
  const cleanText = refinedText.replace(/\s+/g, ' ').trim();
  if (!cleanText) return line;

  const tokens = cleanText.split(' ').filter(Boolean);
  if (tokens.length === 0) return line;

  // If word count matches original OCR words, preserve exact word bounding boxes 1:1
  if (line.words.length === tokens.length) {
    return {
      ...line,
      text: cleanText,
      words: line.words.map((word, idx) => ({
        ...word,
        text: tokens[idx],
      })),
    };
  }

  // Otherwise redistribute refined words proportionally across the exact line bbox
  const totalChars = tokens.reduce((sum, token) => sum + token.length, 0) + Math.max(0, tokens.length - 1) * 0.45;
  const lineWidth = Math.max(0.001, line.bbox.x1 - line.bbox.x0);
  let cursor = line.bbox.x0;

  const words: LiveTextWord[] = tokens.map((token, idx) => {
    const tokenRatio = token.length / Math.max(1, totalChars);
    const spaceRatio = idx < tokens.length - 1 ? 0.45 / Math.max(1, totalChars) : 0;
    const x0 = clamp01(cursor);
    const x1 = idx === tokens.length - 1 ? line.bbox.x1 : clamp01(cursor + lineWidth * tokenRatio);
    cursor += lineWidth * (tokenRatio + spaceRatio);
    return {
      text: token,
      bbox: {
        x0,
        y0: line.bbox.y0,
        x1: Math.max(x0 + 0.001, x1),
        y1: line.bbox.y1,
      },
      confidence: line.confidence,
    };
  });

  return {
    ...line,
    text: cleanText,
    words,
  };
}

export function hasActiveGeminiVisionKey(): boolean {
  return getActiveGeminiKeys().some(
    (k) =>
      !k.provider ||
      k.provider === 'gemini' ||
      k.key.trim().startsWith('AIzaSy') ||
      k.key.trim().startsWith('AQ.') ||
      !k.key.trim().startsWith('sk-')
  );
}

function buildSyntheticLinesFromPlainText(text: string): LiveTextLine[] {
  const rawLines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (rawLines.length === 0) return [];

  const topPad = 0.05;
  const bottomPad = 0.05;
  const usableHeight = Math.max(0.1, 1 - topPad - bottomPad);
  const slotHeight = usableHeight / rawLines.length;
  const lineHeight = Math.min(0.08, Math.max(0.018, slotHeight * 0.78));

  return rawLines.map((lineText, idx) => {
    const y0 = clamp01(topPad + idx * slotHeight);
    const y1 = clamp01(Math.min(0.98, y0 + lineHeight));
    const baseLine: LiveTextLine = {
      text: lineText,
      bbox: { x0: 0.04, y0, x1: 0.96, y1 },
      words: [],
    };
    return applyRefinedLineText(baseLine, lineText);
  });
}

async function tryGeminiVisionFallback(
  canvas: HTMLCanvasElement,
  originalImageUrl: string,
  signal?: AbortSignal
): Promise<LiveTextResult | null> {
  if (signal?.aborted) throw createAbortError();
  if (!hasActiveGeminiVisionKey()) return null;

  let dataUrl = '';
  try {
    dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    if (originalImageUrl.startsWith('data:image/')) {
      dataUrl = originalImageUrl;
    }
  }
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;

  try {
    const res = await extractTextFromImageWithFailover(dataUrl, signal);
    if (signal?.aborted) throw createAbortError();
    if (!res.success || res.noText || !res.text?.trim()) {
      return {
        lines: [],
        fullText: '',
        refined: true,
        updatedAt: Date.now(),
      };
    }

    const lines = buildSyntheticLinesFromPlainText(res.text);
    const fullText = lines.map((l) => l.text).join('\n');
    return {
      lines,
      fullText,
      refined: true,
      hasAccurateBBoxes: false,
      updatedAt: Date.now(),
    };
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) throw err;
    return null;
  }
}

async function tryRefineLinesWithAi(
  rawResult: LiveTextResult,
  cacheKey: string,
  options?: RecognizeLiveTextOptions
): Promise<LiveTextResult | null> {
  if (options?.signal?.aborted) return null;
  if (rawResult.refined || rawResult.lines.length === 0) return null;
  if (!hasActiveGeminiVisionKey()) return null;

  const targetCount = Math.min(rawResult.lines.length, MAX_REFINE_LINES);
  const inputLines = rawResult.lines.slice(0, targetCount).map((line) => line.text);

  options?.onRefiningStart?.();

  try {
    const refinedLinesPayload = await refineOcrLinesWithAi(inputLines, options?.signal);

    if (options?.signal?.aborted) return null;
    if (!refinedLinesPayload || refinedLinesPayload.length !== inputLines.length) {
      return null;
    }

    const updatedLines = rawResult.lines.map((line, index) => {
      if (index >= targetCount) return line;
      const candidate = refinedLinesPayload[index];
      if (typeof candidate !== 'string' || !candidate.trim()) return line;
      return applyRefinedLineText(line, candidate);
    });

    const refinedResult: LiveTextResult = {
      lines: updatedLines,
      fullText: updatedLines.map((l) => l.text).join('\n'),
      refined: true,
      hasAccurateBBoxes: rawResult.hasAccurateBBoxes ?? true,
      updatedAt: Date.now(),
    };

    await writeCache(cacheKey, refinedResult);
    if (!options?.signal?.aborted) {
      options?.onRefinedResult?.(refinedResult);
    }
    return refinedResult;
  } catch {
    // Non-blocking optional enhancement: fail silently if offline/quota/unsupported
    return null;
  } finally {
    if (!options?.signal?.aborted) {
      options?.onRefiningEnd?.();
    }
  }
}

// ---------------------------------------------------------------------------
// OCR Bounding-Box Sanitization & False-Positive Filtering
// ---------------------------------------------------------------------------

function isValidOcrWord(
  wordText: string,
  wb: { x0: number; y0: number; x1: number; y1: number },
  confidence: number | undefined,
  canvasWidth: number,
  canvasHeight: number
): boolean {
  if (!wordText || MASKED_DOTS_ONLY_REGEX.test(wordText)) return false;
  if (!wb || wb.x1 <= wb.x0 || wb.y1 <= wb.y0) return false;

  const conf = typeof confidence === 'number' && Number.isFinite(confidence) ? confidence : 100;
  const alnumCount = (wordText.match(ALNUM_GLOBAL_REGEX) || []).length;
  const effectiveMinConf = alnumCount >= 3 ? MIN_MULTI_CHAR_WORD_CONFIDENCE : MIN_WORD_CONFIDENCE;
  if (conf < effectiveMinConf) return false;

  const boxW = wb.x1 - wb.x0;
  const boxH = wb.y1 - wb.y0;
  const normW = boxW / canvasWidth;
  const normH = boxH / canvasHeight;

  // Reject sub-pixel specks and abnormally huge photo/graphic false positives
  if (normH < 0.003 || boxH < 4 || boxW < 2) return false;
  if (normH > 0.22 && conf < 85) return false;
  if (normW > 0.92 && wordText.length < 4) return false;

  const hasAlnum = ALNUM_REGEX.test(wordText);
  if (!hasAlnum) {
    // Allow high-confidence short punctuation connectors (e.g. ":", "-", "/") only
    if (wordText.length > 2 || conf < 80) return false;
  }
  // Reject noisy symbol-heavy hallucinations from UI icons/borders (e.g. "=[}", "~|_a")
  if (wordText.length >= 3 && alnumCount / wordText.length < 0.45 && conf < 78) return false;

  // Reject wildly stretched boxes (hallucinations spanning blank margins or photos)
  const charCount = Math.max(1, wordText.length);
  const perCharAspect = boxW / (boxH * charCount);
  if (perCharAspect > 3.6 && conf < 84) return false;

  // Reject thin vertical border/hairline noise (e.g. "|" or "/" from photo edges)
  if (!hasAlnum && boxH / Math.max(1, boxW) > 4) return false;

  return true;
}

function buildValidatedLineSegment(
  segmentWords: LiveTextWord[],
  fallbackLineConfidence: number | undefined
): LiveTextLine | null {
  if (segmentWords.length === 0) return null;

  const text = segmentWords.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  // Must contain at least one real letter or digit
  const alnumMatches = text.match(ALNUM_GLOBAL_REGEX);
  const alnumCount = alnumMatches ? alnumMatches.length : 0;
  if (alnumCount === 0) return null;

  const confValues = segmentWords
    .map((w) => w.confidence)
    .filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
  const avgConf =
    confValues.length > 0
      ? confValues.reduce((sum, c) => sum + c, 0) / confValues.length
      : typeof fallbackLineConfidence === 'number' && Number.isFinite(fallbackLineConfidence)
      ? fallbackLineConfidence
      : 100;

  if (avgConf < MIN_LINE_CONFIDENCE) return null;

  const nonSpaceLen = text.replace(/\s+/g, '').length;
  if (nonSpaceLen >= 3 && alnumCount / nonSpaceLen < 0.35 && avgConf < 75) {
    return null;
  }

  // Tight bounding box strictly from surviving valid words
  let x0 = 1;
  let y0 = 1;
  let x1 = 0;
  let y1 = 0;
  for (const w of segmentWords) {
    if (w.bbox.x0 < x0) x0 = w.bbox.x0;
    if (w.bbox.y0 < y0) y0 = w.bbox.y0;
    if (w.bbox.x1 > x1) x1 = w.bbox.x1;
    if (w.bbox.y1 > y1) y1 = w.bbox.y1;
  }

  const normW = x1 - x0;
  const normH = y1 - y0;
  if (normW <= 0 || normH <= 0) return null;

  // Reject isolated single-character low-confidence noise (common over ID photos/seals)
  if (nonSpaceLen === 1 && (avgConf < MIN_SINGLE_CHAR_CONFIDENCE || normH > 0.14 || normH < 0.008)) {
    return null;
  }

  // Reject abnormally huge boxes covering >30% of the image area or >22% height
  if (normH > 0.22 && (avgConf < 82 || text.length > 20)) return null;
  if (normW * normH > 0.30) return null;

  return {
    text,
    bbox: {
      x0: clamp01(x0),
      y0: clamp01(y0),
      x1: clamp01(x1),
      y1: clamp01(y1),
    },
    words: segmentWords,
    confidence: avgConf,
  };
}

export function splitWordsIntoLineSegments(words: LiveTextWord[]): LiveTextWord[][] {
  if (words.length <= 1) return words.length === 1 ? [words] : [];

  const sorted = [...words].sort((a, b) => a.bbox.x0 - b.bbox.x0);
  const avgHeight =
    sorted.reduce((sum, w) => sum + (w.bbox.y1 - w.bbox.y0), 0) / sorted.length;
  // Split across table/column gaps (e.g. Excel cells: SKU | Barcode | Product | Unit | Qty)
  const maxGap = Math.max(avgHeight * 2.2, 0.045);

  const segments: LiveTextWord[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const gap = curr.bbox.x0 - prev.bbox.x1;
    if (gap > maxGap) {
      segments.push([curr]);
    } else {
      segments[segments.length - 1].push(curr);
    }
  }
  return segments;
}

// ---------------------------------------------------------------------------
// Main Live Text Recognition & Background Prefetch
// ---------------------------------------------------------------------------

function awaitWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function isLowPowerModeEnabled(): boolean {
  return typeof document !== 'undefined' && document.documentElement?.dataset?.lowPower === 'true';
}

function scheduleIdleTask(callback: () => void): void {
  if (typeof window === 'undefined') return;
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(() => callback(), { timeout: 120 });
  } else {
    window.setTimeout(callback, 60);
  }
}

interface NativeDetectedText {
  rawValue?: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
}

interface NativeTextDetectorCtor {
  new (): { detect: (source: CanvasImageSource) => Promise<NativeDetectedText[]> };
}

async function tryNativeTextDetector(
  canvas: HTMLCanvasElement,
  normWidth: number,
  normHeight: number,
  pad: number,
  signal?: AbortSignal
): Promise<LiveTextResult | null> {
  try {
    const Detector = (globalThis as unknown as { TextDetector?: NativeTextDetectorCtor }).TextDetector;
    if (typeof Detector !== 'function') return null;
    if (signal?.aborted) throw createAbortError();

    const detector = new Detector();
    const detected = await withTimeout(
      detector.detect(canvas),
      4000,
      'Native TextDetector timeout',
      signal
    );
    if (!Array.isArray(detected) || detected.length === 0) return null;

    const lines: LiveTextLine[] = [];
    for (const item of detected) {
      const text = (item?.rawValue || '').replace(/\s+/g, ' ').trim();
      const box = item?.boundingBox;
      if (!text || MASKED_DOTS_ONLY_REGEX.test(text) || !box || box.width <= 0 || box.height <= 0) continue;
      if (!ALNUM_REGEX.test(text)) continue;

      const x0 = clamp01(Math.max(0, box.x - pad) / normWidth);
      const y0 = clamp01(Math.max(0, box.y - pad) / normHeight);
      const x1 = clamp01(Math.min(normWidth, box.x + box.width - pad) / normWidth);
      const y1 = clamp01(Math.min(normHeight, box.y + box.height - pad) / normHeight);
      if (x1 <= x0 || y1 <= y0) continue;

      const baseLine: LiveTextLine = {
        text,
        bbox: { x0, y0, x1, y1 },
        words: [],
        confidence: 95,
      };
      lines.push(applyRefinedLineText(baseLine, text));
    }

    if (lines.length === 0) return null;

    lines.sort((a, b) => {
      const yDiff = a.bbox.y0 - b.bbox.y0;
      const avgHeight = ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2;
      if (Math.abs(yDiff) > avgHeight * 0.5) return yDiff;
      return a.bbox.x0 - b.bbox.x0;
    });

    return {
      lines,
      fullText: lines.map((l) => l.text).join('\n'),
      refined: false,
      hasAccurateBBoxes: true,
      engine: 'native',
      updatedAt: Date.now(),
    };
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) throw err;
    return null;
  }
}


const GEMINI_FAST_VISION_EDGE = 2560;

export interface SpatialTileSpec {
  yStart: number;
  yEnd: number;
  xStart?: number;
  xEnd?: number;
}

/**
 * Adaptive 2D band tiling for ultra-tall, ultra-wide, or ultra-high-res captures:
 * - Standard single-screen desktop/mobile captures (<=2200w & <=1800h, aspect < 1.55) use 1 full-frame
 *   MEDIA_RESOLUTION_HIGH call (avoids 429 RPM bursts, halves quota usage, eliminates seam clipping).
 * - Ultra-tall scrolling captures (aspect >= 1.55 & height >= 1400) split into 3 overlapping vertical bands.
 * - Ultra-wide landscape tables/spreadsheets (width >= 2000 & width/height >= 2.1) split into 2 overlapping left/right bands.
 * - Ultra-large 4K/HiDPI captures (>2200w or >1800h) split into 2 overlapping horizontal bands.
 */
export function computeSpatialTiles(width: number, height: number): SpatialTileSpec[] {
  if (height >= 1400 && height / Math.max(1, width) >= 1.55) {
    return [
      { yStart: 0, yEnd: 0.38 },
      { yStart: 0.31, yEnd: 0.69 },
      { yStart: 0.62, yEnd: 1 },
    ];
  }
  if (width >= 2000 && width / Math.max(1, height) >= 2.1) {
    return [
      { yStart: 0, yEnd: 1, xStart: 0, xEnd: 0.54 },
      { yStart: 0, yEnd: 1, xStart: 0.46, xEnd: 1 },
    ];
  }
  if (width > 2200 || height > 1800) {
    return [
      { yStart: 0, yEnd: 0.54 },
      { yStart: 0.46, yEnd: 1 },
    ];
  }
  return [{ yStart: 0, yEnd: 1 }];
}

/**
 * Remaps tile-local [ymin, xmin, ymax, xmax] (0..1000) coordinates back to full-frame [0..1000]
 * and deduplicates overlapping seam blocks (always preserving the longer, unclipped line).
 */
export function mergeTiledGeminiBlocks(
  tileResults: ReadonlyArray<{
    tile: SpatialTileSpec;
    blocks: ReadonlyArray<{ text: string; box: [number, number, number, number] }>;
  }>
): Array<{ text: string; box: [number, number, number, number] }> {
  const remapped: Array<{
    text: string;
    box: [number, number, number, number];
    nearInteriorSeam: boolean;
  }> = [];

  for (const { tile, blocks } of tileResults) {
    const xStart = tile.xStart ?? 0;
    const xEnd = tile.xEnd ?? 1;
    const spanX = Math.max(0.01, xEnd - xStart);
    const spanY = Math.max(0.01, tile.yEnd - tile.yStart);
    const hasTopSeam = tile.yStart > 0;
    const hasBottomSeam = tile.yEnd < 1;
    const hasLeftSeam = xStart > 0;
    const hasRightSeam = xEnd < 1;
    for (const block of blocks) {
      const [ty0, tx0, ty1, tx1] = block.box;
      const fullY0 = Math.max(0, Math.min(1000, Math.round((tile.yStart + (ty0 / 1000) * spanY) * 1000)));
      const fullY1 = Math.max(fullY0 + 1, Math.min(1000, Math.round((tile.yStart + (ty1 / 1000) * spanY) * 1000)));
      const fullX0 = Math.max(0, Math.min(1000, Math.round((xStart + (tx0 / 1000) * spanX) * 1000)));
      const fullX1 = Math.max(fullX0 + 1, Math.min(1000, Math.round((xStart + (tx1 / 1000) * spanX) * 1000)));
      const nearInteriorSeam =
        (hasTopSeam && ty0 <= 12) ||
        (hasBottomSeam && ty1 >= 988) ||
        (hasLeftSeam && tx0 <= 12) ||
        (hasRightSeam && tx1 >= 988);
      remapped.push({
        text: block.text,
        box: [fullY0, fullX0, fullY1, fullX1],
        nearInteriorSeam,
      });
    }
  }

  const merged: typeof remapped = [];
  for (const cand of remapped) {
    const [ay0, ax0, ay1, ax1] = cand.box;
    const areaA = Math.max(1, (ax1 - ax0) * (ay1 - ay0));
    const normA = cand.text.toLowerCase().replace(/\s+/g, ' ').trim();

    const dupIdx = merged.findIndex((prev) => {
      const [by0, bx0, by1, bx1] = prev.box;
      const ix = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
      const iy = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
      const inter = ix * iy;
      if (inter <= 0) return false;
      const areaB = Math.max(1, (bx1 - bx0) * (by1 - by0));
      const iou = inter / (areaA + areaB - inter);
      const overlapMin = inter / Math.min(areaA, areaB);
      const normB = prev.text.toLowerCase().replace(/\s+/g, ' ').trim();
      if (normA === normB && (iou >= 0.35 || overlapMin >= 0.55)) return true;
      if ((iou >= 0.55 || overlapMin >= 0.72) && (normA.includes(normB) || normB.includes(normA))) return true;
      return iou >= 0.72;
    });

    if (dupIdx === -1) {
      merged.push(cand);
    } else {
      const existing = merged[dupIdx];
      const candBetter =
        (existing.nearInteriorSeam && !cand.nearInteriorSeam) ||
        (existing.nearInteriorSeam === cand.nearInteriorSeam && cand.text.length > existing.text.length);
      if (candBetter) {
        merged[dupIdx] = cand;
      }
    }
  }

  return merged.map(({ text, box }) => ({ text, box }));
}

interface ImagePixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

function buildProportionalWords(text: string, bbox: LiveTextBBox): LiveTextWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const totalChars = Math.max(
    1,
    tokens.reduce((sum, tk) => sum + tk.length, 0) + Math.max(0, tokens.length - 1) * 0.45
  );
  const lineWidth = Math.max(0.002, bbox.x1 - bbox.x0);
  let cursor = bbox.x0;
  return tokens.map((tk, idx) => {
    const wFrac = tk.length / totalChars;
    const wx0 = clamp01(cursor);
    const wx1 = idx === tokens.length - 1 ? bbox.x1 : clamp01(cursor + lineWidth * wFrac);
    cursor = wx1 + lineWidth * (0.45 / totalChars);
    return {
      text: tk,
      bbox: { x0: wx0, y0: bbox.y0, x1: Math.max(wx0 + 0.001, wx1), y1: bbox.y1 },
      confidence: 98,
    };
  });
}

function medianChannel(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

/**
 * Pure local ink-contrast pixel snapper & per-word gap segmenter.
 * Refines approximate LLM 0..1000 bounding boxes onto real glyph pixels on Dark/Light/colored UIs,
 * preserving Vietnamese diacritics (ệ, ấ, ộ), trimming empty overhang, and avoiding adjacent icons.
 */
export function snapLineAndWordsToPixels(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  text: string,
  approxBBox: LiveTextBBox
): { bbox: LiveTextBBox; words: LiveTextWord[] } {
  const fallback = () => ({ bbox: approxBBox, words: buildProportionalWords(text, approxBBox) });
  if (!rgba || imgW < 8 || imgH < 8 || rgba.length < imgW * imgH * 4) return fallback();

  const bx0 = Math.max(0, Math.min(imgW - 1, Math.round(approxBBox.x0 * imgW)));
  const by0 = Math.max(0, Math.min(imgH - 1, Math.round(approxBBox.y0 * imgH)));
  const bx1 = Math.max(bx0 + 1, Math.min(imgW - 1, Math.round(approxBBox.x1 * imgW)));
  const by1 = Math.max(by0 + 1, Math.min(imgH - 1, Math.round(approxBBox.y1 * imgH)));
  const bw = Math.max(4, bx1 - bx0);
  const bh = Math.max(4, by1 - by0);

  const padX = Math.max(8, Math.min(Math.round(bh * 1.4), Math.round(bw * 0.38)));
  const padY = Math.max(4, Math.min(14, Math.round(bh * 0.42)));
  const rx0 = Math.max(0, bx0 - padX);
  const ry0 = Math.max(0, by0 - padY);
  const rx1 = Math.min(imgW - 1, bx1 + padX);
  const ry1 = Math.min(imgH - 1, by1 + padY);

  // Estimate local background RGB from 2px immediately above & below [by0..by1] across [bx0..bx1].
  // Staying within 2px keeps samples INSIDE pill buttons/cells (using the button's surface as background)
  // while avoiding glyph cap/baseline pixels on by0/by1 themselves.
  const bgRs: number[] = [];
  const bgGs: number[] = [];
  const bgBs: number[] = [];
  const stepX = Math.max(1, Math.floor((bx1 - bx0 + 1) / 36));
  const bgTopY = Math.max(0, by0 - 2);
  const bgBotY = Math.min(imgH - 1, by1 + 2);
  for (const rowY of [bgTopY, bgBotY]) {
    for (let x = bx0; x <= bx1; x += stepX) {
      const idx = (rowY * imgW + x) * 4;
      bgRs.push(rgba[idx]);
      bgGs.push(rgba[idx + 1]);
      bgBs.push(rgba[idx + 2]);
    }
  }
  const bgR = medianChannel(bgRs);
  const bgG = medianChannel(bgGs);
  const bgB = medianChannel(bgBs);

  const inkDist = (x: number, y: number): number => {
    const idx = (y * imgW + x) * 4;
    const dr = Math.abs(rgba[idx] - bgR);
    const dg = Math.abs(rgba[idx + 1] - bgG);
    const db = Math.abs(rgba[idx + 2] - bgB);
    return dr * 0.3 + dg * 0.59 + db * 0.11 + Math.max(dr, dg, db) * 0.35;
  };

  // Measure peak ink contrast inside the core LLM box
  let maxDist = 0;
  for (let y = by0; y <= by1; y += 1) {
    for (let x = bx0; x <= bx1; x += 1) {
      const d = inkDist(x, y);
      if (d > maxDist) maxDist = d;
    }
  }
  const bgLum = bgR * 0.299 + bgG * 0.587 + bgB * 0.114;
  const isDarkSurface = bgLum < 68;
  const minPeakDist = isDarkSurface ? 13 : 20;
  if (maxDist < minPeakDist) return fallback();
  const inkThresh = isDarkSurface
    ? Math.max(12, Math.min(44, maxDist * 0.28))
    : Math.max(18, Math.min(48, maxDist * 0.34));

  // 1. Vertical ink projection: expand outward from core center, bridging Vietnamese diacritic gaps
  //    while ignoring solid outer UI borders/pill edges (>= 88% row fill outside [by0..by1]).
  const coreX0 = Math.max(rx0, bx0 - Math.round(bh * 0.35));
  const coreX1 = Math.min(rx1, bx1 + Math.round(bh * 0.35));
  const coreSpanW = Math.max(1, coreX1 - coreX0 + 1);
  const winH = ry1 - ry0 + 1;
  const rowInk = new Int32Array(winH);
  for (let y = ry0; y <= ry1; y += 1) {
    let count = 0;
    for (let x = coreX0; x <= coreX1; x += 1) {
      if (inkDist(x, y) >= inkThresh) count += 1;
    }
    const isOuterBorder = (y < by0 || y > by1) && count >= coreSpanW * 0.88 && coreSpanW >= 18;
    rowInk[y - ry0] = isOuterBorder ? 0 : count;
  }

  // Find vertical seed inside [by0..by1]
  let peakRow = -1;
  let peakCount = 0;
  for (let y = by0; y <= by1; y += 1) {
    const c = rowInk[y - ry0];
    if (c > peakCount) {
      peakCount = c;
      peakRow = y;
    }
  }
  if (peakRow < 0 || peakCount === 0) return fallback();

  const maxVertGap = Math.max(3, Math.min(6, Math.round(bh * 0.28)));
  let sy0 = peakRow;
  let gap = 0;
  for (let y = peakRow - 1; y >= ry0; y -= 1) {
    if (rowInk[y - ry0] >= 1) {
      sy0 = y;
      gap = 0;
    } else {
      gap += 1;
      if (gap > maxVertGap) break;
    }
  }
  let sy1 = peakRow;
  gap = 0;
  for (let y = peakRow + 1; y <= ry1; y += 1) {
    if (rowInk[y - ry0] >= 1) {
      sy1 = y;
      gap = 0;
    } else {
      gap += 1;
      if (gap > maxVertGap) break;
    }
  }
  const snappedH = Math.max(4, sy1 - sy0 + 1);
  // Guardrail: never bloat vertically into surrounding button/card chrome
  if (snappedH > bh * 1.55) return fallback();

  // 2. Horizontal ink projection inside [sy0..sy1]
  // Guard against pill/button surface-color steps outside [bx0..bx1]: stepping off a white pill
  // onto a gray segmented bar creates solid full-height columns that ALSO extend above sy0 and below sy1
  // (unlike real glyphs such as 'T'/'I' which have background above sy0 and below sy1).
  const winW = rx1 - rx0 + 1;
  const colInk = new Int32Array(winW);
  const aboveY = Math.max(0, sy0 - 2);
  const belowY = Math.min(imgH - 1, sy1 + 2);
  for (let x = rx0; x <= rx1; x += 1) {
    let count = 0;
    for (let y = sy0; y <= sy1; y += 1) {
      if (inkDist(x, y) >= inkThresh) count += 1;
    }
    const continuesVertically =
      inkDist(x, aboveY) >= inkThresh && inkDist(x, belowY) >= inkThresh;
    const isSurfaceStep =
      (x < bx0 || x > bx1) && count >= snappedH * 0.82 && snappedH >= 8 && continuesVertically;
    colInk[x - rx0] = isSurfaceStep ? 0 : count;
  }

  // Collect contiguous horizontal ink runs
  const runs: Array<{ x0: number; x1: number }> = [];
  let runStart = -1;
  for (let x = rx0; x <= rx1; x += 1) {
    if (colInk[x - rx0] >= 1) {
      if (runStart < 0) runStart = x;
    } else if (runStart >= 0) {
      runs.push({ x0: runStart, x1: x - 1 });
      runStart = -1;
    }
  }
  if (runStart >= 0) runs.push({ x0: runStart, x1: rx1 });
  if (runs.length === 0) return fallback();

  // Seed with runs overlapping the original LLM box; expand across small intra-word char gaps only
  const included: boolean[] = Array.from({ length: runs.length }, () => false);
  let anySeed = false;
  for (let i = 0; i < runs.length; i += 1) {
    if (runs[i].x1 >= bx0 && runs[i].x0 <= bx1) {
      included[i] = true;
      anySeed = true;
    }
  }
  if (!anySeed) return fallback();

  const maxCharExtendGap = Math.max(3, Math.round(snappedH * 0.34));
  const maxOutwardReach = Math.max(6, Math.round(snappedH * 0.95));
  // Expand left for clipped leading letters (e.g. 'T' in 'To-do', 'G' in 'Giao diện') without crossing into icons/tabs
  for (let i = runs.length - 2; i >= 0; i -= 1) {
    if (!included[i] && included[i + 1]) {
      if (runs[i + 1].x0 - runs[i].x1 <= maxCharExtendGap && bx0 - runs[i].x0 <= maxOutwardReach) {
        included[i] = true;
      }
    }
  }
  // Expand right for clipped trailing letters (e.g. 'n' in 'Giao diện')
  for (let i = 1; i < runs.length; i += 1) {
    if (!included[i] && included[i - 1]) {
      if (runs[i].x0 - runs[i - 1].x1 <= maxCharExtendGap && runs[i].x1 - bx1 <= maxOutwardReach) {
        included[i] = true;
      }
    }
  }

  const selectedRuns = runs.filter((_r, idx) => included[idx]);
  if (selectedRuns.length === 0) return fallback();

  // Trim accidental leading UI icon (e.g. envelope icon next to "Gửi mail") if LLM bbox overlapped it:
  // when the first word has >= 2 chars, a square-ish leading blob separated by a wide icon gap (>= 0.45*h)
  // from the actual text cannot be the first word itself.
  const trimmedTokens = text.split(/\s+/).filter(Boolean);
  const iconGapThresh = Math.max(5, Math.round(snappedH * 0.45));
  if (trimmedTokens.length > 0 && trimmedTokens[0].length >= 2 && selectedRuns.length >= 2) {
    let splitIdx = -1;
    for (let i = 0; i < selectedRuns.length - 1; i += 1) {
      const gap = selectedRuns[i + 1].x0 - selectedRuns[i].x1 - 1;
      if (gap >= iconGapThresh) {
        splitIdx = i;
        break;
      }
    }
    if (splitIdx >= 0) {
      const leftClusterW = selectedRuns[splitIdx].x1 - selectedRuns[0].x0 + 1;
      const rightSpanW = selectedRuns[selectedRuns.length - 1].x1 - selectedRuns[splitIdx + 1].x0 + 1;
      if (leftClusterW <= snappedH * 1.45 && rightSpanW >= snappedH * 1.6) {
        selectedRuns.splice(0, splitIdx + 1);
      }
    }
  }

  const sx0 = selectedRuns[0].x0;
  const sx1 = selectedRuns[selectedRuns.length - 1].x1;
  if (sx1 <= sx0) return fallback();

  // Guardrail: never collapse to a tiny speck or bloat horizontally into neighboring UI controls
  const snappedW = sx1 - sx0 + 1;
  if (snappedW < bw * 0.25 || snappedH < bh * 0.4 || snappedW > bw * 1.75) return fallback();

  const pad = 1;
  const finalX0 = clamp01((sx0 - pad) / imgW);
  const finalY0 = clamp01((sy0 - pad) / imgH);
  const finalX1 = clamp01((sx1 + 1 + pad) / imgW);
  const finalY1 = clamp01((sy1 + 1 + pad) / imgH);
  const snappedLineBBox: LiveTextBBox = { x0: finalX0, y0: finalY0, x1: finalX1, y1: finalY1 };

  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) {
    return {
      bbox: snappedLineBBox,
      words: [
        {
          text: tokens[0] || text,
          bbox: snappedLineBBox,
          confidence: 98,
        },
      ],
    };
  }

  // 3. Per-word ink-gap segmentation inside [sx0..sx1]
  const valleys: Array<{ start: number; end: number; width: number; center: number }> = [];
  let vStart = -1;
  for (let x = sx0; x <= sx1; x += 1) {
    if (colInk[x - rx0] === 0) {
      if (vStart < 0) vStart = x;
    } else if (vStart >= 0) {
      const vEnd = x - 1;
      valleys.push({ start: vStart, end: vEnd, width: vEnd - vStart + 1, center: (vStart + vEnd) / 2 });
      vStart = -1;
    }
  }

  const totalChars = Math.max(
    1,
    tokens.reduce((sum, tk) => sum + tk.length, 0) + (tokens.length - 1) * 0.45
  );
  const searchRadius = Math.max(10, Math.round(snappedW * 0.18));
  const splitCols: number[] = [];
  let accChars = 0;
  let prevSplitX = sx0;
  let allSplitsMatched = true;

  for (let i = 0; i < tokens.length - 1; i += 1) {
    accChars += tokens[i].length + 0.225;
    const expectedX = sx0 + (accChars / totalChars) * snappedW;
    accChars += 0.225;

    let bestValley: (typeof valleys)[number] | null = null;
    let bestScore = -Infinity;
    for (const v of valleys) {
      if (v.start <= prevSplitX || v.end >= sx1) continue;
      if (v.width < 2) continue;
      const dist = Math.abs(v.center - expectedX);
      if (dist > searchRadius) continue;
      // Prefer wider valleys closer to the expected character-proportion split
      const score = v.width * 2.5 - dist * 0.35;
      if (score > bestScore) {
        bestScore = score;
        bestValley = v;
      }
    }
    if (!bestValley) {
      allSplitsMatched = false;
      break;
    }
    splitCols.push(Math.round(bestValley.center));
    prevSplitX = bestValley.end;
  }

  if (!allSplitsMatched) {
    return { bbox: snappedLineBBox, words: buildProportionalWords(text, snappedLineBBox) };
  }

  const bounds = [sx0, ...splitCols, sx1 + 1];
  const words: LiveTextWord[] = tokens.map((tk, i) => {
    let wx0 = bounds[i];
    let wx1 = bounds[i + 1] - 1;
    while (wx0 < wx1 && colInk[wx0 - rx0] === 0) wx0 += 1;
    while (wx1 > wx0 && colInk[wx1 - rx0] === 0) wx1 -= 1;
    return {
      text: tk,
      bbox: {
        x0: clamp01((wx0 - pad) / imgW),
        y0: finalY0,
        x1: Math.max(clamp01((wx0 - pad) / imgW) + 0.001, clamp01((wx1 + 1 + pad) / imgW)),
        y1: finalY1,
      },
      confidence: 98,
    };
  });

  return { bbox: snappedLineBBox, words };
}

function encodeCanvasForVision(canvas: HTMLCanvasElement): string {
  // Prefer lossless PNG when compact (<= 700KB), else crisp high-quality WebP (~45% smaller payload, faster upload)
  try {
    const png = canvas.toDataURL('image/png');
    if (png.startsWith('data:image/png') && png.length <= 700_000) return png;
  } catch {
    // Fall through to high-quality WebP
  }
  try {
    const webp = canvas.toDataURL('image/webp', 0.95);
    if (webp.startsWith('data:image/webp') && webp.length <= 1_400_000) return webp;
  } catch {
    // Fall through to JPEG
  }
  return canvas.toDataURL('image/jpeg', 0.94);
}

async function loadImageForVisionAndPixels(
  imageUrl: string,
  signal?: AbortSignal
): Promise<{
  tiles: Array<{ tile: SpatialTileSpec; dataUrl: string }>;
  pixels: ImagePixelBuffer | null;
}> {
  if (signal?.aborted) return { tiles: [], pixels: null };
  const fallbackSingle = (): Array<{ tile: SpatialTileSpec; dataUrl: string }> =>
    imageUrl.startsWith('data:image/') ? [{ tile: { yStart: 0, yEnd: 1 }, dataUrl: imageUrl }] : [];

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = imageUrl;
    });
    if (signal?.aborted) return { tiles: [], pixels: null };
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const maxDim = Math.max(1, natW, natH);
    const scale = Math.min(1, GEMINI_FAST_VISION_EDGE / maxDim);
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    try {
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        return { tiles: fallbackSingle(), pixels: null };
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);

      let pixels: ImagePixelBuffer | null = null;
      try {
        const imgData = ctx.getImageData(0, 0, w, h);
        pixels = { data: imgData.data, width: w, height: h };
      } catch {
        pixels = null;
      }

      const tileSpecs = computeSpatialTiles(w, h);
      if (tileSpecs.length === 1) {
        const canFastPass =
          scale === 1 &&
          (imageUrl.startsWith('data:image/png') ||
            imageUrl.startsWith('data:image/webp') ||
            imageUrl.startsWith('data:image/jpeg')) &&
          imageUrl.length <= 1_400_000;
        return {
          tiles: [{ tile: tileSpecs[0], dataUrl: canFastPass ? imageUrl : encodeCanvasForVision(c) }],
          pixels,
        };
      }

      const tiles: Array<{ tile: SpatialTileSpec; dataUrl: string }> = [];
      for (const tile of tileSpecs) {
        const sx = Math.max(0, Math.floor((tile.xStart ?? 0) * w));
        const ex = Math.min(w, Math.ceil((tile.xEnd ?? 1) * w));
        const tw = Math.max(1, ex - sx);
        const sy = Math.max(0, Math.floor(tile.yStart * h));
        const ey = Math.min(h, Math.ceil(tile.yEnd * h));
        const th = Math.max(1, ey - sy);
        const tc = document.createElement('canvas');
        tc.width = tw;
        tc.height = th;
        try {
          const tctx = tc.getContext('2d');
          if (!tctx) continue;
          tctx.fillStyle = '#ffffff';
          tctx.fillRect(0, 0, tw, th);
          tctx.drawImage(c, sx, sy, tw, th, 0, 0, tw, th);
          tiles.push({ tile, dataUrl: encodeCanvasForVision(tc) });
        } finally {
          tc.width = 0;
          tc.height = 0;
        }
      }
      return { tiles: tiles.length > 0 ? tiles : fallbackSingle(), pixels };
    } finally {
      c.width = 0;
      c.height = 0;
    }
  } catch {
    return { tiles: fallbackSingle(), pixels: null };
  }
}

/**
 * Rejects standalone UI icon hallucinations (e.g. paper-plane send buttons, envelope/gear/close icons
 * misread by Vision models as "A", "v", "x", "4", "7") while preserving real formatting toolbar rows
 * ("B I U S H1 H2 H3") and numeric counter badges.
 */
export function isLikelyNonTextIconBlock(
  candidate: { text: string; bbox: LiveTextBBox },
  allBlocks: ReadonlyArray<{ text: string; bbox: LiveTextBBox }>,
  pixels?: ImagePixelBuffer | null
): boolean {
  const text = candidate.text.trim();
  if (!text || MASKED_DOTS_ONLY_REGEX.test(text) || !ALNUM_REGEX.test(text)) return true;
  if (text.length > 2) return false;

  const ch = Math.max(1e-4, candidate.bbox.y1 - candidate.bbox.y0);

  // Check if this short token has a horizontal sibling on the same row (e.g. formatting toolbar B I U S H1 H2 H3)
  const hasSameRowSibling = allBlocks.some((other) => {
    if (other === candidate) return false;
    const oh = Math.max(1e-4, other.bbox.y1 - other.bbox.y0);
    const minH = Math.min(ch, oh);
    const maxH = Math.max(ch, oh);
    if (maxH / minH > 1.8) return false;
    const overlapY = Math.min(candidate.bbox.y1, other.bbox.y1) - Math.max(candidate.bbox.y0, other.bbox.y0);
    if (overlapY / minH < 0.45) return false;
    const gapX = Math.max(other.bbox.x0 - candidate.bbox.x1, candidate.bbox.x0 - other.bbox.x1);
    return gapX >= -minH * 0.2 && gapX <= minH * 5.2;
  });
  if (hasSameRowSibling) return false;

  // Isolated 1-character non-digit (e.g. "A", "v", "x", "o", "l", "I") with no horizontal neighbors is almost always an icon
  if (text.length === 1 && !/^[0-9]$/.test(text)) {
    return true;
  }

  // For isolated 1-2 char blocks (including icon-lookalike digits like "4"/"7" on a solid paper-plane/play button),
  // verify pixel fill density: solid filled geometric icons have much higher ink density than thin letter strokes.
  if (pixels && pixels.width >= 8 && pixels.height >= 8) {
    const px0 = Math.max(0, Math.min(pixels.width - 1, Math.round(candidate.bbox.x0 * pixels.width)));
    const py0 = Math.max(0, Math.min(pixels.height - 1, Math.round(candidate.bbox.y0 * pixels.height)));
    const px1 = Math.max(px0 + 1, Math.min(pixels.width - 1, Math.round(candidate.bbox.x1 * pixels.width)));
    const py1 = Math.max(py0 + 1, Math.min(pixels.height - 1, Math.round(candidate.bbox.y1 * pixels.height)));
    const bwPx = px1 - px0 + 1;
    const bhPx = py1 - py0 + 1;
    const aspectPx = bwPx / Math.max(1, bhPx);
    if (aspectPx >= 0.62 && aspectPx <= 1.65 && bwPx >= 6 && bhPx >= 6) {
      const bgRs: number[] = [];
      const bgGs: number[] = [];
      const bgBs: number[] = [];
      const topY = Math.max(0, py0 - 2);
      const botY = Math.min(pixels.height - 1, py1 + 2);
      for (const y of [topY, botY]) {
        for (let x = px0; x <= px1; x += 2) {
          const idx = (y * pixels.width + x) * 4;
          bgRs.push(pixels.data[idx]);
          bgGs.push(pixels.data[idx + 1]);
          bgBs.push(pixels.data[idx + 2]);
        }
      }
      const bgR = medianChannel(bgRs);
      const bgG = medianChannel(bgGs);
      const bgB = medianChannel(bgBs);
      let inkCount = 0;
      let maxDist = 0;
      const totalPx = bwPx * bhPx;
      for (let y = py0; y <= py1; y += 1) {
        for (let x = px0; x <= px1; x += 1) {
          const idx = (y * pixels.width + x) * 4;
          const dr = Math.abs(pixels.data[idx] - bgR);
          const dg = Math.abs(pixels.data[idx + 1] - bgG);
          const db = Math.abs(pixels.data[idx + 2] - bgB);
          const d = dr * 0.3 + dg * 0.59 + db * 0.11 + Math.max(dr, dg, db) * 0.35;
          if (d > maxDist) maxDist = d;
        }
      }
      if (maxDist < 18) return true;
      const thresh = Math.max(18, Math.min(48, maxDist * 0.34));
      for (let y = py0; y <= py1; y += 1) {
        for (let x = px0; x <= px1; x += 1) {
          const idx = (y * pixels.width + x) * 4;
          const dr = Math.abs(pixels.data[idx] - bgR);
          const dg = Math.abs(pixels.data[idx + 1] - bgG);
          const db = Math.abs(pixels.data[idx + 2] - bgB);
          const d = dr * 0.3 + dg * 0.59 + db * 0.11 + Math.max(dr, dg, db) * 0.35;
          if (d >= thresh) inkCount += 1;
        }
      }
      const fillRatio = inkCount / Math.max(1, totalPx);
      if (fillRatio >= 0.56 || fillRatio < 0.04) return true;
    }
  }

  return false;
}

async function tryGeminiVisionBBoxPrimary(
  imageUrl: string,
  signal?: AbortSignal
): Promise<LiveTextResult | null> {
  if (signal?.aborted) return null;
  if (!hasActiveGeminiVisionKey()) return null;

  let blocks: Awaited<ReturnType<typeof extractLiveTextBlocksWithGeminiFailover>> = null;
  let pixels: ImagePixelBuffer | null = null;
  let nativeGapFillPromise: Promise<LiveTextResult | null> | null = null;
  try {
    const loaded = await loadImageForVisionAndPixels(imageUrl, signal);
    if (loaded.tiles.length === 0 || signal?.aborted) return null;
    pixels = loaded.pixels;
    // Run OS-native TextDetector concurrently (40-80ms, 0ms added latency) when available to gap-fill any missed UI labels
    if (typeof (globalThis as unknown as { TextDetector?: unknown }).TextDetector === 'function') {
      nativeGapFillPromise = preprocessImageToCanvas(imageUrl, signal)
        .then(async ({ canvas, invertedCanvas, width, height, pad }) => {
          try {
            return await tryNativeTextDetector(canvas, width, height, pad, signal);
          } finally {
            canvas.width = 0;
            canvas.height = 0;
            if (invertedCanvas) {
              invertedCanvas.width = 0;
              invertedCanvas.height = 0;
            }
          }
        })
        .catch(() => null);
    }
    if (loaded.tiles.length === 1) {
      blocks = await extractLiveTextBlocksWithGeminiFailover(loaded.tiles[0].dataUrl, signal);
    } else {
      // Run up to 2 tiles concurrently when 2+ Gemini keys are active; stay sequential on single-key tiers to avoid 429
      type TileBlockList = NonNullable<Awaited<ReturnType<typeof extractLiveTextBlocksWithGeminiFailover>>>;
      const validTileOutputs: Array<{ tile: SpatialTileSpec; blocks: TileBlockList }> = [];
      const tileConcurrency = getActiveGeminiKeys().length >= 2 ? 2 : 1;
      let tileCursor = 0;
      const runTileWorker = async () => {
        while (tileCursor < loaded.tiles.length) {
          if (signal?.aborted) return;
          const item = loaded.tiles[tileCursor++];
          if (!item) continue;
          const tileBlocks = await extractLiveTextBlocksWithGeminiFailover(item.dataUrl, signal);
          if (tileBlocks) {
            validTileOutputs.push({ tile: item.tile, blocks: tileBlocks });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(tileConcurrency, loaded.tiles.length) }, () => runTileWorker()));
      if (validTileOutputs.length === loaded.tiles.length) {
        blocks = mergeTiledGeminiBlocks(validTileOutputs);
      } else if (!signal?.aborted) {
        // Never accept a half-scanned tiled image: fall back cleanly to a single full-frame scan
        const fullFrameBlocks = await extractLiveTextBlocksWithGeminiFailover(imageUrl, signal);
        blocks =
          fullFrameBlocks && fullFrameBlocks.length > 0
            ? fullFrameBlocks
            : validTileOutputs.length > 0
            ? mergeTiledGeminiBlocks(validTileOutputs)
            : null;
      }
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) throw err;
    return null;
  }
  if (!blocks || signal?.aborted) return null;

  const preliminary: Array<{ text: string; bbox: LiveTextBBox }> = [];
  for (const block of blocks) {
    const text = block.text.trim();
    if (!text || MASKED_DOTS_ONLY_REGEX.test(text) || !ALNUM_REGEX.test(text)) continue;
    const [ymin, xmin, ymax, xmax] = block.box;
    const x0 = clamp01(xmin / 1000);
    const y0 = clamp01(ymin / 1000);
    const x1 = clamp01(xmax / 1000);
    const y1 = clamp01(ymax / 1000);
    const normW = x1 - x0;
    const normH = y1 - y0;
    if (normW < 0.002 || normH < 0.002 || normH > 0.28 || normW * normH > 0.38) continue;
    preliminary.push({ text, bbox: { x0, y0, x1, y1 } });
  }

  const lines: LiveTextLine[] = [];
  const shouldYieldBatches = preliminary.length > 32;
  for (let i = 0; i < preliminary.length; i += 1) {
    if (signal?.aborted) return null;
    if (shouldYieldBatches && i > 0 && i % 24 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const item = preliminary[i];
    if (isLikelyNonTextIconBlock(item, preliminary, pixels)) continue;
    const snapped = pixels
      ? snapLineAndWordsToPixels(pixels.data, pixels.width, pixels.height, item.text, item.bbox)
      : { bbox: item.bbox, words: buildProportionalWords(item.text, item.bbox) };

    lines.push({
      text: item.text,
      bbox: snapped.bbox,
      words: snapped.words,
      confidence: 98,
    });
  }

  // Merge any clean non-overlapping text lines caught by native TextDetector that Gemini missed
  if (nativeGapFillPromise && !signal?.aborted) {
    const nativeFill = await nativeGapFillPromise.catch(() => null);
    if (nativeFill && nativeFill.lines.length > 0) {
      for (const cand of nativeFill.lines) {
        if (isLikelyNonTextIconBlock(cand, nativeFill.lines, pixels)) continue;
        const cArea = Math.max(1e-6, (cand.bbox.x1 - cand.bbox.x0) * (cand.bbox.y1 - cand.bbox.y0));
        const overlapsExisting = lines.some((existing) => {
          const ix = Math.max(0, Math.min(cand.bbox.x1, existing.bbox.x1) - Math.max(cand.bbox.x0, existing.bbox.x0));
          const iy = Math.max(0, Math.min(cand.bbox.y1, existing.bbox.y1) - Math.max(cand.bbox.y0, existing.bbox.y0));
          const inter = ix * iy;
          if (inter <= 0) return false;
          const eArea = Math.max(1e-6, (existing.bbox.x1 - existing.bbox.x0) * (existing.bbox.y1 - existing.bbox.y0));
          return inter / Math.min(cArea, eArea) >= 0.3;
        });
        if (!overlapsExisting) {
          lines.push(cand);
        }
      }
    }
  }

  // Sort top-to-bottom, then left-to-right for natural browser text selection order
  lines.sort((a, b) => {
    const yDiff = a.bbox.y0 - b.bbox.y0;
    const avgHeight = ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2;
    if (Math.abs(yDiff) > avgHeight * 0.5) return yDiff;
    return a.bbox.x0 - b.bbox.x0;
  });

  // Smart same-line fragment merging & deduplication: merges accidental tight splits on the same visual line
  // while keeping distinct toolbar buttons, badges, and table columns cleanly separated.
  const mergedLines: LiveTextLine[] = [];
  for (const current of lines) {
    const prev = mergedLines[mergedLines.length - 1];
    if (!prev) {
      mergedLines.push(current);
      continue;
    }
    const prevH = Math.max(0.001, prev.bbox.y1 - prev.bbox.y0);
    const currH = Math.max(0.001, current.bbox.y1 - current.bbox.y0);
    const minH = Math.min(prevH, currH);
    const maxH = Math.max(prevH, currH);
    const overlapY = Math.min(prev.bbox.y1, current.bbox.y1) - Math.max(prev.bbox.y0, current.bbox.y0);
    const sameRow = overlapY / minH >= 0.55 && maxH / minH <= 1.45;
    const gapX = current.bbox.x0 - prev.bbox.x1;

    if (sameRow) {
      const overlapX = Math.min(prev.bbox.x1, current.bbox.x1) - Math.max(prev.bbox.x0, current.bbox.x0);
      const currW = Math.max(0.001, current.bbox.x1 - current.bbox.x0);
      // Drop duplicate/overlapping fragment on the same spot
      if (overlapX / currW >= 0.72) {
        const prevLower = prev.text.toLowerCase();
        const currLower = current.text.toLowerCase();
        if (prevLower.includes(currLower)) continue;
        if (currLower.includes(prevLower) && current.text.length > prev.text.length) {
          mergedLines[mergedLines.length - 1] = current;
          continue;
        }
      }
      // Only fuse tightly adjacent fragments (<= 0.55x line height) so separate buttons never fuse
      if (gapX >= -minH * 0.15 && gapX <= minH * 0.55) {
        prev.text = `${prev.text} ${current.text}`.replace(/\s+/g, ' ').trim();
        prev.bbox = {
          x0: Math.min(prev.bbox.x0, current.bbox.x0),
          y0: Math.min(prev.bbox.y0, current.bbox.y0),
          x1: Math.max(prev.bbox.x1, current.bbox.x1),
          y1: Math.max(prev.bbox.y1, current.bbox.y1),
        };
        prev.words = [...prev.words, ...current.words];
        continue;
      }
    }
    mergedLines.push(current);
  }

  return {
    lines: mergedLines,
    fullText: mergedLines.map((l) => l.text).join('\n'),
    refined: true,
    hasAccurateBBoxes: true,
    bboxCalibrated: true,
    wordPixelSnapped: Boolean(pixels),
    engine: 'gemini',
    updatedAt: Date.now(),
  };
}

async function executeOcrPipeline(
  cacheKey: string,
  imageUrl: string,
  options?: {
    signal?: AbortSignal;
    allowGeminiFallback?: boolean;
  }
): Promise<LiveTextResult> {
  const signal = options?.signal;
  if (signal?.aborted) throw createAbortError();

  // 0. Ultra-accurate & fast Gemini Vision BBox OCR primary path when user has an active Gemini API key (~1.2-2.2s, 99%+ Vietnamese & small-UI coverage)
  if (options?.allowGeminiFallback !== false && hasActiveGeminiVisionKey()) {
    const visionPrimary = await tryGeminiVisionBBoxPrimary(imageUrl, signal);
    if (signal?.aborted) throw createAbortError();
    if (visionPrimary && visionPrimary.lines.length > 0) {
      await writeCache(cacheKey, visionPrimary);
      return visionPrimary;
    }
  }

  // 1. Preprocess image on detached canvas (downscaled <= 1800px, 16px quiet border, adaptive contrast + dual-polarity for mixed UI)
  const { canvas, invertedCanvas, width, height, pad } = await preprocessImageToCanvas(imageUrl, signal);
  try {
    if (signal?.aborted) throw createAbortError();

    // 1.5 Ultra-fast OS-native TextDetector API path (40-90ms on Chrome/Edge when enabled)
    const nativeResult = await tryNativeTextDetector(canvas, width, height, pad, signal);
    if (nativeResult && nativeResult.lines.length > 0) {
      await writeCache(cacheKey, nativeResult);
      return nativeResult;
    }
    if (signal?.aborted) throw createAbortError();

    // Encode compact high-quality WebP blob off main thread for fast worker transfer & Leptonica decode
    const ocrInput = await canvasToFastBlob(canvas);
    const invertedInput = invertedCanvas ? await canvasToFastBlob(invertedCanvas) : null;
    if (signal?.aborted) throw createAbortError();

    // 2. Run queued Tesseract.js recognition with block/line/word bounding boxes (plus inverted pass for dark UI bars)
    let tesseractResult: LiveTextResult | null = null;
    let tesseractError: unknown = null;

    try {
      tesseractResult = await enqueueWorkerTask<LiveTextResult>(async () => {
        const worker = await getOrCreateWorker();
        if (signal?.aborted) throw createAbortError();

        const normWidth = width || Math.max(1, canvas.width - pad * 2);
        const normHeight = height || Math.max(1, canvas.height - pad * 2);

        const extractTesseractLines = (blocks: Array<{ paragraphs?: Array<{ lines?: Array<{ confidence?: number; words?: Array<{ text?: string; confidence?: number; bbox?: { x0: number; y0: number; x1: number; y1: number } }> }> }> }>): LiveTextLine[] => {
          const extracted: LiveTextLine[] = [];
          for (const block of blocks) {
            for (const paragraph of block.paragraphs ?? []) {
              for (const line of paragraph.lines ?? []) {
                const validWords: LiveTextWord[] = [];
                for (const word of line.words ?? []) {
                  const wordText = (word.text || '').trim();
                  const rawWb = word.bbox;
                  if (!rawWb) continue;
                  const wb = {
                    x0: Math.max(0, rawWb.x0 - pad),
                    y0: Math.max(0, rawWb.y0 - pad),
                    x1: Math.min(normWidth, rawWb.x1 - pad),
                    y1: Math.min(normHeight, rawWb.y1 - pad),
                  };
                  if (!isValidOcrWord(wordText, wb, word.confidence, normWidth, normHeight)) {
                    continue;
                  }
                  validWords.push({
                    text: wordText,
                    bbox: {
                      x0: clamp01(wb.x0 / normWidth),
                      y0: clamp01(wb.y0 / normHeight),
                      x1: clamp01(wb.x1 / normWidth),
                      y1: clamp01(wb.y1 / normHeight),
                    },
                    confidence: word.confidence,
                  });
                }
                if (validWords.length === 0) continue;
                const segments = splitWordsIntoLineSegments(validWords);
                for (const segment of segments) {
                  const validated = buildValidatedLineSegment(segment, line.confidence);
                  if (validated) extracted.push(validated);
                }
              }
            }
          }
          return extracted;
        };

        const { data } = await withTimeout(
          worker.recognize(ocrInput, {}, { text: true, blocks: true }),
          RECOGNIZE_TIMEOUT_MS,
          'Nhận diện văn bản trên ảnh quá thời gian.',
          signal
        );
        const lines = extractTesseractLines(data.blocks ?? []);

        // Dual-polarity pass for mixed light+dark screenshots (captures dark browser bars, blue buttons & dark previews)
        if (invertedInput && !signal?.aborted) {
          try {
            const { data: invData } = await withTimeout(
              worker.recognize(invertedInput, {}, { text: true, blocks: true }),
              RECOGNIZE_TIMEOUT_MS,
              'Nhận diện văn bản vùng tối quá thời gian.',
              signal
            );
            const invLines = extractTesseractLines(invData.blocks ?? []);
            for (const cand of invLines) {
              const cArea = Math.max(1e-6, (cand.bbox.x1 - cand.bbox.x0) * (cand.bbox.y1 - cand.bbox.y0));
              const overlapsExisting = lines.some((existing) => {
                const ix = Math.max(0, Math.min(cand.bbox.x1, existing.bbox.x1) - Math.max(cand.bbox.x0, existing.bbox.x0));
                const iy = Math.max(0, Math.min(cand.bbox.y1, existing.bbox.y1) - Math.max(cand.bbox.y0, existing.bbox.y0));
                const inter = ix * iy;
                if (inter <= 0) return false;
                const eArea = Math.max(1e-6, (existing.bbox.x1 - existing.bbox.x0) * (existing.bbox.y1 - existing.bbox.y0));
                return inter / Math.min(cArea, eArea) >= 0.35;
              });
              if (!overlapsExisting) {
                lines.push(cand);
              }
            }
          } catch {
            // Keep primary pass lines untouched if secondary pass fails
          }
        }

        // Sort top-to-bottom, then left-to-right for natural browser text selection order
        lines.sort((a, b) => {
          const yDiff = a.bbox.y0 - b.bbox.y0;
          const avgHeight = ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2;
          if (Math.abs(yDiff) > avgHeight * 0.5) return yDiff;
          return a.bbox.x0 - b.bbox.x0;
        });

        const fullText = lines.map((l) => l.text).join('\n');
        return {
          lines,
          fullText,
          refined: false,
          hasAccurateBBoxes: true,
          engine: 'tesseract',
          updatedAt: Date.now(),
        };
      }, signal);
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw err;
      tesseractError = err;
    }

    if (signal?.aborted) throw createAbortError();

    // 3. Fallback to Gemini Vision OCR if Tesseract returned empty or errored and a Gemini key is configured
    if (!tesseractResult || tesseractResult.lines.length === 0) {
      if (options?.allowGeminiFallback) {
        const visionResult = await tryGeminiVisionFallback(canvas, imageUrl, signal);
        if (signal?.aborted) throw createAbortError();

        if (visionResult) {
          if (visionResult.fullText.trim().length > 0) {
            await writeCache(cacheKey, visionResult);
          }
          return visionResult;
        }
      }

      if (tesseractError) {
        throw tesseractError;
      }

      return tesseractResult ?? {
        lines: [],
        fullText: '',
        refined: true,
        hasAccurateBBoxes: true,
        updatedAt: Date.now(),
      };
    }

    // Persist non-empty Tesseract result so reopening is instant
    await writeCache(cacheKey, tesseractResult);
    return tesseractResult;
  } finally {
    // Immediately release detached canvas GPU/RAM backing stores (prevents ~40MB/scan retention on mobile Safari/legacy devices)
    canvas.width = 0;
    canvas.height = 0;
    if (invertedCanvas) {
      invertedCanvas.width = 0;
      invertedCanvas.height = 0;
    }
  }
}

function startInFlightScan(
  cacheKey: string,
  imageUrl: string,
  options?: {
    signal?: AbortSignal;
    allowGeminiFallback?: boolean;
  }
): Promise<LiveTextResult> {
  const scanPromise = executeOcrPipeline(cacheKey, imageUrl, options).finally(() => {
    if (inFlightScans.get(cacheKey) === scanPromise) {
      inFlightScans.delete(cacheKey);
    }
  });
  inFlightScans.set(cacheKey, scanPromise);
  return scanPromise;
}

/**
 * Eagerly hydrates synchronous memoryCache from IndexedDB (<2ms) so previously scanned
 * images open in 0ms with zero loading flash even after a full browser reload.
 */
export async function hydrateLiveTextMemoryCache(
  images: Array<{ id: string; url: string }>
): Promise<void> {
  if (!Array.isArray(images) || images.length === 0) return;
  await Promise.all(
    images.slice(0, 30).map(async (img) => {
      if (!img?.id || !img?.url) return;
      const key = buildLiveTextCacheKey(img.id, img.url);
      if (memoryCache.has(key)) return;
      await readCache(key);
    })
  );
}

/**
 * Proactively pre-scans up to 8 uncached images in the background (concurrency 2 for Gemini Vision)
 * so opening Live Text feels instant (0ms cache hit).
 * Skips automatically in Low-Power Mode to protect weak PCs.
 */
export function prefetchImagesLiveText(
  images: Array<{ id: string; url: string }>,
  options?: { immediate?: boolean }
): void {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return;
  if (isLowPowerModeEnabled()) return;
  if (!Array.isArray(images) || images.length === 0) return;

  const useGeminiPrimary = hasActiveGeminiVisionKey();
  const seenKeys = new Set<string>();
  const targets: Array<{ url: string; cacheKey: string }> = [];

  for (const img of images) {
    if (targets.length >= MAX_PREFETCH_IMAGES) break;
    if (!img?.id || !img?.url || typeof img.url !== 'string') continue;

    const cacheKey = buildLiveTextCacheKey(img.id, img.url);
    if (seenKeys.has(cacheKey)) continue;
    seenKeys.add(cacheKey);

    if (inFlightScans.has(cacheKey)) continue;
    const memHit = memoryCache.get(cacheKey);
    // Skip if already cached (unless it was an offline Tesseract scan and Gemini Vision is now active)
    if (memHit && (!useGeminiPrimary || memHit.engine === 'gemini')) continue;
    targets.push({ url: img.url, cacheKey });
  }

  if (targets.length === 0) return;

  // Pre-warm the shared Tesseract worker only when running offline (avoid wasted WASM init if Gemini Vision is active)
  if (!useGeminiPrimary) {
    warmupLiveTextWorker();
  }

  const runPrefetch = () => {
    const concurrency = useGeminiPrimary ? 2 : 1;
    let cursor = 0;
    const workerLoop = async () => {
      while (cursor < targets.length) {
        if (isLowPowerModeEnabled()) break;
        const target = targets[cursor++];
        if (!target || inFlightScans.has(target.cacheKey)) continue;
        try {
          // Hydrate memoryCache from IndexedDB if already cached in a previous session
          const idbHit = await readCache(target.cacheKey);
          const hasText = Boolean(idbHit && (idbHit.lines.length > 0 || idbHit.fullText.trim().length > 0));
          if (hasText && (!useGeminiPrimary || idbHit?.engine === 'gemini')) {
            continue;
          }
          if (isLowPowerModeEnabled() || inFlightScans.has(target.cacheKey)) {
            continue;
          }
          await startInFlightScan(target.cacheKey, target.url, {
            allowGeminiFallback: useGeminiPrimary,
          });
        } catch {
          // Swallow errors silently so background prefetch never disturbs the user
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => workerLoop()));
  };

  if (options?.immediate) {
    runPrefetch();
  } else {
    scheduleIdleTask(runPrefetch);
  }
}

async function upgradeCachedOfflineWithGemini(
  cacheKey: string,
  imageUrl: string,
  options?: RecognizeLiveTextOptions
): Promise<void> {
  const signal = options?.signal;
  if (signal?.aborted || !hasActiveGeminiVisionKey()) return;
  options?.onRefiningStart?.();
  try {
    const visionResult = await tryGeminiVisionBBoxPrimary(imageUrl, signal);
    if (signal?.aborted) return;
    if (visionResult && visionResult.lines.length > 0) {
      await writeCache(cacheKey, visionResult);
      options?.onRefinedResult?.(visionResult);
    }
  } catch {
    // Keep existing cached offline OCR result untouched on failure
  } finally {
    options?.onRefiningEnd?.();
  }
}

export async function recognizeImageLiveText(
  imageId: string,
  imageUrl: string,
  options?: RecognizeLiveTextOptions
): Promise<LiveTextResult> {
  const signal = options?.signal;
  if (signal?.aborted) throw createAbortError();

  if (!imageUrl || typeof imageUrl !== 'string') {
    return { lines: [], fullText: '', refined: true, hasAccurateBBoxes: true, updatedAt: Date.now() };
  }

  const cacheKey = buildLiveTextCacheKey(imageId, imageUrl);

  // 1. Fast cache hit (<10ms from IDB / <1ms from memory - true 0ms open)
  if (!options?.forceRefresh) {
    const cached = await readCache(cacheKey);
    if (signal?.aborted) throw createAbortError();
    if (cached && (cached.lines.length > 0 || cached.fullText.trim().length > 0)) {
      options?.onRawResult?.(cached);
      if ((cached.engine !== 'gemini' || !cached.bboxCalibrated) && hasActiveGeminiVisionKey()) {
        void upgradeCachedOfflineWithGemini(cacheKey, imageUrl, options);
      } else if (!cached.refined && cached.lines.length > 0) {
        void tryRefineLinesWithAi(cached, cacheKey, options);
      }
      return cached;
    }

    // 2. Attach to an already in-flight scan (e.g. background prefetch) instead of duplicating OCR
    const existing = inFlightScans.get(cacheKey);
    if (existing) {
      try {
        const sharedResult = await awaitWithAbortSignal(existing, signal);
        if (signal?.aborted) throw createAbortError();
        options?.onRawResult?.(sharedResult);
        if (!sharedResult.refined && sharedResult.lines.length > 0) {
          void tryRefineLinesWithAi(sharedResult, cacheKey, options);
        }
        return sharedResult;
      } catch (err) {
        if (signal?.aborted) throw createAbortError();
        if (!isAbortError(err)) throw err;
        // Previous caller aborted its own scan; fall through to start a fresh scan
      }
    }
  }

  // 2.5 Progressive native-first preview (~40-80ms on Chrome/Edge with TextDetector) while Gemini Vision runs
  const hasNativeDetector = typeof (globalThis as unknown as { TextDetector?: unknown }).TextDetector === 'function';
  let emittedNativePreview = false;
  if (hasNativeDetector && hasActiveGeminiVisionKey() && options?.onRawResult) {
    void preprocessImageToCanvas(imageUrl, signal)
      .then(({ canvas, width, height, pad }) => tryNativeTextDetector(canvas, width, height, pad, signal))
      .then((nativePreview) => {
        if (signal?.aborted || !nativePreview || nativePreview.lines.length === 0) return;
        if (!memoryCache.has(cacheKey)) {
          emittedNativePreview = true;
          options.onRawResult?.(nativePreview);
          options.onRefiningStart?.();
        }
      })
      .catch(() => {});
  }

  // 3. Run OCR pipeline and track in inFlightScans for deduplication
  const result = await startInFlightScan(cacheKey, imageUrl, {
    signal,
    allowGeminiFallback: true,
  });
  if (signal?.aborted) throw createAbortError();

  // Emit final result (or upgrade native preview seamlessly)
  if (emittedNativePreview && options?.onRefinedResult) {
    options.onRefinedResult(result);
    options.onRefiningEnd?.();
  } else {
    options?.onRawResult?.(result);
  }

  // 4. Fire non-blocking AI Vietnamese diacritic refinement if active keys exist
  if (!result.refined && result.lines.length > 0) {
    void tryRefineLinesWithAi(result, cacheKey, options);
  }

  return result;
}


/**
 * Groups horizontally-aligned OCR lines into visual table rows separated by tabs (`\t`),
 * so users can paste recognized invoices/lists directly into Excel, Google Sheets, or QuickPaste.
 */
export function extractTabularTextFromLines(lines: LiveTextLine[]): string {
  if (!Array.isArray(lines) || lines.length === 0) return '';

  const sorted = [...lines].sort((a, b) => {
    const aMidY = (a.bbox.y0 + a.bbox.y1) / 2;
    const bMidY = (b.bbox.y0 + b.bbox.y1) / 2;
    const avgH = Math.max(0.008, ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2);
    if (Math.abs(aMidY - bMidY) > avgH * 0.55) return aMidY - bMidY;
    return a.bbox.x0 - b.bbox.x0;
  });

  const rows: LiveTextLine[][] = [];
  for (const line of sorted) {
    const midY = (line.bbox.y0 + line.bbox.y1) / 2;
    const lineH = Math.max(0.008, line.bbox.y1 - line.bbox.y0);
    const lastRow = rows[rows.length - 1];
    if (lastRow) {
      const ref = lastRow[0];
      const refMidY = (ref.bbox.y0 + ref.bbox.y1) / 2;
      const refH = Math.max(0.008, ref.bbox.y1 - ref.bbox.y0);
      const tol = Math.max(lineH, refH) * 0.6;
      if (Math.abs(midY - refMidY) <= tol) {
        lastRow.push(line);
        continue;
      }
    }
    rows.push([line]);
  }

  return rows
    .map((row) =>
      row
        .sort((a, b) => a.bbox.x0 - b.bbox.x0)
        .map((cell) => cell.text.trim())
        .filter(Boolean)
        .join('\t')
    )
    .filter(Boolean)
    .join('\n');
}

const AMBIGUOUS_CODE_EXTS = new Set(['sh', 'cc', 'so', 'pl']);

const KNOWN_SHORT_DOMAINS = new Set([
  'zalo.me',
  't.me',
  'fb.me',
  'wa.me',
  'm.me',
  'youtu.be',
  'goo.gl',
  'g.co',
  'bit.ly',
  'lnkd.in',
  'aka.ms',
  'shp.ee',
  'fb.com',
]);

const NON_PHONE_PREFIX_RE =
  /(?:^|[\s|;,([{-])(?:MST|Mã\s*số\s*thuế|Tax(?:\s*ID)?|STK|Số\s*TK|Tài\s*khoản|Account|CCCD|CMND|Passport|PO|SKU|Barcode|Mã\s*vạch|Mã\s*đơn|Order|Invoice|Số\s*HĐ|HĐ|VCB|Vietcombank|TCB|Techcombank|MB|MBBank|ACB|BIDV|VPBank|TPBank|VietinBank|Agribank|Sacombank|VIB|HDBank|OCB|MSB|SHB|Eximbank)\s*[:.#-]*\s*$/i;

function trimBalancedUrlEnd(raw: string): string {
  let out = raw.replace(/[.,;:!?…"'\]}>]+$/, '');
  while (out.endsWith(')')) {
    const opens = (out.match(/\(/g) || []).length;
    const closes = (out.match(/\)/g) || []).length;
    if (closes > opens) {
      out = out.slice(0, -1).replace(/[.,;:!?…"'\]}>]+$/, '');
    } else {
      break;
    }
  }
  return out;
}

/**
 * Extracts actionable Smart Entities (URLs, Emails, Vietnamese & International Phones/Hotlines,
 * FM/FF store codes, Money, Bank/Tax IDs, Dates) from recognized OCR text.
 * Repairs common OCR glitches: fullwidth punctuation, wrapped multi-line URLs/emails,
 * spaces around @/dots/schemes, and O/0 or l/1 confusions after phone labels.
 */
export function extractSmartChipsFromText(fullText: string): SmartOcrChip[] {
  if (!fullText || !fullText.trim()) return [];
  const chips: SmartOcrChip[] = [];
  const seen = new Set<string>();
  const perTypeCount: Record<SmartOcrChip['type'], number> = {
    url: 0,
    email: 0,
    phone: 0,
    store: 0,
    money: 0,
    date: 0,
    bank: 0,
  };

  const pushUnique = (chip: SmartOcrChip) => {
    const normVal =
      chip.type === 'url'
        ? chip.value.toLowerCase().replace(/\/+$/, '')
        : chip.value.toLowerCase();
    const key = `${chip.type}::${normVal}`;
    if (seen.has(key) || perTypeCount[chip.type] >= 12 || chips.length >= 36) return;
    seen.add(key);
    perTypeCount[chip.type] += 1;
    chips.push(chip);
  };

  // 0. Normalize invisible chars, fullwidth OCR punctuation, wrapped URLs/emails, and OCR spacing glitches
  const normalized = fullText
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/＠/g, '@')
    .replace(/．/g, '.')
    .replace(/：/g, ':')
    .replace(/／/g, '/')
    .replace(/＋/g, '+')
    .replace(/[\u2013\u2014−]/g, '-')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    // Rejoin multi-line wrapped emails (e.g. "user.name@\nexample.vn" or "user.name\n@example.vn")
    .replace(/([a-zA-Z0-9._%+-]+@)\r?\n\s*([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)/g, '$1$2')
    .replace(/([a-zA-Z0-9._%+-]+)\r?\n\s*(@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)/g, '$1$2')
    // Rejoin multi-line wrapped URLs (continuation right after /, ?, &, =, -, _ on an http(s) line)
    .replace(/(https?:\/\/[^\s]*[/?&=\-_])\r?\n\s*([a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%-]+)/g, '$1$2')
    // Repair OCR spaces inside email local-part dots and around @ / domain dots
    .replace(
      /([a-zA-Z0-9_%+-]+(?:\s*\.\s*[a-zA-Z0-9_%+-]+)*)\s*@\s*([a-zA-Z0-9-]+(?:\s*\.\s*[a-zA-Z0-9-]+)+)/g,
      (_m, u: string, d: string) => `${u.replace(/\s+/g, '')}@${d.replace(/\s+/g, '')}`
    )
    // Repair OCR protocol & www glitches (htttps://, http;//, https : / / , www , example)
    .replace(/h\s*t\s*t\s*t?\s*p\s*(s?)\s*[:;]\s*[/\\]\s*[/\\]\s*/gi, (_m, s: string) =>
      s ? 'https://' : 'http://'
    )
    .replace(/\bwww\s*[.,]\s*([a-zA-Z0-9-]+)/gi, 'www.$1')
    // Repair OCR spaces around dots in hostnames with scheme (e.g. https://fm-workspace . vercel . app/path)
    .replace(
      /(https?:\/\/[a-zA-Z0-9-]+(?:\s*\.\s*[a-zA-Z0-9-]+)+)/gi,
      (m) => m.replace(/\s+/g, '')
    )
    // Strip mailto: prefix cleanly so the email itself is extracted cleanly
    .replace(/\bmailto:\s*/gi, '');

  // 1. Emails (extract first so their domains are not duplicated as bare URLs)
  const emailDomains = new Set<string>();
  const emailMatches =
    normalized.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+/g) ?? [];
  for (const rawEmail of emailMatches) {
    if (rawEmail.includes('..') || rawEmail.endsWith('…')) continue;
    const cleaned = rawEmail.replace(/^[.]+|[.,;:!?)"']+$/g, '').toLowerCase();
    const parts = cleaned.split('@');
    const tld = parts[1]?.split('.').pop() ?? '';
    if (
      parts.length === 2 &&
      parts[0].length >= 1 &&
      !parts[0].endsWith('.') &&
      parts[1].includes('.') &&
      /^[a-z]{2,14}$/.test(tld)
    ) {
      emailDomains.add(parts[1]);
      pushUnique({ type: 'email', label: cleaned, value: cleaned });
    }
  }

  const isValidDnsHostname = (host: string): boolean => {
    if (!host || !host.includes('.') || host.startsWith('-') || host.endsWith('-')) return false;
    const labels = host.split('.');
    return labels.every((lbl) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(lbl));
  };

  // 2. Full URLs (http:// or https://)
  const fullUrlHosts = new Set<string>();
  const capturedUrlEntries: Array<{ host: string; path: string }> = [];
  const urlMatches = normalized.match(/https?:\/\/[^\s<>"'\u201C\u201D\u2018\u2019]+/gi) ?? [];
  for (const raw of urlMatches) {
    const cleaned = trimBalancedUrlEnd(raw);
    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (!isValidDnsHostname(host)) continue;
      fullUrlHosts.add(host);
      const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      capturedUrlEntries.push({ host, path: pathPart.toLowerCase() });
      const label = `${host}${pathPart.length > 26 ? `${pathPart.slice(0, 26)}…` : pathPart}`;
      pushUnique({ type: 'url', label, value: cleaned });
    } catch {
      // Ignore invalid URL
    }
  }

  // 2b. Bare domains without protocol (e.g. fm-workspace.vercel.app, zalo.me/g/abc, forms.gle/..., youtu.be/...)
  const textWithoutEmailsAndUrls = normalized
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+/g, ' ')
    .replace(/https?:\/\/[^\s<>"'\u201C\u201D\u2018\u2019]+/gi, ' ');
  const bareDomainMatches =
    textWithoutEmailsAndUrls.match(
      /(?<![@/\w.-])(?:www\.)?[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.(?:com|vn|net|org|app|io|me|co|edu|gov|gg|ly|gle|dev|ai|gl|be|to|sh|tv|cc|info|biz|site|store|shop|cloud|tech|page|link|xyz|pro|online|digital|agency|studio|design|news|blog|media|live|vip|top|asia|us|uk|jp|kr|sg|au|ca|de|fr|tw|hk|cn|th|my|id|ph|eu|in|ee|ms|so|fm|im|it|es|nl|ch|se|pl|br|nz)(?:\.(?:vn|uk|au|sg|tw|jp|kr|hk|cn|th|my|id|ph|in|nz|br|mx|za))?(?:\/[^\s<>"'\u201C\u201D\u2018\u2019]*)?/gi
    ) ?? [];
  for (const rawBare of bareDomainMatches) {
    const cleaned = trimBalancedUrlEnd(rawBare);
    if (cleaned.length < 4 || cleaned.includes('..') || emailDomains.has(cleaned.toLowerCase())) continue;
    const lowerClean = cleaned.toLowerCase();
    const hasPath = lowerClean.includes('/');
    const hostOnly = (hasPath ? lowerClean.slice(0, lowerClean.indexOf('/')) : lowerClean).replace(/^www\./, '');
    if (!isValidDnsHostname(hostOnly)) continue;
    const hostLabels = hostOnly.split('.');
    const ext = hostLabels[hostLabels.length - 1] ?? '';
    // Avoid false positives on code/script filenames like deploy.sh, main.cc, lib.so, script.pl
    if (
      !lowerClean.startsWith('www.') &&
      !hasPath &&
      hostLabels.length === 2 &&
      AMBIGUOUS_CODE_EXTS.has(ext) &&
      !KNOWN_SHORT_DOMAINS.has(hostOnly)
    ) {
      continue;
    }
    const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    try {
      const parsed = new URL(withProto);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (!isValidDnsHostname(host)) continue;
      const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      // Skip bare homepage duplicate or truncated subdomain suffix of an already-captured URL (e.g. app.goo.gl/xyz when maps.app.goo.gl/xyz exists)
      if (!pathPart && fullUrlHosts.has(host)) continue;
      if (
        capturedUrlEntries.some(
          (entry) =>
            entry.host.endsWith(`.${host}`) &&
            (entry.path === pathPart.toLowerCase() || (!pathPart && entry.path.length > 0))
        )
      ) {
        continue;
      }
      capturedUrlEntries.push({ host, path: pathPart.toLowerCase() });
      const label = `${host}${pathPart.length > 26 ? `${pathPart.slice(0, 26)}…` : pathPart}`;
      pushUnique({ type: 'url', label, value: withProto });
    } catch {
      // Ignore invalid domain
    }
  }

  // 3. Vietnamese & International phone numbers with OCR digit repair + anti-false-positive context guard
  const formatPhoneDisplay = (digits: string): string => {
    if (digits.startsWith('+') && !digits.startsWith('+84')) {
      return digits.replace(/^(\+\d{1,3})(\d{3})(\d{3})(\d+)$/, '$1 $2 $3 $4');
    }
    const local = digits.startsWith('+84') ? `0${digits.slice(3)}` : digits;
    if (/^(?:1800|1900)\d{4,6}$/.test(local)) {
      return local.length === 8
        ? `${local.slice(0, 4)} ${local.slice(4)}`
        : `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`.trim();
    }
    if (local.length === 10) {
      return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
    }
    if (local.length === 11 && local.startsWith('02')) {
      const isMetro = local.startsWith('024') || local.startsWith('028');
      return isMetro
        ? `${local.slice(0, 3)} ${local.slice(3, 7)} ${local.slice(7)}`
        : `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
    }
    return local;
  };

  // Mask URLs & emails before scanning for phones, and repair O/0 + l/1 right after explicit phone labels
  const phoneSource = textWithoutEmailsAndUrls.replace(
    /((?:SĐT|SDT|ĐT|DT|Tel|Phone|Hotline|Zalo|Mobile|Fax|LH|Liên\s*hệ|Gọi)(?:[^\n:|]{0,20}?[:.]\s*|\s+))([+\d(OolI][\dOolI\s./()_-]{6,22})/gi,
    (full, prefix: string, num: string) => {
      const digitCount = (num.match(/\d/g) ?? []).length;
      if (digitCount < 4) return full;
      return `${prefix}${num.replace(/[Oo]/g, '0').replace(/[lI]/g, '1')}`;
    }
  );

  const isNonPhoneContext = (src: string, matchIdx: number): boolean => {
    const lineStart = src.lastIndexOf('\n', matchIdx - 1) + 1;
    const before = src.slice(Math.max(lineStart, matchIdx - 32), matchIdx);
    return NON_PHONE_PREFIX_RE.test(before);
  };

  // 3a. Vietnamese mobile (03/05/07/08/09, +84, (+84), 84, 0084, (+84) 0...), landlines (024/028 & 02xx 4-digit), hotlines (1800/1900)
  const vnPhoneRegex =
    /(?<![\d.])(?:(?:\(?(?:\+84|0084|84)\)?[\s./_-]*0?|\(?0)(?:3|5|7|8|9)\)?(?:[\s./_-]?\d){8}|(?:\(?(?:\+84|0084|84)\)?[\s./_-]*0?|\(?0)2\d{1,2}\)?(?:[\s./_-]?\d){7,8}|(?:1800|1900)(?:[\s./_-]?\d){4,6})(?!\d)/g;
  let vnMatch: RegExpExecArray | null;
  while ((vnMatch = vnPhoneRegex.exec(phoneSource)) !== null) {
    if (isNonPhoneContext(phoneSource, vnMatch.index)) continue;
    const rawDigits = vnMatch[0].replace(/[\s./()_-]/g, '');
    let normalizedLocal = rawDigits;
    if (normalizedLocal.startsWith('+840')) {
      normalizedLocal = `0${normalizedLocal.slice(4)}`;
    } else if (normalizedLocal.startsWith('+84')) {
      normalizedLocal = `0${normalizedLocal.slice(3)}`;
    } else if (normalizedLocal.startsWith('00840')) {
      normalizedLocal = `0${normalizedLocal.slice(5)}`;
    } else if (normalizedLocal.startsWith('0084')) {
      normalizedLocal = `0${normalizedLocal.slice(4)}`;
    } else if (normalizedLocal.startsWith('840') && normalizedLocal.length >= 12) {
      normalizedLocal = `0${normalizedLocal.slice(3)}`;
    } else if (normalizedLocal.startsWith('84') && normalizedLocal.length >= 11) {
      normalizedLocal = `0${normalizedLocal.slice(2)}`;
    }

    const isValidVnMobile = /^0(?:3|5|7|8|9)\d{8}$/.test(normalizedLocal);
    const isValidVnLandline = /^02\d{9}$/.test(normalizedLocal);
    const isValidVnHotline = /^(?:1800|1900)\d{4,6}$/.test(normalizedLocal);
    if (isValidVnMobile || isValidVnLandline || isValidVnHotline) {
      pushUnique({
        type: 'phone',
        label: formatPhoneDisplay(normalizedLocal),
        value: normalizedLocal,
      });
    }
  }

  // 3b. International E.164 phone numbers (+1, +886, +65, +81, +44, etc.)
  const intlPhoneRegex = /(?<![\d.])\+(?!84\b)(?:[1-9]\d{0,2})(?:[\s./_-]*\(?\d{1,4}\)?){2,5}(?!\d)/g;
  let intlMatch: RegExpExecArray | null;
  while ((intlMatch = intlPhoneRegex.exec(phoneSource)) !== null) {
    if (isNonPhoneContext(phoneSource, intlMatch.index)) continue;
    const e164 = `+${intlMatch[0].replace(/[^\d]/g, '')}`;
    const digitCount = e164.length - 1;
    if (digitCount >= 9 && digitCount <= 15) {
      pushUnique({
        type: 'phone',
        label: formatPhoneDisplay(e164),
        value: e164,
      });
    }
  }

  // 4. Store codes (FM01, FF02, etc.)
  const storeMatches = normalized.match(/\b(?:FM|FF)\d{2,3}\b/gi) ?? [];
  for (const code of storeMatches) {
    const upper = code.toUpperCase();
    pushUnique({ type: 'store', label: upper, value: upper });
  }

  // 5. Currency / Money amounts (VND, đ, USD, EUR, JPY)
  const moneyMatches =
    normalized.match(
      /(?:(?:USD|EUR|JPY|GBP|VND|\$|€|¥|£)\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?\s?(?:đ|₫|vnđ|vnd|usd|eur)(?![\p{L}\p{N}])|\b\d{1,4}(?:[.,]\d{1,2})?\s?(?:đ|₫|vnđ|vnd)(?![\p{L}\p{N}]))/giu
    ) ?? [];
  for (const rawMoney of moneyMatches) {
    const cleaned = rawMoney.trim().replace(/\s+/g, ' ');
    if (cleaned.length >= 3) {
      pushUnique({ type: 'money', label: cleaned, value: cleaned });
    }
  }

  // 6. Bank Accounts & Vietnamese Tax IDs (STK / Bank Name + digits, MST + 10-13 digits)
  const bankRegex =
    /(?:STK|Số\s*TK|Tài\s*khoản|Account|VCB|Vietcombank|TCB|Techcombank|MB|MBBank|ACB|BIDV|VPBank|TPBank|VietinBank|Agribank|Sacombank|VIB|HDBank|OCB|MSB|SHB|Eximbank|MST|Mã\s*số\s*thuế)[:\s#-]*([0-9][0-9\s.-]{7,18}[0-9])/gi;
  let bankMatch: RegExpExecArray | null;
  while ((bankMatch = bankRegex.exec(normalized)) !== null) {
    const rawDigits = bankMatch[1].replace(/[\s.-]/g, '');
    if (rawDigits.length >= 8 && rawDigits.length <= 16) {
      const prefix = bankMatch[0].split(/[:\s#-]/)[0].trim().toUpperCase();
      const tag = prefix === 'MST' || prefix === 'MÃ' ? 'MST' : prefix;
      pushUnique({ type: 'bank', label: `${tag}: ${rawDigits}`, value: rawDigits });
    }
  }

  // 7. Dates (DD/MM/YYYY, YYYY-MM-DD, DD-MM-YYYY)
  const dateMatches =
    normalized.match(
      /\b(?:(?:0?[1-9]|[12]\d|3[01])[/-](?:0?[1-9]|1[0-2])[/-](?:20\d{2}|19\d{2})|(?:20\d{2}|19\d{2})[/-](?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01]))\b/g
    ) ?? [];
  for (const rawDate of dateMatches) {
    pushUnique({ type: 'date', label: rawDate, value: rawDate });
  }

  return chips;
}
