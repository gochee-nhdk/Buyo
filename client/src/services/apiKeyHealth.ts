import { api } from '@/lib/api';
import { persistPreferredGeminiModel } from '@/lib/htmlText';
import {
  getGeminiKeysPool,
  updateGeminiKey,
  detectProvider,
  API_KEY_HEALTH_EVENT,
  type GeminiKeyItem,
  type GeminiKeyStatus,
  type AIProvider,
} from './geminiKeyPool';
import {
  FALLBACK_STABLE_FLASH_MODELS as FALLBACK_FLASH_MODELS,
  isStableFlashGeminiModel,
  sortGeminiModelsNewestFirst,
  buildGeminiGenerationConfig,
  isVertexExpressKey,
  getGeminiGenerateContentEndpoints,
  getCachedDiscoveredModels,
  setCachedDiscoveredModels,
  getCachedWorkingModel,
  setCachedWorkingModel,
  removeModelFromKeyCache,
} from './geminiModelRegistry';
import { VAULT_UNLOCKED_EVENT } from './localSecretVault';
import { classifyGeminiError } from './aiResource/quotaClassifier';
import {
  recordQuotaFailure,
  recordQuotaSuccess,
  resolveEffectiveProjectGroup,
  getActiveCooldownForScope,
} from './aiResource/quotaScopeManager';
import { recordAiUsage } from './aiResource/aiUsageService';

export interface KeyProbeResult {
  success: boolean;
  status: Exclude<GeminiKeyStatus, 'checking' | 'unchecked'>;
  message: string;
  model?: string;
  provider: AIProvider;
  latencyMs: number;
}

export interface FeatureCapabilitySummary {
  writingTools: { ready: boolean; label: string; detail: string };
  imageOcr: { ready: boolean; label: string; detail: string };
  liveTextRefine: { ready: boolean; label: string; detail: string };
}

const PROBE_TIMEOUT_MS = 10_000;
const MAX_CONCURRENT_PROBES = 1; // Sequential probing prevents self-inflicted Vertex/AI Studio burst 429s
const PROBE_STAGGER_MS = 300; // Polite gap between keys when scanning a pool
const QUOTA_RETRY_DELAY_MS = 750; // Single short backoff retry on transient burst 429
const AUTO_SCAN_STALE_MS = 10 * 60 * 1000; // 10 min stale window - avoids burning RPM quota on tab switches
const QUOTA_COOLDOWN_MS = 2 * 60 * 1000; // 2 min cooldown before auto-reprobing a 429 key

const inFlightProbes = new Map<string, Promise<KeyProbeResult>>();

