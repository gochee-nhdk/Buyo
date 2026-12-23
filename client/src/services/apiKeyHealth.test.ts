import assert from 'assert';

// Minimal localStorage stub for Node tsx test runtime
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => store.set(k, String(v)),
  removeItem: (k: string) => store.delete(k),
  clear: () => store.clear(),
};

const {
  probeKeyRealtime,
  getFeatureCapabilities,
  __setApiKeyHealthTestOptionsForTests,
} = await import('./apiKeyHealth');

__setApiKeyHealthTestOptionsForTests({ skipBackendRetries: true, retryAfterCapMs: 10 });

console.log('=== API KEY REAL-TIME HEALTH PROBE TESTS ===');

const originalFetch = globalThis.fetch;

try {
  // 1. Active key: ListModels 200 + generateContent 200 -> active, uses x-goog-api-key header (never ?key=)
  const capturedUrls: string[] = [];
  const capturedHeaders: Record<string, string>[] = [];
  globalThis.fetch = (async (url: any, init?: any) => {
    capturedUrls.push(String(url));
    capturedHeaders.push(init?.headers || {});
    if (String(url).endsWith('/models')) {
      return new Response(
        JSON.stringify({
          models: [{ name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] }],
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), { status: 200 });
  }) as any;

  const r1 = await probeKeyRealtime('AIzaSyTEST_ACTIVE_KEY_123456789012345');
  assert.strictEqual(r1.status, 'active', 'Expected active status');
  assert.strictEqual(r1.model, 'gemini-4-hydrogen');
  assert.ok(capturedUrls.every((u) => !u.includes('key=')), 'API key must NEVER appear in URL query string');
  assert.ok(
    capturedHeaders.every((h) => h['x-goog-api-key'] === 'AIzaSyTEST_ACTIVE_KEY_123456789012345'),
    'API key must be sent in x-goog-api-key header'
  );
  console.log('[PASS] 1. Active key verified via real generateContent & x-goog-api-key header (zero ?key= leak)');

  // 2. ListModels 200, but generateContent 429 -> quota_exceeded (catches false positive!)
  globalThis.fetch = (async (url: any) => {
    if (String(url).endsWith('/models')) {
      return new Response(
        JSON.stringify({
          models: [{ name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] }],
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: { message: 'RESOURCE_EXHAUSTED' } }), { status: 429 });
  }) as any;

  const r2 = await probeKeyRealtime('AIzaSyTEST_QUOTA_KEY_1234567890123456');
  assert.strictEqual(r2.status, 'quota_exceeded', 'ListModels 200 + generateContent 429 must report quota_exceeded');
  console.log('[PASS] 2. ListModels 200 + generateContent 429 accurately detected as quota_exceeded');

  // 3. Invalid key (400 API_KEY_INVALID) -> invalid
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'API_KEY_INVALID' } }), { status: 400 })) as any;

  const r3 = await probeKeyRealtime('AIzaSyTEST_INVALID_KEY_12345678901234');
  assert.strictEqual(r3.status, 'invalid', 'API_KEY_INVALID must report invalid');
  console.log('[PASS] 3. Invalid key accurately detected as invalid');

  // 4. Network error (fetch throws) -> network_error (NOT invalid)
  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as any;

  const r4 = await probeKeyRealtime('AIzaSyTEST_NETWORK_ERR_12345678901234');
  assert.strictEqual(r4.status, 'network_error', 'Network failure must report network_error, not invalid');
  console.log('[PASS] 4. Network failure accurately reported as network_error');

  // 4b. Upstream 503 temporary outage -> network_error (NOT false invalid!)
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'Service Unavailable' } }), { status: 503 })) as any;

  const r4b = await probeKeyRealtime('AIzaSyTEST_503_OUTAGE_KEY_1234567890');
  assert.strictEqual(r4b.status, 'network_error', 'HTTP 503 must report network_error, never invalid');
  console.log('[PASS] 4b. Upstream 503 outage accurately reported as network_error (no false invalid)');

  // 4c. Auto-selects gemini-helium over older models when ListModels returns multiple & uses minimal thinking
  let capturedBody4c: any = null;
  globalThis.fetch = (async (url: any, init?: any) => {
    if (String(url).endsWith('/models')) {
      return new Response(
        JSON.stringify({
          models: [
            { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-helium', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
        { status: 200 }
      );
    }
    capturedBody4c = init?.body ? JSON.parse(init.body) : null;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), { status: 200 });
  }) as any;

  const r4c = await probeKeyRealtime('AIzaSyTEST_HELIUM_KEY_12345678901234');
  assert.strictEqual(r4c.status, 'active');
  assert.strictEqual(r4c.model, 'gemini-helium', 'Must auto-select newest token-efficient gemini-helium');
  assert.strictEqual(
    capturedBody4c?.generationConfig?.thinkingConfig?.thinkingLevel,
    'minimal',
    'Probe must use thinkingLevel="minimal" on gemini-helium for fastest lowest-cost verification'
  );
  console.log('[PASS] 4c. Auto-selected gemini-helium with minimal thinkingLevel on realtime probe');

  // 5. Feature capabilities mapping
  const capGemini = getFeatureCapabilities([
    { id: '1', name: 'K1', key: 'AIzaSy123456789012345678901234567890', provider: 'gemini', isActive: true, status: 'active' },
  ]);
  assert.strictEqual(capGemini.writingTools.ready, true);
  assert.strictEqual(capGemini.imageOcr.ready, true);
  assert.strictEqual(capGemini.liveTextRefine.ready, true);

  const capNonGemini = getFeatureCapabilities([
    { id: '2', name: 'K2', key: 'sk-legacy-12345678901234567890', provider: 'gemini', isActive: true, status: 'active' },
  ]);
  assert.strictEqual(capNonGemini.imageOcr.ready, false, 'Non-Gemini key cannot do Gemini Vision OCR');
  console.log('[PASS] 5. Feature capabilities accurately exclude non-Gemini keys from Vision OCR');

  // 6. Vertex AI Express (AQ.) key: preferredModel probed FIRST in 1 request instead of 4
  const aqCalls: string[] = [];
  globalThis.fetch = (async (url: any) => {
    aqCalls.push(String(url));
    if (String(url).includes('gemini-3.1-flash-lite:generateContent')) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Model not found' } }), { status: 404 });
  }) as any;

  const r6 = await probeKeyRealtime('AQ.Ab8TEST_PREFERRED_MODEL_001', { preferredModel: 'gemini-3.1-flash-lite' });
  assert.strictEqual(r6.status, 'active');
  assert.strictEqual(r6.model, 'gemini-3.1-flash-lite');
  assert.strictEqual(aqCalls.length, 1, `Expected 1 request when preferredModel works, got ${aqCalls.length}`);
  console.log('[PASS] 6. Vertex AQ. key hits preferredModel on request #1 (no wasted 404 probes)');

  // 7. Vertex AI Express (AQ.) key: generativelanguage 401/403 must NEVER poison aiplatform 404/503 into false "invalid"
  globalThis.fetch = (async (url: any) => {
    const hostname = new URL(String(url)).hostname;
    if (hostname === 'aiplatform.googleapis.com') {
      return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Not found' } }), { status: 404 });
    }
    if (hostname === 'generativelanguage.googleapis.com') {
      return new Response(JSON.stringify({ error: { status: 'UNAUTHENTICATED', message: 'API_KEY_INVALID' } }), { status: 401 });
    }
    throw new TypeError('Failed to fetch');
  }) as any;

  const r7 = await probeKeyRealtime('AQ.Ab8TEST_NO_FALSE_INVALID_002');
  assert.strictEqual(r7.status, 'network_error', 'AQ. key with aiplatform 404 + generativelanguage 401 must NOT be marked invalid');
  console.log('[PASS] 7. Secondary generativelanguage 401 never poisons valid Vertex AQ. key into invalid');

  // 8. Vertex AI Express (AQ.) key: transient burst 429 recovers cleanly on single backoff retry
  let burstAttempts = 0;
  globalThis.fetch = (async (url: any) => {
    if (String(url).includes('gemini-3.1-flash-lite:generateContent')) {
      burstAttempts += 1;
      if (burstAttempts === 1) {
        return new Response(JSON.stringify({ error: { message: 'RESOURCE_EXHAUSTED' } }), {
          status: 429,
          headers: { 'retry-after': '0.4' },
        });
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
  }) as any;

  const r8 = await probeKeyRealtime('AQ.Ab8TEST_BURST_RECOVERY_003', { preferredModel: 'gemini-3.1-flash-lite' });
  assert.strictEqual(r8.status, 'active', 'Transient single burst 429 should recover cleanly on backoff retry');
  assert.strictEqual(burstAttempts, 2, 'Should perform exactly 1 backoff retry');
  console.log('[PASS] 8. Transient burst 429 recovers cleanly on polite backoff retry');

  console.log('=== ALL API KEY HEALTH TESTS PASSED ===');
} finally {
  __setApiKeyHealthTestOptionsForTests(null);
  globalThis.fetch = originalFetch;
}
