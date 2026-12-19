import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import {
  escapeHtml,
  containsHeaderInjection,
  sanitizeHeaderValue,
  checkRateLimit,
  prepareVercelRequest,
  sendError,
  parseZodError,
  getClientIp,
  logSecurityEvent,
} from '../_lib/http.js';

const ALLOWED_SMTP_PORTS = new Set([25, 465, 587, 2525]);
const MAX_SMTP_BUDGET_MS = 24000;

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
  .refine(
    (p) => ALLOWED_SMTP_PORTS.has(p),
    'Cổng SMTP không được hỗ trợ (chỉ chấp nhận 25, 465, 587, 2525)'
  );

const smtpHostSchema = z
  .string()
  .trim()
  .max(254)
  .refine(
    (h) =>
      !h ||
      (/^[a-zA-Z0-9.-]+$/.test(h) && !h.includes('..') && !h.startsWith('-') && !h.endsWith('-')),
    'Tên máy chủ SMTP chứa ký tự không hợp lệ'
  );

const verifySmtpSchema = z.object({
  user: noHeaderInjectionString(254, 'Email SMTP').pipe(
    z.string().trim().email('Email SMTP không hợp lệ')
  ),
  pass: z.string().min(1, 'Vui lòng cung cấp Mật khẩu ứng dụng (Google App Password).').max(200),
  host: smtpHostSchema.optional(),
  port: smtpPortSchema.optional(),
  senderName: noHeaderInjectionString(150, 'Tên người gửi')
    .transform((s) => s.trim())
    .optional(),
});

const sendEmailSchema = z.object({
  to: noHeaderInjectionString(254, 'Email người nhận').pipe(
    z.string().trim().email('Địa chỉ email người nhận không hợp lệ')
  ),
  subject: noHeaderInjectionString(500, 'Tiêu đề email')
    .transform((s) => s.trim())
    .optional(),
  content: z.string().max(50000).optional(),
  noteTitle: z.string().max(500).optional(),
  taskText: z.string().max(5000).optional(),
  dueAt: z.string().max(100).nullish(),
  smtpConfig: z
    .object({
      user: noHeaderInjectionString(254, 'Email SMTP').pipe(z.string().trim().email()),
      pass: z.string().min(1).max(200),
      host: smtpHostSchema.optional(),
      port: smtpPortSchema.optional(),
      senderName: noHeaderInjectionString(150, 'Tên người gửi')
        .transform((s) => s.trim())
        .optional(),
    })
    .optional(),
});

function isPrivateOrReservedIPv4Octets(a, b, c, d) {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) {
    return true;
  }
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function expandIPv6(ip) {
  const withoutZone = ip.split('%')[0].toLowerCase();
  if (!withoutZone || !withoutZone.includes(':')) return null;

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

function isAlternativeIpNotation(host) {
  const clean = String(host || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!clean) return false;
  if (/^(0x[0-9a-f]+|\d+)$/.test(clean)) return true;
  const parts = clean.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(0x[0-9a-f]+|\d+)$/.test(p))) {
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
    if (allZeroFirst5 && g[5] === 0 && g[6] === 0 && g[7] === 0) return true;
    if (allZeroFirst5 && g[5] === 0 && g[6] === 0 && g[7] === 1) return true;
    if (allZeroFirst5 && g[5] === 0xffff) {
      return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    if (allZeroFirst5 && g[5] === 0) {
      return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    if (g[0] === 0x0064 && g[1] === 0xff9b) {
      if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
        return isPrivateOrReservedIPv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
      }
      if (g[2] === 0x0001) return true;
    }
    if (g[0] === 0x2002) {
      if (isPrivateOrReservedIPv4Octets(g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff)) {
        return true;
      }
    }
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
    if ((g[0] & 0xff00) === 0xff00) return true;
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
    return false;
  }
  return true;
}

async function assertSafeSmtpHost(host) {
  const normalized = String(host || '')
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '');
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
    const preferred = records.find((r) => r.family === 4) || records[0];
    return { safe: true, resolvedAddress: preferred.address, host: normalized };
  } catch {
    return { safe: false, reason: 'Không thể phân giải tên miền máy chủ SMTP.' };
  }
}

