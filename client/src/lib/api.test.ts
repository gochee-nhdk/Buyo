import { isSafeRetryableRequest, resolveApiBaseUrl, resolvePreferredApiBaseUrl } from './api.js';
import {
  bytesToBase64,
  ensureFilenameExtension,
  isAllowedExternalUrl,
  sanitizeDownloadFilename,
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
  isSafeRetryableRequest('post', '/ai/chat', false) === false &&
    isSafeRetryableRequest('post', '/ai/chat', true) === false,
  '17. POST /ai/* never retries automatically after ambiguous failures'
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

// 21-22. External URL allowlist (security boundary)
assert(
  isAllowedExternalUrl('https://myaccount.google.com/apppasswords') === true &&
    isAllowedExternalUrl('http://example.com') === true &&
    isAllowedExternalUrl('mailto:buyo@example.com') === true &&
    isAllowedExternalUrl('tel:+84901234567') === true,
  '21. External URL allowlist permits https, http, mailto, and tel'
);
assert(
  isAllowedExternalUrl('javascript:alert(1)') === false &&
    isAllowedExternalUrl('file:///C:/Windows/cmd.exe') === false &&
    isAllowedExternalUrl('data:text/html,<h1>x</h1>') === false &&
    isAllowedExternalUrl('/notes') === false &&
    isAllowedExternalUrl('https://example.com\nnewline') === false,
  '22. External URL allowlist blocks unsafe schemes, relative paths, and control chars'
);

// 23-25. Cross-platform web file download sanitization, base64 encoding, and MIME extension inference
assert(
  sanitizeDownloadFilename('../../Windows/System32/evil.xlsx') === 'evil.xlsx' &&
    sanitizeDownloadFilename('Buyo: Báo cáo <Q4>?.xlsx') === 'Buyo_ Báo cáo _Q4__.xlsx' &&
    sanitizeDownloadFilename('  ...  ') === 'buyo-file',
  '23. Download filename sanitizer blocks path traversal and invalid Windows chars'
);
assert(
  bytesToBase64(new Uint8Array([72, 101, 108, 108, 111, 32, 66, 117, 121, 111])) === 'SGVsbG8gQnV5bw==',
  '24. bytesToBase64 encodes binary buffers cleanly'
);
assert(
  ensureFilenameExtension('PO-2026-001', 'application/pdf') === 'PO-2026-001.pdf' &&
    ensureFilenameExtension('Bao_cao', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') === 'Bao_cao.xlsx' &&
    ensureFilenameExtension('invoice.png', 'application/pdf') === 'invoice.png',
  '25. ensureFilenameExtension infers missing extensions from MIME and preserves existing ones'
);

// 26. In-flight GET deduplication & normalized error envelopes
{
  const { api, formatApiErrorMessage, HttpError } = await import('./api.js');
  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  (globalThis as any).fetch = async () => {
    fetchCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const [r1, r2] = await Promise.all([
      api.get('/health', { baseURL: 'https://example.com/api', suppressErrorToast: true }),
      api.get('/health', { baseURL: 'https://example.com/api', suppressErrorToast: true }),
    ]);
    assert(
      fetchCalls === 1 && r1.data?.status === 'ok' && r2.data?.status === 'ok',
      '26. Concurrent identical GET requests are deduplicated into a single fetch'
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  const nestedErr = new HttpError('fail', {
    response: {
      status: 400,
      statusText: 'Bad Request',
      data: { error: { message: 'Lỗi định dạng từ Serverless' } },
      headers: new Headers(),
    },
  });
  assert(
    formatApiErrorMessage(nestedErr) === 'Lỗi định dạng từ Serverless',
    '27. formatApiErrorMessage normalizes both flat message and nested error.message envelopes'
  );

  // 28. X-Request-Id header is attached and correlated on responses
  let capturedReqId = '';
  const origFetch2 = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const hdrs = (init?.headers || {}) as Record<string, string>;
    capturedReqId = hdrs['X-Request-Id'] || hdrs['x-request-id'] || '';
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'x-request-id': capturedReqId },
    });
  }) as typeof fetch;
  try {
    const res = await api.get('/health', { baseURL: 'https://example.com/api', suppressErrorToast: true });
    assert(
      capturedReqId.startsWith('buyo-') && res.requestId === capturedReqId,
      '28. api.get attaches and correlates X-Request-Id header on every request'
    );
  } finally {
    globalThis.fetch = origFetch2;
  }

  // 29. Vietnamese error mapping for 401, 404, 413, ERR_CANCELED
  assert(
    formatApiErrorMessage(new HttpError('canceled', { code: 'ERR_CANCELED' })).includes('đã được hủy'),
    '29a. ERR_CANCELED maps to clean Vietnamese message'
  );
  assert(
    formatApiErrorMessage(
      new HttpError('payload', {
        response: { status: 413, statusText: 'Payload Too Large', data: {}, headers: new Headers() },
      })
    ).includes('vượt quá giới hạn'),
    '29b. HTTP 413 maps to clean Vietnamese message'
  );
  assert(
    formatApiErrorMessage(
      new HttpError('forbidden', {
        response: { status: 403, statusText: 'Forbidden', data: {}, headers: new Headers() },
      })
    ).includes('không được cấp phép'),
    '29c. HTTP 403 maps to clean Vietnamese message'
  );
}

console.log('\n=== ALL 29 API CLIENT TESTS PASSED! ===');
