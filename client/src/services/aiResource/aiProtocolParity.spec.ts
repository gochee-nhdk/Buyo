import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach } from 'vitest';
import {
  AI_PROVIDER_LIST,
  classifyKeyPrefix as classifyKeyPrefixTs,
} from '../aiProviderRegistry';
// @ts-expect-error ESM serverless module without .d.ts
import * as clientAiProviders from '../../../api/_lib/aiProviders.js';
// @ts-expect-error ESM serverless module without .d.ts
import * as clientAiProtocol from '../../../api/_lib/aiProtocolClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');

function normalizeModuleSyntaxForParity(source: string): string {
  return source
    .replace(/\r\n/g, '\n')
    .replace(/^'use strict';\n+/, '')
    .replace(
      /^import\s+\{([\s\S]*?)\}\s+from\s+'\.\/aiProviders\.js';\n+/m,
      '/* IMPORTS:$1 */\n',
    )
    .replace(
      /^const\s+\{([\s\S]*?)\}\s*=\s*require\('\.\/aiProviders'\);\n+/m,
      '/* IMPORTS:$1 */\n',
    )
    .replace(/^export\s+(?=(?:async\s+)?(?:function|const)\s)/gm, '')
    .replace(/\n+module\.exports\s*=\s*\{[\s\S]*?\};\s*$/, '')
    .trim();
}

function extractEsmExportNames(source: string): string[] {
  const matches = source.matchAll(/^export\s+(?:async\s+)?(?:function|const)\s+([A-Za-z0-9_]+)/gm);
  return Array.from(matches, (m) => m[1]).sort();
}

function extractCjsExportNames(source: string): string[] {
  const block = source.match(/module\.exports\s*=\s*\{([\s\S]*?)\};/);
  if (!block) return [];
  return block[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .sort();
}

/** Dynamically assemble non-secret synthetic test tokens (zero hardcoded secret literals). */
function syntheticToken(parts: string[], fillChar = 'a', fillLen = 24): string {
  return [...parts, fillChar.repeat(fillLen)].join('');
}

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('FE-BE AI Protocol Zero-Drift Parity Guard', () => {
  it('keeps client/api/_lib/aiProviders.js and server/src/lib/aiProviders.js byte-for-byte identical in logic & exports', () => {
    const clientSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'client/api/_lib/aiProviders.js'),
      'utf8',
    );
    const serverSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'server/src/lib/aiProviders.js'),
      'utf8',
    );

    expect(normalizeModuleSyntaxForParity(clientSrc)).toBe(
      normalizeModuleSyntaxForParity(serverSrc),
    );
    expect(extractEsmExportNames(clientSrc)).toEqual(extractCjsExportNames(serverSrc));
  });

  it('keeps client/api/_lib/aiProtocolClient.js and server/src/lib/aiProtocolClient.js byte-for-byte identical in logic & exports', () => {
    const clientSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'client/api/_lib/aiProtocolClient.js'),
      'utf8',
    );
    const serverSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'server/src/lib/aiProtocolClient.js'),
      'utf8',
    );

    expect(normalizeModuleSyntaxForParity(clientSrc)).toBe(
      normalizeModuleSyntaxForParity(serverSrc),
    );
    expect(extractEsmExportNames(clientSrc)).toEqual(extractCjsExportNames(serverSrc));
  });

  it('keeps AI_PROVIDER_LIST (TS) and AI_PROVIDERS (JS) 1-to-1 synchronized on provider IDs', () => {
    const tsIds = AI_PROVIDER_LIST.map((p) => p.id).sort();
    const jsIds = Object.keys(clientAiProviders.AI_PROVIDERS).sort();
    expect(tsIds).toEqual(jsIds);
  });
});

