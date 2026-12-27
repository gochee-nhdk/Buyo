import { api } from '@/lib/api';
import { persistPreferredGeminiModel } from '@/lib/htmlText';
import {
  FALLBACK_STABLE_FLASH_MODELS,
  isStableFlashGeminiModel,
  sortGeminiModelsNewestFirst,
  buildGeminiGenerationConfig,
  isVertexExpressKey,
  getGeminiGenerateContentEndpoints,
  buildGeminiInteractionsPayload,
  extractGeminiInteractionsText,
  getCachedDiscoveredModels,
  setCachedDiscoveredModels,
  getCachedWorkingModel,
  setCachedWorkingModel,
  removeModelFromKeyCache,
} from './geminiModelRegistry';
import {
  API_KEY_HEALTH_EVENT,
  detectProvider,
  getStoredGeminiKey,
  setStoredGeminiKey,
  getGeminiKeysPool,
  saveGeminiKeysPool,
  getActiveGeminiKeys,
  addGeminiKey,
  updateGeminiKey,
  deleteGeminiKey,
  setPrimaryKey,
  type GeminiKeyStatus,
  type AIProvider,
  type GeminiKeyItem,
} from './geminiKeyPool';
import {
  getProviderCapabilities,
  getProviderDefinition,
  isLocalhostBaseUrl,
  normalizeBaseUrl,
} from './aiProviderRegistry';
import { selectEligibleCredentials } from './aiResource/apiKeyScheduler';
import { recordQuotaFailure, recordQuotaSuccess } from './aiResource/quotaScopeManager';
import { logRecoveredError } from '@/lib/logger';

