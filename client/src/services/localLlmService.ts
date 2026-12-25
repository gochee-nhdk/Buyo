import type { InitProgressReport, MLCEngineInterface } from '@mlc-ai/web-llm';

export type AiEngineMode = 'auto' | 'local' | 'cloud';
export type LocalLlmFamily = 'qwen' | 'gemma';

export interface LocalLlmModelSpec {
  readonly modelId: string;
  readonly f32FallbackModelId: string;
  readonly name: string;
  readonly family: LocalLlmFamily;
  readonly sizeLabel: string;
  readonly minVramGb: number;
  readonly description: string;
  readonly badge?: string;
  readonly recommended?: boolean;
}

/**
 * Verified prebuilt MLC WebLLM catalog (every modelId and f32FallbackModelId
 * is checked against @mlc-ai/web-llm's prebuiltAppConfig.model_list in unit tests).
 */
export const LOCAL_LLM_MODELS: readonly LocalLlmModelSpec[] = [
  {
    modelId: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
    f32FallbackModelId: 'Qwen2.5-3B-Instruct-q4f32_1-MLC',
    name: 'Qwen 2.5 3B',
    family: 'qwen',
    sizeLabel: '~1.9 GB',
    minVramGb: 3,
    recommended: true,
    badge: 'Khuyên dùng • Giỏi Tiếng Việt',
    description:
      'Cân bằng tốt nhất cho viết lại, tóm tắt, sửa chính tả tiếng Việt và trích xuất dữ liệu PO.',
  },
  {
    modelId: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    f32FallbackModelId: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
    name: 'Qwen 2.5 1.5B',
    family: 'qwen',
    sizeLabel: '~1.1 GB',
    minVramGb: 2,
    description:
      'Nhanh và gọn cho laptop văn phòng, phản hồi mượt với các tác vụ ghi chú tiếng Việt.',
  },
  {
    modelId: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    f32FallbackModelId: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC',
    name: 'Qwen 2.5 0.5B',
    family: 'qwen',
    sizeLabel: '~0.4 GB',
    minVramGb: 1,
    badge: 'Siêu nhẹ',
    description:
      'Dung lượng dưới 1 GB, tải cực nhanh cho laptop đời cũ hoặc GPU VRAM thấp.',
  },
  {
    modelId: 'gemma-2-2b-it-q4f16_1-MLC',
    f32FallbackModelId: 'gemma-2-2b-it-q4f32_1-MLC',
    name: 'Gemma 2 2B',
    family: 'gemma',
    sizeLabel: '~1.6 GB',
    minVramGb: 2.5,
    description:
      'Mô hình mở từ Google với văn phong biên tập tự nhiên, súc tích và gọn gàng.',
  },
] as const;

export const DEFAULT_LOCAL_MODEL_ID = LOCAL_LLM_MODELS[0].modelId;

const ALLOWED_ENGINE_MODES: readonly AiEngineMode[] = ['auto', 'local', 'cloud'] as const;
const ENGINE_MODE_STORAGE_KEY = 'buyo_ai_engine_mode';
const LOCAL_MODEL_STORAGE_KEY = 'buyo_local_llm_model_id';

export const LOCAL_LLM_STATE_EVENT = 'buyo-local-llm-state-changed';

export interface WebGpuCapability {
  supported: boolean;
  hasF16: boolean;
  reason?: string;
}

export interface LocalLlmLoadProgress {
  modelId: string;
  modelName: string;
  progress: number; // 0..100
  stage: string;
  rawText?: string;
}

export interface GenerateLocalTextOptions {
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onToken?: (chunk: string, accumulated: string) => void;
  onProgress?: (progress: LocalLlmLoadProgress) => void;
}

let cachedWebGpuCapability: WebGpuCapability | null = null;
let activeWorker: Worker | null = null;
let activeEngine: MLCEngineInterface | null = null;
let loadedCatalogModelId: string | null = null;
let loadedRuntimeModelId: string | null = null;
let inFlightLoad: { modelId: string; promise: Promise<MLCEngineInterface> } | null = null;
let cachedModelIdsSnapshot = new Set<string>();

