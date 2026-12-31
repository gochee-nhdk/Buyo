const crypto = require('crypto');
const { z } = require('zod');
const { sendError, parseZodError, checkRateLimit, sanitizeHeaderValue } = require('../lib/http');
const {
  SYSTEM_INSTRUCTION,
  buildWritingPrompt,
  OCR_REFINE_SYSTEM_INSTRUCTION,
  buildOcrRefinePrompt,
} = require('../lib/writingPrompts');
const {
  isValidProviderId,
  getProviderConfig,
  classifyKeyPrefix,
  validateCustomBaseUrl,
  resolveAllowlistedCustomBaseUrl,
  redactAllProviderSecrets,
} = require('../lib/aiProviders');
const {
  discoverApiKeyOnServer,
  verifyNonGeminiKey,
  invokeProviderText,
  invokeProviderVision,
  invokeProviderAudio,
} = require('../lib/aiProtocolClient');

const EPHEMERAL_CACHE_SALT = crypto.randomBytes(32);
const CACHE_KEY_INFO = Buffer.from('buyo-ai-cache-v1', 'utf8');

function deriveCacheKey(value) {
  const normalized = String(value || '').trim();
  return Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(normalized, 'utf8'), EPHEMERAL_CACHE_SALT, CACHE_KEY_INFO, 32)
  ).toString('hex');
}

function isSafeApiKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.includes('••••') && !/[\s\x00-\x1f\x7f]/.test(trimmed);
}

function redactSecrets(text) {
  return redactAllProviderSecrets(text);
}

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/heic',
  'image/heif',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
  'audio/x-m4a',
  'audio/m4a',
]);

function parseSafeImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const marker = ';base64,';
  const markerIdx = dataUrl.indexOf(marker);
  if (markerIdx === -1 || markerIdx > 64) return null;
  const mimeType = dataUrl.slice(5, markerIdx).toLowerCase().trim();
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) return null;
  const base64Data = dataUrl.slice(markerIdx + marker.length).trim();
  if (!base64Data || !/^[A-Za-z0-9+/=\s]+$/.test(base64Data.slice(0, 256))) return null;
  return { mimeType, base64Data };
}

function parseSafeAudioDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const marker = ';base64,';
  const markerIdx = dataUrl.indexOf(marker);
  if (markerIdx === -1 || markerIdx > 96) return null;
  const rawMime = dataUrl.slice(5, markerIdx).toLowerCase().trim();
  const semiIdx = rawMime.indexOf(';');
  const mimeType = (semiIdx === -1 ? rawMime : rawMime.slice(0, semiIdx)).trim();
  if (!ALLOWED_AUDIO_MIMES.has(mimeType)) return null;
  const base64Data = dataUrl.slice(markerIdx + marker.length).trim();
  if (!base64Data || !/^[A-Za-z0-9+/=\s]+$/.test(base64Data.slice(0, 256))) return null;
  return { mimeType, base64Data };
}

