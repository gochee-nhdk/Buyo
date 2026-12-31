/**
 * Lazy-loaded main-thread client bridge for Buyo's local Neural OCR Web Worker.
 *
 * Guarantees ZERO main-bundle bloat: the worker (and `onnxruntime-web`) is only
 * instantiated on the first OCR scan or idle warmup, and automatically terminated
 * after idle timeout to keep memory footprint lean.
 */
import type { LiveTextLine } from './liveTextService';

export interface NeuralOcrWorkerResult {
  lines: LiveTextLine[];
  fullText: string;
  latencyMs: number;
  backend: 'webgpu' | 'wasm-simd-mt' | 'wasm';
}

const NEURAL_WORKER_IDLE_MS = 45_000;
const NEURAL_RECOGNIZE_TIMEOUT_MS = 35_000;
const NEURAL_COLD_FOREGROUND_BUDGET_MS = 10_000;
const NEURAL_FAILURE_COOLDOWN_MS = 60_000;
let runtimeReady = false;
let failureUntil = 0;
// The bundled manifest's old "latin" recognition dictionary lacks ă/ơ/ư
// and most Vietnamese tone combinations. Do not advertise that as a viable
// Vietnamese engine or spend 35s downloading its incompatible model. A
// future validated Vietnamese-capable manifest may enable this gate.
export const NEURAL_VIETNAMESE_MODEL_READY = false;
export function neuralForegroundBudget(ready: boolean): number {
  return ready ? NEURAL_RECOGNIZE_TIMEOUT_MS : NEURAL_COLD_FOREGROUND_BUDGET_MS;
}

let workerInstance: Worker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let nextRequestId = 1;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

const pendingRequests = new Map<number, PendingRequest>();

export function isNeuralOcrSupported(): boolean {
  return (
    NEURAL_VIETNAMESE_MODEL_READY &&
    Date.now() >= failureUntil &&
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas !== 'undefined'
  );
}

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleTerminate(): void {
  clearIdleTimer();
  if (pendingRequests.size > 0) return;
  idleTimer = setTimeout(() => {
    terminateNeuralOcrWorker();
  }, NEURAL_WORKER_IDLE_MS);
}

function getOrCreateWorker(): Worker {
  clearIdleTimer();
  if (workerInstance) return workerInstance;

  const worker = new Worker(new URL('../workers/neuralOcrWorker.ts', import.meta.url), {
    type: 'module',
  });

  worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: NeuralOcrWorkerResult; backend?: string; error?: string }>) => {
    const data = event.data;
    if (!data || typeof data.id !== 'number') return;
    // A late success after a cold foreground timeout still proves the local
    // runtime is warm. Do not make the next image download models again.
    if (data.ok) {
      runtimeReady = true;
      failureUntil = 0;
    } else {
      runtimeReady = false;
      failureUntil = Date.now() + NEURAL_FAILURE_COOLDOWN_MS;
    }
    const pending = pendingRequests.get(data.id);
    if (!pending) return;
    pendingRequests.delete(data.id);
    clearTimeout(pending.timeoutId);
    scheduleIdleTerminate();

    if (data.ok) {
      pending.resolve(data.result ?? data.backend ?? true);
    } else {
      pending.reject(new Error(data.error || 'Neural OCR worker error'));
    }
  };

  worker.onerror = (event: ErrorEvent) => {
    failureUntil = Date.now() + NEURAL_FAILURE_COOLDOWN_MS;
    const err = new Error(event.message || 'Neural OCR worker crashed');
    for (const [id, pending] of pendingRequests) {
      clearTimeout(pending.timeoutId);
      pending.reject(err);
      pendingRequests.delete(id);
    }
    terminateNeuralOcrWorker();
  };

  workerInstance = worker;
  return worker;
}

