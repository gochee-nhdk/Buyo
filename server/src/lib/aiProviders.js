'use strict';

const AI_PROVIDERS = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    fallbackModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-1.5-flash'],
    capabilities: { text: true, vision: true, audio: true },
    supportsModelsEndpoint: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    fallbackModels: ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4o', 'gpt-4.1', 'o4-mini'],
    capabilities: { text: true, vision: true, audio: true },
    supportsModelsEndpoint: true,
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    fallbackModels: ['claude-sonnet-4-5', 'claude-3-7-sonnet-latest', 'claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    fallbackModels: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash', 'anthropic/claude-3.5-sonnet', 'deepseek/deepseek-chat'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    fallbackModels: ['llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.1-8b-instant'],
    capabilities: { text: true, vision: true, audio: true },
    supportsModelsEndpoint: true,
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    fallbackModels: ['deepseek-chat', 'deepseek-reasoner'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
  },
  xai: {
    id: 'xai',
    label: 'xAI Grok',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
    fallbackModels: ['grok-3-mini', 'grok-3', 'grok-2-vision-1212'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral AI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    fallbackModels: ['mistral-small-latest', 'mistral-large-latest', 'pixtral-12b-2409'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  perplexity: {
    id: 'perplexity',
    label: 'Perplexity',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.perplexity.ai',
    defaultModel: 'sonar',
    fallbackModels: ['sonar', 'sonar-pro', 'sonar-reasoning-pro'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: false,
  },
  together: {
    id: 'together',
    label: 'Together AI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    fallbackModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen2.5-72B-Instruct-Turbo'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  fireworks: {
    id: 'fireworks',
    label: 'Fireworks AI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    fallbackModels: ['accounts/fireworks/models/llama-v3p3-70b-instruct', 'accounts/fireworks/models/deepseek-v3'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  cohere: {
    id: 'cohere',
    label: 'Cohere',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    defaultModel: 'command-a-03-2025',
    fallbackModels: ['command-a-03-2025', 'command-r-plus-08-2024', 'command-r-08-2024'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  qwen: {
    id: 'qwen',
    label: 'Alibaba Qwen',
    protocol: 'openai-compatible',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    regionalBaseUrls: [
      'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
    ],
    defaultModel: 'qwen-plus',
    fallbackModels: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen-vl-max'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  moonshot: {
    id: 'moonshot',
    label: 'Moonshot Kimi',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.moonshot.ai/v1',
    regionalBaseUrls: [
      'https://api.moonshot.ai/v1',
      'https://api.moonshot.cn/v1',
    ],
    defaultModel: 'moonshot-v1-8k',
    fallbackModels: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-latest'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  siliconflow: {
    id: 'siliconflow',
    label: 'SiliconFlow',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.com/v1',
    regionalBaseUrls: [
      'https://api.siliconflow.com/v1',
      'https://api.siliconflow.cn/v1',
    ],
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    fallbackModels: ['Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-VL-72B-Instruct'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  novita: {
    id: 'novita',
    label: 'Novita AI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.novita.ai/v3/openai',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct',
    fallbackModels: ['meta-llama/llama-3.3-70b-instruct', 'deepseek/deepseek-v3-0324', 'qwen/qwen-2.5-72b-instruct'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
  },
  minimax: {
    id: 'minimax',
    label: 'MiniMax',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.minimaxi.chat/v1',
    regionalBaseUrls: [
      'https://api.minimaxi.chat/v1',
      'https://api.minimax.io/v1',
    ],
    defaultModel: 'MiniMax-Text-01',
    fallbackModels: ['MiniMax-Text-01', 'abab6.5s-chat'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
  },
  deepinfra: {
    id: 'deepinfra',
    label: 'DeepInfra',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct',
    fallbackModels: ['meta-llama/Llama-3.3-70B-Instruct', 'Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  sambanova: {
    id: 'sambanova',
    label: 'SambaNova',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.sambanova.ai/v1',
    defaultModel: 'Meta-Llama-3.3-70B-Instruct',
    fallbackModels: ['Meta-Llama-3.3-70B-Instruct', 'Llama-4-Maverick-17B-128E-Instruct', 'DeepSeek-V3-0324'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  github: {
    id: 'github',
    label: 'GitHub Models',
    protocol: 'openai-compatible',
    baseUrl: 'https://models.github.ai/inference',
    defaultModel: 'openai/gpt-4o-mini',
    fallbackModels: ['openai/gpt-4o-mini', 'openai/gpt-4o', 'meta/llama-3.3-70b-instruct'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  zhipu: {
    id: 'zhipu',
    label: 'Zhipu GLM',
    protocol: 'openai-compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    fallbackModels: ['glm-4-flash', 'glm-4-plus', 'glm-4v-flash'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  cerebras: {
    id: 'cerebras',
    label: 'Cerebras',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.cerebras.ai/v1',
    defaultModel: 'llama-3.3-70b',
    fallbackModels: ['llama-3.3-70b', 'llama3.1-8b'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
  },
  nvidia: {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    protocol: 'openai-compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'meta/llama-3.3-70b-instruct',
    fallbackModels: ['meta/llama-3.3-70b-instruct', 'nvidia/llama-3.1-nemotron-70b-instruct'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  huggingface: {
    id: 'huggingface',
    label: 'Hugging Face Inference',
    protocol: 'openai-compatible',
    baseUrl: 'https://router.huggingface.co/v1',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    fallbackModels: ['Qwen/Qwen2.5-72B-Instruct', 'meta-llama/Llama-3.3-70B-Instruct'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  replicate: {
    id: 'replicate',
    label: 'Replicate',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.replicate.com/v1',
    defaultModel: 'meta/meta-llama-3-70b-instruct',
    fallbackModels: ['meta/meta-llama-3-70b-instruct', 'anthropic/claude-3.7-sonnet'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  chutes: {
    id: 'chutes',
    label: 'Chutes AI',
    protocol: 'openai-compatible',
    baseUrl: 'https://llm.chutes.ai/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3-0324',
    fallbackModels: ['deepseek-ai/DeepSeek-V3-0324', 'Qwen/Qwen3-235B-A22B'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
  voyage: {
    id: 'voyage',
    label: 'Voyage AI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.voyageai.com/v1',
    defaultModel: 'voyage-3.5',
    fallbackModels: ['voyage-3.5', 'voyage-3-lite'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
  },
  custom: {
    id: 'custom',
    label: 'Endpoint tùy chỉnh',
    protocol: 'openai-compatible',
    baseUrl: '',
    defaultModel: 'gpt-4o-mini',
    fallbackModels: ['gpt-4o-mini'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
  },
};

const BUILTIN_PROVIDER_IDS = new Set(Object.keys(AI_PROVIDERS).filter((k) => k !== 'custom'));

const ZHIPU_DOT_KEY_RE = /^[a-f0-9]{32}\.[A-Za-z0-9]{10,128}$/;
const TOGETHER_HEX64_RE = /^[a-f0-9]{64}$/i;
const MINIMAX_JWT_RE = /^eyJ[A-Za-z0-9_-]{8,512}\.[A-Za-z0-9_-]{8,1024}\.[A-Za-z0-9_-]{8,512}$/;

function isValidProviderId(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AI_PROVIDERS, value);
}

function getProviderConfig(providerId) {
  if (isValidProviderId(providerId)) return AI_PROVIDERS[providerId];
  return AI_PROVIDERS.gemini;
}

function classifyKeyPrefix(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key) return { provider: null, confidence: 'unknown', candidates: [] };
  if (key.startsWith('AIza') || key.startsWith('AQ.')) return { provider: 'gemini', confidence: 'exact', candidates: ['gemini'] };
  if (key.startsWith('sk-ant-')) return { provider: 'anthropic', confidence: 'exact', candidates: ['anthropic'] };
  if (key.startsWith('sk-or-v1-') || key.startsWith('sk-or-')) return { provider: 'openrouter', confidence: 'exact', candidates: ['openrouter'] };
  if (key.startsWith('sk-proj-') || key.startsWith('sk-svcacct-') || key.startsWith('sk-admin-')) {
    return { provider: 'openai', confidence: 'exact', candidates: ['openai'] };
  }
  if (key.startsWith('xai-')) return { provider: 'xai', confidence: 'exact', candidates: ['xai'] };
  if (key.startsWith('gsk_')) return { provider: 'groq', confidence: 'exact', candidates: ['groq'] };
  if (key.startsWith('pplx-')) return { provider: 'perplexity', confidence: 'exact', candidates: ['perplexity'] };
  if (key.startsWith('fw_')) return { provider: 'fireworks', confidence: 'exact', candidates: ['fireworks'] };
  if (key.startsWith('tgp_v1_') || TOGETHER_HEX64_RE.test(key)) return { provider: 'together', confidence: 'exact', candidates: ['together'] };
  if (key.startsWith('csk-')) return { provider: 'cerebras', confidence: 'exact', candidates: ['cerebras'] };
  if (key.startsWith('nvapi-')) return { provider: 'nvidia', confidence: 'exact', candidates: ['nvidia'] };
  if (key.startsWith('hf_')) return { provider: 'huggingface', confidence: 'exact', candidates: ['huggingface'] };
  if (key.startsWith('ghp_') || key.startsWith('github_pat_')) return { provider: 'github', confidence: 'exact', candidates: ['github'] };
  if (key.startsWith('r8_')) return { provider: 'replicate', confidence: 'exact', candidates: ['replicate'] };
  if (key.startsWith('cpk_')) return { provider: 'chutes', confidence: 'exact', candidates: ['chutes'] };
  if (key.startsWith('pa-')) return { provider: 'voyage', confidence: 'exact', candidates: ['voyage'] };
  if (ZHIPU_DOT_KEY_RE.test(key)) return { provider: 'zhipu', confidence: 'exact', candidates: ['zhipu'] };
  if (MINIMAX_JWT_RE.test(key)) return { provider: 'minimax', confidence: 'exact', candidates: ['minimax'] };
  if (key.startsWith('sk-')) {
    return {
      provider: 'openai',
      confidence: 'ambiguous',
      candidates: ['openai', 'deepseek', 'qwen', 'moonshot', 'siliconflow', 'novita', 'minimax', 'openrouter', 'deepinfra'],
    };
  }
  return { provider: null, confidence: 'unknown', candidates: ['mistral', 'cohere', 'zhipu', 'sambanova', 'deepinfra', 'together'] };
}

function stripTrailingSlashes(value) {
  let out = String(value || '').trim();
  while (out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

function isPrivateOrReservedIpv4(hostname) {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedCustomHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase();
  if (!host) return true;
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (
    bare === 'localhost' ||
    bare === '0.0.0.0' ||
    bare === '::1' ||
    bare === '::' ||
    bare.startsWith('fe80:') ||
    bare.startsWith('fc') ||
    bare.startsWith('fd') ||
    bare.includes('::ffff:')
  ) {
    return true;
  }
  if (
    bare.endsWith('.localhost') ||
    bare.endsWith('.local') ||
    bare.endsWith('.internal') ||
    bare.endsWith('.arpa') ||
    bare === 'metadata.google.internal' ||
    bare === 'metadata'
  ) {
    return true;
  }
  if (/^\d+$/.test(bare) || /^0x[0-9a-f]+$/i.test(bare) || /^0\d+\./.test(bare)) {
    return true;
  }
  return isPrivateOrReservedIpv4(bare);
}

function validateCustomBaseUrl(rawUrl) {
  const trimmed = stripTrailingSlashes(rawUrl);
  if (!trimmed || trimmed.length > 512) {
    return { ok: false, error: 'Base URL không hợp lệ hoặc quá dài.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Base URL không đúng định dạng URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Endpoint tùy chỉnh qua proxy đám mây bắt buộc dùng HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL không được chứa thông tin đăng nhập.' };
  }
  if (isBlockedCustomHost(parsed.hostname)) {
    return { ok: false, error: 'Chặn kết nối tới địa chỉ nội bộ hoặc loopback từ proxy đám mây.' };
  }
  return { ok: true, url: stripTrailingSlashes(parsed.toString()) };
}

const BUILTIN_ALLOWED_BASE_URLS = (() => {
  const map = new Map();
  for (const id of BUILTIN_PROVIDER_IDS) {
    const cfg = AI_PROVIDERS[id];
    if (!cfg) continue;
    const primary = stripTrailingSlashes(cfg.baseUrl);
    if (primary) map.set(primary, primary);
    if (Array.isArray(cfg.regionalBaseUrls)) {
      for (const regional of cfg.regionalBaseUrls) {
        const clean = stripTrailingSlashes(regional);
        if (clean) map.set(clean, clean);
      }
    }
  }
  return map;
})();

function getOperatorAllowedCustomBaseUrls() {
  const map = new Map();
  const raw = String(process.env.AI_CUSTOM_ALLOWED_BASE_URLS || '').trim();
  if (!raw) return map;
  for (const entry of raw.split(',')) {
    const candidate = entry.trim();
    if (!candidate) continue;
    const check = validateCustomBaseUrl(candidate);
    if (check.ok && check.url) {
      map.set(check.url, check.url);
    }
  }
  return map;
}

function getAllowedAiBaseUrlMap() {
  const map = new Map(BUILTIN_ALLOWED_BASE_URLS);
  for (const [key, value] of getOperatorAllowedCustomBaseUrls().entries()) {
    map.set(key, value);
  }
  return map;
}

function resolveAllowlistedCustomBaseUrl(customBaseUrl) {
  const check = validateCustomBaseUrl(customBaseUrl);
  if (!check.ok) return check;
  const allowedMap = getAllowedAiBaseUrlMap();
  const canonical = allowedMap.get(check.url);
  if (!canonical) {
    return {
      ok: false,
      error:
        'Để chống SSRF, proxy đám mây chỉ cho phép kết nối tới các nhà cung cấp AI đã xác thực hoặc endpoint được cấu hình trong AI_CUSTOM_ALLOWED_BASE_URLS.',
    };
  }
  return { ok: true, url: canonical };
}

function resolveProviderBaseUrl(providerId, customBaseUrl) {
  if (BUILTIN_PROVIDER_IDS.has(providerId)) {
    const cfg = AI_PROVIDERS[providerId];
    const requested = stripTrailingSlashes(customBaseUrl || '');
    const matched =
      requested && Array.isArray(cfg.regionalBaseUrls)
        ? cfg.regionalBaseUrls.find((allowed) => allowed === requested)
        : undefined;
    return { ok: true, url: matched || cfg.baseUrl };
  }
  if (providerId === 'custom') {
    return resolveAllowlistedCustomBaseUrl(customBaseUrl);
  }
  return { ok: false, error: 'Nhà cung cấp AI không hợp lệ.' };
}

function getProviderProbeTargets(providerId, explicitBaseUrl) {
  const cfg = getProviderConfig(providerId);
  const requested = stripTrailingSlashes(explicitBaseUrl || '');
  if (providerId === 'custom') {
    const check = resolveAllowlistedCustomBaseUrl(explicitBaseUrl);
    return check.ok ? [{ provider: 'custom', baseUrl: check.url, isRegionalVariant: false }] : [];
  }
  const matched =
    requested && Array.isArray(cfg.regionalBaseUrls)
      ? cfg.regionalBaseUrls.find((allowed) => allowed === requested)
      : undefined;
  if (matched) {
    return [{ provider: providerId, baseUrl: matched, isRegionalVariant: matched !== cfg.baseUrl }];
  }
  if (Array.isArray(cfg.regionalBaseUrls) && cfg.regionalBaseUrls.length > 0) {
    return cfg.regionalBaseUrls.map((url) => ({
      provider: providerId,
      baseUrl: url,
      isRegionalVariant: url !== cfg.baseUrl,
    }));
  }
  return [{ provider: providerId, baseUrl: cfg.baseUrl, isRegionalVariant: false }];
}

const NON_CHAT_MODEL_TOKENS = [
  'embedding',
  'embed',
  'text-embedding',
  'tts',
  'whisper',
  'transcribe',
  'moderation',
  'omni-moderation',
  'dall-e',
  'imagen',
  'veo',
  'realtime',
  'audio-preview',
  'babbage',
  'davinci',
  'rerank',
  'aqa',
  'learnlm',
  'gecko',
  'speech',
  'sora',
  'flux',
  'stable-diffusion',
];

function isChatCapableModelId(modelId) {
  const lower = String(modelId || '').trim().toLowerCase();
  if (!lower) return false;
  return !NON_CHAT_MODEL_TOKENS.some((tok) => lower.includes(tok));
}

function rankDiscoveredModels(providerId, rawModels) {
  const def = getProviderConfig(providerId);
  const unique = Array.from(
    new Set(
      (Array.isArray(rawModels) ? rawModels : [])
        .map((m) => String(m || '').trim().replace(/^models\//, ''))
        .filter((m) => Boolean(m) && isChatCapableModelId(m)),
    ),
  );
  if (unique.length === 0) return [...def.fallbackModels];

  const scoreModel = (id) => {
    const lower = id.toLowerCase();
    let score = 0;
    if (id === def.defaultModel) score += 200;
    const fbIdx = def.fallbackModels.indexOf(id);
    if (fbIdx >= 0) score += 140 - fbIdx * 15;
    if (providerId === 'gemini') {
      if (lower.includes('gemini-2.5-flash') && !lower.includes('lite')) score += 130;
      else if (lower.includes('gemini-2.5-pro')) score += 120;
      else if (lower.includes('gemini-2.0-flash')) score += 100;
      else if (lower.includes('gemini-1.5-flash')) score += 80;
      if (lower.includes('exp') || lower.includes('preview')) score -= 10;
    } else if (providerId === 'openai') {
      if (lower === 'gpt-4.1-mini' || lower === 'gpt-4o-mini') score += 130;
      else if (lower === 'gpt-4.1' || lower === 'gpt-4o') score += 120;
      else if (lower.startsWith('gpt-5')) score += 135;
      else if (lower.startsWith('o4-mini') || lower.startsWith('o3-mini')) score += 100;
      if (lower.includes('search') || lower.includes('audio')) score -= 30;
    } else if (providerId === 'anthropic') {
      if (lower.includes('sonnet-4')) score += 140;
      else if (lower.includes('3-7-sonnet') || lower.includes('3-5-sonnet')) score += 125;
      else if (lower.includes('haiku')) score += 110;
      else if (lower.includes('opus')) score += 105;
    } else {
      if (lower.includes('flash') || lower.includes('mini') || lower.includes('turbo') || lower.includes('plus')) score += 30;
      if (lower.includes('70b') || lower.includes('72b') || lower.includes('sonnet') || lower.includes('gpt-4o')) score += 25;
    }
    if (lower.includes('latest')) score += 12;
    if (lower.includes('deprecated') || lower.includes('legacy')) score -= 80;
    return score;
  };

  return unique.sort((a, b) => scoreModel(b) - scoreModel(a) || a.localeCompare(b)).slice(0, 40);
}

function redactAllProviderSecrets(text) {
  return String(text || '')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[0-9A-Za-z._-]{10,}/g, '[REDACTED_KEY]')
    .replace(/sk-(?:ant-|or-v1-|or-|proj-|svcacct-|admin-)?[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/xai-[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/pplx-[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/fw_[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/tgp_v1_[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/csk-[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/nvapi-[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/hf_[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/(?:ghp_|github_pat_)[0-9A-Za-z_]{10,}/g, '[REDACTED_KEY]')
    .replace(/r8_[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/cpk_[0-9A-Za-z._-]{10,}/g, '[REDACTED_KEY]')
    .replace(/pa-[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]')
    .replace(/\b[a-f0-9]{32}\.[A-Za-z0-9]{10,}\b/g, '[REDACTED_KEY]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1[REDACTED_KEY]');
}

module.exports = {
  AI_PROVIDERS,
  BUILTIN_PROVIDER_IDS,
  isValidProviderId,
  getProviderConfig,
  classifyKeyPrefix,
  stripTrailingSlashes,
  isBlockedCustomHost,
  validateCustomBaseUrl,
  getAllowedAiBaseUrlMap,
  resolveAllowlistedCustomBaseUrl,
  resolveProviderBaseUrl,
  getProviderProbeTargets,
  isChatCapableModelId,
  rankDiscoveredModels,
  redactAllProviderSecrets,
};
