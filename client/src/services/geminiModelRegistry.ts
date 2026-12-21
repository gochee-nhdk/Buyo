/**
 * Centralized Gemini Model Registry & Generation Config Builder (Client)
 * Auto-selects the newest & most cost-efficient stable Gemini models
 * (gemini-helium, gemini-3.5-flash-lite, gemini-4-hydrogen, gemini-3.1-flash-lite, and future 5.x+).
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
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
];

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
  const isGen4Fast = /^gemini-4(?:\.\d+)?-hydrogen(?:-|$)/.test(lower);
  return isGen4Fast || lower.includes('flash');
};

export const sortGeminiModelsNewestFirst = (models: string[]): string[] => {
  const stable = Array.from(new Set((models || []).filter(isStableFlashGeminiModel)));
  const getTierScore = (name: string): number => {
    const lower = name.toLowerCase();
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

    // Prefer cost-efficient lite variants within the same tier
    const aIsLite = a.toLowerCase().includes('lite') ? 0 : 1;
    const bIsLite = b.toLowerCase().includes('lite') ? 0 : 1;
    if (aIsLite !== bIsLite) return aIsLite - bIsLite;

    const aIsCanonical = /^gemini-(?:helium|\d+(?:\.\d+)?-(?:hydrogen|flash(?:-lite)?))$/i.test(a) ? 0 : 1;
    const bIsCanonical = /^gemini-(?:helium|\d+(?:\.\d+)?-(?:hydrogen|flash(?:-lite)?))$/i.test(b) ? 0 : 1;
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

export const isVertexExpressKey = (apiKey: string): boolean => {
  return typeof apiKey === 'string' && apiKey.trim().startsWith('AQ.');
};

export const getGeminiGenerateContentEndpoints = (apiKey: string): Array<(model: string) => string> => {
  if (isVertexExpressKey(apiKey)) {
    return [
      (m: string) =>
        `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`,
      (m: string) =>
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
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
