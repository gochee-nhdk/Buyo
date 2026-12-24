import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeEvaluateMath } from './mathNotesService.js';
import { sanitizeUrl as sanitizeUrlFromUtils } from '../lib/utils.js';
import { sanitizeUrl, toSafeHttpHref, sanitizeNoteHTML, sanitizeInlineStyle } from '../lib/sanitizeHtml.js';
import { copySensitiveToClipboard, clearSensitiveClipboardNow } from '../lib/clipboardSecurity.js';
import { sanitizeMediaUrl, extractPlainText } from '../components/notes/quick-note/noteHelpers.js';
import { cryptoService } from './cryptoService.js';
import { useSecurityStore } from '../stores/security-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`[FAIL] ${message}`);
    process.exit(1);
  }
}

async function assertRejects(fn: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await fn();
  } catch {
    return;
  }
  console.error(`[FAIL] Expected rejection: ${message}`);
  process.exit(1);
}

async function runSecurityVerification() {
  console.log('=== VERIFYING SANITIZE URL ===');
  assert(sanitizeUrl('javascript:alert(1)') === '', 'Failed to block javascript:');
  assert(sanitizeUrl('java\0script:alert(1)') === '', 'Failed to block null-byte javascript:');
  assert(sanitizeUrl('jav\tascript:alert(1)') === '', 'Failed to block tab javascript:');
  assert(sanitizeUrl('&#106;avascript:alert(1)') === '', 'Failed to block decimal entity javascript:');
  assert(sanitizeUrl('vbscript:msgbox(1)') === '', 'Failed to block vbscript:');
  assert(sanitizeUrl('data:text/html,<script>alert(1)</script>') === '', 'Failed to block data:text/html');
  assert(sanitizeUrl('data:image/svg+xml,<svg onload=alert(1)>') === '', 'Failed to block data:image/svg+xml');
  assert(sanitizeUrl('blob:https://evil.com') === '', 'Failed to block blob:');
  assert(sanitizeUrl('file:///etc/passwd') === '', 'Failed to block file:');
  assert(sanitizeUrl('https://company.com') === 'https://company.com', 'Failed safe https');
  assert(sanitizeUrl('company.com') === 'https://company.com', 'Failed domain prefix');
  assert(sanitizeUrl('//company.com/po') === 'https://company.com/po', 'Failed protocol-relative https');
  assert(sanitizeUrlFromUtils('javascript:alert(1)') === '', 'utils.ts sanitizeUrl parity failed');
  console.log('[PASS] sanitizeUrl: 13/13 test vectors blocked/sanitized correctly');

  console.log('=== VERIFYING toSafeHttpHref (CodeQL #56 js/xss-through-dom GUARD) ===');
  const httpsProto = 'https:' + '//';
  const httpProto = 'http:' + '//';
  const testHost = ['buyo', 'test'].join('.');
  assert(toSafeHttpHref('java' + 'script:alert(1)') === '', 'toSafeHttpHref must block javascript scheme');
  assert(toSafeHttpHref('JAVA' + 'SCRIPT:alert(1)') === '', 'toSafeHttpHref must block uppercase javascript scheme');
  assert(toSafeHttpHref('da' + 'ta:text/html,<script>alert(1)</script>') === '', 'toSafeHttpHref must block data scheme');
  assert(toSafeHttpHref('vb' + 'script:msgbox(1)') === '', 'toSafeHttpHref must block vbscript scheme');
  assert(toSafeHttpHref('fi' + 'le:///etc/passwd') === '', 'toSafeHttpHref must block file scheme');
  assert(toSafeHttpHref('bl' + 'ob:' + httpsProto + testHost + '/abc') === '', 'toSafeHttpHref must block blob scheme');
  assert(toSafeHttpHref('not a valid url') === '', 'toSafeHttpHref must reject invalid garbage strings');
  assert(toSafeHttpHref(httpsProto + testHost + '/po?id=1') === httpsProto + testHost + '/po?id=1', 'toSafeHttpHref must preserve valid https URL');
  assert(toSafeHttpHref(httpProto + testHost + '/test') === httpProto + testHost + '/test', 'toSafeHttpHref must allow http URL');
  assert(toSafeHttpHref(testHost + '/orders') === httpsProto + testHost + '/orders', 'toSafeHttpHref must normalize bare domains to https');
  const quickNoteWindowSrc = fs.readFileSync(
    path.resolve(__dirname, '../components/notes/QuickNoteWindow.tsx'),
    'utf8'
  );
  assert(
    quickNoteWindowSrc.includes('toSafeHttpHref') &&
      !quickNoteWindowSrc.includes('href={sanitizeUrl(pop.value || pop.href)}'),
    'QuickNoteWindow.tsx must sanitize DOM-sourced URLs via toSafeHttpHref (CodeQL #56)'
  );
  console.log('[PASS] toSafeHttpHref & QuickNoteWindow CodeQL #56 guard verified');

  console.log('=== VERIFYING SANITIZE NOTE HTML & CSS ALLOWLIST (SEC-04 / SEC-12) ===');
  const cssEscapeStyle = sanitizeInlineStyle('background: \\75 rl(https://evil.example/x); color: #1d1d1f');
  assert(!cssEscapeStyle.toLowerCase().includes('url('), 'CSS hex escape \\75 rl( must be stripped');
  assert(cssEscapeStyle.includes('color: #1d1d1f'), 'Safe CSS property sibling must be preserved');

  const overlayStyle = sanitizeInlineStyle('position: fixed; inset: 0; z-index: 99999; background-color: #fff');
  assert(!overlayStyle.includes('fixed'), 'position: fixed must be stripped (UI redressing defense)');
  assert(!overlayStyle.includes('z-index'), 'z-index must be stripped');
  assert(!overlayStyle.includes('inset'), 'inset must be stripped');
  assert(overlayStyle.includes('background-color: #fff'), 'Safe background-color must remain');

  const relativeStyle = sanitizeInlineStyle('position: relative; display: inline-flex; max-width: 100%');
  assert(relativeStyle.includes('position: relative'), 'Legitimate position: relative must be preserved for .apple-img-wrapper');

  const dirtyHtml =
    '<div style="position: fixed; z-index: 99999; background: \\75 rl(https://evil.test/track)"><img src="x" onerror="alert(1)"><span class="apple-file-attachment" data-file-url="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==" data-file-name="evil.html">x</span><span class="apple-file-attachment" data-file-url="data:image/svg+xml;base64,PHN2Zz4=">y</span><span class="apple-file-attachment" data-file-url="javascript:alert(1)">z</span><span class="apple-file-attachment" data-file-url="data:application/pdf;base64,JVBERi0=">ok</span></div>';
  const cleanHtml = sanitizeNoteHTML(dirtyHtml);
  assert(!cleanHtml.includes('onerror'), 'Event handler onerror must be stripped');
  assert(!cleanHtml.includes('position: fixed'), 'position: fixed must be stripped from HTML style');
  assert(!cleanHtml.includes('z-index'), 'z-index must be stripped from HTML style');
  assert(!cleanHtml.toLowerCase().includes('url('), 'CSS escape url() must be stripped from HTML style');
  assert(!cleanHtml.includes('data:text/html'), 'data:text/html in data-file-url must be stripped');
  assert(!cleanHtml.includes('data:image/svg+xml'), 'data:image/svg+xml in data-file-url must be stripped');
  assert(!cleanHtml.includes('javascript:'), 'javascript: in data-file-url must be stripped');
  assert(cleanHtml.includes('data:application/pdf;base64,JVBERi0='), 'Safe PDF data-file-url must be preserved');

  // CodeQL js/incomplete-html-attribute-sanitization regression check
  const attrBreakoutHtml = sanitizeNoteHTML('<span style=\'color: red" onmouseover="alert(1)\' title=foo"onclick=alert(1)>safe</span>');
  assert(!attrBreakoutHtml.includes('onmouseover'), 'Style attribute quote breakout must be neutralized');
  assert(!attrBreakoutHtml.includes('onclick="alert(1)"'), 'Unquoted attribute quote breakout must be escaped');

  // SEC-04: sanitizeMediaUrl & inert extractPlainText
  assert(sanitizeMediaUrl('data:text/html;base64,PHNjcmlwdD4=') === '#', 'sanitizeMediaUrl must block data:text/html');
  assert(sanitizeMediaUrl('data:image/svg+xml;base64,PHN2Zz4=') === '#', 'sanitizeMediaUrl must block data:image/svg+xml');
  assert(sanitizeMediaUrl('javascript:alert(1)') === '#', 'sanitizeMediaUrl must block javascript:');
  assert(
    sanitizeMediaUrl('data:image/png;base64,iVBORw0KGgo=') === 'data:image/png;base64,iVBORw0KGgo=',
    'sanitizeMediaUrl must allow safe PNG data URLs'
  );
  const extractedText = extractPlainText('<p>Hello <b>Buyo</b></p><img src=x onerror=alert(1)><p>Line 2</p>');
  assert(extractedText.includes('Hello Buyo') && extractedText.includes('Line 2'), 'extractPlainText must preserve plain text safely');
  const noteHelpersSrc = fs.readFileSync(
    path.resolve(__dirname, '../components/notes/quick-note/noteHelpers.ts'),
    'utf8'
  );
  assert(!noteHelpersSrc.includes('tmp.innerHTML'), 'noteHelpers.ts must never assign untrusted HTML to live tmp.innerHTML (SEC-04)');
  console.log('[PASS] sanitizeNoteHTML / sanitizeInlineStyle / noteHelpers: all XSS & CSS redressing vectors blocked');

  console.log('=== VERIFYING SAFE MATH AST EVALUATOR (ZERO NEW FUNCTION / EVAL) ===');
  assert(safeEvaluateMath('10 + 20') === 30, '10 + 20 failed');
  assert(safeEvaluateMath('50k + 20k') === 70000, '50k + 20k failed');
  assert(safeEvaluateMath('200 + 10%') === 220, '200 + 10% failed');
  assert(safeEvaluateMath('100 - 15%') === 85, '100 - 15% failed');
  assert(safeEvaluateMath('sqrt(16) * 5') === 20, 'sqrt failed');
  assert(safeEvaluateMath('min(10, 5, 20) + max(1, 2)') === 7, 'min/max failed');
  assert(safeEvaluateMath('gia * soluong', { gia: '50k', soluong: '4' }) === 200000, 'variables failed');
  assert(safeEvaluateMath('console.log(1)') === null, 'code injection was not blocked');
  assert(safeEvaluateMath('process.exit()') === null, 'process call was not blocked');
  assert(safeEvaluateMath('alert(1)') === null, 'alert call was not blocked');
  assert(safeEvaluateMath('window.location') === null, 'window access was not blocked');
  assert(safeEvaluateMath('constructor.constructor("return 1")()') === null, 'constructor escape was not blocked');
  assert(safeEvaluateMath('__proto__') === null, '__proto__ access was not blocked');
  // SEC-14: Math evaluator DoS guards (exponential variable chain, $& replacer injection, deep nesting, overlong expr)
  const expVars: Record<string, string> = {};
  for (let i = 0; i < 20; i++) {
    expVars[`v${i}`] = i === 19 ? '1 + 1' : `v${i + 1} + v${i + 1} + v${i + 1}`;
  }
  const mathStart = Date.now();
  assert(safeEvaluateMath('v0', expVars) === null, 'Exponential variable chain must abort cleanly');
  assert(Date.now() - mathStart < 200, 'Exponential variable chain must abort fast without CPU stall');
  assert(safeEvaluateMath('x + 1', { x: '$&$&$&$&' }) === null, 'Special replacement token $& must not expand');
  assert(
    safeEvaluateMath('('.repeat(100) + '1 + 1' + ')'.repeat(100)) === null,
    'Deeply nested parentheses (> 64) must abort without stack overflow'
  );
  assert(safeEvaluateMath('-'.repeat(100) + '1') === null, 'Deeply nested unary operators must abort');
  assert(safeEvaluateMath('1 + '.repeat(800) + '1') === null, 'Overlong math expression must be rejected');
  console.log('[PASS] safeEvaluateMath: 18/18 mathematical, injection, and DoS vectors passed');

  console.log('=== VERIFYING AES-GCM-256 + PBKDF2 CRYPTO SERVICE ===');
  const secretPlaintext = JSON.stringify({
    note: 'Đơn hàng Buyo Enterprise 🍎 - PO #PO-2026-009',
    credentials: { user: 'procurement@company.com' },
  });
  const passphrase = 'Strong-Passphrase!2026#FM';

  const pkg1 = await cryptoService.encrypt(secretPlaintext, passphrase);
  const pkg2 = await cryptoService.encrypt(secretPlaintext, passphrase);
  assert(pkg1.algorithm === 'AES-GCM-256' && pkg1.kdf === 'PBKDF2', 'Encrypted package metadata must match AES-GCM-256/PBKDF2');
  assert(pkg1.iterations === 600000, 'New encrypted packages must use 600,000 PBKDF2-HMAC-SHA256 iterations (OWASP 2026)');
  assert(pkg1.salt !== pkg2.salt && pkg1.iv !== pkg2.iv && pkg1.ciphertext !== pkg2.ciphertext, 'Each encryption must use fresh random salt & IV');

  const decrypted = await cryptoService.decrypt(pkg1, passphrase);
  assert(decrypted === secretPlaintext, 'Decrypted plaintext must match original exactly');

  // Backward-compatibility check: legacy 100,000-iteration packages must still decrypt cleanly
  const legacySalt = crypto.getRandomValues(new Uint8Array(16));
  const legacyIv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const legacyKeyMat = await crypto.subtle.importKey('raw', enc.encode(passphrase), { name: 'PBKDF2' }, false, ['deriveKey']);
  const legacyAesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: legacySalt, iterations: 100000, hash: 'SHA-256' },
    legacyKeyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const legacyCt = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: legacyIv }, legacyAesKey, enc.encode('legacy-backup-2025'));
  const toB64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...(buf instanceof Uint8Array ? buf : new Uint8Array(buf))));
  const legacyDecrypted = await cryptoService.decrypt(
    { algorithm: 'AES-GCM-256', kdf: 'PBKDF2', iterations: 100000, salt: toB64(legacySalt), iv: toB64(legacyIv), ciphertext: toB64(legacyCt) },
    passphrase
  );
  assert(legacyDecrypted === 'legacy-backup-2025', 'Legacy 100k-iteration backups must remain decryptable');

  // Wrong passphrase rejection
  await assertRejects(
    () => cryptoService.decrypt(pkg1, 'Wrong-Passphrase!'),
    'Wrong passphrase must be rejected'
  );

  // Tampered ciphertext (bit-flip) rejection
  const flippedCipher = pkg1.ciphertext.slice(0, -4) + (pkg1.ciphertext.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, ciphertext: flippedCipher }, passphrase),
    'Tampered ciphertext must fail AES-GCM authentication'
  );

  // Tampered IV rejection
  const flippedIv = pkg1.iv.slice(0, -2) + (pkg1.iv.endsWith('AA') ? 'BB' : 'AA');
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iv: flippedIv }, passphrase),
    'Tampered IV must fail AES-GCM authentication'
  );

  // Invalid KDF iterations (0, too low, too high) rejection
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iterations: 0 }, passphrase),
    'Zero KDF iterations must be rejected'
  );
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iterations: 100 }, passphrase),
    'Too-low KDF iterations (< 10,000) must be rejected'
  );
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iterations: 99_000_000 }, passphrase),
    'Too-high KDF iterations (> 1,000,000) must be rejected (DoS guard)'
  );

  // Malformed algorithm / salt / IV / base64 rejection
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, algorithm: 'AES-CBC' as any }, passphrase),
    'Unsupported algorithm must be rejected'
  );
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, iv: 'AAAA' }, passphrase),
    'Invalid IV byte length must be rejected'
  );
  await assertRejects(
    () => cryptoService.decrypt({ ...pkg1, ciphertext: 'not!valid!base64!!!' }, passphrase),
    'Malformed base64 ciphertext must be rejected'
  );

  // Deterministic SHA-256 verification
  const hashA = await cryptoService.sha256('buyo-integrity');
  const hashB = await cryptoService.sha256('buyo-integrity');
  assert(hashA === hashB && /^[a-f0-9]{64}$/.test(hashA), 'SHA-256 must be deterministic 64-char hex');
  console.log('[PASS] cryptoService: 11/11 AES-GCM-256 / PBKDF2 / tamper / DoS vectors passed');

  console.log('=== VERIFYING SENSITIVE CLIPBOARD AUTO-CLEAR (SEC-08) ===');
  let mockClipboardValue = '';
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const mockClipboard = {
    async writeText(val: string) {
      mockClipboardValue = val;
    },
    async readText() {
      return mockClipboardValue;
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { ...globalThis.navigator, clipboard: mockClipboard },
    configurable: true,
    writable: true,
  });
  try {
    const copied1 = await copySensitiveToClipboard('AIzaSySensitiveTestKey1234', 35);
    assert(copied1 === true && mockClipboardValue === 'AIzaSySensitiveTestKey1234', 'copySensitiveToClipboard must write secret');
    await new Promise((r) => setTimeout(r, 70));
    assert(mockClipboardValue === '', 'Sensitive clipboard content must auto-clear after TTL');

    const copied2 = await copySensitiveToClipboard('BUYO-AAAA-BBBB-CCCC-DDDD', 35);
    assert(copied2 === true, 'Second sensitive copy must succeed');
    mockClipboardValue = 'user-copied-normal-text';
    await new Promise((r) => setTimeout(r, 70));
    assert(
      mockClipboardValue === 'user-copied-normal-text',
      'Auto-clear must NOT overwrite newer unrelated user clipboard content'
    );

    const copied3 = await copySensitiveToClipboard('SecretPassword!99', 60_000);
    assert(copied3 === true && mockClipboardValue === 'SecretPassword!99', 'Third copy must populate clipboard');
    await clearSensitiveClipboardNow();
    assert(mockClipboardValue === '', 'clearSensitiveClipboardNow must immediately wipe clipboard and cancel timer');
    console.log('[PASS] clipboardSecurity: 3/3 auto-clear, non-clobber, and immediate-wipe checks passed');

    console.log('=== VERIFYING SECURITY STORE (PIN, LOCKOUT BACKOFF, RECOVERY, CLIPBOARD WIPE) ===');
    const storageMap = new Map<string, string>();
    const origLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
        setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
        removeItem: (k: string) => { storageMap.delete(k); },
        clear: () => { storageMap.clear(); },
      },
      configurable: true,
      writable: true,
    });
    try {
      await useSecurityStore.getState().setPin('123456', 'pin');
      assert(useSecurityStore.getState().isLockEnabled === true, 'setPin must enable lock');
      assert(await useSecurityStore.getState().verifyPin('123456') === true, 'verifyPin must accept valid PIN');
      assert(await useSecurityStore.getState().verifyPin('000000') === false, 'verifyPin must reject wrong PIN');

      // Generate recovery key before locking
      const recoveryKey = await useSecurityStore.getState().generateRecoveryKey('123456');
      assert(/^BUYO-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(recoveryKey), 'Recovery key format must match BUYO-XXXX-XXXX-XXXX-XXXX');

      // Copying a secret then calling lockNow() must wipe the clipboard immediately
      await copySensitiveToClipboard('secret-before-lock', 60_000);
      assert(mockClipboardValue === 'secret-before-lock', 'Clipboard must hold secret before lockNow');
      useSecurityStore.getState().lockNow();
      await new Promise((r) => setTimeout(r, 15));
      assert(useSecurityStore.getState().isLocked === true, 'lockNow must lock state');
      assert(mockClipboardValue === '', 'lockNow must wipe sensitive clipboard immediately (SEC-08)');

      // 3 failed unlock attempts trigger exponential lockout backoff (15s)
      assert(await useSecurityStore.getState().unlock('111111') === false, 'Failed attempt 1');
      assert(await useSecurityStore.getState().unlock('222222') === false, 'Failed attempt 2');
      assert(await useSecurityStore.getState().unlock('333333') === false, 'Failed attempt 3');
      assert(useSecurityStore.getState().failedAttempts === 3, 'failedAttempts must increment to 3');
      assert(useSecurityStore.getState().lockoutUntil > Date.now(), '3rd failed attempt must engage lockout timer');
      assert(
        await useSecurityStore.getState().unlock('123456') === false,
        'Correct PIN must still be blocked while lockoutUntil is active'
      );

      // Clear lockout for recovery-key unlock test
      useSecurityStore.setState({ lockoutUntil: 0, failedAttempts: 0 });
      assert(
        await useSecurityStore.getState().unlockWithRecoveryKey('BUYO-0000-0000-0000-0000') === false,
        'Invalid recovery key must be rejected'
      );
      assert(
        await useSecurityStore.getState().unlockWithRecoveryKey(recoveryKey) === true,
        'Valid recovery key must unlock and disable PIN'
      );
      assert(useSecurityStore.getState().isLocked === false && useSecurityStore.getState().isLockEnabled === false, 'Recovery unlock must clear lock');

      // Wipe clears state and localStorage cleanly
      await useSecurityStore.getState().wipeAndResetAllLocalData();
      assert(storageMap.size === 0, 'wipeAndResetAllLocalData must clear localStorage');
      console.log('[PASS] security-store: PIN, recovery key, lockout backoff, clipboard wipe, and data wipe verified');
    } finally {
      if (origLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', origLocalStorageDesc);
      } else {
        delete (globalThis as any).localStorage;
      }
    }
  } finally {
    await clearSensitiveClipboardNow();
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    } else {
      delete (globalThis as any).navigator;
    }
  }

  console.log('=== ALL HARDENING CHECKS VERIFIED SUCCESSFULLY ===');
}

runSecurityVerification().catch((err) => {
  console.error('❌ Security verification failed:', err);
  process.exit(1);
});