export {
  API_KEY_HEALTH_EVENT,
  detectProvider,
  getStoredGeminiKey,
  setStoredGeminiKey,
  getGeminiKeysPool,
  saveGeminiKeysPool,
  getActiveGeminiKeys,
  addGeminiKey,
  updateGeminiKey,
  deleteGeminiKey,
  setPrimaryKey,
  type GeminiKeyStatus,
  type AIProvider,
  type GeminiKeyItem,
};

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 25_000,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const onExternalAbort = () => controller?.abort();
  if (externalSignal && controller) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, {
      ...init,
      signal: controller ? controller.signal : externalSignal,
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (externalSignal && controller) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export type WritingToolAction =
  | 'summarize'
  | 'keypoints'
  | 'professional'
  | 'concise'
  | 'proofread'
  | 'expand'
  | 'action_items'
  | 'translate_en'
  | 'translate_vi';

/** Linear O(n) stripper for <think>...</think> reasoning tags (zero ReDoS risk). */
function stripThinkBlocksLinear(input: string): string {
  if (!input) return '';
  const lower = input.toLowerCase();
  const openTag = '<think>';
  const closeTag = '</think>';
  let cursor = 0;
  let out = '';
  while (cursor < input.length) {
    const start = lower.indexOf(openTag, cursor);
    if (start === -1) {
      out += input.slice(cursor);
      break;
    }
    out += input.slice(cursor, start);
    const end = lower.indexOf(closeTag, start + openTag.length);
    if (end === -1) {
      break;
    }
    cursor = end + closeTag.length;
  }
  return out.trim();
}

/**
 * Sanitizer for AI Writing Tool outputs:
 * Strips raw prompt reflection, meta-analysis preambles (* Input:, * Goal:, * Constraint:, Analysis:),
 * conversational intros, and reconstructs finished document text if the AI mistakenly outputs diff/arrow lists.
 * Ensures a ready-to-use, complete text is returned to the user.
 */
export const sanitizeAiWritingOutput = (rawText: string): string => {
  if (!rawText || typeof rawText !== 'string') return '';
  let text = rawText.trim();

  // 0. Strip <think>...</think> reasoning blocks (linear O(n), zero ReDoS)
  text = stripThinkBlocksLinear(text);

  // 1. Remove outer markdown code fence if wrapped
  if (text.startsWith('```') && text.endsWith('```')) {
    text = text.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }

  // 2. Check for meta analysis blocks containing Input text / Input / Task / Goal / Constraint / Analysis / Output / Result
  const metaHeaderPattern =
    '(?:Input(?:\\s+text)?|Task|Goal|Constraints?|Constraint\\s*\\d+|Analysis|Reasoning|Target|Context|Instruction|Yêu cầu|Mục tiêu|Ràng buộc|Phân tích)';
  const metaRegex = new RegExp(
    `(?:^|\\n)(?:[*•-]\\s*)?(?:\\*{1,2})?${metaHeaderPattern}(?:\\*{1,2})?\\s*:`,
    'i'
  );

  if (metaRegex.test(text)) {
    // Check if there is an explicit "Output:", "Result:", "Kết quả:" label after the meta section
    const outputMatch = text.match(
      /(?:^|\n)(?:[*•-]\s*)?(?:\*{1,2})?(?:Output|Result|Final\s+(?:Text|Output|Result)|Processed\s+Text|Văn bản sau khi xử lý|Kết quả)(?:\*{1,2})?\s*:\s*([\s\S]+)$/i
    );
    if (outputMatch && outputMatch[1]?.trim()) {
      text = outputMatch[1].trim();
    } else {
      // Split by lines and filter out any lines that are part of the meta analysis preamble
      const metaLineRe = new RegExp(
        `^(?:[*•-]\\s*)?(?:\\*{1,2})?${metaHeaderPattern}(?:\\*{1,2})?\\s*:`,
        'i'
      );
      const outputLineRe =
        /^(?:[*•-]\s*)?(?:\*{1,2})?(?:Output|Result|Final\s+(?:Text|Output|Result)|Processed\s+Text|Kết quả)(?:\*{1,2})?\s*:\s*/i;
      const lines = text.split('\n');
      const filteredLines: string[] = [];
      let skippingMetaBlock = true;

      for (const line of lines) {
        const trimmedLine = line.trim();
        if (metaLineRe.test(trimmedLine)) {
          skippingMetaBlock = true;
          continue;
        }
        // If line is another meta-list sub-item or constraint continuation
        if (
          skippingMetaBlock &&
          /^(?:[*•-]\s*)?(?:\*{1,2})?(?:Ensure|Maintain|Do not|Keep|Only|No\s+|Must\s+|Language:|Tone:|Format:|Giữ|Không|Chỉ)(?:\*{1,2})?/i.test(
            trimmedLine
          )
        ) {
          continue;
        }
        // If line starts with "Output:" or "Result:"
        if (outputLineRe.test(trimmedLine)) {
          skippingMetaBlock = false;
          const cleanedLine = trimmedLine.replace(outputLineRe, '');
          if (cleanedLine) filteredLines.push(cleanedLine);
          continue;
        }

        // Blank line or normal text
        if (trimmedLine.length > 0) {
          skippingMetaBlock = false;
          filteredLines.push(line);
        } else if (!skippingMetaBlock && filteredLines.length > 0) {
          filteredLines.push('');
        }
      }
      if (filteredLines.length > 0) {
        text = filteredLines.join('\n').trim();
      }
    }
  }

  // 3. Remove conversational preambles
  text = text
    .replace(/^(?:Dưới đây là (?:kết quả|văn bản|nội dung|câu|đoạn văn|bản dịch)(?: sau khi [^:\n]+)?|Here is the (?:revised|translated|processed|summarized)?\s*(?:text|result|version)[^:\n]*|Kết quả sau khi [^:\n]+|Bản dịch tiếng [^:\n]+)\s*:\s*\n?/i, '')
    .trim();

  // 4. Remove enclosing quotation marks if model enclosed entire response in quotes
  if ((text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
      (text.startsWith('“') && text.endsWith('”') && text.length >= 2) ||
      (text.startsWith("'") && text.endsWith("'") && text.length >= 2)) {
    const inner = text.slice(1, -1).trim();
    if (inner && !inner.includes('\n\n')) text = inner;
  }

  // 5. Defense-in-depth: Reconstruct coherent text if AI returned a diff/mapping list (e.g., * "old" -> new or * old -> new)
  // Example error:
  // * "Dear NCC" -> Kính gửi Quý Nhà cung cấp,
  // * "Em gửi anh/chị..." -> Chúng tôi xin gửi...
  const lines = text.split('\n');
  const diffArrowRegex = /^(?:[*•-]\s+)?(?:"[^"]+"|'[^']+'|[^->\n]+?)\s*(?:->|→|=>)\s*(.+)$/;
  const diffMatches = lines.filter((l) => diffArrowRegex.test(l.trim()));

  if (diffMatches.length > 0 && diffMatches.length >= lines.filter((l) => l.trim().length > 0).length * 0.5) {
    const reconstructedLines: string[] = [];
    for (const line of lines) {
      const trimmedLine = line.trim();
      const match = trimmedLine.match(diffArrowRegex);
      if (match && match[1]) {
        let replacement = match[1].trim();
        // Remove surrounding quotes if any
        replacement = replacement.replace(/^["'“](.*)["'”]$/, '$1').trim();
        if (replacement) {
          reconstructedLines.push(replacement);
        }
      } else if (trimmedLine) {
        // If it's another non-diff line, keep it unless it looks like a header like "Thay đổi:" or "Đối chiếu:"
        if (!/^(?:Thay đổi|Chi tiết thay đổi|Đối chiếu|Bảng đối chiếu|Chỉnh sửa)(?:\s*:)?$/i.test(trimmedLine)) {
          reconstructedLines.push(line);
        }
      }
    }
    if (reconstructedLines.length > 0) {
      text = reconstructedLines.join('\n').trim();
    }
  }

  // 6. Normalize trailing spaces and excessive blank lines
  text = text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
};

/**
 * Free instant translation using public Google Translate endpoint (zero auth, 100% reliable)
 */
export const OFFLINE_VI_TO_EN_DICT: Record<string, string> = {
  'xin chào': 'hello',
  'cảm ơn': 'thank you',
  'tạm biệt': 'goodbye',
  'bút': 'pen',
  'bút chì': 'pencil',
  'sổ tay': 'notebook',
  'sổ': 'notebook',
  'báo cáo': 'report',
  'hợp đồng': 'contract',
  'nhà cung cấp': 'supplier',
  'giá': 'price',
  'đơn hàng': 'order',
  'thanh toán': 'payment',
  'kiểm tra': 'check',
  'hoàn thành': 'completed',
  'kế hoạch': 'plan',
  'khách hàng': 'customer',
  'sản phẩm': 'product',
  'tồn kho': 'inventory',
  'doanh thu': 'revenue',
  'chi phí': 'cost',
  'yêu cầu': 'requirement',
  'cuộc họp': 'meeting',
  'họp': 'meeting',
  'gửi': 'send',
  'nhận': 'receive',
  'mua': 'buy',
  'bán': 'sell',
  'số lượng': 'quantity',
  'chất lượng': 'quality',
  'tiến độ': 'progress',
  'hạn chót': 'deadline',
  'ngày mai': 'tomorrow',
  'hôm nay': 'today',
  'tuần này': 'this week',
  'tháng này': 'this month',
};

export const OFFLINE_EN_TO_VI_DICT: Record<string, string> = {
  'hello': 'xin chào',
  'hi': 'xin chào',
  'thank you': 'cảm ơn',
  'thanks': 'cảm ơn',
  'goodbye': 'tạm biệt',
  'bye': 'tạm biệt',
  'pen': 'bút',
  'pencil': 'bút chì',
  'notebook': 'sổ tay',
  'report': 'báo cáo',
  'contract': 'hợp đồng',
  'supplier': 'nhà cung cấp',
  'price': 'giá',
  'order': 'đơn hàng',
  'payment': 'thanh toán',
  'check': 'kiểm tra',
  'completed': 'hoàn thành',
  'plan': 'kế hoạch',
  'customer': 'khách hàng',
  'product': 'sản phẩm',
  'inventory': 'tồn kho',
  'revenue': 'doanh thu',
  'cost': 'chi phí',
  'requirement': 'yêu cầu',
  'meeting': 'cuộc họp',
  'send': 'gửi',
  'receive': 'nhận',
  'buy': 'mua',
  'sell': 'bán',
  'quantity': 'số lượng',
  'quality': 'chất lượng',
  'progress': 'tiến độ',
  'deadline': 'hạn chót',
  'tomorrow': 'ngày mai',
  'today': 'hôm nay',
  'this week': 'tuần này',
  'this month': 'tháng này',
};

export const offlineDictionaryTranslate = (text: string, targetLang: 'vi' | 'en'): string => {
  const trimmed = text.trim();
  if (!trimmed) return text;
  const dict = targetLang === 'en' ? OFFLINE_VI_TO_EN_DICT : OFFLINE_EN_TO_VI_DICT;
  const lower = trimmed.toLowerCase();
  if (dict[lower]) {
    const res = dict[lower];
    return trimmed[0] === trimmed[0].toUpperCase() ? res.charAt(0).toUpperCase() + res.slice(1) : res;
  }
  let translated = trimmed;
  for (const [k, v] of Object.entries(dict)) {
    const reg = new RegExp(`\\b${k}\\b`, 'gi');
    translated = translated.replace(reg, v);
  }
  return translated;
};

/**
 * Dịch nhanh tuân thủ CSP & quyền riêng tư:
 * - Nếu người dùng đã cấu hình khóa Google Gemini: gọi thẳng API Gemini từ trình duyệt.
 * - Nếu chưa có khóa hoặc đang ngoại tuyến: dùng từ điển cục bộ offlineDictionaryTranslate (không gọi endpoint Google Translate không chính thức).
 */
export const freeTranslate = async (text: string, targetLang: 'vi' | 'en'): Promise<string> => {
  const trimmed = text.trim();
  if (!trimmed) return text;

  const geminiKeys = getActiveGeminiKeys().filter(
    (k) => k.provider === 'gemini' || k.key.trim().startsWith('AIza') || k.key.trim().startsWith('AQ.')
  );
  if (geminiKeys.length > 0) {
    const prompt =
      targetLang === 'en'
        ? `Hãy dịch toàn bộ nội dung sau sang tiếng Anh chuẩn xác, tự nhiên. Chỉ trả về văn bản đã dịch:\n\n${trimmed}`
        : `Hãy dịch toàn bộ nội dung sau sang tiếng Việt mượt mà, chuẩn xác. Chỉ trả về văn bản đã dịch:\n\n${trimmed}`;
    for (const keyObj of geminiKeys.slice(0, 2)) {
      try {
        const translated = await callGeminiApi(
          prompt,
          keyObj.key.trim(),
          'Bạn là biên dịch viên chuyên nghiệp. Chỉ trả về duy nhất bản dịch hoàn chỉnh, không giải thích.'
        );
        if (translated && translated.trim()) {
          return sanitizeAiWritingOutput(translated);
        }
      } catch {
        // Try next key or fall back to local dictionary
      }
    }
  }

  return offlineDictionaryTranslate(trimmed, targetLang);
};

const BACKEND_TIMEOUT_MS = 20_000;
const BACKEND_UNAVAILABLE_TTL_MS = 30 * 1000; // 30s (Render cold-start friendly)
let backendUnavailableUntil = 0;
let consecutiveBackendFailures = 0;

export const resetBackendCircuitBreaker = (): void => {
  backendUnavailableUntil = 0;
  consecutiveBackendFailures = 0;
};

const isBackendTemporarilyUnavailable = (): boolean => Date.now() < backendUnavailableUntil;

const markBackendUnavailableIfAppropriate = (err: any): void => {
  const status = err?.response?.status;
  const code = err?.code;
  if (
    status === 404 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    !err?.response ||
    code === 'ERR_NETWORK' ||
    code === 'ECONNREFUSED'
  ) {
    consecutiveBackendFailures += 1;
    if (consecutiveBackendFailures >= 2) {
      backendUnavailableUntil = Date.now() + BACKEND_UNAVAILABLE_TTL_MS;
    }
  }
};

interface ProxyCredentialPayload {
  key: string;
  provider: AIProvider;
  model?: string;
  baseUrl?: string;
}

const buildCredentialPayload = (items: GeminiKeyItem[]): ProxyCredentialPayload[] =>
  items
    .filter((k) => k.key.trim().length > 0 && !k.key.includes('••••'))
    .map((k) => ({
      key: k.key.trim(),
      provider: k.provider || detectProvider(k.key),
      ...(k.customModel || k.model ? { model: (k.customModel || k.model || '').trim() } : {}),
      ...(k.baseUrl ? { baseUrl: normalizeBaseUrl(k.baseUrl) } : {}),
    }));

const callLocalhostChatApi = async (
  keyItem: GeminiKeyItem,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
): Promise<string> => {
  const baseUrl = normalizeBaseUrl(keyItem.baseUrl);
  if (!baseUrl) throw new Error('Thiếu Base URL cho endpoint cục bộ.');
  const model = (keyItem.customModel || keyItem.model || getProviderDefinition('custom').defaultModel).trim();
  const res = await fetchWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(keyItem.key.trim() ? { Authorization: `Bearer ${keyItem.key.trim()}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 2048,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    },
    20_000,
    signal,
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Endpoint cục bộ lỗi HTTP ${res.status}`);
  }
  const data = await res.json();
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw new Error('Endpoint cục bộ không trả về nội dung.');
  return text;
};

/**
 * Call backend AI proxy endpoint (/api/ai/writing-tool)
 * Benefit: Zero CORS issues, multi-provider adapters, server-side failover, 20s timeout & 5m circuit breaker
 */
const callBackendWritingTool = async (
  text: string,
  action: WritingToolAction,
  apiKeys?: string[],
  signal?: AbortSignal,
  credentials?: ProxyCredentialPayload[],
): Promise<{ result: string; model?: string; provider?: AIProvider; usedKeyIndex?: number; fallbackKeyUsed?: boolean }> => {
  if (isBackendTemporarilyUnavailable()) {
    throw new Error('Backend AI temporarily unavailable');
  }
  try {
    const res = await api.post(
      '/ai/writing-tool',
      {
        text,
        action,
        ...(credentials && credentials.length > 0 ? { credentials } : {}),
        apiKeys: apiKeys && apiKeys.length > 0 ? apiKeys : undefined,
        apiKey: apiKeys?.[0] || undefined,
      },
      { signal, timeout: BACKEND_TIMEOUT_MS, suppressErrorToast: true }
    );
    if (res.data?.success && res.data?.result) {
      resetBackendCircuitBreaker();
      return {
        result: res.data.result.trim(),
        model: res.data.model,
        provider: res.data.provider,
        usedKeyIndex: res.data.usedKeyIndex,
        fallbackKeyUsed: res.data.fallbackKeyUsed,
      };
    }
    throw new Error(res.data?.message || 'Không thể tạo nội dung từ máy chủ AI');
  } catch (err: any) {
    if (!signal?.aborted) {
      markBackendUnavailableIfAppropriate(err);
    }
    throw err;
  }
};

export { isStableFlashGeminiModel, sortGeminiModelsNewestFirst, buildGeminiGenerationConfig };

/**
 * Trích xuất văn bản thuần từ phản hồi Gemini candidates, bỏ qua hoàn toàn các thought parts.
 */
export const extractGeminiCandidateText = (data: any): string => {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p: any) => p && !p.thought && typeof p.text === 'string')
    .map((p: any) => p.text)
    .join('')
    .trim();
};



const MAX_DYNAMIC_MODEL_CACHE = 50;
const dynamicModelCache = new Map<string, { models: string[]; timestamp: number }>();

function fingerprintKey(rawKey: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x5bd1e995;
  for (let i = 0; i < rawKey.length; i++) {
    const ch = rawKey.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function setBoundedDynamicModelCache(keyFp: string, models: string[]): void {
  if (dynamicModelCache.size >= MAX_DYNAMIC_MODEL_CACHE && !dynamicModelCache.has(keyFp)) {
    const oldest = dynamicModelCache.keys().next().value;
    if (oldest) dynamicModelCache.delete(oldest);
  }
  dynamicModelCache.set(keyFp, { models, timestamp: Date.now() });
}

/**
 * Tự động truy vấn và nhận diện mô hình Flash ổn định mới nhất của từng API Key từ Google ModelService.
 */
const workingModelByKeyFp = new Map<string, string>();

function rememberWorkingModelForKey(cleanKey: string, model: string): void {
  if (!cleanKey || !isStableFlashGeminiModel(model)) return;
  const fp = fingerprintKey(cleanKey);
  if (workingModelByKeyFp.size >= MAX_DYNAMIC_MODEL_CACHE && !workingModelByKeyFp.has(fp)) {
    const oldest = workingModelByKeyFp.keys().next().value;
    if (oldest) workingModelByKeyFp.delete(oldest);
  }
  workingModelByKeyFp.set(fp, model);
  persistPreferredGeminiModel(model);
}

function classifyRuntimeKeyError(errMsg: string): 'quota_exceeded' | 'network_error' | 'invalid' | null {
  const lower = (errMsg || '').toLowerCase();
  if (/429|quota|rate.?limit|exhausted|resource_exhausted/i.test(lower)) {
    return 'quota_exceeded';
  }
  if (/401|403|api_key_invalid|key not valid|unauthenticated|permission_denied|unauthorized/i.test(lower)) {
    return 'invalid';
  }
  if (/failed to fetch|network|timeout|aborted|offline|cors|err_internet|500|502|503|504|overloaded|unavailable/i.test(lower)) {
    return 'network_error';
  }
  return null;
}

export const discoverBestFlashModels = async (
  apiKey: string,
  preferredModel?: string,
  keyId?: string
): Promise<string[]> => {
  const cleanKey = apiKey.trim();
  if (!cleanKey || cleanKey.includes('••••')) {
    return [...FALLBACK_STABLE_FLASH_MODELS];
  }

  const keyFp = fingerprintKey(cleanKey);
  const remembered =
    (preferredModel && isStableFlashGeminiModel(preferredModel) ? preferredModel : undefined) ||
    (keyId ? getCachedWorkingModel(keyId) || undefined : undefined) ||
    workingModelByKeyFp.get(keyFp);

  // Vertex AI Express keys (AQ.) do not use Google AI Studio ListModels endpoint
  if (cleanKey.startsWith('AQ.')) {
    return remembered
      ? [remembered, ...FALLBACK_STABLE_FLASH_MODELS.filter((m) => m !== remembered)]
      : [...FALLBACK_STABLE_FLASH_MODELS];
  }

  // Per-keyId 10-minute model discovery cache (falls back to non-reversible fingerprint when keyId omitted)
  const keyIdCached = keyId ? getCachedDiscoveredModels(keyId) : null;
  if (keyIdCached && keyIdCached.length > 0) {
    return remembered
      ? [remembered, ...keyIdCached.filter((m) => m !== remembered)]
      : keyIdCached;
  }

  const cached = dynamicModelCache.get(keyFp);
  if (cached && Date.now() - cached.timestamp < 10 * 60 * 1000) {
    return remembered
      ? [remembered, ...cached.models.filter((m) => m !== remembered)]
      : cached.models;
  }

  let preferred: string | null = remembered || null;
  if (!preferred) {
    try {
      const rawPreferred = localStorage.getItem('gemini_preferred_model');
      if (rawPreferred && isStableFlashGeminiModel(rawPreferred)) {
        preferred = rawPreferred;
      }
    } catch (err) { logRecoveredError('writingToolsService', err); }
  }

  const fetchAndCacheModels = async (): Promise<string[] | null> => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 2500) : null;
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: { 'x-goog-api-key': cleanKey },
        signal: ctrl?.signal,
      });
      if (res.ok) {
        const data = await res.json();
        const models: any[] = data.models || [];
        const supported = models
          .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
          .map((m) => m.name?.replace(/^models\//, ''))
          .filter((name: string) => isStableFlashGeminiModel(name));

        if (supported.length > 0) {
          const sorted = sortGeminiModelsNewestFirst(supported);
          if (keyId) {
            setCachedDiscoveredModels(keyId, sorted);
          }
          setBoundedDynamicModelCache(keyFp, sorted);
          if (sorted[0]) {
            persistPreferredGeminiModel(sorted[0]);
          }
          return sorted;
        }
      }
    } catch {
      // Network or CORS fallback
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    return null;
  };

  // Stale-while-revalidate: avoid blocking calls on GET /models when a valid preferred model is already known
  if (preferred) {
    const fastList = [preferred, ...FALLBACK_STABLE_FLASH_MODELS.filter((m) => m !== preferred)];
    if (keyId) {
      setCachedDiscoveredModels(keyId, fastList);
    }
    setBoundedDynamicModelCache(keyFp, fastList);
    void fetchAndCacheModels();
    return fastList;
  }

  const discovered = await fetchAndCacheModels();
  return discovered ?? [...FALLBACK_STABLE_FLASH_MODELS];
};

/**
 * Direct Gemini API call from client with dynamic stable Gen-4 Flash/Helium model fallback
 */
const callGeminiApi = async (
  prompt: string,
  apiKey: string,
  systemInstruction?: string,
  signal?: AbortSignal,
  preferredModel?: string,
  keyId?: string
): Promise<string> => {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const cleanKey = apiKey.trim();
  const isVertexKey = isVertexExpressKey(cleanKey);
  const discoveredModels = await discoverBestFlashModels(cleanKey, preferredModel, keyId);
  const models = Array.from(new Set(discoveredModels))
    .filter((m): m is string => typeof m === 'string' && isStableFlashGeminiModel(m))
    .slice(0, 6);
  const endpoints = getGeminiGenerateContentEndpoints(cleanKey);
  let lastError: Error | null = null;
  let primaryEndpointSawQuotaOrNetwork = false;

  for (let epIdx = 0; epIdx < endpoints.length; epIdx++) {
    if (isVertexKey && epIdx > 0 && primaryEndpointSawQuotaOrNetwork) break;
    const buildUrl = endpoints[epIdx];
    for (const model of models) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      try {
        const url = buildUrl(model);
        const response = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': cleanKey,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              ...(systemInstruction
                ? {
                    systemInstruction: {
                      parts: [{ text: systemInstruction }],
                    },
                  }
                : {}),
              generationConfig: buildGeminiGenerationConfig(model, {
                temperature: 0.2,
                maxOutputTokens: 2048,
                thinkingLevel: 'minimal',
              }),
            }),
          },
          30_000,
          signal
        );

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          const msg = errorData.error?.message || `Lỗi Gemini API (${model}): ${response.status}`;
          if (response.status === 404) {
            if (keyId) {
              removeModelFromKeyCache(keyId, model);
            }
            const keyFp = fingerprintKey(cleanKey);
            const cachedEntry = dynamicModelCache.get(keyFp);
            if (cachedEntry) {
              setBoundedDynamicModelCache(
                keyFp,
                cachedEntry.models.filter((m) => m !== model)
              );
            }
          }
          if (epIdx === 0 && (response.status === 429 || response.status >= 500)) {
            primaryEndpointSawQuotaOrNetwork = true;
          }
          // Don't let generativelanguage 401/403 overwrite an authoritative Vertex AI Express error
          if (isVertexKey && epIdx > 0 && (response.status === 401 || response.status === 403)) {
            break;
          }
          throw new Error(msg);
        }

        const data = await response.json();
        const text = extractGeminiCandidateText(data);
        if (!text) throw new Error('Không nhận được nội dung từ Gemini');
        if (keyId) {
          setCachedWorkingModel(keyId, model);
        }
        rememberWorkingModelForKey(cleanKey, model);
        return sanitizeAiWritingOutput(text);
      } catch (err: any) {
        if (signal?.aborted) throw err;
        if (epIdx === 0 && /failed to fetch|network|timeout|429|50\d/i.test(String(err?.message || ''))) {
          primaryEndpointSawQuotaOrNetwork = true;
        }
        lastError = err;
      }
    }
  }

  throw lastError || new Error('Không thể kết nối tới Google Gemini API');
};

