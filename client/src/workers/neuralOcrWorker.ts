/// <reference lib="webworker" />
/**
 * Dedicated Local Neural OCR Web Worker (Zalo Desktop / RapidOCR-class pipeline).
 *
 * - Lazily imports `onnxruntime-web` inside the worker so main bundle stays 100% lean.
 * - Auto-selects execution provider: WebGPU -> WASM SIMD multi-thread -> WASM single-thread.
 * - Permanently caches PP-OCRv5 ONNX models (`det`, `rec`, `dict`) in CacheStorage
 *   (`buyo-neural-ocr-models-v2`) with IndexedDB fallback, multi-mirror failover, and
 *   strict binary/WASM magic-header validation.
 * - Runs Stage 1 DBNet detection + Stage 2 batched 48px SVTR/CRNN recognition locally in ~150-450ms.
 */
import type { LiveTextLine } from '../services/liveTextService';
import { readWasmHeader } from '../services/ocrWasmProbe';
import {
  REC_BATCH_SIZE,
  REC_IMG_HEIGHT,
  REC_MAX_WIDTH,
  buildCtcAlignedWords,
  buildInvertedDetTensorData,
  computeAdaptiveDetMaxSide,
  computeDetResizeDimensions,
  decodeCtcGreedy,
  extractDbNetBoxes,
  hasValidWasmMagicHeader,
  mergeDualPolarityBoxes,
  normalizeRecCropPolarity,
  shouldAcceptNeuralLine,
  supportsVietnameseOcrAlphabet,
  snapDbNetBoxToGlyphInk,
  type CtcDecodeResult,
} from '../services/neuralOcrPostprocess';

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

interface ModelAssetSpec {
  id: 'det' | 'rec' | 'dict';
  cacheKey: string;
  urls: readonly string[];
  minBytes: number;
  maxBytes: number;
  isText?: boolean;
  sha256?: string;
}

const MODEL_CACHE_BUCKET = 'buyo-neural-ocr-models-v2';
const MODEL_IDB_NAME = 'buyo_neural_ocr_models_v2';
const MODEL_IDB_STORE = 'assets';
const ORT_WASM_BASE_PATH = '/ocr/ort/';
const ORT_WASM_PROBE_FILE = `${ORT_WASM_BASE_PATH}ort-wasm-simd-threaded.jsep.wasm`;
const MIRROR_STAGGER_MS = 2_500;
const MODEL_FETCH_TIMEOUT_MS = 25_000;

// Apache-2.0 PP-OCRv5 ONNX models with multi-mirror failover (Hugging Face primary + HF Mirror)
const MODEL_ASSETS: Record<ModelAssetSpec['id'], ModelAssetSpec> = {
  det: {
    id: 'det',
    cacheKey: 'https://buyo.local/ocr-models/v2/det-v5-mobile.onnx',
    urls: [
      'https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx',
      'https://hf-mirror.com/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx',
    ],
    // Official Apache-2.0 PaddlePaddle mobile detector, 4,826,518 bytes.
    // Previous server detector was 88,030,804 bytes and always failed this cap.
    sha256: 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d',
    minBytes: 4_826_518,
    maxBytes: 4_826_518,
  },
  rec: {
    id: 'rec',
    cacheKey: 'https://buyo.local/ocr-models/v2/rec.onnx',
    urls: [
      'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/latin/rec.onnx',
      'https://hf-mirror.com/monkt/paddleocr-onnx/resolve/main/languages/latin/rec.onnx',
    ],
    minBytes: 1_000_000,
    maxBytes: 25_000_000,
  },
  dict: {
    id: 'dict',
    cacheKey: 'https://buyo.local/ocr-models/v2/dict.txt',
    urls: [
      'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/latin/dict.txt',
      'https://hf-mirror.com/monkt/paddleocr-onnx/resolve/main/languages/latin/dict.txt',
    ],
    minBytes: 400,
    maxBytes: 250_000,
    isText: true,
  },
};

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

