'use strict';

const {
  AI_PROVIDERS,
  isValidProviderId,
  getProviderConfig,
  classifyKeyPrefix,
  resolveProviderBaseUrl,
  rankDiscoveredModels,
  redactAllProviderSecrets,
} = require('./aiProviders');

const DISCOVER_TIMEOUT_MS = 3500;
const SAFE_MODEL_ID_RE = /^[a-zA-Z0-9._:/-]{1,160}$/;

function sanitizeModelId(model) {
  const clean = String(model || '').trim();
  return SAFE_MODEL_ID_RE.test(clean) ? clean : '';
}

function buildProviderHeaders(providerId, apiKey) {
  const cfg = getProviderConfig(providerId);
  if (cfg.protocol === 'gemini') {
    return {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    };
  }
  if (cfg.protocol === 'anthropic') {
    return {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    };
  }
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (providerId === 'openrouter') {
    headers['HTTP-Referer'] = 'https://buyo.app';
    headers['X-Title'] = 'Buyo';
  }
  return headers;
}

function parseModelsResponse(providerId, data) {
  const cfg = getProviderConfig(providerId);
  if (cfg.protocol === 'gemini') {
    const items = Array.isArray(data?.models) ? data.models : [];
    const supported = items
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''));
    return rankDiscoveredModels('gemini', supported);
  }
  const rawList = Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.models)
      ? data.models
      : Array.isArray(data)
        ? data
        : [];
  const ids = rawList
    .map((item) => (typeof item === 'string' ? item : item?.id || item?.name || ''))
    .filter(Boolean);
  return rankDiscoveredModels(providerId, ids);
}

async function probeModelsEndpoint(providerId, apiKey, customBaseUrl, timeoutMs = DISCOVER_TIMEOUT_MS) {
  const cfg = getProviderConfig(providerId);
  const resolved = resolveProviderBaseUrl(providerId, customBaseUrl);
  if (!resolved.ok) {
    return { ok: false, provider: providerId, status: 400, error: resolved.error, latencyMs: 0 };
  }

  const startedAt = Date.now();
  const url = `${resolved.url}/models`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildProviderHeaders(providerId, apiKey),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const availableModels = parseModelsResponse(providerId, data);
      return {
        ok: true,
        provider: providerId,
        providerLabel: cfg.label,
        model: availableModels[0] || cfg.defaultModel,
        availableModels,
        capabilities: cfg.capabilities,
        latencyMs,
      };
    }
    const errJson = await res.json().catch(() => ({}));
    const errMsg = errJson?.error?.message || errJson?.message || `HTTP ${res.status}`;
    return {
      ok: false,
      provider: providerId,
      status: res.status,
      error: redactAllProviderSecrets(errMsg),
      latencyMs,
    };
  } catch (err) {
    return {
      ok: false,
      provider: providerId,
      status: 0,
      error: redactAllProviderSecrets(err?.message || 'Timeout kết nối'),
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  }
}

async function invokeProviderText({
  provider,
  apiKey,
  model,
  baseUrl,
  systemPrompt,
  userPrompt,
  temperature = 0.2,
  maxTokens = 2048,
  responseMimeType,
  timeoutMs = 12000,
}) {
  const cfg = getProviderConfig(provider);
  const resolved = resolveProviderBaseUrl(provider, baseUrl);
  if (!resolved.ok) {
    return { ok: false, status: 400, error: resolved.error };
  }
  const activeModel = sanitizeModelId(model) || cfg.defaultModel;
  const headers = buildProviderHeaders(provider, apiKey);

  try {
    if (cfg.protocol === 'anthropic') {
      const res = await fetch(`${resolved.url}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: activeModel,
          max_tokens: Math.max(1, maxTokens),
          temperature,
          ...(systemPrompt ? { system: systemPrompt } : {}),
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        return {
          ok: false,
          status: res.status,
          error: redactAllProviderSecrets(errJson?.error?.message || `HTTP ${res.status}`),
        };
      }
      const data = await res.json();
      const blocks = Array.isArray(data?.content) ? data.content : [];
      const text = blocks
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
        .trim();
      return { ok: true, text, model: activeModel, provider };
    }

    // OpenAI-compatible protocol
    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push({ role: 'user', content: userPrompt });

    const body = {
      model: activeModel,
      messages,
      max_tokens: Math.max(1, maxTokens),
      temperature,
    };
    if (responseMimeType === 'application/json' && provider !== 'perplexity') {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(`${resolved.url}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      return {
        ok: false,
        status: res.status,
        error: redactAllProviderSecrets(errJson?.error?.message || errJson?.message || `HTTP ${res.status}`),
      };
    }
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    return { ok: true, text, model: activeModel, provider };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: redactAllProviderSecrets(err?.message || 'Lỗi kết nối nhà cung cấp AI'),
      err,
    };
  }
}

