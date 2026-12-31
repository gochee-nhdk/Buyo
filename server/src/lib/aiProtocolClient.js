'use strict';

const {
  AI_PROVIDERS,
  isValidProviderId,
  getProviderConfig,
  classifyKeyPrefix,
  getAllowedAiBaseUrlMap,
  resolveProviderBaseUrl,
  getProviderProbeTargets,
  rankDiscoveredModels,
  redactAllProviderSecrets,
} = require('./aiProviders');

const DISCOVER_TIMEOUT_MS = 6500;
const QUOTA_OR_BALANCE_MESSAGE = 'Khóa hợp lệ nhưng tài khoản đang hết số dư hoặc chạm hạn mức';
const SAFE_MODEL_ID_RE = /^[a-zA-Z0-9._:/-]{1,160}$/;
const ALLOWED_ENDPOINT_PATHS = Object.freeze({
  authKey: '/auth/key',
  models: '/models',
  messages: '/messages',
  chatCompletions: '/chat/completions',
  audioTranscriptions: '/audio/transcriptions',
});

function fetchAllowedAiEndpoint(resolvedBaseUrl, endpointKey, init) {
  const allowedPath = Object.prototype.hasOwnProperty.call(ALLOWED_ENDPOINT_PATHS, endpointKey)
    ? ALLOWED_ENDPOINT_PATHS[endpointKey]
    : null;
  if (!allowedPath) {
    throw new Error('Endpoint AI không nằm trong danh sách cho phép.');
  }
  const allowedMap = getAllowedAiBaseUrlMap();
  const cleanBaseUrl = allowedMap.get(String(resolvedBaseUrl || ''));
  if (!cleanBaseUrl) {
    throw new Error('Base URL không nằm trong danh sách nhà cung cấp AI được phép.');
  }
  const safeUrl = `${cleanBaseUrl}${allowedPath}`;
  return fetch(safeUrl, { ...init, redirect: 'error' });
}

function isAuthRejectionMessage(msg) {
  return /api.?key|unauthoriz|unauthenticat|invalid.?token|invalid.?credential|permission.?denied|forbidden|auth/i.test(
    String(msg || ''),
  );
}

function isInvalidModelAuthProof(status, errorMessage) {
  const msg = String(errorMessage || '').toLowerCase();
  if (isAuthRejectionMessage(msg)) return false;
  if (status === 404) {
    return /model|not.?found|does not exist|no such|unknown/i.test(msg) || !msg || msg === 'http 404';
  }
  if (status === 400) {
    return /model|unsupported|invalid_request_error|not.?found|does not exist|decommissioned|deprecated/i.test(msg);
  }
  return false;
}

function sanitizeModelId(model) {
  const clean = String(model || '').trim();
  return SAFE_MODEL_ID_RE.test(clean) ? clean : '';
}

function isOpenAiReasoningOrNextGenModel(model) {
  const clean = String(model || '').trim().toLowerCase();
  const bare = clean.includes('/') ? clean.slice(clean.lastIndexOf('/') + 1) : clean;
  return /^(?:gpt-5|o1|o3|o4)(?:[-.]|$)/.test(bare);
}

function createTimeoutSignal(timeoutMs, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const err = new Error('Request timed out');
    err.name = 'TimeoutError';
    controller.abort(err);
  }, Math.max(100, Number(timeoutMs) || DISCOVER_TIMEOUT_MS));

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