function emitLocalLlmStateChange(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(LOCAL_LLM_STATE_EVENT));
  }
}

export function findLocalModelSpec(modelId?: string | null): LocalLlmModelSpec | undefined {
  if (!modelId) return undefined;
  return LOCAL_LLM_MODELS.find((m) => m.modelId === modelId);
}

export function getAiEngineMode(): AiEngineMode {
  if (typeof localStorage === 'undefined') return 'auto';
  try {
    const raw = localStorage.getItem(ENGINE_MODE_STORAGE_KEY);
    const matched = ALLOWED_ENGINE_MODES.find((m) => m === raw);
    return matched ?? 'auto';
  } catch {
    return 'auto';
  }
}

/**
 * Persists engine routing preference strictly from a static allowlist
 * (CodeQL compliant: never writes arbitrary strings to localStorage).
 */
export function setAiEngineMode(mode: string): AiEngineMode {
  const matched = ALLOWED_ENGINE_MODES.find((m) => m === mode) ?? 'auto';
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ENGINE_MODE_STORAGE_KEY, matched);
    } catch {
      // Ignore quota / privacy mode errors
    }
  }
  emitLocalLlmStateChange();
  return matched;
}

export function getSelectedLocalModelId(): string {
  if (typeof localStorage === 'undefined') return DEFAULT_LOCAL_MODEL_ID;
  try {
    const raw = localStorage.getItem(LOCAL_MODEL_STORAGE_KEY);
    const matched = LOCAL_LLM_MODELS.find((m) => m.modelId === raw);
    return matched ? matched.modelId : DEFAULT_LOCAL_MODEL_ID;
  } catch {
    return DEFAULT_LOCAL_MODEL_ID;
  }
}

/**
 * Persists selected local model ID strictly from the static LOCAL_LLM_MODELS allowlist.
 */
export function setSelectedLocalModelId(modelId: string): string {
  const matched = LOCAL_LLM_MODELS.find((m) => m.modelId === modelId);
  const safeModelId = matched ? matched.modelId : DEFAULT_LOCAL_MODEL_ID;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_MODEL_STORAGE_KEY, safeModelId);
    } catch {
      // Ignore quota / privacy mode errors
    }
  }
  emitLocalLlmStateChange();
  return safeModelId;
}

/**
 * Synchronous feature check for navigator.gpu presence (never UA-sniffs).
 */
export function hasWebGpuNavigatorSync(): boolean {
  if (typeof navigator === 'undefined') return false;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter?: unknown } }).gpu;
  return Boolean(gpu && typeof gpu.requestAdapter === 'function');
}

/**
 * Full async WebGPU hardware & shader-f16 capability detection.
 */
export async function checkWebGpuCapability(forceRefresh = false): Promise<WebGpuCapability> {
  if (cachedWebGpuCapability && !forceRefresh) {
    return cachedWebGpuCapability;
  }

  if (typeof navigator === 'undefined') {
    cachedWebGpuCapability = {
      supported: false,
      hasF16: false,
      reason: 'Môi trường hiện tại không hỗ trợ trình duyệt WebGPU.',
    };
    return cachedWebGpuCapability;
  }

  const gpu = (navigator as Navigator & {
    gpu?: {
      requestAdapter?: () => Promise<{ features?: { has?: (name: string) => boolean } } | null>;
    };
  }).gpu;

  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    cachedWebGpuCapability = {
      supported: false,
      hasF16: false,
      reason: 'Thiết bị hoặc trình duyệt này chưa hỗ trợ WebGPU cho AI cục bộ.',
    };
    return cachedWebGpuCapability;
  }

  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) {
      cachedWebGpuCapability = {
        supported: false,
        hasF16: false,
        reason: 'Không tìm thấy GPU tương thích WebGPU trên thiết bị này.',
      };
      return cachedWebGpuCapability;
    }

    const hasF16 = Boolean(adapter.features && typeof adapter.features.has === 'function' && adapter.features.has('shader-f16'));
    cachedWebGpuCapability = {
      supported: true,
      hasF16,
    };
    return cachedWebGpuCapability;
  } catch {
    cachedWebGpuCapability = {
      supported: false,
      hasF16: false,
      reason: 'Không thể khởi tạo WebGPU adapter trên trình duyệt hiện tại.',
    };
    return cachedWebGpuCapability;
  }
}

