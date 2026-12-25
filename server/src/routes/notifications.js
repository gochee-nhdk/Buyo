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

const ALLOWED_MAIL_TYPES = [
  'smtp_test',
  'overdue_urgent',
  'due_soon_today',
  'task_reminder',
  'note_reminder',
  'summary_digest',
];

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
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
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
    auth: { user, pass },
    tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 9000),
    socketTimeout: timeoutMs + 2000,
  });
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

function parseListItemsFromText(rawText) {
  const normalized = String(rawText || '').trim();
  if (!normalized) return { introLines: [], items: [] };
  const lines = normalized
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const introLines = [];
  const items = [];
  for (const line of lines) {
    const checkedMatch = line.match(/^(?:☑|✓|✔|\[[xX]\])\s+(.+)$/);
    if (checkedMatch) {
      items.push({ text: checkedMatch[1].trim(), checked: true, marker: 'checked' });
      continue;
    }
    const uncheckedMatch = line.match(/^(?:☐|\[\s?\])\s+(.+)$/);
    if (uncheckedMatch) {
      items.push({ text: uncheckedMatch[1].trim(), checked: false, marker: 'unchecked' });
      continue;
    }
    const bulletMatch = line.match(/^(?:[-•*]|\d{1,3}[.)])\s+(.+)$/);
    if (bulletMatch) {
      items.push({ text: bulletMatch[1].trim(), checked: false, marker: 'bullet' });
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

function resolveMailType({ mailType, content, noteTitle, taskText, dueAt, subject, nowMs = Date.now() }) {
  if (mailType && ALLOWED_MAIL_TYPES.includes(mailType)) {
    return mailType;
  }
  const combined = `${subject || ''} ${noteTitle || ''} ${content || ''}`;
  const isTestEmail =
    !taskText &&
    /(?:kiểm tra\s*(?:kết nối|smtp|email|mail)|kết nối[^\n]{0,40}smtp|smtp[^\n]{0,40}sẵn sàng|gửi mail tự động đã sẵn sàng|\btest\s*(?:smtp|email|mail|kết nối)\b|\bsmtp\s*test\b)/i.test(
      combined
    );
  if (isTestEmail) return 'smtp_test';

  const rel = formatRelativeDueBadge(dueAt, nowMs);
  if (rel?.state === 'overdue') return 'overdue_urgent';
  if (rel?.state === 'due_soon') return 'due_soon_today';

  if (!taskText) {
    const { items } = parseListItemsFromText(content);
    const isDigestHeading = /(?:tổng hợp|báo cáo nhanh|danh sách|đơn po|digest|summary)/i.test(
      `${subject || ''} ${noteTitle || ''}`
    );
    if (items.length >= 2 || (isDigestHeading && items.length >= 1)) {
      return 'summary_digest';
    }
  }

  if (taskText && String(taskText).trim()) return 'task_reminder';
  return 'note_reminder';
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

function buildScannableListPanel(items, fontText, accentHex) {
  if (!Array.isArray(items) || items.length === 0) return '';
  const rows = items
    .slice(0, 30)
    .map((item, idx) => {
      const isLast = idx === Math.min(items.length, 30) - 1;
      const sepStyle = isLast ? '' : 'border-bottom:1px solid #E5E5EA;';
      const sepClass = isLast ? '' : 'fm-sep';
      const glyph = item.marker === 'checked' ? '&#10003;' : item.marker === 'unchecked' ? '&#9744;' : '&bull;';
      const glyphColor = item.marker === 'checked' ? '#1D8348' : accentHex;
      const textStyle = item.checked
        ? 'text-decoration:line-through;color:#86868B;'
        : 'color:#1D1D1F;';
      const textClass = item.checked ? 'fm-muted' : 'fm-body-text';
      return `
                <tr>
                  <td class="${sepClass}" style="padding:11px 0;${sepStyle}">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="top" width="22" style="font-family:${fontText};font-size:14px;font-weight:600;line-height:22px;color:${glyphColor};padding-right:8px;">
                          ${glyph}
                        </td>
                        <td class="${textClass}" valign="top" style="font-family:${fontText};font-size:14.5px;font-weight:400;line-height:22px;letter-spacing:-0.01em;${textStyle}word-break:break-word;">
                          ${escapeHtml(item.text)}
                        </td>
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
  smtp_test: {
    statusLabel: 'Đã kết nối',
    accentLight: '#1D8348',
    accentDark: '#30D158',
    accentClass: 'fm-accent-green',
    pillBgLight: '#EBF8F0',
    pillBgDark: '#132B1D',
    pillClass: 'fm-pill-green',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Mở Buyo',
  },
  overdue_urgent: {
    statusLabel: 'Quá hạn',
    accentLight: '#D70015',
    accentDark: '#FF453A',
    accentClass: 'fm-accent-red',
    pillBgLight: '#FFF1F0',
    pillBgDark: '#351416',
    pillClass: 'fm-pill-red',
    ctaBgLight: '#D70015',
    ctaBgDark: '#FF453A',
    ctaLabel: 'Xử lý ngay trong Buyo',
  },
  due_soon_today: {
    statusLabel: 'Sắp đến hạn',
    accentLight: '#C93400',
    accentDark: '#FF9F0A',
    accentClass: 'fm-accent-amber',
    pillBgLight: '#FFF5EB',
    pillBgDark: '#332010',
    pillClass: 'fm-pill-amber',
    ctaBgLight: '#C93400',
    ctaBgDark: '#FF9F0A',
    ctaLabel: 'Xem trong Buyo',
  },
  task_reminder: {
    statusLabel: 'Nhắc việc',
    accentLight: '#0071E3',
    accentDark: '#2997FF',
    accentClass: 'fm-accent-blue',
    pillBgLight: '#EDF5FF',
    pillBgDark: '#12263A',
    pillClass: 'fm-pill-blue',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Mở đầu việc trong Buyo',
  },
  note_reminder: {
    statusLabel: 'Ghi chú',
    accentLight: '#0071E3',
    accentDark: '#2997FF',
    accentClass: 'fm-accent-blue',
    pillBgLight: '#EDF5FF',
    pillBgDark: '#12263A',
    pillClass: 'fm-pill-blue',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Mở ghi chú trong Buyo',
  },
  summary_digest: {
    statusLabel: 'Tổng hợp',
    accentLight: '#5856D6',
    accentDark: '#BF5AF2',
    accentClass: 'fm-accent-indigo',
    pillBgLight: '#F2F1FE',
    pillBgDark: '#231F3D',
    pillClass: 'fm-pill-indigo',
    ctaBgLight: '#0071E3',
    ctaBgDark: '#0A84FF',
    ctaLabel: 'Xem danh sách trong Buyo',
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
  const resolvedType = resolveMailType({ mailType, content, noteTitle, taskText, dueAt, subject, nowMs: effectiveNow });
  const theme = MAIL_TYPE_THEMES[resolvedType] || MAIL_TYPE_THEMES.note_reminder;
  const isTestEmail = resolvedType === 'smtp_test';
  const isOverdue = resolvedType === 'overdue_urgent';
  const isDueSoon = resolvedType === 'due_soon_today';

  const safeNoteTitle = escapeHtml(noteTitle || '');
  const safeTaskText = escapeHtml(taskText || '');
  const safeSubject = escapeHtml(subject || 'Thông báo từ Buyo');
  const safeSmtpHost = defangAutoLink(escapeHtml(smtpHost || 'smtp.gmail.com'));
  const safeTo = defangAutoLink(escapeHtml(to || ''));
  const safePort = escapeHtml(String(smtpPort || 465));

  const workspaceUrl = 'https://buyo-studio.vercel.app';
  const logoUrl = `${workspaceUrl}/logo-circle.png?v=4`;

  const sentInfo = formatEditorialDate(new Date(effectiveNow));
  const dueInfo = dueAt ? formatEditorialDate(dueAt) : null;
  const relDue = formatRelativeDueBadge(dueAt, effectiveNow);

  const FONT_TEXT =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif";
  const FONT_DISPLAY =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif";

  const headline = isTestEmail
    ? 'Kết nối Gmail SMTP đã sẵn sàng'
    : safeTaskText
      ? safeTaskText
      : safeNoteTitle || safeSubject;

  const parsedBody = parseListItemsFromText(content);
  const useScannableList = !isTestEmail && parsedBody.items.length >= 2;
  const introHtml = useScannableList
    ? formatAppleBodyParagraphs(parsedBody.introLines.join('\n'), FONT_TEXT)
    : formatAppleBodyParagraphs(content, FONT_TEXT);
  const scannableListHtml = useScannableList
    ? buildScannableListPanel(parsedBody.items, FONT_TEXT, theme.accentLight)
    : '';

  const itemCount = meta?.itemCount ?? (useScannableList ? parsedBody.items.length : 0);

  const preheaderText =
    resolvedType === 'smtp_test'
      ? `Kết nối Gmail SMTP (${smtpHost || 'smtp.gmail.com'}) đã xác thực thành công - Buyo.`
      : resolvedType === 'overdue_urgent'
        ? `${relDue?.label || 'Quá hạn'}: ${taskText || noteTitle || subject || 'Nhắc việc'} - cần xử lý ngay trên Buyo.`
        : resolvedType === 'due_soon_today'
          ? `${relDue?.label || 'Sắp đến hạn'}: ${taskText || noteTitle || subject || 'Nhắc việc'} - Buyo.`
          : resolvedType === 'summary_digest'
            ? `Tổng hợp ${itemCount || parsedBody.items.length} mục: ${noteTitle || subject || 'Buyo'}.`
            : resolvedType === 'task_reminder'
              ? `Nhắc việc: ${taskText}${dueInfo ? ` · Hạn: ${dueInfo.fullDate}` : ''}`
              : `${noteTitle || subject || 'Ghi chú từ Buyo'}${dueInfo ? ` · Hạn: ${dueInfo.fullDate}` : ''}`;

  // Prominent Callout Banner for Overdue / Due Soon / Task Focus
  let calloutBannerHtml = '';
  if ((isOverdue || isDueSoon) && relDue) {
    const calloutTitle = isOverdue ? 'Cần xử lý ngay' : 'Sắp đến hạn';
    const calloutSub = dueInfo ? `Thời hạn: ${escapeHtml(dueInfo.fullDate)} (GMT+7)` : '';
    calloutBannerHtml = `
          <tr>
            <td style="padding:0 0 20px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${theme.pillClass}" style="width:100%;background-color:${theme.pillBgLight};border-radius:12px;">
                <tr>
                  <td style="padding:14px 18px;">
                    <div class="${theme.accentClass}" style="font-family:${FONT_DISPLAY};font-size:15px;font-weight:600;line-height:21px;letter-spacing:-0.014em;color:${theme.accentLight};">
                      ${escapeHtml(relDue.label)} &middot; ${calloutTitle}
                    </div>
                    ${calloutSub ? `<div class="fm-muted" style="font-family:${FONT_TEXT};font-size:13px;font-weight:400;line-height:19px;color:#6E6E73;margin-top:3px;">${calloutSub}</div>` : ''}
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;
  } else if (resolvedType === 'task_reminder' && safeTaskText) {
    calloutBannerHtml = `
          <tr>
            <td style="padding:0 0 20px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-pill-blue" style="width:100%;background-color:#EDF5FF;border-radius:12px;">
                <tr>
                  <td style="padding:14px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="top" width="24" class="fm-accent-blue" style="font-family:${FONT_TEXT};font-size:16px;font-weight:600;line-height:22px;color:#0071E3;padding-right:8px;">&#9744;</td>
                        <td valign="top">
                          <div class="fm-primary" style="font-family:${FONT_TEXT};font-size:14.5px;font-weight:600;line-height:21px;color:#1D1D1F;">${safeTaskText}</div>
                          ${safeNoteTitle ? `<div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12.5px;font-weight:400;line-height:18px;color:#6E6E73;margin-top:3px;">Thuộc ghi chú: ${safeNoteTitle}</div>` : ''}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>`;
  }

  const specRowsData = isTestEmail
    ? [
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
      ]
    : [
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
        ...(resolvedType === 'summary_digest' && itemCount > 0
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
      .fm-sep { border-color: #3A3A3C !important; }
      .fm-primary { color: #F5F5F7 !important; }
      .fm-body-text { color: #E5E5EA !important; }
      .fm-muted { color: #98989D !important; }
      .fm-accent-green { color: #30D158 !important; }
      .fm-accent-blue { color: #2997FF !important; }
      .fm-accent-red { color: #FF453A !important; }
      .fm-accent-amber { color: #FF9F0A !important; }
      .fm-accent-indigo { color: #BF5AF2 !important; }
      .fm-pill-green { background-color: #132B1D !important; }
      .fm-pill-blue { background-color: #12263A !important; }
      .fm-pill-red { background-color: #351416 !important; }
      .fm-pill-amber { background-color: #332010 !important; }
      .fm-pill-indigo { background-color: #231F3D !important; }
      .fm-cta { background-color: ${theme.ctaBgDark} !important; color: #FFFFFF !important; }
      .fm-cta span { color: #FFFFFF !important; }
    }

    [data-ogsc] .fm-canvas { background-color: #1C1C1E !important; }
    [data-ogsc] .fm-panel { background-color: #2C2C2E !important; }
    [data-ogsc] .fm-sep { border-color: #3A3A3C !important; }
    [data-ogsc] .fm-primary { color: #F5F5F7 !important; }
    [data-ogsc] .fm-body-text { color: #E5E5EA !important; }
    [data-ogsc] .fm-muted { color: #98989D !important; }
    [data-ogsc] .fm-accent-green { color: #30D158 !important; }
    [data-ogsc] .fm-accent-blue { color: #2997FF !important; }
    [data-ogsc] .fm-accent-red { color: #FF453A !important; }
    [data-ogsc] .fm-accent-amber { color: #FF9F0A !important; }
    [data-ogsc] .fm-accent-indigo { color: #BF5AF2 !important; }
    [data-ogsc] .fm-pill-green { background-color: #132B1D !important; }
    [data-ogsc] .fm-pill-blue { background-color: #12263A !important; }
    [data-ogsc] .fm-pill-red { background-color: #351416 !important; }
    [data-ogsc] .fm-pill-amber { background-color: #332010 !important; }
    [data-ogsc] .fm-pill-indigo { background-color: #231F3D !important; }
    [data-ogsc] .fm-cta span { color: #FFFFFF !important; }

    @media only screen and (max-width: 600px) {
      .fm-outer { padding: 24px 18px 32px 18px !important; }
      .fm-headline { font-size: 22px !important; line-height: 28px !important; }
      .fm-panel-pad { padding: 4px 16px !important; }
      .fm-row-l, .fm-row-v { display: block !important; width: 100% !important; text-align: left !important; padding-right: 0 !important; }
      .fm-row-v { padding-top: 2px !important; }
      .fm-cta { display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; }
    }
  </style>
</head>
<body id="body" class="fm-canvas" data-mail-type="${resolvedType}" style="margin:0;padding:0;background-color:#FFFFFF;font-family:${FONT_TEXT};color:#1D1D1F;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:transparent;">
    ${escapeHtml(preheaderText)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-canvas" style="background-color:#FFFFFF;width:100%;">
    <tr>
      <td align="center" class="fm-outer" style="padding:36px 24px 40px 24px;">

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">

          <!-- Apple-style Minimal Brand Bar with Tinted Status Pill -->
          <tr>
            <td style="padding:0 0 28px 0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:10px;">
                          <img src="${logoUrl}" width="32" height="32" alt="Buyo" style="display:block;width:32px;height:32px;border-radius:50%;border:0;outline:none;text-decoration:none;" />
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
                      ${theme.statusLabel}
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

          <!-- Contextual Callout Banner (Overdue / Due Soon / Task Focus) -->
          ${calloutBannerHtml}

          <!-- Clean Editorial Body -->
          ${introHtml ? `<tr><td style="padding:0 0 ${scannableListHtml ? '16px' : '24px'} 0;">${introHtml}</td></tr>` : ''}

          <!-- Scannable Apple Checklist / Itemized Panel -->
          ${scannableListHtml ? `<tr><td style="padding:0 0 24px 0;">${scannableListHtml}</td></tr>` : ''}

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
            <td style="padding:0 0 36px 0;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left">
                    <a href="${workspaceUrl}" target="_blank" rel="noopener noreferrer" class="fm-cta" style="display:inline-block;padding:11px 24px;background-color:${theme.ctaBgLight};color:#FFFFFF !important;font-family:${FONT_TEXT};font-size:14px;font-weight:500;line-height:20px;letter-spacing:-0.01em;text-decoration:none;border-radius:980px;">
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
                <a href="${workspaceUrl}" target="_blank" rel="noopener noreferrer" class="fm-accent-blue" style="color:#0071E3;text-decoration:none;"><span style="color:#0071E3;text-decoration:none;">buyo-studio.vercel.app</span></a>.
              </div>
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
        await transporter.sendMail({
          from: { name: senderName, address: cleanUser },
          to: cleanTo,
          subject: mailSubject,
          html: mailHtml,
          text: content || taskText || noteTitle || 'Thông báo từ Buyo',
        });
        return res.status(200).json({
          success: true,
          message: `Đã gửi email thành công tới ${cleanTo}`,
        });
      } catch (err) {
        lastSendErr = err;
        if (isSmtpAuthError(err)) {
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
      message: mapSmtpErrorMessage(lastSendErr),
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
  buildReminderEmailHtml,
  resolveMailType,
  formatRelativeDueBadge,
  parseListItemsFromText,
};