function hashProbeDedupKey(rawKey: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x5bd1e995;
  for (let i = 0; i < rawKey.length; i++) {
    const ch = rawKey.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `probe_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

interface ApiKeyHealthTestOptions {
  skipBackendRetries?: boolean;
  retryAfterCapMs?: number;
}
let testOptions: ApiKeyHealthTestOptions | null = null;

/** Internal test hook to avoid real multi-second backoff sleeps in unit tests without altering production defaults. */
export function __setApiKeyHealthTestOptionsForTests(options: ApiKeyHealthTestOptions | null): void {
  testOptions = options;
}

function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = PROBE_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(res: Response): number {
  const cap = testOptions?.retryAfterCapMs;
  const raw = res.headers?.get?.('retry-after');
  if (!raw) return cap !== undefined ? Math.min(cap, QUOTA_RETRY_DELAY_MS) : QUOTA_RETRY_DELAY_MS;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs > 0) {
    const computed = Math.min(1500, Math.max(350, Math.round(secs * 1000)));
    return cap !== undefined ? Math.min(cap, computed) : computed;
  }
  return cap !== undefined ? Math.min(cap, QUOTA_RETRY_DELAY_MS) : QUOTA_RETRY_DELAY_MS;
}

function prioritizeModels(models: string[], preferredModel?: string): string[] {
  const ordered: string[] = [];
  if (preferredModel && isStableFlashGeminiModel(preferredModel)) {
    ordered.push(preferredModel);
  }
  for (const m of models) {
    if (m && !ordered.includes(m)) ordered.push(m);
  }
  return ordered;
}

function isGeminiCapableKey(item: GeminiKeyItem): boolean {
  const k = item.key.trim();
  if (!k || k.includes('••••')) return false;
  // Never treat non-Gemini sk-* keys as Gemini Vision capable even if present in legacy storage
  if (k.startsWith('sk-')) return false;
  if (k.startsWith('AIza') || k.startsWith('AQ.')) return true;
  return item.provider === 'gemini';
}

async function probeGeminiDirect(cleanKey: string, preferredModel?: string, keyId?: string): Promise<KeyProbeResult> {
  const startedAt = Date.now();
  const isVertexKey = isVertexExpressKey(cleanKey);
  const rememberedModel = preferredModel || (keyId ? getCachedWorkingModel(keyId) || undefined : undefined);
  let candidateModels = prioritizeModels([...FALLBACK_FLASH_MODELS], rememberedModel);

  // Step 1: ListModels via x-goog-api-key header (uses 10-min per-keyId cache when available)
  if (!isVertexKey) {
    const cachedModels = keyId ? getCachedDiscoveredModels(keyId) : null;
    if (cachedModels && cachedModels.length > 0) {
      const validPreferred = rememberedModel && cachedModels.includes(rememberedModel) ? rememberedModel : undefined;
      candidateModels = prioritizeModels(cachedModels, validPreferred).slice(0, 4);
    } else {
      try {
        const listRes = await fetchWithTimeout('https://generativelanguage.googleapis.com/v1beta/models', {
          headers: { 'x-goog-api-key': cleanKey },
        });

        if (listRes.ok) {
          const data = await listRes.json().catch(() => ({}));
          const supported = (data.models || [])
            .filter((m: any) => m.supportedGenerationMethods?.includes('generateContent'))
            .map((m: any) => String(m.name || '').replace(/^models\//, ''))
            .filter((name: string) => isStableFlashGeminiModel(name));

          if (supported.length > 0) {
            const sorted = sortGeminiModelsNewestFirst(supported);
            if (keyId) {
              setCachedDiscoveredModels(keyId, sorted);
            }
            // Only prioritize rememberedModel if Google still lists it as supported
            const validPreferred = rememberedModel && sorted.includes(rememberedModel) ? rememberedModel : undefined;
            candidateModels = prioritizeModels(sorted, validPreferred).slice(0, 4);
          }
        } else if (listRes.status === 429) {
          return {
            success: false,
            status: 'quota_exceeded',
            provider: 'gemini',
            latencyMs: Date.now() - startedAt,
            message: 'Khóa đã chạm hạn mức tần suất (429 Too Many Requests).',
          };
        } else if (listRes.status === 400 || listRes.status === 401 || listRes.status === 403) {
          const errData = await listRes.json().catch(() => ({}));
          const errMsg = String(errData.error?.message || `HTTP ${listRes.status}`);
          if (listRes.status === 401 || listRes.status === 403 || /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)) {
            return {
              success: false,
              status: 'invalid',
              provider: 'gemini',
              latencyMs: Date.now() - startedAt,
              message: 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
            };
          }
        }
      } catch {
        // Network/CORS failure on ListModels -> continue to inference probe / backend fallback
      }
    }
  }

  // Step 2: Real 1-token generateContent inference probe to confirm live quota
  const endpoints = getGeminiGenerateContentEndpoints(cleanKey);

  let sawQuota = false;
  let sawInvalid = false;
  let sawNetwork = false;
  let lastErrMsg = '';
  let didQuotaBackoffRetry = false;

  for (let endpointIdx = 0; endpointIdx < endpoints.length; endpointIdx++) {
    const buildUrl = endpoints[endpointIdx];
    const isAuthoritativeEndpoint = !isVertexKey || endpointIdx === 0;

    // For Vertex Express (AQ.) keys, if aiplatform.googleapis.com already reported quota or network/5xx,
    // do NOT fall through to generativelanguage.googleapis.com (which rejects AQ. keys with 401/403).
    if (isVertexKey && endpointIdx > 0 && (sawQuota || sawNetwork)) {
      break;
    }

    for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
      const model = candidateModels[mIdx];
      const modelStartedAt = Date.now();
      const sendProbe = () =>
        fetchWithTimeout(buildUrl(model), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cleanKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'OK' }] }],
            generationConfig: buildGeminiGenerationConfig(model, { maxOutputTokens: 1, thinkingLevel: 'minimal' }),
          }),
        });

      try {
        let res = await sendProbe();

        // Single polite backoff retry on transient burst 429 for the primary/remembered model
        if (res.status === 429 && isAuthoritativeEndpoint && !didQuotaBackoffRetry && (model === rememberedModel || mIdx === 0)) {
          didQuotaBackoffRetry = true;
          await sleep(parseRetryAfterMs(res));
          res = await sendProbe();
        }

        if (res.ok) {
          const latencyMs = Math.max(1, Date.now() - modelStartedAt);
          if (keyId) {
            setCachedWorkingModel(keyId, model);
          }
          persistPreferredGeminiModel(model);
          return {
            success: true,
            status: 'active',
            provider: 'gemini',
            model,
            latencyMs,
            message: `Hoạt động thực tế (${model} • ${latencyMs}ms)`,
          };
        }

        if (res.status === 429) {
          sawQuota = true;
          lastErrMsg = 'Khóa đã hết hạn mức (Quota 429) - Hệ thống tự chuyển sang khóa dự phòng.';
          // If the key's known working model hit 429 on Vertex Express, don't hammer 3 more models immediately
          if (isVertexKey && rememberedModel && model === rememberedModel) {
            break;
          }
          continue;
        }

        if (res.status >= 500) {
          sawNetwork = true;
          lastErrMsg = `Máy chủ Google AI tạm quá tải (HTTP ${res.status})`;
          continue;
        }

        const errData = await res.json().catch(() => ({}));
        const errStatus = String(errData.error?.status || '');
        const errMsg = String(errData.error?.message || `HTTP ${res.status}`);
        lastErrMsg = errMsg;

        if (errStatus === 'RESOURCE_EXHAUSTED' || /quota|rate.?limit|resource_exhausted/i.test(errMsg)) {
          sawQuota = true;
          continue;
        }

        if (
          res.status === 401 ||
          res.status === 403 ||
          errStatus === 'UNAUTHENTICATED' ||
          errStatus === 'PERMISSION_DENIED' ||
          /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)
        ) {
          // Only mark invalid if the authoritative endpoint rejected the key (never let generativelanguage
          // 401/403 poison a valid Vertex AI Express AQ. key).
          if (isAuthoritativeEndpoint) {
            sawInvalid = true;
          }
          break;
        }

        // 404 NOT_FOUND means this specific model is unavailable on this endpoint - evict from cache & try next model
        if (res.status === 404 || errStatus === 'NOT_FOUND') {
          if (keyId) {
            removeModelFromKeyCache(keyId, model);
          }
          continue;
        }
      } catch (err: any) {
        sawNetwork = true;
        lastErrMsg = err?.name === 'AbortError' ? 'Quá thời gian phản hồi (Timeout 10s)' : err?.message || 'Lỗi kết nối mạng';
      }
    }
  }

  const latencyMs = Date.now() - startedAt;
  if (sawQuota) {
    return {
      success: false,
      status: 'quota_exceeded',
      provider: 'gemini',
      latencyMs,
      message: lastErrMsg,
    };
  }
  if (sawInvalid) {
    return {
      success: false,
      status: 'invalid',
      provider: 'gemini',
      latencyMs,
      message: isVertexKey
        ? 'Khóa Vertex AI Express (AQ.) không hợp lệ hoặc đã bị thu hồi.'
        : 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
    };
  }
  return {
    success: false,
    status: 'network_error',
    provider: 'gemini',
    latencyMs,
    message: sawNetwork
      ? `Lỗi kết nối mạng (${lastErrMsg}) - Không phải do sai khóa.`
      : `Chưa phản hồi mô hình khả dụng (${lastErrMsg || 'tạm gián đoạn'}) - Không phải do sai khóa.`,
  };
}

async function probeViaBackend(cleanKey: string, provider: AIProvider, preferredModel?: string, keyId?: string): Promise<KeyProbeResult> {
  const startedAt = Date.now();
  try {
    const res = await api.post(
      '/ai/verify-key',
      {
        apiKey: cleanKey,
        provider,
        ...(preferredModel && isStableFlashGeminiModel(preferredModel) ? { model: preferredModel } : {}),
      },
      {
        suppressErrorToast: true,
        timeout: PROBE_TIMEOUT_MS + 5000,
        ...(testOptions?.skipBackendRetries ? { _retryCount: 99 } : {}),
      }
    );
    const latencyMs = res.data?.latencyMs ?? Date.now() - startedAt;
    if (res.data?.success) {
      if (keyId && res.data?.model && isStableFlashGeminiModel(res.data.model)) {
        setCachedWorkingModel(keyId, res.data.model);
      }
      return {
        success: true,
        status: 'active',
        provider: res.data?.provider || provider,
        model: res.data?.model,
        latencyMs,
        message: res.data?.message || `Hoạt động thực tế (${res.data?.model || provider})`,
      };
    }
    const status: KeyProbeResult['status'] =
      res.data?.status === 'quota_exceeded'
        ? 'quota_exceeded'
        : res.data?.status === 'network_error'
        ? 'network_error'
        : 'invalid';
    return {
      success: false,
      status,
      provider: res.data?.provider || provider,
      model: res.data?.model,
      latencyMs,
      message: res.data?.message || 'Xác thực API Key thất bại.',
    };
  } catch (err: any) {
    const latencyMs = Date.now() - startedAt;
    const httpStatus = err?.response?.status;
    const serverStatus = err?.response?.data?.status;
    const serverMsg = err?.response?.data?.message;

    if (httpStatus === 429 || serverStatus === 'quota_exceeded') {
      return {
        success: false,
        status: 'quota_exceeded',
        provider,
        latencyMs,
        message: serverMsg || 'Khóa đã hết hạn mức (429).',
      };
    }
    if (!err?.response || httpStatus >= 500 || err?.code === 'ERR_NETWORK' || err?.code === 'ECONNABORTED') {
      return {
        success: false,
        status: 'network_error',
        provider,
        latencyMs,
        message: serverMsg || 'Không thể kết nối máy chủ kiểm tra (lỗi mạng hoặc máy chủ đang khởi động).',
      };
    }
    return {
      success: false,
      status: 'invalid',
      provider,
      latencyMs,
      message: serverMsg || 'Khóa API không hợp lệ.',
    };
  }
}

/**
 * Probe a single API key with in-flight deduplication and real quota verification.
 */
export async function probeKeyRealtime(
  key: string,
  options?: { preferredModel?: string; keyId?: string }
): Promise<KeyProbeResult> {
  const cleanKey = (key || '').trim();
  if (!cleanKey) {
    return {
      success: false,
      status: 'invalid',
      provider: 'gemini',
      latencyMs: 0,
      message: 'Khóa API đang để trống.',
    };
  }
  if (cleanKey.includes('••••')) {
    return {
      success: false,
      status: 'invalid',
      provider: 'gemini',
      latencyMs: 0,
      message: 'Khóa đang bị ẩn. Vui lòng nhập lại khóa đầy đủ.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      success: false,
      status: 'network_error',
      provider: detectProvider(cleanKey),
      latencyMs: 0,
      message: 'Thiết bị đang ngoại tuyến (Offline). Sẽ tự kiểm tra lại khi có mạng.',
    };
  }

  const dedupId = options?.keyId || hashProbeDedupKey(cleanKey);
  const existing = inFlightProbes.get(dedupId);
  if (existing) return existing;

  if (cleanKey.startsWith('sk-')) {
    return {
      success: false,
      status: 'invalid',
      provider: 'gemini',
      latencyMs: 0,
      message: 'Buyo chỉ hỗ trợ khóa Google Gemini API (AIza... hoặc AQ...).',
    };
  }

  const preferredModel = options?.preferredModel;
  const keyId = options?.keyId;
  const promise = (async (): Promise<KeyProbeResult> => {
    // Gemini / Vertex Express (AQ.)
    const direct = await probeGeminiDirect(cleanKey, preferredModel, keyId);
    // Only fall back to backend proxy on genuine network/CORS/5xx failures - never on 429 quota or authoritative invalid
    if (direct.status === 'network_error') {
      const proxy = await probeViaBackend(cleanKey, 'gemini', preferredModel, keyId);
      if (proxy.status !== 'network_error') return proxy;
    }
    return direct;
  })().finally(() => {
    inFlightProbes.delete(dedupId);
  });

  inFlightProbes.set(dedupId, promise);
  return promise;
}

/**
 * Probe a specific key item in the pool and immediately persist live status + UI event.
 */
export async function probePoolItemRealtime(keyId: string): Promise<KeyProbeResult | null> {
  const item = getGeminiKeysPool().find((k) => k.id === keyId);
  if (!item) return null;

  updateGeminiKey(keyId, { status: 'checking' });
  const res = await probeKeyRealtime(item.key, { preferredModel: item.model, keyId });
  const { projectGroupId, confidence } = resolveEffectiveProjectGroup(item);
  const nowIso = new Date().toISOString();

  if (res.status === 'active') {
    recordQuotaSuccess({
      provider: res.provider || item.provider || 'gemini',
      projectGroupId,
      model: res.model || item.model,
    });
    recordAiUsage({
      credentialId: item.id,
      projectGroupId,
      provider: res.provider || item.provider || 'gemini',
      model: res.model || item.model || 'gemini-helium',
      latencyMs: res.latencyMs,
      estimatedInputTokens: 2,
      estimatedOutputTokens: 1,
    });
    updateGeminiKey(keyId, {
      status: 'active',
      statusMessage: res.message,
      model: res.model || item.model,
      provider: res.provider || item.provider || detectProvider(item.key),
      latencyMs: res.latencyMs,
      lastCheckedAt: nowIso,
      lastUsedAt: nowIso,
      lastSuccessAt: nowIso,
      lastErrorCategory: 'ACTIVE',
      cooldownUntil: undefined,
    });
  } else {
    const classified = classifyGeminiError({
      httpStatus: res.status === 'quota_exceeded' ? 429 : res.status === 'invalid' ? 401 : undefined,
      payload: { error: { message: res.message } },
    });
    if (classified.scope === 'project' || classified.scope === 'model') {
      recordQuotaFailure({
        provider: res.provider || item.provider || 'gemini',
        projectGroupId,
        confidence,
        model: res.model || item.model,
        category: classified.category,
        scope: classified.scope,
        cooldownMs: classified.retryAfterMs ?? QUOTA_COOLDOWN_MS,
        resetAtIso: classified.resetAtIso,
        resetConfidence: classified.resetConfidence,
      });
    }
    recordAiUsage({
      credentialId: item.id,
      projectGroupId,
      provider: res.provider || item.provider || 'gemini',
      model: res.model || item.model || 'gemini-helium',
      latencyMs: res.latencyMs,
      isError: true,
    });
    updateGeminiKey(keyId, {
      status: res.status,
      statusMessage: res.message,
      model: res.model || item.model,
      provider: res.provider || item.provider || detectProvider(item.key),
      latencyMs: res.latencyMs,
      lastCheckedAt: nowIso,
      lastUsedAt: nowIso,
      lastErrorCategory: classified.category,
      cooldownUntil: classified.resetAtIso || undefined,
    });
  }
  return res;
}

/**
 * Probe all keys in the pool sequentially with polite staggering to prevent Google RPM burst 429s.
 */
export async function probeAllKeysRealtime(options?: { onlyActive?: boolean; onlyStale?: boolean }): Promise<GeminiKeyItem[]> {
  const pool = getGeminiKeysPool();
  const now = Date.now();
  const exhaustedProjects = new Set<string>();
  const targets = pool.filter((item) => {
    if (options?.onlyActive && !item.isActive) return false;
    const { projectGroupId } = resolveEffectiveProjectGroup(item);
    if (options?.onlyStale) {
      if (exhaustedProjects.has(projectGroupId)) return false;
      const scopeCooldown = getActiveCooldownForScope(item.provider || 'gemini', projectGroupId, item.model, now);
      if (scopeCooldown) {
        exhaustedProjects.add(projectGroupId);
        return false;
      }
      if (item.lastCheckedAt) {
        const age = now - new Date(item.lastCheckedAt).getTime();
        if (item.status === 'active' && age < AUTO_SCAN_STALE_MS) return false;
        if (item.status === 'quota_exceeded' && age < QUOTA_COOLDOWN_MS) return false;
      }
    }
    return true;
  });

  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const currentIdx = cursor++;
      const target = targets[currentIdx];
      if (!target) break;
      if (currentIdx > 0 && PROBE_STAGGER_MS > 0) {
        await sleep(PROBE_STAGGER_MS);
      }
      await probePoolItemRealtime(target.id);
    }
  };

  const workerCount = Math.min(MAX_CONCURRENT_PROBES, targets.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return getGeminiKeysPool();
}

/**
 * Compute per-feature AI readiness from the current key pool.
 */
export function getFeatureCapabilities(pool: GeminiKeyItem[]): FeatureCapabilitySummary {
  const enabledKeys = pool.filter((k) => k.isActive && k.key.trim().length > 0 && !k.key.includes('••••'));
  const readyAny = enabledKeys.filter((k) => k.status === 'active' || k.status === 'unchecked');
  const readyGemini = readyAny.filter(isGeminiCapableKey);
  const quotaOnlyAny = enabledKeys.length > 0 && enabledKeys.every((k) => k.status === 'quota_exceeded');
  const quotaOnlyGemini = enabledKeys.filter(isGeminiCapableKey).length > 0 && readyGemini.length === 0;

  return {
    writingTools:
      readyAny.length > 0
        ? {
            ready: true,
            label: 'Sẵn sàng (AI)',
            detail: `${readyAny.length} khóa khả dụng cho 9 công cụ soạn thảo`,
          }
        : {
            ready: false,
            label: quotaOnlyAny ? 'Đang hết quota' : 'Chế độ Offline',
            detail: quotaOnlyAny
              ? 'Tất cả khóa đã chạm 429 - tự động dùng xử lý nội bộ'
              : 'Chưa có khóa hoạt động - đang dùng bộ xử lý offline dự phòng',
          },
    imageOcr: readyGemini.length > 0
      ? {
          ready: true,
          label: 'Sẵn sàng (Gemini Vision)',
          detail: `${readyGemini.length} khóa Gemini hỗ trợ quét ảnh tốc độ cao`,
        }
      : {
          ready: false,
          label: quotaOnlyGemini ? 'Hết quota Gemini' : 'Cần khóa Gemini',
          detail: 'Quét ảnh chính xác cao yêu cầu ít nhất 1 khóa Google Gemini (AIzaSy... / AQ...)',
        },
    liveTextRefine: readyGemini.length > 0
      ? {
          ready: true,
          label: 'Tesseract + AI Refine',
          detail: 'Tự động hiệu đính dấu tiếng Việt & mã PO bằng Gemini Flash',
        }
      : {
          ready: false,
          label: 'Chỉ Tesseract Offline',
          detail: 'Vẫn quét chữ offline trên ảnh nhưng không tự hiệu đính chính tả bằng AI',
        },
  };
}

/**
 * Start passive-first background health monitor:
 * - Never fires continuous active inference probes on tab switches (protects RPM/RPD quota).
 * - Only probes genuinely 'unchecked' active keys once after boot / vault unlock.
 */
export function startApiKeyHealthMonitor(): () => void {
  if (typeof window === 'undefined') return () => {};

  const probeUncheckedOnly = () => {
    const unchecked = getGeminiKeysPool().filter((k) => k.isActive && k.status === 'unchecked');
    if (unchecked.length > 0) {
      void probePoolItemRealtime(unchecked[0].id).catch(() => {});
    }
  };

  const bootTimer = window.setTimeout(probeUncheckedOnly, 3000);
  const handleVaultUnlocked = () => probeUncheckedOnly();

  window.addEventListener(VAULT_UNLOCKED_EVENT, handleVaultUnlocked);

  return () => {
    window.clearTimeout(bootTimer);
    window.removeEventListener(VAULT_UNLOCKED_EVENT, handleVaultUnlocked);
  };
}

export { API_KEY_HEALTH_EVENT };