export function getLoadedLocalModelId(): string | null {
  return loadedCatalogModelId;
}

export function isLocalModelLoaded(modelId?: string): boolean {
  if (!activeEngine || !loadedCatalogModelId) return false;
  if (!modelId) return true;
  return loadedCatalogModelId === modelId;
}

export function getCachedLocalModelsSnapshot(): string[] {
  return Array.from(cachedModelIdsSnapshot);
}

/**
 * Pure deterministic engine router used by Writing Tools, PO Parser, and Settings readiness checks.
 */
export function resolveEffectiveAiEngine(params: {
  mode: AiEngineMode;
  hasActiveGeminiKey: boolean;
  hasWebGpu: boolean;
  hasCachedOrLoadedLocalModel: boolean;
}): 'local' | 'cloud' | 'none' {
  const { mode, hasActiveGeminiKey, hasWebGpu, hasCachedOrLoadedLocalModel } = params;

  if (mode === 'local') {
    return hasWebGpu ? 'local' : 'none';
  }
  if (mode === 'cloud') {
    return hasActiveGeminiKey ? 'cloud' : 'none';
  }

  // mode === 'auto'
  if (hasWebGpu && hasCachedOrLoadedLocalModel) {
    return 'local';
  }
  if (hasActiveGeminiKey) {
    return 'cloud';
  }
  if (hasWebGpu) {
    return 'local';
  }
  return 'none';
}

export function resolveRuntimeModelId(catalogModelId: string, hasF16: boolean): string {
  const spec = findLocalModelSpec(catalogModelId) ?? LOCAL_LLM_MODELS[0];
  return hasF16 ? spec.modelId : spec.f32FallbackModelId;
}

/**
 * Translates MLC init progress text into concise Vietnamese stages.
 */
export function formatLocalProgressStage(rawText: string, progressPct: number): string {
  const lower = (rawText || '').toLowerCase();
  if (progressPct >= 100 || lower.includes('finish loading')) {
    return 'Sẵn sàng chạy cục bộ';
  }
  if (lower.includes('fetching') || lower.includes('download')) {
    return 'Đang tải trọng số mô hình...';
  }
  if (lower.includes('cache')) {
    return 'Đang nạp mô hình từ bộ nhớ đệm...';
  }
  if (lower.includes('shader') || lower.includes('webgpu') || lower.includes('gpu')) {
    return 'Đang biên dịch WebGPU shader...';
  }
  if (lower.includes('tokenizer')) {
    return 'Đang nạp bộ tách từ...';
  }
  return 'Đang khởi tạo AI cục bộ...';
}

/**
 * Linear O(n) stripper for <think>...</think> reasoning blocks (zero regex/ReDoS risk).
 */
export function stripThinkBlocksLinear(input: string): string {
  if (!input) return '';
  const openTag = '<think>';
  const closeTag = '</think>';
  const lower = input.toLowerCase();
  let cursor = 0;
  const parts: string[] = [];

  while (cursor < input.length) {
    const startIdx = lower.indexOf(openTag, cursor);
    if (startIdx === -1) {
      parts.push(input.slice(cursor));
      break;
    }
    if (startIdx > cursor) {
      parts.push(input.slice(cursor, startIdx));
    }
    const endIdx = lower.indexOf(closeTag, startIdx + openTag.length);
    if (endIdx === -1) {
      // Truncated unclosed <think> block: discard remainder
      break;
    }
    cursor = endIdx + closeTag.length;
  }

  return parts.join('').trim();
}

/**
 * Checks browser Cache API for which allowlisted catalog models are already cached offline.
 */
