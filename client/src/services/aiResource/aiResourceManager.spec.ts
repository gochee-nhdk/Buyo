import { describe, it, expect, beforeEach } from 'vitest';
import {
  classifyGeminiError,
  getNextPacificMidnightIso,
  parseGoogleRetryDelayMs,
  parseRetryAfterHeaderMs,
  redactApiSecrets,
} from './quotaClassifier';
import {
  recordQuotaFailure,
  recordQuotaSuccess,
  getActiveCooldownForScope,
  resolveEffectiveProjectGroup,
  UNKNOWN_PROJECT_GROUP_ID,
  __resetQuotaScopesForTests,
} from './quotaScopeManager';
import {
  selectEligibleCredentials,
  tryAcquireScopeSlot,
} from './apiKeyScheduler';
import {
  recordAiUsage,
  getAiUsageSummary,
  clearAiUsageStats,
} from './aiUsageService';
import {
  maskApiKey,
  replaceGeminiKey,
  saveGeminiKeysPool,
  getGeminiKeysPool,
  hasDuplicateGeminiKey,
  type GeminiKeyItem,
} from '../geminiKeyPool';
import { initVault } from '../localSecretVault';
import { isSafeRetryableRequest } from '../../lib/api';

const makeFakeGeminiKey = (suffix: string): string => ['AIza', 'Sy', suffix].join('');