interface RuntimeState {
  ort: OrtModule;
  detSession: OrtSession;
  recSession: OrtSession;
  dict: string[];
  backend: 'webgpu' | 'wasm-simd-mt' | 'wasm';
}

let runtimeState: RuntimeState | null = null;
let initPromise: Promise<RuntimeState> | null = null;
let ortWasmVerified = false;

function openModelIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(MODEL_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MODEL_IDB_STORE)) {
          db.createObjectStore(MODEL_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbAsset(key: string): Promise<ArrayBuffer | null> {
  const db = await openModelIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MODEL_IDB_STORE, 'readonly');
      const req = tx.objectStore(MODEL_IDB_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        resolve(req.result instanceof ArrayBuffer ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeIdbAsset(key: string, buffer: ArrayBuffer): Promise<void> {
  const db = await openModelIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MODEL_IDB_STORE, 'readwrite');
      tx.objectStore(MODEL_IDB_STORE).put(buffer, key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function validateAssetBytes(spec: ModelAssetSpec, bytes: Uint8Array): boolean {
  if (bytes.byteLength < spec.minBytes || bytes.byteLength > spec.maxBytes) {
    return false;
  }
  // Reject HTML error pages mistakenly returned by proxies/CDNs
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(64, bytes.byteLength))).trimStart().toLowerCase();
  if (head.startsWith('<!doctype') || head.startsWith('<html')) {
    return false;
  }
  return true;
}

async function validateModelAsset(spec: ModelAssetSpec, buffer: ArrayBuffer): Promise<boolean> {
  if (!validateAssetBytes(spec, new Uint8Array(buffer))) return false;
  if (!spec.sha256) return true;
  if (!self.crypto?.subtle) return false;
  const digest = await self.crypto.subtle.digest('SHA-256', buffer);
  const hex = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
  return hex === spec.sha256;
}

async function verifySelfHostedOrtWasm(): Promise<void> {
  if (ortWasmVerified) return;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(ORT_WASM_PROBE_FILE, {
      credentials: 'omit',
      cache: 'force-cache',
      headers: { Range: 'bytes=0-3' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(
        `Self-hosted ONNX Runtime WASM unavailable at ${ORT_WASM_PROBE_FILE} (HTTP ${res.status}). Run "npm run sync:ort".`
      );
    }
    const header = await readWasmHeader(res);
    if (!hasValidWasmMagicHeader(header)) {
      throw new Error(
        `Invalid ONNX Runtime WASM binary at ${ORT_WASM_PROBE_FILE} (missing \\0asm magic header; received ${header.byteLength} header bytes).`
      );
    }
    ortWasmVerified = true;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchFromSingleMirror(
  spec: ModelAssetSpec,
  url: string,
  signal: AbortSignal
): Promise<ArrayBuffer> {
  const res = await fetch(url, {
    mode: 'cors',
    credentials: 'omit',
    cache: 'force-cache',
    signal,
  });
  if (!res.ok) {
    throw new Error(`Model download failed (${spec.id} from ${url}): HTTP ${res.status}`);
  }
  const buf = await res.arrayBuffer();
  if (!await validateModelAsset(spec, buf)) {
    throw new Error(`Model integrity check failed (${spec.id} from ${url}): ${buf.byteLength} bytes`);
  }
  return buf;
}

async function fetchWithMirrorFailover(spec: ModelAssetSpec): Promise<ArrayBuffer> {
  const controllers = spec.urls.map(() => new AbortController());
  const globalTimeout = setTimeout(() => {
    for (const c of controllers) c.abort();
  }, MODEL_FETCH_TIMEOUT_MS);

  const timers: ReturnType<typeof setTimeout>[] = [];
  try {
    const attempts = spec.urls.map(
      (url, idx) =>
        new Promise<ArrayBuffer>((resolve, reject) => {
          const start = () => {
            if (controllers[idx].signal.aborted) {
              reject(new Error(`Mirror aborted (${spec.id})`));
              return;
            }
            fetchFromSingleMirror(spec, url, controllers[idx].signal).then(
              (buf) => {
                // Cancel remaining mirrors immediately once a valid payload arrives
                for (let j = 0; j < controllers.length; j++) {
                  if (j !== idx) controllers[j].abort();
                }
                resolve(buf);
              },
              reject
            );
          };

          if (idx === 0) {
            start();
          } else {
            // Stagger backup mirror slightly so primary avoids redundant bandwidth when healthy
            const t = setTimeout(start, MIRROR_STAGGER_MS * idx);
            timers.push(t);
          }
        })
    );

    return await Promise.any(attempts);
  } catch (err) {
    const detail = err instanceof AggregateError ? err.errors.map(String).join('; ') : String(err);
    throw new Error(`All model mirrors failed (${spec.id}): ${detail}`);
  } finally {
    clearTimeout(globalTimeout);
    for (const t of timers) clearTimeout(t);
  }
}

async function fetchCachedModelAsset(spec: ModelAssetSpec): Promise<ArrayBuffer> {
  // 1. Primary permanent cache: CacheStorage (`buyo-neural-ocr-models-v2`)
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(MODEL_CACHE_BUCKET);
      const cached = await cache.match(spec.cacheKey);
      if (cached && cached.ok) {
        const buf = await cached.arrayBuffer();
        if (await validateModelAsset(spec, buf)) {
          return buf;
        }
        await cache.delete(spec.cacheKey);
      }
    } catch {
      // Fall through to IDB / network
    }
  }

  // 2. Fallback permanent cache: IndexedDB
  const idbHit = await readIdbAsset(spec.cacheKey);
  if (idbHit && await validateModelAsset(spec, idbHit)) {
    return idbHit;
  }

  // 3. One-time resilient network fetch with multi-mirror failover
  const buf = await fetchWithMirrorFailover(spec);

  // Persist permanently to CacheStorage (preferred) AND IndexedDB fallback
  let savedToCacheStorage = false;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(MODEL_CACHE_BUCKET);
      await cache.put(
        spec.cacheKey,
        new Response(buf.slice(0), {
          status: 200,
          headers: {
            'Content-Type': spec.isText ? 'text/plain; charset=utf-8' : 'application/octet-stream',
          },
        })
      );
      savedToCacheStorage = true;
    } catch {
      // Quota or private-mode fallback to IDB
    }
  }
  if (!savedToCacheStorage) {
    await writeIdbAsset(spec.cacheKey, buf.slice(0));
  }

  return buf;
}

async function initNeuralRuntime(): Promise<RuntimeState> {
  if (runtimeState) return runtimeState;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    // Validate language support before downloading the heavier detection and
    // recognition models, not after an incompatible session has been created.
    const dictBuf = await fetchCachedModelAsset(MODEL_ASSETS.dict);

    const dictText = new TextDecoder('utf-8').decode(dictBuf);
    const dict = dictText
      .split(/\r?\n/)
      .map((line) => line.replace(/\r$/, ''))
      .filter((line) => line.length > 0);

    if (dict.length < 30 || !supportsVietnameseOcrAlphabet(dict)) {
      throw new Error('Neural OCR dictionary does not cover Vietnamese accents; using the Vietnamese local fallback.');
    }
    // Only bootstrap WASM after a compatible dictionary has been confirmed.
    // Fail fast with clear diagnostic if self-hosted WASM binaries are missing or HTML 404
    await verifySelfHostedOrtWasm();

    const ort = await import('onnxruntime-web');
    ort.env.wasm.wasmPaths = ORT_WASM_BASE_PATH;
    ort.env.wasm.simd = true;

    const canMultiThread = Boolean(self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined');
    ort.env.wasm.numThreads = canMultiThread
      ? Math.min(4, Math.max(1, self.navigator?.hardwareConcurrency || 2))
      : 1;

    const [detBuf, recBuf] = await Promise.all([
      fetchCachedModelAsset(MODEL_ASSETS.det),
      fetchCachedModelAsset(MODEL_ASSETS.rec),
    ]);

    const detBytes = new Uint8Array(detBuf);
    const recBytes = new Uint8Array(recBuf);

    // Backend selection ladder: WebGPU -> WASM SIMD multi-thread -> WASM single-thread
    let backend: RuntimeState['backend'] = canMultiThread ? 'wasm-simd-mt' : 'wasm';
    let detSession: OrtSession | null = null;
    let recSession: OrtSession | null = null;

    const hasWebGpu = typeof (self.navigator as Navigator & { gpu?: unknown })?.gpu !== 'undefined';
    if (hasWebGpu) {
      try {
        [detSession, recSession] = await Promise.all([
          ort.InferenceSession.create(detBytes, { executionProviders: ['webgpu', 'wasm'] }),
          ort.InferenceSession.create(recBytes, { executionProviders: ['webgpu', 'wasm'] }),
        ]);
        backend = 'webgpu';
      } catch {
        detSession = null;
        recSession = null;
      }
    }

    if (!detSession || !recSession) {
      [detSession, recSession] = await Promise.all([
        ort.InferenceSession.create(detBytes, { executionProviders: ['wasm'] }),
        ort.InferenceSession.create(recBytes, { executionProviders: ['wasm'] }),
      ]);
    }

    runtimeState = { ort, detSession, recSession, dict, backend };
    return runtimeState;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

function buildDetTensor(
  ort: OrtModule,
  bitmap: ImageBitmap,
  resizedW: number,
  resizedH: number,
  paddedW: number,
  paddedH: number
) {
  const canvas = new OffscreenCanvas(paddedW, paddedH);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, paddedW, paddedH);
  ctx.drawImage(bitmap, 0, 0, resizedW, resizedH);

  const { data } = ctx.getImageData(0, 0, paddedW, paddedH);
  const hw = paddedW * paddedH;
  const tensorData = new Float32Array(3 * hw);

  for (let i = 0; i < hw; i++) {
    const p = i * 4;
    // Standard PP-OCR RGB ImageNet normalization
    tensorData[i] = (data[p] / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
    tensorData[hw + i] = (data[p + 1] / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
    tensorData[2 * hw + i] = (data[p + 2] / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
  }

  return {
    tensor: new ort.Tensor('float32', tensorData, [1, 3, paddedH, paddedW]),
    rgba: data,
  };
}

async function recognizeBitmap(bitmap: ImageBitmap): Promise<{
  lines: LiveTextLine[];
  fullText: string;
  latencyMs: number;
  backend: RuntimeState['backend'];
}> {
  const startedAt = performance.now();
  const { ort, detSession, recSession, dict, backend } = await initNeuralRuntime();

  const origW = bitmap.width;
  const origH = bitmap.height;
  const adaptiveMaxSide = computeAdaptiveDetMaxSide(origW, origH);
  const detSpec = computeDetResizeDimensions(origW, origH, adaptiveMaxSide);

  // Stage 1: Pixel-exact DBNet Text Detection
  const detInputName = detSession.inputNames[0];
  const detOutputName = detSession.outputNames[0];
  const { tensor: detTensor, rgba: detRgba } = buildDetTensor(
    ort,
    bitmap,
    detSpec.resizedW,
    detSpec.resizedH,
    detSpec.paddedW,
    detSpec.paddedH
  );
  const detOutputs = await detSession.run({ [detInputName]: detTensor });
  const detOut = detOutputs[detOutputName];
  const detDims = detOut.dims;
  const mapH = detDims[detDims.length - 2] ?? detSpec.paddedH;
  const mapW = detDims[detDims.length - 1] ?? detSpec.paddedW;
  const probMap = detOut.data as Float32Array;

  const primaryBoxes = extractDbNetBoxes(
    probMap,
    mapW,
    mapH,
    origW,
    origH,
    detSpec.resizedW,
    detSpec.resizedH,
    {
      paddedW: detSpec.paddedW,
      paddedH: detSpec.paddedH,
    }
  );

  // Stage 1B: Dual-Polarity Inverted + Contrast-Boosted DBNet Pass
  // Recovers white/light text on dark, colored, or photographic backgrounds
  // (hero headlines, pill buttons, dark mode UI badges) that primary DBNet misses.
  const invertedData = buildInvertedDetTensorData(
    detRgba,
    detSpec.paddedW * detSpec.paddedH,
    IMAGENET_MEAN,
    IMAGENET_STD
  );
  const invertedTensor = new ort.Tensor('float32', invertedData, [1, 3, detSpec.paddedH, detSpec.paddedW]);
  const invertedOutputs = await detSession.run({ [detInputName]: invertedTensor });
  const invertedOut = invertedOutputs[detOutputName];
  const invDims = invertedOut.dims;
  const invMapH = invDims[invDims.length - 2] ?? detSpec.paddedH;
  const invMapW = invDims[invDims.length - 1] ?? detSpec.paddedW;
  const invProbMap = invertedOut.data as Float32Array;

  const secondaryBoxes = extractDbNetBoxes(
    invProbMap,
    invMapW,
    invMapH,
    origW,
    origH,
    detSpec.resizedW,
    detSpec.resizedH,
    {
      paddedW: detSpec.paddedW,
      paddedH: detSpec.paddedH,
      thresh: 0.22,
      boxThresh: 0.42,
    }
  );

  const detectedBoxes = mergeDualPolarityBoxes(primaryBoxes, secondaryBoxes, 0.35);

  if (detectedBoxes.length === 0) {
    return {
      lines: [],
      fullText: '',
      latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
      backend,
    };
  }

  // Stage 2: Batched 48px SVTR/CRNN Recognition
  const recInputName = recSession.inputNames[0];
  const recOutputName = recSession.outputNames[0];

  // Precompute crop resize widths and sort by width for minimal batch padding
  const cropItems = detectedBoxes.map((box, originalIndex) => {
    const bw = Math.max(1, box.pixelBox.x1 - box.pixelBox.x0);
    const bh = Math.max(1, box.pixelBox.y1 - box.pixelBox.y0);
    const targetW = Math.min(REC_MAX_WIDTH, Math.max(16, Math.ceil((bw / bh) * REC_IMG_HEIGHT)));
    return { box, originalIndex, targetW };
  });

  const sortedForBatch = [...cropItems].sort((a, b) => a.targetW - b.targetW);
  const recognizedByIndex = new Map<number, { decoded: CtcDecodeResult; validWidthRatio: number }>();

  const cropCanvas = new OffscreenCanvas(REC_MAX_WIDTH, REC_IMG_HEIGHT);
  const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
  if (!cropCtx) throw new Error('OffscreenCanvas 2D context unavailable for crop');

  for (let start = 0; start < sortedForBatch.length; start += REC_BATCH_SIZE) {
    const batch = sortedForBatch.slice(start, start + REC_BATCH_SIZE);
    const batchSize = batch.length;
    const maxBatchW = Math.ceil(batch[batch.length - 1].targetW / 8) * 8;
    const hw = REC_IMG_HEIGHT * maxBatchW;
    const batchTensorData = new Float32Array(batchSize * 3 * hw);

    for (let b = 0; b < batchSize; b++) {
      const item = batch[b];
      const { x0, y0, x1, y1 } = item.box.pixelBox;
      const bw = Math.max(1, x1 - x0);
      const bh = Math.max(1, y1 - y0);

      cropCanvas.width = item.targetW;
      cropCanvas.height = REC_IMG_HEIGHT;
      cropCtx.clearRect(0, 0, item.targetW, REC_IMG_HEIGHT);
      cropCtx.drawImage(bitmap, x0, y0, bw, bh, 0, 0, item.targetW, REC_IMG_HEIGHT);

      const rawCrop = cropCtx.getImageData(0, 0, item.targetW, REC_IMG_HEIGHT).data;
      const { rgba: data } = normalizeRecCropPolarity(rawCrop, item.targetW, REC_IMG_HEIGHT);
      const batchBase = b * 3 * hw;

      for (let row = 0; row < REC_IMG_HEIGHT; row++) {
        const srcRowBase = row * item.targetW;
        const dstRowBase = row * maxBatchW;
        for (let col = 0; col < item.targetW; col++) {
          const p = (srcRowBase + col) * 4;
          const dstIdx = dstRowBase + col;
          // Standard PP-OCRv5 rec normalization: (x / 255 - 0.5) / 0.5
          batchTensorData[batchBase + dstIdx] = (data[p] / 255 - 0.5) / 0.5;
          batchTensorData[batchBase + hw + dstIdx] = (data[p + 1] / 255 - 0.5) / 0.5;
          batchTensorData[batchBase + 2 * hw + dstIdx] = (data[p + 2] / 255 - 0.5) / 0.5;
        }
      }
    }

    const recTensor = new ort.Tensor('float32', batchTensorData, [batchSize, 3, REC_IMG_HEIGHT, maxBatchW]);
    const recOutputs = await recSession.run({ [recInputName]: recTensor });
    const recOut = recOutputs[recOutputName];
    const recDims = recOut.dims;
    const seqLen = recDims[1] ?? 0;
    const vocabSize = recDims[2] ?? 0;
    const allLogits = recOut.data as Float32Array;
    const stride = seqLen * vocabSize;

    for (let b = 0; b < batchSize; b++) {
      const slice = allLogits.subarray(b * stride, (b + 1) * stride);
      const validWidthRatio = maxBatchW > 0 ? batch[b].targetW / maxBatchW : 1;
      const decoded = decodeCtcGreedy(slice, seqLen, vocabSize, dict, validWidthRatio);
      recognizedByIndex.set(batch[b].originalIndex, { decoded, validWidthRatio });
    }
  }

  // Reconstruct lines in exact DBNet reading order with glyph-ink-snapped boxes & CTC-aligned words
  const lines: LiveTextLine[] = [];
  for (let i = 0; i < detectedBoxes.length; i++) {
    const rec = recognizedByIndex.get(i);
    if (!rec || !shouldAcceptNeuralLine(rec.decoded.text, rec.decoded.confidence)) continue;
    const box = detectedBoxes[i];
    const snappedBBox = snapDbNetBoxToGlyphInk(
      detRgba,
      detSpec.paddedW,
      detSpec.resizedW,
      detSpec.resizedH,
      box.bbox
    );
    const words = buildCtcAlignedWords(box.bbox, rec.decoded, rec.validWidthRatio);
    const alignedBBox = words.reduce((bounds, word) => ({
      x0: Math.min(bounds.x0, word.bbox.x0), y0: bounds.y0,
      x1: Math.max(bounds.x1, word.bbox.x1), y1: bounds.y1,
    }), snappedBBox);

    lines.push({
      text: rec.decoded.text,
      bbox: alignedBBox,
      words: words.map(word => ({ ...word, bbox: { ...word.bbox, y0: alignedBBox.y0, y1: alignedBBox.y1 } })),
      confidence: rec.decoded.confidence,
    });
  }

  return {
    lines,
    fullText: lines.map((l) => l.text).join('\n'),
    latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
    backend,
  };
}

type WorkerRequest =
  | { id: number; type: 'warmup' }
  | { id: number; type: 'recognize'; bitmap: ImageBitmap };

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg.id !== 'number') return;

  try {
    if (msg.type === 'warmup') {
      const state = await initNeuralRuntime();
      self.postMessage({ id: msg.id, ok: true, backend: state.backend });
      return;
    }

    if (msg.type === 'recognize') {
      try {
        const result = await recognizeBitmap(msg.bitmap);
        self.postMessage({ id: msg.id, ok: true, result });
      } finally {
        msg.bitmap.close();
      }
      return;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id: msg.id, ok: false, error: message });
  }
};