function buildProviderHeaders(providerId, apiKey) {
  const cfg = getProviderConfig(providerId);
  if (cfg.protocol === 'gemini') {
    return { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey };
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

function buildOpenAiChatBody({ model, messages, maxTokens, temperature, responseMimeType, provider }) {
  const safeMax = Math.max(1, Number(maxTokens) || 2048);
  const reasoning = isOpenAiReasoningOrNextGenModel(model);
  const body = { model, messages };
  if (reasoning) {
    body.max_completion_tokens = safeMax;
  } else {
    body.max_tokens = safeMax;
    if (typeof temperature === 'number') {
      body.temperature = temperature;
    }
  }
  if (responseMimeType === 'application/json' && provider !== 'perplexity' && !String(model || '').toLowerCase().includes('reasoner')) {
    body.response_format = { type: 'json_object' };
  }
  return body;
}

function buildCompatRetryBody(originalBody, errorMessage) {
  const msg = String(errorMessage || '').toLowerCase();
  const next = { ...originalBody };
  let changed = false;

  if (next.max_tokens !== undefined && (/max_completion_tokens/.test(msg) || /unsupported parameter.*max_tokens/.test(msg))) {
    next.max_completion_tokens = next.max_tokens;
    delete next.max_tokens;
    changed = true;
  } else if (next.max_completion_tokens !== undefined && /max_completion_tokens/.test(msg)) {
    next.max_tokens = next.max_completion_tokens;
    delete next.max_completion_tokens;
    changed = true;
  }

  if (next.temperature !== undefined && /temperature/.test(msg)) {
    delete next.temperature;
    changed = true;
  }

  if (next.response_format !== undefined && (/response_format|json_object|json mode|structured/.test(msg) || !changed)) {
    delete next.response_format;
    changed = true;
  }

  return changed ? next : null;
}

async function probeModelsEndpoint(
  providerId,
  apiKey,
  customBaseUrl,
  timeoutMs = DISCOVER_TIMEOUT_MS,
  externalSignal,
) {
  const cfg = getProviderConfig(providerId);
  const resolved = resolveProviderBaseUrl(providerId, customBaseUrl);
  if (!resolved.ok) {
    return { ok: false, provider: providerId, status: 400, error: resolved.error, latencyMs: 0 };
  }
  const startedAt = Date.now();
  const timeout = createTimeoutSignal(timeoutMs, externalSignal);

  try {
    // OpenRouter /models is public (returns 200 even for fake keys): verify real auth via /auth/key first.
    if (providerId === 'openrouter') {
      const authRes = await fetchAllowedAiEndpoint(resolved.url, 'authKey', {
        method: 'GET',
        headers: buildProviderHeaders(providerId, apiKey),
        signal: timeout.signal,
      });
      if (!authRes.ok) {
        const latencyMs = Math.max(1, Date.now() - startedAt);
        if (authRes.status === 402 || authRes.status === 429) {
          return {
            ok: true,
            quotaLimited: true,
            status: authRes.status,
            provider: providerId,
            providerLabel: cfg.label,
            model: cfg.defaultModel,
            availableModels: [...cfg.fallbackModels],
            capabilities: cfg.capabilities,
            latencyMs,
            resolvedBaseUrl: resolved.url,
            error: QUOTA_OR_BALANCE_MESSAGE,
          };
        }
        const errJson = await authRes.json().catch(() => ({}));
        const errMsg = errJson?.error?.message || errJson?.message || `HTTP ${authRes.status}`;
        return {
          ok: false,
          provider: providerId,
          status: authRes.status,
          error: redactAllProviderSecrets(errMsg),
          latencyMs,
          resolvedBaseUrl: resolved.url,
        };
      }
    }

    const res = await fetchAllowedAiEndpoint(resolved.url, 'models', {
      method: 'GET',
      headers: buildProviderHeaders(providerId, apiKey),
      signal: timeout.signal,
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
        resolvedBaseUrl: resolved.url,
      };
    }

    if (res.status === 402 || res.status === 429) {
      return {
        ok: true,
        quotaLimited: true,
        status: res.status,
        provider: providerId,
        providerLabel: cfg.label,
        model: cfg.defaultModel,
        availableModels: [...cfg.fallbackModels],
        capabilities: cfg.capabilities,
        latencyMs,
        resolvedBaseUrl: resolved.url,
        error: QUOTA_OR_BALANCE_MESSAGE,
      };
    }

    // Restricted-scope key fallback (e.g. OpenAI sk-proj- without api.model.read returning 403, or gateways returning 404/400 on /models)
    if (
      (res.status === 403 || res.status === 404 || (res.status === 400 && !cfg.supportsModelsEndpoint)) &&
      providerId !== 'gemini' &&
      providerId !== 'openrouter' &&
      !externalSignal?.aborted
    ) {
      const fallbackCandidates = Array.from(
        new Set([cfg.defaultModel, ...(cfg.fallbackModels || [])]),
      )
        .filter(Boolean)
        .slice(0, 2);
      let authProvenByModelError = false;

      for (const candidateModel of fallbackCandidates) {
        if (externalSignal?.aborted) break;
        const remaining = Math.max(1500, timeoutMs - (Date.now() - startedAt));
        const fallbackProbe = await invokeProviderText({
          provider: providerId,
          apiKey,
          model: candidateModel,
          baseUrl: resolved.url,
          userPrompt: 'OK',
          maxTokens: 1,
          temperature: 0,
          timeoutMs: remaining,
          externalSignal,
        });
        const totalLatency = Math.max(1, Date.now() - startedAt);
        if (fallbackProbe.ok) {
          return {
            ok: true,
            provider: providerId,
            providerLabel: cfg.label,
            model: candidateModel,
            availableModels: [...cfg.fallbackModels],
            capabilities: cfg.capabilities,
            latencyMs: totalLatency,
            resolvedBaseUrl: resolved.url,
          };
        }
        if (fallbackProbe.status === 402 || fallbackProbe.status === 429) {
          return {
            ok: true,
            quotaLimited: true,
            status: fallbackProbe.status,
            provider: providerId,
            providerLabel: cfg.label,
            model: candidateModel,
            availableModels: [...cfg.fallbackModels],
            capabilities: cfg.capabilities,
            latencyMs: totalLatency,
            resolvedBaseUrl: resolved.url,
            error: QUOTA_OR_BALANCE_MESSAGE,
          };
        }
        if (isInvalidModelAuthProof(fallbackProbe.status, fallbackProbe.error)) {
          authProvenByModelError = true;
          continue;
        }
        if (fallbackProbe.status === 401 || fallbackProbe.status === 403) {
          break;
        }
      }

      if (authProvenByModelError) {
        return {
          ok: true,
          authProvenByFallback: true,
          provider: providerId,
          providerLabel: cfg.label,
          model: cfg.defaultModel,
          availableModels: [...cfg.fallbackModels],
          capabilities: cfg.capabilities,
          latencyMs: Math.max(1, Date.now() - startedAt),
          resolvedBaseUrl: resolved.url,
        };
      }
    }

    const errJson = await res.json().catch(() => ({}));
    const errMsg = errJson?.error?.message || errJson?.message || `HTTP ${res.status}`;
    return {
      ok: false,
      provider: providerId,
      status: res.status,
      error: redactAllProviderSecrets(errMsg),
      latencyMs,
      resolvedBaseUrl: resolved.url,
    };
  } catch (err) {
    return {
      ok: false,
      provider: providerId,
      status: 0,
      error: redactAllProviderSecrets(err?.message || 'Timeout kết nối'),
      latencyMs: Math.max(1, Date.now() - startedAt),
      resolvedBaseUrl: resolved.url,
    };
  } finally {
    timeout.cleanup();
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
  externalSignal,
}) {
  const cfg = getProviderConfig(provider);
  const resolved = resolveProviderBaseUrl(provider, baseUrl);
  if (!resolved.ok) return { ok: false, status: 400, error: resolved.error };
  const activeModel = sanitizeModelId(model) || cfg.defaultModel;
  const headers = buildProviderHeaders(provider, apiKey);
  const timeout = createTimeoutSignal(timeoutMs, externalSignal);

  try {
    if (cfg.protocol === 'anthropic') {
      const res = await fetchAllowedAiEndpoint(resolved.url, 'messages', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: activeModel,
          max_tokens: Math.max(1, maxTokens),
          temperature,
          ...(systemPrompt ? { system: systemPrompt } : {}),
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: timeout.signal,
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        return { ok: false, status: res.status, error: redactAllProviderSecrets(errJson?.error?.message || `HTTP ${res.status}`) };
      }
      const data = await res.json();
      const text = (Array.isArray(data?.content) ? data.content : [])
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
        .trim();
      return { ok: true, text, model: activeModel, provider };
    }

    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push({ role: 'user', content: userPrompt });
    const body = buildOpenAiChatBody({
      model: activeModel,
      messages,
      maxTokens,
      temperature,
      responseMimeType,
      provider,
    });

    let res = await fetchAllowedAiEndpoint(resolved.url, 'chatCompletions', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: timeout.signal,
    });

    if (res.status === 400) {
      const firstErrJson = await res.json().catch(() => ({}));
      const firstErrMsg = firstErrJson?.error?.message || firstErrJson?.message || 'HTTP 400';
      const retryBody = buildCompatRetryBody(body, firstErrMsg);
      if (retryBody) {
        res = await fetchAllowedAiEndpoint(resolved.url, 'chatCompletions', {
          method: 'POST',
          headers,
          body: JSON.stringify(retryBody),
          signal: timeout.signal,
        });
      } else {
        return { ok: false, status: 400, error: redactAllProviderSecrets(firstErrMsg) };
      }
    }

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      return { ok: false, status: res.status, error: redactAllProviderSecrets(errJson?.error?.message || errJson?.message || `HTTP ${res.status}`) };
    }
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    return { ok: true, text, model: activeModel, provider };
  } catch (err) {
    return { ok: false, status: 0, error: redactAllProviderSecrets(err?.message || 'Lỗi kết nối nhà cung cấp AI'), err };
  } finally {
    timeout.cleanup();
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
  externalSignal,
}) {
  const cfg = getProviderConfig(provider);
  if (!cfg.capabilities.vision) {
    return { ok: false, status: 400, error: `${cfg.label} không hỗ trợ nhận diện ảnh (Vision/OCR).` };
  }
  const resolved = resolveProviderBaseUrl(provider, baseUrl);
  if (!resolved.ok) return { ok: false, status: 400, error: resolved.error };
  const activeModel = sanitizeModelId(model) || cfg.defaultModel;
  const headers = buildProviderHeaders(provider, apiKey);
  const timeout = createTimeoutSignal(timeoutMs, externalSignal);

  try {
    if (cfg.protocol === 'anthropic') {
      const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
      const res = await fetchAllowedAiEndpoint(resolved.url, 'messages', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: activeModel,
          max_tokens: maxTokens,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: normalizedMime, data: base64Data } },
                { type: 'text', text: prompt },
              ],
            },
          ],
        }),
        signal: timeout.signal,
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        return { ok: false, status: res.status, error: redactAllProviderSecrets(errJson?.error?.message || `HTTP ${res.status}`) };
      }
      const data = await res.json();
      const text = (Array.isArray(data?.content) ? data.content : [])
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
        .trim();
      return { ok: true, text, model: activeModel, provider };
    }

    const visionMessages = [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } },
        ],
      },
    ];
    const body = buildOpenAiChatBody({
      model: activeModel,
      messages: visionMessages,
      maxTokens,
      temperature: 0.1,
      provider,
    });

    let res = await fetchAllowedAiEndpoint(resolved.url, 'chatCompletions', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: timeout.signal,
    });
    if (res.status === 400) {
      const firstErrJson = await res.json().catch(() => ({}));
      const firstErrMsg = firstErrJson?.error?.message || firstErrJson?.message || 'HTTP 400';
      const retryBody = buildCompatRetryBody(body, firstErrMsg);
      if (retryBody) {
        res = await fetchAllowedAiEndpoint(resolved.url, 'chatCompletions', {
          method: 'POST',
          headers,
          body: JSON.stringify(retryBody),
          signal: timeout.signal,
        });
      } else {
        return { ok: false, status: 400, error: redactAllProviderSecrets(firstErrMsg) };
      }
    }
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      return { ok: false, status: res.status, error: redactAllProviderSecrets(errJson?.error?.message || errJson?.message || `HTTP ${res.status}`) };
    }
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    return { ok: true, text, model: activeModel, provider };
  } catch (err) {
    return { ok: false, status: 0, error: redactAllProviderSecrets(err?.message || 'Lỗi kết nối Vision AI'), err };
  } finally {
    timeout.cleanup();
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
  externalSignal,
}) {
  const cfg = getProviderConfig(provider);
  if (!cfg.capabilities.audio) {
    return { ok: false, status: 400, error: `${cfg.label} không hỗ trợ chuyển đổi giọng nói.` };
  }
  const resolved = resolveProviderBaseUrl(provider, baseUrl);
  if (!resolved.ok) return { ok: false, status: 400, error: resolved.error };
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
  const timeout = createTimeoutSignal(timeoutMs, externalSignal);

  try {
    const buffer = Buffer.from(base64Data, 'base64');
    const blob = new Blob([buffer], { type: mimeType });
    const formData = new FormData();
    formData.append('file', blob, `audio.${ext}`);
    formData.append('model', audioModel);
    if (language && language !== 'auto') {
      formData.append('language', String(language).split('-')[0].toLowerCase());
    }
    const res = await fetchAllowedAiEndpoint(resolved.url, 'audioTranscriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: formData,
      signal: timeout.signal,
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      return { ok: false, status: res.status, error: redactAllProviderSecrets(errJson?.error?.message || errJson?.message || `HTTP ${res.status}`) };
    }
    const data = await res.json();
    const text = String(data?.text || '').trim();
    return { ok: true, text, model: audioModel, provider };
  } catch (err) {
    return { ok: false, status: 0, error: redactAllProviderSecrets(err?.message || 'Lỗi chuyển đổi giọng nói'), err };
  } finally {
    timeout.cleanup();
  }
}