export async function getCachedLocalModels(): Promise<string[]> {
  if (typeof caches === 'undefined') {
    cachedModelIdsSnapshot = new Set();
    return [];
  }
  try {
    const webllm = await import('@mlc-ai/web-llm');
    const found: string[] = [];
    for (const model of LOCAL_LLM_MODELS) {
      let cached = false;
      try {
        cached = await webllm.hasModelInCache(model.modelId);
      } catch {
        cached = false;
      }
      if (!cached && model.f32FallbackModelId !== model.modelId) {
        try {
          cached = await webllm.hasModelInCache(model.f32FallbackModelId);
        } catch {
          cached = false;
        }
      }
      if (cached) {
        found.push(model.modelId);
      }
    }
    cachedModelIdsSnapshot = new Set(found);
    emitLocalLlmStateChange();
    return found;
  } catch {
    return Array.from(cachedModelIdsSnapshot);
  }
}

async function requestPersistentStorageBestEffort(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      await navigator.storage.persist();
    }
  } catch {
    // Non-fatal: browser may decline persistent storage
  }
}

/**
 * Unloads active WebLLM model from GPU VRAM and terminates the dedicated worker cleanly.
 */
export async function unloadLocalModel(): Promise<void> {
  const engineToUnload = activeEngine;
  const workerToTerminate = activeWorker;

  activeEngine = null;
  activeWorker = null;
  loadedCatalogModelId = null;
  loadedRuntimeModelId = null;
  inFlightLoad = null;

  if (engineToUnload) {
    try {
      await engineToUnload.unload();
    } catch {
      // Ignore teardown errors
    }
  }
  if (workerToTerminate) {
    try {
      workerToTerminate.terminate();
    } catch {
      // Ignore worker termination errors
    }
  }

  emitLocalLlmStateChange();
}

/**
 * Deletes cached model weights from browser Cache API to reclaim disk space.
 */
export async function clearLocalModelCache(modelId: string): Promise<void> {
  const spec = findLocalModelSpec(modelId);
  if (!spec) return;

  if (loadedCatalogModelId === spec.modelId) {
    await unloadLocalModel();
  }

  const webllm = await import('@mlc-ai/web-llm');
  try {
    await webllm.deleteModelAllInfoInCache(spec.modelId);
  } catch {
    // Ignore if primary variant not cached
  }
  if (spec.f32FallbackModelId !== spec.modelId) {
    try {
      await webllm.deleteModelAllInfoInCache(spec.f32FallbackModelId);
    } catch {
      // Ignore if f32 variant not cached
    }
  }

  cachedModelIdsSnapshot.delete(spec.modelId);
  emitLocalLlmStateChange();
}

/**
 * Loads (or downloads & caches) the requested local model inside the dedicated WebLLM Web Worker.
 */
