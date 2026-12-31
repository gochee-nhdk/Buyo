import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const buildId = 'abcd01234567';
const shell = 'buyo-shell-' + buildId;
const origin = 'https://example.test';
const source = fs.readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  .replaceAll('__BUILD_ID__', buildId)
  .replace('/* __PRECACHE_ASSETS__ */ []', JSON.stringify(['/assets/main.js', '/assets/main.css']));
const html = `<meta name="fm-build-id" content="${buildId}">`;
function createWorker() {
  const handlers = new Map<string, (event: any) => void>();
  const cacheMap = new Map<string, Map<string, Response>>();
  const norm = (request: any) => new URL(typeof request === 'string' ? request : request.url, origin).href;
  const caches = {
    async open(name: string) {
      if (!cacheMap.has(name)) cacheMap.set(name, new Map());
      const entries = cacheMap.get(name)!;
      return {
        put: async (request: any, response: Response) => { entries.set(norm(request), response.clone()); },
        match: async (request: any) => entries.get(norm(request))?.clone(),
        delete: async (request: any) => entries.delete(norm(request)),
        keys: async () => [...entries.keys()].map((url) => ({ url })),
      };
    },
    keys: async () => [...cacheMap.keys()],
    delete: async (name: string) => cacheMap.delete(name),
    async match(request: any) {
      for (const entries of cacheMap.values()) {
        const response = entries.get(norm(request));
        if (response) return response.clone();
      }
    },
  };
  let network = async (request: any): Promise<Response> => {
    const path = new URL(norm(request)).pathname;
    if (path === '/' || path === '/index.html') return new Response(html, { headers: { 'content-type': 'text/html' } });
    return new Response('asset', { headers: { 'content-type': 'text/plain' } });
  };
  const self = {
    location: { origin },
    registration: {},
    clients: { claim: async () => {} },
    addEventListener: (name: string, fn: (event: any) => void) => { handlers.set(name, fn); },
  };
  vm.runInNewContext(source, { self, URL, Response, Promise, caches, fetch: (...args: [any]) => network(...args) });
  async function dispatch(name: string, props: Record<string, unknown> = {}) {
    const waits: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    handlers.get(name)!({
      ...props,
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
      respondWith: (promise: Promise<Response>) => { response = promise; },
    });
    const result = response ? await response : undefined;
    await Promise.all(waits);
    return result;
  }
  return { dispatch, cacheMap, caches, setNetwork: (fn: typeof network) => { network = fn; } };
}
describe('service worker build-specific offline shell', () => {
  it('precaches required startup modules, keeps them after offline reload and does not poison old HTML', async () => {
    const worker = createWorker();
    await worker.dispatch('install');
    expect(await (await worker.caches.open(shell)).match('/assets/main.js')).toBeDefined();
    expect(await (await worker.caches.open(shell)).match('/assets/main.css')).toBeDefined();
    worker.setNetwork(async () => new Response('NEW DEPLOYMENT'));
    const request = { url: origin + '/purchase-orders', mode: 'navigate', method: 'GET' };
    expect(await (await worker.dispatch('fetch', { request }))?.text()).toBe('NEW DEPLOYMENT');
    worker.setNetwork(async () => { throw new Error('offline'); });
    expect(await (await worker.dispatch('fetch', { request }))?.text()).toBe(html);
    expect(await (await worker.dispatch('fetch', { request: { url: origin + '/assets/main.js', method: 'GET' } }))?.text()).toBe('asset');
  });
  it('rejects incomplete builds and preserves previous shells and unrelated OCR caches', async () => {
    const worker = createWorker();
    await worker.caches.open('buyo-shell-old');
    await worker.caches.open('buyo-neural-ocr-models-v2');
    worker.setNetwork(async (url: string) => new Response(url === '/assets/main.js' ? 'SPA fallback' : html, { headers: { 'content-type': 'text/html' } }));
    await expect(worker.dispatch('install')).rejects.toThrow('Incomplete');
    expect(worker.cacheMap.has(shell)).toBe(false);
    expect(worker.cacheMap.has('buyo-shell-old')).toBe(true);
    expect(worker.cacheMap.has('buyo-neural-ocr-models-v2')).toBe(true);
  });
  it('reads an OCR range without caching a partial response and supports a full cached offline binary', async () => {
    const worker = createWorker();
    const url = origin + '/ocr/ort/ort-wasm-simd-threaded.jsep.wasm';
    const request = { url, method:'GET', headers: new Headers({Range:'bytes=0-3'}) };
    let calls=0;
    worker.setNetwork(async () => { calls++; return new Response(new Uint8Array([0,97,115,109]),{status:206}); });
    expect((await worker.dispatch('fetch',{request}))?.status).toBe(206);
    expect(await worker.caches.match(url)).toBeUndefined();
    const cached = await worker.caches.open(shell);
    await cached.put(url,new Response(new Uint8Array([0,97,115,109,1,0,0,0])));
    worker.setNetwork(async () => { calls++; throw new Error('offline'); });
    expect((await worker.dispatch('fetch',{request}))?.status).toBe(200);
    expect(calls).toBe(1);
  });
  it('keeps the previous shell and OCR cache on activation', async () => {
    const worker = createWorker();
    await worker.caches.open('buyo-shell-extra-old');
    await worker.caches.open('buyo-shell-previous');
    await worker.caches.open('buyo-neural-ocr-models-v2');
    await worker.dispatch('install');
    await worker.dispatch('activate');
    expect([...worker.cacheMap.keys()]).toEqual(['buyo-shell-previous', 'buyo-neural-ocr-models-v2', shell]);
  });
});
