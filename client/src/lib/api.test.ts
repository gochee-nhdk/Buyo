import { isSafeRetryableRequest, resolveApiBaseUrl, resolvePreferredApiBaseUrl } from './api.js';
import {
  bytesToBase64,
  ensureFilenameExtension,
  installDesktopExternalLinkBridge,
  isAllowedExternalUrl,
  sanitizeDownloadFilename,
  saveOrDownloadFile,
} from './platform.js';

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`[PASS] ${testName}`);
  } else {
    console.error(`[FAIL] ${testName}`);
    process.exit(1);
  }
}

console.log('=== CLIENT API URL RESOLUTION TESTS ===\n');

// 1. Full origin without /api
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com') === 'https://fm-backend.onrender.com/api',
  '1. Origin without /api gets /api appended'
);

// 2. Full origin with trailing slash
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com/') === 'https://fm-backend.onrender.com/api',
  '2. Origin with trailing slash gets /api appended cleanly without double slashes'
);

// 3. Full origin already containing /api
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com/api') === 'https://fm-backend.onrender.com/api',
  '3. Origin with /api preserves exact /api path'
);

// 4. Full origin with /api and trailing slash (critical edge case!)
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com/api/') === 'https://fm-backend.onrender.com/api',
  '4. Origin with /api/ strips trailing slash and does NOT duplicate to /api/api'
);

// 5. Multiple trailing slashes
assert(
  resolveApiBaseUrl('https://fm-backend.onrender.com/api///') === 'https://fm-backend.onrender.com/api',
  '5. Multiple trailing slashes stripped safely'
);

// 6. Local development URLs
assert(
  resolveApiBaseUrl('http://localhost:3000') === 'http://localhost:3000/api',
  '6. Localhost URL gets /api appended'
);
assert(
  resolveApiBaseUrl('http://localhost:3000/api') === 'http://localhost:3000/api',
  '7. Localhost with /api preserved'
);

// 8. Relative paths
assert(
  resolveApiBaseUrl('/api') === '/api',
  '8. Relative /api preserved'
);
assert(
  resolveApiBaseUrl('/api/') === '/api',
  '9. Relative /api/ normalized to /api'
);

// 10. Empty or undefined defaults to /api
assert(
  resolveApiBaseUrl('') === '/api',
  '10. Empty string defaults to /api'
);
assert(
  resolveApiBaseUrl('   ') === '/api',
  '11. Whitespace-only string defaults to /api'
);
assert(
  resolveApiBaseUrl(undefined) === '/api',
  '12. Undefined defaults to /api'
);

// 13. Safe retry policy: never auto-retry non-idempotent email send endpoints
assert(
  isSafeRetryableRequest('get', '/health', false) === true,
  '13. GET requests remain retryable'
);
assert(
  isSafeRetryableRequest('post', '/notifications/verify-smtp', true) === true,
  '14. POST /notifications/verify-smtp is idempotent and retryable'
);
assert(
  isSafeRetryableRequest('post', '/notifications/send-reminder-email', false) === false,
  '15. POST /notifications/send-reminder-email must NOT auto-retry (prevents duplicate emails)'
);
assert(
  isSafeRetryableRequest('post', '/notifications/test-email', true) === false,
  '16. POST /notifications/test-email must NOT auto-retry (prevents duplicate emails)'
);
assert(
  isSafeRetryableRequest('post', '/ai/chat', false) === true &&
    isSafeRetryableRequest('post', '/ai/chat', true) === false,
  '17. POST /ai/* retries only on network/no-response errors'
);

// 18. Same-origin '/api' first on HTTPS production hosts (eliminates Render Free cold start)
assert(
  resolvePreferredApiBaseUrl('https://fm-backend.onrender.com', 'https://buyo-studio.vercel.app') === '/api',
  '18. Production HTTPS origin prefers same-origin /api over external VITE_API_URL'
);
assert(
  resolvePreferredApiBaseUrl('https://fm-backend.onrender.com', 'http://localhost:5173') ===
    'https://fm-backend.onrender.com/api',
  '19. Localhost origin keeps configured VITE_API_URL'
);
assert(
  resolvePreferredApiBaseUrl(undefined, 'https://buyo-studio.vercel.app') === '/api',
  '20. Undefined VITE_API_URL on HTTPS origin resolves to /api'
);

// 21. Tauri Desktop origins resolve to configured VITE_API_URL or cloud fallback
const tauriWinOrigin = ['http:', '', 'tauri.localhost'].join('/');
const expectedCloudFallback = resolveApiBaseUrl('https://fm-workspace-2.onrender.com');
assert(
  resolvePreferredApiBaseUrl('https://fm-backend.onrender.com', tauriWinOrigin) ===
    'https://fm-backend.onrender.com/api',
  '21. Tauri Windows origin preserves configured VITE_API_URL'
);
assert(
  resolvePreferredApiBaseUrl(undefined, tauriWinOrigin) === expectedCloudFallback,
  '22. Tauri Windows origin without VITE_API_URL falls back to cloud API'
);
assert(
  resolvePreferredApiBaseUrl(undefined, 'tauri://localhost') === expectedCloudFallback,
  '23. Tauri custom protocol origin falls back to cloud API'
);