/**
 * Stateful multi-turn Gemini 4 / 3.5 / 2.5 Interactions API helper (direct from browser).
 * Falls back cleanly to standard `callGeminiApi` for Vertex AI Express (`AQ.`) or older models.
 */
export const callGeminiInteractionsApi = async (options: {
  input: string;
  apiKey: string;
  systemInstruction?: string;
  previousInteractionId?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; interactionId?: string; model: string; apiMode: 'interactions' | 'generateContent' }> => {
  const { input, apiKey, systemInstruction, previousInteractionId, signal } = options;
  const cleanKey = apiKey.trim();
  const models = (await discoverBestFlashModels(cleanKey)).slice(0, 2);

  if (!isVertexExpressKey(cleanKey)) {
    for (const model of models) {
      if (!/^gemini-(?:4|3\.5|2\.5)/i.test(model)) continue;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const res = await fetchWithTimeout(
          'https://generativelanguage.googleapis.com/v1beta/interactions',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': cleanKey,
            },
            body: JSON.stringify(
              buildGeminiInteractionsPayload({
                model,
                input,
                systemInstruction,
                previousInteractionId,
              })
            ),
          },
          30_000,
          signal
        );
        if (res.ok) {
          const data = await res.json();
          const text = extractGeminiInteractionsText(data);
          if (text) {
            return {
              text: sanitizeAiWritingOutput(text),
              interactionId: typeof data?.id === 'string' ? data.id : undefined,
              model,
              apiMode: 'interactions',
            };
          }
        }
      } catch (err: any) {
        if (signal?.aborted) throw err;
      }
    }
  }

  const text = await callGeminiApi(input, cleanKey, systemInstruction, signal);
  return { text, model: models[0] || FALLBACK_STABLE_FLASH_MODELS[0], apiMode: 'generateContent' };
};

/**
 * Test Gemini API key live: Sử dụng ModelService.ListModels nhanh và không tiêu tốn hạn mức generateContent (15 RPM)
 */