describe('Universal classifyKeyPrefix() Coverage & JS-TS Parity', () => {
  const vectors: Array<{
    label: string;
    token: string;
    expectedProvider: string | null;
    expectedConfidence: 'exact' | 'ambiguous' | 'unknown';
  }> = [
    { label: 'Google AI Studio', token: syntheticToken(['AI', 'za'], 'x', 35), expectedProvider: 'gemini', expectedConfidence: 'exact' },
    { label: 'Vertex Express', token: syntheticToken(['A', 'Q', '.'], 'y', 36), expectedProvider: 'gemini', expectedConfidence: 'exact' },
    { label: 'OpenAI Project', token: syntheticToken(['sk', '-proj-'], 'b', 32), expectedProvider: 'openai', expectedConfidence: 'exact' },
    { label: 'OpenAI Service Account', token: syntheticToken(['sk', '-svcacct-'], 'c', 32), expectedProvider: 'openai', expectedConfidence: 'exact' },
    { label: 'OpenAI Admin', token: syntheticToken(['sk', '-admin-'], 'd', 32), expectedProvider: 'openai', expectedConfidence: 'exact' },
    { label: 'Ambiguous sk-', token: syntheticToken(['sk', '-'], 'e', 32), expectedProvider: 'openai', expectedConfidence: 'ambiguous' },
    { label: 'Anthropic Claude', token: syntheticToken(['sk', '-ant-'], 'f', 32), expectedProvider: 'anthropic', expectedConfidence: 'exact' },
    { label: 'OpenRouter v1', token: syntheticToken(['sk', '-or-v1-'], 'g', 32), expectedProvider: 'openrouter', expectedConfidence: 'exact' },
    { label: 'OpenRouter short', token: syntheticToken(['sk', '-or-'], 'h', 32), expectedProvider: 'openrouter', expectedConfidence: 'exact' },
    { label: 'Groq', token: syntheticToken(['gsk', '_'], 'j', 32), expectedProvider: 'groq', expectedConfidence: 'exact' },
    { label: 'xAI Grok', token: syntheticToken(['xai', '-'], 'k', 32), expectedProvider: 'xai', expectedConfidence: 'exact' },
    { label: 'Perplexity', token: syntheticToken(['pplx', '-'], 'm', 32), expectedProvider: 'perplexity', expectedConfidence: 'exact' },
    { label: 'Fireworks', token: syntheticToken(['fw', '_'], 'n', 28), expectedProvider: 'fireworks', expectedConfidence: 'exact' },
    { label: 'Together v1', token: syntheticToken(['tgp', '_v1_'], 'p', 28), expectedProvider: 'together', expectedConfidence: 'exact' },
    { label: 'Together 64-hex', token: 'a1b2c3d4'.repeat(8), expectedProvider: 'together', expectedConfidence: 'exact' },
    { label: 'Cerebras', token: syntheticToken(['csk', '-'], 'q', 28), expectedProvider: 'cerebras', expectedConfidence: 'exact' },
    { label: 'NVIDIA NIM', token: syntheticToken(['nvapi', '-'], 'r', 28), expectedProvider: 'nvidia', expectedConfidence: 'exact' },
    { label: 'Hugging Face', token: syntheticToken(['hf', '_'], 's', 28), expectedProvider: 'huggingface', expectedConfidence: 'exact' },
    { label: 'GitHub ghp_', token: syntheticToken(['ghp', '_'], 't', 32), expectedProvider: 'github', expectedConfidence: 'exact' },
    { label: 'GitHub fine-grained', token: syntheticToken(['github', '_pat_'], 'u', 32), expectedProvider: 'github', expectedConfidence: 'exact' },
    { label: 'Zhipu 32hex.suffix', token: `${'deadbeef'.repeat(4)}.${'Z'.repeat(16)}`, expectedProvider: 'zhipu', expectedConfidence: 'exact' },
    { label: 'MiniMax JWT', token: ['eyJ' + 'A'.repeat(18), 'B'.repeat(24), 'C'.repeat(20)].join('.'), expectedProvider: 'minimax', expectedConfidence: 'exact' },
    { label: 'Replicate', token: syntheticToken(['r8', '_'], 'v', 28), expectedProvider: 'replicate', expectedConfidence: 'exact' },
    { label: 'Chutes AI', token: syntheticToken(['cpk', '_'], 'w', 28), expectedProvider: 'chutes', expectedConfidence: 'exact' },
    { label: 'Voyage AI', token: syntheticToken(['pa', '-'], 'z', 28), expectedProvider: 'voyage', expectedConfidence: 'exact' },
    { label: 'Unknown prefix', token: ['un', 'known', '_', 'tok', '123456'].join(''), expectedProvider: null, expectedConfidence: 'unknown' },
  ];

  it.each(vectors)('classifies $label identically in JS and TS', ({ token, expectedProvider, expectedConfidence }) => {
    const jsRes = clientAiProviders.classifyKeyPrefix(token);
    const tsRes = classifyKeyPrefixTs(token);

    expect(jsRes.provider).toBe(expectedProvider);
    expect(jsRes.confidence).toBe(expectedConfidence);
    expect(tsRes.provider).toBe(jsRes.provider);
    expect(tsRes.confidence).toBe(jsRes.confidence);
    expect(tsRes.candidates).toEqual(jsRes.candidates);
  });
});