function getGeminiGenerateContentEndpoints(apiKey) {
  if (isVertexExpressKey(apiKey)) {
    return [
      (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
      (m) => `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
    ];
  }
  return [
    (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
  ];
}

function isVertexExpressKey(apiKey) {
  return typeof apiKey === 'string' && apiKey.trim().startsWith('AQ.');
}

const serverModelCache = new Map();
const workingModelCache = new Map();
const MAX_MODEL_CACHE_SIZE = 100;
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
const PER_ATTEMPT_TIMEOUT_MS = 12000;
const OVERALL_TIME_BUDGET_MS = 20000;
// Audio can contain several minutes of speech. Stay below Vercel's 30s function cap.
const AUDIO_TOTAL_BUDGET_MS = 25000;
const AUDIO_ATTEMPT_TIMEOUT_MS = 22000;
const MAX_AI_ATTEMPTS = 3;
const SAFE_MODEL_NAME_RE = /^[a-zA-Z0-9._-]{1,120}$/;

const conversationInteractionsCache = new Map();
const MAX_INTERACTIONS_CACHE_SIZE = 200;
const INTERACTIONS_TTL_MS = 6 * 60 * 60 * 1000;

const FALLBACK_STABLE_FLASH_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
];

const EXCLUDED_GEMINI_MODEL_TOKENS = [
  'preview',
  'exp',
  'thinking',
  'pro',
  'tts',
  'image',
  'live',
  'embedding',
  'robotics',
  'computer-use',
  'argon',
  'neon',
  'carbon',
];

const credentialItemSchema = z.object({
  key: z.string().trim().min(1).max(500),
  provider: z.string().trim().max(50).optional(),
  model: z.string().trim().max(160).optional(),
  baseUrl: z.string().trim().max(512).optional(),
});

const discoverKeySchema = z.object({
  apiKey: z.string().trim().min(1, 'Vui lòng cung cấp API Key').max(500),
  provider: z.string().trim().max(50).optional(),
  baseUrl: z.string().trim().max(512).optional(),
});

const verifyKeySchema = z.object({
  apiKey: z.string().trim().max(500).optional(),
  provider: z.string().trim().max(50).optional(),
  model: z.string().trim().max(160).optional(),
  baseUrl: z.string().trim().max(512).optional(),
});

const writingToolSchema = z.object({
  text: z.string().min(1, 'Nội dung văn bản không được để trống').max(100000),
  action: z.string().trim().max(80).optional(),
  credentials: z.array(credentialItemSchema).max(20).optional(),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

const refineOcrLinesSchema = z.object({
  lines: z
    .array(z.string().max(2000))
    .min(1, 'Danh sách dòng OCR không được để trống')
    .max(200, 'Tối đa 200 dòng mỗi lần hiệu đính'),
  credentials: z.array(credentialItemSchema).max(20).optional(),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

const extractImageTextSchema = z.object({
  imageDataUrl: z.string().min(20, 'Dữ liệu ảnh không hợp lệ').max(4 * 1024 * 1024),
  credentials: z.array(credentialItemSchema).max(20).optional(),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

const transcribeAudioSchema = z.object({
  audioDataUrl: z.string().min(24, 'Dữ liệu âm thanh không hợp lệ').max(8 * 1024 * 1024),
  language: z.string().trim().max(20).optional(),
  credentials: z.array(credentialItemSchema).max(20).optional(),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

const chatSchema = z.object({
  message: z.string().min(1, 'Tin nhắn không được để trống').max(50000),
  conversationId: z.string().max(120).optional(),
  previousInteractionId: z.string().max(200).optional(),
  credentials: z.array(credentialItemSchema).max(20).optional(),
  apiKeys: z.array(z.string().max(500)).max(20).optional(),
  apiKey: z.string().max(500).optional(),
});

function setBoundedCache(map, key, value) {
  if (map.size >= MAX_MODEL_CACHE_SIZE && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }
  map.set(key, value);
}

function getCachedWorkingModel(apiKey) {
  const cacheKey = deriveCacheKey(apiKey.trim());
  const entry = workingModelCache.get(cacheKey);
  if (entry && Date.now() - entry.timestamp < MODEL_CACHE_TTL_MS && isStableFlashGeminiModel(entry.model)) {
    return entry.model;
  }
  return null;
}

function setCachedWorkingModel(apiKey, model) {
  if (!apiKey || !isStableFlashGeminiModel(model)) return;
  const cacheKey = deriveCacheKey(apiKey.trim());
  setBoundedCache(workingModelCache, cacheKey, { model, timestamp: Date.now() });
}

function isStableFlashGeminiModel(name) {
  if (!name || typeof name !== 'string') return false;
  const clean = name.trim();
  if (!SAFE_MODEL_NAME_RE.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (!lower.startsWith('gemini-')) return false;
  for (const token of EXCLUDED_GEMINI_MODEL_TOKENS) {
    if (lower.includes(token)) return false;
  }
  if (/^gemini-helium(?:-|$)/.test(lower)) return true;
  if (/^gemini-(?:3\.5|3\.7)-flash(?:-|$)/.test(lower) && !lower.includes('lite')) return false;
  const verMatch = lower.match(/^gemini-(\d+(?:\.\d+)?)-/);
  if (!verMatch || parseFloat(verMatch[1]) < 3.1) return false;
  const isGen4Fast = /^gemini-4(?:\.\d+)?-hydrogen(?:-|$)/.test(lower);
  return isGen4Fast || lower.includes('flash');
}

function sortGeminiModelsNewestFirst(models) {
  const stable = Array.from(new Set((models || []).filter(isStableFlashGeminiModel)));
  const getTierScore = (name) => {
    const lower = (name || '').toLowerCase();
    if (/^gemini-helium(?:-|$)/.test(lower)) return 90;
    const match = lower.match(/^gemini-(\d+(?:\.\d+)?)-/);
    const ver = match ? parseFloat(match[1]) : 0;
    if (ver >= 5) return 100 + ver;
    if (ver >= 3.5 && lower.includes('lite')) return 80 + ver;
    if (ver >= 4) return 70 + ver;
    return 50 + ver;
  };
  return stable.sort((a, b) => {
    const scoreDiff = getTierScore(b) - getTierScore(a);
    if (scoreDiff !== 0) return scoreDiff;

    const aIsLite = (a || '').toLowerCase().includes('lite') ? 0 : 1;
    const bIsLite = (b || '').toLowerCase().includes('lite') ? 0 : 1;
    if (aIsLite !== bIsLite) return aIsLite - bIsLite;

    const aIsCanonical = /^gemini-(?:helium|\d+(?:\.\d+)?-(?:hydrogen|flash(?:-lite)?))$/i.test(a) ? 0 : 1;
    const bIsCanonical = /^gemini-(?:helium|\d+(?:\.\d+)?-(?:hydrogen|flash(?:-lite)?))$/i.test(b) ? 0 : 1;
    if (aIsCanonical !== bIsCanonical) return aIsCanonical - bIsCanonical;

    return (a || '').localeCompare(b || '');
  });
}

function buildGeminiGenerationConfig(model, options = {}) {
  const { temperature = 0.2, maxOutputTokens = 2048, responseMimeType, thinkingLevel = 'low' } = options;
  const lower = (model || '').toLowerCase();
  const supportsThinkingLevel =
    /^gemini-helium(?:-|$)/.test(lower) ||
    /^gemini-(?:[4-9]|\d{2,}|3\.5)(?:\.\d+)?-/.test(lower);
  const supportsMinimalThinking =
    /^gemini-helium(?:-|$)/.test(lower) ||
    /^gemini-3\.5-flash-lite(?:-|$)/.test(lower) ||
    /^gemini-4(?:\.\d+)?-flash-lite(?:-|$)/.test(lower) ||
    /^gemini-(?:[5-9]|\d{2,})(?:\.\d+)?-/.test(lower);
  const is25 = /^gemini-2\.5/i.test(lower);
  if (supportsThinkingLevel) {
    const effectiveTokens =
      maxOutputTokens && maxOutputTokens <= 16
        ? maxOutputTokens
        : Math.max(maxOutputTokens || 2048, 4096);
    const effectiveThinkingLevel =
      thinkingLevel === 'minimal' && !supportsMinimalThinking ? 'low' : thinkingLevel;
    return {
      maxOutputTokens: effectiveTokens,
      ...(responseMimeType ? { responseMimeType } : {}),
      thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
    };
  }
  return {
    temperature,
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(responseMimeType ? { responseMimeType } : {}),
    ...(is25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
  };
}

function extractGeminiText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => p && !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
}

// Only explicit upstream rejection responses can be retried safely. Lost
// responses, timeouts, 5xx and malformed successful output may already be billed.
function isConfirmedAiRejection(status) {
  return [400, 401, 402, 403, 404, 422, 429].includes(status);
}
function sendUncertainAiFailure(res) {
  return sendAiFailure(res, 'OUTCOME_UNCERTAIN', 'Chưa thể xác nhận kết quả AI. Nhà cung cấp có thể đã xử lý và tính hạn mức; không tự động gửi lại.');
}

function sendAudioUncertainFailure(res, upstreamStatus, err) {
  const timeout = upstreamStatus === 504 || err?.name === 'TimeoutError' || err?.name === 'AbortError';
  const errorCategory = timeout ? 'TIMEOUT' : [502, 503].includes(upstreamStatus) ? 'UPSTREAM_OVERLOAD' : 'UPSTREAM_ERROR';
  const reason = timeout ? 'Nhà cung cấp giọng nói phản hồi quá lâu.' :
    errorCategory === 'UPSTREAM_OVERLOAD' ? 'Nhà cung cấp giọng nói đang quá tải.' : 'Chưa xác nhận được phản hồi chuyển giọng nói.';
  return sendAiFailure(res, 'OUTCOME_UNCERTAIN', reason + ' Yêu cầu có thể đã được tính hạn mức; Buyo không tự động gửi lại.', { errorCategory });
}

function classifyAiError(status, message, err) {
  const msg = String(message || err?.message || '');
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || status === 504 || /timeout|timed out|aborted/i.test(msg)) {
    return 'TIMEOUT';
  }
  if (status === 402 || status === 429 || /429|quota|rate.?limit|resource_exhausted|exhausted/i.test(msg)) {
    return 'QUOTA';
  }
  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|key not valid|PERMISSION_DENIED|invalid.?api.?key|unauthorized/i.test(msg)
  ) {
    return 'INVALID_KEY';
  }
  return 'UPSTREAM_ERROR';
}

function classifyDetailedErrorCategory(status, message, err) {
  const msg = String(message || err?.message || '');
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || status === 504 || /timeout|timed out|aborted/i.test(msg)) {
    return 'TIMEOUT';
  }
  if (status === 503 || status === 502) return 'UPSTREAM_OVERLOAD';
  if (/billing|payment.?required/i.test(msg)) return 'BILLING_REQUIRED';
  if (/spend.?limit|budget.?exceeded/i.test(msg)) return 'SPEND_LIMIT_EXCEEDED';
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg)) {
    if (/per.?day|daily|rpd|requestsperday/i.test(msg)) return 'DAILY_QUOTA_EXHAUSTED';
    if (/tokens?.?per.?minute|tpm|tokensperminute/i.test(msg)) return 'RATE_LIMITED_TPM';
    if (/requests?.?per.?minute|rpm|requestsperminute/i.test(msg)) return 'RATE_LIMITED_RPM';
    return 'PROJECT_QUOTA_EXHAUSTED';
  }
  if (status === 404 || /NOT_FOUND/i.test(msg)) return 'MODEL_UNAVAILABLE';
  if (status === 403 || /PERMISSION_DENIED/i.test(msg)) return 'PERMISSION_DENIED';
  if (status === 401 || /API_KEY_INVALID|key not valid|UNAUTHENTICATED/i.test(msg)) return 'INVALID_KEY';
  return 'UPSTREAM_ERROR';
}

function sendAiFailure(res, errorCode, message, extra = {}) {
  const statusMap = {
    NO_KEY: 400,
    INVALID_KEY: 401,
    QUOTA: 429,
    TIMEOUT: 504,
    OUTCOME_UNCERTAIN: 503,
  };
  const status = statusMap[errorCode] || 500;
  return res.status(status).json({
    success: false,
    error: 'AIProcessingError',
    errorCode: errorCode || 'UPSTREAM_ERROR',
    errorCategory: extra.errorCategory || classifyDetailedErrorCategory(status, message),
    ...(errorCode === 'NO_KEY' ? { needsApiKey: true } : {}),
    message: redactSecrets(message || 'Lỗi xử lý AI'),
  });
}

async function discoverBestGeminiModels(apiKey, timeoutMs = 6000) {
  if (!apiKey || apiKey.includes('••••')) {
    return [...FALLBACK_STABLE_FLASH_MODELS];
  }
  const cleanKey = apiKey.trim();
  const workingModel = getCachedWorkingModel(cleanKey);
  if (isVertexExpressKey(cleanKey)) {
    const fallback = [...FALLBACK_STABLE_FLASH_MODELS];
    return workingModel
      ? [workingModel, ...fallback.filter((m) => m !== workingModel)]
      : fallback;
  }
  const cacheKey = deriveCacheKey(cleanKey);

  const cached = serverModelCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < MODEL_CACHE_TTL_MS && cached.models.length > 0) {
    return workingModel
      ? [workingModel, ...cached.models.filter((m) => m !== workingModel)]
      : cached.models;
  }

  const foundModels = new Set();
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      signal: AbortSignal.timeout(Math.max(1, Math.min(6000, timeoutMs))),
    });
    if (res.ok) {
      const data = await res.json();
      const models = (data.models || [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter(isStableFlashGeminiModel);
      for (const m of models) foundModels.add(m);
    }
  } catch (_) {}

  const finalModels =
    foundModels.size > 0
      ? sortGeminiModelsNewestFirst(Array.from(foundModels))
      : [...FALLBACK_STABLE_FLASH_MODELS];

  setBoundedCache(serverModelCache, cacheKey, { models: finalModels, timestamp: Date.now() });
  return workingModel
    ? [workingModel, ...finalModels.filter((m) => m !== workingModel)]
    : finalModels;
}

function parseRefinedOcrJson(rawText, expectedLength) {
  if (!rawText || typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```') && cleaned.endsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  try {
    const parsed = JSON.parse(cleaned);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.lines) ? parsed.lines : null;
    if (!arr || arr.length !== expectedLength) return null;
    if (!arr.every((item) => typeof item === 'string')) return null;
    return arr;
  } catch (_) {
    return null;
  }
}

function resolveCandidateCredentials(_req, { credentials, apiKeys, apiKey }) {
  const out = [];
  const seen = new Set();
  if (Array.isArray(credentials)) {
    for (const item of credentials) {
      if (!item || !isSafeApiKey(item.key)) continue;
      const cleanKey = item.key.trim();
      const explicitProvider = isValidProviderId(item.provider) ? item.provider : null;
      const classified = classifyKeyPrefix(cleanKey);
      if (!explicitProvider && !item.baseUrl && classified.confidence !== 'exact') continue;
      const detected = explicitProvider || (item.baseUrl ? 'custom' : classified.provider);
      if (!detected || seen.has(cleanKey)) continue;
      seen.add(cleanKey);
      out.push({
        key: cleanKey,
        provider: detected,
        model: item.model ? String(item.model).trim() : undefined,
        baseUrl: item.baseUrl ? String(item.baseUrl).trim() : undefined,
      });
    }
  }
  const raw = [...(Array.isArray(apiKeys) ? apiKeys : []), apiKey];
  for (const k of raw) {
    if (!isSafeApiKey(k)) continue;
    const cleanKey = k.trim();
    // Legacy aliases cannot override a structured credential's explicit provider.
    const classified = classifyKeyPrefix(cleanKey);
    if (seen.has(cleanKey) || classified.confidence !== 'exact' || !classified.provider) continue;
    seen.add(cleanKey);
    out.push({ key: cleanKey, provider: classified.provider });
  }
  return out;
}

const AUDIO_EXT_MAP = {
  'audio/webm': 'webm',
  'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
};

const VIETNAMESE_AUDIO_DOMAIN_PROMPT =
  'PO, SKU, DC01, FM01, VND, Excel, Zalo, dấu thanh chuẩn tiếng Việt.';

function buildAudioTranscriptionInstruction(language = 'vi-VN') {
  const langHint =
    language === 'auto'
      ? 'Tự động nhận diện chính xác ngôn ngữ người nói (hỗ trợ đa ngôn ngữ và nói xen kẽ Việt-Anh tự nhiên).'
      : `Ngôn ngữ chính: ${language} (ưu tiên chuẩn dấu thanh tiếng Việt và nhận diện tự nhiên khi người nói xen kẽ thuật ngữ tiếng Anh).`;
  return (
    `Chuyển đổi đoạn âm thanh sau thành văn bản sạch, chuẩn chính tả, chuẩn dấu thanh tiếng Việt và dấu câu tự nhiên. ${langHint} ` +
    'Giữ nguyên chuẩn xác các mã nghiệp vụ và số liệu nếu xuất hiện (PO, SKU, DC01, FM01, VND, Excel, Zalo, số điện thoại, ngày tháng). ' +
    'Nếu đoạn âm thanh chỉ có tiếng ồn hoặc không có giọng nói, trả về chuỗi rỗng. Không bịa thêm nội dung, không giải thích, không bọc markdown, chỉ trả về duy nhất đoạn văn bản đã chuyển.'
  );
}

async function transcribeWithAudioProvider({
  provider,
  apiKey,
  mimeType,
  base64Data,
  language = 'vi-VN',
  timeoutMs = 12000,
}) {
  const endpointMap = {
    groq: 'https://api.groq.com/openai/v1/audio/transcriptions',
    openai: 'https://api.openai.com/v1/audio/transcriptions',
  };
  const endpointUrl = endpointMap[provider];
  if (!endpointUrl) {
    return invokeProviderAudio({
      provider,
      apiKey,
      mimeType,
      base64Data,
      language,
      timeoutMs,
    });
  }

  const candidateModels =
    provider === 'groq'
      ? ['whisper-large-v3-turbo']
      : ['gpt-4o-mini-transcribe', 'whisper-1'];
  const ext = AUDIO_EXT_MAP[mimeType] || 'webm';
  const buffer = Buffer.from(base64Data, 'base64');
  const includeViPrompt = !language || language === 'vi-VN' || language === 'auto';
  const isoLang =
    language && language !== 'auto'
      ? String(language).split('-')[0].toLowerCase()
      : null;

  const deadline = Date.now() + timeoutMs;
  let lastStatus = 500;
  let lastError = 'Không thể chuyển đổi giọng nói';

  for (const audioModel of candidateModels) {
    const remaining = deadline - Date.now();
    if (remaining <= 500) return { ok: false, status: lastStatus, error: lastError };
    const blob = new Blob([buffer], { type: mimeType });
    const formData = new FormData();
    formData.append('file', blob, `audio.${ext}`);
    formData.append('model', audioModel);
    formData.append('temperature', '0');
    formData.append('response_format', 'json');
    if (isoLang) {
      formData.append('language', isoLang);
    }
    if (includeViPrompt) {
      formData.append('prompt', VIETNAMESE_AUDIO_DOMAIN_PROMPT);
    }

    try {
      const fetchRes = await fetch(endpointUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: formData,
        signal: AbortSignal.timeout(remaining),
      });
      if (fetchRes.ok) {
        const data = await fetchRes.json().catch(() => ({}));
        if (typeof data?.text !== 'string') return { ok: false, status: 0, error: 'Phản hồi chuyển giọng nói không hợp lệ' };
        return { ok: true, text: data.text.trim(), model: audioModel, provider };
      }
      const errJson = await fetchRes.json().catch(() => ({}));
      const errMsg = errJson?.error?.message || errJson?.message || `HTTP ${fetchRes.status}`;
      lastStatus = fetchRes.status;
      lastError = redactSecrets(errMsg);
      // Fallback from gpt-4o-mini-transcribe to whisper-1 only on model unavailability / bad request
      if (provider === 'openai' && audioModel === 'gpt-4o-mini-transcribe' && (fetchRes.status === 400 || fetchRes.status === 404)) {
        continue;
      }
      return { ok: false, status: lastStatus, error: lastError };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: redactSecrets(err?.message || 'Lỗi chuyển đổi giọng nói'),
        err,
      };
    }
  }

  return { ok: false, status: lastStatus, error: lastError };
}