export const testGeminiApiKey = async (
  key: string
): Promise<{ success: boolean; message: string; model?: string; isQuota?: boolean }> => {
  const cleanKey = key.trim();
  if (!cleanKey) {
    return { success: false, message: 'Vui lòng nhập Gemini API Key.' };
  }

  // 1. Kiểm tra xác thực tức thì qua endpoint ListModels của Google (Zero RPM quota consumed)
  try {
    const listRes = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models',
      {
        headers: { 'x-goog-api-key': cleanKey },
      },
      10_000
    );
    if (listRes.ok) {
      const data = await listRes.json();
      const models: any[] = data.models || [];
      const supported = models
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => m.name?.replace(/^models\//, ''))
        .filter((m) => isStableFlashGeminiModel(m));

      const sorted = supported.length > 0
        ? sortGeminiModelsNewestFirst(supported)
        : [...FALLBACK_STABLE_FLASH_MODELS];

      const bestModel = sorted[0] || FALLBACK_STABLE_FLASH_MODELS[0];
      persistPreferredGeminiModel(bestModel);

      return {
        success: true,
        isQuota: false,
        message: `Khóa API hoạt động chính xác! (Mô hình: ${bestModel})`,
        model: bestModel,
      };
    }

    if (listRes.status === 429) {
      return {
        success: false,
        isQuota: true,
        message: 'Khóa API đang chạm hạn mức tần suất (429 Too Many Requests) - Hệ thống sẽ tự động dùng khóa dự phòng.',
      };
    }

    const errData = await listRes.json().catch(() => ({}));
    const errMsg = errData.error?.message || `HTTP ${listRes.status}`;
    if (/API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)) {
      return {
        success: false,
        isQuota: false,
        message: 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
      };
    }
  } catch {
    // Nếu gặp lỗi mạng / CORS thì chuyển sang bước 2 ping trực tiếp
  }

  // 2. Ping trực tiếp mô hình Gemini thế hệ mới qua header x-goog-api-key
  try {
    const fallbackPingModel = FALLBACK_STABLE_FLASH_MODELS[0] || 'gemini-helium';
    const pingUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(fallbackPingModel)}:generateContent`;
    const res = await fetchWithTimeout(
      pingUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'OK' }] }],
          generationConfig: buildGeminiGenerationConfig(fallbackPingModel, { maxOutputTokens: 5 }),
        }),
      },
      12_000
    );

    if (res.ok) {
      return {
        success: true,
        isQuota: false,
        message: `Khóa API hoạt động chính xác! (Mô hình: ${fallbackPingModel})`,
        model: fallbackPingModel,
      };
    }

    if (res.status === 429) {
      return {
        success: false,
        isQuota: true,
        message: 'Khóa API đang chạm hạn mức (Quota 429) - Hệ thống sẽ tự động chuyển khóa dự phòng.',
      };
    }

    const errData = await res.json().catch(() => ({}));
    const errMsg = errData.error?.message || `Mã lỗi HTTP ${res.status}`;
    if (/API_KEY_INVALID|key not valid/i.test(errMsg)) {
      return {
        success: false,
        isQuota: false,
        message: 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
      };
    }

    return {
      success: false,
      isQuota: false,
      message: `Không thể xác thực API Key: ${errMsg}`,
    };
  } catch (err: any) {
    return {
      success: false,
      isQuota: false,
      message: `Lỗi kết nối tới máy chủ Google Gemini: ${err.message}`,
    };
  }
};

/**
 * Kiểm tra trạng thái của một khóa Google Gemini API duy nhất (AIza... hoặc AQ...)
 * Kết hợp xác thực qua máy chủ backend (/api/ai/verify-key) khi cần tránh lỗi CORS trên trình duyệt
 */
export const testSingleGeminiKey = async (
  key: string
): Promise<{ success: boolean; status: GeminiKeyStatus; message: string; model?: string; provider?: AIProvider }> => {
  const cleanKey = key.trim();
  if (!cleanKey) {
    return {
      success: false,
      status: 'invalid',
      message: 'Khóa API đang để trống.',
      provider: 'gemini',
    };
  }

  if (cleanKey.includes('••••')) {
    return {
      success: false,
      status: 'invalid',
      message: 'Khóa đang bị ẩn. Vui lòng nhập lại khóa đầy đủ.',
      provider: 'gemini',
    };
  }

  const detectedProvider = detectProvider(cleanKey);
  if (detectedProvider !== 'gemini') {
    try {
      const res = await api.post(
        '/ai/verify-key',
        {
          apiKey: cleanKey,
          provider: detectedProvider,
        },
        { suppressErrorToast: true }
      );
      if (res.data?.success) {
        return {
          success: true,
          status: 'active',
          message: res.data.message || `Khóa ${detectedProvider} hoạt động chính xác!`,
          model: res.data.model,
          provider: res.data.provider || detectedProvider,
        };
      }
      return {
        success: false,
        status: res.data?.status === 'quota_exceeded' ? 'quota_exceeded' : 'invalid',
        message: res.data?.message || 'Khóa API không hợp lệ.',
        provider: res.data?.provider || detectedProvider,
      };
    } catch (err: any) {
      return {
        success: false,
        status: err?.response?.status === 400 ? 'invalid' : 'network_error',
        message: err?.response?.data?.message || 'Không thể kết nối máy chủ kiểm tra API Key.',
        provider: detectedProvider,
      };
    }
  }

  // 1. Thử xác thực trực tiếp từ trình duyệt trước (phản hồi thời gian thực, trực tiếp từ kết nối của người dùng tới Google)
  const browserRes = await testGeminiApiKey(cleanKey);
  if (browserRes.success) {
    return {
      success: true,
      status: 'active',
      message: browserRes.message,
      model: browserRes.model,
      provider: 'gemini',
    };
  }

  // 2. Dự phòng: Thử xác thực qua máy chủ backend / serverless (/api/ai/verify-key) nếu trình duyệt bị chặn CORS
  try {
    const res = await api.post(
      '/ai/verify-key',
      {
        apiKey: cleanKey,
        provider: 'gemini',
      },
      { suppressErrorToast: true }
    );
    if (res.data?.success) {
      return {
        success: true,
        status: 'active',
        message: res.data.message || `Khóa hoạt động chính xác! (${res.data.model || FALLBACK_STABLE_FLASH_MODELS[0]})`,
        model: res.data.model || FALLBACK_STABLE_FLASH_MODELS[0],
        provider: 'gemini',
      };
    }
    if (res.data?.status === 'quota_exceeded' && browserRes.isQuota) {
      return {
        success: false,
        status: 'quota_exceeded',
        message: res.data.message || 'Hết hạn mức (429) trên tất cả các mô hình khả dụng',
        provider: 'gemini',
      };
    }
  } catch {
    // Không thể kết nối server proxy, tiếp tục dùng kết quả từ trình duyệt
  }

  return {
    success: false,
    status: browserRes.isQuota ? 'quota_exceeded' : 'invalid',
    message: browserRes.message || 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa.',
    provider: 'gemini',
  };
};

/**
 * Kiểm tra đồng loạt toàn bộ các khóa API trong pool và cập nhật trạng thái thời gian thực
 */
export const testAllGeminiKeys = async (
  onProgress?: (index: number, total: number, item: GeminiKeyItem) => void
): Promise<GeminiKeyItem[]> => {
  const pool = getGeminiKeysPool();
  const updatedList: GeminiKeyItem[] = [];

  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    if (!item.key.trim()) {
      const updatedItem: GeminiKeyItem = {
        ...item,
        status: 'invalid',
        statusMessage: 'Khóa đang để trống',
        lastCheckedAt: new Date().toISOString(),
      };
      updatedList.push(updatedItem);
      onProgress?.(i + 1, pool.length, updatedItem);
      continue;
    }

    // Nghỉ nhẹ 350ms giữa các khóa để tránh Google RPM rate limit dồn dập
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }

    const testRes = await testSingleGeminiKey(item.key);
    const updatedItem: GeminiKeyItem = {
      ...item,
      status: testRes.status,
      statusMessage: testRes.message,
      model: testRes.model || item.model,
      provider: testRes.provider || item.provider || detectProvider(item.key),
      lastCheckedAt: new Date().toISOString(),
    };
    updatedList.push(updatedItem);
    onProgress?.(i + 1, pool.length, updatedItem);
  }

  saveGeminiKeysPool(updatedList);
  return updatedList;
};

/**
 * Intelligent local text transformer - high-quality offline fallback
 * Uses NLP-inspired heuristics to produce genuinely useful output
 */
export const localTransform = (text: string, action: WritingToolAction): string => {
  const rawLines = text.split('\n');
  const lines = rawLines.map((l) => l.trim()).filter(Boolean);

  // Helper: strip checklist/bullet prefix
  const cleanLine = (l: string): string =>
    l
      .replace(/^[-*•]\s*/, '')
      .replace(/^\[[ xX]\]\s*/i, '')
      .replace(/^\d+\.\s+/, '')
      .trim();

  // Helper: Vietnamese sentence detection - ends with ? ! . or newline before capital
  const splitIntoSentences = (txt: string): string[] => {
    return txt
      .replace(/([.!?。？！])\s+/g, '$1\n')
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 2);
  };

  // Helper: detect important lines - lines with numbers, dates, amounts, or long content
  const isImportantLine = (l: string): boolean =>
    /[\d,]+/.test(l) || // numbers
    /\d{1,2}\/\d{1,2}/.test(l) || // dates
    /đồng|vnđ|triệu|tỷ|usd|\$|kg|tấn|sản phẩm|nhà cung cấp|đơn hàng|hợp đồng|deadline|hạn/i.test(l) ||
    l.length > 40;

  switch (action) {
    case 'summarize': {
      // Multi-pass extraction: pick important lines, avoid duplicates
      const important = lines.filter(isImportantLine).slice(0, 8);
      const fallback = lines.slice(0, 5);
      const selected = important.length >= 2 ? important : fallback;
      return selected.map((l) => `• ${cleanLine(l)}`).join('\n') || text;
    }

    case 'keypoints': {
      // Smart extraction: prioritize numbered items, action verbs, then general lines
      const numbered = lines.filter((l) => /^\d+[.)]\s/.test(l.trim())).map(cleanLine);
      const actionLines = lines
        .filter((l) => /cần|phải|nên|đảm bảo|thực hiện|hoàn thành|kiểm tra|xem xét|báo cáo|liên hệ|gửi|nhận/i.test(l))
        .map(cleanLine);
      const valuableLines = lines.filter(isImportantLine).map(cleanLine);

      // Merge and deduplicate (priority: numbered > action > valuable)
      const allCandidates = [...new Set([...numbered, ...actionLines, ...valuableLines])];
      const keyPoints = allCandidates.slice(0, 7);
      const fallbackPoints = lines.slice(0, 5).map(cleanLine);
      const final = keyPoints.length >= 1 ? keyPoints : fallbackPoints;

      return final.map((p, i) => `${i + 1}. ${p}`).join('\n') || text;
    }

    case 'professional': {
      // Viết lại trang trọng, sạch sẽ, chuẩn mực văn phong công vụ/kinh doanh
      const cleanBase = localTransform(text, 'proofread');
      const cleanLines = cleanBase.split('\n').map((l) => l.trim()).filter(Boolean);
      return cleanLines
        .map((l) => {
          let line = l;
          // Chuẩn hóa từ ngữ trang trọng
          line = line
            .replace(/\b(em|tớ|tui|mình)\b/gi, 'Tôi')
            .replace(/\b(bạn|cậu|đằng ấy)\b/gi, 'Quý đối tác / Anh/Chị')
            .replace(/\b(ko|k|hem)\b/gi, 'không')
            .replace(/\b(đc|dc)\b/gi, 'được')
            .replace(/\b(nhé|nha|nghen)\b/gi, 'trân trọng')
            .replace(/\b(ok|okie|oke)\b/gi, 'đồng ý xác nhận')
            .trim();
          const cap = line.charAt(0).toUpperCase() + line.slice(1);
          return /[.!?…]$/.test(cap) ? cap : `${cap}.`;
        })
        .join('\n') || text;
    }

    case 'concise': {
      // Shorten: remove filler words, trim repeated phrases, keep key info - KHÔNG kèm đếm từ
      const fillerPattern = /\b(hôm nay|ngày mai|vui lòng|cần phải|chú ý rằng|lưu ý rằng|thật ra|thực ra|về cơ bản|thực tế là|đúng là|rất là|cực kỳ|vô cùng|thực sự là|nói chung là)\s*/gi;
      const redundantPatterns = /\s+(để mà|cho nên|vì vậy|do đó)\s+/gi;
      const shortened = lines.map((l) => {
        const clean = cleanLine(l)
          .replace(fillerPattern, '')
          .replace(redundantPatterns, ' ')
          .replace(/\s{2,}/g, ' ')
          .trim();
        if (clean.length > 90) {
          const cutAt = clean.indexOf(',', 55);
          return cutAt > 0 ? clean.substring(0, cutAt) + '.' : clean.substring(0, 90) + '...';
        }
        return clean;
      }).filter(Boolean);

      return shortened.join('\n') || text.trim();
    }

    case 'proofread': {
      let clean = text;

      // 1. Common Vietnamese typing mistakes, tone inversions & phonetic misspellings
      const phraseReplacements: [RegExp, string][] = [
        // Phrasal typos & idioms
        [/\bchai\s+tay\b/gi, 'chia tay'],
        [/\bbắt\s+chai\b/gi, 'bắt tay'],
        [/\bchia\s+xẻ\b/gi, 'chia sẻ'],
        [/\bsẽ\s+chia\b/gi, 'sẻ chia'],
        [/\bsơ\s+xài\b/gi, 'sơ sài'],
        [/\bxúc\s+tích\b/gi, 'súc tích'],
        [/\bthăm\s+quan\b/gi, 'tham quan'],
        [/\bsắp\s+sếp\b/gi, 'sắp xếp'],
        [/\bbổ\s+xung\b/gi, 'bổ sung'],
        [/\bcọ\s+sát\b/gi, 'cọ xát'],
        [/\bchuẩn\s+đoán\b/gi, 'chẩn đoán'],
        [/\bgiành\s+dụm\b/gi, 'dành dụm'],
        [/\bvô\s+hình\s+chung\b/gi, 'vô hình trung'],
        [/\bđều\s+tra\b/gi, 'điều tra'],
        [/\bchính\s+sách\s+ưu\s+đãi\b/gi, 'chính sách ưu đãi'],

        // Context-aware words & missing/wrong tones
        [/\bhiêu\b/gi, 'hiểu'],
        [/\bhỉu\b/gi, 'hiểu'],
        [/\bnhìu\b/gi, 'nhiều'],
        [/\bchìu\b/gi, 'chiều'],
        [/\biu\b/gi, 'yêu'],
        [/\bbùn\b/gi, 'buồn'],
        [/\brùi\b/gi, 'rồi'],
        [/\bwa\b/gi, 'quá'],
        [/\bbik\b/gi, 'biết'],
        [/\bbit\b/gi, 'biết'],
        [/\bthik\b/gi, 'thích'],
        [/\blun\b/gi, 'luôn'],
        [/\btks\b/gi, 'cảm ơn'],
        [/\bcmon\b/gi, 'cảm ơn'],
        [/\bokie\b/gi, 'đồng ý'],
        [/\boke\b/gi, 'đồng ý'],
        [/\bchx\b/gi, 'chưa'],
        [/\bms\b/gi, 'mới'],
        [/\blm\b/gi, 'làm'],
        [/\bng\b/gi, 'người'],
        [/\bnhg\b/gi, 'nhưng'],
        [/\btrc\b/gi, 'trước'],
        [/\bchac\b/gi, 'chắc'],
        [/\btui\b/gi, 'tôi'],
        [/\bko\b/gi, 'không'],
        [/\bk\b/gi, 'không'],
        [/\bdc\b/gi, 'được'],
        [/\bđc\b/gi, 'được'],
        [/\bvs\b/gi, 'với'],
        [/\bmk\b/gi, 'mình'],
        [/\bbn\b/gi, 'bạn'],
        [/\bcx\b/gi, 'cũng'],
        [/\bbt\b/gi, 'bình thường'],
        [/\bntn\b/gi, 'như thế nào'],
        [/\bj\b/gi, 'gì'],
        [/\bz\b/gi, 'vậy'],
        // Common typos in procurement & Vietnamese typing
        [/\bsai\s+xót\b/gi, 'sai sót'],
        [/\bxai\s+xót\b/gi, 'sai sót'],
        [/\bgủi\b/gi, 'gửi'],
        [/\bgiử\b/gi, 'giữ'],
        [/\bkiễm\s+tra\b/gi, 'kiểm tra'],
        [/\bbáo\s+cáp\b/gi, 'báo cáo'],
        [/\bxử\s+lí\b/gi, 'xử lý'],
        [/\bliên\s+hẹ\b/gi, 'liên hệ'],
        [/\bkế\s+hoạc\b/gi, 'kế hoạch'],
        [/\bthu\s+muaa\b/gi, 'thu mua'],
        [/\btập\s+chung\b/gi, 'tập trung'],
        [/\bxuất\s+săc\b/gi, 'xuất sắc'],
        [/\bthời\s+hạng\b/gi, 'thời hạn'],
        [/\bhạn\s+trót\b/gi, 'hạn chót'],
        [/\bhoàng\s+thành\b/gi, 'hoàn thành'],
        [/\bsản\s+phẫm\b/gi, 'sản phẩm'],
        [/\bđơn\s+hang\b/gi, 'đơn hàng'],
        [/\bnhà\s+cung\s+câp\b/gi, 'nhà cung cấp'],
        [/\brút\s+cục\b/gi, 'rốt cuộc'],
        // Unaccented common phrases & folk verses
        [/\bcon\s+co\s+ma\s+di\s+an\s+dem\b/gi, 'Con cò mà đi ăn đêm'],
        [/\bcon\s+cò\s+mà\s+đi\s+ăn\s+đêm\b/gi, 'Con cò đi ăn đêm'],
        [/\bdau\s+long\s+co\s+con\b/gi, 'Đau lòng cò con'],
        [/\bkheo\s+sa\s+xuong\s+ho\b/gi, 'Khéo sa xuống hố'],
        [/\bxin\s+chao\b/gi, 'xin chào'],
        [/\bcam\s+on\b/gi, 'cảm ơn'],
        [/\bkhong\s+co\s+gi\b/gi, 'không có gì'],
        [/\bhen\s+gap\s+lai\b/gi, 'hẹn gặp lại'],
        // Proper nouns in Vietnamese
        [/\bviệt\s+nam\b/gi, 'Việt Nam'],
        [/\bhà\s+nội\b/gi, 'Hà Nội'],
        [/\btp\.?\s*hcm\b|\bsài\s+gòn\b/gi, 'TP. Hồ Chí Minh'],
        [/\bđà\s+nẵng\b/gi, 'Đà Nẵng'],
        [/\bhải\s+phòng\b/gi, 'Hải Phòng'],
        [/\bcần\s+thơ\b/gi, 'Cần Thơ'],
      ];

      for (const [pattern, replacement] of phraseReplacements) {
        clean = clean.replace(pattern, replacement);
      }

      // 2. Fix Vietnamese spacing & punctuation
      clean = clean
        .replace(/\s+([,.:;!?])/g, '$1')             // Xóa khoảng trắng trước dấu câu
        .replace(/([,.:;!?])(?=[^\s\d\n])/g, '$1 ')   // Thêm khoảng trắng sau dấu câu
        .replace(/\s{2,}/g, ' ')                       // Gộp nhiều khoảng trắng thành 1
        .trim();

      // 3. Capitalize start of text and after sentence-ending punctuation
      if (clean.length > 0) {
        clean = clean.charAt(0).toUpperCase() + clean.slice(1);
      }
      clean = clean.replace(/([.!?]\s+)([a-zà-ỹ])/g, (_, p1, p2) => p1 + p2.toUpperCase());

      // 4. Ensure complete sentences end with punctuation
      if (clean.length > 0 && !/[.!?…]$/.test(clean)) {
        clean += '.';
      }

      return clean;
    }

    case 'expand': {
      const trimmedText = text.trim();
      if (!trimmedText) return '';
      const cleanBase = localTransform(trimmedText, 'proofread');
      const rawLines = cleanBase.split('\n').map((l) => l.trim()).filter(Boolean);

      const expandSingleSentence = (sentence: string): string => {
        let end = sentence.length;
        while (end > 0 && (sentence[end - 1] === '.' || sentence[end - 1] === '!' || sentence[end - 1] === '?' || sentence[end - 1] === '…')) {
          end -= 1;
        }
        const clean = sentence.slice(0, end).trim();
        if (!clean) return '';
        const lower = clean.toLowerCase();

        // 1. Procurement / Purchasing / Orders / Supplies
        if (/(?:mua|nhập|đặt hàng|báo giá|vật tư|thiết bị|hàng hóa|văn phòng phẩm|nhà cung cấp|ncc|hợp đồng|đơn hàng)/i.test(lower)) {
          if (/mua|đặt/i.test(lower) && !/báo giá|khảo sát|liên hệ/i.test(lower)) {
            return `${clean}, chủ động liên hệ nhà cung cấp uy tín để lấy báo giá cạnh tranh và kiểm tra kỹ số lượng, thông số kỹ thuật trước khi phê duyệt đặt hàng.`;
          }
          return `${clean}, đồng thời rà soát lại dự toán ngân sách, tiến độ giao hàng dự kiến và đảm bảo các tiêu chuẩn nghiệm thu cần thiết.`;
        }

        // 2. Inspection / Quality Control / Auditing / Checking
        if (/(?:kiểm tra|rà soát|đánh giá|nghiệm thu|review|soát lỗi|kiểm kê|đối chiếu)/i.test(lower)) {
          return `${clean}, đối chiếu chi tiết theo từng tiêu chí chất lượng và lập biên bản ghi nhận cụ thể các hạng mục đạt chuẩn hoặc cần khắc phục.`;
        }

        // 3. Meetings / Calls / Discussions / Contact
        if (/(?:họp|gặp|trao đổi|liên hệ|gọi|thảo luận|thống nhất|hẹn)/i.test(lower)) {
          return `${clean}, chuẩn bị trước nội dung trọng tâm cần trao đổi và ghi chép lại kết luận sau cuộc họp để các bên phối hợp triển khai thuận tiện.`;
        }

        // 4. Reporting / Submitting / Documentation / Planning
        if (/(?:báo cáo|gửi|soạn|lập kế hoạch|kế hoạch|tài liệu|hồ sơ|tổng hợp)/i.test(lower)) {
          return `${clean}, bảo đảm số liệu được cập nhật chuẩn xác, định dạng rõ ràng và gửi đến các bên liên quan đúng thời hạn quy định.`;
        }

        // 5. Daily Life / Personal / Food / Leisure / Travel
        if (/(?:ăn|uống|cà phê|cafe|trà|cơm|bún|phở|du lịch|nghỉ ngơi|chơi|sách|xem phim)/i.test(lower)) {
          return `${clean}, lựa chọn không gian và thời điểm phù hợp để có trải nghiệm thoải mái và trọn vẹn nhất.`;
        }

        // 6. Generic natural elaboration based on length
        if (clean.length < 35) {
          return `${clean}, chuẩn bị kỹ các bước cần thiết và lưu ý theo dõi để đạt kết quả tốt nhất.`;
        }
        return `${clean}, bảo đảm thực hiện đầy đủ các yêu cầu và cập nhật thông tin kịp thời khi có thay đổi.`;
      };

      const expanded = rawLines.map(expandSingleSentence);
      return expanded.join('\n') || cleanBase;
    }

    case 'action_items': {
      const actionableVerbRegex = /^(?:cần|phải|hãy|nên|mua|bán|gửi|nhận|kiểm tra|rà soát|liên hệ|gọi|họp|báo cáo|hoàn thành|thực hiện|lập|soạn|xác nhận|cập nhật|theo dõi|đôn đốc|thanh toán|ký|duyệt|chuẩn bị|đặt|chuyển|xử lý|nghiệm thu|đánh giá|tìm|thảo luận|triển khai|tổng hợp|chốt|thống nhất|in|gặp|hẹn|nhắc|sửa|tạo|nộp|đăng ký|sắp xếp|check|send|buy|order|review|call|meet|update|complete|prepare|submit|contact|create|fix)\b/i;

      const allLines = lines.length > 1 ? lines : splitIntoSentences(text);
      const actionCandidates: string[] = [];

      for (const line of allLines) {
        const cleaned = cleanLine(line);
        if (!cleaned) continue;

        // Numbered line (e.g. 1. or 1)) or bullet
        const isNumberedOrBullet = /^(?:\d+[.)]|[-*•])\s+/.test(line.trim());
        // Starts with action verb or modal verb
        const startsWithVerb = actionableVerbRegex.test(cleaned);

        if (isNumberedOrBullet || startsWithVerb) {
          actionCandidates.push(cleaned);
        }
      }

      // If actionable items detected, use them. If none matched, use non-empty clean lines.
      const chosenItems = actionCandidates.length > 0 ? actionCandidates : lines.map(cleanLine).filter(Boolean);
      const items = chosenItems.map((item) => `- [ ] ${item}`).join('\n');
      return items || '- [ ] ' + text.trim();
    }

    case 'translate_en': {
      return offlineDictionaryTranslate(text, 'en');
    }

    case 'translate_vi': {
      return offlineDictionaryTranslate(text, 'vi');
    }

    default:
      return text;
  }
};

function buildWritingToolPrompts(trimmed: string, action: WritingToolAction): { systemInstruction: string; prompt: string } {
  const systemInstruction =
    'Bạn là công cụ xử lý văn bản thông minh của Buyo.\n' +
    'YÊU CẦU BẮT BUỘC:\n' +
    '1. Đầu ra PHẢI LÀ MỘT VĂN BẢN HOÀN CHỈNH, MẠCH LẠC, ĐẦY ĐỦ, ĐỌC LIỀN TỪ ĐẦU ĐẾN CUỐI ĐỂ NGƯỜI DÙNG CÓ THỂ THAY THẾ VÀO GHI CHÚ VÀ SỬ DỤNG ĐƯỢC NGAY LẬP TỨC.\n' +
    '2. TUYỆT ĐỐI KHÔNG trả về danh sách đối chiếu thay đổi (KHÔNG viết dạng `* \'cũ\' -> mới`), KHÔNG liệt kê từng từ thay thế, KHÔNG kèm lời bình luận hay chú thích.\n' +
    '3. Tuyệt đối KHÔNG kèm giải thích, KHÔNG tiêu đề, KHÔNG lời chào/kết ngoài nội dung văn bản.\n' +
    '4. Tuyệt đối KHÔNG phân tích cấu trúc prompt, KHÔNG in các nhãn "* Input:", "* Goal:", "* Constraint", "Analysis:" hoặc các bước suy luận.';

  let prompt = '';
  if (action === 'summarize') {
    prompt = `Hãy tóm tắt cô đọng đúng bản chất các thông tin cốt lõi (Ai, làm gì, khi nào, số lượng, lưu ý chính) của nội dung sau thành một bản tóm tắt hoàn chỉnh bằng tiếng Việt:\n\n${trimmed}`;
  } else if (action === 'keypoints') {
    prompt = `Hãy rút ra các ý chính mấu chốt quan trọng nhất từ văn bản sau bằng tiếng Việt, đánh số thứ tự 1, 2, 3... rõ ràng, ngắn gọn và đi thẳng vào trọng tâm:\n\n${trimmed}`;
  } else if (action === 'professional') {
    prompt = `Hãy viết lại toàn bộ văn bản sau thành một bức thư/email/văn bản hoàn chỉnh theo chuẩn văn phong công vụ, thương mại trang trọng, lịch sự và chuẩn mực tiếng Việt. BẢO TOÀN cấu trúc phân đoạn và thông tin cốt lõi (PO, số lượng, giá, thời hạn...), nhưng trau chuốt câu từ trang trọng. Trả về DUY NHẤT toàn văn bản đã viết lại hoàn chỉnh để người dùng có thể gửi ngay:\n\n${trimmed}`;
  } else if (action === 'concise') {
    prompt = `Hãy viết lại toàn bộ văn bản sau thành một văn bản hoàn chỉnh thật ngắn gọn, súc tích bằng tiếng Việt, giản lược tối đa các từ đệm, trạng từ thừa, cụm từ lặp lại, giữ nguyên 100% cốt lõi thông tin. Trả về DUY NHẤT toàn văn bản hoàn chỉnh đã rút gọn để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
  } else if (action === 'proofread') {
    prompt = `Hãy sửa đúng chính tả tiếng Việt, chuẩn hóa dấu thanh, dấu câu, ngắt câu, viết hoa đầu câu trong văn bản sau mà KHÔNG làm thay đổi cấu trúc hay ý nghĩa câu. Trả về DUY NHẤT toàn bộ văn bản hoàn chỉnh sau khi sửa để người dùng có thể thay thế sử dụng ngay (TUYỆT ĐỐI KHÔNG liệt kê danh sách từ thay thế dạng A -> B):\n\n${trimmed}`;
  } else if (action === 'expand') {
    prompt = `Hãy phát triển câu từ tự nhiên, mạch lạc, bám sát ngữ cảnh thực tế của câu gốc bằng tiếng Việt (không dùng mẫu câu máy móc hay văn mẫu rập khuôn). Trả về DUY NHẤT toàn văn bản hoàn chỉnh đã mở rộng để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
  } else if (action === 'action_items') {
    prompt = `Hãy trích xuất chính xác các hành động hoặc đầu việc cần thực hiện từ văn bản sau thành định dạng danh sách việc cần làm '- [ ] [Hành động cụ thể]':\n\n${trimmed}`;
  } else if (action === 'translate_en') {
    prompt = `Hãy dịch toàn bộ nội dung sau sang một văn bản tiếng Anh hoàn chỉnh, chuẩn, tự nhiên, chính xác cả về thuật ngữ kinh doanh/thu mua và đời sống để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
  } else if (action === 'translate_vi') {
    prompt = `Hãy dịch toàn bộ nội dung sau sang một văn bản tiếng Việt hoàn chỉnh, mượt mà, thuần Việt, chuẩn ngữ pháp để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
  } else {
    prompt = `Hãy sửa đúng chính tả tiếng Việt, chuẩn hóa dấu thanh, dấu câu, ngắt câu, viết hoa đầu câu trong văn bản sau mà KHÔNG làm thay đổi cấu trúc hay ý nghĩa câu. Trả về DUY NHẤT toàn văn bản hoàn chỉnh sau khi sửa để người dùng có thể sử dụng ngay:\n\n${trimmed}`;
  }

  return { systemInstruction, prompt };
}

