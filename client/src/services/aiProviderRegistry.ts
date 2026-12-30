export type AIProvider =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'xai'
  | 'mistral'
  | 'perplexity'
  | 'together'
  | 'fireworks'
  | 'cohere'
  | 'qwen'
  | 'moonshot'
  | 'siliconflow'
  | 'novita'
  | 'minimax'
  | 'deepinfra'
  | 'sambanova'
  | 'github'
  | 'zhipu'
  | 'cerebras'
  | 'nvidia'
  | 'huggingface'
  | 'replicate'
  | 'chutes'
  | 'voyage'
  | 'custom';

export type AIWireProtocol = 'gemini' | 'anthropic' | 'openai-compatible';

export interface AIProviderCapabilities {
  text: boolean;
  vision: boolean;
  audio: boolean;
}

export interface AIProviderDefinition {
  id: AIProvider;
  label: string;
  shortLabel: string;
  protocol: AIWireProtocol;
  baseUrl: string;
  defaultModel: string;
  fallbackModels: string[];
  capabilities: AIProviderCapabilities;
  supportsModelsEndpoint: boolean;
  keyPrefixes: string[];
  accentColor: string;
  badgeBgClass: string;
  badgeTextClass: string;
  docsUrl: string;
}

export interface KeyPrefixClassification {
  provider: AIProvider | null;
  confidence: 'exact' | 'ambiguous' | 'unknown';
  candidates: AIProvider[];
  reason: string;
}

