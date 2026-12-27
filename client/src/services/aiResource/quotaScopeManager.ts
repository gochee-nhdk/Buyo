/**
 * Buyo AI Resource Manager - Project-Aware Quota Scope Manager & Cross-Tab Sync
 *
 * Key invariant:
 * - Gemini rate limits (RPM/TPM/RPD) apply per Google Cloud Project, NOT per API key.
 * - Unknown project groups share a conservative default scope so Buyo never falsely claims
 *   independent capacity or blindly rotates sibling keys in an exhausted project.
 * - Zero raw API keys are ever stored in quota state or BroadcastChannel payloads.
 */

import type { QuotaErrorCategory, ResetConfidence } from './quotaClassifier';
import { logRecoveredError } from '@/lib/logger';

export type ProjectGroupConfidence = 'provider_confirmed' | 'user_configured' | 'unknown';

export type QuotaDimension = 'RPM' | 'TPM' | 'RPD' | 'PROJECT' | 'MODEL';

export interface QuotaScopeState {
  scopeKey: string;
  provider: string;
  projectGroupId: string;
  confidence: ProjectGroupConfidence;
  model: string; // '*' means project-wide scope
  dimension: QuotaDimension;
  lastErrorCategory: QuotaErrorCategory;
  cooldownUntilMs: number;
  resetAtIso: string | null;
  resetConfidence: ResetConfidence;
  observedAtMs: number;
  inFlightRecovery: boolean;
}

export const UNKNOWN_PROJECT_GROUP_ID = 'project_unknown_default';
const STORAGE_KEY = 'buyo_ai_quota_scopes_v1';
const BROADCAST_CHANNEL_NAME = 'buyo-ai-resource-v1';

const scopeMap = new Map<string, QuotaScopeState>();
let hydrated = false;
let channel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const cb of listeners) {
    try {
      cb();
    } catch (err) { logRecoveredError('quotaScopeManager', err); }
  }
}

export function subscribeQuotaScopes(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resolveEffectiveProjectGroup(item: {
  projectGroupId?: string;
  projectGroupConfidence?: ProjectGroupConfidence;
}): { projectGroupId: string; confidence: ProjectGroupConfidence } {
  const clean = (item.projectGroupId || '').trim();
  if (clean && item.projectGroupConfidence && item.projectGroupConfidence !== 'unknown') {
    return { projectGroupId: clean, confidence: item.projectGroupConfidence };
  }
  if (clean) {
    return { projectGroupId: clean, confidence: 'user_configured' };
  }
  return { projectGroupId: UNKNOWN_PROJECT_GROUP_ID, confidence: 'unknown' };
}

export function buildScopeKey(provider: string, projectGroupId: string, model: string): string {
  return `${provider.toLowerCase()}::${projectGroupId}::${(model || '*').toLowerCase()}`;
}

function hydrateFromStorage(): void {
  if (hydrated) return;
  hydrated = true;
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    for (const entry of parsed) {
      if (!entry || typeof entry.scopeKey !== 'string') continue;
      // Drop already-expired cooldown entries during hydration
      if (typeof entry.cooldownUntilMs === 'number' && entry.cooldownUntilMs > now) {
        scopeMap.set(entry.scopeKey, { ...entry, inFlightRecovery: false });
      }
    }
  } catch {
    // Ignore corrupted cache
  }

  if (typeof BroadcastChannel !== 'undefined' && !channel) {
    try {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'scope_update' && msg.state && typeof msg.state.scopeKey === 'string') {
          scopeMap.set(msg.state.scopeKey, msg.state);
          notifyListeners();
        } else if (msg.type === 'scope_clear' && typeof msg.scopeKey === 'string') {
          scopeMap.delete(msg.scopeKey);
          notifyListeners();
        } else if (msg.type === 'scope_reset') {
          scopeMap.clear();
          notifyListeners();
        }
      };
    } catch {
      channel = null;
    }
  }
}

function persistToStorage(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const now = Date.now();
    const active = Array.from(scopeMap.values())
      .filter((s) => s.cooldownUntilMs > now)
      .map((s) => ({ ...s, inFlightRecovery: false }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(active));
  } catch (err) { logRecoveredError('quotaScopeManager', err); }
}