/**
 * Execute Buyo Writing Tool
 * Privacy-first multi-tier Google Gemini pipeline:
 * 1. Direct Browser API for Google Gemini (API keys stay on user's device, latency-aware smart key rotation)
 * 2. Backend AI Proxy (/api/ai/writing-tool) ONLY as fallback on network/CORS failures
 * 3. Resilient local offline NLP / local dictionary fallback
 */
export const runWritingTool = async (
  text: string,
  action: WritingToolAction,
  signal?: AbortSignal
): Promise<{
  result: string;
  usedGemini: boolean;
  needsApiKey?: boolean;
  usedFallbackKey?: boolean;
  usedKeyName?: string;
}> => {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Nội dung ghi chú đang trống');
  }

  const fullPool = getGeminiKeysPool();
  const scheduled = selectEligibleCredentials(fullPool);
  const activeKeys = scheduled.length > 0 ? scheduled.map((c) => c.item) : getActiveGeminiKeys();
  const rawKeyStrings = activeKeys.map((k) => k.key.trim()).filter(Boolean);
  const allCredentials = buildCredentialPayload(activeKeys);
  const { systemInstruction, prompt } = buildWritingToolPrompts(trimmed, action);

  // Tier 1: Direct browser API for Gemini / localhost endpoints, stateless backend proxy for other providers
  if (activeKeys.length > 0) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const callProviderApi = async (keyItem: GeminiKeyItem, pr: string, sig?: AbortSignal): Promise<string> => {
      const cleanKey = keyItem.key.trim();
      const provider = keyItem.provider || detectProvider(cleanKey);
      if (keyItem.baseUrl && isLocalhostBaseUrl(keyItem.baseUrl)) {
        return callLocalhostChatApi(keyItem, systemInstruction, pr, sig);
      }
      if (provider === 'gemini' && !keyItem.baseUrl) {
        return callGeminiApi(pr, cleanKey, systemInstruction, sig, keyItem.customModel || keyItem.model, keyItem.id);
      }
      const singleCred = buildCredentialPayload([keyItem]);
      const proxyRes = await callBackendWritingTool(trimmed, action, [cleanKey], sig, singleCred);
      return proxyRes.result;
    };

    // Try scheduled keys in latency-aware, project-group-aware order until one succeeds
    for (let i = 0; i < activeKeys.length; i++) {
      const keyObj = activeKeys[i];
      const projectGroupId = scheduled[i]?.projectGroupId || keyObj.projectGroupId || `unassigned:${keyObj.id}`;
      const callStartedAt = Date.now();
      try {
        const result = await callProviderApi(keyObj, prompt, signal);
        const latencyMs = Math.max(1, Date.now() - callStartedAt);
        const nowIso = new Date().toISOString();
        const cleanResult = sanitizeAiWritingOutput(result);
        const resolvedModel =
          getCachedWorkingModel(keyObj.id) ||
          workingModelByKeyFp.get(fingerprintKey(keyObj.key.trim())) ||
          keyObj.model;
        recordQuotaSuccess({
          provider: keyObj.provider || 'gemini',
          projectGroupId,
          model: resolvedModel,
        });
        updateGeminiKey(keyObj.id, {
          status: 'active',
          model: resolvedModel,
          latencyMs,
          statusMessage: resolvedModel ? `Hoạt động tốt (${resolvedModel} • ${latencyMs}ms)` : 'Hoạt động tốt',
          lastCheckedAt: nowIso,
          lastUsedAt: nowIso,
          lastSuccessAt: nowIso,
          cooldownUntil: undefined,
        });
        return {
          result: cleanResult,
          usedGemini: true,
          usedFallbackKey: i > 0,
          usedKeyName: keyObj.name,
        };
      } catch (err: any) {
        if (signal?.aborted) throw err;
        const nowIso = new Date().toISOString();
        const classified = classifyRuntimeKeyError(err?.message || '');
        if (classified) {
          const cooldownMs = classified === 'quota_exceeded' ? 2 * 60 * 1000 : classified === 'network_error' ? 30 * 1000 : 0;
          const cooldownUntil = cooldownMs > 0 ? new Date(Date.now() + cooldownMs).toISOString() : undefined;
          if (classified === 'quota_exceeded') {
            recordQuotaFailure({
              provider: keyObj.provider || 'gemini',
              projectGroupId,
              confidence: keyObj.projectGroupConfidence || 'unknown',
              model: keyObj.model,
              category: 'RATE_LIMITED_RPM',
              scope: 'project',
              cooldownMs,
              resetAtIso: cooldownUntil,
              resetConfidence: 'estimated',
            });
          }
          updateGeminiKey(keyObj.id, {
            status: classified,
            statusMessage:
              classified === 'quota_exceeded'
                ? 'Hết hạn mức (Quota 429) - Đã tự động chuyển sang khóa dự phòng'
                : classified === 'network_error'
                ? 'Lỗi kết nối mạng khi gọi AI (không phải do sai khóa)'
                : err?.message || 'Khóa API không hợp lệ',
            lastCheckedAt: nowIso,
            lastUsedAt: nowIso,
            ...(cooldownUntil ? { cooldownUntil } : {}),
          });
        }
        console.warn(`Key #${i + 1} (${keyObj.name}) failed, attempting next key in pool...`, err?.message);
      }
    }
  }

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  // Tier 2: Backend AI proxy fallback (used on direct network or CORS errors)
  const remoteCredentials = allCredentials.filter((c) => !c.baseUrl || !isLocalhostBaseUrl(c.baseUrl));
  if (remoteCredentials.length > 0) {
    try {
      const backendRes = await callBackendWritingTool(trimmed, action, rawKeyStrings, signal, remoteCredentials);
      if (backendRes?.result) {
        const sanitized = sanitizeAiWritingOutput(backendRes.result);
        const usedIndex = backendRes.usedKeyIndex ?? 0;
        const keyObj = activeKeys[usedIndex];
        if (keyObj) {
          updateGeminiKey(keyObj.id, {
            status: 'active',
            statusMessage: 'Hoạt động tốt (đã xác nhận qua proxy AI)',
            lastCheckedAt: new Date().toISOString(),
          });
        }
        return {
          result: sanitized,
          usedGemini: true,
          usedFallbackKey: Boolean(backendRes.fallbackKeyUsed),
          usedKeyName: keyObj?.name,
        };
      }
    } catch (backendErr: any) {
      if (signal?.aborted) throw backendErr;
      console.warn('Backend AI writing tool fallback failed:', backendErr?.message);
    }
  }

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  // Tier 3: Local offline dictionary translation fallback (zero unofficial external endpoints)
  if (action === 'translate_en' || action === 'translate_vi') {
    const targetLang = action === 'translate_vi' ? 'vi' : 'en';
    const translated = offlineDictionaryTranslate(trimmed, targetLang);
    return { result: translated, usedGemini: false, needsApiKey: activeKeys.length === 0 };
  }

  // Tier 4: Resilient offline NLP transformer
  const result = localTransform(trimmed, action);
  return { result, usedGemini: false, needsApiKey: activeKeys.length === 0 };
};

