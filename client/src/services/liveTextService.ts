import type { Worker as TesseractWorker, PSM as TesseractPSM } from 'tesseract.js';
import { ADAPTIVE_OCR_VARIANTS, normalizeAdaptiveOcrPixels, adaptiveTextBands, mergeAdaptiveConsensus, countAdaptiveConflicts } from './adaptiveOcrQuality';
import {
  extractLiveTextBlocksWithGeminiFailover,
  refineOcrLinesWithAi,
} from '@/services/writingToolsService';
import { detectProvider, getActiveGeminiKeys } from '@/services/geminiKeyPool';
import { getProviderCapabilities } from '@/services/aiProviderRegistry';
import { ensureBuyoStorageMigrated, resolveLiveTextCacheDbName } from './storage/dbMigration';
import {
  isNeuralOcrSupported,
  recognizeWithNeuralOcr,
  terminateNeuralOcrWorker,
  warmupNeuralOcrWorker,
} from './neuralOcrClient';
import {
  mergeRefinedTextPreservingBoxes,
  needsVietnameseDiacriticPolish,
  shouldPolishOcrLine,
} from './neuralOcrPostprocess';
import { logRecoveredError } from '@/lib/logger';
import { detectDarkUiRegions, selectWeakDarkUiRegions, buildDarkUiCrop, mapDarkUiCropBlocks, mergeRecoveredDarkUiRegion, selectFaintUiTiles, buildFaintUiTilePixels, mapFaintTileBlocks, mergeFaintUiLines, selectShortWordRegions, mergeAgreedShortWord, SHORT_WORD_CROP_VARIANTS, SHORT_WORD_CROP_PAD, type TesseractBlockLike, type TesseractWordLike } from './localOcrEnhancement';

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

export type LiveTextEngine = 'neural' | 'gemini' | 'native' | 'tesseract';

export interface LiveTextResult {
  lines: LiveTextLine[];
  fullText: string;
  refined: boolean;
  updatedAt: number;
  /** True when line/word bboxes come from real OCR coordinates (false for plain-text fallback). */
  hasAccurateBBoxes?: boolean;
  /** True when bounding boxes come from pixel-exact DBNet or calibrated native spatial grounding. */
  bboxCalibrated?: boolean;
  /** True when line & word bounding boxes were pixel-snapped to actual rendered glyph ink. */
  wordPixelSnapped?: boolean;
  /** Which OCR engine produced this result. */
  engine?: LiveTextEngine;
  /** End-to-end scan latency in milliseconds for micro status indicator. */
  latencyMs?: number;
  /** Optional quality sweep timed out; retained text is useful but not cache-final. */
  qualityIncomplete?: boolean;
  /** Heuristic number of potentially uncovered text-like bands, not a completeness score. */
  possibleMissingBands?: number;
  /** High-confidence alternative pixel reads that disagree with retained words. */
  possibleConflictingWords?: number;
}

export interface RecognizeLiveTextOptions {
  signal?: AbortSignal;
  forceRefresh?: boolean;
  onRawResult?: (result: LiveTextResult) => void;
  onRefiningStart?: () => void;
  onRefinedResult?: (result: LiveTextResult) => void;
  onRefiningEnd?: () => void;
}


const IDB_VERSION = 1;
const IDB_STORE = 'entries';
const IDB_LRU_LIMIT = 200;
const MEMORY_LRU_LIMIT = 40;
const CACHE_KEY_VERSION = 'v24';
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
// Share first-pass text with a viewer attaching to a background job. A
// channel belongs to one scan generation; force-refresh cannot publish stale
// boxes into the replacement generation.
export class LiveTextProgressChannel<T> {
  private latest: T | undefined;
  private listeners = new Set<(value: T) => void>();
  publish(value: T): void {
    this.latest = value;
    for (const listener of [...this.listeners]) {
      try { listener(value); } catch { /* one observer must not break OCR */ }
    }
  }
  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    if (this.latest !== undefined) {
      try { listener(this.latest); } catch { /* observer failure */ }
    }
    return () => { this.listeners.delete(listener); };
  }
  clear(): void { this.listeners.clear(); this.latest = undefined; }
}
const inFlightProgress = new Map<string, LiveTextProgressChannel<LiveTextResult>>();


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