export function terminateNeuralOcrWorker(): void {
  clearIdleTimer();
  runtimeReady = false;
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // Ignore worker termination errors
    }
    workerInstance = null;
  }
  for (const [id, pending] of pendingRequests) {
    clearTimeout(pending.timeoutId);
    pending.reject(new Error('Neural OCR worker terminated'));
    pendingRequests.delete(id);
  }
}

let warmupScheduled = false;

export function warmupNeuralOcrWorker(): void {
  if (!isNeuralOcrSupported() || warmupScheduled || runtimeReady || pendingRequests.size > 0) return;
  if (typeof document !== 'undefined' && document.documentElement?.dataset?.lowPower === 'true') {
    return;
  }

  warmupScheduled = true;
  const runWarmup = () => {
    warmupScheduled = false;
    if (!isNeuralOcrSupported() || runtimeReady || pendingRequests.size > 0) return;
    if (typeof document !== 'undefined' && document.documentElement?.dataset?.lowPower === 'true') {
      return;
    }
    try {
      const worker = getOrCreateWorker();
      const id = nextRequestId++;
      const timeoutId = setTimeout(() => {
        pendingRequests.delete(id);
        scheduleIdleTerminate();
      }, 30_000);
      pendingRequests.set(id, {
        resolve: () => {},
        reject: () => {},
        timeoutId,
      });
      worker.postMessage({ id, type: 'warmup' });
    } catch {
      // Best-effort idle warmup
    }
  };

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(
      runWarmup,
      { timeout: 3_000 }
    );
  } else {
    setTimeout(runWarmup, 250);
  }
}

async function decodeImageUrlToBitmap(imageUrl: string, signal?: AbortSignal): Promise<ImageBitmap> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const response = await fetch(imageUrl, { signal });
  if (!response.ok) {
    throw new Error(`Không thể tải ảnh cho Neural OCR (HTTP ${response.status})`);
  }
  const blob = await response.blob();
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  return createImageBitmap(blob);
}

export async function recognizeWithNeuralOcr(
  imageUrl: string,
  signal?: AbortSignal
): Promise<NeuralOcrWorkerResult> {
  if (!isNeuralOcrSupported()) {
    throw new Error('Trình duyệt không hỗ trợ OffscreenCanvas/Web Worker cho Neural OCR');
  }
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const bitmap = await decodeImageUrlToBitmap(imageUrl, signal);
  if (signal?.aborted) {
    bitmap.close();
    throw new DOMException('Aborted', 'AbortError');
  }

  let worker: Worker;
  try { worker = getOrCreateWorker(); } catch (err) {
    bitmap.close();
    failureUntil = Date.now() + NEURAL_FAILURE_COOLDOWN_MS;
    throw err;
  }
  const id = nextRequestId++;

  return new Promise<NeuralOcrWorkerResult>((resolve, reject) => {
    const onAbort = () => {
      const pending = pendingRequests.get(id);
      if (pending) {
        clearTimeout(pending.timeoutId);
        pendingRequests.delete(id);
        scheduleIdleTerminate();
      }
      reject(new DOMException('Aborted', 'AbortError'));
    };

    if (signal) {
      if (signal.aborted) {
        bitmap.close();
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timeoutId = setTimeout(() => {
      pendingRequests.delete(id);
      signal?.removeEventListener('abort', onAbort);
      scheduleIdleTerminate();
      // Permit fallback now, without aborting a model initialization which
      // may complete and make future scans much faster.
      if (!runtimeReady) failureUntil = Date.now() + NEURAL_FAILURE_COOLDOWN_MS;
      reject(new Error('Neural OCR quá thời gian chờ'));
    }, neuralForegroundBudget(runtimeReady));

    pendingRequests.set(id, {
      resolve: (val) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(val as NeuralOcrWorkerResult);
      },
      reject: (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
      timeoutId,
    });

    try {
      worker.postMessage({ id, type: 'recognize', bitmap }, [bitmap]);
    } catch (err) {
      bitmap.close();
      clearTimeout(timeoutId);
      pendingRequests.delete(id);
      signal?.removeEventListener('abort', onAbort);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