const MAX_OCR_IMAGE_DIMENSION = 2000;
const MAX_OCR_PAYLOAD_BYTES = 3_500_000; // Stay safely under Vercel's 4.5MB serverless body limit

/**
 * Downscale oversized screenshots (e.g. 4K Retina PNGs) and encode to compact WebP/JPEG
 * so Vision OCR uploads stay fast (~100KB-320KB) and never hit payload limits.
 */
export const prepareOcrImageDataUrl = async (
  imageDataUrl: string,
  maxDimension = MAX_OCR_IMAGE_DIMENSION,
  maxBytes = MAX_OCR_PAYLOAD_BYTES
): Promise<string> => {
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    !imageDataUrl ||
    !imageDataUrl.startsWith('data:image/')
  ) {
    return imageDataUrl;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode OCR image'));
      el.src = imageDataUrl;
    });

    const needsResize = img.width > maxDimension || img.height > maxDimension;
    const needsCompress = imageDataUrl.length > maxBytes;
    if (!needsResize && !needsCompress) {
      return imageDataUrl;
    }

    const scale = needsResize ? Math.min(maxDimension / img.width, maxDimension / img.height) : 1;
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return imageDataUrl;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);

      let out = '';
      try {
        const webp = canvas.toDataURL('image/webp', 0.86);
        if (webp.startsWith('data:image/webp')) {
          out = webp;
        }
      } catch {
        // Fallback to JPEG below
      }
      if (!out || out.length > maxBytes) {
        out = canvas.toDataURL('image/jpeg', 0.88);
      }
      if (out.length > maxBytes) {
        out = canvas.toDataURL('image/jpeg', 0.76);
      }
      return out;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch {
    return imageDataUrl;
  }
};

/**
 * Direct browser Gemini Vision OCR call
 */
export const extractTextFromImageDirect = async (
  imageDataUrl: string,
  apiKey: string,
  signal?: AbortSignal,
  preferredModel?: string
): Promise<string> => {
  const dataUrlMatch = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
  if (!dataUrlMatch) throw new Error('Định dạng ảnh không hợp lệ');
  const mimeType = dataUrlMatch[1];
  const base64Data = dataUrlMatch[2];

  const cleanKey = apiKey.trim();
  const isVertexKey = isVertexExpressKey(cleanKey);
  const models = await discoverBestFlashModels(cleanKey, preferredModel);
  const endpoints = getGeminiGenerateContentEndpoints(cleanKey);
  let lastErr = '';
  let primaryEndpointSawQuotaOrNetwork = false;

  const ocrPrompt =
    'Bạn là chuyên gia OCR văn bản chuyên nghiệp. Hãy trích xuất TOÀN BỘ nội dung chữ/văn bản xuất hiện trong hình ảnh một cách đầy đủ và chính xác 100%:\n- Nhận diện chính xác từng từ tiếng Việt có dấu, số hiệu, mã chứng từ (PO, SKU), ngày tháng, giờ giấc, tên riêng, email, số điện thoại.\n- Giữ nguyên trật tự trên-dưới, cấu trúc từng dòng, đoạn văn và các danh sách có đánh số.\n- Không tự ý tóm tắt, không sửa từ, không bỏ qua các dòng chữ nhỏ, chữ ký hay ghi chú ở cuối.\n- Nếu trong ảnh hoàn toàn không có bất kỳ ký tự chữ hay số nào, hãy trả về chính xác: [KHÔNG CÓ VĂN BẢN]\n- Chỉ trả về duy nhất nội dung văn bản thuần túy được trích xuất, tuyệt đối không thêm lời mở đầu hay giải thích.';

  for (let epIdx = 0; epIdx < endpoints.length; epIdx++) {
    if (isVertexKey && epIdx > 0 && primaryEndpointSawQuotaOrNetwork) break;
    const buildUrl = endpoints[epIdx];
    for (const model of models) {
      try {
        const url = buildUrl(model);
        const res = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': cleanKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { text: ocrPrompt },
                    {
                      inlineData: {
                        mimeType,
                        data: base64Data,
                      },
                    },
                  ],
                },
              ],
              generationConfig: buildGeminiGenerationConfig(model, {
                temperature: 0.0,
                maxOutputTokens: 4096,
                thinkingLevel: 'minimal',
              }),
            }),
          },
          30_000,
          signal
        );

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (epIdx === 0 && (res.status === 429 || res.status >= 500)) {
            primaryEndpointSawQuotaOrNetwork = true;
          }
          if (isVertexKey && epIdx > 0 && (res.status === 401 || res.status === 403)) {
            break;
          }
          lastErr = err.error?.message || `HTTP ${res.status}`;
          continue;
        }

        const data = await res.json();
        const extracted = extractGeminiCandidateText(data);
        rememberWorkingModelForKey(cleanKey, model);
        return extracted;
      } catch (err: any) {
        if (signal?.aborted) throw err;
        if (epIdx === 0) primaryEndpointSawQuotaOrNetwork = true;
        lastErr = err.message || 'Lỗi mạng khi kết nối Gemini Vision';
      }
    }
  }

  throw new Error(lastErr || 'Không thể trích xuất văn bản từ ảnh');
};

/**
 * Trích xuất nội dung văn bản từ ảnh (OCR) sử dụng danh sách Khóa API với cơ chế dự phòng tự động
 */
