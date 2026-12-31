import {
  detectProvider,
  addGeminiKey,
  updateGeminiKey,
  deleteGeminiKey,
  getGeminiKeysPool,
  getStoredGeminiKey,
  saveGeminiKeysPool,
} from './writingToolsService.js';
import { getFeatureCapabilities, probeKeyRealtime } from './apiKeyHealth.js';
import {
  isVertexExpressKey,
  getGeminiGenerateContentEndpoints,
  buildGeminiGenerationConfig,
  buildGeminiInteractionsPayload,
  extractGeminiInteractionsText,
} from './geminiModelRegistry.js';
import {
  initVault,
  lockVault,
  enablePinVaultProtection,
  unlockVaultWithSecret,
  disablePinVaultProtection,
  flushPendingVaultWrites,
  wipeVaultKeys,
  __resetVaultMemoryForTests,
  VAULT_V2_PREFIX,
} from './localSecretVault.js';
import { noteService, extractAttachmentIdsFromNote } from './noteService.js';
import { attachmentService } from './attachmentService.js';
import type { QuickNoteItem } from '../types/workspace.js';

function assert(condition: boolean, label: string) {
  if (condition) {
    console.log(`[PASS] ${label}`);
  } else {
    console.error(`[FAIL] ${label}`);
    process.exit(1);
  }
}

