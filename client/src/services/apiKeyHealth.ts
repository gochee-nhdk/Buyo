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
import {
  type AIProviderCapabilities,
  classifyKeyPrefix,
  getProviderCapabilities,
  getProviderDefinition,
  isLocalhostBaseUrl,
  isValidAIProvider,
  normalizeBaseUrl,
  rankDiscoveredModels,
} from './aiProviderRegistry';

export interface KeyProbeResult {
  success: boolean;
  status: Exclude<GeminiKeyStatus, 'checking' | 'unchecked'>;
  message: string;
  model?: string;
  availableModels?: string[];
  provider: AIProvider;
  providerLabel?: string;
  capabilities?: AIProviderCapabilities;
  resolvedBaseUrl?: string;
  latencyMs: number;
}

export interface KeyDiscoveryResult {
  matched: boolean;
  status: Exclude<GeminiKeyStatus, 'checking' | 'unchecked'>;
  provider: AIProvider | null;
  providerLabel: string;
  model?: string;
  availableModels: string[];
  capabilities: AIProviderCapabilities;
  resolvedBaseUrl?: string;
  latencyMs: number;
  message: string;
}

export interface FeatureCapabilitySummary {
  writingTools: { ready: boolean; label: string; detail: string };
  imageOcr: { ready: boolean; label: string; detail: string };
  liveTextRefine: { ready: boolean; label: string; detail: string };
  voiceDictation?: { ready: boolean; label: string; detail: string };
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

function isVisionCapableKey(item: GeminiKeyItem): boolean {
  const k = item.key.trim();
  if (!k || k.includes('••••')) return false;
  const caps = getProviderCapabilities(item.provider || detectProvider(k), item.customModel || item.model);
  return caps.vision;
}

function isAudioCapableKey(item: GeminiKeyItem): boolean {
  const k = item.key.trim();
  if (!k || k.includes('••••')) return false;
  const caps = getProviderCapabilities(item.provider || detectProvider(k), item.customModel || item.model);
  return caps.audio;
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
  let rejectedEndpoints = 0;
  let sawNetwork = false;
  let lastErrMsg = '';
  let didQuotaBackoffRetry = false;

  for (let endpointIdx = 0; endpointIdx < endpoints.length; endpointIdx++) {
    const buildUrl = endpoints[endpointIdx];
    const isAuthoritativeEndpoint = !isVertexKey || endpointIdx === 0;

    // AQ authorization keys work with either Google service. Never switch services after quota or uncertain network outcome.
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
          rejectedEndpoints++;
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
  if (rejectedEndpoints === endpoints.length && !sawNetwork) {
    return {
      success: false,
      status: 'invalid',
      provider: 'gemini',
      latencyMs,
      message: isVertexKey
        ? 'Khóa Google (AQ.) bị cả hai dịch vụ từ chối xác thực hoặc cấp quyền.'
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

async function probeLocalhostDirect(cleanKey: string, baseUrl: string, signal?: AbortSignal): Promise<KeyDiscoveryResult> {
  const startedAt = Date.now();
  const normalized = normalizeBaseUrl(baseUrl);
  const def = getProviderDefinition('custom');
  if (typeof window !== 'undefined' && window.location?.protocol === 'https:' && !isLocalhostBaseUrl(window.location.origin)) {
    return {
      matched: false, status: 'network_error', provider: 'custom',
      providerLabel: def.label, availableModels: [], capabilities: def.capabilities,
      latencyMs: 0,
      message: 'Phiên bản web HTTPS không hỗ trợ truy cập endpoint localhost theo chính sách bảo mật. Hãy chạy Buyo cục bộ và bật CORS cho Ollama/LM Studio.',
    };
  }
  try {
    const res = await fetch(`${normalized}/models`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(cleanKey ? { Authorization: `Bearer ${cleanKey}` } : {}),
      },
      signal: signal || AbortSignal.timeout(3500),
    });
    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const rawList = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
      const ids = rawList.map((m: any) => (typeof m === 'string' ? m : m?.id || m?.name || '')).filter(Boolean);
      const availableModels = rankDiscoveredModels('custom', ids);
      const model = availableModels[0] || def.defaultModel;
      return {
        matched: true,
        status: 'active',
        provider: 'custom',
        providerLabel: def.label,
        model,
        availableModels,
        capabilities: def.capabilities,
        latencyMs,
        message: `Đã nhận diện: ${def.label} • ${model} • ${latencyMs}ms`,
      };
    }
    return {
      matched: false,
      status: res.status === 401 || res.status === 403 ? 'invalid' : 'network_error',
      provider: 'custom',
      providerLabel: def.label,
      availableModels: def.fallbackModels,
      capabilities: def.capabilities,
      latencyMs,
      message: `Endpoint cục bộ trả về mã lỗi HTTP ${res.status}.`,
    };
  } catch (err: any) {
    return {
      matched: false,
      status: 'network_error',
      provider: 'custom',
      providerLabel: def.label,
      availableModels: def.fallbackModels,
      capabilities: def.capabilities,
      latencyMs: Math.max(1, Date.now() - startedAt),
      message: err?.name === 'AbortError' ? 'Đã hủy kiểm tra.' : 'Không thể kết nối Endpoint cục bộ (hãy chắc chắn Ollama/LM Studio đang chạy và bật CORS).',
    };
  }
}

export async function discoverApiKeyRealtime(
  rawKey: string,
  options?: { provider?: AIProvider; baseUrl?: string; signal?: AbortSignal },
): Promise<KeyDiscoveryResult> {
  const cleanKey = (rawKey || '').trim();
  const startedAt = Date.now();
  if (!cleanKey) {
    return {
      matched: false,
      status: 'invalid',
      provider: null,
      providerLabel: 'Không xác định',
      availableModels: [],
      capabilities: { text: false, vision: false, audio: false },
      latencyMs: 0,
      message: 'Vui lòng dán API Key để tự động nhận diện.',
    };
  }

  if (options?.baseUrl && isLocalhostBaseUrl(options.baseUrl)) {
    return probeLocalhostDirect(cleanKey, options.baseUrl, options.signal);
  }

  const stage1 = classifyKeyPrefix(cleanKey);
  const explicitProvider = options?.provider && isValidAIProvider(options.provider) ? options.provider : undefined;
  if (!explicitProvider && !options?.baseUrl?.trim() && stage1.confidence !== 'exact') {
    return {
      matched: false,
      status: 'invalid',
      provider: null,
      providerLabel: 'Chưa chọn nhà cung cấp',
      availableModels: [],
      capabilities: { text: false, vision: false, audio: false },
      latencyMs: 0,
      message: 'Tiền tố khóa không xác định duy nhất nhà cung cấp. Hãy chọn đúng nhà cung cấp trước khi kiểm tra; khóa chưa được gửi đi.',
    };
  }

  if ((!explicitProvider || explicitProvider === 'gemini') && !options?.baseUrl && cleanKey.startsWith('AIza')) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const onAbort = () => controller.abort();
    if (options?.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: { 'x-goog-api-key': cleanKey },
        signal: controller.signal,
      });
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const def = getProviderDefinition('gemini');
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const supported = (data.models || [])
          .filter((m: any) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
          .map((m: any) => String(m.name || '').replace(/^models\//, ''));
        const availableModels = rankDiscoveredModels('gemini', supported);
        const model = availableModels[0] || def.defaultModel;
        return {
          matched: true,
          status: 'active',
          provider: 'gemini',
          providerLabel: def.label,
          model,
          availableModels,
          capabilities: def.capabilities,
          latencyMs,
          message: `Đã nhận diện: ${def.label} • ${model} • ${latencyMs}ms`,
        };
      }
      if (res.status === 429) {
        return {
          matched: true,
          status: 'quota_exceeded',
          provider: 'gemini',
          providerLabel: def.label,
          model: def.defaultModel,
          availableModels: def.fallbackModels,
          capabilities: def.capabilities,
          latencyMs,
          message: 'Đã nhận diện: Google Gemini (đang giới hạn hạn mức 429).',
        };
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        const errData = await res.json().catch(() => ({}));
        const errMsg = String(errData?.error?.message || '');
        if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)) {
          return {
            matched: false,
            status: 'invalid',
            provider: 'gemini',
            providerLabel: def.label,
            availableModels: def.fallbackModels,
            capabilities: def.capabilities,
            latencyMs,
            message: 'Khóa Google Gemini không hợp lệ hoặc đã bị thu hồi.',
          };
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return {
          matched: false,
          status: 'network_error',
          provider: 'gemini',
          providerLabel: getProviderDefinition('gemini').label,
          availableModels: [],
          capabilities: getProviderDefinition('gemini').capabilities,
          latencyMs: Date.now() - startedAt,
          message: 'Đã hủy dò tìm.',
        };
      }
    } finally {
      clearTimeout(timer);
      if (options?.signal) options.signal.removeEventListener('abort', onAbort);
    }
  }

