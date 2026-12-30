const dns = require('dns').promises;
const net = require('net');
const nodemailer = require('nodemailer');
const { z } = require('zod');
const {
  sendError,
  parseZodError,
  escapeHtml,
  containsHeaderInjection,
  sanitizeHeaderValue,
  checkRateLimit,
  requireAllowedOriginInHosted,
  getClientIp,
  logSecurityEvent,
} = require('../lib/http');

const ALLOWED_SMTP_PORTS = new Set([465, 587, 2525]);

const noHeaderInjectionString = (maxLen, label) =>
  z
    .string()
    .max(maxLen)
    .refine(
      (val) => !containsHeaderInjection(val),
      `${label} chứa ký tự điều khiển dòng không hợp lệ`
    );

const smtpPortSchema = z.coerce
  .number()
  .int()
  .refine((p) => ALLOWED_SMTP_PORTS.has(p), 'Cổng SMTP không được hỗ trợ (chỉ chấp nhận 465, 587, 2525)');

const smtpHostSchema = z
  .string()
  .trim()
  .max(254)
  .refine(
    (h) => !h || (/^[a-zA-Z0-9.-]+$/.test(h) && !h.includes('..') && !h.startsWith('-') && !h.endsWith('-')),
    'Tên máy chủ SMTP chứa ký tự không hợp lệ'
  );

const verifySmtpSchema = z.object({
  user: noHeaderInjectionString(254, 'Email SMTP').pipe(z.string().trim().email('Email SMTP không hợp lệ')),
  pass: z.string().min(1, 'Vui lòng cung cấp Mật khẩu ứng dụng (Google App Password).').max(200),
  host: smtpHostSchema.optional(),
  port: smtpPortSchema.optional(),
  senderName: noHeaderInjectionString(150, 'Tên người gửi').transform((s) => s.trim()).optional(),
});

const CANONICAL_MAIL_TYPES = [
  'overdue',
  'due_soon',
  'digest',
  'note',
  'po_alert',
  'security_backup',
  'test_smtp',
];

const MAIL_TYPE_ALIASES = {
  overdue: 'overdue',
  overdue_urgent: 'overdue',
  due_soon: 'due_soon',
  due_soon_today: 'due_soon',
  task_reminder: 'due_soon',
  digest: 'digest',
  summary_digest: 'digest',
  note: 'note',
  note_reminder: 'note',
  po_alert: 'po_alert',
  'po-reminder': 'po_alert',
  security_backup: 'security_backup',
  test_smtp: 'test_smtp',
  smtp_test: 'test_smtp',
};

const ALLOWED_MAIL_TYPES = Object.keys(MAIL_TYPE_ALIASES);

