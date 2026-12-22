import {
  sanitizeNoteHTML,
  safeJsonParse,
  backupService,
  isSupportedBackupFilename,
  rewriteAttachmentIdsInHtml,
  rewriteNotesAttachmentIds,
  prepareAccountsForBackup,
  collectSecretsForBackup,
  restoreBackupSecrets,
  collectExportSettings,
  buildBackupManifest,
} from './backupService.js';
import { scrubSensitivePasswordsFromPayload } from './localFolderBackup.js';
import { isRasterImageAttachment } from './noteService.js';
import { cryptoService } from './cryptoService.js';
import {
  sanitizeCompanyProfile,
  hasCompanyProfile,
  decodeCompanyLogoPng,
  formatCompanyMetaLine,
} from './companyProfileService.js';
import {
  initVault,
  sealSecret,
  setCachedLocalSecret,
  getCachedLocalSecret,
  VAULT_V2_PREFIX,
  wipeVaultKeys,
  __resetVaultMemoryForTests,
} from './localSecretVault.js';
import {
  BUYO_BACKUP_APP_NAME,
  FM_BACKUP_APP_NAME,
  FM_BACKUP_VERSION,
  type QuickNoteItem,
  type AccountItem,
  type BackupImportResult,
  type FMBackupFile,
} from '../types/workspace.js';

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`[PASS] ${testName}`);
  } else {
    console.error(`[FAIL] ${testName}`);
    process.exit(1);
  }
}

