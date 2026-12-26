import React from 'react';
import {
  CerebrasBrandMark,
  ChutesBrandMark,
  ClaudeBrandMark,
  CohereBrandMark,
  DeepInfraBrandMark,
  DeepSeekBrandMark,
  FireworksBrandMark,
  GeminiBrandMark,
  GithubBrandMark,
  GrokBrandMark,
  GroqBrandMark,
  HuggingFaceBrandMark,
  MinimaxBrandMark,
  MistralBrandMark,
  MoonshotBrandMark,
  NovitaBrandMark,
  NvidiaBrandMark,
  OpenAIBrandMark,
  OpenRouterBrandMark,
  PerplexityBrandMark,
  QwenBrandMark,
  ReplicateBrandMark,
  SambaNovaBrandMark,
  SiliconCloudBrandMark,
  TogetherBrandMark,
  VoyageBrandMark,
  ZhipuBrandMark,
  type OfficialBrandMarkComponent,
} from './officialProviderBrandMarks';
import { SFKey } from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';
import type { AIProvider } from '@/services/aiProviderRegistry';

/**
 * Official authentic brand logos for every named AIProvider in `aiProviderRegistry.ts`.
 * Vendored verbatim from `@lobehub/icons` v6.21.0 (MIT) pure leaf SVG marks with zero
 * runtime dependency on `@lobehub/icons` or `@lobehub/ui`.
 * Generic sparkle icons are NEVER used as provider logos.
 */
export const NAMED_AI_PROVIDER_LOGOS: Record<Exclude<AIProvider, 'custom'>, OfficialBrandMarkComponent> = {
  gemini: GeminiBrandMark,
  openai: OpenAIBrandMark,
  anthropic: ClaudeBrandMark,
  openrouter: OpenRouterBrandMark,
  groq: GroqBrandMark,
  deepseek: DeepSeekBrandMark,
  xai: GrokBrandMark,
  mistral: MistralBrandMark,
  perplexity: PerplexityBrandMark,
  together: TogetherBrandMark,
  fireworks: FireworksBrandMark,
  cohere: CohereBrandMark,
  qwen: QwenBrandMark,
  moonshot: MoonshotBrandMark,
  siliconflow: SiliconCloudBrandMark,
  novita: NovitaBrandMark,
  minimax: MinimaxBrandMark,
  deepinfra: DeepInfraBrandMark,
  sambanova: SambaNovaBrandMark,
  github: GithubBrandMark,
  zhipu: ZhipuBrandMark,
  cerebras: CerebrasBrandMark,
  nvidia: NvidiaBrandMark,
  huggingface: HuggingFaceBrandMark,
  replicate: ReplicateBrandMark,
  chutes: ChutesBrandMark,
  voyage: VoyageBrandMark,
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