async function invokeProviderVision({
  provider,
  apiKey,
  model,
  baseUrl,
  prompt,
  mimeType,
  base64Data,
  maxTokens = 4096,
  timeoutMs = 12000,
}) {
  const cfg = getProviderConfig(provider);
  if (!cfg.capabilities.vision) {
    return { ok: false, status: 400, error: `${cfg.label} không hỗ trợ nhận diện ảnh (Vision/OCR).` };
  }
  const resolved = resolveProviderBaseUrl(provider, baseUrl);
  if (!resolved.ok) {
    return { ok: false, status: 400, error: resolved.error };
  }
  const activeModel = sanitizeModelId(model) || cfg.defaultModel;
  const headers = buildProviderHeaders(provider, apiKey);

  try {
    if (cfg.protocol === 'anthropic') {
      const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
      const res = await fetch(`${resolved.url}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: activeModel,
          max_tokens: maxTokens,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: normalizedMime,
                    data: base64Data,
                  },
                },
                { type: 'text', text: prompt },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        return {
          ok: false,
          status: res.status,
          error: redactAllProviderSecrets(errJson?.error?.message || `HTTP ${res.status}`),
        };
      }
      const data = await res.json();
      const text = (Array.isArray(data?.content) ? data.content : [])
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
        .trim();
      return { ok: true, text, model: activeModel, provider };
    }

    const res = await fetch(`${resolved.url}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: activeModel,
        max_tokens: maxTokens,
        temperature: 0.1,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                image_url: { url: `data:${mimeType};base64,${base64Data}` },
              },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      return {
        ok: false,
        status: res.status,
        error: redactAllProviderSecrets(errJson?.error?.message || errJson?.message || `HTTP ${res.status}`),
      };
    }
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    return { ok: true, text, model: activeModel, provider };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: redactAllProviderSecrets(err?.message || 'Lỗi kết nối Vision AI'),
      err,
    };
  }
}