function buildTransporter(host, port, secure, user, pass, timeoutMs, resolvedAddress) {
  return nodemailer.createTransport({
    host: resolvedAddress || host,
    port,
    secure,
    requireTLS: !secure && port === 587,
    auth: { user, pass },
    tls: { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 10000),
    socketTimeout: timeoutMs + 2000,
  });
}

function isSmtpAuthError(err) {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  return (
    code === 'EAUTH' ||
    msg.includes('Invalid login') ||
    msg.includes('535') ||
    msg.includes('Username and Password not accepted') ||
    msg.includes('Application-specific password required')
  );
}

function mapSmtpErrorMessage(err) {
  const msg = String(err?.message || '');
  const code = String(err?.code || '');
  if (isSmtpAuthError(err)) {
    return 'Google từ chối mật khẩu. Vui lòng tạo "Mật khẩu ứng dụng" (App Password 16 ký tự tại myaccount.google.com/apppasswords) thay vì mật khẩu thông thường.';
  }
  if (
    /^(ETIMEDOUT|ECONNREFUSED|ECONNRESET|ESOCKET|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN)$/.test(code) ||
    /ETIMEDOUT|ECONNREFUSED|ECONNRESET|Greeting never received|timeout/i.test(msg)
  ) {
    return 'Kết nối tới máy chủ Google Mail bị quá thời gian (Timeout) hoặc bị gián đoạn. Vui lòng thử lại sau vài giây.';
  }
  return 'Không thể xác thực với máy chủ gửi thư. Vui lòng kiểm tra lại cấu hình SMTP và Mật khẩu ứng dụng.';
}

function formatEditorialDate(date = new Date()) {
  try {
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
      const mb = isLast ? '0' : isGreeting ? '8px' : '12px';
      const weight = isGreeting ? '600' : '400';
      const color = isGreeting ? '#111113' : '#3A3A3F';
      const cls = isGreeting ? 'fm-primary' : 'fm-body-text';
      return `<p class="${cls}" style="margin:0 0 ${mb} 0;font-family:${fontStack};font-size:15px;font-weight:${weight};line-height:24px;color:${color};">${escapeHtml(line)}</p>`;
    })
    .join('\n');
}

function defangAutoLink(escapedStr) {
  return String(escapedStr || '')
    .replace(/\./g, '&#8203;.')
    .replace(/@/g, '&#8203;@');
}

function buildSpecRow({ label, valueHtml, isLast = false, fontText }) {
  const borderStyle = isLast ? '' : 'border-bottom:1px solid #EBEBF0;';
  const borderClass = isLast ? '' : 'fm-sep';
  return `
                <tr>
                  <td class="${borderClass}" style="padding:11px 0;${borderStyle}">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td class="fm-row-l fm-muted" valign="top" style="font-family:${fontText};font-size:13px;font-weight:500;line-height:20px;color:#6E6E73;padding-right:16px;white-space:nowrap;">
                          ${label}
                        </td>
                        <td class="fm-row-v fm-primary" align="right" valign="top" style="font-family:${fontText};font-size:13.5px;font-weight:500;line-height:20px;color:#111113;word-break:break-word;">
                          ${valueHtml}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>`;
}

