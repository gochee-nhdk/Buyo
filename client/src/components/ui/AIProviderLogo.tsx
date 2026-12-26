import React from 'react';
import {
  Cerebras,
  Chutes,
  Claude,
  Cohere,
  DeepInfra,
  DeepSeek,
  Fireworks,
  Gemini,
  Github,
  Grok,
  Groq,
  HuggingFace,
  Minimax,
  Mistral,
  Moonshot,
  Novita,
  Nvidia,
  OpenAI,
  OpenRouter,
  Perplexity,
  Qwen,
  Replicate,
  SambaNova,
  SiliconCloud,
  Together,
  Voyage,
  Zhipu,
} from '@lobehub/icons';
import { SFKey } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';
import type { AIProvider } from '@/services/aiProviderRegistry';

type BrandIconComponent = React.ComponentType<{
  size?: number | string;
  className?: string;
  style?: React.CSSProperties;
}>;

/**
 * Official authentic brand logos for every named AIProvider in `aiProviderRegistry.ts`.
 * Powered by `@lobehub/icons` (tree-shakable official brand marks).
 * Generic sparkle icons are NEVER used as provider logos.
 */
export const NAMED_AI_PROVIDER_LOGOS: Record<Exclude<AIProvider, 'custom'>, BrandIconComponent> = {
  gemini: Gemini.Color,
  openai: OpenAI,
  anthropic: Claude.Color,
  openrouter: OpenRouter.Color,
  groq: Groq,
  deepseek: DeepSeek.Color,
  xai: Grok,
  mistral: Mistral.Color,
  perplexity: Perplexity.Color,
  together: Together.Color,
  fireworks: Fireworks.Color,
  cohere: Cohere.Color,
  qwen: Qwen.Color,
  moonshot: Moonshot,
  siliconflow: SiliconCloud.Color,
  novita: Novita.Color,
  minimax: Minimax.Color,
  deepinfra: DeepInfra.Color,
  sambanova: SambaNova.Color,
  github: Github,
  zhipu: Zhipu.Color,
  cerebras: Cerebras.Color,
  nvidia: Nvidia.Color,
  huggingface: HuggingFace.Color,
  replicate: Replicate,
  chutes: Chutes,
  voyage: Voyage.Color,
};

export interface AIProviderLogoProps {
  provider: AIProvider;
  size?: number;
  className?: string;
}

export const AIProviderLogo: React.FC<AIProviderLogoProps> = ({
  provider,
  size = 14,
  className,
}) => {
  if (provider === 'custom') {
    return (
      <SFKey
        size={size}
        aria-hidden="true"
        className={cn('shrink-0 text-[#0071e3] dark:text-[#2997ff]', className)}
      />
    );
  }

  const BrandIcon = NAMED_AI_PROVIDER_LOGOS[provider];
  return (
    <span
      aria-hidden="true"
      data-provider-logo={provider}
      className={cn('inline-flex items-center justify-center shrink-0 leading-none', className)}
      style={{ width: size, height: size }}
    >
      <BrandIcon size={size} />
    </span>
  );
};