describe('HTTP 402/429 & 403/404 Fallback Auth Detection in aiProtocolClient', () => {
  const EXPECTED_QUOTA_MSG = 'Khóa hợp lệ nhưng tài khoản đang hết số dư hoặc chạm hạn mức';

  it('treats HTTP 402 Payment Required on /models as matched quota_exceeded with clear Vietnamese copy', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Insufficient balance' } }), { status: 402 })) as typeof fetch;

    const result = await clientAiProtocol.discoverApiKeyOnServer({
      apiKey: syntheticToken(['xai', '-'], 'a', 24),
    });

    expect(result.matched).toBe(true);
    expect(result.status).toBe('quota_exceeded');
    expect(result.provider).toBe('xai');
    expect(result.message).toBe(EXPECTED_QUOTA_MSG);
  });

  it('treats HTTP 429 Rate Limit on /models as matched quota_exceeded with clear Vietnamese copy', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Too many requests' } }), { status: 429 })) as typeof fetch;

    const result = await clientAiProtocol.discoverApiKeyOnServer({
      apiKey: syntheticToken(['gsk', '_'], 'b', 24),
    });

    expect(result.matched).toBe(true);
    expect(result.status).toBe('quota_exceeded');
    expect(result.provider).toBe('groq');
    expect(result.message).toBe(EXPECTED_QUOTA_MSG);
  });

  it('treats HTTP 402 on OpenRouter /auth/key as matched quota_exceeded', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Insufficient credits' } }), { status: 402 })) as typeof fetch;

    const result = await clientAiProtocol.discoverApiKeyOnServer({
      apiKey: syntheticToken(['sk', '-or-v1-'], 'c', 24),
    });

    expect(result.matched).toBe(true);
    expect(result.status).toBe('quota_exceeded');
    expect(result.provider).toBe('openrouter');
    expect(result.message).toBe(EXPECTED_QUOTA_MSG);
  });

  it('probes up to 2 fallback models on /models 403 and marks active when upstream returns 404 model_not_found / 400 invalid model', async () => {
    const calledUrls: string[] = [];
    let chatCalls = 0;

    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = String(url);
      calledUrls.push(u);
      if (u.endsWith('/models')) {
        return new Response(JSON.stringify({ error: { message: 'Forbidden: missing api.model.read' } }), { status: 403 });
      }
      chatCalls += 1;
      if (chatCalls === 1) {
        return new Response(JSON.stringify({ error: { message: 'model_not_found: gpt-4o-mini' } }), { status: 404 });
      }
      return new Response(JSON.stringify({ error: { message: 'The model gpt-4.1-mini does not exist' } }), { status: 400 });
    }) as typeof fetch;

    const result = await clientAiProtocol.discoverApiKeyOnServer({
      apiKey: syntheticToken(['sk', '-proj-'], 'd', 28),
    });

    expect(chatCalls).toBe(2);
    expect(calledUrls[0]).toContain('/models');
    expect(result.matched).toBe(true);
    expect(result.status).toBe('active');
    expect(result.provider).toBe('openai');
    expect(result.availableModels.length).toBeGreaterThan(0);
  });

  it('does NOT falsely mark active when /models returns 403 and fallback chat returns 401 Unauthorized', async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/models')) {
        return new Response(JSON.stringify({ error: { message: 'Forbidden' } }), { status: 403 });
      }
      return new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 });
    }) as typeof fetch;

    const result = await clientAiProtocol.discoverApiKeyOnServer({
      apiKey: syntheticToken(['sk', '-proj-'], 'e', 28),
    });

    expect(result.matched).toBe(false);
    expect(result.status).toBe('invalid');
    expect(result.availableModels).toEqual([]);
  });

  it('aborts losing candidate probes immediately on early-win race', async () => {
    const abortedSignals: boolean[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.deepseek.com') {
        return new Response(
          JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }),
          { status: 200 },
        );
      }
      return new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig) {
          sig.addEventListener('abort', () => {
            abortedSignals.push(true);
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }
      });
    }) as typeof fetch;

    const result = await clientAiProtocol.discoverApiKeyOnServer({
      apiKey: syntheticToken(['sk', '-'], 'f', 28),
    });

    expect(result.matched).toBe(true);
    expect(result.status).toBe('active');
    expect(result.provider).toBe('deepseek');
    expect(result.model).toBe('deepseek-chat');
    expect(abortedSignals.length).toBeGreaterThan(0);
  });
});