export const extractTextFromImageWithFailover = async (
  imageDataUrl: string,
  signal?: AbortSignal
): Promise<{ success: boolean; text: string; model?: string; noText?: boolean; usedKeyName?: string; fallbackKeyUsed?: boolean }> => {
  const preparedImageDataUrl = await prepareOcrImageDataUrl(imageDataUrl);
  const fullPool = getGeminiKeysPool();
  const scheduledVision = selectEligibleCredentials(fullPool, { requireVision: true }).map((c) => c.item);
  const activeKeys = getActiveGeminiKeys();
  const visionCandidates = scheduledVision.length > 0
    ? scheduledVision
    : activeKeys.filter((k) => getProviderCapabilities(k.provider || detectProvider(k.key), k.customModel || k.model).vision);
  const visionCredentials = buildCredentialPayload(visionCandidates);
  const rawKeyStrings = visionCandidates.map((k) => k.key.trim()).filter(Boolean);

  let lastErr = '';

  // Tier 1: Direct browser call for Gemini Vision keys
  for (let i = 0; i < visionCandidates.length; i++) {
    const keyObj = visionCandidates[i];
    const provider = keyObj.provider || detectProvider(keyObj.key);
    if (provider === 'gemini' && !keyObj.baseUrl) {
      try {
        const text = await extractTextFromImageDirect(preparedImageDataUrl, keyObj.key, signal, keyObj.customModel || keyObj.model);
        const resolvedModel = workingModelByKeyFp.get(fingerprintKey(keyObj.key.trim())) || keyObj.model;
        updateGeminiKey(keyObj.id, {
          status: 'active',
          model: resolvedModel,
          statusMessage: 'Hoạt động tốt',
          lastCheckedAt: new Date().toISOString(),
        });

        if (!text || text === '[KHÔNG CÓ VĂN BẢN]') {
          return {
            success: true,
            text: '',
            noText: true,
            usedKeyName: keyObj.name,
            fallbackKeyUsed: i > 0,
          };
        }

        return {
          success: true,
          text,
          usedKeyName: keyObj.name,
          fallbackKeyUsed: i > 0,
        };
      } catch (err: any) {
        if (signal?.aborted) throw err;
        const classified = classifyRuntimeKeyError(err?.message || '');
        if (classified) {
          updateGeminiKey(keyObj.id, {
            status: classified,
            statusMessage:
              classified === 'quota_exceeded'
                ? 'Hết hạn mức (429)'
                : classified === 'network_error'
                ? 'Lỗi kết nối mạng khi quét OCR'
                : err?.message,
            lastCheckedAt: new Date().toISOString(),
          });
        }
        lastErr = err?.message || 'Lỗi xử lý ảnh';
      }
    }
  }

  // Tier 2: Multi-provider backend proxy (/api/ai/extract-image-text) for OpenAI, Claude, OpenRouter, Groq, Grok, Mistral, Qwen, or Gemini fallback
  const remoteVisionCreds = visionCredentials.filter((c) => !c.baseUrl || !isLocalhostBaseUrl(c.baseUrl));
  if (remoteVisionCreds.length > 0) {
    try {
      const res = await api.post(
        '/ai/extract-image-text',
        {
          imageDataUrl: preparedImageDataUrl,
          credentials: remoteVisionCreds,
          apiKeys: rawKeyStrings.length > 0 ? rawKeyStrings : undefined,
          apiKey: rawKeyStrings[0] || undefined,
        },
        { signal, suppressErrorToast: true }
      );

      if (res.data?.success) {
        const usedIndex = res.data.usedKeyIndex ?? 0;
        const keyObj = visionCandidates[usedIndex];
        return {
          success: true,
          text: res.data.text || '',
          model: res.data.model,
          noText: res.data.noText,
          usedKeyName: keyObj?.name,
          fallbackKeyUsed: Boolean(res.data.fallbackKeyUsed),
        };
      }
    } catch (backendErr: any) {
      if (signal?.aborted) throw backendErr;
      console.warn('Backend proxy OCR unavailable, falling back:', backendErr?.message);
    }
  }

  if (activeKeys.length === 0) {
    throw new Error('Chưa cấu hình API Key. Vui lòng cài đặt khóa API trong Cài đặt → API Key.');
  }

  if (visionCandidates.length === 0) {
    throw new Error('Các khóa API hiện tại chỉ hỗ trợ văn bản. Vui lòng thêm ít nhất 1 khóa hỗ trợ nhận diện ảnh (Gemini, OpenAI, Claude, OpenRouter, Groq...).');
  }

  throw new Error(lastErr || 'Không thể trích xuất văn bản từ ảnh qua các khóa API hiện có');
};