export async function loadLocalModel(
  modelId?: string,
  onProgress?: (progress: LocalLlmLoadProgress) => void,
  signal?: AbortSignal
): Promise<MLCEngineInterface> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const spec = findLocalModelSpec(modelId ?? getSelectedLocalModelId()) ?? LOCAL_LLM_MODELS[0];
  const capability = await checkWebGpuCapability();
  if (!capability.supported) {
    throw new Error(
      capability.reason ||
        'Thiết bị này chưa hỗ trợ WebGPU cho AI cục bộ. Bạn có thể thêm Google Gemini API Key tại Cài đặt.'
    );
  }

  const runtimeModelId = resolveRuntimeModelId(spec.modelId, capability.hasF16);

  if (activeEngine && loadedRuntimeModelId === runtimeModelId) {
    onProgress?.({
      modelId: spec.modelId,
      modelName: spec.name,
      progress: 100,
      stage: 'Sẵn sàng chạy cục bộ',
    });
    return activeEngine;
  }

  if (inFlightLoad && inFlightLoad.modelId === runtimeModelId) {
    return inFlightLoad.promise;
  }

  // Unload any previously loaded model before allocating VRAM for the new one
  if (activeEngine || activeWorker) {
    await unloadLocalModel();
  }

  await requestPersistentStorageBestEffort();

  const loadPromise = (async (): Promise<MLCEngineInterface> => {
    const webllm = await import('@mlc-ai/web-llm');
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const worker = new Worker(new URL('../workers/webllm.worker.ts', import.meta.url), {
      type: 'module',
    });
    activeWorker = worker;

    const handleAbort = () => {
      try {
        worker.terminate();
      } catch {
        // Ignore
      }
      if (activeWorker === worker) {
        activeWorker = null;
        activeEngine = null;
        loadedCatalogModelId = null;
        loadedRuntimeModelId = null;
      }
    };

    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    try {
      const engine = await webllm.CreateWebWorkerMLCEngine(worker, runtimeModelId, {
        initProgressCallback: (report: InitProgressReport) => {
          const pct = Math.max(0, Math.min(100, Math.round((report.progress || 0) * 100)));
          onProgress?.({
            modelId: spec.modelId,
            modelName: spec.name,
            progress: pct,
            stage: formatLocalProgressStage(report.text || '', pct),
            rawText: report.text,
          });
        },
      });

      if (signal?.aborted) {
        await engine.unload().catch(() => {});
        worker.terminate();
        throw new DOMException('Aborted', 'AbortError');
      }

      activeEngine = engine;
      loadedCatalogModelId = spec.modelId;
      loadedRuntimeModelId = runtimeModelId;
      cachedModelIdsSnapshot.add(spec.modelId);
      setSelectedLocalModelId(spec.modelId);
      emitLocalLlmStateChange();
      return engine;
    } catch (err) {
      if (activeWorker === worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore
        }
        activeWorker = null;
        activeEngine = null;
        loadedCatalogModelId = null;
        loadedRuntimeModelId = null;
      }
      throw err;
    } finally {
      if (signal) {
        signal.removeEventListener('abort', handleAbort);
      }
    }
  })().finally(() => {
    if (inFlightLoad?.modelId === runtimeModelId) {
      inFlightLoad = null;
    }
  });

  inFlightLoad = { modelId: runtimeModelId, promise: loadPromise };
  return loadPromise;
}

/**
 * Generates text using the selected in-browser WebLLM model (auto-warming if needed).
 */
export async function generateLocalText(options: GenerateLocalTextOptions): Promise<{
  text: string;
  modelId: string;
  modelName: string;
}> {
  const {
    systemPrompt,
    userPrompt,
    temperature = 0.2,
    maxTokens = 1024,
    signal,
    onToken,
    onProgress,
  } = options;

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const selectedId = getSelectedLocalModelId();
  const spec = findLocalModelSpec(selectedId) ?? LOCAL_LLM_MODELS[0];
  const engine = await loadLocalModel(spec.modelId, onProgress, signal);

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (systemPrompt && systemPrompt.trim()) {
    messages.push({ role: 'system', content: systemPrompt.trim() });
  }
  messages.push({ role: 'user', content: userPrompt });

  const onAbort = () => {
    try {
      void engine.interruptGenerate();
    } catch {
      // Ignore interrupt errors
    }
  };
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    if (onToken) {
      const stream = await engine.chat.completions.create({
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      });
      let accumulated = '';
      for await (const chunk of stream) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const delta = chunk.choices?.[0]?.delta?.content || '';
        if (delta) {
          accumulated += delta;
          onToken(delta, accumulated);
        }
      }
      return {
        text: stripThinkBlocksLinear(accumulated),
        modelId: spec.modelId,
        modelName: spec.name,
      };
    }

    const reply = await engine.chat.completions.create({
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: false,
    });

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const rawContent = reply.choices?.[0]?.message?.content || '';
    return {
      text: stripThinkBlocksLinear(rawContent),
      modelId: spec.modelId,
      modelName: spec.name,
    };
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Internal test hook to reset cached WebGPU / in-memory state cleanly between unit test cases.
 */
export function __resetLocalLlmTestStateForTests(): void {
  cachedWebGpuCapability = null;
  cachedModelIdsSnapshot = new Set();
  loadedCatalogModelId = null;
  loadedRuntimeModelId = null;
  activeEngine = null;
  activeWorker = null;
  inFlightLoad = null;
}