function broadcast(payload: unknown): void {
  if (!channel) return;
  try {
    channel.postMessage(payload);
  } catch (err) { logRecoveredError('quotaScopeManager', err); }
}

function categoryToDimension(category: QuotaErrorCategory): QuotaDimension {
  if (category === 'RATE_LIMITED_RPM') return 'RPM';
  if (category === 'RATE_LIMITED_TPM') return 'TPM';
  if (category === 'DAILY_QUOTA_EXHAUSTED') return 'RPD';
  if (category === 'MODEL_UNAVAILABLE') return 'MODEL';
  return 'PROJECT';
}

export function recordQuotaFailure(input: {
  provider: string;
  projectGroupId: string;
  confidence: ProjectGroupConfidence;
  model?: string;
  category: QuotaErrorCategory;
  scope: 'project' | 'model';
  cooldownMs: number;
  resetAtIso?: string | null;
  resetConfidence?: ResetConfidence;
  nowMs?: number;
}): QuotaScopeState {
  hydrateFromStorage();
  const nowMs = input.nowMs ?? Date.now();
  const normalizedModel = input.scope === 'project' ? '*' : input.model || '*';
  const scopeKey = buildScopeKey(input.provider, input.projectGroupId, normalizedModel);
  const state: QuotaScopeState = {
    scopeKey,
    provider: input.provider,
    projectGroupId: input.projectGroupId,
    confidence: input.confidence,
    model: normalizedModel,
    dimension: categoryToDimension(input.category),
    lastErrorCategory: input.category,
    cooldownUntilMs: nowMs + Math.max(0, input.cooldownMs),
    resetAtIso: input.resetAtIso ?? new Date(nowMs + Math.max(0, input.cooldownMs)).toISOString(),
    resetConfidence: input.resetConfidence ?? 'estimated',
    observedAtMs: nowMs,
    inFlightRecovery: false,
  };
  scopeMap.set(scopeKey, state);
  persistToStorage();
  broadcast({ type: 'scope_update', state });
  notifyListeners();
  return state;
}

export function recordQuotaSuccess(input: {
  provider: string;
  projectGroupId: string;
  model?: string;
}): void {
  hydrateFromStorage();
  const projectKey = buildScopeKey(input.provider, input.projectGroupId, '*');
  let changed = false;
  if (scopeMap.delete(projectKey)) {
    broadcast({ type: 'scope_clear', scopeKey: projectKey });
    changed = true;
  }
  if (input.model) {
    const modelKey = buildScopeKey(input.provider, input.projectGroupId, input.model);
    if (scopeMap.delete(modelKey)) {
      broadcast({ type: 'scope_clear', scopeKey: modelKey });
      changed = true;
    }
  }
  if (changed) {
    persistToStorage();
    notifyListeners();
  }
}

export function getActiveCooldownForScope(
  provider: string,
  projectGroupId: string,
  model?: string,
  nowMs = Date.now()
): QuotaScopeState | null {
  hydrateFromStorage();
  const projectKey = buildScopeKey(provider, projectGroupId, '*');
  const projState = scopeMap.get(projectKey);
  if (projState) {
    if (projState.cooldownUntilMs > nowMs) return projState;
    scopeMap.delete(projectKey);
  }
  if (model && model !== '*') {
    const modelKey = buildScopeKey(provider, projectGroupId, model);
    const modState = scopeMap.get(modelKey);
    if (modState) {
      if (modState.cooldownUntilMs > nowMs) return modState;
      scopeMap.delete(modelKey);
    }
  }
  return null;
}

export function listActiveQuotaScopes(nowMs = Date.now()): QuotaScopeState[] {
  hydrateFromStorage();
  const active: QuotaScopeState[] = [];
  for (const [key, state] of scopeMap.entries()) {
    if (state.cooldownUntilMs > nowMs) {
      active.push(state);
    } else {
      scopeMap.delete(key);
    }
  }
  return active.sort((a, b) => a.cooldownUntilMs - b.cooldownUntilMs);
}

/** Test-only helper to isolate quota scope tests cleanly. */
export function __resetQuotaScopesForTests(): void {
  scopeMap.clear();
  hydrated = true;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (err) { logRecoveredError('quotaScopeManager', err); }
  }
  broadcast({ type: 'scope_reset' });
  notifyListeners();
}