// Hash all bytes, not sparse samples: an edit between samples must never
// retrieve another image's OCR text and geometry. Keep only recent exact URLs
// to avoid repeatedly hashing a large image during React renders.
const recentContentKeys = new Map<string, string>();
export function buildLiveTextCacheKey(_imageId: string, imageUrl: string): string {
  const recent = recentContentKeys.get(imageUrl);
  if (recent) return recent;
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < imageUrl.length; i++) {
    const code = imageUrl.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x85ebca6b);
    b ^= b >>> 13;
  }
  const key = `${CACHE_KEY_VERSION}::${imageUrl.length}::${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
  // Don't retain copies of many large Base64 URLs solely for memoization.
  if (imageUrl.length <= 5_000_000) {
    if (recentContentKeys.size >= 4) recentContentKeys.delete(recentContentKeys.keys().next().value!);
    recentContentKeys.set(imageUrl, key);
  }
  return key;
}

// ---------------------------------------------------------------------------
// IndexedDB Cache (fm_live_text_cache, LRU cap 200)
// ---------------------------------------------------------------------------

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = ensureBuyoStorageMigrated()
    .catch(() => undefined)
    .then(
      () =>
        new Promise<IDBDatabase | null>((resolve) => {
          try {
            const request = indexedDB.open(resolveLiveTextCacheDbName(), IDB_VERSION);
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
          } catch (err) { logRecoveredError('liveTextService', err); }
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
        })
    );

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

const CACHE_LRU_TOUCH_INTERVAL_MS = 60 * 60 * 1000; // 1h throttle for non-blocking LRU touch

function touchCacheAccessAsync(db: IDBDatabase, cacheKey: string, result: LiveTextResult): void {
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put({
      cacheKey,
      result,
      lastAccessedAt: Date.now(),
    } satisfies CacheRecord);
  } catch {
    // Ignore non-critical background LRU touch failure
  }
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
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(cacheKey);
      getReq.onsuccess = () => {
        const record = getReq.result as CacheRecord | undefined;
        if (!record?.result) {
          resolve(null);
          return;
        }
        setMemoryCache(cacheKey, record.result);
        resolve(record.result);
        // Throttled async LRU refresh (only if lastAccessedAt is older than 1h)
        if (!record.lastAccessedAt || Date.now() - record.lastAccessedAt >= CACHE_LRU_TOUCH_INTERVAL_MS) {
          touchCacheAccessAsync(db, cacheKey, record.result);
        }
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
  recentContentKeys.clear();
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
  if (isNeuralOcrSupported()) {
    warmupNeuralOcrWorker();
    return;
  }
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
  terminateNeuralOcrWorker();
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
  signal?: AbortSignal,
  retainQualitySource = false
): Promise<{ canvas: HTMLCanvasElement; invertedCanvas: HTMLCanvasElement | null; qualitySource: HTMLCanvasElement | null; darkBackground: boolean; width: number; height: number; pad: number }> {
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

    // Keep a bounded original-pixel source for faint UI zones. No filter
    // here: grayscale contrast from the fast pass can wash out weak glyphs.
    let qualitySource: HTMLCanvasElement | null = null;
    if (retainQualitySource && longestEdge >= 96 && !isLowPowerModeEnabled()) {
      const q = document.createElement('canvas');
      const sourceScale = Math.min(1, 2800 / longestEdge);
      q.width = Math.max(1, Math.round(naturalWidth * sourceScale));
      q.height = Math.max(1, Math.round(naturalHeight * sourceScale));
      const context = q.getContext('2d', { willReadFrequently: true });
      if (context) {
        context.fillStyle = '#fff'; context.fillRect(0, 0, q.width, q.height);
        context.drawImage(img, 0, 0, q.width, q.height);
        qualitySource = q;
      } else { q.width = 0; q.height = 0; }
    }
    return { canvas, invertedCanvas, qualitySource, darkBackground: isDarkBg, width, height, pad };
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
  return getActiveGeminiKeys().some((k) => {
    const provider = k.provider || detectProvider(k.key);
    return getProviderCapabilities(provider, k.customModel || k.model).vision;
  });
}

function hasActiveAiTextKey(): boolean {
  return getActiveGeminiKeys().length > 0;
}

async function tryRefineLinesWithAi(
  rawResult: LiveTextResult,
  cacheKey: string,
  options?: RecognizeLiveTextOptions
): Promise<LiveTextResult | null> {
  if (options?.signal?.aborted) return null;
  if (rawResult.refined || rawResult.lines.length === 0) return null;
  if (!hasActiveAiTextKey()) return null;
  if (!needsVietnameseDiacriticPolish(rawResult.lines)) return null;

  const targets = rawResult.lines.map((line, i) => ({ line, i }))
    .filter(({ line }) => shouldPolishOcrLine(line)).slice(0, MAX_REFINE_LINES);
  if (targets.length === 0) return null;
  const inputLines = targets.map(({ line }) => line.text);

  options?.onRefiningStart?.();

  try {
    const refinedLinesPayload = await refineOcrLinesWithAi(inputLines, options?.signal);

    if (options?.signal?.aborted) return null;
    if (!refinedLinesPayload || refinedLinesPayload.length !== inputLines.length) {
      return null;
    }

    // Strictly preserve frozen 1px-exact DBNet/OCR bounding boxes while upgrading text 1-to-1
    const allLines = rawResult.lines.map(line => line.text);
    targets.forEach(({ i }, index) => { allLines[i] = refinedLinesPayload[index]; });
    const refinedResult = mergeRefinedTextPreservingBoxes(rawResult, allLines);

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

export function splitWordsIntoLineSegments(words: LiveTextWord[], imageAspect?: number): LiveTextWord[][] {
  if (words.length <= 1) return words.length === 1 ? [words] : [];

  const sorted = [...words].sort((a, b) => a.bbox.x0 - b.bbox.x0);
  const avgHeight =
    sorted.reduce((sum, w) => sum + (w.bbox.y1 - w.bbox.y0), 0) / sorted.length;
  // Split across table/column gaps (e.g. Excel cells: SKU | Barcode | Product | Unit | Qty)
  // X and Y are normalized by different image dimensions. On desktop
  // screenshots, a 4.5%-of-width gap can merge adjacent UI cells (90+ px).
  // Keep the legacy neutral threshold when no pixel aspect is available.
  const maxGap = imageAspect && imageAspect > 0
    ? Math.max(0.003, Math.min(0.045, avgHeight * 2.2 / imageAspect))
    : Math.max(avgHeight * 2.2, 0.045);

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


const GEMINI_FAST_VISION_EDGE = 1600;

export interface SpatialTileSpec {
  yStart: number;
  yEnd: number;
  xStart?: number;
  xEnd?: number;
}

/**
 * Plan in SOURCE pixels, before encoding tiles. Standard screenshots stay a
 * single call; scrolling/wide/HiDPI images use overlapping bounded crops.
 */
export function computeSpatialTiles(width: number, height: number): SpatialTileSpec[] {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  if (safeH >= 1400 && safeH / safeW > 2.4) {
    return [
      { yStart: 0, yEnd: 0.38 },
      { yStart: 0.31, yEnd: 0.69 },
      { yStart: 0.62, yEnd: 1 },
    ];
  }
  if (safeW >= 2000 && safeW / safeH > 2.4) {
    return [
      { yStart: 0, yEnd: 1, xStart: 0, xEnd: 0.54 },
      { yStart: 0, yEnd: 1, xStart: 0.46, xEnd: 1 },
    ];
  }
  if (Math.max(safeW, safeH) > 3200 && Math.min(safeW, safeH) > 1600) {
    return [
      { yStart: 0, yEnd: 0.54, xStart: 0, xEnd: 0.54 },
      { yStart: 0, yEnd: 0.54, xStart: 0.46, xEnd: 1 },
      { yStart: 0.46, yEnd: 1, xStart: 0, xEnd: 0.54 },
      { yStart: 0.46, yEnd: 1, xStart: 0.46, xEnd: 1 },
    ];
  }
  if (Math.max(safeW, safeH) > 2200) {
    return safeW >= safeH
      ? [{ yStart: 0, yEnd: 1, xStart: 0, xEnd: 0.54 }, { yStart: 0, yEnd: 1, xStart: 0.46, xEnd: 1 }]
      : [{ yStart: 0, yEnd: 0.54 }, { yStart: 0.46, yEnd: 1 }];
  }
  return [{ yStart: 0, yEnd: 1 }];
}

/** Actual pixel crop (floor/ceil) and the exact normalized coordinates used
 *  to map vision boxes back to the original image, avoiding seam drift. */
export function computeSpatialTileCrop(tile: SpatialTileSpec, sourceWidth: number, sourceHeight: number, maxEdge: number) {
  const sx = Math.max(0, Math.floor((tile.xStart ?? 0) * sourceWidth));
  const ex = Math.min(sourceWidth, Math.ceil((tile.xEnd ?? 1) * sourceWidth));
  const sy = Math.max(0, Math.floor(tile.yStart * sourceHeight));
  const ey = Math.min(sourceHeight, Math.ceil(tile.yEnd * sourceHeight));
  const sw = Math.max(1, ex - sx);
  const sh = Math.max(1, ey - sy);
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  return { sx, sy, sw, sh, width: Math.max(1, Math.round(sw * scale)), height: Math.max(1, Math.round(sh * scale)),
    tile: { xStart: sx / sourceWidth, xEnd: ex / sourceWidth, yStart: sy / sourceHeight, yEnd: ey / sourceHeight } };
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
      const fullY1 = Math.min(1000, Math.max(fullY0 + 1, Math.round((tile.yStart + (ty1 / 1000) * spanY) * 1000)));
      const fullX0 = Math.max(0, Math.min(1000, Math.round((xStart + (tx0 / 1000) * spanX) * 1000)));
      const fullX1 = Math.min(1000, Math.max(fullX0 + 1, Math.round((xStart + (tx1 / 1000) * spanX) * 1000)));
      if (fullX1 <= fullX0 || fullY1 <= fullY0) continue;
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
  const safePaddedApprox = () => {
    const padded: LiveTextBBox = {
      x0: clamp01(approxBBox.x0 - 0.003),
      y0: clamp01(approxBBox.y0 - 0.002),
      x1: clamp01(approxBBox.x1 + 0.003),
      y1: clamp01(approxBBox.y1 + 0.002),
    };
    return { bbox: padded, words: buildProportionalWords(text, padded) };
  };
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

  // Estimate local background RGB + variance from 2px above & below [by0..by1] across [bx0..bx1].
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

  // Colored / gradient / photo surface safety: if background variance is high, keep Gemini's exact box + safe padding
  let bgDevSum = 0;
  for (let i = 0; i < bgRs.length; i += 1) {
    bgDevSum += Math.abs(bgRs[i] - bgR) + Math.abs(bgGs[i] - bgG) + Math.abs(bgBs[i] - bgB);
  }
  const bgAvgDev = bgRs.length > 0 ? bgDevSum / (bgRs.length * 3) : 0;
  if (bgAvgDev > 28) return safePaddedApprox();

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
  const minPeakDist = isDarkSurface ? 20 : 26;
  if (maxDist < minPeakDist) return safePaddedApprox();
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
  if (peakRow < 0 || peakCount === 0) return safePaddedApprox();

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
  // Conservative vertical shrink guardrail: never shrink >12% on either top or bottom edge
  const maxVertShrink = Math.round(bh * 0.12);
  sy0 = Math.min(sy0, by0 + maxVertShrink);
  sy1 = Math.max(sy1, by1 - maxVertShrink);
  const snappedH = Math.max(4, sy1 - sy0 + 1);
  // Guardrail: never bloat vertically into surrounding button/card chrome
  if (snappedH > bh * 1.55) return fallback();

  // 2. Horizontal ink projection inside [sy0..sy1]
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
  if (runs.length === 0) return safePaddedApprox();

  // Seed with runs overlapping the original LLM box; expand across small intra-word char gaps
  const included: boolean[] = Array.from({ length: runs.length }, () => false);
  let anySeed = false;
  for (let i = 0; i < runs.length; i += 1) {
    if (runs[i].x1 >= bx0 && runs[i].x0 <= bx1) {
      included[i] = true;
      anySeed = true;
    }
  }
  if (!anySeed) return safePaddedApprox();

  const maxCharExtendGap = Math.max(3, Math.round(snappedH * 0.34));
  const maxOutwardReach = Math.max(6, Math.round(snappedH * 0.95));
  for (let i = runs.length - 2; i >= 0; i -= 1) {
    if (!included[i] && included[i + 1]) {
      if (runs[i + 1].x0 - runs[i].x1 <= maxCharExtendGap && bx0 - runs[i].x0 <= maxOutwardReach) {
        included[i] = true;
      }
    }
  }
  for (let i = 1; i < runs.length; i += 1) {
    if (!included[i] && included[i - 1]) {
      if (runs[i].x0 - runs[i - 1].x1 <= maxCharExtendGap && runs[i].x1 - bx1 <= maxOutwardReach) {
        included[i] = true;
      }
    }
  }

  const selectedRuns = runs.filter((_r, idx) => included[idx]);
  if (selectedRuns.length === 0) return safePaddedApprox();

  // Never splice off the first cluster on multi-word lines (prevents chopping real leading words like "Gọi", "Nhắn", "Nguyen")
  let sx0 = selectedRuns[0].x0;
  let sx1 = selectedRuns[selectedRuns.length - 1].x1;
  if (sx1 <= sx0) return safePaddedApprox();

  // Zero Destructive Shrink Guardrail: if pixel snapping would drop >16% of the horizontal width
  // (more than 8% per edge), preserve Gemini's unclipped horizontal span; otherwise cap inward shrink to <=8% per edge.
  const rawSnappedW = sx1 - sx0 + 1;
  if (rawSnappedW < bw * 0.84) {
    sx0 = Math.min(sx0, bx0);
    sx1 = Math.max(sx1, bx1);
  } else {
    const maxEdgeShrink = Math.round(bw * 0.08);
    sx0 = Math.min(sx0, bx0 + maxEdgeShrink);
    sx1 = Math.max(sx1, bx1 - maxEdgeShrink);
  }

  const snappedW = sx1 - sx0 + 1;
  if (snappedW > bw * 1.75) return fallback();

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
  // Encode directly to compact WebP (0.86) or JPEG (0.88), targeting ~100KB-320KB for fast upload & tokenization
  try {
    const png = canvas.toDataURL('image/png');
    if (png.startsWith('data:image/png') && png.length <= 460_000) return png;
    const webp = canvas.toDataURL('image/webp', 0.92);
    if (webp.startsWith('data:image/webp') && webp.length <= 460_000) return webp;
  } catch {
    // Fall through to JPEG
  }
  return canvas.toDataURL('image/jpeg', 0.92);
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
    const scale = Math.min(1, MAX_IMAGE_EDGE / maxDim);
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

      const tileSpecs = computeSpatialTiles(natW, natH);
      const tiles: Array<{ tile: SpatialTileSpec; dataUrl: string }> = [];
      for (const tile of tileSpecs) {
        const crop = computeSpatialTileCrop(tile, natW, natH, GEMINI_FAST_VISION_EDGE);
        const tc = document.createElement('canvas');
        tc.width = crop.width;
        tc.height = crop.height;
        try {
          const tctx = tc.getContext('2d');
          if (!tctx) return { tiles: [], pixels };
          tctx.fillStyle = '#ffffff';
          tctx.fillRect(0, 0, tc.width, tc.height);
          tctx.imageSmoothingEnabled = true;
          tctx.imageSmoothingQuality = 'high';
          // Crop original decoded pixels first, then resize just this region.
          tctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, tc.width, tc.height);
          const useOriginal = tileSpecs.length === 1 && crop.width === natW && crop.height === natH &&
            /^(data:image\/(png|webp|jpeg);)/.test(imageUrl) && imageUrl.length <= 460_000;
          tiles.push({ tile: crop.tile, dataUrl: useOriginal ? imageUrl : encodeCanvasForVision(tc) });
        } finally {
          tc.width = 0;
          tc.height = 0;
        }
      }
      return { tiles, pixels };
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

  // Always preserve valid 2-character Vietnamese words and 2-digit numbers on any surface
  if (text.length === 2 && (/^[\p{L}]{2}$/u.test(text) || /^\d{2}$/.test(text))) {
    return false;
  }

  // Isolated 1-character non-digit (e.g. "A", "v", "x", "o", "l", "I") with no horizontal neighbors is almost always an icon
  if (text.length === 1 && !/^[0-9]$/.test(text)) {
    return true;
  }

  // For isolated 1-char digits (e.g. "4"/"7" hallucinated on a solid paper-plane/play button),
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
      // On low-contrast colored cards, never falsely discard a valid digit
      if (maxDist < 18) return false;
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
      if (fillRatio >= 0.56) return true;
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
      // Run up to 2 tiles concurrently for fast scrolling/panorama OCR
      type TileBlockList = NonNullable<Awaited<ReturnType<typeof extractLiveTextBlocksWithGeminiFailover>>>;
      const validTileOutputs: Array<{ tile: SpatialTileSpec; blocks: TileBlockList }> = [];
      const tileConcurrency = 2;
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
      } else {
        // A timed-out tile may have been billed; don't retry the full image
        // or report half a page as complete. Fall back to the local engine.
        return null;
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
    bboxCalibrated: false, // model spatial estimates cannot be certified pixel-exact
    wordPixelSnapped: Boolean(pixels),
    engine: 'gemini',
    updatedAt: Date.now(),
  };
}

function isContextPunctuation(word: TesseractWordLike, index: number, words: readonly TesseractWordLike[]): boolean {
  const text = (word.text ?? '').trim();
  if (!/^[-\u2013\u2014:;,.+/%&|]$/u.test(text) || (word.confidence ?? 0) < 75 || !word.bbox) return false;
  const box = word.bbox;
  if (box.x1 <= box.x0 || box.y1 <= box.y0 || box.x1 - box.x0 > 35) return false;
  const before = words[index - 1], after = words[index + 1];
  const close = (neighbor: TesseractWordLike | undefined, left: boolean): boolean => {
    if (!neighbor?.bbox || !ALNUM_REGEX.test(neighbor.text ?? '') || (neighbor.confidence ?? 0) < 55) return false;
    const other = neighbor.bbox, h = Math.max(1, other.y1 - other.y0);
    const gap = left ? box.x0 - other.x1 : other.x0 - box.x1;
    const mid = (box.y0 + box.y1) / 2;
    return gap >= -h * .2 && gap <= h * 1.25 && mid >= other.y0 - h * .2 && mid <= other.y1 + h * .2;
  };
  // A vertical separator is often mistaken for a table border. Preserve it
  // only if the OCR engine emitted the actual glyph with strong confidence,
  // matched neighbouring words on both sides, and a text-sized stroke.
  if (text === '|') {
    if ((word.confidence ?? 0) < 85 || !close(before, true) || !close(after, false)) return false;
    const left = before.bbox!, right = after.bbox!;
    const height = box.y1 - box.y0;
    const lh = left.y1 - left.y0, rh = right.y1 - right.y0;
    if (lh <= 0 || rh <= 0 || height < .65 * Math.max(lh, rh) || height > 1.65 * Math.min(lh, rh)) return false;
    return box.x0 - left.x1 <= .85 * lh && right.x0 - box.x1 <= .85 * rh;
  }
  // Connectors such as hyphen/slash must join actual neighbouring words.
  // Sentence punctuation may follow a word very closely, never be standalone.
  if (/^[-\u2013\u2014+\/&]$/u.test(text)) return close(before, true) && close(after, false);
  return close(before, true) || close(after, false);
}

export function extractTesseractLines(blocks: TesseractBlockLike[], normWidth: number, normHeight: number, pad: number): LiveTextLine[] {
  const extracted: LiveTextLine[] = [];
  for (const block of blocks) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const validWords: LiveTextWord[] = [];
        const rawWords = line.words ?? [];
        for (const [wordIndex, word] of rawWords.entries()) {
          const wordText = (word.text || '').trim();
          const rawWb = word.bbox;
          if (!rawWb) continue;
          const wb = {
            x0: Math.max(0, rawWb.x0 - pad),
            y0: Math.max(0, rawWb.y0 - pad),
            x1: Math.min(normWidth, rawWb.x1 - pad),
            y1: Math.min(normHeight, rawWb.y1 - pad),
          };
          if ((wordText === '|' || !isValidOcrWord(wordText, wb, word.confidence, normWidth, normHeight)) && !isContextPunctuation(word, wordIndex, rawWords)) {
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
        const segments = splitWordsIntoLineSegments(validWords, normWidth / normHeight);
        for (const segment of segments) {
          const validated = buildValidatedLineSegment(segment, line.confidence);
          if (validated) extracted.push(validated);
        }
      }
    }
  }
  return extracted;
}

async function executeOcrPipeline(
  cacheKey: string,
  imageUrl: string,
  options?: {
    signal?: AbortSignal;
    allowGeminiFallback?: boolean;
    onProgressResult?: (result: LiveTextResult) => void;
  }
): Promise<LiveTextResult> {
  const signal = options?.signal;
  if (signal?.aborted) throw createAbortError();
  const pipelineStartedAt = Date.now();

  // Optional neural path only when its Vietnamese dictionary/model manifest passes the capability gate.
  if (isNeuralOcrSupported()) {
    try {
      const neural = await recognizeWithNeuralOcr(imageUrl, signal);
      if (signal?.aborted) throw createAbortError();
      if (neural && neural.lines.length > 0) {
        const neuralResult: LiveTextResult = {
          lines: neural.lines,
          fullText: neural.fullText,
          refined: false,
          hasAccurateBBoxes: true,
          bboxCalibrated: true,
          wordPixelSnapped: true,
          engine: 'neural',
          latencyMs: Math.max(1, neural.latencyMs || Date.now() - pipelineStartedAt),
          updatedAt: Date.now(),
        };
        await writeCache(cacheKey, neuralResult);
        return neuralResult;
      }
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw err;
      // Fall through gracefully to Tier 2 (OS-native TextDetector) and Tier 3 (Gemini / Tesseract)
    }
  }

  // Start initialization before image decode; both operations are independent.
  warmupLiveTextWorker();
  // Native detection races local recognition instead of blocking it for up to 4s.
  const { canvas, invertedCanvas, qualitySource, darkBackground, width, height, pad } = await preprocessImageToCanvas(imageUrl, signal, true);
  try {
    if (signal?.aborted) throw createAbortError();

    const nativeState: { result: LiveTextResult | null; settled: boolean } = { result: null, settled: false };
    let primaryShown = false;
    const nativePromise = tryNativeTextDetector(canvas, width, height, pad, signal)
      .then(result => {
        nativeState.result = result;
        if (!primaryShown && !signal?.aborted && result?.lines.length) {
          options?.onProgressResult?.({ ...result, latencyMs: Math.max(1, Date.now() - pipelineStartedAt) });
        }
        return result;
      })
      .catch(() => null)
      .finally(() => { nativeState.settled = true; });
    if (signal?.aborted) throw createAbortError();

    // Vietnamese-capable engine first. Model-generated spatial boxes are only
    // a fallback when local recognition cannot return any text.
    // Encode compact high-quality WebP blob off main thread for fast worker transfer & Leptonica decode
    const ocrInput = await canvasToFastBlob(canvas);
    // Encoding secondary pixels may be expensive; overlap it with the first
    // worker pass rather than waiting before showing the first text.
    const invertedInputPromise = invertedCanvas ? canvasToFastBlob(invertedCanvas) : Promise.resolve(null);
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



        const sortLinesReadingOrder = (list: LiveTextLine[]): void => {
          list.sort((a, b) => {
            const yDiff = a.bbox.y0 - b.bbox.y0;
            const avgHeight = ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2;
            if (Math.abs(yDiff) > avgHeight * 0.5) return yDiff;
            return a.bbox.x0 - b.bbox.x0;
          });
        };

        const { data } = await withTimeout(
          worker.recognize(ocrInput, {}, { text: true, blocks: true }),
          RECOGNIZE_TIMEOUT_MS,
          'Nhận diện văn bản trên ảnh quá thời gian.',
          signal
        );
        const lines = extractTesseractLines(data.blocks ?? [], normWidth, normHeight, pad);
        primaryShown = lines.length > 0;

        // Emit primary Tesseract pass immediately so user can select text without waiting for inverted pass
        if ((invertedCanvas || qualitySource || !nativeState.settled) && lines.length > 0 && !signal?.aborted && options?.onProgressResult) {
          const primaryLines = [...lines];
          sortLinesReadingOrder(primaryLines);
          options.onProgressResult({
            lines: primaryLines,
            fullText: primaryLines.map((l) => l.text).join('\n'),
            refined: false,
            hasAccurateBBoxes: true,
            engine: 'tesseract',
            latencyMs: Math.max(1, Date.now() - pipelineStartedAt),
            updatedAt: Date.now(),
          });
        }

        // Dual-polarity pass for mixed light+dark screenshots (captures white-on-blue cards, dark bars & dark previews)
        const invertedInput = await invertedInputPromise;
        if (invertedInput && !signal?.aborted) {
          try {
            const { data: invData } = await withTimeout(
              worker.recognize(invertedInput, {}, { text: true, blocks: true }),
              RECOGNIZE_TIMEOUT_MS,
              'Nhận diện văn bản vùng tối quá thời gian.',
              signal
            );
            const invLines = extractTesseractLines(invData.blocks ?? [], normWidth, normHeight, pad);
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

        // Mixed-polarity screenshots can contain white-on-dark pill labels
        // fragmented by general page segmentation. Only re-read up to three
        // weak compact regions, at native local pixel scale (no cloud).
        if (invertedCanvas && !isLowPowerModeEnabled() && !signal?.aborted) {
          let modeChanged = false;
          try {
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            const rgba = ctx?.getImageData(0, 0, canvas.width, canvas.height).data;
            if (rgba) {
              const regions = selectWeakDarkUiRegions(detectDarkUiRegions(rgba, canvas.width, canvas.height, pad),
                lines, normWidth, normHeight, pad);
              if (regions.length) {
                await worker.setParameters({ tessedit_pageseg_mode: '11' as TesseractPSM });
                modeChanged = true;
                for (const region of regions) {
                  if (signal?.aborted) break;
                  const crop = buildDarkUiCrop(rgba, canvas.width, region);
                  const c = document.createElement('canvas');
                  c.width = crop.width; c.height = crop.height;
                  try {
                    const cc = c.getContext('2d');
                    if (!cc) continue;
                    const pixels = cc.createImageData(crop.width, crop.height);
                    pixels.data.set(crop.rgba);
                    cc.putImageData(pixels, 0, 0);
                    const { data: cropped } = await withTimeout(
                      worker.recognize(await canvasToFastBlob(c), {}, { text: true, blocks: true }),
                      2000, 'Nhận diện nhãn nhỏ quá thời gian.', signal);
                    const recovered = extractTesseractLines(mapDarkUiCropBlocks(cropped.blocks ?? [], crop), normWidth, normHeight, pad);
                    const merged = mergeRecoveredDarkUiRegion(lines, recovered, region, normWidth, normHeight, pad);
                    lines.splice(0, lines.length, ...merged);
                  } finally { c.width = 0; c.height = 0; }
                }
              }
            }
          } catch { /* bounded optional recovery never discards measured base text */ }
          finally {
            if (modeChanged) await worker.setParameters({ tessedit_pageseg_mode: '3' as TesseractPSM }).catch(() => undefined);
          }
        }

        // Recover sparse, faint UI text at native resolution rather than
        // asking the user to zoom before scanning. Rank tiles from missing
        // light-ink pixels, so ordinary large documents remain one-pass.
        let qualityIncomplete = false;
        let possibleMissingBands: number | undefined;
        let possibleConflictingWords: number | undefined;
        if (qualitySource && !signal?.aborted) {
          let modeChanged = false;
          const qualityDeadline = Date.now() + 15_000;
          try {
            const sourceW = qualitySource.width, sourceH = qualitySource.height;
            const rgba = qualitySource.getContext('2d')?.getImageData(0, 0, sourceW, sourceH).data;
            const tiles = rgba && !darkBackground ? selectFaintUiTiles(rgba, sourceW, sourceH, lines) : [];
            if (rgba && tiles.length) {
              await worker.setParameters({ tessedit_pageseg_mode: '11' as TesseractPSM });
              modeChanged = true;
              for (const tile of tiles) {
                if (signal?.aborted || Date.now() >= qualityDeadline) { qualityIncomplete = true; break; }
                const raw = document.createElement('canvas'), scaled = document.createElement('canvas');
                raw.width = tile.x1 - tile.x0; raw.height = tile.y1 - tile.y0;
                const scale = Math.min(2, Math.sqrt(3_200_000 / (raw.width * raw.height)));
                const scaledWidth = Math.round(raw.width * scale), scaledHeight = Math.round(raw.height * scale);
                const tilePad = 16;
                scaled.width = scaledWidth + tilePad * 2; scaled.height = scaledHeight + tilePad * 2;
                try {
                  const ctx = raw.getContext('2d'), dest = scaled.getContext('2d');
                  if (!ctx || !dest) { qualityIncomplete = true; continue; }
                  const pixels = ctx.createImageData(raw.width, raw.height);
                  pixels.data.set(buildFaintUiTilePixels(rgba, sourceW, tile));
                  ctx.putImageData(pixels, 0, 0);
                  dest.fillStyle = '#fff'; dest.fillRect(0, 0, scaled.width, scaled.height);
                  dest.imageSmoothingEnabled = true; dest.imageSmoothingQuality = 'high';
                  dest.drawImage(raw, tilePad, tilePad, scaledWidth, scaledHeight);
                  const { data: recovered } = await withTimeout(
                    worker.recognize(await canvasToFastBlob(scaled), {}, { text: true, blocks: true }),
                    Math.max(1, Math.min(5000, qualityDeadline - Date.now())),
                    'Nhận diện chữ mờ quá thời gian.', signal);
                  const mapped = mapFaintTileBlocks(recovered.blocks ?? [], {
                    tile, sourceWidth: sourceW, sourceHeight: sourceH, scaledWidth, scaledHeight, pad: tilePad,
                  }, normWidth, normHeight, pad);
                  const merged = mergeFaintUiLines(lines, extractTesseractLines(mapped, normWidth, normHeight, pad));
                  lines.splice(0, lines.length, ...merged);
                } finally {
                  raw.width = raw.height = scaled.width = scaled.height = 0;
                }
              }
            }

            // A page-wide recognizer can confidently misread isolated tiny
            // Vietnamese words. The same engine reads the native crop as a
            // single line twice. Require agreement and measured geometry,
            // never change digits or infer from a vocabulary.
            if (!qualityIncomplete && !signal?.aborted && !darkBackground && Math.max(sourceW,sourceH)>=1400) {
              const regions = selectShortWordRegions(lines, sourceW, sourceH);
              if (regions.length) {
                const shortDeadline = Date.now() + 2800;
                modeChanged = true;
                await worker.setParameters({ tessedit_pageseg_mode: '7' as TesseractPSM });
                for (const region of regions) {
                  if (signal?.aborted || Date.now() >= shortDeadline) { qualityIncomplete = true; break; }
                  const original = lines[region.lineIndex];
                  const variants: LiveTextLine[][] = [];
                  for (const variant of SHORT_WORD_CROP_VARIANTS) {
                    if (signal?.aborted || Date.now() >= shortDeadline) { qualityIncomplete = true; break; }
                    const crop = document.createElement('canvas');
                    const sw = Math.round((region.x1-region.x0)*variant.scale);
                    const sh = Math.round((region.y1-region.y0)*variant.scale);
                    const cropPad = SHORT_WORD_CROP_PAD;
                    crop.width = sw + cropPad * 2; crop.height = sh + cropPad * 2;
                    try {
                      const ctx = crop.getContext('2d');
                      // Browsers without Canvas filters cannot produce the
                      // two required pixel variants. Leave the text alone.
                      if (!ctx || !('filter' in ctx)) break;
                      ctx.fillStyle = '#fff'; ctx.fillRect(0,0,crop.width,crop.height);
                      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
                      ctx.filter = variant.filter;
                      ctx.drawImage(qualitySource,region.x0,region.y0,region.x1-region.x0,region.y1-region.y0,
                        cropPad,cropPad,sw,sh);
                      const { data: wordResult } = await withTimeout(
                        worker.recognize(await canvasToFastBlob(crop), {}, { text: true, blocks: true }),
                        Math.max(1, Math.min(1000, shortDeadline - Date.now())),
                        'Kiểm tra dấu tiếng Việt quá thời gian.', signal);
                      const mapped = mapFaintTileBlocks(wordResult.blocks ?? [], {
                        tile: { ...region, background:255, score:0 }, sourceWidth:sourceW, sourceHeight:sourceH,
                        scaledWidth:sw,scaledHeight:sh,pad:cropPad,
                      }, normWidth,normHeight,pad);
                      variants.push(extractTesseractLines(mapped,normWidth,normHeight,pad));
                    } finally { crop.width = crop.height = 0; }
                  }
                  if (variants.length === 2 && variants[0].length === 1 && variants[1].length === 1) {
                    lines[region.lineIndex] = mergeAgreedShortWord(original,variants[0][0],variants[1][0]);
                  }
                }
              }
            }

            // Small blurred documents and dark backgrounds need a local
            // illumination model rather than a global contrast stretch.
            // Eligibility is based on measured uncovered text-like bands;
            // require two pixel reconstructions before filling any gap.
            if (!qualityIncomplete && !signal?.aborted && rgba &&
                (darkBackground || Math.max(sourceW,sourceH)<1400 || lines.length===0 ||
                 lines.filter(l=>(l.confidence??100)<75).length/Math.max(1,lines.length)>.20)) {
              const rawSource = document.createElement('canvas');
              const sourceScale = Math.min(1, Math.sqrt(3_500_000/(sourceW*sourceH)));
              rawSource.width=Math.max(1,Math.round(sourceW*sourceScale));
              rawSource.height=Math.max(1,Math.round(sourceH*sourceScale));
              const rw=rawSource.width,rh=rawSource.height;
              try {
                const rc=rawSource.getContext('2d',{willReadFrequently:true});
                if(rc){
                  rc.drawImage(qualitySource,0,0,rw,rh);
                  const rawPixels=rc.getImageData(0,0,rw,rh).data;
                  const local=normalizeAdaptiveOcrPixels(rawPixels,rw,rh,darkBackground,ADAPTIVE_OCR_VARIANTS[0]);
                  const bands=adaptiveTextBands(local,rw,rh,lines);
                  const weak=lines.some(l=>(l.confidence??100)<75);
                  const plausible=bands.length>=2||(bands.length===1&&lines.length===0);
                  possibleMissingBands=plausible?bands.filter(b=>b.uncovered).length:0;
                  if(plausible && (possibleMissingBands>0||weak)){
                    const adaptiveDeadline=Date.now()+14_000;
                    modeChanged=true;
                    await worker.setParameters({tessedit_pageseg_mode:'3' as TesseractPSM});
                    const passes:LiveTextLine[][]=[];
                    for(const [i,variant] of ADAPTIVE_OCR_VARIANTS.entries()){
                      if(signal?.aborted||Date.now()>=adaptiveDeadline){qualityIncomplete=true;break;}
                      const source=document.createElement('canvas'),input=document.createElement('canvas');
                      source.width=rw;source.height=rh;input.width=normWidth+pad*2;input.height=normHeight+pad*2;
                      try{
                        const sc=source.getContext('2d'),ic=input.getContext('2d');
                        if(!sc||!ic){qualityIncomplete=true;break;}
                        const data=sc.createImageData(rw,rh);
                        data.data.set(i===0?local:normalizeAdaptiveOcrPixels(rawPixels,rw,rh,darkBackground,variant));
                        sc.putImageData(data,0,0);
                        ic.fillStyle='#fff';ic.fillRect(0,0,input.width,input.height);
                        ic.imageSmoothingEnabled=true;ic.imageSmoothingQuality='high';
                        ic.drawImage(source,pad,pad,normWidth,normHeight);
                        const {data:recovered}=await withTimeout(
                          worker.recognize(await canvasToFastBlob(input),{},{text:true,blocks:true}),
                          Math.max(1,Math.min(7000,adaptiveDeadline-Date.now())),
                          'Nhận diện ảnh tối hoặc mờ quá thời gian.',signal);
                        passes.push(extractTesseractLines(recovered.blocks??[],normWidth,normHeight,pad));
                      }finally{source.width=source.height=input.width=input.height=0;}
                    }
                    if(passes.length===2){
                      possibleConflictingWords=countAdaptiveConflicts(lines,passes[0],passes[1]);
                      const merged=mergeAdaptiveConsensus(lines,passes[0],passes[1]);
                      lines.splice(0,lines.length,...merged);
                      possibleMissingBands=adaptiveTextBands(local,rw,rh,lines).filter(b=>b.uncovered).length;
                    }
                  }
                }else{qualityIncomplete=true;}
              }finally{rawSource.width=rawSource.height=0;}
            }
          } catch {
            qualityIncomplete = true;
            // A timed-out/aborted WASM recognize may still be running. Reset
            // the singleton before releasing its serialized queue; otherwise
            // the next viewer could wait for an abandoned quality scan.
            if (modeChanged) { modeChanged = false; await terminateLiveTextWorker(); }
          } finally {
            if (modeChanged) await worker.setParameters({ tessedit_pageseg_mode: '3' as TesseractPSM }).catch(() => undefined);
          }
        }
        sortLinesReadingOrder(lines);

        const fullText = lines.map((l) => l.text).join('\n');
        return {
          lines,
          fullText,
          refined: false,
          hasAccurateBBoxes: true,
          engine: 'tesseract',
          latencyMs: Math.max(1, Date.now() - pipelineStartedAt),
          updatedAt: Date.now(),
          qualityIncomplete,
          possibleMissingBands,
          possibleConflictingWords,
        };
      }, signal);
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw err;
      tesseractError = err;
    }

    if (signal?.aborted) throw createAbortError();

    // If local OCR succeeded, retain native gaps only when already available
    // or quickly settling. A failed/slow OS API cannot delay the final text.
    if (!nativeState.settled) {
      const localHasText = Boolean(tesseractResult?.lines.length);
      if (localHasText) {
        await Promise.race([nativePromise, new Promise<void>(resolve => setTimeout(resolve, 100))]);
      } else {
        await nativePromise;
      }
    }
    primaryShown = true; // suppress any late native preview
    const nativeResult = nativeState.result;

    // 3. Only one cloud fallback after local recognition actually failed.
    // Raw native text still beats discarding a verified preview.
    if (!tesseractResult || tesseractResult.lines.length === 0) {
      if (nativeResult?.lines.length) {
        await writeCache(cacheKey, nativeResult);
        return nativeResult;
      }
      if (options?.allowGeminiFallback === true && hasActiveGeminiVisionKey()) {
        const visionResult = await tryGeminiVisionBBoxPrimary(imageUrl, signal);
        if (signal?.aborted) throw createAbortError();
        if (visionResult?.lines.length) {
          const timedVisionFallback = { ...visionResult, latencyMs: Math.max(1, Date.now() - pipelineStartedAt) };
          await writeCache(cacheKey, timedVisionFallback);
          return timedVisionFallback;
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
        latencyMs: Math.max(1, Date.now() - pipelineStartedAt),
        updatedAt: Date.now(),
      };
    }

    // Native detector may catch a small label the local parser missed.
    if (nativeResult?.lines.length) {
      const lines = mergeOcrGapFill(tesseractResult.lines, nativeResult.lines);
      tesseractResult = { ...tesseractResult, lines, fullText: lines.map(line => line.text).join('\n') };
    }
    // Persist non-empty Tesseract result so reopening is instant.
    if (!tesseractResult.qualityIncomplete) await writeCache(cacheKey, tesseractResult);
    return tesseractResult;
  } finally {
    // Immediately release detached canvas GPU/RAM backing stores (prevents ~40MB/scan retention on mobile Safari/legacy devices)
    canvas.width = 0;
    canvas.height = 0;
    if (invertedCanvas) {
      invertedCanvas.width = 0;
      invertedCanvas.height = 0;
    }
    if (qualitySource) qualitySource.width = qualitySource.height = 0;
  }
}

function startInFlightScan(
  cacheKey: string,
  imageUrl: string,
  options?: {
    signal?: AbortSignal;
    allowGeminiFallback?: boolean;
    onProgressResult?: (result: LiveTextResult) => void;
  }
): Promise<LiveTextResult> {
  const channel = new LiveTextProgressChannel<LiveTextResult>();
  inFlightProgress.set(cacheKey, channel);
  if (options?.onProgressResult) channel.subscribe(options.onProgressResult);
  const scanPromise = executeOcrPipeline(cacheKey, imageUrl, {
    ...options,
    onProgressResult: (result) => channel.publish(result),
  }).finally(() => {
    channel.clear();
    if (inFlightScans.get(cacheKey) === scanPromise) {
      inFlightScans.delete(cacheKey);
      inFlightProgress.delete(cacheKey);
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
 * Proactively pre-scans up to 8 uncached images locally in the background, serially.
 * Never starts a provider request or competes with a known active scan.
 * Skips automatically in Low-Power Mode to protect weak PCs.
 */
export function prefetchImagesLiveText(
  images: Array<{ id: string; url: string }>,
  options?: { immediate?: boolean }
): void {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return;
  if (isLowPowerModeEnabled()) return;
  if (!Array.isArray(images) || images.length === 0) return;

  const useGeminiFallback = false; // background prefetch is local-only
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
    if (memHit && (memHit.lines.length > 0 || memHit.fullText.trim().length > 0)) {
      continue;
    }
    targets.push({ url: img.url, cacheKey });
  }

  if (targets.length === 0) return;

  // Pre-warm local Neural OCR worker (or fallback worker) on idle
  warmupLiveTextWorker();

  const runPrefetch = () => {
    const concurrency = 1;
    let cursor = 0;
    const workerLoop = async () => {
      while (cursor < targets.length) {
        if (isLowPowerModeEnabled() || inFlightScans.size > 0) break;
        const target = targets[cursor++];
        if (!target || inFlightScans.has(target.cacheKey)) continue;
        try {
          const idbHit = await readCache(target.cacheKey);
          const hasText = Boolean(idbHit && (idbHit.lines.length > 0 || idbHit.fullText.trim().length > 0));
          if (hasText) {
            continue;
          }
          if (isLowPowerModeEnabled() || inFlightScans.size > 0) {
            continue;
          }
          await startInFlightScan(target.cacheKey, target.url, {
            allowGeminiFallback: useGeminiFallback,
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
      return cached;
    }

    // 2. Attach to an already in-flight scan (e.g. background prefetch) instead of duplicating OCR
    const existing = inFlightScans.get(cacheKey);
    if (existing) {
      let emitted = false;
      const unsubscribe = inFlightProgress.get(cacheKey)?.subscribe(progress => {
        if (signal?.aborted) return;
        emitted = true;
        options?.onRawResult?.(progress);
        options?.onRefiningStart?.();
      });
      try {
        const sharedResult = await awaitWithAbortSignal(existing, signal);
        if (signal?.aborted) throw createAbortError();
        if (emitted) {
          (options?.onRefinedResult ?? options?.onRawResult)?.(sharedResult);
          options?.onRefiningEnd?.();
        } else {
          options?.onRawResult?.(sharedResult);
        }
        return sharedResult;
      } catch (err) {
        if (signal?.aborted) throw createAbortError();
        if (!isAbortError(err)) throw err;
        // Previous caller aborted its own scan; fall through to a fresh scan.
      } finally {
        unsubscribe?.();
      }
    }
  }

  // Native and primary-pass progress is emitted by the same pipeline.
  // Do not decode the same large image a second time for a separate preview.
  let emittedProgressivePreview = false;
  let scanCompleted = false;

  // 3. Run OCR pipeline and track in inFlightScans for deduplication
  let result: LiveTextResult;
  try {
    result = await startInFlightScan(cacheKey, imageUrl, {
      signal,
      allowGeminiFallback: false,
      onProgressResult: (progressResult) => {
        if (signal?.aborted || scanCompleted) return;
        emittedProgressivePreview = true;
        options?.onRawResult?.(progressResult);
        options?.onRefiningStart?.();
      },
    });
  } finally {
    scanCompleted = true;

  }
  if (signal?.aborted) throw createAbortError();

  // Emit final result (or upgrade native/primary-pass preview seamlessly)
  if (emittedProgressivePreview) {
    (options?.onRefinedResult ?? options?.onRawResult)?.(result);
    options?.onRefiningEnd?.();
  } else {
    options?.onRawResult?.(result);
  }

  return result;
}


/**
 * Merge cloud candidates only in previously uncovered regions. Do not let
 * estimated AI boxes overwrite local measured coordinates or verified text.
 */
export function mergeOcrGapFill(local: readonly LiveTextLine[], extra: readonly LiveTextLine[]): LiveTextLine[] {
  const kept = [...local];
  for (const candidate of extra) {
    const area = Math.max(1e-8, (candidate.bbox.x1 - candidate.bbox.x0) * (candidate.bbox.y1 - candidate.bbox.y0));
    const overlaps = kept.some(existing => {
      const existingArea = Math.max(1e-8, (existing.bbox.x1 - existing.bbox.x0) * (existing.bbox.y1 - existing.bbox.y0));
      const ix = Math.max(0, Math.min(candidate.bbox.x1, existing.bbox.x1) - Math.max(candidate.bbox.x0, existing.bbox.x0));
      const iy = Math.max(0, Math.min(candidate.bbox.y1, existing.bbox.y1) - Math.max(candidate.bbox.y0, existing.bbox.y0));
      return ix * iy / Math.min(area, existingArea) >= 0.3;
    });
    if (!overlaps) kept.push(candidate);
  }
  return kept.sort((a, b) => {
    const yDiff = a.bbox.y0 - b.bbox.y0;
    const avgH = ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2;
    return Math.abs(yDiff) > avgH * 0.5 ? yDiff : a.bbox.x0 - b.bbox.x0;
  });
}

/** Entry point for an explicit per-image user action. The ordinary local OCR
 * path and background prefetch never invoke providers. Cloud geometry is
 * approximate and isn't persisted over the exact local cache. */
export async function recognizeImageLiveTextWithAi(
  imageId: string, imageUrl: string, mode: 'text' | 'image', signal?: AbortSignal,
): Promise<LiveTextResult | null> {
  if (signal?.aborted) throw createAbortError();
  const key = buildLiveTextCacheKey(imageId, imageUrl);
  const cached = await readCache(key);
  if (signal?.aborted) throw createAbortError();
  if (mode === 'text') {
    if (!cached) throw new Error('Hãy quét chữ trên máy trước.');
    if (!hasActiveAiTextKey()) throw new Error('Chưa có khóa API AI khả dụng.');
    if (cached.refined || !needsVietnameseDiacriticPolish(cached.lines)) return cached;
    return tryRefineLinesWithAi(cached, key, { signal });
  }
  if (!hasActiveGeminiVisionKey()) throw new Error('Chưa có khóa API hỗ trợ nhận diện ảnh.');
  const result = await tryGeminiVisionBBoxPrimary(imageUrl, signal);
  if (signal?.aborted) throw createAbortError();
  if (!result?.lines.length) return null;
  const lines = mergeOcrGapFill(cached?.lines ?? [], result.lines);
  return { ...result, lines, fullText: lines.map(line => line.text).join('\n'), bboxCalibrated: false };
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