  try {
    const res = await api.post(
      '/ai/discover-key',
      {
        apiKey: cleanKey,
        ...(explicitProvider ? { provider: explicitProvider } : {}),
        ...(options?.baseUrl?.trim() ? { baseUrl: normalizeBaseUrl(options.baseUrl) } : {}),
      },
      {
        suppressErrorToast: true,
        timeout: 9000,
        signal: options?.signal,
        ...(testOptions?.skipBackendRetries ? { _retryCount: 99 } : {}),
      },
    );
    const data = res.data || {};
    const prov: AIProvider | null = isValidAIProvider(data.provider) ? data.provider : explicitProvider || stage1.provider;
    const def = getProviderDefinition(prov || 'gemini');
    return {
      matched: Boolean(data.matched),
      status: data.status || (data.matched ? 'active' : 'invalid'),
      provider: prov,
      providerLabel: data.providerLabel || def.label,
      model: data.model || def.defaultModel,
      availableModels: Array.isArray(data.availableModels) && data.availableModels.length > 0 ? data.availableModels : def.fallbackModels,
      capabilities: data.capabilities || def.capabilities,
      ...(typeof data.resolvedBaseUrl === 'string' && data.resolvedBaseUrl.trim()
        ? { resolvedBaseUrl: data.resolvedBaseUrl.trim() }
        : {}),
      latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : Date.now() - startedAt,
      message: data.message || (data.matched ? `Đã nhận diện: ${def.label}` : 'Không thể xác thực khóa API.'),
    };
  } catch (err: any) {
    const prov: AIProvider | null = explicitProvider || stage1.provider;
    const def = getProviderDefinition(prov || 'gemini');
    const serverMsg = err?.response?.data?.message;
    return {
      matched: false,
      status: err?.response?.status === 400 ? 'invalid' : 'network_error',
      provider: prov,
      providerLabel: def.label,
      model: def.defaultModel,
      availableModels: def.fallbackModels,
      capabilities: def.capabilities,
      latencyMs: Date.now() - startedAt,
      message: serverMsg || 'Không thể kết nối máy chủ dò tìm nhà cung cấp AI.',
    };
  }
}