async function raceCandidateTargets(targets, cleanKey, timeoutMs = DISCOVER_TIMEOUT_MS) {
  const raceController = new AbortController();
  const settledResults = [];
  const prioritizedTargets = [
    ...targets.filter((t) => !t.isRegionalVariant),
    ...targets.filter((t) => t.isRegionalVariant),
  ];

  return new Promise((resolve) => {
    let remaining = prioritizedTargets.length;
    let resolvedEarly = false;

    if (remaining === 0) {
      resolve({ winner: null, results: [] });
      return;
    }

    for (const target of prioritizedTargets) {
      probeModelsEndpoint(target.provider, cleanKey, target.baseUrl, timeoutMs, raceController.signal)
        .then((res) => {
          const enriched = {
            ...res,
            isRegionalVariant: target.isRegionalVariant,
            resolvedBaseUrl: res.resolvedBaseUrl || target.baseUrl,
          };
          settledResults.push(enriched);

          if (!resolvedEarly && enriched.ok && !enriched.quotaLimited) {
            resolvedEarly = true;
            raceController.abort();
            resolve({ winner: enriched, results: settledResults });
            return;
          }
          remaining -= 1;
          if (!resolvedEarly && remaining === 0) {
            resolve({ winner: null, results: settledResults });
          }
        })
        .catch(() => {
          remaining -= 1;
          if (!resolvedEarly && remaining === 0) {
            resolve({ winner: null, results: settledResults });
          }
        });
    }
  });
}