describe('Buyo AI Resource Manager', () => {
  beforeEach(() => {
    if (typeof globalThis.localStorage === 'undefined') {
      const store = new Map<string, string>();
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, value: string) => {
            store.set(key, String(value));
          },
          removeItem: (key: string) => {
            store.delete(key);
          },
          clear: () => {
            store.clear();
          },
          key: (index: number) => Array.from(store.keys())[index] ?? null,
          get length() {
            return store.size;
          },
        },
      });
    }
    __resetQuotaScopesForTests();
    clearAiUsageStats();
    localStorage.clear();
  });

  describe('1. Quota Error Classifier', () => {
    it('distinguishes RPM, TPM, and RPD under HTTP 429', () => {
      const rpm = classifyGeminiError({
        httpStatus: 429,
        payload: {
          error: {
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded for quota metric GenerateRequestsPerMinute',
          },
        },
        retryAfterHeader: '12',
      });
      expect(rpm.category).toBe('RATE_LIMITED_RPM');
      expect(rpm.scope).toBe('project');
      expect(rpm.retryAfterMs).toBe(12_000);
      expect(rpm.resetConfidence).toBe('provider_reported');

      const tpm = classifyGeminiError({
        httpStatus: 429,
        payload: {
          error: {
            status: 'RESOURCE_EXHAUSTED',
            message: 'Input tokens per minute limit exceeded (TPM)',
          },
        },
      });
      expect(tpm.category).toBe('RATE_LIMITED_TPM');
      expect(tpm.scope).toBe('model');

      const rpd = classifyGeminiError({
        httpStatus: 429,
        payload: {
          error: {
            status: 'RESOURCE_EXHAUSTED',
            message: 'RequestsPerDay quota exhausted for model',
          },
        },
      });
      expect(rpd.category).toBe('DAILY_QUOTA_EXHAUSTED');
      expect(rpd.scope).toBe('model');
      expect(rpd.retryable).toBe(false);
      expect(rpd.resetAtIso).toBeTruthy();
    });

    it('distinguishes billing, spend limit, 401 invalid, 403 permission, 404 model unavailable, 503 overload, and timeout', () => {
      expect(
        classifyGeminiError({
          httpStatus: 403,
          payload: { error: { message: 'Please enable billing on your account' } },
        }).category
      ).toBe('BILLING_REQUIRED');

      expect(
        classifyGeminiError({
          httpStatus: 429,
          payload: { error: { message: 'Project spend limit exceeded' } },
        }).category
      ).toBe('SPEND_LIMIT_EXCEEDED');

      expect(
        classifyGeminiError({
          httpStatus: 401,
          payload: { error: { status: 'UNAUTHENTICATED', message: 'API_KEY_INVALID' } },
        }).category
      ).toBe('INVALID_KEY');

      expect(
        classifyGeminiError({
          httpStatus: 403,
          payload: { error: { status: 'PERMISSION_DENIED', message: 'HTTP referrer blocked' } },
        }).category
      ).toBe('PERMISSION_DENIED');

      const model404 = classifyGeminiError({
        httpStatus: 404,
        payload: { error: { status: 'NOT_FOUND', message: 'Model not found' } },
      });
      expect(model404.category).toBe('MODEL_UNAVAILABLE');
      expect(model404.legacyStatus).not.toBe('invalid');

      const overload = classifyGeminiError({ httpStatus: 503 });
      expect(overload.category).toBe('UPSTREAM_OVERLOAD');
      expect(overload.legacyStatus).toBe('network_error');

      const timeout = classifyGeminiError({ error: { name: 'AbortError', message: 'aborted' } });
      expect(timeout.category).toBe('TIMEOUT');
      expect(timeout.retryable).toBe(false);
    });

    it('handles Retry-After headers, Google RetryInfo.retryDelay, and malformed payloads safely', () => {
      expect(parseRetryAfterHeaderMs('30')).toBe(30_000);
      expect(parseGoogleRetryDelayMs([{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '7.5s' }])).toBe(7_500);
      expect(classifyGeminiError({ payload: 'corrupt' }).category).toBe('UNKNOWN');
    });

    it('computes Pacific Time midnight reset accurately across PST and PDT', () => {
      // Winter (PST = UTC-8): 2026-01-15 10:00 UTC -> next LA midnight is 2026-01-16 08:00 UTC
      const winterReset = getNextPacificMidnightIso(Date.UTC(2026, 0, 15, 10, 0, 0));
      expect(winterReset).toBe('2026-01-16T08:00:00.000Z');

      // Summer (PDT = UTC-7): 2026-07-15 10:00 UTC -> next LA midnight is 2026-07-16 07:00 UTC
      const summerReset = getNextPacificMidnightIso(Date.UTC(2026, 6, 15, 10, 0, 0));
      expect(summerReset).toBe('2026-07-16T07:00:00.000Z');
    });
  });

  describe('2. Project-Aware Quota Scopes & Scheduler', () => {
    const basePool: GeminiKeyItem[] = [
      {
        id: 'k_a1',
        name: 'Proj A Key 1',
        key: makeFakeGeminiKey('PROJECT_A_KEY_ONE_1111111111'),
        provider: 'gemini',
        isActive: true,
        status: 'active',
        projectGroupId: 'proj-a',
        projectGroupConfidence: 'user_configured',
      },
      {
        id: 'k_a2',
        name: 'Proj A Key 2',
        key: makeFakeGeminiKey('PROJECT_A_KEY_TWO_2222222222'),
        provider: 'gemini',
        isActive: true,
        status: 'active',
        projectGroupId: 'proj-a',
        projectGroupConfidence: 'user_configured',
      },
      {
        id: 'k_b1',
        name: 'Proj B Key 1',
        key: makeFakeGeminiKey('PROJECT_B_KEY_ONE_3333333333'),
        provider: 'gemini',
        isActive: true,
        status: 'active',
        projectGroupId: 'proj-b',
        projectGroupConfidence: 'user_configured',
      },
    ];

    it('shares project-level cooldown across sibling keys and skips to independent project', () => {
      const now = 1_700_000_000_000;
      recordQuotaFailure({
        provider: 'gemini',
        projectGroupId: 'proj-a',
        confidence: 'user_configured',
        category: 'PROJECT_QUOTA_EXHAUSTED',
        scope: 'project',
        cooldownMs: 60_000,
        nowMs: now,
      });

      const eligible = selectEligibleCredentials(basePool, { nowMs: now + 5_000 });
      expect(eligible.map((e) => e.item.id)).toEqual(['k_b1']);

      // Passive recovery after cooldown expires
      const recovered = selectEligibleCredentials(basePool, { nowMs: now + 61_000 });
      expect(recovered.map((e) => e.item.id)).toEqual(['k_a1', 'k_a2', 'k_b1']);
    });

    it('isolates model-specific TPM cooldown without disabling unrelated models', () => {
      const now = 1_700_000_000_000;
      recordQuotaFailure({
        provider: 'gemini',
        projectGroupId: 'proj-a',
        confidence: 'user_configured',
        model: 'gemini-helium',
        category: 'RATE_LIMITED_TPM',
        scope: 'model',
        cooldownMs: 60_000,
        nowMs: now,
      });

      const heliumCandidates = selectEligibleCredentials(basePool, {
        requestedModel: 'gemini-helium',
        nowMs: now + 1_000,
      });
      expect(heliumCandidates.map((e) => e.item.id)).toEqual(['k_b1']);

      const liteCandidates = selectEligibleCredentials(basePool, {
        requestedModel: 'gemini-3.5-flash-lite',
        nowMs: now + 1_000,
      });
      expect(liteCandidates.map((e) => e.item.id)).toEqual(['k_a1', 'k_a2', 'k_b1']);

      recordQuotaSuccess({ provider: 'gemini', projectGroupId: 'proj-a', model: 'gemini-helium' });
      expect(getActiveCooldownForScope('gemini', 'proj-a', 'gemini-helium', now + 2_000)).toBeNull();
    });

    it('groups unknown credentials conservatively under unknown_default', () => {
      const pg = resolveEffectiveProjectGroup({});
      expect(pg.projectGroupId).toBe(UNKNOWN_PROJECT_GROUP_ID);
      expect(pg.confidence).toBe('unknown');
    });

    it('enforces bounded per-scope concurrency slots', () => {
      const s1 = tryAcquireScopeSlot('gemini::proj-a::*', 1);
      expect(s1).not.toBeNull();
      expect(tryAcquireScopeSlot('gemini::proj-a::*', 1)).toBeNull();
      s1?.();
      expect(tryAcquireScopeSlot('gemini::proj-a::*', 1)).not.toBeNull();
    });
  });

  describe('3. Duplicate Billing Protection, Atomic Replacement & Secret Safety', () => {
    it('blocks automatic retries on ambiguous POST /ai/* network failures and timeouts', () => {
      expect(isSafeRetryableRequest('post', '/ai/chat', false, false)).toBe(false);
      expect(isSafeRetryableRequest('post', '/ai/chat', false, true)).toBe(false);
      expect(isSafeRetryableRequest('post', '/ai/extract-image-text', false, true)).toBe(false);
    });

    it('replaces a key atomically while rejecting invalid or duplicate keys', async () => {
      await initVault({ isLockEnabled: false });
      const originalKey = makeFakeGeminiKey('ORIGINAL_KEY_111111111111111');
      const existingKey = makeFakeGeminiKey('EXISTING_KEY_222222222222222');
      const newValidKey = makeFakeGeminiKey('NEW_VALID_KEY_3333333333333');
      saveGeminiKeysPool([
        {
          id: 'k1',
          name: 'Key 1',
          key: originalKey,
          provider: 'gemini',
          isActive: true,
          status: 'active',
        },
        {
          id: 'k2',
          name: 'Key 2',
          key: existingKey,
          provider: 'gemini',
          isActive: true,
          status: 'active',
        },
      ]);

      expect(hasDuplicateGeminiKey(existingKey, 'k1')).toBe(true);
      expect(replaceGeminiKey('k1', existingKey).ok).toBe(false);
      expect(replaceGeminiKey('k1', '   ').ok).toBe(false);

      const syntheticAnthropicKey = ['sk', 'ant', 'api03', 'valid', 'test', 'fixture', '123456'].join('-');
      const anthropicRes = replaceGeminiKey('k1', syntheticAnthropicKey);
      expect(anthropicRes.ok).toBe(true);
      expect(getGeminiKeysPool()[0].provider).toBe('anthropic');

      const okRes = replaceGeminiKey('k1', newValidKey, {
        projectGroupId: 'team-prod',
      });
      expect(okRes.ok).toBe(true);
      expect(getGeminiKeysPool()[0].key).toBe(newValidKey);
      expect(getGeminiKeysPool()[0].provider).toBe('gemini');
      expect(getGeminiKeysPool()[0].status).toBe('unchecked');
      expect(getGeminiKeysPool()[0].projectGroupId).toBe('team-prod');
    });

    it('redacts raw API keys and separates actual vs estimated token telemetry', () => {
      const secret = makeFakeGeminiKey('VERY_SECRET_KEY_VALUE_987654321');
      expect(redactApiSecrets(`Error with key ${secret}`)).not.toContain(secret);
      expect(maskApiKey(secret)).not.toContain('VERY_SECRET_KEY');

      recordAiUsage({
        credentialId: 'k1',
        projectGroupId: 'proj-a',
        provider: 'gemini',
        model: 'gemini-helium',
        actualInputTokens: 120,
        actualOutputTokens: 30,
        latencyMs: 250,
      });
      recordAiUsage({
        credentialId: 'k1',
        projectGroupId: 'proj-a',
        provider: 'gemini',
        model: 'gemini-helium',
        estimatedInputTokens: 40,
        estimatedOutputTokens: 10,
        latencyMs: 150,
      });

      const summary = getAiUsageSummary();
      expect(summary.totalRequests).toBe(2);
      expect(summary.actualTotalTokens).toBe(150);
      expect(summary.estimatedTotalTokens).toBe(50);
      expect(JSON.stringify(summary)).not.toContain('AIzaSy');
    });
  });
});