async function invokeProviderAudio({
  provider,
  apiKey,
  baseUrl,
  mimeType,
  base64Data,
  language = 'vi-VN',
  timeoutMs = 15000,
}) {
  const cfg = getProviderConfig(provider);
  if (!cfg.capabilities.audio) {
    return { ok: false, status: 400, error: `${cfg.label} không hỗ trợ chuyển đổi giọng nói.` };
  }
  const resolved = resolveProviderBaseUrl(provider, baseUrl);
  if (!resolved.ok) {
    return { ok: false, status: 400, error: resolved.error };
  }

  const audioModel = provider === 'groq' ? 'whisper-large-v3-turbo' : 'whisper-1';
  const extMap = {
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
  const ext = extMap[mimeType] || 'webm';

  try {
    const buffer = Buffer.from(base64Data, 'base64');
    const blob = new Blob([buffer], { type: mimeType });
    const formData = new FormData();
    formData.append('file', blob, `audio.${ext}`);
    formData.append('model', audioModel);
    if (language && language !== 'auto') {
      formData.append('language', String(language).split('-')[0].toLowerCase());
    }

    const res = await fetch(`${resolved.url}/audio/transcriptions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: formData,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      return {
        ok: false,
        status: res.status,
        error: redactAllProviderSecrets(errJson?.error?.message || errJson?.message || `HTTP ${res.status}`),
      };
    }
    const data = await res.json();
    const text = String(data?.text || '').trim();
    return { ok: true, text, model: audioModel, provider };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: redactAllProviderSecrets(err?.message || 'Lỗi chuyển đổi giọng nói'),
      err,
    };
  }
}

async function discoverApiKeyOnServer({ apiKey, provider, baseUrl }) {
  const cleanKey = String(apiKey || '').trim();
  const startedAt = Date.now();

  let explicitProvider = isValidProviderId(provider) ? provider : null;
  if (!explicitProvider && baseUrl && String(baseUrl).trim()) {
    explicitProvider = 'custom';
  }

  if (explicitProvider === 'custom') {
    const check = resolveProviderBaseUrl('custom', baseUrl);
    if (!check.ok) {
      return {
        matched: false,
        status: 'invalid',
        provider: 'custom',
        providerLabel: AI_PROVIDERS.custom.label,
        availableModels: [],
        capabilities: AI_PROVIDERS.custom.capabilities,
        latencyMs: Date.now() - startedAt,
        message: check.error,
      };
    }
    const probe = await probeModelsEndpoint('custom', cleanKey, baseUrl);
    if (probe.ok) {
      return {
        matched: true,
        status: 'active',
        provider: 'custom',
        providerLabel: AI_PROVIDERS.custom.label,
        model: probe.model,
        availableModels: probe.availableModels,
        capabilities: AI_PROVIDERS.custom.capabilities,
        latencyMs: probe.latencyMs,
        message: `Đã nhận diện: ${AI_PROVIDERS.custom.label} • ${probe.model} • ${probe.latencyMs}ms`,
      };
    }
    return {
      matched: false,
      status: probe.status === 429 ? 'quota_exceeded' : probe.status === 401 || probe.status === 403 ? 'invalid' : 'network_error',
      provider: 'custom',
      providerLabel: AI_PROVIDERS.custom.label,
      availableModels: AI_PROVIDERS.custom.fallbackModels,
      capabilities: AI_PROVIDERS.custom.capabilities,
      latencyMs: probe.latencyMs,
      message: probe.error || 'Không thể kết nối Endpoint tùy chỉnh.',
    };
  }

  const stage1 = classifyKeyPrefix(cleanKey);
  const candidates = explicitProvider ? [explicitProvider] : stage1.candidates;

  if (!candidates || candidates.length === 0) {
    return {
      matched: false,
      status: 'invalid',
      provider: null,
      providerLabel: 'Không xác định',
      availableModels: [],
      capabilities: { text: false, vision: false, audio: false },
      latencyMs: Date.now() - startedAt,
      message: 'Không nhận diện được nhà cung cấp từ khóa API này.',
    };
  }

  // Vertex Express AQ. or Perplexity (no standard GET /models): 1-token fallback probe
  if (candidates.length === 1) {
    const single = candidates[0];
    const cfg = getProviderConfig(single);
    if (single === 'gemini' && cleanKey.startsWith('AQ.')) {
      const probeStart = Date.now();
      for (const m of cfg.fallbackModels.slice(0, 3)) {
        try {
          const r = await fetch(
            `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
              body: JSON.stringify({
                contents: [{ parts: [{ text: 'OK' }] }],
                generationConfig: { maxOutputTokens: 1 },
              }),
              signal: AbortSignal.timeout(DISCOVER_TIMEOUT_MS),
            },
          );
          if (r.ok) {
            const latencyMs = Math.max(1, Date.now() - probeStart);
            return {
              matched: true,
              status: 'active',
              provider: 'gemini',
              providerLabel: cfg.label,
              model: m,
              availableModels: cfg.fallbackModels,
              capabilities: cfg.capabilities,
              latencyMs,
              message: `Đã nhận diện: ${cfg.label} • ${m} • ${latencyMs}ms`,
            };
          }
          if (r.status === 429) {
            return {
              matched: true,
              status: 'quota_exceeded',
              provider: 'gemini',
              providerLabel: cfg.label,
              model: m,
              availableModels: cfg.fallbackModels,
              capabilities: cfg.capabilities,
              latencyMs: Math.max(1, Date.now() - probeStart),
              message: 'Đã nhận diện Google Gemini (Vertex Express) nhưng khóa đang hết hạn mức (429).',
            };
          }
        } catch (_) {}
      }
      return {
        matched: false,
        status: 'invalid',
        provider: 'gemini',
        providerLabel: cfg.label,
        availableModels: cfg.fallbackModels,
        capabilities: cfg.capabilities,
        latencyMs: Date.now() - startedAt,
        message: 'Khóa Vertex AI Express (AQ.) không hợp lệ hoặc không phản hồi.',
      };
    }

    if (!cfg.supportsModelsEndpoint) {
      const probeStart = Date.now();
      const textProbe = await invokeProviderText({
        provider: single,
        apiKey: cleanKey,
        model: cfg.defaultModel,
        userPrompt: 'OK',
        maxTokens: 1,
        temperature: 0,
        timeoutMs: DISCOVER_TIMEOUT_MS,
      });
      const latencyMs = Math.max(1, Date.now() - probeStart);
      if (textProbe.ok) {
        return {
          matched: true,
          status: 'active',
          provider: single,
          providerLabel: cfg.label,
          model: cfg.defaultModel,
          availableModels: cfg.fallbackModels,
          capabilities: cfg.capabilities,
          latencyMs,
          message: `Đã nhận diện: ${cfg.label} • ${cfg.defaultModel} • ${latencyMs}ms`,
        };
      }
      return {
        matched: textProbe.status === 429,
        status: textProbe.status === 429 ? 'quota_exceeded' : textProbe.status === 401 || textProbe.status === 403 ? 'invalid' : 'network_error',
        provider: single,
        providerLabel: cfg.label,
        model: cfg.defaultModel,
        availableModels: cfg.fallbackModels,
        capabilities: cfg.capabilities,
        latencyMs,
        message: textProbe.error || `Không thể xác thực khóa ${cfg.label}.`,
      };
    }
  }

  // Parallel zero-token GET /models race across candidates (1 candidate or ambiguous group)
  const results = await Promise.all(
    candidates.map((cand) => probeModelsEndpoint(cand, cleanKey, baseUrl, DISCOVER_TIMEOUT_MS)),
  );

  const winner = results.find((r) => r.ok);
  if (winner) {
    return {
      matched: true,
      status: 'active',
      provider: winner.provider,
      providerLabel: winner.providerLabel,
      model: winner.model,
      availableModels: winner.availableModels,
      capabilities: winner.capabilities,
      latencyMs: winner.latencyMs,
      message: `Đã nhận diện: ${winner.providerLabel} • ${winner.model} • ${winner.latencyMs}ms`,
    };
  }

  const quotaHit = results.find((r) => r.status === 429);
  if (quotaHit) {
    const cfg = getProviderConfig(quotaHit.provider);
    return {
      matched: true,
      status: 'quota_exceeded',
      provider: quotaHit.provider,
      providerLabel: cfg.label,
      model: cfg.defaultModel,
      availableModels: cfg.fallbackModels,
      capabilities: cfg.capabilities,
      latencyMs: quotaHit.latencyMs,
      message: `Đã nhận diện: ${cfg.label} (đang giới hạn hạn mức 429).`,
    };
  }

  const authFail = results.find((r) => r.status === 401 || r.status === 403);
  const fallbackProvider = explicitProvider || stage1.provider || candidates[0];
  const fallbackCfg = getProviderConfig(fallbackProvider);
  if (authFail) {
    return {
      matched: false,
      status: 'invalid',
      provider: fallbackProvider,
      providerLabel: fallbackCfg.label,
      model: fallbackCfg.defaultModel,
      availableModels: fallbackCfg.fallbackModels,
      capabilities: fallbackCfg.capabilities,
      latencyMs: Date.now() - startedAt,
      message:
        candidates.length > 1
          ? 'Khóa API không được chấp nhận bởi các nhà cung cấp tương ứng. Hãy kiểm tra lại khóa hoặc chọn Endpoint tùy chỉnh.'
          : `Khóa ${fallbackCfg.label} không hợp lệ hoặc đã bị thu hồi.`,
    };
  }

  return {
    matched: false,
    status: 'network_error',
    provider: fallbackProvider,
    providerLabel: fallbackCfg.label,
    model: fallbackCfg.defaultModel,
    availableModels: fallbackCfg.fallbackModels,
    capabilities: fallbackCfg.capabilities,
    latencyMs: Date.now() - startedAt,
    message: 'Không thể kết nối tới nhà cung cấp AI (lỗi mạng hoặc quá thời gian).',
  };
}