async function discoverApiKeyOnServer({ apiKey, provider, baseUrl }) {
  const cleanKey = String(apiKey || '').trim();
  const startedAt = Date.now();
  let explicitProvider = isValidProviderId(provider) ? provider : null;
  if (!explicitProvider && baseUrl && String(baseUrl).trim()) explicitProvider = 'custom';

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
    const probe = await probeModelsEndpoint('custom', cleanKey, baseUrl, DISCOVER_TIMEOUT_MS);
    if (probe.ok) {
      return {
        matched: true,
        status: probe.quotaLimited ? 'quota_exceeded' : 'active',
        provider: 'custom',
        providerLabel: AI_PROVIDERS.custom.label,
        model: probe.model,
        availableModels: probe.availableModels,
        capabilities: AI_PROVIDERS.custom.capabilities,
        latencyMs: probe.latencyMs,
        resolvedBaseUrl: probe.resolvedBaseUrl || check.url,
        message: probe.quotaLimited
          ? QUOTA_OR_BALANCE_MESSAGE
          : `Đã nhận diện: ${AI_PROVIDERS.custom.label} • ${probe.model} • ${probe.latencyMs}ms`,
      };
    }
    if (probe.status === 402 || probe.status === 429) {
      return {
        matched: true,
        status: 'quota_exceeded',
        provider: 'custom',
        providerLabel: AI_PROVIDERS.custom.label,
        model: AI_PROVIDERS.custom.defaultModel,
        availableModels: AI_PROVIDERS.custom.fallbackModels,
        capabilities: AI_PROVIDERS.custom.capabilities,
        latencyMs: probe.latencyMs,
        resolvedBaseUrl: probe.resolvedBaseUrl || check.url,
        message: QUOTA_OR_BALANCE_MESSAGE,
      };
    }
    return {
      matched: false,
      status: probe.status === 401 || probe.status === 403 ? 'invalid' : 'network_error',
      provider: 'custom',
      providerLabel: AI_PROVIDERS.custom.label,
      availableModels: [],
      capabilities: AI_PROVIDERS.custom.capabilities,
      latencyMs: probe.latencyMs,
      message: probe.error || 'Không thể kết nối Endpoint tùy chỉnh.',
    };
  }

  const stage1 = classifyKeyPrefix(cleanKey);
  // A secret must never be used to probe unrelated providers. Prefix matches
  // marked ambiguous/unknown are only suggestions; require explicit selection.
  if (!explicitProvider && stage1.confidence !== 'exact') {
    return {
      matched: false,
      status: 'invalid',
      provider: null,
      providerLabel: 'Chưa chọn nhà cung cấp',
      availableModels: [],
      capabilities: { text: false, vision: false, audio: false },
      latencyMs: Date.now() - startedAt,
      message: 'Tiền tố khóa không xác định duy nhất nhà cung cấp. Hãy chọn đúng nhà cung cấp trước khi kiểm tra để tránh gửi khóa sang dịch vụ khác.',
    };
  }
  const candidates = explicitProvider ? [explicitProvider] : [stage1.provider].filter(Boolean);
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

  if (candidates.length === 1) {
    const single = candidates[0];
    const cfg = getProviderConfig(single);
    if (single === 'gemini' && cleanKey.startsWith('AQ.')) {
      // AQ is Google's authorization-key format for both Gemini API and Vertex.
      const endpoints = [
        (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
        (m) => `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
      ];
      let rejectedEndpoints = 0;
      const unavailable = (status, message) => ({
        matched: false, status, provider: 'gemini', providerLabel: cfg.label,
        availableModels: [], capabilities: cfg.capabilities, latencyMs: Date.now() - startedAt, message,
      });
      for (const buildUrl of endpoints) {
        for (const m of cfg.fallbackModels.slice(0, 3)) {
          const probeStart = Date.now();
          const timeout = createTimeoutSignal(DISCOVER_TIMEOUT_MS);
          try {
            const r = await fetch(buildUrl(m), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
              body: JSON.stringify({ contents: [{ parts: [{ text: 'OK' }] }], generationConfig: { maxOutputTokens: 1 } }),
              signal: timeout.signal,
              redirect: 'error',
            });
            const latencyMs = Math.max(1, Date.now() - probeStart);
            if (r.ok || r.status === 402 || r.status === 429) {
              return {
                matched: true, status: r.ok ? 'active' : 'quota_exceeded', provider: 'gemini',
                providerLabel: cfg.label, model: m, availableModels: cfg.fallbackModels,
                capabilities: cfg.capabilities, latencyMs,
                message: r.ok ? `Đã nhận diện: ${cfg.label} • ${m} • ${latencyMs}ms` : QUOTA_OR_BALANCE_MESSAGE,
              };
            }
            if (r.status === 401 || r.status === 403) { rejectedEndpoints++; break; }
            if (![400, 404, 422].includes(r.status)) {
              return unavailable('network_error', 'Không xác nhận được phản hồi từ Google; không tự động gửi lại.');
            }
          } catch (_) {
            return unavailable('network_error', 'Không xác nhận được phản hồi từ Google; không tự động gửi lại.');
          } finally {
            timeout.cleanup();
          }
        }
      }
      return rejectedEndpoints === endpoints.length
        ? unavailable('invalid', 'Khóa Google (AQ.) bị cả hai dịch vụ từ chối xác thực hoặc cấp quyền.')
        : unavailable('network_error', 'Chưa xác nhận được mô hình Google tương thích.');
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
      if (textProbe.ok || isInvalidModelAuthProof(textProbe.status, textProbe.error)) {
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
      if (textProbe.status === 402 || textProbe.status === 429) {
        return {
          matched: true,
          status: 'quota_exceeded',
          provider: single,
          providerLabel: cfg.label,
          model: cfg.defaultModel,
          availableModels: cfg.fallbackModels,
          capabilities: cfg.capabilities,
          latencyMs,
          message: QUOTA_OR_BALANCE_MESSAGE,
        };
      }
      return {
        matched: false,
        status: textProbe.status === 401 || textProbe.status === 403 ? 'invalid' : 'network_error',
        provider: single,
        providerLabel: cfg.label,
        availableModels: [],
        capabilities: cfg.capabilities,
        latencyMs,
        message: textProbe.error || `Không thể xác thực khóa ${cfg.label}.`,
      };
    }
  }

  // Probe only the selected/uniquely identified provider (including its own regional endpoints).
  const targets = candidates.flatMap((cand) => getProviderProbeTargets(cand, baseUrl));
  const { winner, results } = await raceCandidateTargets(targets, cleanKey, DISCOVER_TIMEOUT_MS);

  if (winner) {
    const cfg = getProviderConfig(winner.provider);
    const resolvedBaseUrl =
      winner.resolvedBaseUrl && winner.resolvedBaseUrl !== cfg.baseUrl ? winner.resolvedBaseUrl : undefined;
    return {
      matched: true,
      status: 'active',
      provider: winner.provider,
      providerLabel: winner.providerLabel,
      model: winner.model,
      availableModels: winner.availableModels,
      capabilities: winner.capabilities,
      latencyMs: winner.latencyMs,
      ...(resolvedBaseUrl ? { resolvedBaseUrl } : {}),
      message: `Đã nhận diện: ${winner.providerLabel} • ${winner.model} • ${winner.latencyMs}ms`,
    };
  }

  const quotaHit = results.find((r) => r.quotaLimited || r.status === 402 || r.status === 429);
  if (quotaHit) {
    const cfg = getProviderConfig(quotaHit.provider);
    const resolvedBaseUrl =
      quotaHit.resolvedBaseUrl && quotaHit.resolvedBaseUrl !== cfg.baseUrl ? quotaHit.resolvedBaseUrl : undefined;
    return {
      matched: true,
      status: 'quota_exceeded',
      provider: quotaHit.provider,
      providerLabel: cfg.label,
      model: cfg.defaultModel,
      availableModels: cfg.fallbackModels,
      capabilities: cfg.capabilities,
      latencyMs: quotaHit.latencyMs,
      ...(resolvedBaseUrl ? { resolvedBaseUrl } : {}),
      message: QUOTA_OR_BALANCE_MESSAGE,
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
      availableModels: [],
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
    availableModels: [],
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
    const disc = await probeModelsEndpoint(provider, apiKey, baseUrl, DISCOVER_TIMEOUT_MS);
    if (disc.ok && !disc.quotaLimited) {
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
          ...(disc.resolvedBaseUrl && disc.resolvedBaseUrl !== cfg.baseUrl ? { resolvedBaseUrl: disc.resolvedBaseUrl } : {}),
          message: `Khóa hoạt động thực tế (${cfg.label} • ${chosenModel} • ${disc.latencyMs}ms)`,
        },
      };
    }
    if (disc.quotaLimited || disc.status === 402 || disc.status === 429) {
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
          message: QUOTA_OR_BALANCE_MESSAGE,
        },
      };
    }
    if (disc.status === 401 || disc.status === 403 || disc.status === 400) {
      return {
        httpStatus: 400,
        body: {
          success: false,
          status: 'invalid',
          provider,
          providerLabel: cfg.label,
          latencyMs: disc.latencyMs,
          message: disc.status === 400 ? disc.error || 'Cấu hình endpoint không hợp lệ.' : `Khóa ${cfg.label} không hợp lệ hoặc đã bị thu hồi.`,
        },
      };
    }
  }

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
  if (probe.ok || isInvalidModelAuthProof(probe.status, probe.error)) {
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
  if (probe.status === 402 || probe.status === 429) {
    return {
      httpStatus: 200,
      body: {
        success: false,
        status: 'quota_exceeded',
        provider,
        providerLabel: cfg.label,
        latencyMs,
        message: QUOTA_OR_BALANCE_MESSAGE,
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
  isOpenAiReasoningOrNextGenModel,
  createTimeoutSignal,
  probeModelsEndpoint,
  invokeProviderText,
  invokeProviderVision,
  invokeProviderAudio,
  discoverApiKeyOnServer,
  verifyNonGeminiKey,
};
