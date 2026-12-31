export interface SmartOcrChip {
  type: 'url' | 'email' | 'phone' | 'store' | 'money' | 'date' | 'bank';
  label: string;
  value: string;
}

const AMBIGUOUS_CODE_EXTS = new Set(['sh', 'cc', 'so', 'pl']);

const KNOWN_SHORT_DOMAINS = new Set([
  'zalo.me',
  't.me',
  'fb.me',
  'wa.me',
  'm.me',
  'youtu.be',
  'goo.gl',
  'g.co',
  'bit.ly',
  'lnkd.in',
  'aka.ms',
  'shp.ee',
  'fb.com',
]);

const NON_PHONE_PREFIX_RE =
  /(?:^|[\s|;,([{-])(?:MST|Mã\s*số\s*thuế|Tax(?:\s*ID)?|STK|Số\s*TK|Tài\s*khoản|Account|CCCD|CMND|Passport|PO|SKU|Barcode|Mã\s*vạch|Mã\s*đơn|Order|Invoice|Số\s*HĐ|HĐ|VCB|Vietcombank|TCB|Techcombank|MB|MBBank|ACB|BIDV|VPBank|TPBank|VietinBank|Agribank|Sacombank|VIB|HDBank|OCB|MSB|SHB|Eximbank)\s*[:.#-]*\s*$/i;

const URL_TRAILING_PUNCT = new Set(['.', ',', ';', ':', '!', '?', '…', '"', "'", ']', '}', '>']);

function stripTrailingChars(input: string, chars: Set<string>): string {
  let end = input.length;
  while (end > 0 && chars.has(input[end - 1])) {
    end -= 1;
  }
  return end === input.length ? input : input.slice(0, end);
}

function stripTrailingSlashes(input: string): string {
  let end = input.length;
  while (end > 0 && input.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === input.length ? input : input.slice(0, end);
}

function trimBalancedUrlEnd(raw: string): string {
  let out = stripTrailingChars(raw, URL_TRAILING_PUNCT);
  while (out.endsWith(')')) {
    const opens = (out.match(/\(/g) || []).length;
    const closes = (out.match(/\)/g) || []).length;
    if (closes > opens) {
      out = stripTrailingChars(out.slice(0, -1), URL_TRAILING_PUNCT);
    } else {
      break;
    }
  }
  return out;
}

/**
 * Extracts actionable Smart Entities (URLs, Emails, Vietnamese & International Phones/Hotlines,
 * FM/FF store codes, Money, Bank/Tax IDs, Dates) from recognized OCR or note text.
 * Repairs common OCR glitches: fullwidth punctuation, wrapped multi-line URLs/emails,
 * spaces around @/dots/schemes, and O/0 or l/1 confusions after phone labels.
 */
export function extractSmartChipsFromText(fullText: string, options?: { unverifiedOcr?: boolean }): SmartOcrChip[] {
  if (!fullText || !fullText.trim()) return [];
  const chips: SmartOcrChip[] = [];
  const seen = new Set<string>();
  const perTypeCount: Record<SmartOcrChip['type'], number> = {
    url: 0,
    email: 0,
    phone: 0,
    store: 0,
    money: 0,
    date: 0,
    bank: 0,
  };

  const pushUnique = (chip: SmartOcrChip) => {
    const normVal =
      chip.type === 'url'
        ? stripTrailingSlashes(chip.value.toLowerCase())
        : chip.value.toLowerCase();
    const key = `${chip.type}::${normVal}`;
    if (seen.has(key) || perTypeCount[chip.type] >= 12 || chips.length >= 36) return;
    seen.add(key);
    perTypeCount[chip.type] += 1;
    chips.push(chip);
  };

  // 0. Normalize invisible chars, fullwidth OCR punctuation, wrapped URLs/emails, and OCR spacing glitches
  const normalized = fullText
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/＠/g, '@')
    .replace(/．/g, '.')
    .replace(/：/g, ':')
    .replace(/／/g, '/')
    .replace(/＋/g, '+')
    .replace(/[\u2013\u2014−]/g, '-')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    // Rejoin multi-line wrapped emails (e.g. "user.name@\nexample.vn" or "user.name\n@example.vn")
    .replace(/([a-zA-Z0-9._%+-]+@)\r?\n\s*([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)/g, '$1$2')
    .replace(/([a-zA-Z0-9._%+-]+)\r?\n\s*(@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)/g, '$1$2')
    // Rejoin multi-line wrapped URLs (continuation right after /, ?, &, =, -, _ on an http(s) line)
    .replace(/(https?:\/\/[^\s]*[/?&=\-_])\r?\n\s*([a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%-]+)/g, '$1$2')
    // Repair OCR spaces inside email local-part dots and around @ / domain dots
    .replace(
      /([a-zA-Z0-9_%+-]+(?:\s*\.\s*[a-zA-Z0-9_%+-]+)*)\s*@\s*([a-zA-Z0-9-]+(?:\s*\.\s*[a-zA-Z0-9-]+)+)/g,
      (_m, u: string, d: string) => `${u.replace(/\s+/g, '')}@${d.replace(/\s+/g, '')}`
    )
    // Repair OCR protocol & www glitches (htttps://, http;//, https : / / , www , example)
    .replace(/h\s*t\s*t\s*t?\s*p\s*(s?)\s*[:;]\s*[/\\]\s*[/\\]\s*/gi, (_m, s: string) =>
      s ? 'https://' : 'http://'
    )
    .replace(/\bwww\s*[.,]\s*([a-zA-Z0-9-]+)/gi, 'www.$1')
    // Repair OCR spaces around dots in hostnames with scheme (e.g. https://fm-workspace . vercel . app/path)
    .replace(
      /(https?:\/\/[a-zA-Z0-9-]+(?:\s*\.\s*[a-zA-Z0-9-]+)+)/gi,
      (m) => m.replace(/\s+/g, '')
    )
    // Strip mailto: prefix cleanly so the email itself is extracted cleanly
    .replace(/\bmailto:\s*/gi, '');

  // 1. Emails (extract first so their domains are not duplicated as bare URLs)
  const emailDomains = new Set<string>();
  const emailMatches =
    normalized.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+/g) ?? [];
  for (const rawEmail of emailMatches) {
    if (rawEmail.includes('..') || rawEmail.endsWith('…')) continue;
    const cleaned = rawEmail.replace(/^[.]+|[.,;:!?)"']+$/g, '').toLowerCase();
    const parts = cleaned.split('@');
    const tld = parts[1]?.split('.').pop() ?? '';
    if (
      parts.length === 2 &&
      parts[0].length >= 1 &&
      !parts[0].endsWith('.') &&
      parts[1].includes('.') &&
      /^[a-z]{2,14}$/.test(tld)
    ) {
      emailDomains.add(parts[1]);
      pushUnique({ type: 'email', label: cleaned, value: cleaned });
    }
  }

  const isValidDnsHostname = (host: string): boolean => {
    if (!host || !host.includes('.') || host.startsWith('-') || host.endsWith('-')) return false;
    const labels = host.split('.');
    return labels.every((lbl) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(lbl));
  };

  // 2. Full URLs (http:// or https://)
  const fullUrlHosts = new Set<string>();
  const capturedUrlEntries: Array<{ host: string; path: string }> = [];
  const urlMatches = normalized.match(/https?:\/\/[^\s<>"'\u201C\u201D\u2018\u2019]+/gi) ?? [];
  for (const raw of urlMatches) {
    const cleaned = trimBalancedUrlEnd(raw);
    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (!isValidDnsHostname(host)) continue;
      fullUrlHosts.add(host);
      const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      capturedUrlEntries.push({ host, path: pathPart.toLowerCase() });
      const label = `${host}${pathPart.length > 26 ? `${pathPart.slice(0, 26)}…` : pathPart}`;
      pushUnique({ type: 'url', label, value: cleaned });
    } catch {
      // Ignore invalid URL
    }
  }

  // 2b. Bare domains without protocol (e.g. fm-workspace.vercel.app, zalo.me/g/abc, forms.gle/..., youtu.be/...)
  const textWithoutEmailsAndUrls = normalized
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+/g, ' ')
    .replace(/https?:\/\/[^\s<>"'\u201C\u201D\u2018\u2019]+/gi, ' ');
  const bareDomainMatches =
    textWithoutEmailsAndUrls.match(
      /(?<![@/\w.-])(?:www\.)?[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.(?:com|vn|net|org|app|io|me|co|edu|gov|gg|ly|gle|dev|ai|gl|be|to|sh|tv|cc|info|biz|site|store|shop|cloud|tech|page|link|xyz|pro|online|digital|agency|studio|design|news|blog|media|live|vip|top|asia|us|uk|jp|kr|sg|au|ca|de|fr|tw|hk|cn|th|my|id|ph|eu|in|ee|ms|so|fm|im|it|es|nl|ch|se|pl|br|nz)(?:\.(?:vn|uk|au|sg|tw|jp|kr|hk|cn|th|my|id|ph|in|nz|br|mx|za))?(?:\/[^\s<>"'\u201C\u201D\u2018\u2019]*)?/gi
    ) ?? [];
  for (const rawBare of bareDomainMatches) {
    const cleaned = trimBalancedUrlEnd(rawBare);
    if (cleaned.length < 4 || cleaned.includes('..') || emailDomains.has(cleaned.toLowerCase())) continue;
    const lowerClean = cleaned.toLowerCase();
    const hasPath = lowerClean.includes('/');
    const hostOnly = (hasPath ? lowerClean.slice(0, lowerClean.indexOf('/')) : lowerClean).replace(/^www\./, '');
    if (!isValidDnsHostname(hostOnly)) continue;
    const hostLabels = hostOnly.split('.');
    const ext = hostLabels[hostLabels.length - 1] ?? '';
    // Avoid false positives on code/script filenames like deploy.sh, main.cc, lib.so, script.pl
    if (
      !lowerClean.startsWith('www.') &&
      !hasPath &&
      hostLabels.length === 2 &&
      AMBIGUOUS_CODE_EXTS.has(ext) &&
      !KNOWN_SHORT_DOMAINS.has(hostOnly)
    ) {
      continue;
    }
    const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    try {
      const parsed = new URL(withProto);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (!isValidDnsHostname(host)) continue;
      const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      // Skip bare homepage duplicate or truncated subdomain suffix of an already-captured URL
      if (!pathPart && fullUrlHosts.has(host)) continue;
      if (
        capturedUrlEntries.some(
          (entry) =>
            entry.host.endsWith(`.${host}`) &&
            (entry.path === pathPart.toLowerCase() || (!pathPart && entry.path.length > 0))
        )
      ) {
        continue;
      }
      capturedUrlEntries.push({ host, path: pathPart.toLowerCase() });
      const label = `${host}${pathPart.length > 26 ? `${pathPart.slice(0, 26)}…` : pathPart}`;
      pushUnique({ type: 'url', label, value: withProto });
    } catch {
      // Ignore invalid domain
    }
  }

  // 3. Vietnamese & International phone numbers with OCR digit repair + anti-false-positive context guard
  const formatPhoneDisplay = (digits: string): string => {
    const clean = (digits || '').replace(/[\u200B-\u200D\uFEFF\s./()_-]/g, '');
    if (clean.startsWith('+') && !clean.startsWith('+84')) {
      return clean.replace(/^(\+\d{1,3})(\d{3})(\d{3})(\d+)$/, '$1 $2 $3 $4');
    }
    let local = clean;
    if (local.startsWith('+840')) local = `0${local.slice(4)}`;
    else if (local.startsWith('+84')) local = `0${local.slice(3)}`;
    else if (local.startsWith('00840')) local = `0${local.slice(5)}`;
    else if (local.startsWith('0084')) local = `0${local.slice(4)}`;
    else if (local.startsWith('840') && local.length >= 12) local = `0${local.slice(3)}`;
    else if (local.startsWith('84') && local.length >= 11) local = `0${local.slice(2)}`;
    if (/^(?:1800|1900)\d{4,6}$/.test(local)) {
      return local.length === 8
        ? `${local.slice(0, 4)} ${local.slice(4)}`
        : `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`.trim();
    }
    if (local.length === 10) {
      return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
    }
    if (local.length === 11 && local.startsWith('02')) {
      const isMetro = local.startsWith('024') || local.startsWith('028');
      return isMetro
        ? `${local.slice(0, 3)} ${local.slice(3, 7)} ${local.slice(7)}`
        : `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
    }
    return local;
  };

  // Mask URLs & emails before scanning for phones, and repair O/0 + l/1 right after explicit phone labels
  const phoneSource = options?.unverifiedOcr ? textWithoutEmailsAndUrls : textWithoutEmailsAndUrls.replace(
    /((?:SĐT|SDT|ĐT|DT|Tel|Phone|Hotline|Zalo|Mobile|Fax|LH|Liên\s*hệ|Gọi)(?:[^\n:|]{0,20}?[:.]\s*|\s+))([+\d(OolI][\dOolI\s./()_-]{6,22})/gi,
    (full, prefix: string, num: string) => {
      const digitCount = (num.match(/\d/g) ?? []).length;
      if (digitCount < 4) return full;
      return `${prefix}${num.replace(/[Oo]/g, '0').replace(/[lI]/g, '1')}`;
    }
  );

  const isNonPhoneContext = (src: string, matchIdx: number): boolean => {
    const lineStart = src.lastIndexOf('\n', matchIdx - 1) + 1;
    const before = src.slice(Math.max(lineStart, matchIdx - 32), matchIdx);
    return NON_PHONE_PREFIX_RE.test(before);
  };

  // OCR is an unverified reading of a screenshot, not user-authored text.
  // A bare number may be an order, account, snapshot timestamp or table
  // cell. Only make a telephone action when the visible same-line label
  // identifies it as a telephone. Never repair O/l into digits in OCR mode,
  // join numerals across lines or extract an ID substring.
  const hasVerifiedOcrPhoneContext = (src: string, index: number, raw: string): boolean => {
    if (!options?.unverifiedOcr) return true;
    if (/[\r\n]/.test(raw)) return false;
    const previous = src[index - 1] ?? '', following = src[index + raw.length] ?? '';
    if (/[\p{L}\p{N}_]/u.test(previous) || /[\p{L}\p{N}_]/u.test(following)) return false;
    const lineStart = src.lastIndexOf('\n', index - 1) + 1;
    const prefix = src.slice(lineStart, index);
    return /(?:^|[^\p{L}\p{N}])(?:SĐT|SDT|ĐT|DT|Số\s*điện\s*thoại|Điện\s*thoại|Tel(?:ephone)?|Phone|Hotline|Mobile|Di\s*động|Zalo|Fax|Liên\s*hệ|Gọi)[ \t]*[:：.]?[ \t]*$/iu.test(prefix);
  };

  // 3a. Vietnamese mobile (03/05/07/08/09, +84, (+84), 84, 0084, (+84) 0...), landlines (024/028 & 02xx 4-digit), hotlines (1800/1900)
  const vnPhoneRegex =
    /(?<![\d.])(?:(?:\(?(?:\+84|0084|84)\)?[\s\u200B-\u200D\uFEFF./_-]*0?|\(?0)(?:3|5|7|8|9)\)?(?:[\s\u200B-\u200D\uFEFF./_-]?\d){8}|(?:\(?(?:\+84|0084|84)\)?[\s\u200B-\u200D\uFEFF./_-]*0?|\(?0)2\d{1,2}\)?(?:[\s\u200B-\u200D\uFEFF./_-]?\d){7,8}|(?:1800|1900)(?:[\s\u200B-\u200D\uFEFF./_-]?\d){4,6})(?!\d)/g;
  let vnMatch: RegExpExecArray | null;
  while ((vnMatch = vnPhoneRegex.exec(phoneSource)) !== null) {
    if (isNonPhoneContext(phoneSource, vnMatch.index) || !hasVerifiedOcrPhoneContext(phoneSource, vnMatch.index, vnMatch[0])) continue;
    const rawDigits = vnMatch[0].replace(/[\s\u200B-\u200D\uFEFF./()_-]/g, '');
    let normalizedLocal = rawDigits;
    if (normalizedLocal.startsWith('+840')) {
      normalizedLocal = `0${normalizedLocal.slice(4)}`;
    } else if (normalizedLocal.startsWith('+84')) {
      normalizedLocal = `0${normalizedLocal.slice(3)}`;
    } else if (normalizedLocal.startsWith('00840')) {
      normalizedLocal = `0${normalizedLocal.slice(5)}`;
    } else if (normalizedLocal.startsWith('0084')) {
      normalizedLocal = `0${normalizedLocal.slice(4)}`;
    } else if (normalizedLocal.startsWith('840') && normalizedLocal.length >= 12) {
      normalizedLocal = `0${normalizedLocal.slice(3)}`;
    } else if (normalizedLocal.startsWith('84') && normalizedLocal.length >= 11) {
      normalizedLocal = `0${normalizedLocal.slice(2)}`;
    }

    const isValidVnMobile = /^0(?:3|5|7|8|9)\d{8}$/.test(normalizedLocal);
    const isValidVnLandline = /^02\d{9}$/.test(normalizedLocal);
    const isValidVnHotline = /^(?:1800|1900)\d{4,6}$/.test(normalizedLocal);
    if (isValidVnMobile || isValidVnLandline || isValidVnHotline) {
      pushUnique({
        type: 'phone',
        label: formatPhoneDisplay(normalizedLocal),
        value: normalizedLocal,
      });
    }
  }

  // 3b. International E.164 phone numbers (+1, +886, +65, +81, +44, etc.)
  const intlPhoneRegex = /(?<![\d.])\+(?!84\b)(?:[1-9]\d{0,2})(?:[\s./_-]*\(?\d{1,4}\)?){2,5}(?!\d)/g;
  let intlMatch: RegExpExecArray | null;
  while ((intlMatch = intlPhoneRegex.exec(phoneSource)) !== null) {
    if (isNonPhoneContext(phoneSource, intlMatch.index) || !hasVerifiedOcrPhoneContext(phoneSource, intlMatch.index, intlMatch[0])) continue;
    const e164 = `+${intlMatch[0].replace(/[^\d]/g, '')}`;
    const digitCount = e164.length - 1;
    if (digitCount >= 9 && digitCount <= 15) {
      pushUnique({
        type: 'phone',
        label: formatPhoneDisplay(e164),
        value: e164,
      });
    }
  }

  // 4. Store codes (FM01, FF02, etc.)
  const storeMatches = normalized.match(/\b(?:FM|FF)\d{2,3}\b/gi) ?? [];
  for (const code of storeMatches) {
    const upper = code.toUpperCase();
    pushUnique({ type: 'store', label: upper, value: upper });
  }

  // 5. Currency / Money amounts (VND, đ, USD, EUR, JPY)
  const moneyMatches =
    normalized.match(
      /(?:(?:USD|EUR|JPY|GBP|VND|\$|€|¥|£)\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?\s?(?:đ|₫|vnđ|vnd|usd|eur)(?![\p{L}\p{N}])|\b\d{1,4}(?:[.,]\d{1,2})?\s?(?:đ|₫|vnđ|vnd)(?![\p{L}\p{N}]))/giu
    ) ?? [];
  for (const rawMoney of moneyMatches) {
    const cleaned = rawMoney.trim().replace(/\s+/g, ' ');
    if (cleaned.length >= 3) {
      pushUnique({ type: 'money', label: cleaned, value: cleaned });
    }
  }

  // 6. Bank Accounts & Vietnamese Tax IDs (STK / Bank Name + digits, MST + 10-13 digits)
  const bankRegex =
    /(?:STK|Số\s*TK|Tài\s*khoản|Account|VCB|Vietcombank|TCB|Techcombank|MB|MBBank|ACB|BIDV|VPBank|TPBank|VietinBank|Agribank|Sacombank|VIB|HDBank|OCB|MSB|SHB|Eximbank|MST|Mã\s*số\s*thuế)[:\s#-]*([0-9][0-9\s.-]{7,18}[0-9])/gi;
  let bankMatch: RegExpExecArray | null;
  while ((bankMatch = bankRegex.exec(normalized)) !== null) {
    const rawDigits = bankMatch[1].replace(/[\s.-]/g, '');
    if (rawDigits.length >= 8 && rawDigits.length <= 16) {
      const prefix = bankMatch[0].split(/[:\s#-]/)[0].trim().toUpperCase();
      const tag = prefix === 'MST' || prefix === 'MÃ' ? 'MST' : prefix;
      pushUnique({ type: 'bank', label: `${tag}: ${rawDigits}`, value: rawDigits });
    }
  }

  // 7. Dates (DD/MM/YYYY, YYYY-MM-DD, DD-MM-YYYY)
  const dateMatches =
    normalized.match(
      /\b(?:(?:0?[1-9]|[12]\d|3[01])[/-](?:0?[1-9]|1[0-2])[/-](?:20\d{2}|19\d{2})|(?:20\d{2}|19\d{2})[/-](?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01]))\b/g
    ) ?? [];
  for (const rawDate of dateMatches) {
    pushUnique({ type: 'date', label: rawDate, value: rawDate });
  }

  return chips;
}


/** A recognized phone must also have high-confidence measured digit tokens.
 * User-authored/edited note text can still use the normal smart-chip parser. */
export function extractOcrSmartChips(
  fullText: string,
  lines: readonly { text: string; confidence?: number; words: readonly {text: string; confidence?: number}[] }[],
): SmartOcrChip[] {
  const verified = new Set<string>();
  for (const line of lines) {
    const numbers = line.words.filter(word => /\d/u.test(word.text));
    if ((line.confidence ?? 0) < 85 || !numbers.length || numbers.some(word => (word.confidence ?? 0) < 85)) continue;
    for (const chip of extractSmartChipsFromText(line.text, { unverifiedOcr: true })) {
      if (chip.type === 'phone') verified.add(chip.value);
    }
  }
  return extractSmartChipsFromText(fullText, { unverifiedOcr: true })
    .filter(chip => chip.type !== 'phone' || verified.has(chip.value));
}