async function verifyNonGeminiKey({ provider, apiKey, model, baseUrl }) {
  const cfg = getProviderConfig(provider);
  const startedAt = Date.now();

  let availableModels = [...cfg.fallbackModels];
  let chosenModel = sanitizeModelId(model) || cfg.defaultModel;

  if (cfg.supportsModelsEndpoint) {
    const disc = await probeModelsEndpoint(provider, apiKey, baseUrl, 5000);
    if (disc.ok) {
      availableModels = disc.availableModels;
      if (!sanitizeModelId(model) || !availableModels.includes(chosenModel)) {
        chosenModel = availableModels[0] || cfg.defaultModel;
      }
      return {
        httpStatus: 200,
        body: {
          success: true,
          status: 'active',
          provider,
          providerLabel: cfg.label,
          model: chosenModel,
          availableModels,
          capabilities: cfg.capabilities,
          latencyMs: disc.latencyMs,
          message: `Khóa hoạt động thực tế (${cfg.label} • ${chosenModel} • ${disc.latencyMs}ms)`,
        },
      };
    }
    if (disc.status === 429) {
      return {
        httpStatus: 200,
        body: {
          success: false,
          status: 'quota_exceeded',
          provider,
          providerLabel: cfg.label,
          model: chosenModel,
          availableModels,
          capabilities: cfg.capabilities,
          latencyMs: disc.latencyMs,
          message: 'Hết hạn mức yêu cầu (Quota 429) - Hệ thống sẽ tự động chuyển khóa dự phòng.',
        },
      };
    }
    if (disc.status === 401 || disc.status === 403) {
      return {
        httpStatus: 400,
        body: {
          success: false,
          status: 'invalid',
          provider,
          providerLabel: cfg.label,
          latencyMs: disc.latencyMs,
          message: `Khóa ${cfg.label} không hợp lệ hoặc đã bị thu hồi.`,
        },
      };
    }
    if (disc.status === 400) {
      return {
        httpStatus: 400,
        body: {
          success: false,
          status: 'invalid',
          provider,
          providerLabel: cfg.label,
          latencyMs: disc.latencyMs,
          message: disc.error || 'Cấu hình endpoint không hợp lệ.',
        },
      };
    }
  }

  // Fallback lightweight 1-token inference probe (e.g. Perplexity or custom gateway without /models)
  const probe = await invokeProviderText({
    provider,
    apiKey,
    model: chosenModel,
    baseUrl,
    userPrompt: 'OK',
    maxTokens: 1,
    temperature: 0,
    timeoutMs: 8000,
  });
  const latencyMs = Math.max(1, Date.now() - startedAt);
  if (probe.ok) {
    return {
      httpStatus: 200,
      body: {
        success: true,
        status: 'active',
        provider,
        providerLabel: cfg.label,
        model: chosenModel,
        availableModels,
        capabilities: cfg.capabilities,
        latencyMs,
        message: `Khóa hoạt động thực tế (${cfg.label} • ${chosenModel} • ${latencyMs}ms)`,
      },
    };
  }
  if (probe.status === 429) {
    return {
      httpStatus: 200,
      body: {
        success: false,
        status: 'quota_exceeded',
        provider,
        providerLabel: cfg.label,
        latencyMs,
        message: 'Hết hạn mức yêu cầu (Quota 429) - Hệ thống sẽ tự động chuyển khóa dự phòng.',
      },
    };
  }
  if (probe.status === 401 || probe.status === 403) {
    return {
      httpStatus: 400,
      body: {
        success: false,
        status: 'invalid',
        provider,
        providerLabel: cfg.label,
        latencyMs,
        message: `Khóa ${cfg.label} không hợp lệ hoặc đã bị thu hồi.`,
      },
    };
  }
  return {
    httpStatus: 503,
    body: {
      success: false,
      status: 'network_error',
      provider,
      providerLabel: cfg.label,
      latencyMs,
      message: probe.error || `Không thể kết nối tới ${cfg.label}.`,
    },
  };
}

module.exports = {
  sanitizeModelId,
  probeModelsEndpoint,
  discoverApiKeyOnServer,
  verifyNonGeminiKey,
  invokeProviderText,
  invokeProviderVision,
  invokeProviderAudio,
};