// 24-25. Desktop external URL allowlist (security boundary for Tauri opener)
assert(
  isAllowedExternalUrl('https://myaccount.google.com/apppasswords') === true &&
    isAllowedExternalUrl('http://example.com') === true &&
    isAllowedExternalUrl('mailto:buyo@example.com') === true &&
    isAllowedExternalUrl('tel:+84901234567') === true,
  '24. External URL allowlist permits https, http, mailto, and tel'
);
assert(
  isAllowedExternalUrl('javascript:alert(1)') === false &&
    isAllowedExternalUrl('file:///C:/Windows/cmd.exe') === false &&
    isAllowedExternalUrl('data:text/html,<h1>x</h1>') === false &&
    isAllowedExternalUrl('/notes') === false &&
    isAllowedExternalUrl('https://example.com\nnewline') === false,
  '25. External URL allowlist blocks unsafe schemes, relative paths, and control chars'
);

// 26-28. Cross-platform file download sanitization, base64 encoding, and Tauri IPC bridge
assert(
  sanitizeDownloadFilename('../../Windows/System32/evil.xlsx') === 'evil.xlsx' &&
    sanitizeDownloadFilename('Buyo: Báo cáo <Q4>?.xlsx') === 'Buyo_ Báo cáo _Q4__.xlsx' &&
    sanitizeDownloadFilename('  ...  ') === 'buyo-file',
  '26. Download filename sanitizer blocks path traversal and invalid Windows chars'
);
assert(
  bytesToBase64(new Uint8Array([72, 101, 108, 108, 111, 32, 66, 117, 121, 111])) === 'SGVsbG8gQnV5bw==',
  '27. bytesToBase64 encodes binary buffers cleanly'
);

// 28. Tauri desktop saveOrDownloadFile invokes native Rust save_downloaded_file command
const prevWindow = (globalThis as { window?: unknown }).window;
let invokedCmd = '';
let invokedArgs: Record<string, unknown> | undefined;
(globalThis as { window?: unknown }).window = {
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, args?: Record<string, unknown>) => {
      invokedCmd = cmd;
      invokedArgs = args;
      return { saved: true, cancelled: false, path: 'C:\\Users\\Demo\\Downloads\\Buyo.xlsx', bytes: 4 };
    },
  },
};
try {
  const saveRes = await saveOrDownloadFile({
    bytes: new Uint8Array([80, 75, 3, 4]),
    filename: '../Buyo.xlsx',
  });
  assert(
    saveRes.saved === true &&
      invokedCmd === 'save_downloaded_file' &&
      invokedArgs?.filename === 'Buyo.xlsx' &&
      invokedArgs?.contentBase64 === 'UEsDBA==',
    '28. saveOrDownloadFile routes binary downloads to native Tauri save_downloaded_file'
  );
} finally {
  (globalThis as { window?: unknown }).window = prevWindow;
}

assert(
  ensureFilenameExtension('PO-2026-001', 'application/pdf') === 'PO-2026-001.pdf' &&
    ensureFilenameExtension('Bao_cao', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') === 'Bao_cao.xlsx' &&
    ensureFilenameExtension('invoice.png', 'application/pdf') === 'invoice.png',
  '29. ensureFilenameExtension infers missing extensions from MIME and preserves existing ones'
);

// 30. installDesktopExternalLinkBridge uses bubble phase and yields to QuickNote popups
const prevDoc = (globalThis as { document?: unknown }).document;
const prevWin30 = (globalThis as { window?: unknown }).window;
let registeredCapture: boolean | undefined;
let clickListener: ((ev: unknown) => void) | null = null;
const openedUrls: string[] = [];
(globalThis as { window?: unknown }).window = {
  open: () => null,
  __TAURI_INTERNALS__: {
    invoke: async (cmd: string, args?: { url?: string }) => {
      if (cmd === 'open_external_url' && args?.url) openedUrls.push(args.url);
      return true;
    },
  },
};
(globalThis as { document?: unknown }).document = {
  addEventListener: (_type: string, fn: (ev: unknown) => void, capture?: boolean) => {
    clickListener = fn;
    registeredCapture = capture;
  },
  removeEventListener: () => {},
};
try {
  const teardown = installDesktopExternalLinkBridge();
  const fakeAnchor = {
    getAttribute: (name: string) => (name === 'href' ? 'tel:0918696538' : null),
    hasAttribute: () => false,
  };
  const fakeTarget = { closest: () => fakeAnchor };
  let preventedCalls = 0;
  // (a) QuickNote entity popup already prevented default -> bridge must NOT open external URL
  clickListener?.({
    defaultPrevented: true,
    button: 0,
    target: fakeTarget,
    preventDefault: () => {
      preventedCalls += 1;
    },
  });
  // (b) Unhandled external anchor (e.g. popup action button) -> bridge opens via Tauri
  clickListener?.({
    defaultPrevented: false,
    button: 0,
    target: fakeTarget,
    preventDefault: () => {
      preventedCalls += 1;
    },
  });
  teardown();
  assert(
    registeredCapture === false &&
      openedUrls.length === 1 &&
      openedUrls[0] === 'tel:0918696538' &&
      preventedCalls === 1,
    '30. installDesktopExternalLinkBridge runs in bubble phase and respects defaultPrevented'
  );
} finally {
  (globalThis as { document?: unknown }).document = prevDoc;
  (globalThis as { window?: unknown }).window = prevWin30;
}

console.log('\n=== ALL 30 API CLIENT TESTS PASSED! ===');
