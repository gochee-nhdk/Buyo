import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, isSafeRetryableRequest } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const jsonResponse = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

describe('HTTP replay, response, and coalescing policy', () => {
  it('keeps potentially billable POSTs single-attempt after an ambiguous network failure', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_API_URL', 'https://fallback.example.invalid');
    await expect(api.post('/ai/chat', {}, { baseURL: '/api', suppressErrorToast: true })).rejects.toMatchObject({ code: 'ERR_NETWORK' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isSafeRetryableRequest('post', '/notifications/verify-smtp-other', false)).toBe(false);
    expect(isSafeRetryableRequest('post', '/notifications/send?route=/notifications/verify-smtp', false)).toBe(false);
  });

  it('does not fall back after an application/provider 404', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: 'ProviderError', message: 'Model not found' }, 404));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_API_URL', 'https://fallback.example.invalid');
    await expect(api.post('/ai/chat', {}, { baseURL: '/api' })).rejects.toMatchObject({ response: { status: 404 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retains fallback when the Vercel route is definitively absent', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('Not found', { status: 404, headers: { 'x-vercel-error': 'NOT_FOUND' } }))
      .mockResolvedValueOnce(jsonResponse({ success: true }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_API_URL', 'https://fallback.example.invalid');
    await expect(api.post('/ai/chat', {}, { baseURL: '/api' })).resolves.toMatchObject({ data: { success: true } });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/ai/chat', 'https://fallback.example.invalid/api/ai/chat']);
  });

  it('does not report malformed successful JSON as success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('invalid-json', { headers: { 'Content-Type': 'application/json' } })));
    await expect(api.post('/ai/chat', {}, { baseURL: '/api' })).rejects.toMatchObject({ code: 'ERR_BAD_RESPONSE', response: { status: 200 } });
  });

  it('honors timeout while consuming a successful response body', async () => {
    const fetchMock = vi.fn((_url, init: RequestInit) => Promise.resolve({
      ok: true, status: 200, statusText: 'OK', headers: new Headers({ 'Content-Type': 'application/json' }),
      json: () => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })),
    }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.post('/ai/chat', {}, { timeout: 5, baseURL: '/api' })).rejects.toMatchObject({ code: 'ECONNABORTED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('coalesces identical GETs but not callers with different deadlines', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({ ok: true })));
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([api.get('/health', { timeout: 100 }), api.get('/health', { timeout: 100 }), api.get('/health', { timeout: 500 })]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('recognizes a legitimate no-content response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204, headers: { 'Content-Type': 'application/json' } })));
    await expect(api.post('/ai/chat', {})).resolves.toMatchObject({ data: null, status: 204 });
  });
});