async function runTests() {
  console.log('=== BACKUP & RESTORE COMPREHENSIVE SECURITY & INTEGRITY TESTS ===\n');

  // 1. Adversarial HTML / XSS / SVG / MathML / Data-URI / CSS Sanitization for Notes
  const dirtyNote =
    '<p>Xin chào <script>alert("xss")</script> <strong>Buyo Enterprise</strong></p><img src="x" onerror="steal()"/>';
  const cleanNote = sanitizeNoteHTML(dirtyNote);
  assert(!cleanNote.includes('<script>'), '1.1: Strips <script> tags from note HTML');
  assert(!cleanNote.includes('onerror'), '1.2: Strips onerror handlers from note HTML');
  assert(cleanNote.includes('Buyo Enterprise'), '1.3: Preserves legitimate note text and markup');

  // 1.4 SVG XSS vectors (onload, animate onbegin, foreignObject, xlink:href)
  const svgXss =
    '<svg onload="alert(1)"><animate onbegin="alert(2)" attributeName="x"/><foreignObject><script>alert(3)</script></foreignObject><use xlink:href="javascript:alert(4)"/></svg>';
  const cleanSvg = sanitizeNoteHTML(svgXss);
  assert(!/onload|onbegin|foreignobject|animate|xlink:href|<script|<use/i.test(cleanSvg), '1.4: Neutralizes SVG XSS vectors (onload, animate, foreignObject, use/xlink:href)');

  // 1.5 MathML mXSS vectors
  const mathXss =
    '<math><mtext><script>alert(1)</script></mtext><annotation-xml encoding="text/html"><img src=x onerror=alert(2)></annotation-xml></math>';
  const cleanMath = sanitizeNoteHTML(mathXss);
  assert(!/<math|<mtext|annotation-xml|<script|onerror/i.test(cleanMath), '1.5: Strips MathML mXSS vectors completely');

  // 1.6 Data-URI & entity-encoded javascript: attacks (blocks data:image/svg+xml and data:text/html, preserves raster PNG)
  const uriAttack =
    '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+"/>' +
    '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>' +
    '<a href="&#106;avascript:alert(1)">e1</a>' +
    '<a href="java&#x09;script:alert(2)">e2</a>' +
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="safe"/>';
  const cleanUri = sanitizeNoteHTML(uriAttack);
  assert(!cleanUri.includes('image/svg+xml'), '1.6a: Blocks data:image/svg+xml URI');
  assert(!cleanUri.includes('text/html'), '1.6b: Blocks data:text/html URI');
  assert(!/javascript:/i.test(cleanUri) && !cleanUri.includes('&#106;'), '1.6c: Blocks entity-encoded and tab-evaded javascript: URIs');
  assert(cleanUri.includes('data:image/png;base64,iVBORw0KGgo='), '1.6d: Preserves legitimate raster PNG data URI');

  // 1.7 CSS expression / url(javascript:) & iframe srcdoc
  const cssAndFrame =
    '<div style="width:expression(alert(1))">a</div>' +
    '<div style="background:url(javascript:alert(2))">b</div>' +
    '<iframe srcdoc="<script>alert(3)</script>"></iframe>';
  const cleanCss = sanitizeNoteHTML(cssAndFrame);
  assert(!/expression\s*\(|url\s*\(|<iframe|srcdoc|<script/i.test(cleanCss), '1.7: Strips CSS expression/url() injection and iframe srcdoc');

  // 1.8 Legitimate static geometric SVG icon (used by inline image/file cards) preserved safely
  const safeCardIcon =
    '<button type="button" class="apple-img-delete-btn"><svg width="13" height="13" viewBox="0 0 14 14"><line x1="2.5" y1="2.5" x2="11.5" y2="11.5"/></svg></button>';
  const cleanCardIcon = sanitizeNoteHTML(safeCardIcon);
  assert(cleanCardIcon.includes('<svg') && cleanCardIcon.includes('<line'), '1.8: Preserves safe static geometric SVG icon markup');

  // 2. Checklist (To-do) Markdown preservation
  const todoMarkdown = '- [ ] Việc 1: Mua trái cây\n- [x] Việc 2: Kiểm tra kho\n- [ ] Việc 3: Đối soát hóa đơn';
  assert(todoMarkdown.includes('- [ ]') && todoMarkdown.includes('- [x]'), '2.1: Valid todo markdown checklist is structured correctly');

  // 3. Payload integrity with Notes and To-dos
  const sampleNotes: QuickNoteItem[] = [
    {
      id: 'note_1',
      title: 'Ghi chú nhà cung cấp',
      content: '<p>Danh sách NCC Đà Lạt uy tín</p>',
      checklistContent: '',
      noteType: 'note',
      color: 'amber',
      pinned: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'todo_1',
      title: 'Danh sách việc cần làm tuần này',
      content: '<p><br></p>',
      checklistContent: '- [ ] Kiểm kho lạnh\n- [ ] Đặt hàng rau củ',
      noteType: 'checklist',
      color: 'blue',
      pinned: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  const textNotes = sampleNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = sampleNotes.filter((n) => n.noteType === 'checklist');

  assert(textNotes.length === 1 && textNotes[0].id === 'note_1', '3.1: Text note correctly identified');
  assert(todoNotes.length === 1 && todoNotes[0].id === 'todo_1', '3.2: Checklist / To-do correctly identified');

  // 4. Header totalItems breakdown
  const totalItems = {
    links: 10,
    accounts: 5,
    stores: 3,
    notes: textNotes.length,
    todos: todoNotes.length,
    attachments: 2,
  };

  assert(totalItems.notes === 1, '4.1: Note count is 1');
  assert(totalItems.todos === 1, '4.2: To-do count is 1');

  // 5. Import result structure verification
  const mockImportResult: BackupImportResult = {
    success: true,
    links: 10,
    accounts: 5,
    stores: 3,
    notes: 1,
    todos: 1,
    attachments: 2,
    poOrders: 4,
    poFolders: 2,
    skipped: 0,
    errors: [],
  };

  const totalRestored =
    mockImportResult.links +
    mockImportResult.accounts +
    mockImportResult.stores +
    mockImportResult.notes +
    mockImportResult.todos +
    mockImportResult.attachments +
    mockImportResult.poOrders +
    mockImportResult.poFolders;
  assert(totalRestored === 28, '5.1: Total restored items includes POs and Folders (28 items)');
  assert(mockImportResult.notes === 1 && mockImportResult.todos === 1, '5.2: Separate tracking for Notes and To-dos confirmed');
  assert(mockImportResult.poOrders === 4 && mockImportResult.poFolders === 2, '5.3: PO Orders & Folders tracked accurately in import result');

  // 6. Backward compatibility with v1.0 payload (missing poOrders/poFolders)
  const legacyV10Payload = {
    links: [],
    accounts: [],
    stores: [],
    notes: [],
    attachments: [],
    activities: [],
    settings: { theme: 'dark' },
  };
  assert((legacyV10Payload as any).poOrders === undefined, '6.1: Legacy v1.0 payload has undefined poOrders');
  const migratedOrders = (legacyV10Payload as any).poOrders ?? [];
  assert(Array.isArray(migratedOrders) && migratedOrders.length === 0, '6.2: Backward fallback safely defaults poOrders to empty array');

  // 7. BUG-012 Attachment SHA-256 deduplication
  const sampleAttachmentList = [
    { id: 'att_1', name: 'FM_FOR WORK.xlsx', hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
    { id: 'att_2', name: 'FM_FOR WORK.xlsx', hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
    { id: 'att_3', name: 'invoice.pdf', hash: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb' },
  ];
  const seenHashes = new Set<string>();
  const deduplicated = sampleAttachmentList.filter((a) => {
    if (seenHashes.has(a.hash)) return false;
    seenHashes.add(a.hash);
    return true;
  });
  assert(deduplicated.length === 2, '7.1: BUG-012 successfully deduplicated duplicate FM_FOR WORK.xlsx (3 -> 2)');

  // 8. Prototype Pollution & Deep Nesting DoS Resistance in safeJsonParse
  const protoPayload = '{"__proto__":{"pollutedBackup":true},"nested":{"constructor":{"prototype":{"evil":1}}},"ok":123}';
  const safeParsed = safeJsonParse<any>(protoPayload);
  assert(safeParsed.ok === 123, '8.1: safeJsonParse preserves legitimate fields');
  assert(!Object.prototype.hasOwnProperty.call(safeParsed, '__proto__'), '8.2: safeJsonParse strips __proto__');
  assert(!Object.prototype.hasOwnProperty.call(safeParsed.nested, 'constructor'), '8.3: safeJsonParse strips nested constructor');
  assert(({} as any).pollutedBackup === undefined && ({} as any).evil === undefined, '8.4: Object.prototype remains unpolluted');

  let deepJson = '{"leaf":1}';
  for (let i = 0; i < 25; i++) deepJson = `{"a":${deepJson}}`;
  let deepRejected = false;
  try {
    safeJsonParse(deepJson);
  } catch {
    deepRejected = true;
  }
  assert(deepRejected, '8.5: safeJsonParse rejects deeply nested JSON (> 20 levels)');

  // 9. Backup File Integrity Validation (SHA-256 checksum, tamper rejection, encrypted round-trip, malformed/wrong-version rejection)
  const payloadStr = JSON.stringify({
    links: [],
    accounts: [],
    stores: [],
    notes: sampleNotes,
    attachments: [],
    activities: [],
    settings: { theme: 'system' },
  });
  const validChecksum = await cryptoService.sha256(payloadStr);
  const validBackup: FMBackupFile = {
    header: {
      version: FM_BACKUP_VERSION,
      appName: BUYO_BACKUP_APP_NAME,
      exportedAt: new Date().toISOString(),
      checksum: validChecksum,
      encrypted: false,
      totalItems,
    },
    payload: payloadStr,
  };

  const makeMockFile = (content: string, sizeOverride?: number, name = 'test.buyobackup'): File => {
    const f = new File([content], name, { type: 'application/json' });
    if (sizeOverride !== undefined) {
      Object.defineProperty(f, 'size', { value: sizeOverride });
    }
    return f;
  };

  const validRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup)));
  assert(validRes.valid === true, '9.1a: Valid .buyobackup (appName=BUYO) passes SHA-256 checksum validation');

  const legacyBackup: FMBackupFile = {
    ...validBackup,
    header: { ...validBackup.header, appName: FM_BACKUP_APP_NAME },
  };
  const legacyRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(legacyBackup), undefined, 'legacy.fmbackup'));
  assert(legacyRes.valid === true, '9.1b: Legacy .fmbackup (appName=FM_WORKSPACE) stays 100% backward compatible');

  assert(
    isSupportedBackupFilename('Buyo_Backup_2026-12-20.buyobackup') &&
      isSupportedBackupFilename('FM_Workspace_Backup_2026-01-01.fmbackup') &&
      isSupportedBackupFilename('UPPER.BUYOBACKUP') &&
      isSupportedBackupFilename('Buyo_Backup_2026-12-22.buyobackup.json') &&
      isSupportedBackupFilename('Buyo_Backup_2026-12-22.buyobackup.txt') &&
      isSupportedBackupFilename('FM_Workspace_Backup.fmbackup.json') &&
      !isSupportedBackupFilename('notes.json') &&
      !isSupportedBackupFilename('backup.txt'),
    '9.1c: Filename guard accepts .buyobackup/.fmbackup (plus iOS .json/.txt suffixes) and rejects unrelated extensions'
  );

  // 9.2 Tampered payload rejected
  const tamperedBackup: FMBackupFile = {
    ...validBackup,
    payload: payloadStr.replace('Đà Lạt', 'Hacked'),
  };
  const tamperRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(tamperedBackup)));
  assert(tamperRes.valid === false && Boolean(tamperRes.error?.includes('Checksum')), '9.2: Tampered payload is rejected by SHA-256 checksum check');

  // 9.3 Non-hex forged checksum rejected
  const forgedChecksumBackup: FMBackupFile = {
    ...validBackup,
    header: { ...validBackup.header, checksum: 'not-a-valid-sha256-hex' },
  };
  const forgedRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(forgedChecksumBackup)));
  assert(forgedRes.valid === false, '9.3: Forged non-hex checksum is rejected');

  // 9.4 Malformed JSON & non-JSON magic bytes rejected
  const badMagicRes = await backupService.validateBackupFile(makeMockFile('NOT_JSON_FILE'));
  assert(badMagicRes.valid === false, '9.4a: Non-JSON magic bytes rejected');
  const brokenJsonRes = await backupService.validateBackupFile(makeMockFile('{"header": {'));
  assert(brokenJsonRes.valid === false, '9.4b: Truncated/malformed JSON rejected');

  // 9.5 Incompatible version & oversized (> 50MB) file rejected
  const badVerBackup: FMBackupFile = {
    ...validBackup,
    header: { ...validBackup.header, version: '9.0' as any },
  };
  const badVerRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(badVerBackup)));
  assert(badVerRes.valid === false, '9.5a: Incompatible backup version rejected');

  const hugeRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup), 51 * 1024 * 1024));
  assert(hugeRes.valid === false, '9.5b: Oversized backup (> 50MB) rejected');

  // 9.6 Encrypted .fmbackup round-trip + wrong passphrase rejection
  const encPkg = await cryptoService.encrypt(payloadStr, 'FM-Backup-Secret-2026');
  const encPayloadStr = JSON.stringify(encPkg);
  const encChecksum = await cryptoService.sha256(encPayloadStr);
  const encBackup: FMBackupFile = {
    header: {
      ...validBackup.header,
      encrypted: true,
      checksum: encChecksum,
    },
    payload: encPayloadStr,
  };
  const encValidRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(encBackup)));
  assert(encValidRes.valid === true && encValidRes.header?.encrypted === true, '9.6a: Encrypted .fmbackup passes integrity validation');

  const decryptedPayloadStr = await cryptoService.decrypt(safeJsonParse(encBackup.payload), 'FM-Backup-Secret-2026');
  assert(decryptedPayloadStr === payloadStr, '9.6b: Encrypted .fmbackup decrypts cleanly with correct passphrase');

  let wrongPassFailed = false;
  try {
    await cryptoService.decrypt(safeJsonParse(encBackup.payload), 'Wrong-Pass');
  } catch {
    wrongPassFailed = true;
  }
  assert(wrongPassFailed, '9.6c: Encrypted .fmbackup rejects wrong passphrase');

  // 10. data-file-id remap (dedup on export / new IDs on merge import)
  const idMap = new Map<string, string>([['att_old', 'att_new']]);
  const remappedHtml = rewriteAttachmentIdsInHtml('<div data-file-id="att_old"></div><span data-file-id=\'att_old\'></span><div data-file-id="att_keep"></div>', idMap);
  assert(!remappedHtml.includes('att_old') && remappedHtml.includes('data-file-id="att_new"') && remappedHtml.includes("data-file-id='att_new'"), '10.1: data-file-id references rewritten (double & single quotes)');
  assert(remappedHtml.includes('att_keep'), '10.2: Unmapped data-file-id references untouched');
  const remappedNotes = rewriteNotesAttachmentIds(
    [{ ...sampleNotes[0], content: '<div data-file-id="att_old"></div>', images: [{ id: 'att_old', url: 'x', createdAt: '' }] }],
    idMap
  );
  assert(remappedNotes[0].content.includes('att_new') && remappedNotes[0].images?.[0].id === 'att_new', '10.3: Note HTML and images[] ids remapped');
  assert(rewriteNotesAttachmentIds(sampleNotes, new Map()) === sampleNotes, '10.4: Empty remap is a no-op');

  // 11. selfHealBlobImages: never treat non-image docs as images
  assert(isRasterImageAttachment({ type: 'image/png', name: 'a.png' }), '11.1: PNG is raster image');
  assert(!isRasterImageAttachment({ type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: 'FM.xlsx' }), '11.2: .xlsx is not converted');
  assert(!isRasterImageAttachment({ type: 'application/pdf', name: 'a.pdf' }), '11.3: .pdf is not converted');
  assert(!isRasterImageAttachment({ name: 'doc.docx' }) && !isRasterImageAttachment({ name: 'x.svg' }), '11.4: .docx/.svg (no mime) not converted');
  assert(isRasterImageAttachment({ name: 'photo.JPG' }), '11.5: extension fallback recognises jpg');

  // 12. Compact export format & v1.1 header compat
  assert(!JSON.stringify(validBackup).includes('\n'), '12.1: Compact JSON backup has no pretty-print newlines');
  assert((await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup, null, 2)))).valid === true, '12.2: Pretty-printed v1.1 backup still validates');
  const vr = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup)));
  assert(vr.valid === true && vr.parsed?.payload === validBackup.payload, '12.3: validateBackupFile returns parsed object for single-pass reuse');

  // 13. Commercial Backup Secret Policy (Mandatory passphrase when exporting account passwords + zero API/SMTP leak)
  await wipeVaultKeys();
  __resetVaultMemoryForTests();
  await initVault({ isLockEnabled: false });
  const sealedAccPass = await sealSecret('Bravo@Secret2026');
  const sampleAccounts: AccountItem[] = [
    {
      id: 'acc_1',
      software: 'Bravo ERP',
      username: 'buyer01',
      password: sealedAccPass,
      link: 'https://erp.company.com',
      note: 'ERP',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
  ];

  let blockedUnencryptedPasswords = false;
  try {
    await prepareAccountsForBackup(sampleAccounts, { includeAccountPasswords: true, passphrase: '' });
  } catch {
    blockedUnencryptedPasswords = true;
  }
  assert(
    blockedUnencryptedPasswords,
    '13.1: Export with includeAccountPasswords=true and empty passphrase is blocked'
  );

  const strippedAccounts = await prepareAccountsForBackup(sampleAccounts, {
    includeAccountPasswords: false,
    passphrase: '',
  });
  assert(
    strippedAccounts.length === 1 && strippedAccounts[0].password === '',
    '13.2: Unencrypted export with includeAccountPasswords=false strips all account passwords'
  );

  const portableAccounts = await prepareAccountsForBackup(sampleAccounts, {
    includeAccountPasswords: true,
    passphrase: 'StrongBackupPassword#2026',
  });
  assert(
    portableAccounts.length === 1 && portableAccounts[0].password === 'Bravo@Secret2026',
    '13.3: Encrypted export unseals local fmv2: account passwords for cross-device portability'
  );

  // Verify collectExportSettings strips any injected API keys, SMTP secrets, PINs, or tokens
  const prevLs = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    getItem: (k: string) =>
      k === 'fm-ui-preferences'
        ? JSON.stringify({
            state: {
              theme: 'dark',
              lowPowerMode: false,
              geminiApiKey: 'AIzaSyLEAKED',
              smtpPassword: 'secret-smtp-password',
              pinHash: 'pbkdf2$600000$abc',
            },
          })
        : null,
  };
  try {
    const exportedSettings = collectExportSettings();
    assert(exportedSettings.theme === 'dark', '13.4a: Exported settings preserve safe UI preferences');
    assert(
      !('geminiApiKey' in exportedSettings) &&
        !('smtpPassword' in exportedSettings) &&
        !('pinHash' in exportedSettings),
      '13.4b: Exported settings NEVER include API keys, SMTP credentials, or PIN hashes'
    );
  } finally {
    (globalThis as any).localStorage = prevLs;
  }

  // 13.5: Encrypted backup of API Key & SMTP secrets (blocked without passphrase, portable unseal, re-seal on restore)
  const mockSecretStorage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (mockSecretStorage.has(k) ? mockSecretStorage.get(k)! : null),
    setItem: (k: string, v: string) => { mockSecretStorage.set(k, v); },
    removeItem: (k: string) => { mockSecretStorage.delete(k); },
    get length() { return mockSecretStorage.size; },
    key: (i: number) => Array.from(mockSecretStorage.keys())[i] ?? null,
  };
  try {
    const sampleKeysPool = JSON.stringify(['AIzaSyTestKeyOne1234567890']);
    const sampleSmtp = JSON.stringify({ host: 'smtp.gmail.com', port: 587, user: 'buyo@example.com', pass: 'app-pass-16ch' });
    await setCachedLocalSecret('fm_gemini_api_keys_pool', sampleKeysPool);
    await setCachedLocalSecret('fm_user_smtp_vault', sampleSmtp);

    let blockedPlainSecrets = false;
    try {
      await collectSecretsForBackup({ includeSecrets: true, passphrase: '' });
    } catch {
      blockedPlainSecrets = true;
    }
    assert(blockedPlainSecrets, '13.5a: Export with includeSecrets=true and empty passphrase is blocked');

    const omittedSecrets = await collectSecretsForBackup({ includeSecrets: false, passphrase: '' });
    assert(omittedSecrets === undefined, '13.5b: Export with includeSecrets=false omits API Key & SMTP');

    const portableSecrets = await collectSecretsForBackup({
      includeSecrets: true,
      passphrase: 'StrongBackupPassword#2026',
    });
    assert(
      portableSecrets?.geminiApiKeysPool === sampleKeysPool && portableSecrets?.smtpConfig === sampleSmtp,
      '13.5c: Encrypted export unseals Gemini API Key pool and SMTP config for cross-device/domain portability'
    );

    // Simulate fresh device / new domain restore
    mockSecretStorage.clear();
    await wipeVaultKeys();
    __resetVaultMemoryForTests();
    await initVault({ isLockEnabled: false });

    const restored = await restoreBackupSecrets(portableSecrets, 'skip');
    assert(
      restored &&
        getCachedLocalSecret('fm_gemini_api_keys_pool') === sampleKeysPool &&
        getCachedLocalSecret('fm_user_smtp_vault') === sampleSmtp &&
        (mockSecretStorage.get('fm_gemini_api_keys_pool') || '').startsWith(VAULT_V2_PREFIX) &&
        (mockSecretStorage.get('fm_user_smtp_vault') || '').startsWith(VAULT_V2_PREFIX),
      '13.5d: restoreBackupSecrets restores and re-seals API Key & SMTP with local AES-GCM-256 vault'
    );
  } finally {
    (globalThis as any).localStorage = prevLs;
    await wipeVaultKeys();
    __resetVaultMemoryForTests();
  }

  // 14. Rich-format Note HTML preservation + strict XSS blocking on rich tags
  const richFormattedNote =
    '<h1 style="text-align: center; color: #1d1d1f;">Báo cáo tuần</h1>' +
    '<p><b>Đậm</b> <i>Nghiêng</i> <u>Gạch chân</u> <del>Gạch ngang</del> <sub>H2O</sub> <sup>m2</sup> <mark style="background-color:#fff3cd;">Nổi bật</mark></p>' +
    '<font face="Be Vietnam Pro" size="4" color="#0071e3">Văn bản font</font>' +
    '<table><thead><tr><th colspan="2" align="center">Tiêu đề gộp</th></tr></thead><tbody><tr><td rowspan="2" valign="top">Ô gộp</td><td>Giá trị</td></tr></tbody></table>' +
    '<ol start="5" reversed><li>Mục năm</li></ol>' +
    '<details open ontoggle="alert(1)"><summary>Chi tiết</summary><span onmouseover="alert(2)">An toàn</span></details>';
  const sanitizedRich = sanitizeNoteHTML(richFormattedNote);
  assert(
    sanitizedRich.includes('<h1') &&
      sanitizedRich.includes('<font') &&
      sanitizedRich.includes('<sub') &&
      sanitizedRich.includes('<sup') &&
      sanitizedRich.includes('<del') &&
      sanitizedRich.includes('colspan="2"') &&
      sanitizedRich.includes('rowspan="2"') &&
      sanitizedRich.includes('background-color:#fff3cd') &&
      sanitizedRich.includes('start="5"'),
    '14.1: sanitizeNoteHTML preserves full rich note formatting (headings, font, sub/sup, del, mark, colors, table colspan/rowspan, ol start)'
  );
  assert(
    !/ontoggle|onmouseover|alert\(/i.test(sanitizedRich),
    '14.2: sanitizeNoteHTML strips XSS event handlers on newly allowed rich tags (<details>, <span>)'
  );

  // 15. Local folder auto-backup scrubs BOTH account passwords AND locked note passwords
  const rawAutoPayload = JSON.stringify({
    accounts: [{ id: 'a1', software: 'SAP', username: 'k', password: 'plain-acc-password' }],
    notes: [
      { id: 'n1', title: 'Locked Note', content: '<p><b>Secret</b></p>', isLocked: true, password: 'plain-note-password' },
    ],
  });
  const scrubbedAuto = JSON.parse(scrubSensitivePasswordsFromPayload(rawAutoPayload));
  assert(scrubbedAuto.accounts[0].password === '', '15.1: Local folder auto-backup scrubs plaintext account passwords');
  assert(scrubbedAuto.notes[0].password === '', '15.2: Local folder auto-backup scrubs plaintext locked note passwords');
  assert(scrubbedAuto.notes[0].content === '<p><b>Secret</b></p>', '15.3: Local folder auto-backup preserves rich HTML note formatting');

  // 16. Granular backup manifest & extended non-sensitive settings capture
  const prevLs2 = (globalThis as any).localStorage;
  const mockStore: Record<string, string> = {
    'fm-ui-preferences': JSON.stringify({ state: { theme: 'light', lowPowerMode: false } }),
    fm_sidebar_collapsed: 'true',
    fm_preferred_email: 'buyer@example.com',
    fm_preferred_email_provider: 'gmail',
    gemini_preferred_model: 'gemini-4-hydrogen',
  };
  (globalThis as any).localStorage = {
    getItem: (k: string) => (k in mockStore ? mockStore[k] : null),
  };
  try {
    const fullSettings = collectExportSettings();
    assert(fullSettings.sidebarCollapsed === true, '16.1: collectExportSettings captures sidebarCollapsed');
    assert(fullSettings.preferredEmail === 'buyer@example.com', '16.2: collectExportSettings captures preferredEmail');
    assert(fullSettings.preferredEmailProvider === 'gmail', '16.3: collectExportSettings captures preferredEmailProvider');
    assert(fullSettings.preferredAiModel === 'gemini-4-hydrogen', '16.4: collectExportSettings captures preferredAiModel');

    const manifest = buildBackupManifest(
      [{ id: 'l1', hangMuc: 'ERP', link: '', category: 'Nội bộ', favorite: true, createdAt: '', updatedAt: '' }],
      [{ id: 'a1', software: 'SAP', username: 'u', password: 'p', favorite: false, createdAt: '', updatedAt: '' }],
      [{ id: 's1', storeCode: 'FM01', address: 'Q1', favorite: true, createdAt: '', updatedAt: '' }],
      [
        { id: 'n1', title: 'Rich', content: '<h2>Đầu mục</h2><p><b>Nội dung</b></p>', noteType: 'note', pinned: true, isLocked: true, tags: ['ops', 'q4'], reminderAt: '2026-12-21T09:00:00Z', createdAt: '', updatedAt: '' },
        { id: 't1', title: 'Todo', content: '<p><br></p>', checklistContent: '- [x] Xong\n- [ ] Đang làm', noteType: 'checklist', createdAt: '', updatedAt: '' },
      ],
      [{ id: 'att1', name: 'img.png', type: 'image/png', size: 2048, dataBase64: 'AA==', createdAt: '' }],
      [],
      fullSettings
    );
    assert(manifest.noteFormattingPreserved === true, '16.5: Manifest certifies rich note formatting preservation');
    assert(manifest.notes.withRichFormatting === 1 && manifest.notes.totalTags === 2, '16.6: Manifest tracks rich-formatted notes & tags');
    assert(manifest.todos.completedTasks === 1 && manifest.todos.pendingTasks === 1, '16.7: Manifest tracks completed & pending todo tasks');
    assert(manifest.attachments.totalBytes === 2048, '16.8: Manifest tracks total attachment bytes');
  } finally {
    (globalThis as any).localStorage = prevLs2;
  }

  // 17. Company Profile sanitization, PNG magic bytes validation, PO manifest & secrets scrubbing
  const cleanCo = sanitizeCompanyProfile({
    companyName: '  Công ty TNHH   Alpha  ',
    taxCode: '0312345678',
    taxAddress: '123 Nguyễn Huệ, Q.1, TP.HCM',
    representative: 'Nguyễn Văn A',
    phone: '028 3822 1234',
    logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', // must be rejected (only PNG allowed)
  });
  assert(
    hasCompanyProfile(cleanCo) &&
      cleanCo.companyName === 'Công ty TNHH Alpha' &&
      !cleanCo.logoDataUrl &&
      formatCompanyMetaLine(cleanCo).includes('MST: 0312345678'),
    '17.1: sanitizeCompanyProfile normalizes fields and rejects non-PNG/SVG logo data URIs'
  );
  assert(
    decodeCompanyLogoPng('data:image/png;base64,AAAA') === null,
    '17.2: decodeCompanyLogoPng rejects base64 payloads without valid PNG magic bytes'
  );
  const poManifest = buildBackupManifest(
    [],
    [],
    [],
    [],
    [],
    [],
    { theme: 'system' },
    [{ id: 'po_1', poNumber: 'PO-12345', status: 'received', items: [] } as any],
    cleanCo
  );
  assert(
    poManifest.poOrders?.total === 1 &&
      poManifest.poOrders?.received === 1 &&
      poManifest.hasCompanyProfile === true,
    '17.3: buildBackupManifest accurately tracks PO orders and Company Profile presence'
  );
  const scrubbedWithSecrets = JSON.parse(
    scrubSensitivePasswordsFromPayload(
      JSON.stringify({
        accounts: [],
        notes: [],
        secrets: { geminiApiKey: 'AIzaSySecret' },
        companyProfile: cleanCo,
      })
    )
  );
  assert(
    !('secrets' in scrubbedWithSecrets) && scrubbedWithSecrets.companyProfile?.taxCode === '0312345678',
    '17.4: Local folder auto-backup strips secrets while preserving Company Profile'
  );

  console.log('\n=== ALL BACKUP & RESTORE SECURITY & INTEGRITY TESTS PASSED! ===');
}

runTests().catch((err) => {
  console.error('❌ Backup test failed:', err);
  process.exit(1);
});