const sendEmailSchema = z.object({
  to: noHeaderInjectionString(254, 'Email người nhận').pipe(z.string().trim().email('Địa chỉ email người nhận không hợp lệ')),
  subject: noHeaderInjectionString(500, 'Tiêu đề email').transform((s) => s.trim()).optional(),
  content: z.string().max(50000).optional(),
  noteTitle: z.string().max(500).optional(),
  taskText: z.string().max(5000).optional(),
  dueAt: z.string().max(100).nullish(),
  mailType: z.enum(ALLOWED_MAIL_TYPES).optional(),
  meta: z
    .object({
      category: z.string().max(120).optional(),
      projectFolder: z.string().max(120).optional(),
      itemCount: z.coerce.number().int().min(0).max(9999).optional(),
      completedCount: z.coerce.number().int().min(0).max(9999).optional(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
      poNumber: z.string().max(120).optional(),
      vendorName: z.string().max(200).optional(),
      storeName: z.string().max(200).optional(),
      poStatus: z.string().max(120).optional(),
      backupType: z.string().max(120).optional(),
      backupFile: z.string().max(200).optional(),
      encryption: z.string().max(120).optional(),
      verificationStatus: z.string().max(120).optional(),
      latencyMs: z.coerce.number().int().min(0).max(600000).optional(),
      actionUrl: z.string().max(500).optional(),
    })
    .optional(),
  smtpConfig: z
    .object({
      user: noHeaderInjectionString(254, 'Email SMTP').pipe(z.string().trim().email()),
      pass: z.string().min(1).max(200),
      host: smtpHostSchema.optional(),
      port: smtpPortSchema.optional(),
      senderName: noHeaderInjectionString(150, 'Tên người gửi').transform((s) => s.trim()).optional(),
    })
    .optional(),
});

function isPrivateOrReservedIPv4Octets(a, b, c, d) {
  if (
    !Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(c) || !Number.isInteger(d) ||
    a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255
  ) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8 (This network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (Loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (Link-local / Cloud Metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF Protocol)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 Relay)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (Benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 Multicast & 240.0.0.0/4 Reserved & Broadcast
  return false;
}

function expandIPv6(ip) {
  const withoutZone = ip.split('%')[0].toLowerCase();
  if (!withoutZone || !withoutZone.includes(':')) return null;

  // Handle embedded IPv4 suffix (e.g., ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1)
  let working = withoutZone;
  const lastColon = working.lastIndexOf(':');
  const tail = working.slice(lastColon + 1);
  if (tail.includes('.')) {
    if (!net.isIPv4(tail)) return null;
    const octets = tail.split('.').map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${high}:${low}`;
  }

  const doubleColonParts = working.split('::');
  if (doubleColonParts.length > 2) return null;

  const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
  const right = doubleColonParts.length === 2 && doubleColonParts[1] ? doubleColonParts[1].split(':') : [];

  let groups;
  if (doubleColonParts.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  const nums = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

function stripTrailingDots(value) {
  let s = String(value || '').trim().toLowerCase();
  while (s.endsWith('.')) {
    s = s.slice(0, -1);
  }
  return s;
}

function isAlternativeIpNotation(host) {
  const clean = stripTrailingDots(host);
  if (!clean) return false;
  // Pure decimal or hex integer IP (e.g., 2130706433, 0x7f000001, 017700000001)
  if (/^(0x[0-9a-f]+|\d+)$/.test(clean)) return true;
  // Dotted numeric notation with octal, hex, or shorthand (< 4 parts) e.g., 0177.0.0.1, 127.1, 0x7f.1
  const parts = clean.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(0x[0-9a-f]+|\d+)$/.test(p))) {
    // Standard dotted-decimal IPv4 (4 parts, no leading zeros like 0177) is NOT an alternative notation
    const isStandardDecimalIPv4 =
      parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
    if (!isStandardDecimalIPv4) return true;
  }
  return false;
}

function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const cleaned = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');

  if (net.isIPv4(cleaned)) {
    const [a, b, c, d] = cleaned.split('.').map(Number);
    return isPrivateOrReservedIPv4Octets(a, b, c, d);
  }

  const withoutZone = cleaned.split('%')[0];
  if (net.isIPv6(withoutZone)) {
    const g = expandIPv6(withoutZone);
    if (!g) return true;

    const allZeroFirst5 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
    // Unspecified ::
    if (allZeroFirst5 && g[5] === 0 && g[6] === 0 && g[7] === 0) return true;
    // Loopback ::1
    if (allZeroFirst5 && g[5] === 0 && g[6] === 0 && g[7] === 1) return true;
    // IPv4-mapped ::ffff:0:0/96 (catches ::ffff:127.0.0.1, 0:0:0:0:0:ffff:7f00:0001, etc.)
    if (allZeroFirst5 && g[5] === 0xffff) {
      return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    // IPv4-compatible ::/96 (deprecated, e.g., ::127.0.0.1)
    if (allZeroFirst5 && g[5] === 0) {
      return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    // NAT64 well-known prefix 64:ff9b::/96 & local-use 64:ff9b:1::/48
    if (g[0] === 0x0064 && g[1] === 0xff9b) {
      if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
        return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
      }
      if (g[2] === 0x0001) return true;
    }
    // 6to4 2002::/16 - check embedded IPv4
    if (g[0] === 0x2002) {
      if (isPrivateOrReservedIPv4Octets(g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff)) {
        return true;
      }
    }
    // Unique Local fc00::/7
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    // Link-Local fe80::/10 & deprecated Site-Local fec0::/10
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
    // Multicast ff00::/8
    if ((g[0] & 0xff00) === 0xff00) return true;
    // Discard-Only 100::/64
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
    // IPv4-translated SIIT ::ffff:0:0:0/96 (RFC 2765)
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) return true;
    // Teredo 2001:0000::/32
    if (g[0] === 0x2001 && g[1] === 0x0000) return true;
    // Benchmarking 2001:0002::/48
    if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0) return true;
    // ORCHID / ORCHIDv2 2001:10::/28 & 2001:20::/28
    if (g[0] === 0x2001 && ((g[1] & 0xfff0) === 0x0010 || (g[1] & 0xfff0) === 0x0020)) return true;
    // Documentation 2001:db8::/32 & RFC 9637 3fff::/20
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
    if (g[0] === 0x3fff && (g[1] & 0xf000) === 0x0000) return true;
    return false;
  }

  return true;
}

async function assertSafeSmtpHost(host) {
  const normalized = stripTrailingDots(host);
  if (
    !normalized ||
    normalized === 'localhost' ||
    normalized === 'metadata' ||
    normalized === 'instance-data' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized.endsWith('.arpa')
  ) {
    return { safe: false, reason: 'Máy chủ SMTP không hợp lệ hoặc thuộc mạng nội bộ.' };
  }

  if (isAlternativeIpNotation(normalized)) {
    return { safe: false, reason: 'Không cho phép định dạng địa chỉ IP rút gọn/bát phân/thập lục phân.' };
  }

  if (net.isIP(normalized)) {
    if (isPrivateOrReservedIp(normalized)) {
      return { safe: false, reason: 'Không cho phép kết nối tới địa chỉ IP nội bộ.' };
    }
    return { safe: true, resolvedAddress: normalized, host: normalized };
  }

  try {
    const records = await dns.lookup(normalized, { all: true });
    if (!Array.isArray(records) || records.length === 0) {
      return { safe: false, reason: 'Không thể phân giải tên miền máy chủ SMTP.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { safe: false, reason: 'Máy chủ SMTP trỏ tới địa chỉ mạng nội bộ không được phép.' };
      }
    }
    // Prefer IPv4 address because some hosted environments (e.g., Render Free) lack outbound IPv6 routing
    const preferredRecord = records.find((rec) => rec.family === 4) || records[0];
    return { safe: true, resolvedAddress: preferredRecord.address, host: normalized };
  } catch (_) {
    return { safe: false, reason: 'Không thể phân giải tên miền máy chủ SMTP.' };
  }
}

function buildTransporter(host, port, secure, user, pass, timeoutMs = 10000, resolvedAddress) {
  return nodemailer.createTransport({
    host: resolvedAddress || host,
    port,
    secure,
    requireTLS: !secure,
    disableFileAccess: true,
    disableUrlAccess: true,
    auth: { user, pass },
    tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 9000),
    socketTimeout: timeoutMs + 2000,
  });
}

// A failed final DATA acknowledgement may mean the SMTP server accepted the
// message. Only change ports after a confirmed pre-delivery connection failure.
function isSafeSmtpPortFallback(err) {
  const command = String(err?.command || '').toUpperCase();
  const code = String(err?.code || '').toUpperCase();
  const timeoutType = String(err?.timeoutType || '').toUpperCase();
  if (['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT'].includes(timeoutType)) return true;
  return ['CONN', 'EHLO', 'HELO', 'STARTTLS'].includes(command) &&
    ['ECONNECTION', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ESOCKET', 'EDNS', 'ETLS'].includes(code);
}

function isSmtpDeliveryUncertain(err) {
  if (!err || isSmtpAuthError(err) || isSafeSmtpPortFallback(err)) return false;
  const code = String(err.code || '').toUpperCase();
  if (code === 'EENVELOPE' || (Number(err.responseCode) >= 400 && Number(err.responseCode) <= 599)) return false;
  return true;
}

function isSmtpAuthError(err) {
  const errMsg = String(err?.message || '');
  const code = String(err?.code || '');
  return (
    code === 'EAUTH' ||
    errMsg.includes('Invalid login') ||
    errMsg.includes('535') ||
    errMsg.includes('Username and Password not accepted') ||
    errMsg.includes('Application-specific password required')
  );
}

function getSmtpPortCandidates(primaryPort) {
  if (primaryPort === 465) return [465, 587];
  if (primaryPort === 587) return [587, 465];
  return [primaryPort, 465];
}

async function verifySmtpConnection(host, primaryPort, user, pass, resolvedAddress) {
  let lastErr = null;
  const ports = getSmtpPortCandidates(primaryPort);
  for (let i = 0; i < ports.length; i += 1) {
    const p = ports[i];
    // 10s for primary port, 9s for fallback so total stays safely under 30s server.requestTimeout
    const timeoutMs = i === 0 ? 10000 : 9000;
    const t = buildTransporter(host, p, p === 465, user, pass, timeoutMs, resolvedAddress);
    try {
      await t.verify();
      return { ok: true, port: p };
    } catch (err) {
      lastErr = err;
      if (isSmtpAuthError(err)) {
        break;
      }
    } finally {
      try {
        t.close();
      } catch (_) {}
    }
  }
  return { ok: false, error: lastErr };
}

function formatEditorialDate(date = new Date()) {
  try {
    if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      const [year, month, day] = date.trim().split('-');
      const formatted = `${day}/${month}/${year}`;
      return { shortHeader: formatted, fullDate: formatted };
    }
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) throw new Error('Invalid date');
    const parts = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    return {
      shortHeader: `${get('hour')}:${get('minute')} · ${get('day')}/${get('month')}/${get('year')}`,
      fullDate: `${get('hour')}:${get('minute')}, ${get('day')}/${get('month')}/${get('year')}`,
    };
  } catch (_) {
    const iso = new Date().toISOString().slice(0, 16).replace('T', ' ');
    return { shortHeader: iso, fullDate: iso };
  }
}

function parseDueDateObj(dueAt) {
  if (!dueAt) return null;
  const trimmed = String(dueAt).trim();
  if (!trimmed) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T23:59:59+07:00`)
    : new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

function getGmt7DateKey(date) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch (_) {
    return date.toISOString().slice(0, 10);
  }
}

function getGmt7TimeHM(date) {
  try {
    const parts = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    return `${get('hour')}:${get('minute')}`;
  } catch (_) {
    return date.toISOString().slice(11, 16);
  }
}

const MAX_PARSE_TEXT_LEN = 20000;

function isWhitespaceChar(ch) {
  return Boolean(ch) && /\s/.test(ch);
}

function extractAfterWhitespace(line, prefixLen) {
  if (line.length <= prefixLen || !isWhitespaceChar(line[prefixLen])) return null;
  const rest = line.slice(prefixLen).trim();
  return rest || null;
}

function matchCheckedLine(line) {
  if (line.startsWith('☑') || line.startsWith('✓') || line.startsWith('✔')) {
    return extractAfterWhitespace(line, 1);
  }
  if (line.startsWith('[x]') || line.startsWith('[X]')) {
    return extractAfterWhitespace(line, 3);
  }
  return null;
}

function matchUncheckedLine(line) {
  if (line.startsWith('☐')) {
    return extractAfterWhitespace(line, 1);
  }
  if (line.startsWith('[]')) {
    return extractAfterWhitespace(line, 2);
  }
  if (line.length >= 4 && line[0] === '[' && isWhitespaceChar(line[1]) && line[2] === ']') {
    return extractAfterWhitespace(line, 3);
  }
  return null;
}

function matchBulletOrNumberedLine(line) {
  if (line.startsWith('-') || line.startsWith('•') || line.startsWith('*')) {
    return extractAfterWhitespace(line, 1);
  }
  let idx = 0;
  while (idx < line.length && idx < 3) {
    const code = line.charCodeAt(idx);
    if (code < 48 || code > 57) break;
    idx += 1;
  }
  if (idx >= 1 && idx <= 3 && idx < line.length && (line[idx] === '.' || line[idx] === ')')) {
    return extractAfterWhitespace(line, idx + 1);
  }
  return null;
}

function parseListItemsFromText(rawText) {
  const normalized = String(rawText || '').slice(0, MAX_PARSE_TEXT_LEN).trim();
  if (!normalized) return { introLines: [], items: [] };
  const lines = normalized
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const introLines = [];
  const items = [];
  for (const line of lines) {
    const checkedText = matchCheckedLine(line);
    if (checkedText !== null) {
      items.push({ text: checkedText, checked: true, marker: 'checked' });
      continue;
    }
    const uncheckedText = matchUncheckedLine(line);
    if (uncheckedText !== null) {
      items.push({ text: uncheckedText, checked: false, marker: 'unchecked' });
      continue;
    }
    const bulletText = matchBulletOrNumberedLine(line);
    if (bulletText !== null) {
      items.push({ text: bulletText, checked: false, marker: 'bullet' });
      continue;
    }
    if (items.length === 0) {
      introLines.push(line);
    } else {
      items.push({ text: line, checked: false, marker: 'bullet' });
    }
  }
  return { introLines, items };
}

function formatRelativeDueBadge(dueAt, nowMs = Date.now()) {
  const dueDateObj = parseDueDateObj(dueAt);
  if (!dueDateObj) return null;
  const diffMs = dueDateObj.getTime() - nowMs;
  const absMinutes = Math.max(1, Math.round(Math.abs(diffMs) / 60000));
  const absHours = Math.round(absMinutes / 60);
  const absDays = Math.round(absMinutes / 1440);

  if (diffMs < 0) {
    if (absMinutes < 60) return { state: 'overdue', label: `Quá hạn ${absMinutes} phút` };
    if (absMinutes < 1440) return { state: 'overdue', label: `Quá hạn ${absHours} giờ` };
    return { state: 'overdue', label: `Quá hạn ${absDays} ngày` };
  }

  const isSameGmt7Day = getGmt7DateKey(dueDateObj) === getGmt7DateKey(new Date(nowMs));
  if (absMinutes < 60) {
    return { state: 'due_soon', label: `Còn ${absMinutes} phút` };
  }
  if (isSameGmt7Day) {
    return { state: 'due_soon', label: `Hôm nay lúc ${getGmt7TimeHM(dueDateObj)}` };
  }
  if (diffMs <= 24 * 60 * 60 * 1000) {
    return { state: 'due_soon', label: `Còn ${absHours} giờ` };
  }
  return { state: 'upcoming', label: `Còn ${absDays} ngày` };
}

const ALLOWED_ACTION_HOSTS = new Set(['buyo-studio.vercel.app', 'fm-workspace.vercel.app']);
const DEFAULT_WORKSPACE_URL = 'https://buyo-studio.vercel.app';

function escapeAttr(value) {
  return escapeHtml(String(value ?? '').replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ').trim());
}

function sanitizeActionUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return DEFAULT_WORKSPACE_URL;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return DEFAULT_WORKSPACE_URL;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !ALLOWED_ACTION_HOSTS.has(parsed.hostname.toLowerCase())) {
      return DEFAULT_WORKSPACE_URL;
    }
    return parsed.toString();
  } catch (_) {
    return DEFAULT_WORKSPACE_URL;
  }
}

function extractPoNumber(text) {
  const sample = String(text || '').slice(0, 500);
  const match = sample.match(/\bPO[-_# ]?\d{2,12}(?:[-_]\d{1,6})?\b/i);
  return match ? match[0].toUpperCase().replace(/\s+/g, '-') : '';
}

function resolveMailType({ mailType, content, noteTitle, taskText, dueAt, subject, meta, nowMs = Date.now() }) {
  if (mailType && Object.prototype.hasOwnProperty.call(MAIL_TYPE_ALIASES, mailType)) {
    const mapped = MAIL_TYPE_ALIASES[mailType];
    if (mailType === 'task_reminder') {
      const rel = formatRelativeDueBadge(dueAt, nowMs);
      if (rel?.state === 'overdue') return 'overdue';
    }
    return mapped;
  }

  const heading = `${subject || ''} ${noteTitle || ''}`.slice(0, 600);
  const combined = `${heading} ${String(content || '').slice(0, 1200)}`;
  const hasTask = Boolean(taskText && String(taskText).trim());

  const isTestEmail =
    !hasTask &&
    /(?:kiểm tra\s*(?:kết nối|smtp|email|mail)|kết nối[^\n]{0,40}smtp|smtp[^\n]{0,40}sẵn sàng|gửi mail tự động đã sẵn sàng|\btest\s*(?:smtp|email|mail|kết nối)\b|\bsmtp\s*test\b)/i.test(
      combined
    );
  if (isTestEmail) return 'test_smtp';

  const isSecurityBackup =
    !hasTask &&
    (Boolean(meta?.backupType || meta?.backupFile || meta?.encryption || meta?.verificationStatus) ||
      /(?:sao lưu|khôi phục|bảo mật|mã hóa|aes-256|bản sao lưu|\bbackup\b|\brestore\b|\bsecurity\b|\bvault\b)/i.test(
        heading
      ));
  if (isSecurityBackup) return 'security_backup';

  const isDigestHeading = /(?:tổng hợp|báo cáo nhanh|danh sách|digest|summary)/i.test(heading);
  const { items } = parseListItemsFromText(content);

  const hasPoMeta = Boolean(meta?.poNumber || meta?.vendorName || meta?.storeName || meta?.poStatus);
  const isPoHeading =
    !isDigestHeading &&
    (/\bPO[-_# ]?\d{2,12}\b/i.test(heading) ||
      /(?:cảnh báo po|đơn hàng po|phiếu đặt hàng|đơn đặt hàng|nhà cung cấp)/i.test(heading));
  if (hasPoMeta || isPoHeading) return 'po_alert';

  const rel = formatRelativeDueBadge(dueAt, nowMs);
  if (rel?.state === 'overdue') return 'overdue';
  if (rel?.state === 'due_soon') return 'due_soon';

  if (!hasTask && (items.length >= 2 || (isDigestHeading && items.length >= 1))) {
    return 'digest';
  }

  if (hasTask) return 'due_soon';
  return 'note';
}

function formatAppleBodyParagraphs(rawText, fontStack) {
  const normalized = String(rawText || '').trim();
  if (!normalized) return '';
  const blocks = normalized
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (blocks.length === 0) return '';
  return blocks
    .map((line, idx) => {
      const isGreeting = idx === 0 && /^(chào|kính chào|xin chào|thân gửi)/i.test(line) && line.length <= 60;
      const isLast = idx === blocks.length - 1;
      const mb = isLast ? '0' : isGreeting ? '10px' : '14px';
      const weight = isGreeting ? '500' : '400';
      const color = '#1D1D1F';
      const cls = isGreeting ? 'fm-primary' : 'fm-body-text';
      return `<p class="${cls}" style="margin:0 0 ${mb} 0;font-family:${fontStack};font-size:15px;font-weight:${weight};line-height:24px;letter-spacing:-0.01em;color:${color};">${escapeHtml(line)}</p>`;
    })
    .join('\n');
}

function buildScannableListPanel(items, fontText, accentHex, accentClass = 'fm-accent-indigo') {
  if (!Array.isArray(items) || items.length === 0) return '';
  const visibleItems = items.slice(0, 30);
  const rows = visibleItems
    .map((item, idx) => {
      const isLast = idx === visibleItems.length - 1;
      const sepStyle = isLast ? '' : 'border-bottom:1px solid #E5E5EA;';
      const sepClass = isLast ? '' : 'fm-sep';
      const glyph = item.marker === 'checked' ? '&#10003;' : item.marker === 'unchecked' ? '&#9744;' : '&bull;';
      const glyphColor = item.marker === 'checked' ? '#1D8348' : accentHex;
      const glyphCls = item.marker === 'checked' ? 'fm-accent-green' : accentClass;
      const statusPill =
        item.marker === 'checked'
          ? `<span class="fm-pill-green fm-accent-green" style="display:inline-block;padding:2px 8px;border-radius:980px;background-color:#EBF8F0;font-family:${fontText};font-size:11px;font-weight:600;line-height:15px;color:#1D8348;white-space:nowrap;">Xong</span>`
          : item.marker === 'unchecked'
            ? `<span class="fm-pill-indigo fm-accent-indigo" style="display:inline-block;padding:2px 8px;border-radius:980px;background-color:#F2F1FE;font-family:${fontText};font-size:11px;font-weight:600;line-height:15px;color:#5856D6;white-space:nowrap;">Cần xử lý</span>`
            : '';
      const textStyle = item.checked
        ? 'text-decoration:line-through;color:#86868B;'
        : 'color:#1D1D1F;';
      const textClass = item.checked ? 'fm-muted' : 'fm-body-text';
      return `
                <tr>
                  <td class="${sepClass}" style="padding:11px 0;${sepStyle}">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td class="${glyphCls}" valign="top" width="22" style="font-family:${fontText};font-size:14px;font-weight:600;line-height:22px;color:${glyphColor};padding-right:8px;">
                          ${glyph}
                        </td>
                        <td class="${textClass}" valign="top" style="font-family:${fontText};font-size:14.5px;font-weight:400;line-height:22px;letter-spacing:-0.01em;${textStyle}word-break:break-word;">
                          ${escapeHtml(item.text)}
                        </td>
                        ${statusPill ? `<td align="right" valign="top" style="padding-left:10px;white-space:nowrap;">${statusPill}</td>` : ''}
                      </tr>
                    </table>
                  </td>
                </tr>`;
    })
    .join('');

  return `
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-panel" style="width:100%;background-color:#F5F5F7;border-radius:12px;">
                <tr>
                  <td class="fm-panel-pad" style="padding:4px 20px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
                      ${rows}
                    </table>
                  </td>
                </tr>
              </table>`;
}

function defangAutoLink(escapedStr) {
  return String(escapedStr || '')
    .replace(/\./g, '&#8203;.')
    .replace(/@/g, '&#8203;@');
}

function buildSpecRow({ label, valueHtml, isLast = false, fontText }) {
  const borderStyle = isLast ? '' : 'border-bottom:1px solid #E5E5EA;';
  const borderClass = isLast ? '' : 'fm-sep';
  return `
                <tr>
                  <td class="${borderClass}" style="padding:12px 0;${borderStyle}">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td class="fm-row-l fm-muted" valign="top" style="font-family:${fontText};font-size:13px;font-weight:400;line-height:20px;letter-spacing:-0.008em;color:#6E6E73;padding-right:16px;white-space:nowrap;">
                          ${label}
                        </td>
                        <td class="fm-row-v fm-primary" align="right" valign="top" style="font-family:${fontText};font-size:13.5px;font-weight:500;line-height:20px;letter-spacing:-0.01em;color:#1D1D1F;font-variant-numeric:tabular-nums;word-break:break-word;">
                          ${valueHtml}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>`;
}

const MAIL_TYPE_THEMES = {
  overdue: {
    statusLabel: 'Quá hạn khẩn',
    accentLight: '#D70015',
    accentDark: '#FF453A',
    accentClass: 'fm-accent-red',
    pillBgLight: '#FFF1F0',
    pillBgDark: '#351416',
    pillClass: 'fm-pill-red',
    borderLight: '#D70015',
    ctaBgLight: '#D70015',
    ctaBgDark: '#FF453A',
    ctaLabel: 'Xử lý ngay trong Buyo',
  },
  due_soon: {
    statusLabel: 'Sắp đến hạn',
    accentLight: '#C93400',
    accentDark: '#FF9F0A',
    accentClass: 'fm-accent-amber',
    pillBgLight: '#FFF5EB',
    pillBgDark: '#332010',
    pillClass: 'fm-pill-amber',
    borderLight: '#C93400',
    ctaBgLight: '#C93400',
    ctaBgDark: '#FF9F0A',
    ctaLabel: 'Xem trong Buyo',
  },
  digest: {
    statusLabel: 'Tổng hợp',
    accentLight: '#5856D6',
    accentDark: '#BF5AF2',
    accentClass: 'fm-accent-indigo',
    pillBgLight: '#F2F1FE',
    pillBgDark: '#231F3D',
    pillClass: 'fm-pill-indigo',
    borderLight: '#5856D6',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Xem danh sách trong Buyo',
  },
  note: {
    statusLabel: 'Ghi chú',
    accentLight: '#0071E3',
    accentDark: '#2997FF',
    accentClass: 'fm-accent-blue',
    pillBgLight: '#EDF5FF',
    pillBgDark: '#12263A',
    pillClass: 'fm-pill-blue',
    borderLight: '#0071E3',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Mở ghi chú trong Buyo',
  },
  po_alert: {
    statusLabel: 'Cảnh báo PO',
    accentLight: '#0B6E99',
    accentDark: '#40C8E0',
    accentClass: 'fm-accent-teal',
    pillBgLight: '#EAF6FB',
    pillBgDark: '#102B36',
    pillClass: 'fm-pill-teal',
    borderLight: '#0B6E99',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Mở đơn PO trong Buyo',
  },
  security_backup: {
    statusLabel: 'Bảo mật & Sao lưu',
    accentLight: '#1D8348',
    accentDark: '#30D158',
    accentClass: 'fm-accent-green',
    pillBgLight: '#EBF8F0',
    pillBgDark: '#132B1D',
    pillClass: 'fm-pill-green',
    borderLight: '#1D8348',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Kiểm tra trong Buyo',
  },
  test_smtp: {
    statusLabel: 'Đã kết nối',
    accentLight: '#1D8348',
    accentDark: '#30D158',
    accentClass: 'fm-accent-green',
    pillBgLight: '#EBF8F0',
    pillBgDark: '#132B1D',
    pillClass: 'fm-pill-green',
    borderLight: '#1D8348',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Mở Buyo',
  },
};

function buildReminderEmailHtml({
  content,
  noteTitle,
  taskText,
  dueAt,
  subject,
  smtpHost,
  smtpPort,
  to,
  mailType,
  meta,
  nowMs,
}) {
  const effectiveNow = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  const resolvedType = resolveMailType({ mailType, content, noteTitle, taskText, dueAt, subject, meta, nowMs: effectiveNow });
  const theme = MAIL_TYPE_THEMES[resolvedType] || MAIL_TYPE_THEMES.note;

  const isTestEmail = resolvedType === 'test_smtp';
  const isOverdue = resolvedType === 'overdue';
  const isDueSoon = resolvedType === 'due_soon';
  const isDigest = resolvedType === 'digest';
  const isNote = resolvedType === 'note';
  const isPoAlert = resolvedType === 'po_alert';
  const isSecurityBackup = resolvedType === 'security_backup';

  const safeNoteTitle = escapeHtml(noteTitle || '');
  const safeTaskText = escapeHtml(taskText || '');
  const safeSubject = escapeHtml(subject || 'Thông báo từ Buyo');
  const safeSmtpHost = defangAutoLink(escapeHtml(smtpHost || 'smtp.gmail.com'));
  const safeTo = defangAutoLink(escapeHtml(to || ''));
  const safePort = escapeHtml(String(smtpPort || 465));

  const workspaceUrl = DEFAULT_WORKSPACE_URL;
  const actionUrl = sanitizeActionUrl(meta?.actionUrl);
  const safeActionUrl = escapeAttr(actionUrl);
  const safeWorkspaceUrl = escapeAttr(workspaceUrl);
  const safeLogoUrl = escapeAttr(`${workspaceUrl}/logo-circle.png?v=5`);

  const sentInfo = formatEditorialDate(new Date(effectiveNow));
  const dueInfo = dueAt ? formatEditorialDate(dueAt) : null;
  const relDue = formatRelativeDueBadge(dueAt, effectiveNow);

  const FONT_TEXT =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif";
  const FONT_DISPLAY =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif";

  const resolvedPoNumber = meta?.poNumber || extractPoNumber(`${subject || ''} ${noteTitle || ''} ${taskText || ''}`);
  const safePoNumber = escapeHtml(resolvedPoNumber || 'Đang cập nhật');
  const safeVendorName = escapeHtml(meta?.vendorName || 'Đang cập nhật');
  const safeStoreName = escapeHtml(meta?.storeName || meta?.projectFolder || 'Đang cập nhật');
  const safePoStatus = escapeHtml(
    meta?.poStatus || (relDue?.state === 'overdue' ? 'Quá hạn xử lý' : relDue?.state === 'due_soon' ? 'Sắp đến hạn' : 'Cần theo dõi')
  );

  const headline = isTestEmail
    ? 'Kết nối Gmail SMTP đã sẵn sàng'
    : isSecurityBackup
      ? safeNoteTitle || safeSubject || 'Xác nhận bảo mật và sao lưu Buyo'
      : isPoAlert
        ? safeNoteTitle || safeTaskText || (resolvedPoNumber ? `Cảnh báo đơn hàng ${escapeHtml(resolvedPoNumber)}` : safeSubject)
        : safeTaskText
          ? safeTaskText
          : safeNoteTitle || safeSubject;

  const parsedBody = parseListItemsFromText(content);
  const useScannableList = !isTestEmail && !isSecurityBackup && parsedBody.items.length >= 2;
  const introHtml = useScannableList
    ? formatAppleBodyParagraphs(parsedBody.introLines.join('\n'), FONT_TEXT)
    : formatAppleBodyParagraphs(content, FONT_TEXT);
  const scannableListHtml = useScannableList
    ? buildScannableListPanel(parsedBody.items, FONT_TEXT, theme.accentLight, theme.accentClass)
    : '';

  const itemCount = meta?.itemCount ?? (useScannableList ? parsedBody.items.length : parsedBody.items.length);
  const completedCount =
    meta?.completedCount ?? parsedBody.items.filter((item) => item.checked).length;
  const progressPct =
    itemCount > 0 ? Math.min(100, Math.max(0, Math.round((completedCount / itemCount) * 100))) : 0;

  const statusPillText =
    isDigest && itemCount > 0 ? `${theme.statusLabel} &middot; ${escapeHtml(String(itemCount))} mục` : theme.statusLabel;

  const preheaderText = isTestEmail
    ? `Kết nối Gmail SMTP (${smtpHost || 'smtp.gmail.com'}) đã xác thực thành công - Buyo.`
    : isOverdue
      ? `${relDue?.label || 'Quá hạn khẩn'}: ${taskText || noteTitle || subject || 'Nhắc việc'} - cần xử lý ngay trên Buyo.`
      : isDueSoon
        ? `${relDue?.label || 'Sắp đến hạn'}: ${taskText || noteTitle || subject || 'Nhắc việc'} - Buyo.`
        : isDigest
          ? `Tổng hợp ${itemCount || parsedBody.items.length} mục: ${noteTitle || subject || 'Buyo'}.`
          : isPoAlert
            ? `Cảnh báo PO${resolvedPoNumber ? ` ${resolvedPoNumber}` : ''}: ${noteTitle || taskText || subject || 'Đơn hàng cần xử lý'} - Buyo.`
            : isSecurityBackup
              ? `Xác nhận bảo mật và sao lưu dữ liệu Buyo lúc ${sentInfo.fullDate} (GMT+7).`
              : `Ghi chú: ${noteTitle || subject || 'Nội dung từ Buyo'}${dueInfo ? ` · Hạn: ${dueInfo.fullDate}` : ''}`;

  // Type-specific hero/spotlight/callout blocks
  let heroBlockHtml = '';

  if (isOverdue) {
    const overdueDuration = relDue?.label || 'Quá hạn xử lý';
    const deadlineLine = dueInfo ? `Hạn chót: ${escapeHtml(dueInfo.fullDate)} (GMT+7)` : 'Vui lòng kiểm tra thời hạn trong Buyo';
    heroBlockHtml = `
          <tr>
            <td style="padding:0 0 18px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-pill-red" style="width:100%;background-color:#FFF1F0;border-radius:12px;border-left:4px solid #D70015;">
                <tr>
                  <td style="padding:14px 18px;">
                    <div class="fm-accent-red" style="font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;line-height:21px;letter-spacing:-0.014em;color:#D70015;">
                      ${escapeHtml(overdueDuration)} &middot; Cần xử lý khẩn
                    </div>
                    <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:13px;font-weight:400;line-height:19px;color:#6E6E73;margin-top:3px;">
                      ${deadlineLine}
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          ${
            safeTaskText
              ? `<tr>
            <td style="padding:0 0 20px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-card" style="width:100%;background-color:#FBFBFD;border:1px solid #E5E5EA;border-radius:12px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:11.5px;font-weight:600;line-height:15px;letter-spacing:0.04em;text-transform:uppercase;color:#86868B;margin-bottom:6px;">
                      Đầu việc ưu tiên
                    </div>
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="top" width="22" class="fm-accent-red" style="font-family:${FONT_TEXT};font-size:16px;font-weight:600;line-height:22px;color:#D70015;padding-right:8px;">&#9744;</td>
                        <td valign="top">
                          <div class="fm-primary" style="font-family:${FONT_TEXT};font-size:15px;font-weight:600;line-height:22px;color:#1D1D1F;">${safeTaskText}</div>
                          ${safeNoteTitle ? `<div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12.5px;font-weight:400;line-height:18px;color:#6E6E73;margin-top:4px;">Thuộc ghi chú: ${safeNoteTitle}</div>` : ''}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>`
              : ''
          }`;
  } else if (isDueSoon) {
    const countdownLabel = relDue?.label || 'Đang theo dõi tiến độ';
    const dueLine = dueInfo ? `Thời hạn: ${escapeHtml(dueInfo.fullDate)} (GMT+7)` : 'Sẵn sàng thực hiện trong Buyo';
    heroBlockHtml = `
          <tr>
            <td style="padding:0 0 18px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-pill-amber" style="width:100%;background-color:#FFF5EB;border-radius:12px;border-left:4px solid #C93400;">
                <tr>
                  <td style="padding:14px 18px;">
                    <div class="fm-accent-amber" style="font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;line-height:21px;letter-spacing:-0.014em;color:#C93400;">
                      ${escapeHtml(countdownLabel)} &middot; Nhắc việc sắp tới
                    </div>
                    <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:13px;font-weight:400;line-height:19px;color:#6E6E73;margin-top:3px;">
                      ${dueLine}
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          ${
            safeTaskText && safeNoteTitle
              ? `<tr>
            <td style="padding:0 0 20px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-card" style="width:100%;background-color:#FBFBFD;border:1px solid #E5E5EA;border-radius:12px;">
                <tr>
                  <td style="padding:14px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="top" width="22" class="fm-accent-amber" style="font-family:${FONT_TEXT};font-size:16px;font-weight:600;line-height:22px;color:#C93400;padding-right:8px;">&#9744;</td>
                        <td valign="top">
                          <div class="fm-primary" style="font-family:${FONT_TEXT};font-size:14.5px;font-weight:600;line-height:21px;color:#1D1D1F;">${safeTaskText}</div>
                          <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12.5px;font-weight:400;line-height:18px;color:#6E6E73;margin-top:3px;">Thuộc ghi chú: ${safeNoteTitle}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>`
              : ''
          }`;
  } else if (isDigest) {
    const remainingCount = Math.max(0, itemCount - completedCount);
    const hasChecklistMetrics = itemCount > 0;
    heroBlockHtml = hasChecklistMetrics
      ? `
          <tr>
            <td style="padding:0 0 18px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-pill-indigo" style="width:100%;background-color:#F2F1FE;border-radius:12px;">
                <tr>
                  <td style="padding:14px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td align="left" valign="middle">
                          <div class="fm-accent-indigo" style="font-family:${FONT_DISPLAY};font-size:14.5px;font-weight:600;line-height:20px;color:#5856D6;">
                            Tổng cộng ${escapeHtml(String(itemCount))} mục
                          </div>
                          <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12.5px;font-weight:400;line-height:18px;color:#6E6E73;margin-top:2px;">
                            Đã xong: ${escapeHtml(String(completedCount))} &middot; Còn lại: ${escapeHtml(String(remainingCount))}
                          </div>
                        </td>
                        <td align="right" valign="middle" style="white-space:nowrap;">
                          <span class="fm-accent-indigo" style="font-family:${FONT_DISPLAY};font-size:18px;font-weight:600;line-height:22px;color:#5856D6;font-variant-numeric:tabular-nums;">
                            ${escapeHtml(String(progressPct))}%
                          </span>
                        </td>
                      </tr>
                    </table>
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:10px;">
                      <tr>
                        <td class="fm-progress-track" style="background-color:#E5E5EA;border-radius:980px;height:6px;line-height:6px;font-size:1px;">
                          ${
                            progressPct > 0
                              ? `<table role="presentation" width="${progressPct}%" cellpadding="0" cellspacing="0" border="0" style="width:${progressPct}%;"><tr><td class="fm-progress-fill" style="background-color:#1D8348;border-radius:980px;height:6px;line-height:6px;font-size:1px;">&nbsp;</td></tr></table>`
                              : '&nbsp;'
                          }
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>`
      : '';
  } else if (isPoAlert) {
    const poUrgency =
      relDue?.state === 'overdue'
        ? `<span class="fm-accent-red" style="color:#D70015;font-weight:600;">${escapeHtml(relDue.label)}</span>`
        : relDue?.state === 'due_soon'
          ? `<span class="fm-accent-amber" style="color:#C93400;font-weight:600;">${escapeHtml(relDue.label)}</span>`
          : `<span class="fm-accent-teal" style="color:#0B6E99;font-weight:600;">${safePoStatus}</span>`;
    heroBlockHtml = `
          <tr>
            <td style="padding:0 0 20px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-pill-teal" style="width:100%;background-color:#EAF6FB;border-radius:12px;border-left:4px solid #0B6E99;">
                <tr>
                  <td style="padding:14px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td align="left" valign="middle">
                          <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:11.5px;font-weight:600;line-height:15px;letter-spacing:0.04em;text-transform:uppercase;color:#6E6E73;">
                            Đơn đặt hàng thu mua
                          </div>
                          <div class="fm-primary" style="font-family:${FONT_DISPLAY};font-size:16px;font-weight:600;line-height:22px;color:#1D1D1F;margin-top:2px;font-variant-numeric:tabular-nums;">
                            ${safePoNumber}
                          </div>
                        </td>
                        <td align="right" valign="middle" style="white-space:nowrap;font-family:${FONT_TEXT};font-size:13px;line-height:18px;">
                          ${poUrgency}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;
  } else if (isSecurityBackup) {
    const verifySummary = escapeHtml(meta?.verificationStatus || 'Dữ liệu đã được xác thực và bảo vệ an toàn');
    heroBlockHtml = `
          <tr>
            <td style="padding:0 0 20px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-pill-green" style="width:100%;background-color:#EBF8F0;border-radius:14px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" width="40" style="padding-right:12px;">
                          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="36" height="36" style="width:36px;height:36px;border-radius:50%;background-color:#1D8348;">
                            <tr>
                              <td align="center" valign="middle" style="font-family:${FONT_TEXT};font-size:17px;font-weight:700;line-height:36px;color:#FFFFFF;">
                                &#10003;
                              </td>
                            </tr>
                          </table>
                        </td>
                        <td valign="middle">
                          <div class="fm-accent-green" style="font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;line-height:20px;color:#1D8348;">
                            Xác thực bảo mật hoàn tất
                          </div>
                          <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:13px;font-weight:400;line-height:19px;color:#6E6E73;margin-top:2px;">
                            ${verifySummary}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;
  } else if (isTestEmail) {
    const latencyLabel =
      typeof meta?.latencyMs === 'number' && Number.isFinite(meta.latencyMs)
        ? ` &middot; Phản hồi ${escapeHtml(String(meta.latencyMs))} ms`
        : '';
    heroBlockHtml = `
          <tr>
            <td style="padding:0 0 20px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-pill-green" style="width:100%;background-color:#EBF8F0;border-radius:14px;">
                <tr>
                  <td style="padding:15px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" width="38" style="padding-right:12px;">
                          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="34" height="34" style="width:34px;height:34px;border-radius:50%;background-color:#1D8348;">
                            <tr>
                              <td align="center" valign="middle" style="font-family:${FONT_TEXT};font-size:16px;font-weight:700;line-height:34px;color:#FFFFFF;">
                                &#10003;
                              </td>
                            </tr>
                          </table>
                        </td>
                        <td valign="middle">
                          <div class="fm-accent-green" style="font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;line-height:20px;color:#1D8348;">
                            Kết nối máy chủ gửi thư hoạt động ổn định
                          </div>
                          <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12.5px;font-weight:400;line-height:18px;color:#6E6E73;margin-top:2px;">
                            Xác thực lúc ${escapeHtml(sentInfo.fullDate)} (GMT+7)${latencyLabel}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;
  }

  // Editorial Apple Notes Card for `note` type (preserves paragraphs & bullets/checklists)
  let bodyContentHtml = '';
  if (isNote) {
    const noteInnerParts = [];
    if (introHtml) {
      noteInnerParts.push(`<div style="padding:0 0 ${scannableListHtml ? '14px' : '0'} 0;">${introHtml}</div>`);
    }
    if (scannableListHtml) {
      noteInnerParts.push(scannableListHtml);
    }
    if (noteInnerParts.length > 0) {
      bodyContentHtml = `
          <tr>
            <td style="padding:0 0 24px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-card" style="width:100%;background-color:#FBFBFD;border:1px solid #E5E5EA;border-radius:14px;">
                <tr>
                  <td style="padding:20px 22px;">
                    ${noteInnerParts.join('\n')}
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;
    }
  } else {
    bodyContentHtml = `
          ${introHtml ? `<tr><td style="padding:0 0 ${scannableListHtml ? '16px' : '22px'} 0;">${introHtml}</td></tr>` : ''}
          ${scannableListHtml ? `<tr><td style="padding:0 0 24px 0;">${scannableListHtml}</td></tr>` : ''}`;
  }

  // Structured spec rows tailored per mail type
  let specRowsData = [];
  if (isTestEmail) {
    specRowsData = [
      {
        label: 'Trạng thái',
        valueHtml: `<span class="fm-accent-green" style="color:#1D8348;font-weight:500;">Sẵn sàng &middot; TLS 1.2+</span>`,
      },
      {
        label: 'Máy chủ',
        valueHtml: `<span class="fm-primary" style="color:#1D1D1F;text-decoration:none;">${safeSmtpHost}</span>`,
      },
      {
        label: 'Bảo mật',
        valueHtml: `Cổng ${safePort} &middot; SSL/TLS`,
      },
      ...(typeof meta?.latencyMs === 'number' && Number.isFinite(meta.latencyMs)
        ? [
            {
              label: 'Độ trễ',
              valueHtml: `${escapeHtml(String(meta.latencyMs))} ms`,
            },
          ]
        : []),
      ...(safeTo
        ? [
            {
              label: 'Hộp thư nhận',
              valueHtml: `<span class="fm-primary" style="color:#1D1D1F;text-decoration:none;">${safeTo}</span>`,
            },
          ]
        : []),
      {
        label: 'Thời gian',
        valueHtml: `${escapeHtml(sentInfo.fullDate)} (GMT+7)`,
      },
    ];
  } else if (isPoAlert) {
    specRowsData = [
      {
        label: 'Mã PO',
        valueHtml: `<span class="fm-accent-teal" style="color:#0B6E99;font-weight:600;">${safePoNumber}</span>`,
      },
      {
        label: 'Nhà cung cấp',
        valueHtml: safeVendorName,
      },
      {
        label: 'Cửa hàng / Kho',
        valueHtml: safeStoreName,
      },
      {
        label: 'Trạng thái',
        valueHtml: `<span class="${relDue?.state === 'overdue' ? 'fm-accent-red' : 'fm-primary'}" style="color:${relDue?.state === 'overdue' ? '#D70015' : '#1D1D1F'};font-weight:500;">${safePoStatus}</span>`,
      },
      {
        label: 'Hạn xử lý',
        valueHtml: dueInfo
          ? `<span class="${relDue?.state === 'overdue' ? 'fm-accent-red' : relDue?.state === 'due_soon' ? 'fm-accent-amber' : 'fm-primary'}" style="color:${relDue?.state === 'overdue' ? '#D70015' : relDue?.state === 'due_soon' ? '#C93400' : '#1D1D1F'};font-weight:500;">${escapeHtml(dueInfo.fullDate)}${relDue ? ` &middot; ${escapeHtml(relDue.label)}` : ''}</span>`
          : 'Theo dõi trong Buyo',
      },
      ...(meta?.projectFolder
        ? [
            {
              label: 'Dự án',
              valueHtml: escapeHtml(meta.projectFolder),
            },
          ]
        : []),
      ...(safeTo
        ? [
            {
              label: 'Người nhận',
              valueHtml: `<span class="fm-primary" style="color:#1D1D1F;text-decoration:none;">${safeTo}</span>`,
            },
          ]
        : []),
      {
        label: 'Gửi lúc',
        valueHtml: `${escapeHtml(sentInfo.fullDate)} (GMT+7)`,
      },
    ];
  } else if (isSecurityBackup) {
    specRowsData = [
      {
        label: 'Trạng thái',
        valueHtml: `<span class="fm-accent-green" style="color:#1D8348;font-weight:500;">${escapeHtml(meta?.verificationStatus || 'Đã xác thực an toàn')}</span>`,
      },
      {
        label: 'Phạm vi sao lưu',
        valueHtml: escapeHtml(meta?.backupType || 'Sao lưu cục bộ (Local-First)'),
      },
      {
        label: 'Chuẩn bảo mật',
        valueHtml: escapeHtml(meta?.encryption || 'Mã hóa trình duyệt & TLS 1.2+'),
      },
      ...(meta?.backupFile
        ? [
            {
              label: 'Tệp sao lưu',
              valueHtml: escapeHtml(meta.backupFile),
            },
          ]
        : []),
      ...(safeTo
        ? [
            {
              label: 'Hộp thư nhận',
              valueHtml: `<span class="fm-primary" style="color:#1D1D1F;text-decoration:none;">${safeTo}</span>`,
            },
          ]
        : []),
      {
        label: 'Thời gian',
        valueHtml: `${escapeHtml(sentInfo.fullDate)} (GMT+7)`,
      },
    ];
  } else {
    specRowsData = [
      ...(safeNoteTitle
        ? [
            {
              label: 'Ghi chú',
              valueHtml: safeNoteTitle,
            },
          ]
        : []),
      ...(meta?.category
        ? [
            {
              label: 'Danh mục',
              valueHtml: escapeHtml(meta.category),
            },
          ]
        : []),
      ...(meta?.projectFolder
        ? [
            {
              label: 'Dự án',
              valueHtml: escapeHtml(meta.projectFolder),
            },
          ]
        : []),
      ...(isDigest && itemCount > 0
        ? [
            {
              label: 'Số lượng mục',
              valueHtml: `<span class="fm-accent-indigo" style="color:#5856D6;font-weight:500;">${escapeHtml(String(itemCount))} mục</span>`,
            },
          ]
        : []),
      ...(dueInfo
        ? [
            {
              label: 'Thời hạn',
              valueHtml: `<span class="${isOverdue ? 'fm-accent-red' : isDueSoon ? 'fm-accent-amber' : 'fm-primary'}" style="color:${isOverdue ? '#D70015' : isDueSoon ? '#C93400' : '#1D1D1F'};font-weight:500;">${escapeHtml(dueInfo.fullDate)}${relDue ? ` &middot; ${escapeHtml(relDue.label)}` : ''}</span>`,
            },
          ]
        : []),
      ...(safeTo
        ? [
            {
              label: 'Người nhận',
              valueHtml: `<span class="fm-primary" style="color:#1D1D1F;text-decoration:none;">${safeTo}</span>`,
            },
          ]
        : []),
      {
        label: 'Gửi lúc',
        valueHtml: `${escapeHtml(sentInfo.fullDate)} (GMT+7)`,
      },
    ];
  }

  const specRowsHtml = specRowsData
    .map((row, idx) =>
      buildSpecRow({
        label: row.label,
        valueHtml: row.valueHtml,
        isLast: idx === specRowsData.length - 1,
        fontText: FONT_TEXT,
      })
    )
    .join('');

  const footerReassuranceHtml = isSecurityBackup
    ? `<div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12px;font-weight:400;line-height:18px;color:#86868B;margin-top:4px;">
                Buyo vận hành theo kiến trúc Local-First: dữ liệu và mật khẩu ứng dụng luôn lưu trên thiết bị của bạn, không lưu trữ trên máy chủ trung gian.
              </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${safeSubject}</title>
  <style>
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    body, table, td, p, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    img { -ms-interpolation-mode: bicubic; border: 0; outline: none; text-decoration: none; }
    a[x-apple-data-detectors], #MessageViewBody a, u + #body a {
      color: inherit !important;
      text-decoration: none !important;
      font-size: inherit !important;
      font-family: inherit !important;
      font-weight: inherit !important;
      line-height: inherit !important;
    }

    @media (prefers-color-scheme: dark) {
      body, .fm-canvas { background-color: #1C1C1E !important; color: #F5F5F7 !important; }
      .fm-panel { background-color: #2C2C2E !important; }
      .fm-card { background-color: #242426 !important; border-color: #3A3A3C !important; }
      .fm-sep { border-color: #3A3A3C !important; }
      .fm-primary { color: #F5F5F7 !important; }
      .fm-body-text { color: #E5E5EA !important; }
      .fm-muted { color: #98989D !important; }
      .fm-accent-green { color: #30D158 !important; }
      .fm-accent-blue { color: #2997FF !important; }
      .fm-accent-red { color: #FF453A !important; }
      .fm-accent-amber { color: #FF9F0A !important; }
      .fm-accent-indigo { color: #BF5AF2 !important; }
      .fm-accent-teal { color: #40C8E0 !important; }
      .fm-pill-green { background-color: #132B1D !important; }
      .fm-pill-blue { background-color: #12263A !important; }
      .fm-pill-red { background-color: #351416 !important; }
      .fm-pill-amber { background-color: #332010 !important; }
      .fm-pill-indigo { background-color: #231F3D !important; }
      .fm-pill-teal { background-color: #102B36 !important; }
      .fm-progress-track { background-color: #3A3A3C !important; }
      .fm-progress-fill { background-color: #30D158 !important; }
      .fm-cta { background-color: ${theme.ctaBgDark} !important; color: #FFFFFF !important; }
      .fm-cta span { color: #FFFFFF !important; }
    }

    [data-ogsc] .fm-canvas { background-color: #1C1C1E !important; }
    [data-ogsc] .fm-panel { background-color: #2C2C2E !important; }
    [data-ogsc] .fm-card { background-color: #242426 !important; border-color: #3A3A3C !important; }
    [data-ogsc] .fm-sep { border-color: #3A3A3C !important; }
    [data-ogsc] .fm-primary { color: #F5F5F7 !important; }
    [data-ogsc] .fm-body-text { color: #E5E5EA !important; }
    [data-ogsc] .fm-muted { color: #98989D !important; }
    [data-ogsc] .fm-accent-green { color: #30D158 !important; }
    [data-ogsc] .fm-accent-blue { color: #2997FF !important; }
    [data-ogsc] .fm-accent-red { color: #FF453A !important; }
    [data-ogsc] .fm-accent-amber { color: #FF9F0A !important; }
    [data-ogsc] .fm-accent-indigo { color: #BF5AF2 !important; }
    [data-ogsc] .fm-accent-teal { color: #40C8E0 !important; }
    [data-ogsc] .fm-pill-green { background-color: #132B1D !important; }
    [data-ogsc] .fm-pill-blue { background-color: #12263A !important; }
    [data-ogsc] .fm-pill-red { background-color: #351416 !important; }
    [data-ogsc] .fm-pill-amber { background-color: #332010 !important; }
    [data-ogsc] .fm-pill-indigo { background-color: #231F3D !important; }
    [data-ogsc] .fm-pill-teal { background-color: #102B36 !important; }
    [data-ogsc] .fm-progress-track { background-color: #3A3A3C !important; }
    [data-ogsc] .fm-progress-fill { background-color: #30D158 !important; }
    [data-ogsc] .fm-cta span { color: #FFFFFF !important; }

    @media only screen and (max-width: 600px) {
      .fm-outer { padding: 24px 16px 32px 16px !important; }
      .fm-headline { font-size: 22px !important; line-height: 28px !important; }
      .fm-panel-pad { padding: 4px 16px !important; }
      .fm-row-l, .fm-row-v { display: block !important; width: 100% !important; text-align: left !important; padding-right: 0 !important; }
      .fm-row-v { padding-top: 2px !important; }
      .fm-cta { display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; }
    }
  </style>
</head>
<body id="body" class="fm-canvas" data-mail-type="${escapeAttr(resolvedType)}" style="margin:0;padding:0;background-color:#FFFFFF;font-family:${FONT_TEXT};color:#1D1D1F;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:transparent;">
    ${escapeHtml(preheaderText)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-canvas" style="background-color:#FFFFFF;width:100%;">
    <tr>
      <td align="center" class="fm-outer" style="padding:36px 24px 40px 24px;">

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;width:100%;">

          <!-- Apple-style Minimal Brand Bar with Tinted Status Pill -->
          <tr>
            <td style="padding:0 0 26px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:10px;">
                          <img src="${safeLogoUrl}" width="32" height="32" alt="B" style="display:block;width:32px;height:32px;border-radius:50%;background-color:#0071E3;color:#FFFFFF;font-family:${FONT_DISPLAY};font-size:15px;font-weight:700;line-height:32px;text-align:center;border:0;outline:none;text-decoration:none;" />
                        </td>
                        <td valign="middle">
                          <div class="fm-primary" style="font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;line-height:19px;letter-spacing:-0.016em;color:#1D1D1F;">
                            Buyo
                          </div>
                          <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12px;font-weight:400;line-height:15px;color:#86868B;">
                            Gọn việc trọn nhịp
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle" style="white-space:nowrap;">
                    <span class="${theme.pillClass} ${theme.accentClass}" style="display:inline-block;padding:4px 11px;border-radius:980px;background-color:${theme.pillBgLight};font-family:${FONT_TEXT};font-size:12px;font-weight:600;line-height:16px;letter-spacing:-0.008em;color:${theme.accentLight};">
                      ${statusPillText}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Apple-style Semibold Headline -->
          <tr>
            <td style="padding:0 0 18px 0;">
              <h1 class="fm-headline fm-primary" style="margin:0;font-family:${FONT_DISPLAY};font-size:26px;font-weight:600;line-height:32px;letter-spacing:-0.025em;color:#1D1D1F;">
                ${headline}
              </h1>
            </td>
          </tr>

          <!-- Type-Specific Hero / Callout / Progress / Spotlight Block -->
          ${heroBlockHtml}

          <!-- Editorial Body / Apple Notes Card / Scannable Checklist -->
          ${bodyContentHtml}

          <!-- Apple-style Soft Neutral Summary Panel -->
          <tr>
            <td style="padding:0 0 28px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-panel" style="width:100%;background-color:#F5F5F7;border-radius:12px;">
                <tr>
                  <td class="fm-panel-pad" style="padding:4px 20px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
                      ${specRowsHtml}
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Apple Pill CTA Button (explicit white span so Gmail never turns link black) -->
          <tr>
            <td style="padding:0 0 34px 0;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left">
                    <a href="${safeActionUrl}" target="_blank" rel="noopener noreferrer" class="fm-cta" style="display:inline-block;padding:11px 24px;background-color:${theme.ctaBgLight};color:#FFFFFF !important;font-family:${FONT_TEXT};font-size:14px;font-weight:500;line-height:20px;letter-spacing:-0.01em;text-decoration:none;border-radius:980px;">
                      <span style="color:#FFFFFF;text-decoration:none;">${theme.ctaLabel}</span>
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Apple Quiet Hairline Footer -->
          <tr>
            <td class="fm-sep" style="padding:20px 0 0 0;border-top:1px solid #E5E5EA;">
              <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12px;font-weight:400;line-height:18px;color:#86868B;">
                Buyo &middot; Gọn việc trọn nhịp
              </div>
              <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12px;font-weight:400;line-height:18px;color:#86868B;margin-top:2px;">
                Email được gửi tự động từ cấu hình SMTP cá nhân trên
                <a href="${safeWorkspaceUrl}" target="_blank" rel="noopener noreferrer" class="fm-accent-blue" style="color:#0071E3;text-decoration:none;"><span style="color:#0071E3;text-decoration:none;">buyo-studio.vercel.app</span></a>.
              </div>
              ${footerReassuranceHtml}
            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>
</body>
</html>`;
}

function mapSmtpErrorMessage(err) {
  const errMsg = String(err?.message || '');
  const code = String(err?.code || '');
  if (isSmtpAuthError(err)) {
    return 'Google từ chối mật khẩu. Vui lòng tạo "Mật khẩu ứng dụng" (App Password 16 ký tự tại myaccount.google.com/apppasswords) thay vì mật khẩu thông thường.';
  }
  if (
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNRESET' ||
    code === 'ESOCKET' ||
    code === 'ENETUNREACH' ||
    code === 'EHOSTUNREACH' ||
    code === 'EAI_AGAIN' ||
    /ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|Greeting never received|timeout/i.test(errMsg)
  ) {
    return 'Kết nối tới máy chủ Google Mail bị quá thời gian (Timeout) hoặc bị gián đoạn. Vui lòng thử lại sau vài giây.';
  }
  return 'Không thể xác thực với máy chủ gửi thư. Vui lòng kiểm tra lại cấu hình SMTP và Mật khẩu ứng dụng.';
}

async function handleNotificationsRoute(req, res, pathname) {
  // GET /notifications/smtp-status (stateless client-local SMTP only; no server env fallback)
  if (pathname === '/notifications/smtp-status' && req.method === 'GET') {
    return res.status(200).json({
      success: true,
      configured: false,
      message: 'Cấu hình SMTP được lưu cục bộ trên trình duyệt của bạn.',
    });
  }

  // POST /notifications/verify-smtp (stateless verification)
  if (pathname === '/notifications/verify-smtp' && req.method === 'POST') {
    if (!requireAllowedOriginInHosted(req, res)) {
      return;
    }
    if (!checkRateLimit(req, res, 'smtp:verify', { max: 15, windowMs: 10 * 60 * 1000 })) {
      return;
    }
    const parsed = verifySmtpSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const cleanUser = sanitizeHeaderValue(parsed.data.user);
    const cleanPass = parsed.data.pass.replace(/\s+/g, '');
    const smtpHost = parsed.data.host || 'smtp.gmail.com';
    const hostCheck = await assertSafeSmtpHost(smtpHost);
    if (!hostCheck.safe) {
      logSecurityEvent('ssrf.smtp_blocked', {
        endpoint: pathname,
        host: sanitizeHeaderValue(smtpHost).slice(0, 100),
        ip: getClientIp(req),
      });
      return sendError(res, 400, 'ValidationError', hostCheck.reason);
    }

    const canonicalHost = hostCheck.host || smtpHost;
    const isGmail = canonicalHost.includes('gmail') || cleanUser.includes('@gmail.com');
    const primaryPort = parsed.data.port || (isGmail ? 465 : 587);

    const check = await verifySmtpConnection(canonicalHost, primaryPort, cleanUser, cleanPass, hostCheck.resolvedAddress);
    if (check.ok) {
      return res.status(200).json({
        success: true,
        configured: true,
        smtpHost: canonicalHost,
        smtpPort: check.port,
        smtpUser: cleanUser,
        senderName: sanitizeHeaderValue(parsed.data.senderName || 'Buyo • Trợ lý Thu mua'),
        message: 'Xác thực và kết nối máy chủ gửi thư SMTP thành công!',
      });
    }

    return res.status(400).json({
      success: false,
      message: mapSmtpErrorMessage(check.error),
    });
  }

  // POST /notifications/send-reminder-email (stateless relay requiring explicit client-supplied smtpConfig)
  if (
    (pathname === '/notifications/send-reminder-email' || pathname === '/notifications/test-email') &&
    req.method === 'POST'
  ) {
    if (!requireAllowedOriginInHosted(req, res)) {
      return;
    }
    if (!checkRateLimit(req, res, 'smtp:send', { max: 20, windowMs: 10 * 60 * 1000 })) {
      return;
    }
    const parsed = sendEmailSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(res, 400, 'ValidationError', parseZodError(parsed.error));
    }

    const { to, subject, content, noteTitle, taskText, dueAt, mailType, meta, smtpConfig: passedConfig } = parsed.data;
    if (!passedConfig || !passedConfig.user || !passedConfig.pass) {
      return res.status(400).json({
        success: false,
        configured: false,
        message: 'Chưa có thông tin Gmail và Mật khẩu ứng dụng trong Cài đặt → Gửi mail.',
      });
    }
    const activeConfig = {
      user: passedConfig.user,
      pass: passedConfig.pass.replace(/\s+/g, ''),
      host: passedConfig.host || 'smtp.gmail.com',
      port: passedConfig.port || 465,
      senderName: passedConfig.senderName || 'Buyo • Trợ lý Thu mua',
    };

    const cleanUser = sanitizeHeaderValue(String(activeConfig.user));
    const cleanTo = sanitizeHeaderValue(to);
    const cleanPass = String(activeConfig.pass).trim().replace(/\s+/g, '');
    const smtpHost = activeConfig.host || 'smtp.gmail.com';
    const hostCheck = await assertSafeSmtpHost(smtpHost);
    if (!hostCheck.safe) {
      logSecurityEvent('ssrf.smtp_blocked', {
        endpoint: pathname,
        host: sanitizeHeaderValue(smtpHost).slice(0, 100),
        ip: getClientIp(req),
      });
      return sendError(res, 400, 'ValidationError', hostCheck.reason);
    }

    const canonicalHost = hostCheck.host || smtpHost;
    const isGmail = canonicalHost.includes('gmail') || cleanUser.includes('@gmail.com');
    const primaryPort = Number(activeConfig.port) || (isGmail ? 465 : 587);
    if (!ALLOWED_SMTP_PORTS.has(primaryPort)) {
      return sendError(res, 400, 'ValidationError', 'Cổng SMTP không được hỗ trợ.');
    }
    const senderName = sanitizeHeaderValue(activeConfig.senderName || 'Buyo • Trợ lý Thu mua');

    const mailSubject = sanitizeHeaderValue(
      subject || `[Buyo] Nhắc việc: ${taskText || noteTitle || 'Thông báo từ hệ thống'}`
    );

    const mailHtml = buildReminderEmailHtml({
      content,
      taskText,
      noteTitle,
      subject: mailSubject,
      to: cleanTo,
      smtpHost: canonicalHost,
      smtpPort: primaryPort,
      dueAt,
      mailType,
      meta,
    });

    let lastSendErr = null;
    const ports = getSmtpPortCandidates(primaryPort);
    for (let i = 0; i < ports.length; i += 1) {
      const p = ports[i];
      const timeoutMs = i === 0 ? 15000 : 10000;
      const transporter = buildTransporter(
        canonicalHost,
        p,
        p === 465,
        cleanUser,
        cleanPass,
        timeoutMs,
        hostCheck.resolvedAddress
      );
      try {
        const delivery = await transporter.sendMail({
          from: { name: senderName, address: cleanUser },
          to: cleanTo,
          subject: mailSubject,
          html: mailHtml,
          text: content || taskText || noteTitle || 'Thông báo từ Buyo',
        });
        if (!Array.isArray(delivery.accepted) || delivery.accepted.length === 0) {
          return sendError(res, 400, 'DeliveryUnconfirmed', 'Máy chủ SMTP chưa xác nhận người nhận. Vui lòng kiểm tra thư đã gửi trước khi thử lại.');
        }
        return res.status(200).json({
          success: true,
          message: `Đã gửi email thành công tới ${cleanTo}`,
        });
      } catch (err) {
        lastSendErr = err;
        if (!isSafeSmtpPortFallback(err)) {
          break;
        }
      } finally {
        try {
          transporter.close();
        } catch (_) {}
      }
    }

    return res.status(400).json({
      success: false,
      message: isSmtpDeliveryUncertain(lastSendErr)
        ? 'Chưa thể xác nhận email đã được gửi hay chưa. Vui lòng kiểm tra thư đã gửi trước khi thử lại.'
        : mapSmtpErrorMessage(lastSendErr),
      ...(isSmtpDeliveryUncertain(lastSendErr) ? { error: 'DeliveryUnconfirmed' } : {}),
    });
  }

  const safePath = sanitizeHeaderValue(pathname).slice(0, 120);
  return sendError(res, 404, 'NotFound', `Endpoint ${safePath} không tồn tại`);
}

module.exports = {
  handleNotificationsRoute,
  isPrivateOrReservedIp,
  isAlternativeIpNotation,
  assertSafeSmtpHost,
  buildTransporter,
  isSafeSmtpPortFallback,
  isSmtpDeliveryUncertain,
  buildReminderEmailHtml,
  resolveMailType,
  formatRelativeDueBadge,
  parseListItemsFromText,
  sanitizeActionUrl,
  CANONICAL_MAIL_TYPES,
  MAIL_TYPE_THEMES,
};