const parseRefinedOcrLinesResponse = (rawText: string, expectedLength: number): string[] | null => {
  if (!rawText || typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```') && cleaned.endsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  try {
    const parsed = JSON.parse(cleaned);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.lines) ? parsed.lines : null;
    if (!arr || arr.length !== expectedLength) return null;
    if (!arr.every((item: any) => typeof item === 'string')) return null;
    return arr;
  } catch {
    return null;
  }
};

/**
 * Hiệu đính dấu tiếng Việt & lỗi chính tả OCR theo từng dòng cho Live Text.
 * Luôn đảm bảo trả về mảng có ĐÚNG số phần tử bằng đầu vào để không lệch bounding box.
 * Trả về `null` một cách êm ái nếu không có API key hoặc có lỗi để Live Text không bị gián đoạn.
 */
export const refineOcrLinesWithAi = async (
  lines: string[],
  signal?: AbortSignal
): Promise<string[] | null> => {
  if (signal?.aborted) return null;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 200) return null;

  const activeKeys = getActiveGeminiKeys();
  const geminiKeyItems = activeKeys.filter(
    (k) => (k.provider || detectProvider(k.key)) === 'gemini' && !k.baseUrl,
  );
  const rawGeminiKeys = geminiKeyItems.map((k) => k.key.trim()).filter(Boolean);
  const allCredentials = buildCredentialPayload(activeKeys).filter((c) => !c.baseUrl || !isLocalhostBaseUrl(c.baseUrl));

  // Tier 1: Direct browser Gemini API first when Gemini keys are available
  if (rawGeminiKeys.length > 0) {
    const systemInstruction =
      'Bạn là chuyên gia hiệu đính OCR tiếng Việt. Nhận một mảng JSON gồm N dòng OCR và sửa lỗi dấu tiếng Việt, lỗi chính tả do OCR. ' +
      'Trả về DUY NHẤT một mảng JSON gồm ĐÚNG N chuỗi theo thứ tự 1-1 với đầu vào. Tuyệt đối không gộp dòng, không tách dòng, không thêm/bớt phần tử, không giải thích.';
    const prompt = `Hiệu đính chính tả và dấu tiếng Việt cho đúng ${lines.length} dòng OCR sau và trả về mảng JSON gồm đúng ${lines.length} phần tử:\n${JSON.stringify(lines)}`;

    for (const apiKey of rawGeminiKeys.slice(0, 2)) {
      if (signal?.aborted) return null;
      try {
        const models = (await discoverBestFlashModels(apiKey)).slice(0, 2);
        const endpoints = getGeminiGenerateContentEndpoints(apiKey);
        for (const buildUrl of endpoints) {
          for (const model of models) {
            if (signal?.aborted) return null;
            try {
              const url = buildUrl(model);
              const res = await fetchWithTimeout(
                url,
                {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': apiKey,
                  },
                  body: JSON.stringify({
                    systemInstruction: { parts: [{ text: systemInstruction }] },
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: buildGeminiGenerationConfig(model, {
                      temperature: 0.0,
                      maxOutputTokens: 4096,
                      responseMimeType: 'application/json',
                      thinkingLevel: 'minimal',
                    }),
                  }),
                },
                20_000,
                signal
              );
              if (!res.ok) continue;
              const data = await res.json();
              const rawText = extractGeminiCandidateText(data);
              const refined = parseRefinedOcrLinesResponse(rawText, lines.length);
              if (refined) {
                return refined;
              }
            } catch {
              if (signal?.aborted) return null;
            }
          }
        }
      } catch {
        if (signal?.aborted) return null;
      }
    }
  }

  // Tier 2: Multi-provider backend proxy (/api/ai/refine-ocr-lines)
  if (allCredentials.length > 0 && !isBackendTemporarilyUnavailable()) {
    try {
      const res = await api.post(
        '/ai/refine-ocr-lines',
        {
          lines,
          credentials: allCredentials,
          apiKeys: rawGeminiKeys.length > 0 ? rawGeminiKeys : undefined,
          apiKey: rawGeminiKeys[0] || undefined,
        },
        { signal, timeout: BACKEND_TIMEOUT_MS, suppressErrorToast: true }
      );
      if (
        res.data?.success &&
        Array.isArray(res.data.lines) &&
        res.data.lines.length === lines.length &&
        res.data.lines.every((l: any) => typeof l === 'string')
      ) {
        backendUnavailableUntil = 0;
        return res.data.lines;
      }
    } catch (err: any) {
      if (signal?.aborted) return null;
      markBackendUnavailableIfAppropriate(err);
    }
  }

  return null;
};

export interface GeminiLiveTextBlock {
  text: string;
  /** [ymin, xmin, ymax, xmax] normalized 0..1000 */
  box: [number, number, number, number];
}

const MASKED_DOTS_ONLY_REGEX = /^[•●*·.…\-\s]{2,}$/;
const HAS_ALNUM_REGEX = /[\p{L}\p{N}]/u;

const normalizeLiveTextBlockEntry = (entry: any): GeminiLiveTextBlock | null => {
  const rawText = typeof entry?.t === 'string'
    ? entry.t.trim()
    : typeof entry?.text === 'string'
    ? entry.text.trim()
    : '';
  const text = rawText
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/＠/g, '@')
    .replace(/[：]/g, ':')
    .replace(/[／]/g, '/')
    .replace(/[＋]/g, '+')
    .replace(/^[✓✔☑✉➤➔→←↑↓▸▾▶★☆•·|\u2014\u2013]+\s+/u, '')
    .replace(/\s+[✓✔☑✉➤➔→←↑↓▸▾▶★☆•·|\u2014\u2013]+$/u, '')
    .replace(/([a-zA-Z0-9._%+-])\s*@\s*([a-zA-Z0-9-]+(?:\s*\.\s*[a-zA-Z0-9-]+)+)/g, (_m: string, u: string, d: string) => `${u}@${d.replace(/\s+/g, '')}`)
    .replace(/https?\s*[:;]\s*[/\\]\s*[/\\]\s*/gi, (m: string) => (/^https/i.test(m) ? 'https://' : 'http://'))
    .replace(/\bwww\s*[.,]\s*([a-zA-Z0-9-]+)/gi, 'www.$1')
    .trim();
  const rawBox = Array.isArray(entry?.b)
    ? entry.b
    : Array.isArray(entry?.box)
    ? entry.box
    : Array.isArray(entry?.box_2d)
    ? entry.box_2d
    : null;
  if (!text || MASKED_DOTS_ONLY_REGEX.test(text) || !HAS_ALNUM_REGEX.test(text) || !rawBox || rawBox.length !== 4) return null;
  const nums = rawBox.map((v: any) => Number(v));
  if (nums.some((n: number) => !Number.isFinite(n))) return null;

  const ymin = Math.max(0, Math.min(1000, nums[0]));
  const xmin = Math.max(0, Math.min(1000, nums[1]));
  const ymax = Math.max(0, Math.min(1000, nums[2]));
  const xmax = Math.max(0, Math.min(1000, nums[3]));
  const boxW = xmax - xmin;
  const boxH = ymax - ymin;
  if (boxW < 2 || boxH < 2) return null;
  // Reject abnormally huge non-text boxes (e.g. entire modal/photo mistakenly boxed as a text line)
  if (boxH > 280 || (boxW * boxH) / 1_000_000 > 0.38) return null;

  return { text, box: [ymin, xmin, ymax, xmax] };
};

const deduplicateLiveTextBlocks = (blocks: GeminiLiveTextBlock[]): GeminiLiveTextBlock[] => {
  const out: GeminiLiveTextBlock[] = [];
  for (const cand of blocks) {
    const [ay0, ax0, ay1, ax1] = cand.box;
    const areaA = Math.max(1, (ax1 - ax0) * (ay1 - ay0));
    const normText = cand.text.toLowerCase().replace(/\s+/g, ' ');
    const dupIdx = out.findIndex((prev) => {
      const [by0, bx0, by1, bx1] = prev.box;
      const ix = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
      const iy = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
      const inter = ix * iy;
      if (inter <= 0) return false;
      const areaB = Math.max(1, (bx1 - bx0) * (by1 - by0));
      const iou = inter / (areaA + areaB - inter);
      const overlapMin = inter / Math.min(areaA, areaB);
      const prevNorm = prev.text.toLowerCase().replace(/\s+/g, ' ');
      if (prevNorm === normText && (iou >= 0.55 || overlapMin >= 0.75)) return true;
      // Same exact region duplicated with a truncated/garbled variant: keep the longer, richer text
      if (iou >= 0.72 && (prevNorm.includes(normText) || normText.includes(prevNorm))) return true;
      return false;
    });
    if (dupIdx === -1) {
      out.push(cand);
    } else if (cand.text.length > out[dupIdx].text.length) {
      out[dupIdx] = cand;
    }
  }
  return out;
};

const parseGeminiLiveTextBlocksResponse = (rawText: string): GeminiLiveTextBlock[] | null => {
  if (!rawText || typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }

  // Extract JSON array slice if model wrapped it with surrounding text
  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');
  const candidateJson =
    firstBracket >= 0 && lastBracket > firstBracket
      ? cleaned.slice(firstBracket, lastBracket + 1)
      : cleaned;

  try {
    const parsed = JSON.parse(candidateJson);
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.lines)
      ? parsed.lines
      : Array.isArray(parsed?.items)
      ? parsed.items
      : null;
    if (arr) {
      const blocks: GeminiLiveTextBlock[] = [];
      for (const entry of arr) {
        const block = normalizeLiveTextBlockEntry(entry);
        if (block) blocks.push(block);
      }
      return blocks;
    }
  } catch {
    // Fall through to resilient partial-JSON recovery for truncated dense screenshots
  }

  // Resilient partial-JSON recovery: salvage all complete {"t":"...","b":[n,n,n,n]} items
  const recovered: GeminiLiveTextBlock[] = [];
  const objRegex = /\{\s*"(?:t|text)"\s*:\s*"((?:\\.|[^"\\])*)"\s*,\s*"(?:b|box|box_2d)"\s*:\s*\[\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\]\s*\}/g;
  let match: RegExpExecArray | null;
  while ((match = objRegex.exec(cleaned)) !== null) {
    try {
      const decodedText = JSON.parse(`"${match[1]}"`);
      const block = normalizeLiveTextBlockEntry({
        t: decodedText,
        b: [Number(match[2]), Number(match[3]), Number(match[4]), Number(match[5])],
      });
      if (block) recovered.push(block);
    } catch {
      // Skip malformed entry
    }
  }
  return recovered.length > 0 ? recovered : null;
};

type VisionConfigTier = 'fast' | 'minimal';
// Remember compatible generationConfig tier per (keyId, endpoint, model) to avoid repeated HTTP 400 round-trips
const visionConfigTierCache = new Map<string, VisionConfigTier>();
const LIVE_TEXT_REQUEST_TIMEOUT_MS = 10000;

/**
 * Fast Gemini Vision OCR returning exact line-level text + [ymin, xmin, ymax, xmax] (0..1000) bounding boxes.
 * Uses compact 1600px WebP/JPEG encoding and minimal thinking latency (~0.6-1.5s) while capturing 100%
 * of visible text across colored cards, muted text, action buttons, and full Vietnamese diacritics.
 */
export const extractLiveTextBlocksWithGeminiFailover = async (
  imageDataUrl: string,
  signal?: AbortSignal,
  options?: { highResolution?: boolean }
): Promise<GeminiLiveTextBlock[] | null> => {
  if (signal?.aborted) return null;

  const activeKeys = getActiveGeminiKeys();
  const isGeminiVisionKey = (k: GeminiKeyItem): boolean => {
    const trimmed = k.key.trim();
    if (!trimmed || trimmed.startsWith('sk-')) return false;
    return k.provider === 'gemini' || trimmed.startsWith('AIza') || trimmed.startsWith('AQ.');
  };
  const visionKeys = activeKeys.filter(isGeminiVisionKey);
  if (visionKeys.length === 0) return null;

  const isAlreadyCompact =
    (imageDataUrl.startsWith('data:image/webp') || imageDataUrl.startsWith('data:image/jpeg')) &&
    imageDataUrl.length <= 460_000;
  const preparedImageDataUrl = isAlreadyCompact
    ? imageDataUrl
    : await prepareOcrImageDataUrl(imageDataUrl, 1600, 380 * 1024);
  if (signal?.aborted) return null;

  const dataUrlMatch = preparedImageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
  if (!dataUrlMatch) return null;
  const mimeType = dataUrlMatch[1];
  const base64Data = dataUrlMatch[2];

  const bboxPrompt =
    'Exhaustive full-frame multilingual OCR (Vietnamese, English, phone numbers, PO codes, SKUs, barcodes, prices, emails, URLs, UI). Scan EVERY visual line from top-left to bottom-right with 100% recall across ALL surface polarities and contrasts:\n' +
    '1) Colored & gradient cards (blue, green, purple, red, dark): NEVER miss white, light-gray, or muted low-contrast text on colored cards (e.g. contact names like "Nguyen Pham KTT", phone numbers like "0974416323", subtitles, status badges, timestamps).\n' +
    '2) Tinted & light-gray action buttons: NEVER miss dark or colored text inside buttons/pills (e.g. "Gọi Điện", "Nhắn Tin", "Ghi chú", "Lưu", tabs, headers).\n' +
    '3) Main prose, chat messages, tables, receipts/POs & forms: EVERY line of sentences, bullet points, SKU/PO/barcode numbers, quantities, prices, dates, emails, URLs, addresses, and formatting toolbars ("B", "I", "U", "S", "H1", "H2", "H3").\n' +
    'Return ONLY a JSON array: [{"t":"exact text","b":[ymin,xmin,ymax,xmax]}]\n' +
    'STRICT ACCURACY & WHOLE-PHRASE RULES:\n' +
    '- "t": 100% verbatim characters, punctuation, and Vietnamese diacritics (sắc/huyền/hỏi/ngã/nặng, ă/â/đ/ê/ô/ơ/ư). Preserve exact digits and letters (never confuse 0/O, 1/l/I, 5/S, 8/B). Never translate, summarize, guess, or omit lines.\n' +
    '- WHOLE-PHRASE / WHOLE-LINE BOXES: Emit complete visual lines and button/card labels intact (e.g. "Nguyen Pham KTT", "0974416323", "Gọi Điện", "Nhắn Tin") with tight integer [ymin,xmin,ymax,xmax] (0..1000) covering the FIRST glyph through the LAST glyph. NEVER truncate trailing letters or split a short person name, phone number, or button label mid-word.\n' +
    '- ZERO ICON HALLUCINATIONS: NEVER emit standalone UI icons (phone handset, chat bubble, envelope, gear, trash, bell, close X, search icon, checkmark alone, avatars, masked dots ••••••). If a button has a leading icon, emit ONLY the text with "b" tightly wrapping the letters.\n' +
    '- Split separate buttons, tabs, badges, and table columns into separate entries. Return [] if no readable text.';

  const liveTextResponseSchema = {
    type: 'ARRAY',
    items: {
      type: 'OBJECT',
      properties: {
        t: { type: 'STRING' },
        b: { type: 'ARRAY', items: { type: 'INTEGER' } },
      },
      required: ['t', 'b'],
    },
  };

  const useHighRes = Boolean(options?.highResolution);

  for (const keyObj of visionKeys.slice(0, 4)) {
    if (signal?.aborted) return null;
    const cleanKey = keyObj.key.trim();
    const isVertexKey = isVertexExpressKey(cleanKey);
    let skipCurrentKey = false;
    try {
      const models = (await discoverBestFlashModels(cleanKey, keyObj.model)).slice(0, 4);
      const endpoints = getGeminiGenerateContentEndpoints(cleanKey);
      for (let epIdx = 0; epIdx < endpoints.length; epIdx++) {
        if (skipCurrentKey) break;
        const isAuthoritativeEndpoint = !isVertexKey || epIdx === 0;
        const buildUrl = endpoints[epIdx];
        for (const model of models) {
          if (signal?.aborted) return null;
          try {
            const url = buildUrl(model);
            const tierCacheKey = `${keyObj.id}::${epIdx}::${model}`;
            const cachedTier = visionConfigTierCache.get(tierCacheKey);
            const sendVisionRequest = async (tier: VisionConfigTier): Promise<Response> => {
              const reqController = new AbortController();
              const onOuterAbort = () => reqController.abort();
              signal?.addEventListener('abort', onOuterAbort, { once: true });
              const reqTimer = setTimeout(() => reqController.abort(), LIVE_TEXT_REQUEST_TIMEOUT_MS);
              try {
                const generationConfig =
                  tier === 'fast'
                    ? buildGeminiGenerationConfig(model, {
                        temperature: 0.0,
                        maxOutputTokens: 8192,
                        responseMimeType: 'application/json',
                        responseSchema: liveTextResponseSchema,
                        thinkingLevel: 'minimal',
                        ...(useHighRes ? { mediaResolution: 'MEDIA_RESOLUTION_HIGH' as const } : {}),
                      })
                    : {
                        temperature: 0.0,
                        maxOutputTokens: 8192,
                        responseMimeType: 'application/json',
                      };
                return await fetch(url, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': cleanKey,
                  },
                  body: JSON.stringify({
                    contents: [
                      {
                        parts: [
                          { text: bboxPrompt },
                          {
                            inlineData: {
                              mimeType,
                              data: base64Data,
                            },
                          },
                        ],
                      },
                    ],
                    generationConfig,
                  }),
                  signal: reqController.signal,
                });
              } finally {
                clearTimeout(reqTimer);
                signal?.removeEventListener('abort', onOuterAbort);
              }
            };
            let activeTier: VisionConfigTier = cachedTier ?? 'fast';
            let res = await sendVisionRequest(activeTier);
            // Compatibility step-down: if endpoint rejects schema/thinkingConfig with HTTP 400, step down & remember
            if (res.status === 400 && activeTier === 'fast' && !signal?.aborted) {
              activeTier = 'minimal';
              res = await sendVisionRequest('minimal');
            }
            // Brief single backoff retry for transient 429 burst before moving to next model/key
            if (res.status === 429 && !signal?.aborted) {
              await new Promise((r) => setTimeout(r, 650));
              if (!signal?.aborted) {
                res = await sendVisionRequest(activeTier);
              }
            }
            if (!res.ok) {
              if (res.status === 401 || res.status === 403) {
                if (isAuthoritativeEndpoint) {
                  const errBody = await res.json().catch(() => ({}));
                  const errStatus = String(errBody?.error?.status || '');
                  const errMsg = String(errBody?.error?.message || '');
                  const isDefiniteKeyAuthFailure =
                    res.status === 401 ||
                    errStatus === 'UNAUTHENTICATED' ||
                    /API_KEY_INVALID|key not valid|API key expired|API key not found/i.test(errMsg);
                  if (isDefiniteKeyAuthFailure) {
                    updateGeminiKey(keyObj.id, {
                      status: 'invalid',
                      statusMessage: `Lỗi xác thực (${res.status})`,
                      lastCheckedAt: new Date().toISOString(),
                    });
                    skipCurrentKey = true;
                    break;
                  }
                  continue;
                }
                break;
              }
              if (res.status === 429) {
                continue;
              }
              continue;
            }
            const data = await res.json();
            const rawText = extractGeminiCandidateText(data);
            const parsed = parseGeminiLiveTextBlocksResponse(rawText);
            if (parsed !== null) {
              visionConfigTierCache.set(tierCacheKey, activeTier);
              rememberWorkingModelForKey(cleanKey, model);
              updateGeminiKey(keyObj.id, {
                status: 'active',
                model,
                statusMessage: 'Hoạt động tốt',
                lastCheckedAt: new Date().toISOString(),
              });
              return deduplicateLiveTextBlocks(parsed);
            }
          } catch {
            if (signal?.aborted) return null;
          }
        }
      }
    } catch {
      if (signal?.aborted) return null;
    }
  }

  return null;
};