function buildReminderEmailHtml({
  content,
  noteTitle,
  taskText,
  dueAt,
  subject,
  smtpHost,
  smtpPort,
  to,
}) {
  const safeNoteTitle = escapeHtml(noteTitle || '');
  const safeTaskText = escapeHtml(taskText || '');
  const safeSubject = escapeHtml(subject || 'Thông báo từ FM Workspace');
  const safeSmtpHost = defangAutoLink(escapeHtml(smtpHost || 'smtp.gmail.com'));
  const safeTo = defangAutoLink(escapeHtml(to || ''));
  const safePort = escapeHtml(String(smtpPort || 465));

  const workspaceUrl = 'https://fm-workspace.vercel.app';
  const logoUrl = `${workspaceUrl}/logo-circle.png`;

  const isTestEmail =
    !taskText &&
    !noteTitle &&
    /kiểm tra|kết nối|smtp|test/i.test(`${subject || ''} ${content || ''}`);
  const isOverdue = dueAt ? new Date(dueAt).getTime() < Date.now() : false;

  const sentInfo = formatEditorialDate(new Date());
  const dueInfo = dueAt ? formatEditorialDate(dueAt) : null;

  const FONT_TEXT =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  const FONT_DISPLAY =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  const FONT_MONO =
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace";

  const eyebrowLabel = isTestEmail
    ? 'XÁC NHẬN KẾT NỐI SMTP'
    : isOverdue
      ? 'QUÁ HẠN CẦN XỬ LÝ'
      : 'LỊCH NHẮC CÔNG VIỆC';

  const statusText = isTestEmail
    ? 'Đã kết nối'
    : isOverdue
      ? 'Cần xử lý'
      : 'Đang chờ';

  const accentHex = isTestEmail ? '#15803D' : isOverdue ? '#DC2626' : '#0071E3';
  const accentClass = isTestEmail ? 'fm-accent-green' : isOverdue ? 'fm-accent-red' : 'fm-accent-blue';
  const ctaBg = isOverdue ? '#DC2626' : '#0071E3';

  const headline = isTestEmail
    ? 'Kết nối Gmail SMTP đã sẵn sàng'
    : safeTaskText
      ? safeTaskText
      : safeNoteTitle || safeSubject;

  const preheaderText = isTestEmail
    ? `Kết nối Gmail SMTP (${smtpHost || 'smtp.gmail.com'}) đã xác thực thành công — Trợ Lý Thu Mua • Farmers Market.`
    : `${taskText || noteTitle || subject || 'Nhắc việc từ FM Workspace'}${dueInfo ? ` · Hạn: ${dueInfo.fullDate}` : ''}`;

  const bodyHtml = formatAppleBodyParagraphs(content, FONT_TEXT);

  const specRowsData = isTestEmail
    ? [
        {
          label: 'Trạng thái',
          valueHtml: `<span class="fm-accent-green" style="color:#15803D;font-weight:600;">Sẵn sàng &middot; Mã hóa TLS 1.2+</span>`,
        },
        {
          label: 'Máy chủ',
          valueHtml: `<span class="fm-primary" style="font-family:${FONT_MONO};font-size:12.5px;color:#111113;text-decoration:none;">${safeSmtpHost}</span>`,
        },
        {
          label: 'Bảo mật',
          valueHtml: `Cổng ${safePort} &middot; SSL/TLS`,
        },
        ...(safeTo
          ? [
              {
                label: 'Hộp thư nhận',
                valueHtml: `<span class="fm-primary" style="font-family:${FONT_MONO};font-size:12.5px;color:#111113;text-decoration:none;">${safeTo}</span>`,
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
        ...(dueInfo
          ? [
              {
                label: 'Thời hạn',
                valueHtml: `<span class="${isOverdue ? 'fm-accent-red' : 'fm-primary'}" style="color:${isOverdue ? '#DC2626' : '#111113'};font-weight:600;">${escapeHtml(dueInfo.fullDate)}${isOverdue ? ' &middot; Quá hạn' : ''}</span>`,
              },
            ]
          : []),
        ...(safeTo
          ? [
              {
                label: 'Người nhận',
                valueHtml: `<span class="fm-primary" style="font-family:${FONT_MONO};font-size:12.5px;color:#111113;text-decoration:none;">${safeTo}</span>`,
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

  const ctaLabel = isTestEmail ? 'Mở FM Workspace' : 'Mở ghi chú trong FM Workspace';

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
      body, .fm-canvas { background-color: #0B0B0D !important; color: #F5F5F7 !important; }
      .fm-sheet { background-color: #161618 !important; border-color: #2A2A2E !important; }
      .fm-sep { border-color: #2A2A2E !important; }
      .fm-primary { color: #F5F5F7 !important; }
      .fm-body-text { color: #D1D1D6 !important; }
      .fm-muted { color: #8E8E93 !important; }
      .fm-accent-green { color: #30D158 !important; }
      .fm-accent-blue { color: #4DA3FF !important; }
      .fm-accent-red { color: #FF6961 !important; }
      .fm-cta { background-color: ${isOverdue ? '#FF453A' : '#0A84FF'} !important; color: #FFFFFF !important; }
    }

    [data-ogsc] .fm-canvas { background-color: #0B0B0D !important; }
    [data-ogsc] .fm-sheet { background-color: #161618 !important; border-color: #2A2A2E !important; }
    [data-ogsc] .fm-sep { border-color: #2A2A2E !important; }
    [data-ogsc] .fm-primary { color: #F5F5F7 !important; }
    [data-ogsc] .fm-body-text { color: #D1D1D6 !important; }
    [data-ogsc] .fm-muted { color: #8E8E93 !important; }
    [data-ogsc] .fm-accent-green { color: #30D158 !important; }
    [data-ogsc] .fm-accent-blue { color: #4DA3FF !important; }
    [data-ogsc] .fm-accent-red { color: #FF6961 !important; }

    @media only screen and (max-width: 600px) {
      .fm-outer { padding: 16px 12px 24px 12px !important; }
      .fm-pad { padding-left: 20px !important; padding-right: 20px !important; }
      .fm-headline { font-size: 20px !important; line-height: 27px !important; }
      .fm-row-l, .fm-row-v { display: block !important; width: 100% !important; text-align: left !important; padding-right: 0 !important; }
      .fm-row-v { padding-top: 2px !important; }
      .fm-cta { display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; }
    }
  </style>
</head>
<body id="body" class="fm-canvas" style="margin:0;padding:0;background-color:#F5F5F7;font-family:${FONT_TEXT};color:#111113;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:transparent;">
    ${escapeHtml(preheaderText)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-canvas" style="background-color:#F5F5F7;width:100%;">
    <tr>
      <td align="center" class="fm-outer" style="padding:32px 16px 40px 16px;">

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-sheet" style="max-width:560px;width:100%;background-color:#FFFFFF;border:1px solid #E5E5EA;border-radius:12px;">

          <!-- Clean Brand Header -->
          <tr>
            <td class="fm-pad fm-sep" style="padding:22px 28px 18px 28px;border-bottom:1px solid #EBEBF0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:12px;">
                          <img src="${logoUrl}" width="36" height="36" alt="Farmers Market" style="display:block;width:36px;height:36px;border-radius:50%;border:0;outline:none;text-decoration:none;" />
                        </td>
                        <td valign="middle">
                          <div class="fm-primary" style="font-family:${FONT_DISPLAY};font-size:15px;font-weight:700;line-height:19px;letter-spacing:-0.015em;color:#111113;">
                            Farmers Market
                          </div>
                          <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12px;font-weight:400;line-height:16px;color:#6E6E73;margin-top:1px;">
                            FM Workspace
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle" style="white-space:nowrap;">
                    <span class="${accentClass}" style="font-family:${FONT_TEXT};font-size:12px;font-weight:600;line-height:16px;color:${accentHex};">
                      &#9679;&nbsp;${statusText}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td class="fm-pad" style="padding:26px 28px 28px 28px;">

              <div class="${accentClass}" style="font-family:${FONT_TEXT};font-size:11.5px;font-weight:700;line-height:16px;letter-spacing:0.04em;color:${accentHex};margin:0 0 8px 0;">
                ${eyebrowLabel}
              </div>

              <h1 class="fm-headline fm-primary" style="margin:0 0 16px 0;font-family:${FONT_DISPLAY};font-size:22px;font-weight:700;line-height:30px;letter-spacing:-0.02em;color:#111113;">
                ${headline}
              </h1>

              ${bodyHtml ? `<div style="margin:0 0 22px 0;">${bodyHtml}</div>` : ''}

              <!-- Flat Hairline Details -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fm-sep" style="width:100%;border-top:1px solid #EBEBF0;border-bottom:1px solid #EBEBF0;margin:0 0 24px 0;">
                ${specRowsHtml}
              </table>

              <!-- Flat Solid CTA -->
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left">
                    <a href="${workspaceUrl}" target="_blank" rel="noopener noreferrer" class="fm-cta" style="display:inline-block;padding:11px 22px;background-color:${ctaBg};color:#FFFFFF;font-family:${FONT_TEXT};font-size:14px;font-weight:600;line-height:20px;text-decoration:none;border-radius:8px;">
                      ${ctaLabel}
                    </a>
                  </td>
                </tr>
              </table>

            </td>
          </tr>

        </table>

        <!-- Quiet Footer -->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;margin-top:16px;">
          <tr>
            <td align="center" style="padding:0 16px;">
              <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12px;font-weight:400;line-height:18px;color:#6E6E73;">
                Farmers Market Vietnam &middot; Hệ thống nội bộ Trợ Lý Thu Mua
              </div>
              <div class="fm-muted" style="font-family:${FONT_TEXT};font-size:12px;font-weight:400;line-height:18px;color:#6E6E73;margin-top:2px;">
                Gửi tự động từ cấu hình SMTP cá nhân &middot;
                <a href="${workspaceUrl}" target="_blank" rel="noopener noreferrer" class="fm-muted" style="color:#6E6E73;text-decoration:underline;">fm-workspace.vercel.app</a>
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

function getPortCandidates(primaryPort) {
  if (primaryPort === 465) return [465, 587];
  if (primaryPort === 587) return [587, 465];
  if (primaryPort === 25) return [465, 587];
  return [primaryPort, 465];
}

export default async function handler(req, res) {
  try {
    return await handleRequest(req, res);
  } catch (err) {
    console.error('[api/notifications] Unhandled error:', err?.message || err);
    return res.status(500).json({
      success: false,
      message: 'Lỗi xử lý yêu cầu gửi thư phía máy chủ. Vui lòng thử lại sau vài giây.',
    });
  }
}

async function handleRequest(req, res) {
  const prep = prepareVercelRequest(req, res);
  if (prep.handled) return;
  const { method, body } = prep;

  const rawAction = Array.isArray(req.query?.action) ? req.query.action[0] : req.query?.action;
  const action = String(rawAction || '').trim().toLowerCase();

  if (action === 'smtp-status' && method === 'GET') {
    return res.status(200).json({
      success: true,
      configured: false,
      message: 'Cấu hình SMTP được lưu cục bộ trên trình duyệt của bạn.',
    });
  }

  if (action === 'verify-smtp' && method === 'POST') {
    if (!checkRateLimit(req, res, 'smtp:verify', { max: 15, windowMs: 10 * 60 * 1000 })) return;
    const parsed = verifySmtpSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join('; '),
      });
    }

    const cleanUser = sanitizeHeaderValue(parsed.data.user);
    const cleanPass = parsed.data.pass.replace(/\s+/g, '');
    const smtpHost = parsed.data.host || 'smtp.gmail.com';
    const hostCheck = await assertSafeSmtpHost(smtpHost);
    if (!hostCheck.safe) {
      logSecurityEvent('ssrf.smtp_blocked', {
        endpoint: `/notifications/${action}`,
        host: sanitizeHeaderValue(smtpHost).slice(0, 100),
        ip: getClientIp(req),
      });
      return res.status(400).json({ success: false, message: hostCheck.reason });
    }

    const primaryPort = parsed.data.port || 465;
    const ports = getPortCandidates(primaryPort);
    let lastErr = null;

    for (let i = 0; i < ports.length; i += 1) {
      const p = ports[i];
      const transporter = buildTransporter(
        smtpHost,
        p,
        p === 465,
        cleanUser,
        cleanPass,
        i === 0 ? 10000 : 9000,
        hostCheck.resolvedAddress
      );
      try {
        await transporter.verify();
        return res.status(200).json({
          success: true,
          configured: true,
          smtpHost,
          smtpPort: p,
          smtpUser: cleanUser,
          senderName: sanitizeHeaderValue(parsed.data.senderName || 'Trợ Lý Thu Mua • Farmers Market'),
          message: 'Xác thực và kết nối máy chủ gửi thư SMTP thành công!',
        });
      } catch (err) {
        lastErr = err;
        if (isSmtpAuthError(err)) break;
      } finally {
        try {
          transporter.close();
        } catch {
          // ignore
        }
      }
    }

    return res.status(400).json({
      success: false,
      message: mapSmtpErrorMessage(lastErr),
    });
  }

  if ((action === 'send-reminder-email' || action === 'test-email') && method === 'POST') {
    if (!checkRateLimit(req, res, 'smtp:send', { max: 20, windowMs: 10 * 60 * 1000 })) return;
    const parsed = sendEmailSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: parsed.error.issues.map((i) => i.message).join('; '),
      });
    }

    const { to, subject, content, noteTitle, taskText, dueAt, smtpConfig } = parsed.data;
    if (!smtpConfig || !smtpConfig.user || !smtpConfig.pass) {
      return res.status(400).json({
        success: false,
        configured: false,
        message: 'Chưa có thông tin Gmail và Mật khẩu ứng dụng trong Cài đặt → Gửi mail.',
      });
    }

    const cleanUser = sanitizeHeaderValue(smtpConfig.user);
    const cleanTo = sanitizeHeaderValue(to);
    const cleanPass = smtpConfig.pass.trim().replace(/\s+/g, '');
    const smtpHost = smtpConfig.host || 'smtp.gmail.com';
    const hostCheck = await assertSafeSmtpHost(smtpHost);
    if (!hostCheck.safe) {
      logSecurityEvent('ssrf.smtp_blocked', {
        endpoint: `/notifications/${action}`,
        host: sanitizeHeaderValue(smtpHost).slice(0, 100),
        ip: getClientIp(req),
      });
      return res.status(400).json({ success: false, message: hostCheck.reason });
    }

    const primaryPort = Number(smtpConfig.port) || 465;
    const senderName = sanitizeHeaderValue(smtpConfig.senderName || 'Trợ Lý Thu Mua • Farmers Market');
    const mailSubject = sanitizeHeaderValue(
      subject || `[FM Workspace] Nhắc việc: ${taskText || noteTitle || 'Thông báo từ hệ thống'}`
    );
    const mailHtml = buildReminderEmailHtml({
      content,
      taskText,
      noteTitle,
      subject: mailSubject,
      to: cleanTo,
      smtpHost,
      smtpPort: primaryPort,
      dueAt,
    });
    const ports = getPortCandidates(primaryPort);
    let lastErr = null;

    for (let i = 0; i < ports.length; i += 1) {
      const p = ports[i];
      const transporter = buildTransporter(
        smtpHost,
        p,
        p === 465,
        cleanUser,
        cleanPass,
        i === 0 ? 10000 : 9000,
        hostCheck.resolvedAddress
      );
      try {
        await transporter.sendMail({
          from: { name: senderName, address: cleanUser },
          to: cleanTo,
          subject: mailSubject,
          html: mailHtml,
          text: content || taskText || noteTitle || 'Thông báo từ FM Workspace',
        });
        return res.status(200).json({
          success: true,
          message: `Đã gửi email thành công tới ${cleanTo}`,
        });
      } catch (err) {
        lastErr = err;
        if (isSmtpAuthError(err)) break;
      } finally {
        try {
          transporter.close();
        } catch {
          // ignore
        }
      }
    }

    return res.status(400).json({
      success: false,
      message: mapSmtpErrorMessage(lastErr),
    });
  }

  const safeAction = String(action || '').replace(/[\r\n\x00-\x1f\x7f<>]/g, '').slice(0, 80);
  return res.status(404).json({ success: false, message: `Endpoint /notifications/${safeAction} không tồn tại` });
}
