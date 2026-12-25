/**
 * Buyo AI Resource Manager - Deterministic Project-Aware Credential Scheduler
 *
 * Guarantees:
 * - Never selects disabled, invalid, masked, or cooling-down credentials.
 * - Never rotates through multiple keys inside the SAME exhausted Project Group.
 * - Respects model-specific restrictions without disabling unrelated models.
 * - Provides a lightweight per-scope concurrency guard.
 */

import type { GeminiKeyItem } from '../geminiKeyPool';
import { getProviderCapabilities } from '../aiProviderRegistry';
import {
  getActiveCooldownForScope,
  resolveEffectiveProjectGroup,
} from './quotaScopeManager';

export interface SelectCredentialsOptions {
  requestedModel?: string;
  requireVision?: boolean;
  requireAudio?: boolean;
  nowMs?: number;
}

export interface ScheduledCandidate {
  item: GeminiKeyItem;
  projectGroupId: string;
  isPrimary: boolean;
}

export function selectEligibleCredentials(
  pool: GeminiKeyItem[],
  options: SelectCredentialsOptions = {}
): ScheduledCandidate[] {
  const nowMs = options.nowMs ?? Date.now();
  const seenExhaustedProjects = new Set<string>();
  const eligible: ScheduledCandidate[] = [];

  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    if (!item || !item.isActive) continue;
    const cleanKey = (item.key || '').trim();
    if (!cleanKey || cleanKey.includes('••••')) continue;
    if (item.status === 'invalid') continue;

    const provider = item.provider || 'gemini';
    const caps = getProviderCapabilities(provider, item.customModel || item.model);
    if (options.requireVision && !caps.vision) continue;
    if (options.requireAudio && !caps.audio) continue;

    // Respect credential-level cooldown deadline if recorded directly on the item
    if (item.cooldownUntil) {
      const untilMs = Date.parse(item.cooldownUntil);
      if (Number.isFinite(untilMs) && untilMs > nowMs) continue;
    }

    const { projectGroupId } = resolveEffectiveProjectGroup(item);
    if (seenExhaustedProjects.has(projectGroupId)) continue;

    const cooldown = getActiveCooldownForScope(provider, projectGroupId, options.requestedModel, nowMs);
    if (cooldown) {
      seenExhaustedProjects.add(projectGroupId);
      continue;
    }

    eligible.push({
      item,
      projectGroupId,
      isPrimary: i === 0,
    });
  }

  // Deterministic preference: primary first, then higher user priority, then active status, then lowest measured latency
  const statusRank: Record<string, number> = {
    active: 0,
    unchecked: 1,
    checking: 2,
    network_error: 3,
    quota_exceeded: 4,
    invalid: 5,
  };

  const getLatencyRank = (latencyMs?: number): number =>
    typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs > 0
      ? latencyMs
      : Number.POSITIVE_INFINITY;

  return eligible.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    const priDiff = (b.item.priority ?? 0) - (a.item.priority ?? 0);
    if (priDiff !== 0) return priDiff;
    const rankDiff = (statusRank[a.item.status] ?? 9) - (statusRank[b.item.status] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    const latA = getLatencyRank(a.item.latencyMs);
    const latB = getLatencyRank(b.item.latencyMs);
    if (latA !== latB) return latA - latB;
    return 0;
  });
}

// Per-scope bounded concurrency slot tracker
const activeSlotsByScope = new Map<string, number>();

export function tryAcquireScopeSlot(scopeKey: string, maxConcurrency = 2): (() => void) | null {
  const current = activeSlotsByScope.get(scopeKey) ?? 0;
  if (current >= maxConcurrency) return null;
  activeSlotsByScope.set(scopeKey, current + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = Math.max(0, (activeSlotsByScope.get(scopeKey) ?? 1) - 1);
    if (next === 0) activeSlotsByScope.delete(scopeKey);
    else activeSlotsByScope.set(scopeKey, next);
  };
}