async function handleAiRoute(req, res, pathname) {
  if (!checkRateLimit(req, res, 'ai:proxy', { max: 60, windowMs: 5 * 60 * 1000 })) {
    return;
  }

  // POST /ai/discover-key (one provider only; some restricted keys need a one-token verification probe)
  if (pathname === '/ai/discover-key' && req.method === 'POST') {
    const parsed = discoverKeySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }
    const { apiKey, provider, baseUrl } = parsed.data;
    if (!isSafeApiKey(apiKey)) {
      return sendError(res, 400, 'ValidationError', 'API key không hợp lệ hoặc chứa ký tự không được phép');
    }
    if (provider === 'custom' || (baseUrl && !provider)) {
      const check = resolveAllowlistedCustomBaseUrl(baseUrl);
      if (!check.ok) {
        return sendError(res, 400, 'ValidationError', check.error);
      }
    }
    const result = await discoverApiKeyOnServer({ apiKey, provider, baseUrl });
    return res.status(200).json(result);
  }

  // POST /ai/verify-key
  if (pathname === '/ai/verify-key' && req.method === 'POST') {
    const parsed = verifyKeySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const key = parsed.data.apiKey;
    if (!isSafeApiKey(key)) {
      return sendError(res, 400, 'ValidationError', 'API key không hợp lệ hoặc chứa ký tự không được phép');
    }

    const cleanKey = key.trim();
    const rawProvider = (parsed.data.provider || '').toLowerCase().trim();
    const baseUrl = parsed.data.baseUrl ? parsed.data.baseUrl.trim() : undefined;
    const classified = classifyKeyPrefix(cleanKey);
    if (!isValidProviderId(rawProvider) && !baseUrl && classified.confidence !== 'exact') {
      return sendError(res, 400, 'ProviderSelectionRequired', 'Hãy chọn đúng nhà cung cấp trước khi kiểm tra khóa API có tiền tố không xác định.');
    }
    const resolvedProvider = isValidProviderId(rawProvider)
      ? rawProvider
      : baseUrl
        ? 'custom'
        : classified.provider || 'gemini';
    const model =
      parsed.data.model && SAFE_MODEL_NAME_RE.test(parsed.data.model)
        ? parsed.data.model
        : undefined;

    // Route non-Gemini providers through unified multi-provider verifier
    if (resolvedProvider !== 'gemini') {
      if (resolvedProvider === 'custom') {
        const check = resolveAllowlistedCustomBaseUrl(baseUrl);
        if (!check.ok) {
          return res.status(400).json({
            success: false,
            status: 'invalid',
            provider: 'custom',
            message: check.error,
          });
        }
      }
      const verified = await verifyNonGeminiKey({
        provider: resolvedProvider,
        apiKey: cleanKey,
        model: parsed.data.model,
        baseUrl,
      });
      return res.status(verified.httpStatus).json(verified.body);
    }

    // Google Gemini / Vertex AI Express (AQ.*) - ALWAYS verifies real quota with 1-token generateContent
    const startedAt = Date.now();
    try {
      const isVertexKey = isVertexExpressKey(cleanKey);
      const cachedWorking = getCachedWorkingModel(cleanKey);
      const preferredModel = (model && isStableFlashGeminiModel(model) ? model : undefined) || cachedWorking;
      const prioritize = (list) => {
        const ordered = [];
        if (preferredModel) ordered.push(preferredModel);
        for (const m of list) {
          if (m && !ordered.includes(m)) ordered.push(m);
        }
        return ordered;
      };
      let candidateModels = prioritize([...FALLBACK_STABLE_FLASH_MODELS]);

      // Step 1: Discover models (skip ListModels for AQ. Vertex Express keys)
      if (!isVertexKey) {
        try {
          const listRes = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
            headers: { 'x-goog-api-key': cleanKey },
            signal: AbortSignal.timeout(8000),
          });
          if (listRes.ok) {
            const data = await listRes.json();
            const models = (data.models || [])
              .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
              .map((m) => (m.name || '').replace(/^models\//, ''))
              .filter(isStableFlashGeminiModel);
            if (models.length > 0) {
              const sorted = sortGeminiModelsNewestFirst(models);
              const validPref = preferredModel && sorted.includes(preferredModel) ? preferredModel : undefined;
              candidateModels = validPref
                ? [validPref, ...sorted.filter((m) => m !== validPref)].slice(0, 4)
                : sorted.slice(0, 4);
            }
          } else if (listRes.status === 429) {
            return res.status(200).json({
              success: false,
              status: 'quota_exceeded',
              provider: 'gemini',
              latencyMs: Date.now() - startedAt,
              message: 'Hết hạn mức yêu cầu (Quota 429) - Hệ thống sẽ tự động chuyển khóa dự phòng.',
            });
          } else {
            const errJson = await listRes.json().catch(() => ({}));
            const errMsg = errJson.error?.message || `Mã lỗi ${listRes.status}`;
            if (listRes.status === 401 || listRes.status === 403 || /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)) {
              return res.status(400).json({
                success: false,
                status: 'invalid',
                provider: 'gemini',
                latencyMs: Date.now() - startedAt,
                message: 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
              });
            }
          }
        } catch (_) {
          // Proceed to direct inference probe
        }
      }

      // Step 2: Real 1-token inference probe to verify live quota (catches 429 even when ListModels returns 200)
      const endpointsToTry = getGeminiGenerateContentEndpoints(cleanKey).map((buildUrl) => (m) => ({
        url: buildUrl(m),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
      }));

      let sawQuota = false;
      let rejectedEndpoints = 0;
      let sawNetworkError = false;
      let lastErrMsg = '';

      for (let endpointIdx = 0; endpointIdx < endpointsToTry.length; endpointIdx++) {
        const buildTarget = endpointsToTry[endpointIdx];

        // Never switch services after quota or uncertain network outcome on the first endpoint.
        if (isVertexKey && endpointIdx > 0 && (sawQuota || sawNetworkError)) {
          break;
        }

        for (const pingModel of candidateModels.slice(0, 6)) {
          const modelStartedAt = Date.now();
          try {
            const target = buildTarget(pingModel);
            const fetchRes = await fetch(target.url, {
              method: 'POST',
              headers: target.headers,
              body: JSON.stringify({
                contents: [{ parts: [{ text: 'OK' }] }],
                generationConfig: buildGeminiGenerationConfig(pingModel, { maxOutputTokens: 1, thinkingLevel: 'minimal' }),
              }),
              signal: AbortSignal.timeout(9000),
            });

            if (fetchRes.ok) {
              setCachedWorkingModel(cleanKey, pingModel);
              const latencyMs = Math.max(1, Date.now() - modelStartedAt);
              return res.status(200).json({
                success: true,
                status: 'active',
                provider: 'gemini',
                model: pingModel,
                latencyMs,
                message: `Khóa hoạt động thực tế (${pingModel} • ${latencyMs}ms)`,
              });
            }

            if (fetchRes.status === 429) {
              sawQuota = true;
              lastErrMsg = 'Hết hạn mức yêu cầu (Quota 429) - Hệ thống sẽ tự động dùng khóa dự phòng.';
              if (isVertexKey && preferredModel && pingModel === preferredModel) break;
              continue;
            }

            if (fetchRes.status >= 500) {
              sawNetworkError = true;
              lastErrMsg = `Máy chủ Google AI tạm quá tải (HTTP ${fetchRes.status})`;
              continue;
            }

            const errJson = await fetchRes.json().catch(() => ({}));
            const errStatus = String(errJson.error?.status || '');
            const errMsg = errJson.error?.message || `Mã lỗi ${fetchRes.status}`;
            lastErrMsg = errMsg;

            if (errStatus === 'RESOURCE_EXHAUSTED' || /quota|rate.?limit|resource_exhausted/i.test(errMsg)) {
              sawQuota = true;
              continue;
            }

            if (
              fetchRes.status === 401 ||
              fetchRes.status === 403 ||
              errStatus === 'UNAUTHENTICATED' ||
              errStatus === 'PERMISSION_DENIED' ||
              /API_KEY_INVALID|key not valid|PERMISSION_DENIED/i.test(errMsg)
            ) {
              rejectedEndpoints++;
              break;
            }

            if (fetchRes.status === 404 || errStatus === 'NOT_FOUND') {
              continue;
            }
          } catch (probeErr) {
            sawNetworkError = true;
            lastErrMsg = probeErr?.message || 'Timeout kết nối tới Google Gemini';
          }
        }
      }

      const latencyMs = Date.now() - startedAt;
      if (sawQuota) {
        return res.status(200).json({
          success: false,
          status: 'quota_exceeded',
          provider: 'gemini',
          latencyMs,
          message: redactSecrets(lastErrMsg),
        });
      }
      if (rejectedEndpoints === endpointsToTry.length && !sawNetworkError) {
        return res.status(400).json({
          success: false,
          status: 'invalid',
          provider: 'gemini',
          latencyMs,
          message: isVertexKey
            ? 'Khóa Google (AQ.) bị cả hai dịch vụ từ chối xác thực hoặc cấp quyền.'
            : 'Khóa API không hợp lệ hoặc đã bị vô hiệu hóa trên Google AI Studio.',
        });
      }
      return res.status(503).json({
        success: false,
        status: 'network_error',
        provider: 'gemini',
        latencyMs,
        message: sawNetworkError
          ? 'Không thể kết nối tới máy chủ Google Gemini (lỗi mạng hoặc quá thời gian).'
          : redactSecrets(`Chưa phản hồi mô hình khả dụng (${lastErrMsg || 'tạm gián đoạn'}) - Không phải do sai khóa.`),
      });
    } catch (_) {
      return res.status(503).json({
        success: false,
        status: 'network_error',
        provider: 'gemini',
        latencyMs: Date.now() - startedAt,
        message: 'Không thể kết nối tới máy chủ Google Gemini.',
      });
    }
  }

  // POST /ai/extract-image-text
  if (pathname === '/ai/extract-image-text' && req.method === 'POST') {
    const parsed = extractImageTextSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { imageDataUrl, credentials, apiKeys, apiKey } = parsed.data;
    const allCreds = resolveCandidateCredentials(req, { credentials, apiKeys, apiKey });
    const visionCreds = allCreds.filter((c) => getProviderConfig(c.provider).capabilities.vision);
    if (visionCreds.length === 0) {
      return sendAiFailure(
        res,
        'NO_KEY',
        'Chưa cấu hình API Key hỗ trợ nhận diện ảnh (Vision/OCR). Vui lòng thêm khóa trong Cài đặt → API Key.'
      );
    }

    const parsedImage = parseSafeImageDataUrl(imageDataUrl);
    if (!parsedImage) {
      return sendError(res, 400, 'ValidationError', 'Định dạng ảnh không được hỗ trợ.');
    }
    const { mimeType, base64Data } = parsedImage;

    const ocrPrompt =
      'Bạn là chuyên gia OCR văn bản chuyên nghiệp. Hãy trích xuất TOÀN BỘ nội dung chữ/văn bản xuất hiện trong hình ảnh một cách đầy đủ và chính xác 100%:\n- Nhận diện chính xác từng từ tiếng Việt có dấu, số hiệu, mã chứng từ (PO, SKU), ngày tháng, giờ giấc, tên riêng, email, số điện thoại.\n- Giữ nguyên trật tự trên-dưới, cấu trúc từng dòng, đoạn văn và các danh sách có đánh số.\n- Không tự ý tóm tắt, không sửa từ, không bỏ qua các dòng chữ nhỏ, chữ ký hay ghi chú ở cuối.\n- Nếu trong ảnh hoàn toàn không có bất kỳ ký tự chữ hay số nào, hãy trả về chính xác: [KHÔNG CÓ VĂN BẢN]\n- Chỉ trả về duy nhất nội dung văn bản thuần túy được trích xuất, tuyệt đối không thêm lời mở đầu hay giải thích.';

    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';

    credentialLoop: for (let kIdx = 0; kIdx < visionCreds.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const cred = visionCreds[kIdx];
      const k = cred.key;
      if (cred.provider !== 'gemini') {
        const remaining = deadline - Date.now();
        if (remaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ xử lý OCR';
          break;
        }
        attempts++;
        const result = await invokeProviderVision({
          provider: cred.provider,
          apiKey: k,
          model: cred.model,
          baseUrl: cred.baseUrl,
          prompt: ocrPrompt,
          mimeType,
          base64Data,
          maxTokens: 4096,
          timeoutMs: Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining),
        });
        if (result.ok) {
          const extracted = result.text || '';
          return res.status(200).json({
            success: true,
            text: extracted === '[KHÔNG CÓ VĂN BẢN]' ? '' : extracted,
            noText: !extracted || extracted === '[KHÔNG CÓ VĂN BẢN]',
            model: result.model,
            provider: cred.provider,
            usedKeyIndex: kIdx,
            fallbackKeyUsed: kIdx > 0,
          });
        }
        lastErr = result.error;
        lastErrorCode = classifyAiError(result.status, result.error, result.err);
        if (!isConfirmedAiRejection(result.status)) return sendUncertainAiFailure(res);
        continue;
      }
      const models = await discoverBestGeminiModels(k);
      const endpointsToTry = getGeminiGenerateContentEndpoints(k);
      for (const buildUrl of endpointsToTry) {
        if (attempts >= MAX_AI_ATTEMPTS || Date.now() >= deadline) break;
        for (const model of models) {
          if (attempts >= MAX_AI_ATTEMPTS) break;
          const remaining = deadline - Date.now();
          if (remaining <= 500) {
            lastErrorCode = 'TIMEOUT';
            lastErr = 'Quá thời gian chờ xử lý OCR';
            break;
          }
          attempts++;
          try {
            const url = buildUrl(model);
            const fetchRes = await fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': k,
              },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [{ text: ocrPrompt }, { inlineData: { mimeType, data: base64Data } }],
                  },
                ],
                generationConfig: buildGeminiGenerationConfig(model, {
                  temperature: 0.1,
                  maxOutputTokens: 4096,
                }),
              }),
              signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
            });

            if (!fetchRes.ok) {
              const err = await fetchRes.json().catch(() => ({}));
              const msg = err.error?.message || `HTTP ${fetchRes.status}`;
              lastErr = msg;
              lastErrorCode = classifyAiError(fetchRes.status, msg);
              if (!isConfirmedAiRejection(fetchRes.status)) return sendUncertainAiFailure(res);
              if ([402, 429].includes(fetchRes.status)) continue credentialLoop;
              if ([401, 403].includes(fetchRes.status)) break;
              if (lastErrorCode === 'INVALID_KEY') break; // Try next endpoint (for AQ. fallback) or next key
              continue;
            }

            const data = await fetchRes.json();
            const extracted = extractGeminiText(data);
            setCachedWorkingModel(k, model);
            return res.status(200).json({
              success: true,
              text: extracted === '[KHÔNG CÓ VĂN BẢN]' ? '' : extracted,
              noText: !extracted || extracted === '[KHÔNG CÓ VĂN BẢN]',
              model,
              usedKeyIndex: kIdx,
              fallbackKeyUsed: kIdx > 0,
            });
          } catch (err) {
            lastErr = err.message;
            return sendUncertainAiFailure(res);
          }
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(
      res,
      lastErrorCode,
      `Không thể trích xuất nội dung: ${lastErr || 'Lỗi xử lý hình ảnh'}`
    );
  }

  // POST /ai/refine-ocr-lines
  if (pathname === '/ai/refine-ocr-lines' && req.method === 'POST') {
    const parsed = refineOcrLinesSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { lines, credentials, apiKeys, apiKey } = parsed.data;
    const candidateCreds = resolveCandidateCredentials(req, { credentials, apiKeys, apiKey });
    if (candidateCreds.length === 0) {
      return sendAiFailure(
        res,
        'NO_KEY',
        'Chưa cấu hình API Key để hiệu đính OCR.'
      );
    }

    const prompt = buildOcrRefinePrompt(lines);
    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';

    credentialLoop: for (let kIdx = 0; kIdx < candidateCreds.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const cred = candidateCreds[kIdx];
      const k = cred.key;
      if (cred.provider !== 'gemini') {
        const remaining = deadline - Date.now();
        if (remaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ hiệu đính OCR';
          break;
        }
        attempts++;
        const result = await invokeProviderText({
          provider: cred.provider,
          apiKey: k,
          model: cred.model,
          baseUrl: cred.baseUrl,
          systemPrompt: OCR_REFINE_SYSTEM_INSTRUCTION,
          userPrompt: prompt,
          temperature: 0.1,
          maxTokens: 4096,
          timeoutMs: Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining),
        });
        if (result.ok) {
          const refinedLines = parseRefinedOcrJson(result.text, lines.length);
          if (refinedLines) {
            return res.status(200).json({
              success: true,
              lines: refinedLines,
              model: result.model,
              provider: cred.provider,
              usedKeyIndex: kIdx,
              fallbackKeyUsed: kIdx > 0,
            });
          }
          lastErr = 'Số lượng dòng OCR sau hiệu đính không khớp với đầu vào';
          return sendUncertainAiFailure(res);
        }
        lastErr = result.error;
        lastErrorCode = classifyAiError(result.status, result.error, result.err);
        if (!isConfirmedAiRejection(result.status)) return sendUncertainAiFailure(res);
        continue;
      }
      const models = await discoverBestGeminiModels(k);
      const endpointsToTry = getGeminiGenerateContentEndpoints(k);
      for (const buildUrl of endpointsToTry) {
        if (attempts >= MAX_AI_ATTEMPTS || Date.now() >= deadline) break;
        for (const model of models) {
          if (attempts >= MAX_AI_ATTEMPTS) break;
          const remaining = deadline - Date.now();
          if (remaining <= 500) {
            lastErrorCode = 'TIMEOUT';
            lastErr = 'Quá thời gian chờ hiệu đính OCR';
            break;
          }
          attempts++;
          try {
            const url = buildUrl(model);
            const fetchRes = await fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': k,
              },
              body: JSON.stringify({
                systemInstruction: {
                  parts: [{ text: OCR_REFINE_SYSTEM_INSTRUCTION }],
                },
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: buildGeminiGenerationConfig(model, {
                  temperature: 0.1,
                  maxOutputTokens: 4096,
                  responseMimeType: 'application/json',
                }),
              }),
              signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
            });

            if (!fetchRes.ok) {
              const err = await fetchRes.json().catch(() => ({}));
              const msg = err.error?.message || `HTTP ${fetchRes.status}`;
              lastErr = msg;
              lastErrorCode = classifyAiError(fetchRes.status, msg);
              if (!isConfirmedAiRejection(fetchRes.status)) return sendUncertainAiFailure(res);
              if ([402, 429].includes(fetchRes.status)) continue credentialLoop;
              if ([401, 403].includes(fetchRes.status)) break;
              if (lastErrorCode === 'INVALID_KEY') break;
              continue;
            }

            const data = await fetchRes.json();
            const rawText = extractGeminiText(data);
            const refinedLines = parseRefinedOcrJson(rawText, lines.length);
            if (!refinedLines) {
              lastErr = 'Số lượng dòng OCR sau hiệu đính không khớp với đầu vào';
              return sendUncertainAiFailure(res);
            }

            setCachedWorkingModel(k, model);
            return res.status(200).json({
              success: true,
              lines: refinedLines,
              model,
              usedKeyIndex: kIdx,
              fallbackKeyUsed: kIdx > 0,
            });
          } catch (err) {
            lastErr = err.message;
            return sendUncertainAiFailure(res);
          }
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(
      res,
      lastErrorCode,
      lastErr || 'Không thể hiệu đính các dòng OCR'
    );
  }

  // POST /ai/writing-tool (and alias /ai/writing-tools)
  if ((pathname === '/ai/writing-tool' || pathname === '/ai/writing-tools') && req.method === 'POST') {
    const parsed = writingToolSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { text, action = 'proofread', credentials, apiKeys, apiKey } = parsed.data;
    const candidateCreds = resolveCandidateCredentials(req, { credentials, apiKeys, apiKey });
    if (candidateCreds.length === 0) {
      return sendAiFailure(
        res,
        'NO_KEY',
        'Chưa cấu hình API Key. Vui lòng cài đặt khóa API.'
      );
    }

    const prompt = buildWritingPrompt(action, text);
    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';

    credentialLoop: for (let kIdx = 0; kIdx < candidateCreds.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const cred = candidateCreds[kIdx];
      const k = cred.key;
      const remaining = deadline - Date.now();
      if (remaining <= 500) {
        lastErrorCode = 'TIMEOUT';
        lastErr = 'Quá thời gian chờ xử lý văn bản';
        break;
      }

      if (cred.provider !== 'gemini') {
        attempts++;
        const result = await invokeProviderText({
          provider: cred.provider,
          apiKey: k,
          model: cred.model,
          baseUrl: cred.baseUrl,
          systemPrompt: SYSTEM_INSTRUCTION,
          userPrompt: prompt,
          temperature: 0.2,
          maxTokens: 2048,
          timeoutMs: Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining),
        });
        if (result.ok && result.text) {
          return res.status(200).json({
            success: true,
            result: result.text,
            model: result.model,
            provider: cred.provider,
            usedKeyIndex: kIdx,
            fallbackKeyUsed: kIdx > 0,
          });
        }
        lastErr = result.error || 'Không nhận được nội dung từ nhà cung cấp AI';
        lastErrorCode = classifyAiError(result.status, result.error, result.err);
        if (!isConfirmedAiRejection(result.status)) return sendUncertainAiFailure(res);
        continue;
      }

      const gModels = await discoverBestGeminiModels(k);
      const endpointsToTry = getGeminiGenerateContentEndpoints(k);
      for (const buildUrl of endpointsToTry) {
        if (attempts >= MAX_AI_ATTEMPTS || Date.now() >= deadline) break;
        for (const gm of gModels) {
          if (attempts >= MAX_AI_ATTEMPTS) break;
          const attemptRemaining = deadline - Date.now();
          if (attemptRemaining <= 500) {
            lastErrorCode = 'TIMEOUT';
            lastErr = 'Quá thời gian chờ xử lý văn bản';
            break;
          }
          attempts++;
          try {
            const gRes = await fetch(buildUrl(gm), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': k,
              },
              body: JSON.stringify({
                systemInstruction: {
                  parts: [{ text: SYSTEM_INSTRUCTION }],
                },
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: buildGeminiGenerationConfig(gm, {
                  temperature: 0.2,
                  maxOutputTokens: 2048,
                }),
              }),
              signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, attemptRemaining)),
            });
            if (gRes.ok) {
              const data = await gRes.json();
              const result = extractGeminiText(data);
              if (result) {
                setCachedWorkingModel(k, gm);
                return res.status(200).json({
                  success: true,
                  result,
                  model: gm,
                  usedKeyIndex: kIdx,
                  fallbackKeyUsed: kIdx > 0,
                });
              }
              lastErr = 'Không nhận được nội dung từ Gemini';
              return sendUncertainAiFailure(res);
            } else {
              const errJson = await gRes.json().catch(() => ({}));
              const msg = errJson.error?.message || `HTTP ${gRes.status}`;
              lastErr = msg;
              lastErrorCode = classifyAiError(gRes.status, msg);
              if (!isConfirmedAiRejection(gRes.status)) return sendUncertainAiFailure(res);
              if ([402, 429].includes(gRes.status)) continue credentialLoop;
              if ([401, 403].includes(gRes.status)) break;
              if (lastErrorCode === 'INVALID_KEY') break;
            }
          } catch (err) {
            lastErr = err.message;
            return sendUncertainAiFailure(res);
          }
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(res, lastErrorCode, lastErr || 'Lỗi xử lý văn bản');
  }

  // POST /ai/transcribe-audio
  if (pathname === '/ai/transcribe-audio' && req.method === 'POST') {
    const parsed = transcribeAudioSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { audioDataUrl, language = 'vi-VN', credentials, apiKeys, apiKey } = parsed.data;
    const parsedAudio = parseSafeAudioDataUrl(audioDataUrl);
    if (!parsedAudio) {
      return sendError(
        res,
        400,
        'ValidationError',
        'Định dạng âm thanh không được hỗ trợ (chỉ chấp nhận webm, mp4, mp3, wav, ogg, aac, flac, m4a).'
      );
    }

    const allCreds = resolveCandidateCredentials(req, { credentials, apiKeys, apiKey });
    const audioCreds = allCreds.filter((c) => getProviderConfig(c.provider).capabilities.audio);
    if (audioCreds.length === 0) {
      return sendAiFailure(
        res,
        'NO_KEY',
        'Chưa cấu hình khóa API hỗ trợ chuyển giọng nói (Groq, OpenAI hoặc Gemini). Vui lòng thêm khóa trong Cài đặt.'
      );
    }

    const instruction = buildAudioTranscriptionInstruction(language);

    const deadline = Date.now() + AUDIO_TOTAL_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';
    let lastConfirmedRejection = false;

    credentialLoop: for (let kIdx = 0; kIdx < audioCreds.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const cred = audioCreds[kIdx];
      const k = cred.key;
      if (cred.provider !== 'gemini') {
        const remaining = deadline - Date.now();
        if (remaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ chuyển đổi giọng nói';
          break;
        }
        attempts++;
        const result = await transcribeWithAudioProvider({
          provider: cred.provider,
          apiKey: k,
          mimeType: parsedAudio.mimeType,
          base64Data: parsedAudio.base64Data,
          language,
          timeoutMs: Math.min(AUDIO_ATTEMPT_TIMEOUT_MS, remaining),
        });
        if (result.ok) {
          return res.status(200).json({
            success: true,
            text: (result.text || '').trim(),
            model: result.model,
            provider: cred.provider,
            usedKeyIndex: kIdx,
            fallbackKeyUsed: kIdx > 0,
          });
        }
        lastErr = result.error || 'Không nhận được nội dung văn bản từ âm thanh';
        lastErrorCode = classifyAiError(result.status, result.error, result.err);
        if (!isConfirmedAiRejection(result.status)) return sendAudioUncertainFailure(res, result.status, result.err);
        lastConfirmedRejection = true;
        continue;
      }
      const remainingDiscovery = deadline - Date.now();
      if (remainingDiscovery <= 500) {
        lastErrorCode = 'TIMEOUT';
        break;
      }
      const requestedModel = String(cred.model || '').replace(/^models\//, '');
      const preferredModel = SAFE_MODEL_NAME_RE.test(requestedModel) && isStableFlashGeminiModel(requestedModel) ? requestedModel : null;
      // Use the verified/selected model first instead of an unrelated speculative
      // newest model. Avoid a model-list network call for an already configured key.
      const discovered = preferredModel ? FALLBACK_STABLE_FLASH_MODELS : await discoverBestGeminiModels(k, remainingDiscovery);
      const gModels = [...new Set([...(preferredModel ? [preferredModel] : []), ...discovered])];
      const endpointsToTry = getGeminiGenerateContentEndpoints(k);
      const blockedEndpoints = new Set();
      for (const gm of gModels) {
        if (attempts >= MAX_AI_ATTEMPTS || Date.now() >= deadline) break;
        for (const buildUrl of endpointsToTry) {
          if (attempts >= MAX_AI_ATTEMPTS) break;
          if (blockedEndpoints.has(buildUrl)) continue;
          const remaining = deadline - Date.now();
          if (remaining <= 500) {
            lastErrorCode = 'TIMEOUT';
            lastErr = 'Quá thời gian chờ chuyển đổi giọng nói';
            break;
          }
          attempts++;
          try {
            const gRes = await fetch(buildUrl(gm), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': k,
              },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      { text: instruction },
                      {
                        inlineData: {
                          mimeType: parsedAudio.mimeType,
                          data: parsedAudio.base64Data,
                        },
                      },
                    ],
                  },
                ],
                generationConfig: {
                  ...buildGeminiGenerationConfig(gm, {
                    temperature: 0,
                    thinkingLevel: 'minimal',
                    maxOutputTokens: 4096,
                  }),
                  temperature: 0,
                },
              }),
              signal: AbortSignal.timeout(Math.min(AUDIO_ATTEMPT_TIMEOUT_MS, remaining)),
            });
            if (gRes.ok) {
              const data = await gRes.json();
              const parts = data?.candidates?.[0]?.content?.parts;
              if (!Array.isArray(parts)) return sendAudioUncertainFailure(res, 0);
              if (data.candidates[0].finishReason === 'MAX_TOKENS') {
                return sendAiFailure(res, 'OUTCOME_UNCERTAIN', 'Bản chép AI bị giới hạn độ dài; chưa chèn nội dung thiếu vào ghi chú.', { errorCategory: 'OUTPUT_TRUNCATED' });
              }
              const text = extractGeminiText(data);
              setCachedWorkingModel(k, gm);
              return res.status(200).json({
                success: true,
                text: (text || '').trim(),
                model: gm,
                provider: 'gemini',
                usedKeyIndex: kIdx,
                fallbackKeyUsed: kIdx > 0,
              });
            } else {
              const errJson = await gRes.json().catch(() => ({}));
              const msg = errJson.error?.message || `HTTP ${gRes.status}`;
              lastErr = msg;
              lastErrorCode = classifyAiError(gRes.status, msg);
              if (!isConfirmedAiRejection(gRes.status)) return sendAudioUncertainFailure(res, gRes.status);
              lastConfirmedRejection = true;
              if ([402, 429].includes(gRes.status)) continue credentialLoop;
              if ([401, 403].includes(gRes.status) || lastErrorCode === 'INVALID_KEY') {
                blockedEndpoints.add(buildUrl);
                continue;
              }
            }
          } catch (err) {
            lastErr = err.message;
            return sendAudioUncertainFailure(res, 0, err);
          }
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(res, lastErrorCode, redactSecrets(lastErr || 'Không thể chuyển giọng nói thành văn bản'), {
      ...(lastErrorCode === 'UPSTREAM_ERROR' && lastConfirmedRejection ? { errorCategory: 'CONFIRMED_REJECTION' } : {}),
    });
  }

  // POST /ai/chat
  if (pathname === '/ai/chat' && req.method === 'POST') {
    const parsed = chatSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { message, conversationId, previousInteractionId, credentials, apiKeys, apiKey } = parsed.data;
    const convId = conversationId || `conv_${crypto.randomUUID()}`;
    const candidateCreds = resolveCandidateCredentials(req, { credentials, apiKeys, apiKey });

    if (candidateCreds.length === 0) {
      return res.status(200).json({
        success: true,
        response:
          'Chưa cấu hình API Key AI.\n\nĐể kích hoạt Trợ lý AI Copilot phân tích dữ liệu tự động, vui lòng vào mục **Cài đặt hệ thống** (/settings) và dán API Key bất kỳ của bạn.',
      });
    }

    const systemPrompt =
      'Bạn là Buyo AI - Trợ lý AI Cấp cao chuyên trách Thu mua & Merchandising (Việt Nam). Hãy trả lời súc tích, chuyên nghiệp bằng tiếng Việt.';
    const deadline = Date.now() + OVERALL_TIME_BUDGET_MS;
    let attempts = 0;
    let lastErr = null;
    let lastErrorCode = 'UPSTREAM_ERROR';

    credentialLoop: for (let kIdx = 0; kIdx < candidateCreds.length && attempts < MAX_AI_ATTEMPTS; kIdx++) {
      const cred = candidateCreds[kIdx];
      const validKey = cred.key;
      if (cred.provider !== 'gemini') {
        const remaining = deadline - Date.now();
        if (remaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ phản hồi từ AI Copilot';
          break;
        }
        attempts++;
        const result = await invokeProviderText({
          provider: cred.provider,
          apiKey: validKey,
          model: cred.model,
          baseUrl: cred.baseUrl,
          systemPrompt,
          userPrompt: message,
          temperature: 0.3,
          maxTokens: 2048,
          timeoutMs: Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining),
        });
        if (result.ok && result.text) {
          return res.status(200).json({
            success: true,
            response: result.text,
            model: result.model,
            provider: cred.provider,
            conversationId: convId,
          });
        }
        lastErr = result.error || 'Không nhận được phản hồi từ AI';
        lastErrorCode = classifyAiError(result.status, result.error, result.err);
        if (!isConfirmedAiRejection(result.status)) return sendUncertainAiFailure(res);
        continue;
      }
      const convCacheKey = `${deriveCacheKey(validKey)}:${convId}`;
      const cachedConv = conversationInteractionsCache.get(convCacheKey);
      const activePrevInteractionId =
        previousInteractionId ||
        (cachedConv && Date.now() - cachedConv.timestamp < INTERACTIONS_TTL_MS ? cachedConv.interactionId : undefined);
      const chatModels = await discoverBestGeminiModels(validKey);
      for (const chatModel of chatModels) {
        if (attempts >= MAX_AI_ATTEMPTS) break;
        const remaining = deadline - Date.now();
        if (remaining <= 500) {
          lastErrorCode = 'TIMEOUT';
          lastErr = 'Quá thời gian chờ phản hồi từ AI Copilot';
          break;
        }
        attempts++;
        try {
          const systemPrompt =
            'Bạn là Buyo AI - Trợ lý AI Cấp cao chuyên trách Thu mua & Merchandising (Việt Nam). Hãy trả lời súc tích, chuyên nghiệp bằng tiếng Việt.';

          if (!isVertexExpressKey(validKey) && /^gemini-(?:4|3\.5|2\.5)/i.test(chatModel)) {
            try {
              const interRes = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': validKey,
                },
                body: JSON.stringify({
                  model: chatModel,
                  input: message,
                  system_instruction: systemPrompt,
                  ...(activePrevInteractionId ? { previous_interaction_id: activePrevInteractionId } : {}),
                  generation_config: {
                    thinking_level: 'low',
                    max_output_tokens: 4096,
                  },
                }),
                signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
              });
              if (interRes.ok) {
                const interData = await interRes.json();
                const outputs = Array.isArray(interData?.outputs) ? interData.outputs : [];
                let replyText = outputs
                  .filter((o) => o && (o.type === 'text' || typeof o.text === 'string'))
                  .map((o) => o.text || '')
                  .join('')
                  .trim();
                if (!replyText && Array.isArray(interData?.steps)) {
                  const stepParts = [];
                  for (const step of interData.steps) {
                    const stepOutputs = Array.isArray(step?.outputs) ? step.outputs : [];
                    for (const o of stepOutputs) {
                      if (o && typeof o.text === 'string') stepParts.push(o.text);
                    }
                  }
                  replyText = stepParts.join('').trim();
                }
                if (replyText) {
                  if (interData.id) {
                    if (conversationInteractionsCache.size >= MAX_INTERACTIONS_CACHE_SIZE && !conversationInteractionsCache.has(convCacheKey)) {
                      const oldest = conversationInteractionsCache.keys().next().value;
                      if (oldest) conversationInteractionsCache.delete(oldest);
                    }
                    conversationInteractionsCache.set(convCacheKey, {
                      interactionId: interData.id,
                      timestamp: Date.now(),
                    });
                  }
                  setCachedWorkingModel(validKey, chatModel);
                  return res.status(200).json({
                    success: true,
                    response: replyText,
                    model: chatModel,
                    conversationId: convId,
                    interactionId: interData.id || null,
                    apiMode: 'interactions',
                  });
                }
                return sendUncertainAiFailure(res);
              } else if ([401, 402, 403, 429].includes(interRes.status)) {
                const errPayload = await interRes.json().catch(() => ({}));
                lastErr = errPayload?.error?.message || `HTTP ${interRes.status}`;
                if (interRes.status === 401 || interRes.status === 403) {
                  return res.status(interRes.status).json({
                    success: false,
                    message: 'API Key Gemini không hợp lệ hoặc không có quyền truy cập.',
                  });
                }
                lastErrorCode = classifyAiError(interRes.status, lastErr);
                continue credentialLoop;
              } else if (!isConfirmedAiRejection(interRes.status)) {
                return sendUncertainAiFailure(res);
              }
            } catch (_) { return sendUncertainAiFailure(res); }
          }

          const chatEndpoints = getGeminiGenerateContentEndpoints(validKey);
          for (const buildChatUrl of chatEndpoints) {
            const chatRes = await fetch(buildChatUrl(chatModel), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': validKey,
              },
              body: JSON.stringify({
                contents: [{ parts: [{ text: message }] }],
                systemInstruction: {
                  parts: [{ text: systemPrompt }],
                },
                generationConfig: buildGeminiGenerationConfig(chatModel, {
                  temperature: 0.3,
                  maxOutputTokens: 2048,
                }),
              }),
              signal: AbortSignal.timeout(Math.min(PER_ATTEMPT_TIMEOUT_MS, remaining)),
            });
            if (chatRes.ok) {
              const chatData = await chatRes.json();
              const replyText = extractGeminiText(chatData) || 'Không có phản hồi.';
              setCachedWorkingModel(validKey, chatModel);
              return res.status(200).json({
                success: true,
                response: replyText,
                model: chatModel,
                conversationId: convId,
              });
            } else {
              const errJson = await chatRes.json().catch(() => ({}));
              const msg = errJson.error?.message || `HTTP ${chatRes.status}`;
              lastErr = msg;
              lastErrorCode = classifyAiError(chatRes.status, msg);
              if (!isConfirmedAiRejection(chatRes.status)) return sendUncertainAiFailure(res);
              if ([402, 429].includes(chatRes.status)) continue credentialLoop;
              if ([401, 403].includes(chatRes.status)) continue;
              if (lastErrorCode !== 'INVALID_KEY') break;
            }
          }
          if (lastErrorCode === 'INVALID_KEY') break;
        } catch (err) {
          lastErr = err.message;
          return sendUncertainAiFailure(res);
        }
      }
      if (Date.now() >= deadline) break;
    }

    return sendAiFailure(
      res,
      lastErrorCode,
      lastErr || 'Không thể kết nối đến Gemini AI với các mô hình hiện có.'
    );
  }

  const safePath = sanitizeHeaderValue(pathname).slice(0, 120);
  return sendError(res, 404, 'NotFound', `Endpoint ${safePath} không tồn tại`);
}

function getConversationCacheKey(apiKey, conversationId) {
  return `${deriveCacheKey(apiKey)}:${String(conversationId || '')}`;
}

module.exports = {
  handleAiRoute,
  isStableFlashGeminiModel,
  sortGeminiModelsNewestFirst,
  extractGeminiText,
  buildGeminiGenerationConfig,
  isSafeApiKey,
  redactSecrets,
  parseSafeImageDataUrl,
  isVertexExpressKey,
  getGeminiGenerateContentEndpoints,
  getConversationCacheKey,
  validateCustomBaseUrl,
  classifyKeyPrefix,
};