export const AI_PROVIDER_LIST: AIProviderDefinition[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    shortLabel: 'Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    fallbackModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-1.5-flash'],
    capabilities: { text: true, vision: true, audio: true },
    supportsModelsEndpoint: true,
    keyPrefixes: ['AIza', 'AQ.'],
    accentColor: '#0071E3',
    badgeBgClass: 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20',
    badgeTextClass: 'text-[#0071e3] dark:text-[#0a84ff]',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    shortLabel: 'OpenAI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    fallbackModels: ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4o', 'gpt-4.1', 'o4-mini'],
    capabilities: { text: true, vision: true, audio: true },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-proj-', 'sk-svcacct-', 'sk-admin-', 'sk-'],
    accentColor: '#10A37F',
    badgeBgClass: 'bg-emerald-500/10',
    badgeTextClass: 'text-emerald-700 dark:text-emerald-300',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    shortLabel: 'Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    fallbackModels: ['claude-sonnet-4-5', 'claude-3-7-sonnet-latest', 'claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-ant-'],
    accentColor: '#D97757',
    badgeBgClass: 'bg-orange-500/10',
    badgeTextClass: 'text-orange-700 dark:text-orange-300',
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    shortLabel: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    fallbackModels: ['openai/gpt-4o-mini', 'google/gemini-2.5-flash', 'anthropic/claude-3.5-sonnet', 'deepseek/deepseek-chat'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-or-v1-', 'sk-or-'],
    accentColor: '#6366F1',
    badgeBgClass: 'bg-indigo-500/10',
    badgeTextClass: 'text-indigo-700 dark:text-indigo-300',
    docsUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'groq',
    label: 'Groq',
    shortLabel: 'Groq',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    fallbackModels: ['llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.1-8b-instant'],
    capabilities: { text: true, vision: true, audio: true },
    supportsModelsEndpoint: true,
    keyPrefixes: ['gsk_'],
    accentColor: '#F55036',
    badgeBgClass: 'bg-rose-500/10',
    badgeTextClass: 'text-rose-700 dark:text-rose-300',
    docsUrl: 'https://console.groq.com/keys',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    shortLabel: 'DeepSeek',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    fallbackModels: ['deepseek-chat', 'deepseek-reasoner'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-'],
    accentColor: '#4D6BFE',
    badgeBgClass: 'bg-sky-500/10',
    badgeTextClass: 'text-sky-700 dark:text-sky-300',
    docsUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'xai',
    label: 'xAI Grok',
    shortLabel: 'Grok',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
    fallbackModels: ['grok-3-mini', 'grok-3', 'grok-2-vision-1212'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['xai-'],
    accentColor: '#1D1D1F',
    badgeBgClass: 'bg-zinc-500/10',
    badgeTextClass: 'text-zinc-700 dark:text-zinc-300',
    docsUrl: 'https://console.x.ai/',
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    shortLabel: 'Mistral',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    fallbackModels: ['mistral-small-latest', 'mistral-large-latest', 'pixtral-12b-2409'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: [],
    accentColor: '#FA520F',
    badgeBgClass: 'bg-amber-500/10',
    badgeTextClass: 'text-amber-700 dark:text-amber-300',
    docsUrl: 'https://console.mistral.ai/api-keys/',
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    shortLabel: 'Perplexity',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.perplexity.ai',
    defaultModel: 'sonar',
    fallbackModels: ['sonar', 'sonar-pro', 'sonar-reasoning-pro'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: false,
    keyPrefixes: ['pplx-'],
    accentColor: '#20808D',
    badgeBgClass: 'bg-teal-500/10',
    badgeTextClass: 'text-teal-700 dark:text-teal-300',
    docsUrl: 'https://www.perplexity.ai/settings/api',
  },
  {
    id: 'together',
    label: 'Together AI',
    shortLabel: 'Together',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    fallbackModels: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen2.5-72B-Instruct-Turbo'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['tgp_v1_'],
    accentColor: '#0F62FE',
    badgeBgClass: 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20',
    badgeTextClass: 'text-[#0071e3] dark:text-[#0a84ff]',
    docsUrl: 'https://api.together.xyz/settings/api-keys',
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    shortLabel: 'Fireworks',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    fallbackModels: ['accounts/fireworks/models/llama-v3p3-70b-instruct', 'accounts/fireworks/models/deepseek-v3'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['fw_'],
    accentColor: '#7C3AED',
    badgeBgClass: 'bg-violet-500/10',
    badgeTextClass: 'text-violet-700 dark:text-violet-300',
    docsUrl: 'https://fireworks.ai/account/api-keys',
  },
  {
    id: 'cohere',
    label: 'Cohere',
    shortLabel: 'Cohere',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    defaultModel: 'command-a-03-2025',
    fallbackModels: ['command-a-03-2025', 'command-r-plus-08-2024', 'command-r-08-2024'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: [],
    accentColor: '#39594D',
    badgeBgClass: 'bg-emerald-500/10',
    badgeTextClass: 'text-emerald-700 dark:text-emerald-300',
    docsUrl: 'https://dashboard.cohere.com/api-keys',
  },
  {
    id: 'qwen',
    label: 'Alibaba Qwen',
    shortLabel: 'Qwen',
    protocol: 'openai-compatible',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    fallbackModels: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen-vl-max'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-'],
    accentColor: '#615CED',
    badgeBgClass: 'bg-purple-500/10',
    badgeTextClass: 'text-purple-700 dark:text-purple-300',
    docsUrl: 'https://dashscope.console.aliyun.com/apiKey',
  },
  {
    id: 'moonshot',
    label: 'Moonshot Kimi',
    shortLabel: 'Kimi',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.moonshot.ai/v1',
    defaultModel: 'moonshot-v1-8k',
    fallbackModels: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-latest'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-'],
    accentColor: '#1E293B',
    badgeBgClass: 'bg-slate-500/10',
    badgeTextClass: 'text-slate-700 dark:text-slate-300',
    docsUrl: 'https://platform.moonshot.ai/console/api-keys',
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    shortLabel: 'SiliconFlow',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.com/v1',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    fallbackModels: ['Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-VL-72B-Instruct'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-'],
    accentColor: '#7C3AED',
    badgeBgClass: 'bg-violet-500/10',
    badgeTextClass: 'text-violet-700 dark:text-violet-300',
    docsUrl: 'https://cloud.siliconflow.com/account/ak',
  },
  {
    id: 'novita',
    label: 'Novita AI',
    shortLabel: 'Novita',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.novita.ai/v3/openai',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct',
    fallbackModels: ['meta-llama/llama-3.3-70b-instruct', 'deepseek/deepseek-v3-0324', 'qwen/qwen-2.5-72b-instruct'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-'],
    accentColor: '#4F46E5',
    badgeBgClass: 'bg-indigo-500/10',
    badgeTextClass: 'text-indigo-700 dark:text-indigo-300',
    docsUrl: 'https://novita.ai/settings/key-management',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    shortLabel: 'MiniMax',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.minimaxi.chat/v1',
    defaultModel: 'MiniMax-Text-01',
    fallbackModels: ['MiniMax-Text-01', 'abab6.5s-chat'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-'],
    accentColor: '#E11D48',
    badgeBgClass: 'bg-rose-500/10',
    badgeTextClass: 'text-rose-700 dark:text-rose-300',
    docsUrl: 'https://www.minimaxi.com/user-center/basic-information/interface-key',
  },
  {
    id: 'deepinfra',
    label: 'DeepInfra',
    shortLabel: 'DeepInfra',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct',
    fallbackModels: ['meta-llama/Llama-3.3-70B-Instruct', 'Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['sk-'],
    accentColor: '#0284C7',
    badgeBgClass: 'bg-sky-500/10',
    badgeTextClass: 'text-sky-700 dark:text-sky-300',
    docsUrl: 'https://deepinfra.com/dash/api_keys',
  },
  {
    id: 'sambanova',
    label: 'SambaNova',
    shortLabel: 'SambaNova',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.sambanova.ai/v1',
    defaultModel: 'Meta-Llama-3.3-70B-Instruct',
    fallbackModels: ['Meta-Llama-3.3-70B-Instruct', 'Llama-4-Maverick-17B-128E-Instruct', 'DeepSeek-V3-0324'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: [],
    accentColor: '#EA580C',
    badgeBgClass: 'bg-orange-500/10',
    badgeTextClass: 'text-orange-700 dark:text-orange-300',
    docsUrl: 'https://cloud.sambanova.ai/apis',
  },
  {
    id: 'github',
    label: 'GitHub Models',
    shortLabel: 'GitHub',
    protocol: 'openai-compatible',
    baseUrl: 'https://models.github.ai/inference',
    defaultModel: 'openai/gpt-4o-mini',
    fallbackModels: ['openai/gpt-4o-mini', 'openai/gpt-4o', 'meta/llama-3.3-70b-instruct'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['ghp_', 'github_pat_'],
    accentColor: '#24292F',
    badgeBgClass: 'bg-zinc-500/10',
    badgeTextClass: 'text-zinc-700 dark:text-zinc-300',
    docsUrl: 'https://github.com/settings/tokens',
  },
  {
    id: 'zhipu',
    label: 'Zhipu GLM',
    shortLabel: 'GLM',
    protocol: 'openai-compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    fallbackModels: ['glm-4-flash', 'glm-4-plus', 'glm-4v-flash'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: [],
    accentColor: '#2563EB',
    badgeBgClass: 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/20',
    badgeTextClass: 'text-[#0071e3] dark:text-[#0a84ff]',
    docsUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    shortLabel: 'Cerebras',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.cerebras.ai/v1',
    defaultModel: 'llama-3.3-70b',
    fallbackModels: ['llama-3.3-70b', 'llama3.1-8b'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['csk-'],
    accentColor: '#EA580C',
    badgeBgClass: 'bg-orange-500/10',
    badgeTextClass: 'text-orange-700 dark:text-orange-300',
    docsUrl: 'https://cloud.cerebras.ai/',
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    shortLabel: 'NVIDIA',
    protocol: 'openai-compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'meta/llama-3.3-70b-instruct',
    fallbackModels: ['meta/llama-3.3-70b-instruct', 'nvidia/llama-3.1-nemotron-70b-instruct'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['nvapi-'],
    accentColor: '#76B900',
    badgeBgClass: 'bg-lime-500/10',
    badgeTextClass: 'text-lime-700 dark:text-lime-300',
    docsUrl: 'https://build.nvidia.com/',
  },
  {
    id: 'huggingface',
    label: 'Hugging Face Inference',
    shortLabel: 'Hugging Face',
    protocol: 'openai-compatible',
    baseUrl: 'https://router.huggingface.co/v1',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    fallbackModels: ['Qwen/Qwen2.5-72B-Instruct', 'meta-llama/Llama-3.3-70B-Instruct'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['hf_'],
    accentColor: '#EAB308',
    badgeBgClass: 'bg-yellow-500/10',
    badgeTextClass: 'text-yellow-700 dark:text-yellow-300',
    docsUrl: 'https://huggingface.co/settings/tokens',
  },
  {
    id: 'replicate',
    label: 'Replicate',
    shortLabel: 'Replicate',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.replicate.com/v1',
    defaultModel: 'meta/meta-llama-3-70b-instruct',
    fallbackModels: ['meta/meta-llama-3-70b-instruct', 'anthropic/claude-3.7-sonnet'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['r8_'],
    accentColor: '#111827',
    badgeBgClass: 'bg-zinc-500/10',
    badgeTextClass: 'text-zinc-700 dark:text-zinc-300',
    docsUrl: 'https://replicate.com/account/api-tokens',
  },
  {
    id: 'chutes',
    label: 'Chutes AI',
    shortLabel: 'Chutes',
    protocol: 'openai-compatible',
    baseUrl: 'https://llm.chutes.ai/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3-0324',
    fallbackModels: ['deepseek-ai/DeepSeek-V3-0324', 'Qwen/Qwen3-235B-A22B'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['cpk_'],
    accentColor: '#0EA5E9',
    badgeBgClass: 'bg-sky-500/10',
    badgeTextClass: 'text-sky-700 dark:text-sky-300',
    docsUrl: 'https://chutes.ai/app',
  },
  {
    id: 'voyage',
    label: 'Voyage AI',
    shortLabel: 'Voyage',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.voyageai.com/v1',
    defaultModel: 'voyage-3.5',
    fallbackModels: ['voyage-3.5', 'voyage-3-lite'],
    capabilities: { text: true, vision: false, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: ['pa-'],
    accentColor: '#0D9488',
    badgeBgClass: 'bg-teal-500/10',
    badgeTextClass: 'text-teal-700 dark:text-teal-300',
    docsUrl: 'https://dash.voyageai.com/api-keys',
  },
  {
    id: 'custom',
    label: 'Endpoint tùy chỉnh',
    shortLabel: 'Tùy chỉnh',
    protocol: 'openai-compatible',
    baseUrl: '',
    defaultModel: 'gpt-4o-mini',
    fallbackModels: ['gpt-4o-mini'],
    capabilities: { text: true, vision: true, audio: false },
    supportsModelsEndpoint: true,
    keyPrefixes: [],
    accentColor: '#6E6E73',
    badgeBgClass: 'bg-black/[0.06] dark:bg-white/[0.1]',
    badgeTextClass: 'text-[#1d1d1f] dark:text-[#f5f5f7]',
    docsUrl: '',
  },
];

export const AI_PROVIDER_MAP: Record<AIProvider, AIProviderDefinition> = AI_PROVIDER_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<AIProvider, AIProviderDefinition>,
);

const ALL_PROVIDER_IDS = new Set<string>(AI_PROVIDER_LIST.map((p) => p.id));

export function isValidAIProvider(value: unknown): value is AIProvider {
  return typeof value === 'string' && ALL_PROVIDER_IDS.has(value);
}

export function getProviderDefinition(provider: AIProvider | string | undefined): AIProviderDefinition {
  if (isValidAIProvider(provider)) {
    return AI_PROVIDER_MAP[provider];
  }
  return AI_PROVIDER_MAP.gemini;
}

export function getProviderLabel(provider: AIProvider | string | undefined): string {
  return getProviderDefinition(provider).label;
}

export function getProviderShortLabel(provider: AIProvider | string | undefined): string {
  return getProviderDefinition(provider).shortLabel;
}

export function isLocalhostBaseUrl(rawUrl?: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function normalizeBaseUrl(rawUrl?: string): string {
  let cleaned = String(rawUrl || '').trim();
  while (cleaned.endsWith('/')) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

/**
 * Stage 1 (0ms Deterministic Prefix Classifier).
 * Identifies unambiguous provider prefixes immediately and groups ambiguous keys
 * as suggestions for explicit provider selection before any live discovery.
 */
export function classifyKeyPrefix(rawKey: string): KeyPrefixClassification {
  const key = String(rawKey || '').trim();
  if (!key) {
    return {
      provider: null,
      confidence: 'unknown',
      candidates: [],
      reason: 'Khóa trống',
    };
  }

  if (key.startsWith('AIza') || key.startsWith('AQ.')) {
    return {
      provider: 'gemini',
      confidence: 'exact',
      candidates: ['gemini'],
      reason: 'Tiền tố Google Gemini / Vertex AI Express',
    };
  }
  if (key.startsWith('sk-ant-')) {
    return {
      provider: 'anthropic',
      confidence: 'exact',
      candidates: ['anthropic'],
      reason: 'Tiền tố Anthropic Claude',
    };
  }
  if (key.startsWith('sk-or-v1-') || key.startsWith('sk-or-')) {
    return {
      provider: 'openrouter',
      confidence: 'exact',
      candidates: ['openrouter'],
      reason: 'Tiền tố OpenRouter',
    };
  }
  if (key.startsWith('sk-proj-') || key.startsWith('sk-svcacct-') || key.startsWith('sk-admin-')) {
    return {
      provider: 'openai',
      confidence: 'exact',
      candidates: ['openai'],
      reason: 'Tiền tố OpenAI Project / Service Account / Admin',
    };
  }
  if (key.startsWith('xai-')) {
    return {
      provider: 'xai',
      confidence: 'exact',
      candidates: ['xai'],
      reason: 'Tiền tố xAI Grok',
    };
  }
  if (key.startsWith('gsk_')) {
    return {
      provider: 'groq',
      confidence: 'exact',
      candidates: ['groq'],
      reason: 'Tiền tố Groq',
    };
  }
  if (key.startsWith('pplx-')) {
    return {
      provider: 'perplexity',
      confidence: 'exact',
      candidates: ['perplexity'],
      reason: 'Tiền tố Perplexity',
    };
  }
  if (key.startsWith('fw_')) {
    return {
      provider: 'fireworks',
      confidence: 'exact',
      candidates: ['fireworks'],
      reason: 'Tiền tố Fireworks AI',
    };
  }
  if (key.startsWith('tgp_v1_') || /^[a-f0-9]{64}$/i.test(key)) {
    return {
      provider: 'together',
      confidence: 'exact',
      candidates: ['together'],
      reason: 'Tiền tố hoặc định dạng khóa Together AI',
    };
  }
  if (key.startsWith('csk-')) {
    return {
      provider: 'cerebras',
      confidence: 'exact',
      candidates: ['cerebras'],
      reason: 'Tiền tố Cerebras',
    };
  }
  if (key.startsWith('nvapi-')) {
    return {
      provider: 'nvidia',
      confidence: 'exact',
      candidates: ['nvidia'],
      reason: 'Tiền tố NVIDIA NIM',
    };
  }
  if (key.startsWith('hf_')) {
    return {
      provider: 'huggingface',
      confidence: 'exact',
      candidates: ['huggingface'],
      reason: 'Tiền tố Hugging Face',
    };
  }
  if (key.startsWith('ghp_') || key.startsWith('github_pat_')) {
    return {
      provider: 'github',
      confidence: 'exact',
      candidates: ['github'],
      reason: 'Tiền tố GitHub Models PAT',
    };
  }
  if (key.startsWith('r8_')) {
    return {
      provider: 'replicate',
      confidence: 'exact',
      candidates: ['replicate'],
      reason: 'Tiền tố Replicate',
    };
  }
  if (key.startsWith('cpk_')) {
    return {
      provider: 'chutes',
      confidence: 'exact',
      candidates: ['chutes'],
      reason: 'Tiền tố Chutes AI',
    };
  }
  if (key.startsWith('pa-')) {
    return {
      provider: 'voyage',
      confidence: 'exact',
      candidates: ['voyage'],
      reason: 'Tiền tố Voyage AI',
    };
  }
  if (/^[a-f0-9]{32}\.[A-Za-z0-9]{10,128}$/.test(key)) {
    return {
      provider: 'zhipu',
      confidence: 'exact',
      candidates: ['zhipu'],
      reason: 'Định dạng khóa Zhipu GLM',
    };
  }
  if (/^eyJ[A-Za-z0-9_-]{8,512}\.[A-Za-z0-9_-]{8,1024}\.[A-Za-z0-9_-]{8,512}$/.test(key)) {
    return {
      provider: 'minimax',
      confidence: 'exact',
      candidates: ['minimax'],
      reason: 'Định dạng khóa JWT MiniMax',
    };
  }
  if (key.startsWith('sk-')) {
    return {
      provider: 'openai',
      confidence: 'ambiguous',
      candidates: ['openai', 'deepseek', 'qwen', 'moonshot', 'siliconflow', 'novita', 'minimax', 'openrouter', 'deepinfra'],
      reason: 'Tiền tố sk- dùng chung giữa OpenAI, DeepSeek, Qwen, Moonshot, SiliconFlow, Novita, MiniMax, OpenRouter và DeepInfra',
    };
  }

  return {
    provider: null,
    confidence: 'unknown',
    candidates: ['mistral', 'cohere', 'zhipu', 'sambanova', 'deepinfra', 'together'],
    reason: 'Khóa không có tiền tố cố định, cần dò tự động qua API',
  };
}

export function getProviderCapabilities(
  provider: AIProvider | string | undefined,
  model?: string,
): AIProviderCapabilities {
  const def = getProviderDefinition(provider);
  const base = { ...def.capabilities };
  const normalizedModel = String(model || '').toLowerCase();

  if (!normalizedModel) return base;

  // DeepSeek, Perplexity, Cerebras remain text-only regardless of model string
  if (def.id === 'deepseek' || def.id === 'perplexity' || def.id === 'cerebras') {
    return { text: true, vision: false, audio: false };
  }

  // Model-level hints for text-only reasoning models on otherwise multimodal providers
  if (
    normalizedModel.includes('deepseek-r1') ||
    normalizedModel.includes('deepseek-chat') ||
    normalizedModel.includes('llama-3.1-8b') ||
    normalizedModel.includes('llama-3.3-70b')
  ) {
    return { text: true, vision: false, audio: base.audio };
  }

  return base;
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

export function isChatCapableModelId(modelId: string): boolean {
  const lower = String(modelId || '').trim().toLowerCase();
  if (!lower) return false;
  return !NON_CHAT_MODEL_TOKENS.some((tok) => lower.includes(tok));
}

export function rankDiscoveredModels(provider: AIProvider, rawModels: string[]): string[] {
  const def = getProviderDefinition(provider);
  const unique = Array.from(
    new Set(
      rawModels
        .map((m) => String(m || '').trim().replace(/^models\//, ''))
        .filter((m) => Boolean(m) && isChatCapableModelId(m)),
    ),
  );

  if (unique.length === 0) {
    return [...def.fallbackModels];
  }

  const scoreModel = (id: string): number => {
    const lower = id.toLowerCase();
    let score = 0;

    if (id === def.defaultModel) score += 200;
    const fbIdx = def.fallbackModels.indexOf(id);
    if (fbIdx >= 0) score += 140 - fbIdx * 15;

    if (provider === 'gemini') {
      if (lower.includes('gemini-2.5-flash') && !lower.includes('lite')) score += 130;
      else if (lower.includes('gemini-2.5-pro')) score += 120;
      else if (lower.includes('gemini-2.0-flash')) score += 100;
      else if (lower.includes('gemini-1.5-flash')) score += 80;
      if (lower.includes('exp') || lower.includes('preview')) score -= 10;
    } else if (provider === 'openai') {
      if (lower === 'gpt-4.1-mini' || lower === 'gpt-4o-mini') score += 130;
      else if (lower === 'gpt-4.1' || lower === 'gpt-4o') score += 120;
      else if (lower.startsWith('gpt-5')) score += 135;
      else if (lower.startsWith('o4-mini') || lower.startsWith('o3-mini')) score += 100;
      if (lower.includes('search') || lower.includes('audio')) score -= 30;
    } else if (provider === 'anthropic') {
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
