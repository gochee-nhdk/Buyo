import assert from 'node:assert';
import { prebuiltAppConfig } from '@mlc-ai/web-llm';
import {
  DEFAULT_LOCAL_MODEL_ID,
  LOCAL_LLM_MODELS,
  __resetLocalLlmTestStateForTests,
  checkWebGpuCapability,
  formatLocalProgressStage,
  getAiEngineMode,
  getSelectedLocalModelId,
  resolveEffectiveAiEngine,
  resolveRuntimeModelId,
  setAiEngineMode,
  setSelectedLocalModelId,
  stripThinkBlocksLinear,
} from './localLlmService.js';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

async function runTests() {
  console.log('=== LOCAL WEBLLM SERVICE UNIT TESTS ===\n');

  // 1. Every catalog modelId and f32FallbackModelId MUST exist verbatim in @mlc-ai/web-llm prebuiltAppConfig
  const prebuiltIds = new Set(prebuiltAppConfig.model_list.map((m) => m.model_id));
  assert(LOCAL_LLM_MODELS.length >= 3, 'Catalog must provide at least 3 verified models');
  for (const model of LOCAL_LLM_MODELS) {
    assert(
      prebuiltIds.has(model.modelId),
      `Catalog modelId "${model.modelId}" must exist verbatim in prebuiltAppConfig.model_list`
    );
    assert(
      prebuiltIds.has(model.f32FallbackModelId),
      `Catalog f32FallbackModelId "${model.f32FallbackModelId}" must exist verbatim in prebuiltAppConfig.model_list`
    );
  }
  assert(
    LOCAL_LLM_MODELS.some((m) => m.family === 'qwen' && m.recommended),
    'Catalog must include a recommended Qwen model for Vietnamese'
  );
  assert(
    LOCAL_LLM_MODELS.some((m) => m.family === 'gemma'),
    'Catalog must include a Gemma model'
  );
  console.log(`[PASS] 1. All ${LOCAL_LLM_MODELS.length} catalog models (+ f32 fallbacks) verified in @mlc-ai/web-llm prebuiltAppConfig`);

  // 2. Allowlist validation & safe fallback for localStorage preferences
  const origLocalStorage = globalThis.localStorage;
  (globalThis as any).localStorage = createMemoryStorage();
  try {
    assert.strictEqual(getAiEngineMode(), 'auto', 'Default engine mode must be auto');
    assert.strictEqual(getSelectedLocalModelId(), DEFAULT_LOCAL_MODEL_ID, 'Default local model must match catalog[0]');

    assert.strictEqual(setAiEngineMode('local'), 'local');
    assert.strictEqual(getAiEngineMode(), 'local');
    assert.strictEqual(setAiEngineMode('cloud'), 'cloud');
    assert.strictEqual(getAiEngineMode(), 'cloud');

    // Reject arbitrary / tainted mode strings
    assert.strictEqual(setAiEngineMode('AIzaSyTaintedSecret' as any), 'auto');
    assert.strictEqual(globalThis.localStorage.getItem('buyo_ai_engine_mode'), 'auto');
    globalThis.localStorage.setItem('buyo_ai_engine_mode', 'injected_mode');
    assert.strictEqual(getAiEngineMode(), 'auto', 'Corrupted storage value must fall back to auto');

    // Model ID allowlist validation
    const gemmaModel = LOCAL_LLM_MODELS.find((m) => m.family === 'gemma')!;
    assert.strictEqual(setSelectedLocalModelId(gemmaModel.modelId), gemmaModel.modelId);
    assert.strictEqual(getSelectedLocalModelId(), gemmaModel.modelId);

    assert.strictEqual(setSelectedLocalModelId('untrusted-model-id'), DEFAULT_LOCAL_MODEL_ID);
    assert.strictEqual(globalThis.localStorage.getItem('buyo_local_llm_model_id'), DEFAULT_LOCAL_MODEL_ID);
    globalThis.localStorage.setItem('buyo_local_llm_model_id', 'bad-value');
    assert.strictEqual(getSelectedLocalModelId(), DEFAULT_LOCAL_MODEL_ID);
    console.log('[PASS] 2. Static allowlist validation & safe fallback verified for engine mode and model ID');
  } finally {
    (globalThis as any).localStorage = origLocalStorage;
  }

  // 3. Provider routing logic (local / cloud / auto)
  assert.strictEqual(
    resolveEffectiveAiEngine({ mode: 'local', hasActiveGeminiKey: true, hasWebGpu: true, hasCachedOrLoadedLocalModel: false }),
    'local',
    'Explicit local mode must ALWAYS route to local when WebGPU is available (even with Gemini keys)'
  );
  assert.strictEqual(
    resolveEffectiveAiEngine({ mode: 'local', hasActiveGeminiKey: true, hasWebGpu: false, hasCachedOrLoadedLocalModel: false }),
    'none',
    'Explicit local mode must NEVER silently leak to cloud when WebGPU is unavailable'
  );
  assert.strictEqual(
    resolveEffectiveAiEngine({ mode: 'cloud', hasActiveGeminiKey: true, hasWebGpu: true, hasCachedOrLoadedLocalModel: true }),
    'cloud',
    'Explicit cloud mode must route to cloud when Gemini key exists'
  );
  assert.strictEqual(
    resolveEffectiveAiEngine({ mode: 'cloud', hasActiveGeminiKey: false, hasWebGpu: true, hasCachedOrLoadedLocalModel: true }),
    'none',
    'Explicit cloud mode with 0 keys must return none'
  );
  assert.strictEqual(
    resolveEffectiveAiEngine({ mode: 'auto', hasActiveGeminiKey: true, hasWebGpu: true, hasCachedOrLoadedLocalModel: true }),
    'local',
    'Auto mode prefers local when a local model is already cached/loaded'
  );
  assert.strictEqual(
    resolveEffectiveAiEngine({ mode: 'auto', hasActiveGeminiKey: true, hasWebGpu: true, hasCachedOrLoadedLocalModel: false }),
    'cloud',
    'Auto mode uses cloud smoothly when Gemini key is active and no local model is downloaded yet'
  );
  assert.strictEqual(
    resolveEffectiveAiEngine({ mode: 'auto', hasActiveGeminiKey: false, hasWebGpu: true, hasCachedOrLoadedLocalModel: false }),
    'local',
    'Auto mode with 0 Gemini keys on WebGPU desktop routes to local AI'
  );
  assert.strictEqual(
    resolveEffectiveAiEngine({ mode: 'auto', hasActiveGeminiKey: false, hasWebGpu: false, hasCachedOrLoadedLocalModel: false }),
    'none',
    'Auto mode with 0 keys and no WebGPU returns none'
  );
  console.log('[PASS] 3. Engine routing matrix (auto / local / cloud) verified across all 8 states');

  // 4. WebGPU capability detection & f16/f32 runtime model resolution
  __resetLocalLlmTestStateForTests();
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    });
    const noGpuCap = await checkWebGpuCapability(true);
    assert.strictEqual(noGpuCap.supported, false, 'Missing navigator.gpu must report unsupported');
    assert.strictEqual(noGpuCap.hasF16, false);
    assert(Boolean(noGpuCap.reason), 'Missing navigator.gpu must include Vietnamese reason');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        gpu: {
          requestAdapter: async () => null,
        },
      },
    });
    const nullAdapterCap = await checkWebGpuCapability(true);
    assert.strictEqual(nullAdapterCap.supported, false, 'Null GPU adapter must report unsupported');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        gpu: {
          requestAdapter: async () => ({
            features: new Set(['shader-f16']),
          }),
        },
      },
    });
    const f16Cap = await checkWebGpuCapability(true);
    assert.strictEqual(f16Cap.supported, true);
    assert.strictEqual(f16Cap.hasF16, true);
    assert.strictEqual(
      resolveRuntimeModelId(DEFAULT_LOCAL_MODEL_ID, true),
      LOCAL_LLM_MODELS[0].modelId,
      'With shader-f16, runtime model uses q4f16_1-MLC'
    );
    assert.strictEqual(
      resolveRuntimeModelId(DEFAULT_LOCAL_MODEL_ID, false),
      LOCAL_LLM_MODELS[0].f32FallbackModelId,
      'Without shader-f16, runtime model falls back to verified q4f32_1-MLC'
    );
    console.log('[PASS] 4. WebGPU hardware detection and shader-f16 fallback verified');
  } finally {
    __resetLocalLlmTestStateForTests();
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    } else {
      delete (globalThis as any).navigator;
    }
  }

  // 5. Linear <think> stripper & Vietnamese progress stage formatter
  assert.strictEqual(
    stripThinkBlocksLinear('<think>step 1\nstep 2</think>Xin chào quý đối tác.'),
    'Xin chào quý đối tác.'
  );
  assert.strictEqual(
    stripThinkBlocksLinear('Nội dung chính.<think>unclosed reasoning'),
    'Nội dung chính.'
  );
  assert.strictEqual(formatLocalProgressStage('Fetching param cache[1/10]', 25), 'Đang tải trọng số mô hình...');
  assert.strictEqual(formatLocalProgressStage('Finish loading on WebGPU', 100), 'Sẵn sàng chạy cục bộ');
  console.log('[PASS] 5. Linear <think> tag stripper and Vietnamese progress stage labels verified');

  console.log('\nALL LOCAL WEBLLM SERVICE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('LOCAL WEBLLM TEST FAILED:', err);
  process.exit(1);
});
