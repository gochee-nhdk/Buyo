import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkProductionHealth, getHealthTargets } from './check-production-health.mjs';
import rootHandler from '../api/health.js';
import clientHandler from '../client/api/health.js';

const health = (platform) => ({ success: true, status: 'ok', mode: 'local-first-stateless', service: `Buyo Backend Proxy (${platform})` });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const html = (text, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/html' } });
const noWait = async () => {};

test('missing variables use the verified production endpoints instead of silently skipping', () => {
  const targets = getHealthTargets({});
  assert.deepEqual(targets.map((target) => target.url), [
    'https://buyo-studio.vercel.app/', 'https://buyo-studio.vercel.app/api/health', 'https://fm-workspace-2.onrender.com/health',
  ]);
  assert.throws(() => getHealthTargets({ BACKEND_HEALTH_URL: 'http://example.invalid' }), /HTTPS/);
});

test('all three deployed surfaces must return the correct service identity', async () => {
  const targets = getHealthTargets({});
  const results = await checkProductionHealth({}, {
    attempts: 1, wait: noWait,
    fetchImpl: async (url) => url === targets[0].url ? html('<title>Buyo</title><div id="root"></div>') :
      url === targets[1].url ? json(health('Vercel')) : json(health('Render')),
  });
  assert.equal(results.length, 3);
  assert.ok(results.every((r) => r.ok));
});

test('health rejects wrong app, malformed JSON, and false-green HTML API responses; retries are bounded', async () => {
  const calls = new Map();
  const results = await checkProductionHealth({}, {
    attempts: 2, wait: noWait,
    fetchImpl: async (url) => {
      calls.set(url, (calls.get(url) || 0) + 1);
      return url.endsWith('/api/health') ? html('Not a serverless health response') :
        url.endsWith('/health') ? json({ status: 'ok' }) : html('<title>Other app</title>');
    },
  });
  assert.ok(results.every((r) => !r.ok && r.attempts === 2));
  assert.deepEqual([...calls.values()], [2, 2, 2]);
});

function response() {
  return {
    statusCode: 0, headers: {}, body: undefined,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; },
  };
}

for (const [name, handler] of [['root', rootHandler], ['client', clientHandler]]) {
  test(`${name} health wrapper supports read-only methods and no-store, denies unexpected methods and Origins`, async () => {
    for (const [method, headers, status] of [
      ['GET', {}, 200], ['HEAD', {}, 200], ['OPTIONS', {}, 200],
      ['POST', {}, 405], ['GET', { origin: 'https://external.example.invalid' }, 403],
    ]) {
      const res = response();
      await handler({ method, headers, url: '/api/health' }, res);
      assert.equal(res.statusCode, status);
      assert.equal(res.headers['cache-control'], 'no-store');
      if (method === 'GET' && status === 200) {
        assert.equal(res.body.service, health('Vercel').service);
        assert.equal(res.body.success, true);
      }
      if (method === 'HEAD') assert.equal(res.body, undefined);
    }
  });
}