async function probeViaBackend(
  cleanKey: string,
  provider: AIProvider,
  preferredModel?: string,
  keyId?: string,
  baseUrl?: string,
): Promise<KeyProbeResult> {
  const startedAt = Date.now();
  try {
    const res = await api.post(
      '/ai/verify-key',
      {
        apiKey: cleanKey,
        provider,
        ...(preferredModel ? { model: preferredModel } : {}),
        ...(baseUrl ? { baseUrl: normalizeBaseUrl(baseUrl) } : {}),
      },
      {
        suppressErrorToast: true,
        timeout: PROBE_TIMEOUT_MS + 5000,
        ...(testOptions?.skipBackendRetries ? { _retryCount: 99 } : {}),
      }
    );
    const latencyMs = res.data?.latencyMs ?? Date.now() - startedAt;
    if (res.data?.success) {
      if (keyId && provider === 'gemini' && res.data?.model && isStableFlashGeminiModel(res.data.model)) {
        setCachedWorkingModel(keyId, res.data.model);
      }
      return {
        success: true,
        status: 'active',
        provider: res.data?.provider || provider,
        providerLabel: res.data?.providerLabel,
        model: res.data?.model,
        availableModels: Array.isArray(res.data?.availableModels) ? res.data.availableModels : undefined,
        capabilities: res.data?.capabilities,
        ...(typeof res.data?.resolvedBaseUrl === 'string' && res.data.resolvedBaseUrl.trim()
          ? { resolvedBaseUrl: res.data.resolvedBaseUrl.trim() }
          : {}),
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
      providerLabel: res.data?.providerLabel,
      model: res.data?.model,
      availableModels: Array.isArray(res.data?.availableModels) ? res.data.availableModels : undefined,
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

export async function probeKeyRealtime(
  key: string,
  options?: { preferredModel?: string; keyId?: string; provider?: AIProvider; baseUrl?: string }
): Promise<KeyProbeResult> {
  const cleanKey = (key || '').trim();
  if (!cleanKey) {
    return {
      success: false,
      status: 'invalid',
      provider: options?.provider || 'gemini',
      latencyMs: 0,
      message: 'Khóa API đang để trống.',
    };
  }
  if (cleanKey.includes('••••')) {
    return {
      success: false,
      status: 'invalid',
      provider: options?.provider || 'gemini',
      latencyMs: 0,
      message: 'Khóa đang bị ẩn. Vui lòng nhập lại khóa đầy đủ.',
    };
  }

  const classified = classifyKeyPrefix(cleanKey);
  if (!(options?.provider && isValidAIProvider(options.provider)) && !options?.baseUrl?.trim() && classified.confidence !== 'exact') {
    return {
      success: false,
      status: 'invalid',
      provider: classified.provider || 'gemini',
      latencyMs: 0,
      message: 'Hãy chọn đúng nhà cung cấp trước khi kiểm tra khóa API; khóa chưa được gửi đi.',
    };
  }
  const resolvedProvider: AIProvider =
    options?.provider && isValidAIProvider(options.provider)
      ? options.provider
      : options?.baseUrl?.trim()
        ? 'custom'
        : detectProvider(cleanKey);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      success: false,
      status: 'network_error',
      provider: resolvedProvider,
      latencyMs: 0,
      message: 'Thiết bị đang ngoại tuyến (Offline). Sẽ tự kiểm tra lại khi có mạng.',
    };
  }

  const dedupId = options?.keyId || hashProbeDedupKey(`${resolvedProvider}:${cleanKey}`);
  const existing = inFlightProbes.get(dedupId);
  if (existing) return existing;

  const preferredModel = options?.preferredModel;
  const keyId = options?.keyId;
  const baseUrl = options?.baseUrl;
  const promise = (async (): Promise<KeyProbeResult> => {
    if (baseUrl && isLocalhostBaseUrl(baseUrl)) {
      const local = await probeLocalhostDirect(cleanKey, baseUrl);
      return {
        success: local.matched,
        status: local.status,
        provider: 'custom',
        providerLabel: local.providerLabel,
        model: local.model,
        availableModels: local.availableModels,
        capabilities: local.capabilities,
        latencyMs: local.latencyMs,
        message: local.message,
      };
    }
    if (resolvedProvider === 'gemini' && !baseUrl) {
      const direct = await probeGeminiDirect(cleanKey, preferredModel, keyId);
      if (direct.status === 'network_error') {
        const proxy = await probeViaBackend(cleanKey, 'gemini', preferredModel, keyId);
        if (proxy.status !== 'network_error') return proxy;
      }
      return direct;
    }
    return probeViaBackend(cleanKey, resolvedProvider, preferredModel, keyId, baseUrl);
  })().finally(() => {
    inFlightProbes.delete(dedupId);
  });

  inFlightProbes.set(dedupId, promise);
  return promise;
}

export async function probePoolItemRealtime(keyId: string): Promise<KeyProbeResult | null> {
  const item = getGeminiKeysPool().find((k) => k.id === keyId);
  if (!item) return null;

  updateGeminiKey(keyId, { status: 'checking' });
  const res = await probeKeyRealtime(item.key, {
    preferredModel: item.customModel || item.model,
    keyId,
    provider: item.provider,
    baseUrl: item.baseUrl,
  });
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
      ...(res.availableModels && res.availableModels.length > 0 ? { availableModels: res.availableModels } : {}),
      ...(res.resolvedBaseUrl ? { baseUrl: res.resolvedBaseUrl } : {}),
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
  const readyVision = readyAny.filter(isVisionCapableKey);
  const readyAudio = readyAny.filter(isAudioCapableKey);
  const quotaOnlyAny = enabledKeys.length > 0 && enabledKeys.every((k) => k.status === 'quota_exceeded');
  const visionKeys = enabledKeys.filter(isVisionCapableKey);
  const audioKeys = enabledKeys.filter(isAudioCapableKey);
  const quotaOnlyVision = visionKeys.length > 0 && visionKeys.every((k) => k.status === 'quota_exceeded');
  const quotaOnlyAudio = audioKeys.length > 0 && audioKeys.every((k) => k.status === 'quota_exceeded');
  const invalidVision = visionKeys.length > 0 && readyVision.length === 0 && !quotaOnlyVision;
  const invalidAudio = audioKeys.length > 0 && readyAudio.length === 0 && !quotaOnlyAudio;

  return {
    writingTools:
      readyAny.length > 0
        ? {
            ready: true,
            label: 'Sẵn sàng (Đa nhà cung cấp)',
            detail: `${readyAny.length} khóa khả dụng cho 9 công cụ soạn thảo & AI Copilot`,
          }
        : {
            ready: false,
            label: quotaOnlyAny ? 'Đang hết quota' : 'Chế độ Offline',
            detail: quotaOnlyAny
              ? 'Tất cả khóa đã chạm 429 - tự động dùng xử lý nội bộ'
              : 'Chưa có khóa hoạt động - đang dùng bộ xử lý offline dự phòng',
          },
    imageOcr: readyVision.length > 0
      ? {
          ready: true,
          label: 'Sẵn sàng (Vision AI)',
          detail: `${readyVision.length} khóa hỗ trợ quét ảnh & OCR tốc độ cao`,
        }
      : {
          ready: false,
          label: quotaOnlyVision ? 'Hết quota Vision' : invalidVision ? 'Khóa Vision chưa khả dụng' : 'Cần khóa hỗ trợ ảnh',
          detail: quotaOnlyVision ? 'Khóa Vision đã chạm hạn mức.' : invalidVision ? 'Khóa hỗ trợ ảnh chưa hoạt động. Kiểm tra trạng thái khóa.' : 'Quét ảnh chính xác cao yêu cầu ít nhất 1 khóa hỗ trợ Vision (Gemini, OpenAI, Claude, OpenRouter, Groq...)',
        },
    liveTextRefine: readyAny.length > 0
      ? {
          ready: true,
          label: 'Tesseract + AI Refine',
          detail: 'Tự động hiệu đính dấu tiếng Việt & mã PO bằng mô hình AI đang kích hoạt',
        }
      : {
          ready: false,
          label: 'Chỉ Tesseract Offline',
          detail: 'Vẫn quét chữ offline trên ảnh nhưng không tự hiệu đính chính tả bằng AI',
        },
    voiceDictation: readyAudio.length > 0
      ? {
          ready: true,
          label: 'Sẵn sàng (Talk-to-Text AI)',
          detail: `${readyAudio.length} khóa hỗ trợ chuyển giọng nói (Gemini, OpenAI, Groq)`,
        }
      : {
          ready: false,
          label: quotaOnlyAudio ? 'Hết quota Audio' : invalidAudio ? 'Khóa Audio chưa khả dụng' : 'Web Speech cục bộ',
          detail: quotaOnlyAudio ? 'Khóa Audio đã chạm hạn mức; dùng nhận diện trình duyệt.' : invalidAudio ? 'Khóa hỗ trợ giọng nói chưa hoạt động; dùng nhận diện trình duyệt.' : 'Dùng nhận diện giọng nói trình duyệt; thêm khóa Gemini, OpenAI hoặc Groq để nâng cao độ chính xác',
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
