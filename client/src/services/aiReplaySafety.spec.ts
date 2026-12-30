import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeminiKeyItem } from './geminiKeyPool';

const mocks = vi.hoisted(() => ({
  pool: [] as any[],
  post: vi.fn(),
}));
vi.mock('./geminiKeyPool', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./geminiKeyPool')>();
  return {
    ...actual,
    getGeminiKeysPool: () => mocks.pool,
    getActiveGeminiKeys: () => mocks.pool.filter((item) => item.isActive),
    updateGeminiKey: (id: string, patch: Partial<GeminiKeyItem>) => {
      mocks.pool = mocks.pool.map((item) => item.id === id ? { ...item, ...patch } : item);
    },
  };
});
vi.mock('@/lib/api', () => ({ api: { post: mocks.post } }));
import { runWritingTool, extractTextFromImageWithFailover, resetBackendCircuitBreaker } from './writingToolsService';

const key = (id: string, project: string, overrides: Partial<GeminiKeyItem> = {}): GeminiKeyItem => ({
  id, name: id, key: 'synthetic-token-' + id, isActive: true, status: 'active',
  provider: 'openai', projectGroupId: project, projectGroupConfidence: 'user_configured',
  ...overrides,
});
describe('AI request outcome and scheduler safety', () => {
  beforeEach(() => { mocks.pool = []; mocks.post.mockReset(); resetBackendCircuitBreaker(); });
  afterEach(() => vi.unstubAllGlobals());
  it('does not dispatch any request when every key is invalid or cooling down', async () => {
    mocks.pool = [key('invalid', 'group-invalid', { status: 'invalid' }), key('cooldown', 'group-cool', { cooldownUntil: new Date(Date.now() + 60_000).toISOString() })];
    const result = await runWritingTool('Synthetic note.', 'proofread');
    expect(result.usedGemini).toBe(false);
    expect(mocks.post).not.toHaveBeenCalled();
    await expect(extractTextFromImageWithFailover('data:image/png;base64,AAAA')).rejects.toThrow('khả dụng');
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it('does not replay a proxy request after an unknown outcome, even with other keys available', async () => {
    mocks.pool = [key('lost', 'group-lost'), key('second', 'group-second')];
    mocks.post.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(runWritingTool('Synthetic note.', 'proofread')).rejects.toThrow('không tự động gửi lại');
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });
  it('skips a sibling key from the same newly exhausted project and tries a distinct project', async () => {
    mocks.pool = [key('quota1', 'same-project'), key('quota2', 'same-project'), key('distinct', 'other-project')];
    mocks.post
      .mockRejectedValueOnce({ response: { status: 429, data: { error: 'AIProcessingError', errorCode: 'QUOTA' } } })
      .mockResolvedValueOnce({ data: { success: true, result: 'OK' } });
    const result = await runWritingTool('Synthetic note.', 'proofread');
    expect(result.usedKeyName).toBe('distinct');
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(mocks.post.mock.calls[1][1].credentials[0].key).toBe('synthetic-token-distinct');
  });
  it('stops after one Gemini generation POST if its response is lost', async () => {
    mocks.pool = [key('gemini-lost', 'group-gemini', { provider: 'gemini', key: 'AIza' + 'synthetic-fixture', model: 'gemini-2.5-flash' }), key('proxy', 'group-proxy')];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(runWritingTool('Synthetic note.', 'proofread')).rejects.toThrow('không tự động gửi lại');
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
