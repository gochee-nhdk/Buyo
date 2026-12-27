/**
 * Buyo AI Resource Manager - Privacy-Safe AI Usage Telemetry Service
 *
 * Strictly distinguishes provider-reported token counts ('actual') from local heuristics ('estimated').
 * NEVER stores raw API keys, prompts, or sensitive business documents.
 */

import {
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
} from '../localSecretVault';
import { logRecoveredError } from '@/lib/logger';

export interface AiUsageRecord {
  credentialId: string;
  projectGroupId: string;
  provider: string;
  model: string;
  requests: number;
  errorCount: number;
  failoverCount: number;
  actualInputTokens: number;
  actualOutputTokens: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  totalLatencyMs: number;
  lastUsedAt: string;
}

export interface AiUsageSummary {
  totalRequests: number;
  totalErrors: number;
  totalFailovers: number;
  actualInputTokens: number;
  actualOutputTokens: number;
  actualTotalTokens: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedTotalTokens: number;
  avgLatencyMs: number;
  byKey: AiUsageRecord[];
}

const STORAGE_KEY = 'buyo_ai_usage_v1';
const usageMap = new Map<string, AiUsageRecord>();
let hydrated = false;

function keyOf(credentialId: string, model: string): string {
  return `${credentialId}::${model}`;
}

function hydrate(): void {
  if (hydrated) return;
  try {
    const raw = getCachedLocalSecret(STORAGE_KEY);
    if (!raw) return;
    hydrated = true;
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return;
    for (const r of list) {
      if (r && typeof r.credentialId === 'string' && typeof r.model === 'string') {
        usageMap.set(keyOf(r.credentialId, r.model), r);
      }
    }
  } catch (err) { logRecoveredError('aiUsageService', err); }
}

function persist(): void {
  try {
    void setCachedLocalSecret(STORAGE_KEY, JSON.stringify(Array.from(usageMap.values())));
  } catch (err) { logRecoveredError('aiUsageService', err); }
}

export function estimateTokensRough(text: string): number {
  if (!text) return 0;
  // Conservative Vietnamese/English char heuristic (~3.5 chars/token)
  return Math.max(1, Math.ceil(text.length / 3.5));
}

export function recordAiUsage(entry: {
  credentialId: string;
  projectGroupId: string;
  provider: string;
  model: string;
  latencyMs?: number;
  isError?: boolean;
  isFailover?: boolean;
  actualInputTokens?: number;
  actualOutputTokens?: number;
  estimatedInputTokens?: number;
  estimatedOutputTokens?: number;
}): void {
  hydrate();
  const k = keyOf(entry.credentialId, entry.model);
  const existing = usageMap.get(k) || {
    credentialId: entry.credentialId,
    projectGroupId: entry.projectGroupId,
    provider: entry.provider,
    model: entry.model,
    requests: 0,
    errorCount: 0,
    failoverCount: 0,
    actualInputTokens: 0,
    actualOutputTokens: 0,
    estimatedInputTokens: 0,
    estimatedOutputTokens: 0,
    totalLatencyMs: 0,
    lastUsedAt: new Date().toISOString(),
  };

  existing.requests += 1;
  if (entry.isError) existing.errorCount += 1;
  if (entry.isFailover) existing.failoverCount += 1;
  if (typeof entry.latencyMs === 'number' && entry.latencyMs > 0) {
    existing.totalLatencyMs += Math.round(entry.latencyMs);
  }
  if (typeof entry.actualInputTokens === 'number' && entry.actualInputTokens > 0) {
    existing.actualInputTokens += entry.actualInputTokens;
  } else if (typeof entry.estimatedInputTokens === 'number' && entry.estimatedInputTokens > 0) {
    existing.estimatedInputTokens += entry.estimatedInputTokens;
  }
  if (typeof entry.actualOutputTokens === 'number' && entry.actualOutputTokens > 0) {
    existing.actualOutputTokens += entry.actualOutputTokens;
  } else if (typeof entry.estimatedOutputTokens === 'number' && entry.estimatedOutputTokens > 0) {
    existing.estimatedOutputTokens += entry.estimatedOutputTokens;
  }
  existing.lastUsedAt = new Date().toISOString();

  usageMap.set(k, existing);
  persist();
}

export function getAiUsageSummary(): AiUsageSummary {
  hydrate();
  const byKey = Array.from(usageMap.values());
  let totalRequests = 0;
  let totalErrors = 0;
  let totalFailovers = 0;
  let actualInputTokens = 0;
  let actualOutputTokens = 0;
  let estimatedInputTokens = 0;
  let estimatedOutputTokens = 0;
  let totalLatencyMs = 0;

  for (const r of byKey) {
    totalRequests += r.requests;
    totalErrors += r.errorCount;
    totalFailovers += r.failoverCount;
    actualInputTokens += r.actualInputTokens;
    actualOutputTokens += r.actualOutputTokens;
    estimatedInputTokens += r.estimatedInputTokens;
    estimatedOutputTokens += r.estimatedOutputTokens;
    totalLatencyMs += r.totalLatencyMs;
  }

  return {
    totalRequests,
    totalErrors,
    totalFailovers,
    actualInputTokens,
    actualOutputTokens,
    actualTotalTokens: actualInputTokens + actualOutputTokens,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedTotalTokens: estimatedInputTokens + estimatedOutputTokens,
    avgLatencyMs: totalRequests > 0 ? Math.round(totalLatencyMs / totalRequests) : 0,
    byKey,
  };
}

export function clearAiUsageStats(): void {
  usageMap.clear();
  hydrated = true;
  try {
    removeCachedLocalSecret(STORAGE_KEY);
  } catch (err) { logRecoveredError('aiUsageService', err); }
}
