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
  discoverApiKeyRealtime,
  getFeatureCapabilities,
  __setApiKeyHealthTestOptionsForTests,
} = await import('./apiKeyHealth');
const {
  classifyKeyPrefix,
} = await import('./aiProviderRegistry');
const {
  selectEligibleCredentials,
} = await import('./aiResource/apiKeyScheduler');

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

  // 5. Feature capabilities mapping across multi-provider keys
  const capGemini = getFeatureCapabilities([
    { id: '1', name: 'K1', key: 'AIzaSy123456789012345678901234567890', provider: 'gemini', isActive: true, status: 'active' },
  ]);
  assert.strictEqual(capGemini.writingTools.ready, true);
  assert.strictEqual(capGemini.imageOcr.ready, true);
  assert.strictEqual(capGemini.liveTextRefine.ready, true);
  assert.strictEqual(capGemini.voiceDictation?.ready, true);

  const capTextOnly = getFeatureCapabilities([
    { id: '2', name: 'K2', key: 'pplx-12345678901234567890123456', provider: 'perplexity', isActive: true, status: 'active' },
  ]);
  assert.strictEqual(capTextOnly.writingTools.ready, true, 'Text-only provider supports Writing Tools');
  assert.strictEqual(capTextOnly.imageOcr.ready, false, 'Text-only provider excluded from Vision OCR');
  assert.strictEqual(capTextOnly.voiceDictation?.ready, false, 'Text-only provider excluded from Audio AI');

  const capClaude = getFeatureCapabilities([
    { id: '3', name: 'K3', key: 'sk-ant-api03-12345678901234567890', provider: 'anthropic', isActive: true, status: 'active' },
  ]);
  assert.strictEqual(capClaude.imageOcr.ready, true, 'Anthropic Claude supports Vision OCR');
  assert.strictEqual(capClaude.voiceDictation?.ready, false, 'Anthropic Claude does not support Audio transcription');
  console.log('[PASS] 5. Feature capabilities accurately map text, Vision OCR, and Audio AI across providers');

  const capDenied = getFeatureCapabilities([
    { id: 'bad', name: 'QA', key: ['AQ.', 'fake-auth-key'].join(''), provider: 'gemini', isActive: true, status: 'invalid' },
  ]);
  assert.strictEqual(capDenied.imageOcr.label.includes('quota'), false);
  assert.strictEqual(capDenied.voiceDictation?.label.includes('quota'), false);
  console.log('[PASS] 5b. Auth denial is not misreported as Vision or Audio quota');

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

  // 9. Stage 1 deterministic prefix classifier across all major provider formats
  assert.strictEqual(classifyKeyPrefix('AIzaSy1234567890').provider, 'gemini');
  assert.strictEqual(classifyKeyPrefix('AQ.Ab8RN6Vertex').provider, 'gemini');
  assert.strictEqual(classifyKeyPrefix('sk-ant-api03-xyz').provider, 'anthropic');
  assert.strictEqual(classifyKeyPrefix('sk-or-v1-abc123').provider, 'openrouter');
  assert.strictEqual(classifyKeyPrefix('sk-proj-abc123').provider, 'openai');
  assert.strictEqual(classifyKeyPrefix('gsk_abc123456').provider, 'groq');
  assert.strictEqual(classifyKeyPrefix('xai-abc123456').provider, 'xai');
  assert.strictEqual(classifyKeyPrefix('pplx-abc123456').provider, 'perplexity');
  assert.strictEqual(classifyKeyPrefix('fw_abc123456').provider, 'fireworks');
  assert.strictEqual(classifyKeyPrefix('tgp_v1_abc123').provider, 'together');
  assert.strictEqual(classifyKeyPrefix('csk-abc123456').provider, 'cerebras');
  assert.strictEqual(classifyKeyPrefix('nvapi-abc123456').provider, 'nvidia');
  assert.strictEqual(classifyKeyPrefix('hf_abc123456').provider, 'huggingface');
  const ambigSk = classifyKeyPrefix('sk-generic1234567890');
  assert.strictEqual(ambigSk.confidence, 'ambiguous');
  assert.ok(ambigSk.candidates.includes('openai') && ambigSk.candidates.includes('deepseek'));
  console.log('[PASS] 9. Stage 1 prefix classifier handles all exact and ambiguous provider prefixes');

  // 10. Stage 2 discoverApiKeyRealtime zero-token live model discovery for Gemini
  globalThis.fetch = (async (url: any) => {
    if (String(url).includes('/v1beta/models')) {
      return new Response(
        JSON.stringify({
          models: [
            { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as any;
  const disc = await discoverApiKeyRealtime('AIzaSyDISCOVER_TEST_1234567890');
  assert.strictEqual(disc.matched, true);
  assert.strictEqual(disc.provider, 'gemini');
  assert.ok(disc.availableModels.includes('gemini-2.5-flash'));
  assert.ok(!disc.availableModels.includes('embedding-001'), 'Non-chat embedding models must be filtered out');
  console.log('[PASS] 10. discoverApiKeyRealtime filters non-chat models and ranks Gemini models');

  // 9b. Extended Stage 1 prefixes (sk-admin-, ghp_, github_pat_, Zhipu dot-format, expanded sk- & opaque races)
  assert.strictEqual(classifyKeyPrefix(['sk', 'admin', 'fixture123'].join('-')).provider, 'openai');
  assert.strictEqual(classifyKeyPrefix(['ghp', 'fixtureToken12345678'].join('_')).provider, 'github');
  assert.strictEqual(classifyKeyPrefix(['github', 'pat', 'fixtureToken123'].join('_')).provider, 'github');
  assert.strictEqual(classifyKeyPrefix('0123456789abcdef0123456789abcdef.AbCdEfGhIjKl').provider, 'zhipu');
  assert.ok(ambigSk.candidates.includes('siliconflow') && ambigSk.candidates.includes('novita') && ambigSk.candidates.includes('minimax'));
  const opaque = classifyKeyPrefix('opaque-token-without-prefix-123456');
  assert.ok(opaque.candidates.includes('sambanova') && opaque.candidates.includes('deepinfra'));
  console.log('[PASS] 9b. Extended Stage 1 prefixes (sk-admin, GitHub Models, Zhipu dot-format, expanded candidates)');

  // Do not transmit ambiguous/opaque keys until the provider is selected.
  let unauthorizedDiscoveryCalls = 0;
  globalThis.fetch = (async () => {
    unauthorizedDiscoveryCalls += 1;
    throw new Error('Unexpected network call');
  }) as any;
  for (const fixture of ['sk-' + 'ambiguous-fixture-1234', 'opaque-fixture-1234']) {
    const discovery = await discoverApiKeyRealtime(fixture);
    assert.strictEqual(discovery.matched, false);
    assert.strictEqual(discovery.provider, null);
    const verification = await probeKeyRealtime(fixture);
    assert.strictEqual(verification.success, false);
  }
  assert.strictEqual(unauthorizedDiscoveryCalls, 0);

  // 11. Capability-aware credential scheduler (requireVision & requireAudio)
  const multiPool = [
    { id: 'd1', name: 'DeepSeek', key: ['sk', 'deepseek', '123456'].join('-'), provider: 'deepseek' as const, isActive: true, status: 'active' as const },
    { id: 'c1', name: 'Claude', key: ['sk', 'ant', 'api03', '123456'].join('-'), provider: 'anthropic' as const, isActive: true, status: 'active' as const },
    { id: 'g1', name: 'Groq', key: ['gsk', '12345678901234'].join('_'), provider: 'groq' as const, isActive: true, status: 'active' as const },
  ];
  const visionEligible = selectEligibleCredentials(multiPool, { requireVision: true });
  assert.ok(!visionEligible.some((k) => k.item.id === 'd1'), 'DeepSeek must be excluded from Vision requests');
  assert.ok(visionEligible.some((k) => k.item.id === 'c1'), 'Claude must be eligible for Vision requests');
  const audioEligible = selectEligibleCredentials(multiPool, { requireAudio: true });
  assert.deepStrictEqual(audioEligible.map((k) => k.item.id), ['g1'], 'Only Groq is audio-eligible in this pool');
  console.log('[PASS] 11. Capability-aware scheduler accurately filters text, vision, and audio keys');

  console.log('=== ALL API KEY HEALTH TESTS PASSED ===');
} finally {
  __setApiKeyHealthTestOptionsForTests(null);
  globalThis.fetch = originalFetch;
}
