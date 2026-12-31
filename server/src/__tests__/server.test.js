const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { createServer, resolveListenConfig } = require('../index');
const { handleApiRequest } = require('../app');
const {
  getClientIp,
  checkRateLimit,
  sanitizeObject,
  safeJsonParse,
  sanitizeHeaderValue,
  containsHeaderInjection,
  redactLogSecrets,
  logSecurityEvent,
} = require('../lib/http');
const {
  isPrivateOrReservedIp,
  isAlternativeIpNotation,
  assertSafeSmtpHost,
  buildTransporter,
  buildReminderEmailHtml,
  resolveMailType,
  formatRelativeDueBadge,
  parseListItemsFromText,
  sanitizeActionUrl,
  CANONICAL_MAIL_TYPES,
} = require('../routes/notifications');
const {
  isSafeApiKey,
  redactSecrets,
  parseSafeImageDataUrl,
  isVertexExpressKey,
  getGeminiGenerateContentEndpoints,
  getConversationCacheKey,
} = require('../routes/ai');

async function runTests() {
  process.env.LOCAL_DEV = 'true';
  process.env.ALLOWED_ORIGINS = 'https://buyo-studio.vercel.app';

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Render healthcheck path (/health) + Hardened Security Headers
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.strictEqual(healthRes.status, 200, 'GET /health should return 200');
    assert.strictEqual(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(healthRes.headers.get('x-dns-prefetch-control'), 'off');
    assert.strictEqual(healthRes.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.strictEqual(healthRes.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.strictEqual(healthRes.headers.get('x-permitted-cross-domain-policies'), 'none');
    assert.ok(
      (healthRes.headers.get('strict-transport-security') || '').includes('preload'),
      'Strict-Transport-Security must include preload'
    );
    assert.strictEqual(healthRes.headers.get('cache-control'), 'no-store');
    assert.strictEqual(healthRes.headers.get('x-powered-by'), null, 'Must not leak X-Powered-By');
    const healthJson = await healthRes.json();
    assert.strictEqual(healthJson.status, 'ok', 'GET /health status should be ok');
    assert.strictEqual(healthJson.mode, 'local-first-stateless', 'Server should run in local-first-stateless mode');

    // 2. API healthcheck path (/api/health) & HEAD /health probe
    const apiHealthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(apiHealthRes.status, 200, 'GET /api/health should return 200');
    const headHealthRes = await fetch(`${baseUrl}/health`, { method: 'HEAD' });
    assert.strictEqual(headHealthRes.status, 200, 'HEAD /health should return 200');

    // 2b. Render listen config always enforces 0.0.0.0 even when stray HOST env is set
    assert.deepStrictEqual(
      resolveListenConfig({ RENDER: 'true', PORT: '10000', HOST: '127.0.0.1' }),
      { host: '0.0.0.0', port: 10000, isRender: true, isProdOrHosted: true }
    );
    assert.deepStrictEqual(
      resolveListenConfig({ RENDER_SERVICE_ID: 'srv-123', HOST: 'localhost', PORT: 'bad' }),
      { host: '0.0.0.0', port: 3000, isRender: true, isProdOrHosted: true }
    );
    assert.deepStrictEqual(
      resolveListenConfig({ NODE_ENV: 'production', PORT: '8080', HOST: '127.0.0.1' }),
      { host: '0.0.0.0', port: 8080, isRender: false, isProdOrHosted: true }
    );
    assert.deepStrictEqual(
      resolveListenConfig({ LOCAL_DEV: 'true', PORT: '3001' }),
      { host: '127.0.0.1', port: 3001, isRender: false, isProdOrHosted: false }
    );

    // 2c. Root package.json start script invokes node directly (no nested npm wrapper overhead on Render)
    const rootPkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8'));
    assert.strictEqual(
      rootPkg.scripts?.start,
      'node server/src/index.js',
      'Root start script must launch node server/src/index.js directly for fast Render boot'
    );

    // 3. Account & Cloud Sync routes completely removed (404)
    for (const removedRoute of [
      '/api/auth/register',
      '/api/auth/login',
      '/api/auth/google',
      '/api/sync/backup',
      '/api/sync/restore',
    ]) {
      const res = await fetch(`${baseUrl}${removedRoute}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.strictEqual(res.status, 404, `${removedRoute} must return 404 (account mechanism removed)`);
    }

    // 3b. Disallowed HTTP methods return 405
    const delRes = await fetch(`${baseUrl}/api/health`, { method: 'DELETE' });
    assert.strictEqual(delRes.status, 405, 'DELETE method must be rejected with 405');

    // 4. CORS preflight for Vercel frontend origin (strict methods & no credentials header)
    const corsRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://buyo-studio.vercel.app',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.strictEqual(corsRes.status, 200, 'OPTIONS for allowed Vercel origin should return 200');
    assert.strictEqual(
      corsRes.headers.get('access-control-allow-origin'),
      'https://buyo-studio.vercel.app',
      'CORS header should allow Vercel origin'
    );
    assert.strictEqual(
      corsRes.headers.get('access-control-allow-credentials'),
      null,
      'Stateless CORS must NOT emit Access-Control-Allow-Credentials'
    );
    assert.strictEqual(
      corsRes.headers.get('access-control-allow-methods'),
      'GET,POST,OPTIONS',
      'CORS methods must only expose GET,POST,OPTIONS'
    );

    // 4b. Reject lookalike Vercel preview origins (fm-workspace-evil.vercel.app)
    const lookalikeRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://fm-workspace-evil.vercel.app' },
    });
    assert.strictEqual(
      lookalikeRes.status,
      403,
      'Arbitrary fm-workspace-*.vercel.app lookalike origin must be rejected with 403'
    );

    // 4c. Team-scoped Vercel preview origin works ONLY when VERCEL_TEAM_SLUG matches
    process.env.VERCEL_TEAM_SLUG = 'farmers-team';
    try {
      const teamPreviewRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://fm-workspace-abc123-farmers-team.vercel.app' },
      });
      assert.strictEqual(teamPreviewRes.status, 200, 'Matching VERCEL_TEAM_SLUG preview origin should be allowed');

      const otherTeamRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://fm-workspace-abc123-attacker.vercel.app' },
      });
      assert.strictEqual(otherTeamRes.status, 403, 'Non-matching team preview origin must be rejected with 403');
    } finally {
      delete process.env.VERCEL_TEAM_SLUG;
    }

    // 5. Reject untrusted origin (GET and OPTIONS preflight)
    const badCorsRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.strictEqual(badCorsRes.status, 403, 'Untrusted origin should be rejected with 403');
    assert.strictEqual(badCorsRes.headers.get('access-control-allow-origin'), null);

    const badPreflightRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.strictEqual(badPreflightRes.status, 403, 'Untrusted OPTIONS preflight should return 403');

    // 6. Per-route body size guard (> 1MB rejected with 413 + security headers)
    const oversizedPayload = JSON.stringify({ apiKey: 'a'.repeat(1_200_000) });
    const bigRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });
    assert.strictEqual(bigRes.status, 413, 'Payload > 1MB on /ai/verify-key must return 413');
    assert.strictEqual(bigRes.headers.get('x-content-type-options'), 'nosniff', '413 must include security headers');

    // 6b. Pre-parsed object req.body > maxBodyBytes rejected with 413 in handleApiRequest (SEC-06)
    const mockPreParsedHeaders = {};
    let mockPreParsedStatus = 200;
    let mockPreParsedJson = null;
    const mockPreParsedRes = {
      statusCode: 200,
      setHeader(k, v) { mockPreParsedHeaders[k.toLowerCase()] = v; },
      getHeader(k) { return mockPreParsedHeaders[k.toLowerCase()]; },
      status(code) { mockPreParsedStatus = code; this.statusCode = code; return this; },
      json(body) { mockPreParsedJson = body; return this; },
      end() { return this; },
    };
    await handleApiRequest(
      {
        method: 'POST',
        url: '/api/ai/verify-key',
        headers: { 'content-type': 'application/json' },
        body: { apiKey: 'a'.repeat(1_200_000) },
        socket: { remoteAddress: '127.0.0.1' },
      },
      mockPreParsedRes
    );
    assert.strictEqual(mockPreParsedStatus, 413, 'Pre-parsed object body > 1MB must return 413');
    assert.strictEqual(mockPreParsedJson?.error, 'PayloadTooLarge');

    // 7. Deeply nested JSON DoS guard (depth > 12 rejected with 400, no prototype pollution bypass)
    let deepObj = { __proto__: { pollutedDeep: true } };
    for (let i = 0; i < 15; i++) deepObj = { nested: deepObj };
    const deepRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(deepObj),
    });
    assert.strictEqual(deepRes.status, 400, 'Deeply nested JSON (> 12 levels) must return 400');
    assert.strictEqual(({}).pollutedDeep, undefined, 'Object.prototype must remain unpolluted');

    // 8. Prototype Pollution defense (JSON body + query params + unit check)
    const pollutedJson = '{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"pwned":true}},"safe":"ok"}';
    const parsedSafe = safeJsonParse(pollutedJson);
    assert.strictEqual(parsedSafe.safe, 'ok');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(parsedSafe, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(parsedSafe, 'constructor'), false);
    assert.strictEqual(({}).isAdmin, undefined);
    assert.strictEqual(({}).pwned, undefined);

    const protoQueryRes = await fetch(`${baseUrl}/api/health?__proto__=polluted&constructor=bad&prototype=evil`);
    assert.strictEqual(protoQueryRes.status, 200);
    assert.strictEqual(({}).polluted, undefined, 'Query string must not pollute Object.prototype');

    // 9. Runtime-scoped Proxy IP resolution (SEC-01: prevent forged x-vercel-forwarded-for / x-real-ip bypass on Render)
    const savedIpEnv = {
      VERCEL: process.env.VERCEL,
      VERCEL_ENV: process.env.VERCEL_ENV,
      RENDER: process.env.RENDER,
      RENDER_SERVICE_ID: process.env.RENDER_SERVICE_ID,
      TRUST_PROXY_REAL_IP: process.env.TRUST_PROXY_REAL_IP,
    };
    try {
      delete process.env.VERCEL;
      delete process.env.VERCEL_ENV;
      delete process.env.RENDER;
      delete process.env.RENDER_SERVICE_ID;
      delete process.env.TRUST_PROXY_REAL_IP;

      // Default Node runtime: ignores forged x-vercel-forwarded-for & x-real-ip, uses rightmost X-Forwarded-For hop
      const defaultIp = getClientIp({
        headers: {
          'x-vercel-forwarded-for': '198.51.100.77',
          'x-real-ip': '203.0.113.10',
          'x-forwarded-for': '1.2.3.4, 203.0.113.99',
        },
        socket: { remoteAddress: '10.0.0.1' },
      });
      assert.strictEqual(defaultIp, '203.0.113.99', 'Default runtime must ignore forged Vercel/x-real-ip headers and use rightmost X-Forwarded-For hop');

      // Explicit TRUST_PROXY_REAL_IP=true enables x-real-ip locally
      process.env.TRUST_PROXY_REAL_IP = 'true';
      const trustedRealIp = getClientIp({
        headers: {
          'x-real-ip': '203.0.113.10',
          'x-forwarded-for': '1.2.3.4, 203.0.113.99',
        },
        socket: { remoteAddress: '10.0.0.1' },
      });
      assert.strictEqual(trustedRealIp, '203.0.113.10', 'TRUST_PROXY_REAL_IP=true should trust x-real-ip');
      delete process.env.TRUST_PROXY_REAL_IP;

      // Vercel runtime: prefers x-vercel-forwarded-for > x-real-ip
      process.env.VERCEL = '1';
      const vercelIp = getClientIp({
        headers: {
          'x-vercel-forwarded-for': '198.51.100.77',
          'x-real-ip': '203.0.113.10',
          'x-forwarded-for': '1.2.3.4, 203.0.113.99',
        },
        socket: { remoteAddress: '10.0.0.1' },
      });
      assert.strictEqual(vercelIp, '198.51.100.77', 'Vercel runtime must prefer x-vercel-forwarded-for');
      delete process.env.VERCEL;

      // Render runtime: MUST reject forged x-vercel-forwarded-for & x-real-ip, preferring cf-connecting-ip / true-client-ip
      process.env.RENDER = 'true';
      const renderCfIp = getClientIp({
        headers: {
          'x-vercel-forwarded-for': '198.51.100.77',
          'x-real-ip': '203.0.113.10',
          'cf-connecting-ip': '198.51.100.42',
          'x-forwarded-for': '1.2.3.4, 203.0.113.99',
        },
        socket: { remoteAddress: '10.0.0.1' },
      });
      assert.strictEqual(renderCfIp, '198.51.100.42', 'Render runtime must reject forged Vercel/real-ip headers and trust cf-connecting-ip');

      // 9b. Rate-limit enforcement + spoof-header resistance on Render
      const mkMockRes = () => {
        const hdrs = {};
        return {
          statusCode: 200,
          headers: hdrs,
          setHeader(k, v) { hdrs[k.toLowerCase()] = v; },
          status(code) { this.statusCode = code; return this; },
          json(body) { this.body = body; return this; },
        };
      };
      const rlBucket = `test_render_rl_${Date.now()}`;
      const r1 = mkMockRes();
      const r2 = mkMockRes();
      const r3 = mkMockRes();
      assert.strictEqual(
        checkRateLimit(
          { headers: { 'x-vercel-forwarded-for': '198.51.100.1', 'cf-connecting-ip': '203.0.113.55' }, socket: {} },
          r1,
          rlBucket,
          { max: 2, windowMs: 60_000 }
        ),
        true
      );
      assert.strictEqual(
        checkRateLimit(
          { headers: { 'x-vercel-forwarded-for': '198.51.100.2', 'cf-connecting-ip': '203.0.113.55' }, socket: {} },
          r2,
          rlBucket,
          { max: 2, windowMs: 60_000 }
        ),
        true
      );
      assert.strictEqual(
        checkRateLimit(
          { headers: { 'x-vercel-forwarded-for': '198.51.100.3', 'cf-connecting-ip': '203.0.113.55' }, socket: {} },
          r3,
          rlBucket,
          { max: 2, windowMs: 60_000 }
        ),
        false,
        'Forged x-vercel-forwarded-for rotation must NOT bypass rate limit on Render'
      );
      assert.strictEqual(r3.statusCode, 429, 'Rate-limited request must return 429');
      assert.ok(Number(r3.headers['retry-after']) >= 1, '429 response must include Retry-After header');
    } finally {
      for (const [k, v] of Object.entries(savedIpEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    // 10. Comprehensive SSRF Protection (IPv4, IPv6, IPv4-mapped IPv6, NAT64, 6to4, decimal/octal/hex, internal hostnames)
    const blockedIps = [
      '127.0.0.1',
      '10.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.1.1',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      '0:0:0:0:0:0:0:1',
      '0000:0000:0000:0000:0000:0000:0000:0001',
      '::ffff:127.0.0.1',
      '0:0:0:0:0:ffff:127.0.0.1',
      '0:0:0:0:0:ffff:7f00:0001',
      '::ffff:169.254.169.254',
      '::127.0.0.1',
      '64:ff9b::10.0.0.1',
      '2002:7f00:0001::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fe80::1%eth0',
      'ff02::1',
      '2001:db8::1',
      '100::1',
      '::ffff:0:127.0.0.1',
      '0:0:0:0:ffff:0:7f00:1',
      '2001:0000::1',
      '2001:0002::1',
      '2001:10::1',
      '2001:20::1',
      '3fff::1',
    ];
    for (const badIp of blockedIps) {
      assert.strictEqual(isPrivateOrReservedIp(badIp), true, `SSRF must block private/reserved IP: ${badIp}`);
    }
    for (const publicIp of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
      assert.strictEqual(isPrivateOrReservedIp(publicIp), false, `Public IP should be allowed: ${publicIp}`);
    }

    // Alternative IP notations (decimal, octal, hex, shorthand)
    for (const altIp of ['2130706433', '0x7f000001', '0177.0.0.1', '127.1', '017700000001', '0x7f.0.0.1']) {
      assert.strictEqual(isAlternativeIpNotation(altIp), true, `Alternative IP notation must be detected: ${altIp}`);
      const check = await assertSafeSmtpHost(altIp);
      assert.strictEqual(check.safe, false, `assertSafeSmtpHost must reject alternative IP notation: ${altIp}`);
    }

    // Internal / trailing-dot hostnames
    for (const internalHost of [
      'localhost',
      'localhost.',
      'sub.localhost',
      'metadata.google.internal',
      'printer.local',
      'db.internal',
      '1.0.0.127.in-addr.arpa',
    ]) {
      const check = await assertSafeSmtpHost(internalHost);
      assert.strictEqual(check.safe, false, `assertSafeSmtpHost must reject internal host: ${internalHost}`);
    }

    // HTTP-level SMTP SSRF & disallowed port rejection
    for (const badHost of ['127.0.0.1', '169.254.169.254', '2130706433', '0177.0.0.1', 'localhost.']) {
      const ssrfRes = await fetch(`${baseUrl}/api/notifications/verify-smtp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: 'test@gmail.com', pass: 'abcd1234', host: badHost, port: 587 }),
      });
      assert.strictEqual(ssrfRes.status, 400, `SMTP SSRF to ${badHost} must be blocked with 400`);
    }

    const badPortRes = await fetch(`${baseUrl}/api/notifications/verify-smtp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'test@gmail.com', pass: 'abcd1234', host: 'smtp.gmail.com', port: 22 }),
    });
    assert.strictEqual(badPortRes.status, 400, 'Disallowed SMTP port 22 must be rejected with 400');

    const port25Res = await fetch(`${baseUrl}/api/notifications/verify-smtp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'test@gmail.com', pass: 'abcd1234', host: 'smtp.gmail.com', port: 25 }),
    });
    assert.strictEqual(port25Res.status, 400, 'Cleartext SMTP port 25 must be rejected with 400 (SEC-03)');

    // 10b. Verify buildTransporter enforces requireTLS unconditionally for non-465 ports (including 2525) & TLS >= 1.2
    const t2525 = buildTransporter('smtp.example.com', 2525, false, 'user@example.com', 'secretpass', 5000, '93.184.216.34');
    try {
      assert.strictEqual(t2525.options.requireTLS, true, 'Port 2525 must enforce requireTLS: true (SEC-03)');
      assert.strictEqual(t2525.options.tls?.minVersion, 'TLSv1.2', 'SMTP transporter must enforce TLSv1.2 minimum');
      assert.strictEqual(t2525.options.tls?.rejectUnauthorized, true, 'SMTP transporter must enforce certificate verification');
      assert.strictEqual(t2525.options.tls?.servername, 'smtp.example.com', 'SMTP transporter must pin TLS SNI servername');
    } finally {
      t2525.close();
    }

    // 11. SMTP Header CRLF & Control-Char Injection Rejection
    assert.strictEqual(containsHeaderInjection('Hello\r\nBcc: evil@attacker.com'), true);
    assert.strictEqual(containsHeaderInjection('Hello\u2028LineSep'), true);
    assert.strictEqual(sanitizeHeaderValue('Test\r\nBcc: evil@attacker.com\0'), 'Test Bcc: evil@attacker.com');

    const crlfSubjectRes = await fetch(`${baseUrl}/api/notifications/send-reminder-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: 'user@example.com',
        subject: 'Reminder\r\nBcc: evil@attacker.com',
        content: 'Test',
      }),
    });
    assert.strictEqual(crlfSubjectRes.status, 400, 'CRLF injection in email subject must be rejected with 400');

    const crlfSenderRes = await fetch(`${baseUrl}/api/notifications/verify-smtp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user: 'test@gmail.com',
        pass: 'abcd1234',
        senderName: 'Admin\r\nCc: evil@attacker.com',
      }),
    });
    assert.strictEqual(crlfSenderRes.status, 400, 'CRLF injection in senderName must be rejected with 400');

    // 12. SMTP HTML Email XSS Escaping, Flat Minimalist Design (Zero Liquid Glass), Circular Logo & Vercel Sync
    const emailHtml = buildReminderEmailHtml({
      content: '<script>alert(1)</script>',
      taskText: '<img src=x onerror="steal()">',
      noteTitle: '"`<b>Injected</b>',
      subject: 'Kiểm tra kết nối SMTP',
      smtpHost: 'smtp.gmail.com',
      to: 'buyer@company.com',
    });
    assert.strictEqual(emailHtml.includes('<script>'), false, 'Email HTML must escape <script>');
    assert.strictEqual(emailHtml.includes('onerror="steal()"'), false, 'Email HTML must escape event handlers');
    assert.strictEqual(emailHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
    assert.strictEqual(emailHtml.includes('&#96;'), true, 'Email HTML must escape backticks');
    assert.strictEqual(emailHtml.includes('/logo-circle.png'), true, 'Email must use pre-masked circular PNG logo');
    assert.strictEqual(emailHtml.includes('border-radius:50%'), true, 'Email logo must have circular border-radius');
    assert.strictEqual(emailHtml.includes('linear-gradient('), false, 'Email must not contain linear-gradient');
    assert.strictEqual(emailHtml.includes('radial-gradient('), false, 'Email must not contain radial-gradient');
    assert.strictEqual(emailHtml.includes('lg-monolith'), false, 'Email must not contain Liquid Glass classes');
    assert.strictEqual(emailHtml.includes('box-shadow'), false, 'Email must not contain box-shadow');
    assert.strictEqual(emailHtml.includes('buyer&#8203;@company&#8203;.com'), true, 'Reminder email recipient must defang iOS/Gmail blue auto-links');
    const smtpTestEmailHtml = buildReminderEmailHtml({
      content: 'Kết nối SMTP thành công.',
      noteTitle: 'Kết nối Gmail SMTP đã sẵn sàng',
      subject: '[Buyo] Kết nối gửi mail tự động đã sẵn sàng',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      to: 'buyer@company.com',
    });
    assert.strictEqual(smtpTestEmailHtml.includes('Đã kết nối'), true, 'SMTP test email must detect test mode even when noteTitle is passed');
    assert.strictEqual(smtpTestEmailHtml.includes('smtp&#8203;.gmail&#8203;.com'), true, 'SMTP test email host must defang iOS/Gmail blue auto-links');
    assert.strictEqual(smtpTestEmailHtml.includes('buyer&#8203;@company&#8203;.com'), true, 'SMTP test email recipient must defang iOS/Gmail blue auto-links');
    assert.strictEqual(smtpTestEmailHtml.includes('<span style="color:#FFFFFF;text-decoration:none;">'), true, 'Email CTA must wrap label in explicit white span for Gmail');

    // 12b. Smart 7-Type Apple Mail 2027 Design System (overdue, due_soon, digest, note, po_alert, security_backup, test_smtp)
    assert.deepStrictEqual(CANONICAL_MAIL_TYPES, [
      'overdue',
      'due_soon',
      'digest',
      'note',
      'po_alert',
      'security_backup',
      'test_smtp',
    ]);

    const fixedNow = Date.parse('2026-12-25T10:00:00+07:00');
    // Auto-detection for all 7 canonical types
    assert.strictEqual(
      resolveMailType({ subject: 'Kiểm tra kết nối SMTP', content: 'OK', nowMs: fixedNow }),
      'test_smtp'
    );
    assert.strictEqual(
      resolveMailType({ taskText: 'Duyệt đơn hàng', dueAt: '2026-12-25T07:00:00+07:00', nowMs: fixedNow }),
      'overdue'
    );
    assert.strictEqual(
      resolveMailType({ taskText: 'Gửi báo giá', dueAt: '2026-12-25T14:30:00+07:00', nowMs: fixedNow }),
      'due_soon'
    );
    assert.strictEqual(
      resolveMailType({ taskText: 'Kiểm kho', dueAt: '2026-12-29T10:00:00+07:00', nowMs: fixedNow }),
      'due_soon'
    );
    assert.strictEqual(
      resolveMailType({ noteTitle: 'Biên bản họp', content: 'Nội dung ghi chú đơn giản.', nowMs: fixedNow }),
      'note'
    );
    assert.strictEqual(
      resolveMailType({ noteTitle: 'Tổng hợp PO', content: '- PO-101\n- PO-102\n- PO-103', nowMs: fixedNow }),
      'digest'
    );
    assert.strictEqual(
      resolveMailType({
        subject: 'Cảnh báo PO-2026-088',
        meta: { poNumber: 'PO-2026-088', vendorName: 'NCC Đà Lạt GAP' },
        nowMs: fixedNow,
      }),
      'po_alert'
    );
    assert.strictEqual(
      resolveMailType({
        subject: 'Xác nhận sao lưu dữ liệu Buyo',
        noteTitle: 'Sao lưu mã hóa hoàn tất',
        content: 'Bản sao lưu cục bộ đã hoàn tất.',
        nowMs: fixedNow,
      }),
      'security_backup'
    );

    // Backward-compatible legacy alias resolution
    assert.strictEqual(resolveMailType({ mailType: 'smtp_test', nowMs: fixedNow }), 'test_smtp');
    assert.strictEqual(resolveMailType({ mailType: 'overdue_urgent', nowMs: fixedNow }), 'overdue');
    assert.strictEqual(resolveMailType({ mailType: 'due_soon_today', nowMs: fixedNow }), 'due_soon');
    assert.strictEqual(resolveMailType({ mailType: 'summary_digest', nowMs: fixedNow }), 'digest');
    assert.strictEqual(resolveMailType({ mailType: 'note_reminder', nowMs: fixedNow }), 'note');
    assert.strictEqual(
      resolveMailType({ mailType: 'task_reminder', dueAt: '2026-12-29T10:00:00+07:00', nowMs: fixedNow }),
      'due_soon'
    );
    assert.strictEqual(
      resolveMailType({ mailType: 'task_reminder', dueAt: '2026-12-25T07:00:00+07:00', nowMs: fixedNow }),
      'overdue'
    );

    // Relative time / overdue formatting in GMT+7
    assert.deepStrictEqual(formatRelativeDueBadge('2026-12-25T07:00:00+07:00', fixedNow), {
      state: 'overdue',
      label: 'Quá hạn 3 giờ',
    });
    assert.deepStrictEqual(formatRelativeDueBadge('2026-12-23T10:00:00+07:00', fixedNow), {
      state: 'overdue',
      label: 'Quá hạn 2 ngày',
    });
    assert.deepStrictEqual(formatRelativeDueBadge('2026-12-25T10:35:00+07:00', fixedNow), {
      state: 'due_soon',
      label: 'Còn 35 phút',
    });
    assert.deepStrictEqual(formatRelativeDueBadge('2026-12-25T16:30:00+07:00', fixedNow), {
      state: 'due_soon',
      label: 'Hôm nay lúc 16:30',
    });

    // Bullet & checklist parser
    const parsedDigest = parseListItemsFromText('Danh sách cần xử lý:\n☐ Kiểm tra PO-101\n☑ Đã duyệt PO-102\n- Gọi NCC rau củ');
    assert.strictEqual(parsedDigest.introLines.length, 1);
    assert.strictEqual(parsedDigest.items.length, 3);
    assert.strictEqual(parsedDigest.items[0].marker, 'unchecked');
    assert.strictEqual(parsedDigest.items[1].marker, 'checked');
    assert.strictEqual(parsedDigest.items[1].checked, true);
    assert.strictEqual(parsedDigest.items[2].marker, 'bullet');

    // URL sanitization (anti-XSS / anti-open-redirect)
    assert.strictEqual(sanitizeActionUrl('javascript:alert(1)'), 'https://buyo-studio.vercel.app');
    assert.strictEqual(sanitizeActionUrl('https://evil.example.com/phish'), 'https://buyo-studio.vercel.app');
    assert.strictEqual(
      sanitizeActionUrl('https://buyo-studio.vercel.app/notes?id=123'),
      'https://buyo-studio.vercel.app/notes?id=123'
    );

    // Build fixtures for all 7 canonical mail types
    const sevenMailFixtures = {
      overdue: {
        taskText: 'Chốt đơn hàng rau sạch',
        noteTitle: 'Kế hoạch nhập hàng',
        dueAt: '2026-12-25T06:00:00+07:00',
        to: 'buyer@company.com',
        nowMs: fixedNow,
      },
      due_soon: {
        taskText: 'Xác nhận giao hàng chiều',
        noteTitle: 'Lịch giao hàng kho 1',
        dueAt: '2026-12-25T15:00:00+07:00',
        to: 'buyer@company.com',
        nowMs: fixedNow,
      },
      digest: {
        noteTitle: 'Tổng hợp PO sáng nay',
        content: 'Cần xử lý trước 11h:\n☐ PO-1001 <script>evil()</script>\n☑ PO-1002 Đã gửi NCC\n- PO-1003 Chờ xác nhận',
        to: 'buyer@company.com',
        nowMs: fixedNow,
      },
      note: {
        noteTitle: 'Ghi chú họp giao ban',
        content: 'Thống nhất lịch đặt hàng Tết 2027.\n- Chốt danh mục trái cây nhập khẩu\n- Xác nhận tồn kho trước 17h',
        mailType: 'note',
        meta: { category: 'Thu mua', projectFolder: 'Tết 2027' },
        to: 'buyer@company.com',
        nowMs: fixedNow,
      },
      po_alert: {
        mailType: 'po_alert',
        subject: 'Cảnh báo PO-2026-088 cần xác nhận',
        noteTitle: 'Đơn nhập rau củ Đà Lạt',
        content: 'NCC chưa xác nhận khung giờ giao sáng mai.',
        dueAt: '2026-12-25T17:00:00+07:00',
        meta: {
          poNumber: 'PO-2026-088',
          vendorName: 'NCC Đà Lạt GAP <img src=x onerror=alert(1)>',
          storeName: 'Kho Quận 7',
          poStatus: 'Chờ NCC xác nhận',
          projectFolder: 'Tết 2027',
        },
        to: 'buyer@company.com',
        nowMs: fixedNow,
      },
      security_backup: {
        mailType: 'security_backup',
        subject: 'Xác nhận sao lưu dữ liệu Buyo',
        noteTitle: 'Bản sao lưu cục bộ đã hoàn tất',
        content: 'Bản sao lưu toàn bộ ghi chú và danh mục PO đã được tạo thành công.',
        meta: {
          backupType: 'Sao lưu toàn bộ IndexedDB',
          backupFile: 'buyo-backup-2026-12-25.json',
          encryption: 'AES-GCM cục bộ & TLS 1.2+',
          verificationStatus: 'Toàn vẹn 100%',
        },
        to: 'buyer@company.com',
        nowMs: fixedNow,
      },
      test_smtp: {
        mailType: 'test_smtp',
        subject: '[Buyo] Kiểm tra kết nối SMTP',
        content: 'Kết nối máy chủ gửi thư đã sẵn sàng.',
        smtpHost: 'smtp.gmail.com',
        smtpPort: 465,
        meta: { latencyMs: 142, actionUrl: 'javascript:alert(1)' },
        to: 'buyer@company.com',
        nowMs: fixedNow,
      },
    };

    const renderedEmails = {};
    for (const [expectedType, fixture] of Object.entries(sevenMailFixtures)) {
      const html = buildReminderEmailHtml(fixture);
      renderedEmails[expectedType] = html;
      assert.ok(
        html.includes(`data-mail-type="${expectedType}"`),
        `Email must tag data-mail-type="${expectedType}"`
      );
      assert.ok(html.includes('max-width:580px'), `${expectedType} email must use 580px Apple Mail container`);
      assert.ok(html.includes('prefers-color-scheme: dark') && html.includes('[data-ogsc]'), `${expectedType} email must support Dark Mode and Outlook [data-ogsc]`);
      assert.strictEqual(html.includes('—'), false, `${expectedType} email must contain zero em-dashes`);
      assert.strictEqual(html.includes('–'), false, `${expectedType} email must contain zero en-dashes`);
      assert.strictEqual(html.includes('<svg'), false, `${expectedType} email must be SVG-free for cross-client reliability`);
      assert.strictEqual(html.includes('javascript:'), false, `${expectedType} email must never emit javascript: URLs`);
    }

    // Type-specific assertions
    assert.ok(renderedEmails.overdue.includes('Quá hạn khẩn'), 'Overdue email must render Apple Red status pill');
    assert.ok(renderedEmails.overdue.includes('Quá hạn 4 giờ'), 'Overdue email must render relative overdue duration');
    assert.ok(renderedEmails.overdue.includes('Đầu việc ưu tiên'), 'Overdue email must render primary task spotlight');
    assert.ok(renderedEmails.overdue.includes('#D70015') && renderedEmails.overdue.includes('#FF453A'), 'Overdue email must include light & dark red tokens');

    assert.ok(renderedEmails.due_soon.includes('Sắp đến hạn'), 'Due-soon email must render Amber status pill');
    assert.ok(renderedEmails.due_soon.includes('Hôm nay lúc 15:00'), 'Due-soon email must render GMT+7 countdown');
    assert.ok(renderedEmails.due_soon.includes('#C93400') && renderedEmails.due_soon.includes('#FF9F0A'), 'Due-soon email must include amber light & dark tokens');

    assert.ok(renderedEmails.digest.includes('Tổng hợp &middot; 3 mục'), 'Digest email must include count badge');
    assert.ok(renderedEmails.digest.includes('Đã xong: 1') && renderedEmails.digest.includes('33%'), 'Digest email must render progress summary');
    assert.ok(renderedEmails.digest.includes('&lt;script&gt;evil()&lt;/script&gt;'), 'Digest items must strictly escape XSS');
    assert.strictEqual(renderedEmails.digest.includes('<script>evil()'), false, 'Digest must not leak raw script tag');

    assert.ok(renderedEmails.note.includes('fm-card'), 'Note email must render Editorial Apple Notes card');
    assert.ok(renderedEmails.note.includes('Chốt danh mục trái cây nhập khẩu'), 'Note email must preserve bullet formatting');
    assert.ok(renderedEmails.note.includes('Tết 2027'), 'Note email must render projectFolder metadata');

    assert.ok(renderedEmails.po_alert.includes('Cảnh báo PO'), 'PO Alert email must render PO status pill');
    for (const poLabel of ['Mã PO', 'Nhà cung cấp', 'Cửa hàng / Kho', 'Trạng thái', 'Hạn xử lý', 'PO-2026-088', 'Kho Quận 7']) {
      assert.ok(renderedEmails.po_alert.includes(poLabel), `PO Alert email must include procurement spec: ${poLabel}`);
    }
    assert.strictEqual(renderedEmails.po_alert.includes('<img src=x onerror=alert(1)>'), false, 'PO Alert must escape vendor XSS');
    assert.ok(renderedEmails.po_alert.includes('&lt;img src=x onerror=alert(1)&gt;'), 'PO Alert must HTML-escape vendor name');

    assert.ok(renderedEmails.security_backup.includes('Bảo mật & Sao lưu'), 'Security email must render shield pill');
    assert.ok(renderedEmails.security_backup.includes('Xác thực bảo mật hoàn tất'), 'Security email must render verification summary');
    assert.ok(renderedEmails.security_backup.includes('Local-First'), 'Security email must render Local-First reassurance footer');
    assert.ok(renderedEmails.security_backup.includes('buyo-backup-2026-12-25.json'), 'Security email must render backup filename');

    assert.ok(renderedEmails.test_smtp.includes('Kết nối máy chủ gửi thư hoạt động ổn định'), 'Test SMTP email must render confirmation card');
    assert.ok(renderedEmails.test_smtp.includes('142 ms'), 'Test SMTP email must render latency');

    // 100% Runtime Parity check between Express server and Vercel serverless notifications handler
    const vercelNotifMod = await import(
      pathToFileURL(path.resolve(__dirname, '../../../client/api/notifications/[action].js')).href
    );
    assert.strictEqual(typeof vercelNotifMod.buildReminderEmailHtml, 'function', 'Vercel handler must export buildReminderEmailHtml');
    assert.strictEqual(typeof vercelNotifMod.resolveMailType, 'function', 'Vercel handler must export resolveMailType');
    for (const [expectedType, fixture] of Object.entries(sevenMailFixtures)) {
      assert.strictEqual(
        vercelNotifMod.resolveMailType(fixture),
        expectedType,
        `Vercel resolveMailType must match server for ${expectedType}`
      );
      assert.strictEqual(
        vercelNotifMod.buildReminderEmailHtml(fixture),
        renderedEmails[expectedType],
        `Vercel buildReminderEmailHtml must be 100% identical to server for ${expectedType}`
      );
    }

    const vercelEmailSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../client/api/notifications/[action].js'),
      'utf8'
    );
    assert.strictEqual(vercelEmailSrc.includes('/logo-circle.png'), true, 'Vercel email API must use circular PNG logo');
    assert.strictEqual(vercelEmailSrc.includes('defangAutoLink'), true, 'Vercel email API must defang auto-links');
    assert.strictEqual(vercelEmailSrc.includes('resolveMailType'), true, 'Vercel email API must include smart mailType resolver');
    assert.strictEqual(vercelEmailSrc.includes('lg-monolith'), false, 'Vercel email API must not use Liquid Glass');
    assert.strictEqual(vercelEmailSrc.includes('linear-gradient('), false, 'Vercel email API must not use linear-gradient');

    // 13. AI Route Hardening (secret redaction, header-safe API key, strict raster image allowlist, AQ. Vertex Express OCR endpoints)
    assert.strictEqual(
      redactSecrets('Invalid key AIzaSyD1234567890abcdef and sk-proj-secret1234567890 and AQ.AbcDef1234567890'),
      'Invalid key [REDACTED_KEY] and [REDACTED_KEY] and [REDACTED_KEY]'
    );
    assert.strictEqual(isVertexExpressKey('AQ.TestVertexKey123456'), true);
    assert.strictEqual(isVertexExpressKey('AIzaSyValidKey123456'), false);
    const aqEndpoints = getGeminiGenerateContentEndpoints('AQ.TestVertexKey123456').map((fn) => fn('gemini-4-hydrogen'));
    assert.strictEqual(aqEndpoints.length, 2, 'AQ. keys must have Gemini API primary + Vertex fallback');
    assert.strictEqual(
      aqEndpoints[0],
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent'
    );
    assert.strictEqual(
      aqEndpoints[1],
      'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-4-hydrogen:generateContent'
    );
    const stdEndpoints = getGeminiGenerateContentEndpoints('AIzaSyValidKey123456').map((fn) => fn('gemini-4-hydrogen'));
    assert.strictEqual(stdEndpoints.length, 1);
    assert.strictEqual(isSafeApiKey('AIzaSyValidKey123456'), true);
    assert.strictEqual(isSafeApiKey('AIzaSyBad\r\nX-Injected: 1'), false);
    assert.strictEqual(parseSafeImageDataUrl('data:image/png;base64,iVBORw0KGgo=') !== null, true);
    assert.strictEqual(parseSafeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), null, 'Must reject SVG data URL');
    assert.strictEqual(parseSafeImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), null, 'Must reject HTML data URL');

    const svgOcrRes = await fetch(`${baseUrl}/api/ai/extract-image-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageDataUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
        apiKey: 'AIzaSyFakeKeyForValidationTest12345',
      }),
    });
    assert.strictEqual(svgOcrRes.status, 400, 'SVG data URL on /ai/extract-image-text must be rejected with 400');

    // 13b. Chat conversation cache isolation by HMAC-SHA256 (SEC-02: non-blocking & zero plaintext key retention)
    const tStart = Date.now();
    const cacheKeyA = getConversationCacheKey('AIzaSyUserAKey1234567890', 'conv_shared');
    const cacheKeyB = getConversationCacheKey('AIzaSyUserBKey0987654321', 'conv_shared');
    for (let i = 0; i < 200; i++) {
      getConversationCacheKey(`AIzaSyBenchKey_${i}_1234567890`, 'conv_bench');
    }
    const elapsedMs = Date.now() - tStart;
    assert.notStrictEqual(cacheKeyA, cacheKeyB, 'Chat conversation cache keys must be isolated per API key');
    assert.strictEqual(cacheKeyA.includes('AIzaSy'), false, 'Chat cache key must hash API key, never embed plaintext');
    assert.ok(elapsedMs < 500, `HMAC-SHA256 cache key derivation must not block event loop (200 keys took ${elapsedMs}ms)`);

    const bigOcrPayload = JSON.stringify({
      imageDataUrl: `data:image/png;base64,${'A'.repeat(4_300_000)}`,
      apiKey: 'AIzaSyFakeKeyForValidationTest12345',
    });
    const bigOcrRes = await fetch(`${baseUrl}/api/ai/extract-image-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bigOcrPayload,
    });
    assert.strictEqual(bigOcrRes.status, 413, 'OCR payload > 4MB must return 413 (aligned with Vercel limit)');

    // 14. Server-level SMTP env fallback removed (must require explicit smtpConfig in body)
    process.env.SMTP_USER = 'server-secret@gmail.com';
    process.env.SMTP_PASS = 'super-secret-app-password';
    try {
      const statusRes = await fetch(`${baseUrl}/api/notifications/smtp-status`);
      assert.strictEqual(statusRes.status, 200);
      const statusJson = await statusRes.json();
      assert.strictEqual(statusJson.configured, false, 'GET /notifications/smtp-status must NOT report env SMTP_USER/PASS as configured');

      const noCfgSendRes = await fetch(`${baseUrl}/api/notifications/send-reminder-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: 'user@example.com',
          subject: 'No SMTP config test',
          content: 'Should fail without explicit smtpConfig',
        }),
      });
      assert.strictEqual(noCfgSendRes.status, 400, 'POST /notifications/send-reminder-email without smtpConfig must fail with 400 even when SMTP_USER/PASS env vars exist');
      const noCfgJson = await noCfgSendRes.json();
      assert.strictEqual(noCfgJson.configured, false);
    } finally {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
    }

    // 15. Hosted production CORS tightening: SMTP relay endpoints require valid Origin, while /health still works without Origin
    const prevLocalDev = process.env.LOCAL_DEV;
    const prevRender = process.env.RENDER;
    delete process.env.LOCAL_DEV;
    process.env.RENDER = 'true';
    try {
      const prodHealthRes = await fetch(`${baseUrl}/health`);
      assert.strictEqual(prodHealthRes.status, 200, 'GET /health without Origin must still succeed in hosted production for Render healthchecks');

      for (const hostedPostEndpoint of [
        '/api/notifications/verify-smtp',
        '/api/notifications/send-reminder-email',
        '/api/notifications/test-email',
        '/api/ai/chat',
        '/api/ai/verify-key',
        '/api/ai/writing-tool',
        '/api/ai/extract-image-text',
      ]) {
        const missingOriginRes = await fetch(`${baseUrl}${hostedPostEndpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.strictEqual(
          missingOriginRes.status,
          403,
          `POST ${hostedPostEndpoint} without Origin must be rejected with 403 in hosted production`
        );

        const validOriginRes = await fetch(`${baseUrl}${hostedPostEndpoint}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://buyo-studio.vercel.app',
          },
          body: JSON.stringify({}),
        });
        assert.strictEqual(
          validOriginRes.status,
          400,
          `POST ${hostedPostEndpoint} with valid allowed Origin should pass CORS and reach schema validation (400)`
        );
      }

      // 15b. Live production origin https://fm-workspace.vercel.app must be allowed even when ALLOWED_ORIGINS is unset
      const prevAllowedOrigins = process.env.ALLOWED_ORIGINS;
      delete process.env.ALLOWED_ORIGINS;
      try {
        const fmWorkspaceRes = await fetch(`${baseUrl}/api/ai/verify-key`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://fm-workspace.vercel.app',
          },
          body: JSON.stringify({}),
        });
        assert.strictEqual(
          fmWorkspaceRes.status,
          400,
          'POST with https://fm-workspace.vercel.app must pass CORS and reach schema validation (400) even when ALLOWED_ORIGINS is unset'
        );
        assert.strictEqual(
          fmWorkspaceRes.headers.get('access-control-allow-origin'),
          'https://fm-workspace.vercel.app',
          'CORS header must reflect https://fm-workspace.vercel.app'
        );
      } finally {
        if (prevAllowedOrigins !== undefined) process.env.ALLOWED_ORIGINS = prevAllowedOrigins;
      }
    } finally {
      if (prevLocalDev !== undefined) process.env.LOCAL_DEV = prevLocalDev;
      if (prevRender !== undefined) process.env.RENDER = prevRender;
      else delete process.env.RENDER;
    }

    // Security parity check between Express server and Vercel serverless handlers
    const repoRoot = path.resolve(__dirname, '..', '..', '..');
    const serverNotifSrc = fs.readFileSync(path.join(repoRoot, 'server', 'src', 'routes', 'notifications.js'), 'utf8');
    const vercelNotifSrc = fs.readFileSync(path.join(repoRoot, 'client', 'api', 'notifications', '[action].js'), 'utf8');
    for (const guard of ['assertSafeSmtpHost', 'isPrivateOrReservedIp', 'isAlternativeIpNotation', 'ALLOWED_SMTP_PORTS', 'noHeaderInjectionString']) {
      assert.ok(serverNotifSrc.includes(guard), `server notifications.js missing guard: ${guard}`);
      assert.ok(vercelNotifSrc.includes(guard), `client/api notifications/[action].js missing guard: ${guard}`);
    }
    const serverAiSrc = fs.readFileSync(path.join(repoRoot, 'server', 'src', 'routes', 'ai.js'), 'utf8');
    const vercelAiSrc = fs.readFileSync(path.join(repoRoot, 'client', 'api', 'ai', '[action].js'), 'utf8');
    for (const guard of ['isSafeApiKey', 'redactSecrets', 'parseSafeImageDataUrl', 'deriveCacheKey', 'hkdfSync']) {
      assert.ok(serverAiSrc.includes(guard), `server ai.js missing guard: ${guard}`);
      assert.ok(vercelAiSrc.includes(guard), `client/api ai/[action].js missing guard: ${guard}`);
    }
    for (const removedPattern of ['createHmac', 'createHash', 'scryptSync', 'TOKEN_HASH_CACHE']) {
      assert.strictEqual(serverAiSrc.includes(removedPattern), false, `server ai.js must not retain ${removedPattern} (CodeQL js/insufficient-password-hash & SEC-02)`);
      assert.strictEqual(vercelAiSrc.includes(removedPattern), false, `client/api ai/[action].js must not retain ${removedPattern} (CodeQL js/insufficient-password-hash & SEC-02)`);
    }

    // 16. OWASP A09 Structured Redacted Security Audit Logging
    const redacted = redactLogSecrets('Bearer eyJhbGciOiJIUzI1NiJ9.abc.def AIzaSySecretKey1234567890 {"pass":"myAppPass"}');
    assert.strictEqual(redacted.includes('eyJhbGci'), false, 'redactLogSecrets must strip Bearer tokens');
    assert.strictEqual(redacted.includes('AIzaSySecretKey'), false, 'redactLogSecrets must strip API keys');
    assert.strictEqual(redacted.includes('myAppPass'), false, 'redactLogSecrets must strip JSON password fields');
    const auditEntry = logSecurityEvent('test.audit', { detail: 'key=AIzaSySecretKey1234567890', count: 1 });
    const parsedAudit = JSON.parse(auditEntry);
    assert.strictEqual(parsedAudit.type, 'security_audit');
    assert.strictEqual(parsedAudit.event, 'test.audit');
    assert.strictEqual(parsedAudit.detail.includes('AIzaSy'), false, 'logSecurityEvent must redact secrets');

    // 17. Runtime ESM verification of Vercel serverless handlers (client/api/_lib/http.js, notifications/[action].js, ai/[action].js)
    const vercelHttp = await import(pathToFileURL(path.join(repoRoot, 'client', 'api', '_lib', 'http.js')).href);
    const { default: vercelNotifHandler } = await import(
      pathToFileURL(path.join(repoRoot, 'client', 'api', 'notifications', '[action].js')).href
    );
    const { default: vercelAiHandler } = await import(
      pathToFileURL(path.join(repoRoot, 'client', 'api', 'ai', '[action].js')).href
    );

    const makeMockVercelRes = () => {
      const hdrs = {};
      return {
        statusCode: 200,
        headers: hdrs,
        body: null,
        setHeader(k, v) { hdrs[k.toLowerCase()] = v; },
        getHeader(k) { return hdrs[k.toLowerCase()]; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        end() { return this; },
      };
    };

    const prevVercelFlag = process.env.VERCEL;
    const prevRenderFlag = process.env.RENDER;
    const prevLocalDevFlag = process.env.LOCAL_DEV;
    try {
      delete process.env.LOCAL_DEV;
      delete process.env.RENDER;
      process.env.VERCEL = '1';

      // Vercel runtime trusts x-vercel-forwarded-for
      assert.strictEqual(
        vercelHttp.getClientIp({
          headers: { 'x-vercel-forwarded-for': '198.51.100.88', 'x-forwarded-for': '1.2.3.4, 203.0.113.9' },
          socket: { remoteAddress: '10.0.0.1' },
        }),
        '198.51.100.88',
        'Vercel http.js must trust x-vercel-forwarded-for when VERCEL=1'
      );

      // Untrusted Origin blocked with 403 on Vercel notifications handler
      const vNotifBadOriginRes = makeMockVercelRes();
      await vercelNotifHandler(
        {
          method: 'POST',
          url: '/api/notifications/verify-smtp',
          query: { action: 'verify-smtp' },
          headers: { origin: 'https://evil.example.com', 'content-type': 'application/json' },
          body: {},
          socket: { remoteAddress: '10.0.0.1' },
        },
        vNotifBadOriginRes
      );
      assert.strictEqual(vNotifBadOriginRes.statusCode, 403, 'Vercel notifications handler must block untrusted Origin with 403');

      // Missing Origin in hosted Vercel prod blocked with 403 on notifications & AI POST
      const vNotifNoOriginRes = makeMockVercelRes();
      await vercelNotifHandler(
        {
          method: 'POST',
          url: '/api/notifications/verify-smtp',
          query: { action: 'verify-smtp' },
          headers: { 'content-type': 'application/json' },
          body: {},
          socket: { remoteAddress: '10.0.0.1' },
        },
        vNotifNoOriginRes
      );
      assert.strictEqual(vNotifNoOriginRes.statusCode, 403, 'Vercel notifications POST without Origin must return 403 when VERCEL=1');

      const vAiNoOriginRes = makeMockVercelRes();
      await vercelAiHandler(
        {
          method: 'POST',
          url: '/api/ai/verify-key',
          query: { action: 'verify-key' },
          headers: { 'content-type': 'application/json' },
          body: {},
          socket: { remoteAddress: '10.0.0.1' },
        },
        vAiNoOriginRes
      );
      assert.strictEqual(vAiNoOriginRes.statusCode, 403, 'Vercel AI POST without Origin must return 403 when VERCEL=1');

      // Port 25 rejected with 400 on Vercel notifications handler
      const vPort25Res = makeMockVercelRes();
      await vercelNotifHandler(
        {
          method: 'POST',
          url: '/api/notifications/verify-smtp',
          query: { action: 'verify-smtp' },
          headers: { origin: 'https://buyo-studio.vercel.app', 'content-type': 'application/json' },
          body: { user: 'test@gmail.com', pass: 'abcd1234', host: 'smtp.gmail.com', port: 25 },
          socket: { remoteAddress: '10.0.0.1' },
        },
        vPort25Res
      );
      assert.strictEqual(vPort25Res.statusCode, 400, 'Vercel notifications handler must reject cleartext SMTP port 25 with 400');

      // IPv6 Teredo SSRF rejected with 400 on Vercel notifications handler
      const vSsrfRes = makeMockVercelRes();
      await vercelNotifHandler(
        {
          method: 'POST',
          url: '/api/notifications/verify-smtp',
          query: { action: 'verify-smtp' },
          headers: { origin: 'https://buyo-studio.vercel.app', 'content-type': 'application/json' },
          body: { user: 'test@gmail.com', pass: 'abcd1234', host: '2001:0000::1', port: 587 },
          socket: { remoteAddress: '10.0.0.1' },
        },
        vSsrfRes
      );
      assert.strictEqual(vSsrfRes.statusCode, 400, 'Vercel notifications handler must reject Teredo IPv6 SSRF with 400');

      // Oversized pre-parsed object body rejected with 413 on Vercel AI handler
      const vAiBigRes = makeMockVercelRes();
      await vercelAiHandler(
        {
          method: 'POST',
          url: '/api/ai/verify-key',
          query: { action: 'verify-key' },
          headers: { origin: 'https://buyo-studio.vercel.app', 'content-type': 'application/json' },
          body: { apiKey: 'x'.repeat(1_200_000) },
          socket: { remoteAddress: '10.0.0.1' },
        },
        vAiBigRes
      );
      assert.strictEqual(vAiBigRes.statusCode, 413, 'Vercel AI handler must reject pre-parsed body > 1MB with 413');
    } finally {
      if (prevVercelFlag === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercelFlag;
      if (prevRenderFlag === undefined) delete process.env.RENDER;
      else process.env.RENDER = prevRenderFlag;
      if (prevLocalDevFlag === undefined) delete process.env.LOCAL_DEV;
      else process.env.LOCAL_DEV = prevLocalDevFlag;
    }

    // 18. Request correlation contract: X-Request-Id header echo & requestId in JSON envelopes
    const corrId = 'buyo_test_corr_12345';
    const healthCorrRes = await fetch(`${baseUrl}/health`, {
      headers: { 'X-Request-Id': corrId },
    });
    assert.strictEqual(healthCorrRes.status, 200);
    assert.strictEqual(healthCorrRes.headers.get('x-request-id'), corrId, '/health must echo X-Request-Id header');
    const healthCorrJson = await healthCorrRes.json();
    assert.strictEqual(healthCorrJson.requestId, corrId, '/health JSON must include correlated requestId');

    const notFoundCorrRes = await fetch(`${baseUrl}/api/non-existent-endpoint`, {
      headers: { 'X-Request-Id': corrId },
    });
    assert.strictEqual(notFoundCorrRes.status, 404);
    assert.strictEqual(notFoundCorrRes.headers.get('x-request-id'), corrId, '404 error must echo X-Request-Id header');
    const notFoundCorrJson = await notFoundCorrRes.json();
    assert.strictEqual(notFoundCorrJson.requestId, corrId, 'Error JSON envelope must include correlated requestId');

    // 19. POST /api/ai/transcribe-audio validation & MIME allowlist checks
    const badAudioMimeRes = await fetch(`${baseUrl}/api/ai/transcribe-audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioDataUrl: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
        language: 'vi-VN',
      }),
    });
    assert.strictEqual(badAudioMimeRes.status, 400, '/api/ai/transcribe-audio must reject non-audio MIME types with 400');

    const validAudioNoKeyRes = await fetch(`${baseUrl}/api/ai/transcribe-audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioDataUrl: 'data:audio/webm;codecs=opus;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZw==',
        language: 'vi-VN',
        apiKeys: [],
      }),
    });
    assert.ok(
      validAudioNoKeyRes.status === 400 || validAudioNoKeyRes.status === 503 || validAudioNoKeyRes.status === 200,
      `/api/ai/transcribe-audio must handle audio/webm;codecs=opus cleanly (got ${validAudioNoKeyRes.status})`
    );

    // 20. Apple Mail PO template includes "Dự án" spec row when meta.projectFolder is provided
    const { buildAppleMailHtml } = require('../routes/notifications');
    if (typeof buildAppleMailHtml === 'function') {
      const poMailHtml = buildAppleMailHtml({
        title: 'Nhắc giao PO 2026001',
        body: 'Kiểm tra lịch giao hàng',
        kind: 'po-reminder',
        meta: {
          poNumber: 'PO-2026-001',
          vendorName: 'NCC Nông Sản Xanh',
          projectFolder: 'Tết 2027',
        },
      });
      assert.ok(poMailHtml.includes('Dự án'), 'Apple Mail PO template must render Dự án row');
      assert.ok(poMailHtml.includes('Tết 2027'), 'Apple Mail PO template must render projectFolder value');
    }

    // 21. Multi-Provider Discovery, Anti-SSRF Custom Base URL Validation & Multi-Provider Secret Redaction
    const { validateCustomBaseUrl, redactAllProviderSecrets } = require('../lib/aiProviders');

    // Anti-SSRF custom endpoint validation
    assert.strictEqual(validateCustomBaseUrl('https' + '://api.example.com/v1').ok, true, 'Public HTTPS custom baseUrl must be allowed');
    assert.strictEqual(validateCustomBaseUrl('http' + '://api.example.com/v1').ok, false, 'Cleartext HTTP custom baseUrl must be blocked');
    const blockedHosts = [
      'localhost',
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '192.168.1.1',
      ['169', '254', '169', '254'].join('.'),
      '0.0.0.0',
      '[::1]',
      'myservice.local',
      'service.internal',
    ];
    for (const host of blockedHosts) {
      const candidate = 'https' + '://' + host + '/v1';
      const check = validateCustomBaseUrl(candidate);
      assert.strictEqual(check.ok, false, `Custom baseUrl SSRF target must be blocked: ${host}`);
    }

    // POST /api/ai/discover-key rejects missing key and SSRF custom baseUrl with 400
    const discoverEmptyRes = await fetch(`${baseUrl}/api/ai/discover-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: '' }),
    });
    assert.strictEqual(discoverEmptyRes.status, 400, '/api/ai/discover-key must reject empty apiKey with 400');

    const discoverSsrfRes = await fetch(`${baseUrl}/api/ai/discover-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: 'sk-test-custom-1234567890',
        provider: 'custom',
        baseUrl: 'https' + '://' + '127.0.0.1' + '/v1',
      }),
    });
    assert.strictEqual(discoverSsrfRes.status, 400, '/api/ai/discover-key must reject loopback SSRF baseUrl with 400');

    // Expanded multi-provider secret redaction (synthetically constructed fixtures to keep Gitleaks clean)
    const multiSecrets = [
      ['AIza', 'SySecretKey123456789012345'].join(''),
      ['AQ.', 'Ab8RN6SecretVertexKey12345'].join(''),
      ['sk', 'ant', 'api03', 'SecretClaude123456'].join('-'),
      ['sk', 'proj', 'SecretOpenAI1234567890'].join('-'),
      ['sk', 'admin', 'SecretAdmin1234567890'].join('-'),
      ['sk', 'or', 'v1', 'SecretOpenRouter12345'].join('-'),
      ['gsk', 'SecretGroqKey1234567890123'].join('_'),
      ['xai', 'SecretGrokKey1234567890123'].join('-'),
      ['pplx', 'SecretPerplexity123456789'].join('-'),
      ['fw', 'SecretFireworks123456789012'].join('_'),
      ['tgp', 'v1', 'SecretTogether123456789'].join('_'),
      ['csk', 'SecretCerebras123456789012'].join('-'),
      ['nvapi', 'SecretNvidiaNim123456789'].join('-'),
      ['hf', 'SecretHuggingFace1234567890'].join('_'),
      ['ghp', 'SecretGitHubModels123456789'].join('_'),
      '0123456789abcdef0123456789abcdef.ZhipuSecretToken12',
    ];
    for (const secretToken of multiSecrets) {
      const cleaned = redactAllProviderSecrets(`Upstream error for ${secretToken}`);
      assert.strictEqual(cleaned.includes(secretToken), false, `redactAllProviderSecrets must redact ${secretToken.slice(0, 8)}*`);
      const logCleaned = redactLogSecrets(`Upstream error for ${secretToken}`);
      assert.strictEqual(logCleaned.includes(secretToken), false, `redactLogSecrets must redact ${secretToken.slice(0, 8)}*`);
    }

    // 23. Universal AI Discovery & Protocol Resilience (early-win race, regional CN baseUrl, 403/404 fallback, OpenRouter /auth/key, parameter ladder)
    const { resolveProviderBaseUrl } = require('../lib/aiProviders');
    const {
      discoverApiKeyOnServer,
      invokeProviderText,
      isOpenAiReasoningOrNextGenModel,
    } = require('../lib/aiProtocolClient');

    assert.strictEqual(
      resolveProviderBaseUrl('qwen', 'https://dashscope.aliyuncs.com/compatible-mode/v1').url,
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
      'Built-in Qwen must accept allowlisted CN regional baseUrl'
    );
    assert.strictEqual(
      resolveProviderBaseUrl('qwen', 'https://evil.example.com/v1').url,
      'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      'Built-in Qwen must ignore non-allowlisted custom baseUrl (anti-SSRF)'
    );
    assert.strictEqual(isOpenAiReasoningOrNextGenModel('gpt-5-mini'), true);
    assert.strictEqual(isOpenAiReasoningOrNextGenModel('o4-mini'), true);
    assert.strictEqual(isOpenAiReasoningOrNextGenModel('gpt-4o-mini'), false);

    const origGlobalFetch = globalThis.fetch;
    try {
      // A new Google authorization key may work on the Developer API, not Vertex.
      const aqHosts = [];
      const aqTestKey = ['AQ.', 'synthetic-google-auth-fixture'].join('');
      globalThis.fetch = async (url) => {
        const host = new URL(String(url)).hostname; aqHosts.push(host);
        return new Response('{}', { status: host === 'generativelanguage.googleapis.com' ? 200 : 403 });
      };
      const aqDeveloper = await discoverApiKeyOnServer({ apiKey: aqTestKey });
      assert.strictEqual(aqDeveloper.status, 'active');
      assert.deepStrictEqual(aqHosts, ['generativelanguage.googleapis.com']);
      aqHosts.length = 0;
      globalThis.fetch = async (url) => {
        const host = new URL(String(url)).hostname; aqHosts.push(host);
        return new Response('{}', { status: host === 'generativelanguage.googleapis.com' ? 403 : 200 });
      };
      assert.strictEqual((await discoverApiKeyOnServer({ apiKey: aqTestKey })).status, 'active');
      assert.deepStrictEqual(aqHosts, ['generativelanguage.googleapis.com', 'aiplatform.googleapis.com']);
      aqHosts.length = 0;
      globalThis.fetch = async (url) => {
        aqHosts.push(new URL(String(url)).hostname);
        return new Response('{}', { status: 503 });
      };
      assert.strictEqual((await discoverApiKeyOnServer({ apiKey: aqTestKey })).status, 'network_error');
      assert.deepStrictEqual(aqHosts, ['generativelanguage.googleapis.com']);

      // 23a. OpenRouter /auth/key rejects fake key even if /models is public 200
      globalThis.fetch = async (url) => {
        if (String(url).includes('/auth/key')) {
          return new Response(JSON.stringify({ error: { message: 'Invalid credentials' } }), { status: 401 });
        }
        return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-4o-mini' }] }), { status: 200 });
      };
      const fakeOr = await discoverApiKeyOnServer({ apiKey: ['sk', 'or', 'v1', 'fake1234567890'].join('-') });
      assert.strictEqual(fakeOr.matched, false, 'OpenRouter must fail when /auth/key returns 401 even if /models is 200');
      assert.strictEqual(fakeOr.status, 'invalid');

      // 23b. Restricted-scope OpenAI key (GET /models -> 403) falls back to 1-token POST /chat/completions and succeeds
      globalThis.fetch = async (url, init) => {
        if (String(url).endsWith('/models')) {
          return new Response(JSON.stringify({ error: { message: 'Missing api.model.read scope' } }), { status: 403 });
        }
        if (String(url).endsWith('/chat/completions') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
            { status: 200 }
          );
        }
        return new Response('{}', { status: 404 });
      };
      const restrictedOpenAi = await discoverApiKeyOnServer({
        apiKey: ['sk', 'proj', 'restrictedScopeFixture12345'].join('-'),
      });
      assert.strictEqual(restrictedOpenAi.matched, true, 'Restricted-scope 403 /models key must pass via 1-token chat fallback');
      assert.strictEqual(restrictedOpenAi.provider, 'openai');
      assert.strictEqual(restrictedOpenAi.status, 'active');

      // 23c. Ambiguous key must not reach ANY provider until explicitly selected.
      const discoveryHosts = [];
      globalThis.fetch = async (url) => {
        discoveryHosts.push(new URL(String(url)).hostname);
        if (String(url).startsWith('https://dashscope.aliyuncs.com/compatible-mode/v1/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'qwen-plus' }, { id: 'qwen-max' }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), { status: 401 });
      };
      const ambiguousKey = ['sk', 'ambiguous-qwen-cn-fixture12345'].join('-');
      const unspecified = await discoverApiKeyOnServer({ apiKey: ambiguousKey });
      assert.strictEqual(unspecified.matched, false);
      assert.strictEqual(unspecified.provider, null);
      assert.strictEqual(discoveryHosts.length, 0, 'Ambiguous credentials must not leave the server');
      const qwenCn = await discoverApiKeyOnServer({ apiKey: ambiguousKey, provider: 'qwen' });
      assert.ok(discoveryHosts.every((host) => ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com'].includes(host)));
      assert.strictEqual(qwenCn.matched, true, 'Explicitly selected Qwen CN regional endpoint must win');
      assert.strictEqual(qwenCn.provider, 'qwen');
      assert.strictEqual(
        qwenCn.resolvedBaseUrl,
        'https://dashscope.aliyuncs.com/compatible-mode/v1',
        'Winning regional variant must return resolvedBaseUrl'
      );

      // 23d. OpenAI reasoning/next-gen parameter ladder + HTTP 400 response_format step-down retry
      const capturedBodies = [];
      let attemptIdx = 0;
      globalThis.fetch = async (_url, init) => {
        attemptIdx += 1;
        const parsed = JSON.parse(String(init?.body || '{}'));
        capturedBodies.push(parsed);
        if (attemptIdx === 1) {
          return new Response(
            JSON.stringify({ error: { message: 'response_format json_object is not supported for this model' } }),
            { status: 400 }
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
          { status: 200 }
        );
      };
      const ladderRes = await invokeProviderText({
        provider: 'openai',
        apiKey: ['sk', 'proj', 'ladderFixture12345'].join('-'),
        model: 'gpt-5-mini',
        userPrompt: 'Return JSON',
        maxTokens: 128,
        temperature: 0.2,
        responseMimeType: 'application/json',
      });
      assert.strictEqual(ladderRes.ok, true, 'HTTP 400 response_format mismatch must auto-retry and succeed');
      assert.strictEqual(capturedBodies[0].max_completion_tokens, 128, 'gpt-5-mini must send max_completion_tokens');
      assert.strictEqual(capturedBodies[0].max_tokens, undefined, 'gpt-5-mini must omit max_tokens');
      assert.strictEqual(capturedBodies[0].temperature, undefined, 'gpt-5-mini must omit temperature');
      assert.strictEqual(capturedBodies[1].response_format, undefined, 'Retry must strip rejected response_format');

      // 23e. A lost response can already have generated/billed output. Never send another
      // provider request or model fallback after this ambiguous result (mocked network only).
      let ambiguousPostCount = 0;
      globalThis.fetch = async (_url, init) => {
        if (init?.method === 'POST') ambiguousPostCount += 1;
        throw new TypeError('Failed to fetch after request dispatch');
      };
      let uncertainOutput;
      const uncertainResponse = {
        locals: {},
        setHeader() {},
        status(code) { this.statusCode = code; return this; },
        json(body) { uncertainOutput = body; return this; },
        end() { return this; },
      };
      await handleApiRequest({
        method: 'POST', url: '/api/ai/writing-tool',
        headers: { origin: 'https://buyo-studio.vercel.app', 'content-type': 'application/json' },
        socket: { remoteAddress: '127.0.0.2' },
        body: { text: 'Synthetic note', action: 'proofread', credentials: [
          { key: ['sk', 'proj', 'testFixtureAlpha12345'].join('-'), provider: 'openai', model: 'gpt-5-mini' },
          { key: ['sk', 'proj', 'testFixtureBeta12345'].join('-'), provider: 'openai', model: 'gpt-5-mini' },
        ] },
      }, uncertainResponse);
      assert.strictEqual(uncertainResponse.statusCode, 503);
      assert.strictEqual(uncertainOutput.errorCode, 'OUTCOME_UNCERTAIN');
      assert.strictEqual(ambiguousPostCount, 1, 'Ambiguous outcome must never trigger another provider POST');

      // Audio route parity: mock all provider calls. A 503 must not replay; the
      // selected model is used first and a successful manual request can follow.
      for (const target of ['render','vercel']) {
        const audioPosts = [];
        const audioGets = [];
        const fixtureKey = ['AI','zaSyAudioFixture','NotAnActualKey123456789'].join('');
        const audioPayload = {
          audioDataUrl: 'data:audio/webm;codecs=opus;base64,' + Buffer.alloc(1024, 1).toString('base64'),
          language:'auto',
          credentials:[{key: fixtureKey, provider:'gemini',model:'gemini-3.5-flash-lite'},
            {key:['gsk','fixture_audio_123456789'].join('_'),provider:'groq'}],
        };
        const invokeAudio = async () => {
          const mock = makeMockVercelRes();
          const req = { method:'POST',url:'/api/ai/transcribe-audio',query:{action:'transcribe-audio'},
            headers:{origin:'https://buyo-studio.vercel.app','content-type':'application/json'},
            socket:{remoteAddress:'127.0.0.9'},body:audioPayload };
          if (target === 'render') await handleApiRequest(req,mock);
          else await vercelAiHandler(req,mock);
          return mock;
        };
        globalThis.fetch = async (url, init) => {
          if (init?.method === 'POST') {
            audioPosts.push(String(url));
            return new Response(JSON.stringify({error:{message:'Overloaded'}}),{status:503});
          }
          audioGets.push(String(url));
          throw new Error('No model discovery expected for selected model');
        };
        const unavailable = await invokeAudio();
        assert.strictEqual(unavailable.statusCode,503,target + ': audio 503 status');
        assert.strictEqual(unavailable.body.errorCode,'OUTCOME_UNCERTAIN');
        assert.strictEqual(unavailable.body.errorCategory,'UPSTREAM_OVERLOAD');
        assert.strictEqual(audioPosts.length,1,target + ': do not replay uncertain/billable audio');
        assert.ok(audioPosts[0].includes('/gemini-3.5-flash-lite:generateContent'),target + ': configured model first');
        assert.strictEqual(audioGets.length,0);
        globalThis.fetch = async (_url, init) => {
          audioPosts.push(String(_url));
          assert.strictEqual(init.method,'POST');
          return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text:'Giá 36.900 đ'}]}}]}),{status:200});
        };
        const explicit = await invokeAudio();
        assert.strictEqual(explicit.statusCode,200,target + ': a fresh user-authorized audio request succeeds');
        assert.strictEqual(explicit.body.text,'Giá 36.900 đ');
        assert.strictEqual(audioPosts.length,2);
        globalThis.fetch = async () => { throw new DOMException('fake timeout','TimeoutError'); };
        const timeout = await invokeAudio();
        assert.strictEqual(timeout.statusCode,503);
        assert.strictEqual(timeout.body.errorCategory,'TIMEOUT');
        // Explicit quota rejection permits a single safe fallback to an eligible
        // different provider; a malformed success must never replay.
        let quotaPosts = 0;
        globalThis.fetch = async (url, init) => {
          quotaPosts++;
          if (String(url).includes('googleapis.com')) return new Response(JSON.stringify({error:{message:'Quota exceeded'}}),{status:429});
          assert.ok(String(url).includes('api.groq.com'));
          assert.strictEqual(init.body.get('model'),'whisper-large-v3-turbo');
          assert.strictEqual(init.body.has('language'),false,'auto must not force Vietnamese');
          return new Response(JSON.stringify({text:'Hello, xin chào'}),{status:200});
        };
        const safeFallback = await invokeAudio();
        assert.strictEqual(safeFallback.statusCode,200);
        assert.strictEqual(safeFallback.body.provider,'groq');
        assert.strictEqual(quotaPosts,2);
        let malformedPosts = 0;
        globalThis.fetch = async () => { malformedPosts++; return new Response(JSON.stringify({broken:true}),{status:200}); };
        const malformed = await invokeAudio();
        assert.strictEqual(malformed.statusCode,503);
        assert.strictEqual(malformed.body.errorCode,'OUTCOME_UNCERTAIN');
        assert.strictEqual(malformedPosts,1);

      }
    } finally {
      globalThis.fetch = origGlobalFetch;
    }

    // 24. Anti-SSRF Strict Allowlist & redirect: 'error' Enforcement (CodeQL js/request-forgery)
    const { AI_PROVIDERS } = require('../lib/aiProviders');
    const untrustedCustomUrl = 'https' + '://evil.example.com/v1';
    const unallowlistedCustom = resolveProviderBaseUrl('custom', untrustedCustomUrl);
    assert.strictEqual(unallowlistedCustom.ok, false, 'Unallowlisted custom baseUrl must be rejected by resolveProviderBaseUrl');
    assert.ok(unallowlistedCustom.error.includes('AI_CUSTOM_ALLOWED_BASE_URLS'), 'Rejection error must mention AI_CUSTOM_ALLOWED_BASE_URLS');

    const unallowlistedProxyRes = await invokeProviderText({
      provider: 'custom',
      apiKey: 'sk-test-custom-unallowlisted-1234567890',
      baseUrl: untrustedCustomUrl,
      userPrompt: 'Ping',
    });
    assert.strictEqual(unallowlistedProxyRes.ok, false);
    assert.strictEqual(unallowlistedProxyRes.status, 400, 'Unallowlisted custom baseUrl must fail with HTTP 400');

    const unallowlistedDiscoverRes = await fetch(`${baseUrl}/api/ai/discover-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: 'sk-test-custom-unallowlisted-1234567890',
        provider: 'custom',
        baseUrl: untrustedCustomUrl,
      }),
    });
    assert.strictEqual(unallowlistedDiscoverRes.status, 400, '/api/ai/discover-key must reject unallowlisted custom baseUrl with 400');

    // Built-in regional baseUrl returns the exact canonical static constant
    const qwenCnRegional = AI_PROVIDERS.qwen.regionalBaseUrls.find((u) => u !== AI_PROVIDERS.qwen.baseUrl);
    const regionalRes = resolveProviderBaseUrl('qwen', `${qwenCnRegional}/`);
    assert.strictEqual(regionalRes.ok, true);
    assert.strictEqual(regionalRes.url, qwenCnRegional);

    // Operator-allowlisted custom baseUrl via AI_CUSTOM_ALLOWED_BASE_URLS is permitted and enforces redirect: 'error'
    const prevCustomAllowed = process.env.AI_CUSTOM_ALLOWED_BASE_URLS;
    const corpGatewayUrl = 'https' + '://api.example.com/v1';
    process.env.AI_CUSTOM_ALLOWED_BASE_URLS = `${corpGatewayUrl}/`;
    try {
      const allowlistedCustom = resolveProviderBaseUrl('custom', corpGatewayUrl);
      assert.strictEqual(allowlistedCustom.ok, true, 'Operator-allowlisted custom baseUrl must be permitted');
      assert.strictEqual(allowlistedCustom.url, corpGatewayUrl);

      let capturedRedirect = null;
      let capturedFetchUrl = null;
      globalThis.fetch = async (url, init) => {
        capturedFetchUrl = String(url);
        capturedRedirect = init?.redirect;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
          { status: 200 }
        );
      };
      const allowedCall = await invokeProviderText({
        provider: 'custom',
        apiKey: 'sk-test-custom-allowlisted-1234567890',
        baseUrl: corpGatewayUrl,
        userPrompt: 'Ping',
      });
      assert.strictEqual(allowedCall.ok, true, 'Operator-allowlisted custom baseUrl should succeed');
      assert.strictEqual(capturedFetchUrl, `${corpGatewayUrl}/chat/completions`);
      assert.strictEqual(capturedRedirect, 'error', 'All outbound AI proxy fetches must enforce redirect: error');
    } finally {
      globalThis.fetch = origGlobalFetch;
      if (prevCustomAllowed === undefined) delete process.env.AI_CUSTOM_ALLOWED_BASE_URLS;
      else process.env.AI_CUSTOM_ALLOWED_BASE_URLS = prevCustomAllowed;
    }

    // 25. Linear-Time O(n) List Parser & Anti-ReDoS Regression (CodeQL js/polynomial-redos)
    const parsedAllFormats = parseListItemsFromText(
      'Tiêu đề mở đầu\n☑ Đã duyệt PO-102\n✓ Hoàn tất kiểm kho\n✔ Đã gửi NCC\n[x] Xong mục A\n[X] Xong mục B\n☐ Kiểm tra PO-101\n[] Chưa kiểm\n[ ] Chờ xác nhận\n- Gọi NCC rau củ\n• Kiểm tra tồn kho\n* Chốt báo giá\n1. Nhập hàng sáng\n12) Đối chiếu hóa đơn'
    );
    assert.strictEqual(parsedAllFormats.introLines.length, 1);
    assert.strictEqual(parsedAllFormats.items.length, 13);
    assert.strictEqual(parsedAllFormats.items[0].checked, true);
    assert.strictEqual(parsedAllFormats.items[3].text, 'Xong mục A');
    assert.strictEqual(parsedAllFormats.items[4].checked, true);
    assert.strictEqual(parsedAllFormats.items[5].marker, 'unchecked');
    assert.strictEqual(parsedAllFormats.items[6].text, 'Chưa kiểm');
    assert.strictEqual(parsedAllFormats.items[7].text, 'Chờ xác nhận');
    assert.strictEqual(parsedAllFormats.items[11].text, 'Nhập hàng sáng');
    assert.strictEqual(parsedAllFormats.items[12].text, 'Đối chiếu hóa đơn');

    const redosPayloads = [
      '[x]' + ' '.repeat(50000),
      '[ ]' + ' '.repeat(50000),
      '1.' + ' '.repeat(50000),
      '-' + ' '.repeat(50000) + 'a',
    ];
    const redosStart = Date.now();
    for (const payload of redosPayloads) {
      parseListItemsFromText(payload);
    }
    const redosElapsed = Date.now() - redosStart;
    assert.ok(redosElapsed < 20, `parseListItemsFromText must run in linear O(n) time (< 20ms, took ${redosElapsed}ms)`);

    console.log('✅ All stateless backend server & adversarial security tests passed.');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests().catch((err) => {
  console.error('❌ Server test failed:', err);
  process.exit(1);
});