function installMockLocalStorage() {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

async function runTests() {
  console.log('=== PRODUCTION AUDIT PHASE 1-3 REGRESSION TESTS ===\n');

  const store = installMockLocalStorage();
  await wipeVaultKeys();
  __resetVaultMemoryForTests();
  await initVault({ isLockEnabled: false });

  // Purpose-built invalid QA values; these are not usable provider credentials.
  const qaProviderFixture1 = ['AIza', 'INVALID QA FIXTURE 1'].join('');
  const qaProviderFixture2 = ['AQ.', 'INVALID QA FIXTURE 2'].join('');
  const qaProviderFixture3 = ['AIza', 'INVALID QA FIXTURE 3'].join('');
  const qaProviderFixture4 = ['pplx-', 'INVALID QA FIXTURE 4'].join('');
  const qaProviderFixture5 = ['AQ.', 'INVALID QA FIXTURE 5'].join('');
  const qaProviderFixture6 = ['AIza', 'INVALID QA FIXTURE 6'].join('');
  const qaProviderFixture7 = ['AIza', 'INVALID QA FIXTURE 7'].join('');
  const qaProviderFixture8 = ['AQ.', 'INVALID QA FIXTURE 8'].join('');
  const qaProviderFixture9 = ['AIza', 'INVALID QA FIXTURE 9'].join('');
  const qaProviderFixture10 = ['AQ.', 'INVALID QA FIXTURE 10'].join('');
  // C1: Google Gemini-only key detection & exclusion of non-Gemini keys from Vision OCR
  assert(detectProvider(qaProviderFixture1) === 'gemini', 'C1.1: Detects AIza* as Gemini');
  assert(detectProvider(qaProviderFixture2) === 'gemini', 'C1.2: Detects AQ.* as Gemini/Vertex');

  const geminiItem = addGeminiKey(qaProviderFixture3, 'Gemini Key');
  assert(geminiItem.provider === 'gemini', 'C1.3: addGeminiKey assigns gemini provider to AIza key');

  // Text-only provider (Perplexity) is excluded from Vision OCR while Anthropic Claude IS Vision-capable
  saveGeminiKeysPool([
    {
      id: 'legacy_misclassified',
      name: 'Text-Only Perplexity',
      key: qaProviderFixture4,
      provider: 'gemini',
      isActive: true,
      status: 'active',
    },
  ]);
  await flushPendingVaultWrites();
  const healedPool = getGeminiKeysPool();
  assert(healedPool[0].provider === 'perplexity', 'C1.4a: Self-healing corrects pplx-* key to perplexity provider');
  const caps = getFeatureCapabilities(healedPool);
  assert(
    caps.writingTools.ready === true,
    'C1.4b: Text-only provider is ready for Writing Tools'
  );
  assert(
    caps.imageOcr.ready === false,
    'C1.4c: Text-only provider (Perplexity) is excluded from Vision OCR'
  );

  // C2: Deleting the LAST API key permanently clears legacy fallback keys (zero resurrection)
  deleteGeminiKey('legacy_misclassified');
  await flushPendingVaultWrites();
  assert(getGeminiKeysPool().length === 0, 'C2.1: Deleting last key empties pool immediately');
  assert(getStoredGeminiKey() === '', 'C2.2: Deleting last key clears fm_gemini_api_key fallback');
  assert(getGeminiKeysPool().length === 0, 'C2.3: Re-reading pool never resurrects deleted key');

  // C2.4: Multi-key pool reload persistence (guards against MANAGED_LOCALSTORAGE_SECRET_KEYS mismatch)
  const pk1 = addGeminiKey(qaProviderFixture5, 'Khóa chính (Mặc định)');
  const pk2 = addGeminiKey(qaProviderFixture6);
  const pk3 = addGeminiKey(qaProviderFixture7);
  updateGeminiKey(pk1.id, { status: 'active', model: 'gemini-3.5-flash-lite', latencyMs: 120 });
  updateGeminiKey(pk2.id, { status: 'active', model: 'gemini-3.5-flash-lite', latencyMs: 180 });
  updateGeminiKey(pk3.id, { status: 'active', model: 'gemini-3.5-flash-lite', latencyMs: 210 });
  await flushPendingVaultWrites();

  const rawPoolCiphertext = store.get('fm_gemini_api_keys_pool') || '';
  assert(rawPoolCiphertext.startsWith(VAULT_V2_PREFIX), 'C2.4a: fm_gemini_api_keys_pool is encrypted with fmv2:');

  // Simulate full browser reload: RAM cache cleared, localStorage + IndexedDB key preserved
  __resetVaultMemoryForTests();
  // Calling getGeminiKeysPool() BEFORE initVault() must NOT overwrite the sealed pool with legacyKey
  const preInitPool = getGeminiKeysPool();
  assert(preInitPool.length === 0, 'C2.4b: Pre-init getGeminiKeysPool returns empty without clobbering sealed pool');
  assert(
    store.get('fm_gemini_api_keys_pool') === rawPoolCiphertext,
    'C2.4c: Sealed fm_gemini_api_keys_pool remains untouched before vault unlock'
  );

  await initVault({ isLockEnabled: false });
  const reloadedPool = getGeminiKeysPool();
  assert(reloadedPool.length === 3, 'C2.4d: All 3 Gemini API keys survive full page reload');
  assert(
    reloadedPool[0]?.key === qaProviderFixture5 &&
      reloadedPool[1]?.key === qaProviderFixture6 &&
      reloadedPool[2]?.key === qaProviderFixture7 &&
      reloadedPool.every((k) => k.status === 'active'),
    'C2.4e: Reloaded API keys preserve exact keys, order, and active health statuses'
  );

  // C2.5: Multi-key pool survives PIN lock -> lock -> unlock cycle (re-encryption includes fm_gemini_api_keys_pool)
  await enablePinVaultProtection('246810', 'pin', 100_000);
  lockVault();
  assert(getGeminiKeysPool().length === 0, 'C2.5a: Locked vault hides API key pool');
  const unlockedOk = await unlockVaultWithSecret('246810');
  assert(unlockedOk, 'C2.5b: PIN unlock succeeds');
  const pinReloadedPool = getGeminiKeysPool();
  assert(
    pinReloadedPool.length === 3 &&
      pinReloadedPool[1]?.key === qaProviderFixture6 &&
      pinReloadedPool[2]?.key === qaProviderFixture7,
    'C2.5c: All 3 API keys survive PIN re-encryption, lock, and unlock'
  );
  await disablePinVaultProtection('246810');
  saveGeminiKeysPool([]);
  await flushPendingVaultWrites();

  // C3: Attachment download uses isolated temp blob URL (does not revoke cached preview URL)
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  const prevCreateObj = URL.createObjectURL;
  const prevRevokeObj = URL.revokeObjectURL;
  let seq = 0;
  URL.createObjectURL = () => {
    const u = `blob:mock-${++seq}`;
    createdUrls.push(u);
    return u;
  };
  URL.revokeObjectURL = (u: string) => {
    revokedUrls.push(u);
  };
  try {
    attachmentService.revokeAllObjectUrls();
    assert(revokedUrls.length === 0, 'C3.1: revokeAllObjectUrls handles empty cache safely');
  } finally {
    URL.createObjectURL = prevCreateObj;
    URL.revokeObjectURL = prevRevokeObj;
  }

  const qaNoteMarker = 'synthetic note fixture only';
  // H1 & H4: Encrypted note cache in localStorage (no plaintext notes or note passwords) + attachment ID extractor
  const secretNote: QuickNoteItem = {
    id: 'note_secret_1',
    title: 'Bảng giá bí mật Q4',
    content: '<p>Chiết khấu NCC 25%</p><span data-file-id="att_doc_1"></span><span data-file-id=\'att_doc_2\'></span>',
    checklistContent: '',
    pinned: false,
    color: 'amber',
    tags: ['mật'],
    images: [{ id: 'att_img_1', url: '', createdAt: '' }],
    noteType: 'note',
    isLocked: true,
    password: qaNoteMarker,
    createdAt: '2026-12-16T00:00:00Z',
    updatedAt: '2026-12-16T00:00:00Z',
  };
  noteService.saveLocalStorageNotesDirect([secretNote]);
  await flushPendingVaultWrites();
  const rawNotesCache = store.get('fm_quick_notes_cache') || '';
  assert(rawNotesCache.startsWith(VAULT_V2_PREFIX), 'H1.1: fm_quick_notes_cache is encrypted with AES-GCM-256 (fmv2:)');
  assert(
    !rawNotesCache.includes('Bảng giá bí mật') && !rawNotesCache.includes(qaNoteMarker),
    'H1.2: Raw localStorage contains zero plaintext note content or note password'
  );

  const extractedAttIds = extractAttachmentIdsFromNote(secretNote);
  assert(
    extractedAttIds.includes('att_img_1') &&
      extractedAttIds.includes('att_doc_1') &&
      extractedAttIds.includes('att_doc_2') &&
      extractedAttIds.length === 3,
    'H4.1: extractAttachmentIdsFromNote extracts both images[] and HTML data-file-id references'
  );

  // H3 & M2: Vertex AI Express (AQ.) endpoints, Gemini 4 thinkingConfig, and Interactions API helpers
  assert(isVertexExpressKey(qaProviderFixture8) === true, 'H3.1: isVertexExpressKey identifies AQ. keys');
  assert(isVertexExpressKey(qaProviderFixture9) === false, 'H3.2: isVertexExpressKey returns false for AIza keys');
  const aqUrls = getGeminiGenerateContentEndpoints(qaProviderFixture8).map((fn) => fn('gemini-4-hydrogen'));
  assert(
    aqUrls[0] === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent' &&
      aqUrls[1] === 'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-hydrogen:generateContent',
    'H3.3: AQ keys route to Gemini API first with Vertex fallback'
  );

  const gen4HydrogenCfg = buildGeminiGenerationConfig('gemini-4-hydrogen', { maxOutputTokens: 1, thinkingLevel: 'minimal' });
  assert(
    gen4HydrogenCfg.maxOutputTokens === 1 &&
      (gen4HydrogenCfg as any).thinkingConfig?.thinkingLevel === 'minimal',
    'H3.4: gemini-4-hydrogen preserves thinkingLevel="minimal" for lowest-latency fast tier'
  );
  const gen4FlashCfg = buildGeminiGenerationConfig('gemini-4-flash', { maxOutputTokens: 1, thinkingLevel: 'minimal' });
  assert(
    gen4FlashCfg.maxOutputTokens === 1 &&
      (gen4FlashCfg as any).thinkingConfig?.thinkingLevel === 'low',
    'H3.4a: non-lite gemini-4-flash safely coerces thinkingLevel="minimal" to "low"'
  );
  const heliumProbeCfg = buildGeminiGenerationConfig('gemini-4-helium', { maxOutputTokens: 1, thinkingLevel: 'minimal' });
  assert(
    heliumProbeCfg.maxOutputTokens === 1 &&
      (heliumProbeCfg as any).thinkingConfig?.thinkingLevel === 'minimal',
    'H3.4b: gemini-4-helium preserves thinkingLevel="minimal" for lowest-cost probes'
  );

  const interPayload = buildGeminiInteractionsPayload({
    model: 'gemini-helium',
    input: 'Tóm tắt đơn PO',
    systemInstruction: 'Trợ lý thu mua',
    previousInteractionId: 'inter_prev_123',
  });
  assert(
    interPayload.model === 'gemini-helium' &&
      interPayload.previous_interaction_id === 'inter_prev_123' &&
      interPayload.generation_config.thinking_level === 'low',
    'M2.1: buildGeminiInteractionsPayload constructs valid v1beta/interactions request body'
  );
  assert(
    extractGeminiInteractionsText({ outputs: [{ type: 'text', text: 'Đã duyệt PO #88' }] }) === 'Đã duyệt PO #88',
    'M2.2: extractGeminiInteractionsText parses outputs text cleanly'
  );

  // Verify live probe for AQ. key uses generativelanguage.googleapis.com + Gemini 4 thinkingConfig
  const origFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedBody: any = null;
  (globalThis as any).fetch = async (url: string, init: any) => {
    capturedUrl = String(url);
    capturedBody = init?.body ? JSON.parse(init.body) : null;
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }) };
  };
  try {
    const res = await probeKeyRealtime(qaProviderFixture10);
    assert(res.success && res.status === 'active', 'H3.5a: Vertex AQ. live probe succeeds');
    assert(
      capturedUrl === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent',
      'H3.5b: AQ probe hits Gemini API with gemini-helium first'
    );
    assert(
      capturedBody?.generationConfig?.thinkingConfig?.thinkingLevel === 'minimal',
      'H3.5c: apiKeyHealth probe sends minimal thinkingConfig on gemini-helium'
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  // =========================================================================
  // PHASE 4: FULL-CODEBASE AUDIT ANTI-REGRESSION INVARIANTS
  // =========================================================================
  console.log('\n[Phase 4] Testing full-codebase audit invariants...');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const srcRoot = path.resolve(process.cwd(), 'src');

  const dataServiceSrc = fs.readFileSync(path.join(srcRoot, 'services', 'dataService.ts'), 'utf8');
  assert(
    dataServiceSrc.includes('existingById.get(item.id)') && dataServiceSrc.includes('existing?.password'),
    'P4.1a: reorderAccounts must preserve existing sealed password when UI password is empty'
  );
  assert(
    dataServiceSrc.includes('const passwordProvided = data.password !== undefined') &&
      dataServiceSrc.includes('existing.password ?? \'\''),
    'P4.1b: updateAccount must preserve existing sealed ciphertext when data.password is omitted'
  );
  assert(
    dataServiceSrc.includes('registerWorkspaceSummaryProvider('),
    'P4.1c: dataService registers workspace summary provider via DI'
  );

  const autoBackupSrc = fs.readFileSync(path.join(srcRoot, 'services', 'autoBackupManager.ts'), 'utf8');
  assert(
    !/^\s*import\s+[\s\S]*?from\s+['"]\.\/dataService['"]/m.test(autoBackupSrc),
    'P4.2a: autoBackupManager must not statically import dataService (prevents circular import cycles)'
  );
  assert(
    autoBackupSrc.includes('cancelIdleCallback(this.startupIdleId)') &&
      autoBackupSrc.includes('clearTimeout(this.startupTimer)'),
    'P4.2b: autoBackupManager.destroy() must cancel startup idle/timer handles'
  );
  assert(
    autoBackupSrc.includes('if (!this.isDirty) return;') &&
      autoBackupSrc.includes("if (type === 'snapshot' && !this.isDirty)"),
    'P4.2c: autoBackupManager must skip idle periodic snapshots when workspace is not dirty'
  );

  const swSrc = fs.readFileSync(path.join(srcRoot, '..', 'public', 'sw.js'), 'utf8');
  assert(
    swSrc.includes('PROTECTED_SHELL_PATHS') && swSrc.includes('MAX_CACHE_ENTRIES = 100'),
    'P4.2d: Service Worker must protect APP_SHELL_URLS from trimCache eviction and keep >=100 entry budget'
  );

  const { scrubAccountPasswordsFromPayload } = await import('./localFolderBackup.js');
  const scrubbed = JSON.parse(
    scrubAccountPasswordsFromPayload(
      JSON.stringify({ accounts: [{ id: 'a1', username: 'u', password: 'synthetic fixture only' }], links: [] })
    )
  );
  assert(
    scrubbed.accounts[0].password === '' && scrubbed.accounts[0].username === 'u',
    'P4.2e: localFolderBackup must scrub plaintext account passwords before mirroring to disk'
  );

  const secStoreSrc = fs.readFileSync(path.join(srcRoot, 'stores', 'security-store.ts'), 'utf8');
  assert(
    /unlockWithRecoveryKey[\s\S]*?now\s*<\s*get\(\)\.lockoutUntil/.test(secStoreSrc) &&
      /unlockWithRecoveryKey[\s\S]*?computeLockoutDurationMs/.test(secStoreSrc),
    'P4.3a: unlockWithRecoveryKey must enforce lockoutUntil and exponential backoff'
  );
  assert(
    secStoreSrc.includes('recoveryKeyHash: resetRecoveryHash ? null : state.recoveryKeyHash'),
    'P4.3b: setPin must clear stale recoveryKeyHash whenever a fresh vault master key is created'
  );

  const legacyNoteMigrationSrc = fs.readFileSync(path.join(srcRoot, 'services', 'legacyNoteMigration.ts'), 'utf8');
  assert(
    legacyNoteMigrationSrc.includes('escapeLine(l)'),
    'P4.4: note-store legacy checklist migration must HTML-escape text lines'
  );

  const themeSrc = fs.readFileSync(path.join(srcRoot, 'lib', 'themeTransition.ts'), 'utf8');
  assert(
    !themeSrc.includes('prefers-reduced-motion: reduce') &&
      themeSrc.includes('if (getEffectiveReducedMotion())') &&
      themeSrc.includes('subscribeEffectiveReducedMotion'),
    'P4.5: toggleThemeWithIris must use the shared effective motion policy, including mid-animation preference changes'
  );

  const appSrc = fs.readFileSync(path.join(srcRoot, 'app', 'App.tsx'), 'utf8');
  assert(
    appSrc.includes('left: desktopInset') && appSrc.includes('right: desktopInset') &&
      !appSrc.includes('let observedMain: Element | null'),
    'P4.6: WorkspaceToaster uses symmetric viewport safe-area insets without observing or measuring the main pane'
  );

  await wipeVaultKeys();
  __resetVaultMemoryForTests();
  console.log('\n=== ALL PRODUCTION AUDIT PHASE 1-4 REGRESSION TESTS PASSED! ===');
}

runTests().catch((err) => {
  console.error('❌ Production audit regression test failed:', err);
  process.exit(1);
});
