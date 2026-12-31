/**
 * Centralized Gemini Model Registry & Generation Config Builder (Client)
 * Auto-selects the newest & fastest stable Gemini models
 * (gemini-4-helium / gemini-helium -> gemini-4-hydrogen -> gemini-4-flash-lite -> gemini-3.5-flash-lite -> gemini-3.1-flash-lite, and future 5.x+).
 */

export const EXCLUDED_GEMINI_MODEL_TOKENS = [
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

export const FALLBACK_STABLE_FLASH_MODELS = [
  'gemini-helium',
  'gemini-4-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];

export const MODEL_DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface CachedModelEntry {
  models: string[];
  workingModel?: string;
  cachedAt: number;
}

// Strictly keyed by internal keyId (never raw API keys)
const keyModelCache = new Map<string, CachedModelEntry>();

export const getCachedDiscoveredModels = (keyId: string, nowMs = Date.now()): string[] | null => {
  if (!keyId) return null;
  const entry = keyModelCache.get(keyId);
  if (!entry) return null;
  if (nowMs - entry.cachedAt >= MODEL_DISCOVERY_CACHE_TTL_MS) {
    keyModelCache.delete(keyId);
    return null;
  }
  return entry.models.length > 0 ? [...entry.models] : null;
};

export const setCachedDiscoveredModels = (keyId: string, models: string[], nowMs = Date.now()): void => {
  if (!keyId) return;
  const sorted = sortGeminiModelsNewestFirst(models);
  if (sorted.length === 0) return;
  const existing = keyModelCache.get(keyId);
  const workingModel =
    existing?.workingModel && sorted.includes(existing.workingModel)
      ? existing.workingModel
      : undefined;
  keyModelCache.set(keyId, {
    models: sorted,
    workingModel,
    cachedAt: nowMs,
  });
};

export const getCachedWorkingModel = (keyId: string, nowMs = Date.now()): string | null => {
  if (!keyId) return null;
  const entry = keyModelCache.get(keyId);
  if (!entry) return null;
  if (nowMs - entry.cachedAt >= MODEL_DISCOVERY_CACHE_TTL_MS) {
    keyModelCache.delete(keyId);
    return null;
  }
  return entry.workingModel || null;
};

export const setCachedWorkingModel = (keyId: string, model: string, nowMs = Date.now()): void => {
  if (!keyId || !model) return;
  const existing = keyModelCache.get(keyId);
  const models = existing
    ? Array.from(new Set([model, ...existing.models]))
    : [model];
  keyModelCache.set(keyId, {
    models: sortGeminiModelsNewestFirst(models),
    workingModel: model,
    cachedAt: nowMs,
  });
};

export const removeModelFromKeyCache = (keyId: string, model: string): void => {
  if (!keyId || !model) return;
  const entry = keyModelCache.get(keyId);
  if (!entry) return;
  const remaining = entry.models.filter((m) => m !== model);
  const nextWorking = entry.workingModel === model ? undefined : entry.workingModel;
  if (remaining.length === 0 && !nextWorking) {
    keyModelCache.delete(keyId);
    return;
  }
  keyModelCache.set(keyId, {
    models: remaining,
    workingModel: nextWorking,
    cachedAt: entry.cachedAt,
  });
};

export const invalidateKeyModelCache = (keyId?: string): void => {
  if (!keyId) {
    keyModelCache.clear();
    return;
  }
  keyModelCache.delete(keyId);
};

export const isStableFlashGeminiModel = (name: string): boolean => {
  if (!name || typeof name !== 'string') return false;
  const clean = name.trim();
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (!lower.startsWith('gemini-')) return false;
  if (EXCLUDED_GEMINI_MODEL_TOKENS.some((token) => lower.includes(token))) return false;
  if (/^gemini-helium(?:-|$)/.test(lower)) return true;
  // Exclude deprecated non-lite 3.5 / 3.7 flash (superseded by gemini-helium & 3.5-flash-lite)
  if (/^gemini-(?:3\.5|3\.7)-flash(?:-|$)/.test(lower) && !lower.includes('lite')) return false;
  const verMatch = lower.match(/^gemini-(\d+(?:\.\d+)?)-/);
  if (!verMatch || parseFloat(verMatch[1]) < 3.1) return false;
  const ver = parseFloat(verMatch[1]);
  const isGen4Fast = /^gemini-4(?:\.\d+)?-(?:helium|hydrogen)(?:-|$)/.test(lower);
  const isFutureFast = ver >= 5 && (lower.includes('helium') || lower.includes('hydrogen') || lower.includes('flash'));
  return isGen4Fast || isFutureFast || lower.includes('flash');
};

export const sortGeminiModelsNewestFirst = (models: string[]): string[] => {
  const stable = Array.from(new Set((models || []).filter(isStableFlashGeminiModel)));
  const getTierScore = (name: string): number => {
    const lower = name.toLowerCase();
    const match = lower.match(/^gemini-(\d+(?:\.\d+)?)-/);
    const ver = match ? parseFloat(match[1]) : 0;
    if (ver >= 5) {
      const bonus = lower.includes('helium') ? 0.5 : lower.includes('lite') ? 0.25 : 0;
      return 100 + ver + bonus;
    }
    if (/^gemini-4(?:\.\d+)?-helium(?:-|$)/.test(lower)) return 98;
    if (/^gemini-helium(?:-|$)/.test(lower)) return 96;
    if (/^gemini-4(?:\.\d+)?-hydrogen(?:-|$)/.test(lower)) return 92;
    if (/^gemini-4(?:\.\d+)?-flash-lite(?:-|$)/.test(lower)) return 88;
    if (/^gemini-4(?:\.\d+)?-flash(?:-|$)/.test(lower)) return 86;
    if (/^gemini-3\.5-flash-lite(?:-|$)/.test(lower)) return 80;
    if (/^gemini-3\.1-flash-lite(?:-|$)/.test(lower)) return 72;
    if (ver >= 3.5 && lower.includes('lite')) return 75 + ver;
    if (ver >= 4) return 82 + ver;
    return 50 + ver;
  };

  return stable.sort((a, b) => {
    const scoreDiff = getTierScore(b) - getTierScore(a);
    if (scoreDiff !== 0) return scoreDiff;

    // Prefer cost-efficient lite variants within the same tier
    const aIsLite = a.toLowerCase().includes('lite') ? 0 : 1;
    const bIsLite = b.toLowerCase().includes('lite') ? 0 : 1;
    if (aIsLite !== bIsLite) return aIsLite - bIsLite;

    const aIsCanonical = /^gemini-(?:helium|\d+(?:\.\d+)?-(?:helium|hydrogen|flash(?:-lite)?))$/i.test(a) ? 0 : 1;
    const bIsCanonical = /^gemini-(?:helium|\d+(?:\.\d+)?-(?:helium|hydrogen|flash(?:-lite)?))$/i.test(b) ? 0 : 1;
    if (aIsCanonical !== bIsCanonical) return aIsCanonical - bIsCanonical;

    return a.localeCompare(b);
  });
};

export const buildGeminiGenerationConfig = (
  model: string,
  options: {
    temperature?: number;
    maxOutputTokens?: number;
    responseMimeType?: string;
    responseSchema?: Record<string, unknown>;
    thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
    mediaResolution?: 'MEDIA_RESOLUTION_LOW' | 'MEDIA_RESOLUTION_MEDIUM' | 'MEDIA_RESOLUTION_HIGH';
  } = {}
) => {
  const {
    temperature = 0.2,
    maxOutputTokens = 2048,
    responseMimeType,
    responseSchema,
    thinkingLevel = 'low',
    mediaResolution,
  } = options;
  const lower = (model || '').toLowerCase();
  const supportsThinkingLevel =
    /^gemini-helium(?:-|$)/.test(lower) ||
    /^gemini-(?:[4-9]|\d{2,}|3\.5)(?:\.\d+)?-/.test(lower);
  const supportsMinimalThinking =
    /^gemini-helium(?:-|$)/.test(lower) ||
    /^gemini-4(?:\.\d+)?-(?:helium|hydrogen|flash-lite)(?:-|$)/.test(lower) ||
    /^gemini-3\.5-flash-lite(?:-|$)/.test(lower) ||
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
      ...(typeof options.temperature === 'number' ? { temperature: options.temperature } : {}),
      maxOutputTokens: effectiveTokens,
      ...(responseMimeType ? { responseMimeType } : {}),
      ...(responseSchema ? { responseSchema } : {}),
      ...(mediaResolution ? { mediaResolution } : {}),
      thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
    };
  }

  return {
    temperature,
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(responseMimeType ? { responseMimeType } : {}),
    ...(responseSchema ? { responseSchema } : {}),
    ...(mediaResolution ? { mediaResolution } : {}),
    ...(is25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
  };
};

/** AQ authorization keys can belong to either Google Gemini API or Vertex Express. */
export const isVertexExpressKey = (apiKey: string): boolean => {
  return typeof apiKey === 'string' && apiKey.trim().startsWith('AQ.');
};

export const getGeminiGenerateContentEndpoints = (apiKey: string): Array<(model: string) => string> => {
  if (isVertexExpressKey(apiKey)) {
    return [
      (m: string) =>
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
      (m: string) =>
        `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
    ];
  }
  return [
    (m: string) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
  ];
};

export const buildGeminiInteractionsPayload = (options: {
  model: string;
  input: string;
  systemInstruction?: string;
  previousInteractionId?: string;
  thinkingLevel?: 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
}) => {
  const {
    model,
    input,
    systemInstruction,
    previousInteractionId,
    thinkingLevel = 'low',
    maxOutputTokens = 4096,
  } = options;
  return {
    model,
    input,
    ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
    ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
    generation_config: {
      thinking_level: thinkingLevel,
      max_output_tokens: maxOutputTokens,
    },
  };
};

export const extractGeminiInteractionsText = (data: any): string => {
  const outputs = Array.isArray(data?.outputs) ? data.outputs : [];
  const fromOutputs = outputs
    .filter((o: any) => o && (o.type === 'text' || typeof o.text === 'string'))
    .map((o: any) => o.text || '')
    .join('')
    .trim();
  if (fromOutputs) return fromOutputs;

  const steps = Array.isArray(data?.steps) ? data.steps : [];
  const fromSteps = steps
    .flatMap((step: any) => {
      if (Array.isArray(step?.outputs)) return step.outputs;
      if (Array.isArray(step?.content?.parts)) return step.content.parts;
      return step ? [step] : [];
    })
    .filter((part: any) => part && typeof part.text === 'string' && !part.thought)
    .map((part: any) => part.text || '')
    .join('')
    .trim();
  if (fromSteps) return fromSteps;

  return typeof data?.output?.text === 'string' ? data.output.text.trim() : '';
};
