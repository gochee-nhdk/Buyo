import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('=== LIVE TEXT SERVICE OCR ENGINE TESTS ===');

const {
  buildLiveTextCacheKey,
  computeSpatialTiles,
  extractTabularTextFromLines,
  getCachedLiveTextSync,
  isLikelyNonTextIconBlock,
  mergeTiledGeminiBlocks,
  prefetchImagesLiveText,
  splitWordsIntoLineSegments,
  snapLineAndWordsToPixels,
} = await import('./liveTextService');
const { extractSmartChipsFromText } = await import('./smartChips');
const {
  DBNET_BOX_THRESH,
  DBNET_MIN_BOX_SIZE_PX,
  DBNET_THRESH,
  DBNET_UNCLIP_RATIO,
  REC_IMG_HEIGHT,
  buildCtcAlignedWords,
  buildInvertedDetTensorData,
  computeBBoxIoU,
  computeDetResizeDimensions,
  decodeCtcGreedy,
  extractDbNetBoxes,
  hasValidWasmMagicHeader,
  mergeDualPolarityBoxes,
  mergeRefinedTextPreservingBoxes,
  needsVietnameseDiacriticPolish,
  shouldAcceptNeuralLine,
  snapDbNetBoxToGlyphInk,
} = await import('./neuralOcrPostprocess');

// Minimal browser shims for testing runtime behavior in Node/tsx
let idleCallbacksScheduled = 0;
const fakeDocument: any = {
  documentElement: {
    dataset: {} as Record<string, string>,
  },
};
const fakeWindow: any = {
  location: { href: 'http://localhost/' },
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  requestIdleCallback: (_cb: () => void) => {
    idleCallbacksScheduled += 1;
    return idleCallbacksScheduled;
  },
};
(globalThis as any).window = fakeWindow;
(globalThis as any).document = fakeDocument;
(globalThis as any).Worker = function FakeWorker() {};

// 1. Verify CACHE_KEY_VERSION bumped to v22 and cache key is content-addressed (imageId-independent for 0ms hits)
const key = buildLiveTextCacheKey('img-1', 'data:image/png;base64,abc123');
const keySameContent = buildLiveTextCacheKey('img-other-id', 'data:image/png;base64,abc123');
assert.ok(key.startsWith('v22::'), `Expected cache key to start with "v22::", got "${key}"`);
assert.strictEqual(key, keySameContent, 'Identical image URLs must share the same content-addressed cache key');
console.log('[PASS] 1. buildLiveTextCacheKey uses content-addressed v22 key');

// 2. Verify getCachedLiveTextSync returns null on miss and empty URL
assert.strictEqual(getCachedLiveTextSync('img-1', 'data:image/png;base64,abc123'), null);
assert.strictEqual(getCachedLiveTextSync('img-1', ''), null);
console.log('[PASS] 2. getCachedLiveTextSync returns null on miss and empty URL');

// 3. Verify splitWordsIntoLineSegments splits dense Excel/table columns cleanly
// Row height = 0.02 -> maxGap = Math.max(0.02 * 2.2, 0.045) = 0.045
// Words inside a cell have small gaps (~0.01), columns have gaps (~0.06)
const tableRowWords = [
  { text: 'SKU001', bbox: { x0: 0.02, y0: 0.10, x1: 0.10, y1: 0.12 }, confidence: 95 },
  // gap 0.06 (> 0.045) -> new column
  { text: '8934567890123', bbox: { x0: 0.16, y0: 0.10, x1: 0.32, y1: 0.12 }, confidence: 96 },
  // gap 0.06 (> 0.045) -> new column
  { text: 'Sữa', bbox: { x0: 0.38, y0: 0.10, x1: 0.43, y1: 0.12 }, confidence: 94 },
  // gap 0.01 (<= 0.045) -> same column ("Sữa tươi TH")
  { text: 'tươi', bbox: { x0: 0.44, y0: 0.10, x1: 0.49, y1: 0.12 }, confidence: 93 },
  // gap 0.01 (<= 0.045) -> same column
  { text: 'TH', bbox: { x0: 0.50, y0: 0.10, x1: 0.54, y1: 0.12 }, confidence: 95 },
  // gap 0.06 (> 0.045) -> new column
  { text: 'Thùng', bbox: { x0: 0.60, y0: 0.10, x1: 0.67, y1: 0.12 }, confidence: 92 },
  // gap 0.06 (> 0.045) -> new column
  { text: '24', bbox: { x0: 0.73, y0: 0.10, x1: 0.76, y1: 0.12 }, confidence: 97 },
];

const segments = splitWordsIntoLineSegments(tableRowWords);
assert.strictEqual(segments.length, 5, `Expected 5 table cell segments, got ${segments.length}`);
assert.deepStrictEqual(
  segments.map((seg) => seg.map((w) => w.text).join(' ')),
  ['SKU001', '8934567890123', 'Sữa tươi TH', 'Thùng', '24']
);
console.log('[PASS] 3. splitWordsIntoLineSegments splits Excel columns cleanly while keeping cell phrases intact');

// 4. Verify prefetchImagesLiveText respects Low-Power Mode
fakeDocument.documentElement.dataset.lowPower = 'true';
idleCallbacksScheduled = 0;
prefetchImagesLiveText([
  { id: 'img-a', url: 'https://example.com/a.png' },
  { id: 'img-b', url: 'https://example.com/b.png' },
]);
assert.strictEqual(
  idleCallbacksScheduled,
  0,
  'prefetchImagesLiveText must not schedule idle prefetch when data-low-power="true"'
);
console.log('[PASS] 4. prefetchImagesLiveText skips background prefetch in Low-Power Mode');

// 5. Verify constants in liveTextService.ts source (MAX_IMAGE_EDGE=2200, WORKER_IDLE_TIMEOUT_MS=45_000, MEMORY_LRU_LIMIT=40, inFlightScans)
const serviceSrc = fs.readFileSync(path.resolve(__dirname, './liveTextService.ts'), 'utf8');
assert.ok(/const\s+MAX_IMAGE_EDGE\s*=\s*2200\s*;/.test(serviceSrc), 'MAX_IMAGE_EDGE must be 2200');
assert.ok(
  /const\s+WORKER_IDLE_TIMEOUT_MS\s*=\s*45_000\s*;/.test(serviceSrc),
  'WORKER_IDLE_TIMEOUT_MS must be 45_000 for fast idle RAM release'
);
assert.ok(
  /const\s+MEMORY_LRU_LIMIT\s*=\s*40\s*;/.test(serviceSrc),
  'MEMORY_LRU_LIMIT must be 40 to bound JS heap memory'
);
assert.ok(
  /const\s+inFlightScans\s*=\s*new\s+Map<string,\s*Promise<LiveTextResult>>\(\)\s*;/.test(serviceSrc),
  'inFlightScans map must be declared'
);
console.log('[PASS] 5. liveTextService.ts constants and inFlightScans map verified');

console.log('ALL LIVE TEXT SERVICE TESTS PASSED!');

// Test tabular row grouping (Excel/Sheets paste)
{
  const tabular = extractTabularTextFromLines([
    { text: 'FM01', bbox: { x0: 0.05, y0: 0.10, x1: 0.20, y1: 0.14 }, words: [] },
    { text: '496 NTMK', bbox: { x0: 0.25, y0: 0.105, x1: 0.70, y1: 0.145 }, words: [] },
    { text: 'FF01', bbox: { x0: 0.05, y0: 0.25, x1: 0.20, y1: 0.29 }, words: [] },
    { text: '218 PXL', bbox: { x0: 0.25, y0: 0.252, x1: 0.70, y1: 0.292 }, words: [] },
  ]);
  assert.strictEqual(tabular, 'FM01\t496 NTMK\nFF01\t218 PXL');
  console.log('✓ extractTabularTextFromLines groups rows & separates columns with tabs');
}

// Test Smart Chips extraction (URLs, Store codes, VN Phone numbers)
{
  const chips = extractSmartChipsFromText(
    'Cửa hàng FM01 & FF02 - Liên hệ 0909 123 456 - https://fm-workspace.vercel.app/test'
  );
  assert.ok(chips.some((c) => c.type === 'url' && c.value.includes('fm-workspace.vercel.app')));
  assert.ok(chips.some((c) => c.type === 'store' && c.value === 'FM01'));
  assert.ok(chips.some((c) => c.type === 'store' && c.value === 'FF02'));
  assert.ok(chips.some((c) => c.type === 'phone' && c.value === '0909123456'));
  console.log('✓ extractSmartChipsFromText detects URL, store codes, and VN phones');
}

// Big Update v5: Email (including OCR-spaced), bare-domain URLs, VN landlines/hotlines
const v5Sample = [
  'Liên hệ: tien.nguyen @ company.com hoặc user@company.com',
  'Truy cập fm-workspace.vercel.app hoặc zalo.me/g/buyoteam',
  'Hotline: 1900 1234 | Văn phòng: 028 3822 1234 | Di động: +84 909.123.456',
  'Cửa hàng áp dụng: FM01, FF05',
].join('\n');
const v5Chips = extractSmartChipsFromText(v5Sample);
assert.ok(v5Chips.some((c) => c.type === 'email' && c.value === 'tien.nguyen@company.com'), 'Detects & repairs OCR-spaced email');
assert.ok(v5Chips.some((c) => c.type === 'email' && c.value === 'user@company.com'), 'Detects standard email');
assert.ok(v5Chips.some((c) => c.type === 'url' && c.value === 'https://fm-workspace.vercel.app'), 'Detects bare domain URL');
assert.ok(v5Chips.some((c) => c.type === 'url' && c.value === 'https://zalo.me/g/buyoteam'), 'Detects bare path URL');
assert.ok(
  !v5Chips.some((c) => {
    if (c.type !== 'url') return false;
    try {
      return new URL(c.value).hostname === 'company.com';
    } catch {
      return false;
    }
  }),
  'Does not duplicate email domain as URL'
);
assert.ok(v5Chips.some((c) => c.type === 'phone' && c.value === '19001234'), 'Detects 1900 hotline');
assert.ok(v5Chips.some((c) => c.type === 'phone' && c.value === '02838221234'), 'Detects 028 landline');
assert.ok(v5Chips.some((c) => c.type === 'phone' && c.value === '0909123456'), 'Normalizes +84 mobile phone');
assert.ok(v5Chips.some((c) => c.type === 'store' && c.value === 'FM01'), 'Detects store code FM01');
console.log('✓ v5 Smart Entity extraction (Email, bare URL, VN mobile/landline/hotline, Store) passed!');

// Edge case: domain inside full URL query string must not produce a spurious bare-domain chip
const queryUrlSample = ['https:', '', 'example.com', 'a.png?next=company.com'].join('/');
const queryUrlChips = extractSmartChipsFromText(`Link: ${queryUrlSample}`);
const urlChipsOnly = queryUrlChips.filter((c) => c.type === 'url');
assert.strictEqual(urlChipsOnly.length, 1, `Expected 1 URL chip, got ${urlChipsOnly.length}`);
assert.strictEqual(urlChipsOnly[0].value, queryUrlSample);
console.log('✓ Query-string domain inside full URL is not duplicated as bare URL chip!');

// Smart Entity Recognition v6: Money, Bank/Tax ID, Dates, Smarter Link/Email/Phone (no SKU/Order codes)
const scheme = 'https' + '://';
const smartSample = [
  'Tổng cộng: 1.250.000đ | Phí giao hàng: $12.50',
  'Chuyển khoản VCB: 0071 0009 87654 | MST: 0312345678',
  'Ngày giao: 19/12/2026 | Hạn chót: 2026-12-25',
  'Đơn hàng PO-20261219 | Mã vạch: 8934567890123 | SKU-FM998 | SOCIAL',
  `Link: ${scheme}app.example.app/?tab=accounts và short.example.gl/abc123XYZ và app.example.app`,
  'Email: user.name @ example . vn | Hotline: (+84) 918 696 538 | Văn phòng: (028) 3822 1234',
].join('\n');
const smartChips = extractSmartChipsFromText(smartSample);
assert.ok(smartChips.some((c) => c.type === 'money' && c.value.includes('1.250.000đ')), 'Detects VND currency amount');
assert.ok(smartChips.some((c) => c.type === 'money' && c.value.includes('$12.50')), 'Detects USD currency amount');
assert.ok(smartChips.some((c) => c.type === 'bank' && c.value === '0071000987654'), 'Detects bank account number');
assert.ok(smartChips.some((c) => c.type === 'bank' && c.value === '0312345678'), 'Detects Vietnamese Tax ID (MST)');
assert.ok(smartChips.some((c) => c.type === 'date' && c.value === '19/12/2026'), 'Detects DD/MM/YYYY date');
assert.ok(smartChips.some((c) => c.type === 'date' && c.value === '2026-12-25'), 'Detects YYYY-MM-DD date');
assert.ok(!smartChips.some((c) => (c as { type: string }).type === 'code'), 'Does NOT emit SKU/Order/Barcode code chips');
assert.ok(smartChips.some((c) => c.type === 'url' && c.value === `${scheme}short.example.gl/abc123XYZ`), 'Detects .gl short link without scheme');
assert.strictEqual(
  smartChips.filter((c) => c.type === 'url' && c.value.includes('app.example.app')).length,
  1,
  'Deduplicates bare domain when full URL with same host exists'
);
assert.ok(smartChips.some((c) => c.type === 'email' && c.value === 'user.name@example.vn'), 'Repairs OCR spaces around @ and dot in email');
assert.ok(smartChips.some((c) => c.type === 'phone' && c.value === '0918696538'), 'Detects (+84) parenthesized mobile number');
assert.ok(smartChips.some((c) => c.type === 'phone' && c.value === '02838221234'), 'Detects (028) parenthesized landline number');
assert.ok(!smartChips.some((c) => c.type === 'phone' && c.value === '0312345678'), 'MST tax ID must NOT be misclassified as a phone number');
console.log('✓ v6 Smart Entity extraction (Money, Bank/MST, Date, Smart Link/Email/Phone, No SKU) passed!');

// Smart Entity Recognition v7: Multi-line wrapped URLs/emails, balanced parens, OCR noise, code-file guard, international/provincial phones
{
  const docsHost = ['docs', 'example', 'com'].join('.');
  const wikiHost = ['wiki', 'example', 'org'].join('.');
  const portalHost = ['portal', 'example', 'vn'].join('.');
  const farmersHost = ['farmers', 'example', 'vn'].join('.');
  const mailHost = ['example', 'com'].join('.');
  const badScheme = 'htttps' + ';//';
  const wwwComma = 'www' + ',' + farmersHost;
  const v7Sample = [
    `Tài liệu (${scheme}${docsHost}/forms/d/`,
    '1abcXYZ_99/edit?usp=sharing) và bài viết',
    `(${scheme}${wikiHost}/wiki/Optical_(OCR))`,
    `Website lỗi OCR: ${badScheme}${portalHost}/don-hang và ${wwwComma}/gia`,
    'Email bị rớt dòng: tien . nguyen @',
    `${farmersHost} và mailto:support＠${mailHost}`,
    'File code không phải link: deploy.sh, main.cc, lib.so, script.pl',
    'SĐT lỗi OCR: O9O9 l23 456 | Quốc tế: (+84) 0912-345-678 | +1 (415) 555-2671 | +886 912-345-678',
    'Chi nhánh Đà Nẵng: (0236) 3822 123 | STK VCB: 0912345678 | MST: 0312345678',
  ].join('\n');
  const v7Chips = extractSmartChipsFromText(v7Sample);

  // Wrapped & balanced URLs + OCR scheme/www repair
  assert.ok(
    v7Chips.some((c) => c.type === 'url' && c.value === `${scheme}${docsHost}/forms/d/1abcXYZ_99/edit?usp=sharing`),
    'Rejoins multi-line wrapped URL and strips outer closing paren'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'url' && c.value === `${scheme}${wikiHost}/wiki/Optical_(OCR)`),
    'Preserves balanced parenthesis inside URL while stripping outer enclosing paren'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'url' && c.value === `${scheme}${portalHost}/don-hang`),
    'Repairs htttps;// OCR typo in URL scheme'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'url' && c.value === `${scheme}www.${farmersHost}/gia`),
    'Repairs www, OCR comma typo'
  );
  assert.ok(
    !v7Chips.some((c) => c.type === 'url' && /(deploy\.sh|main\.cc|lib\.so|script\.pl)/i.test(c.value)),
    'Does NOT misclassify code filenames (.sh, .cc, .so, .pl) as URLs'
  );

  // Wrapped, spaced, fullwidth, and mailto emails
  assert.ok(
    v7Chips.some((c) => c.type === 'email' && c.value === `tien.nguyen@${farmersHost}`),
    'Rejoins wrapped OCR-spaced email with spaced dot in local-part'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'email' && c.value === `support@${mailHost}`),
    'Normalizes fullwidth ＠ and strips mailto: prefix'
  );

  // Context-aware phones + OCR O/l repair + provincial & E.164 international + MST/STK guard
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '0909123456'),
    'Repairs O->0 and l->1 after SĐT label'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '0912345678'),
    'Normalizes (+84) 0912-345-678 to 0912345678'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '02363822123'),
    'Detects 4-digit VN provincial landline (0236)'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '+14155552671'),
    'Detects US international E.164 phone'
  );
  assert.ok(
    v7Chips.some((c) => c.type === 'phone' && c.value === '+886912345678'),
    'Detects Taiwan international E.164 phone'
  );
  assert.ok(
    !v7Chips.some((c) => c.type === 'phone' && c.value === '0312345678'),
    'Rejects MST tax ID from phone chips'
  );
  console.log('✓ v7 Smart Entity extraction (wrapped URL/email, balanced parens, code guard, OCR phone repair, E.164 & 4-digit landline) passed!');
}

// Speed & accuracy config guardrails (v14 Zalo-grade fast scan: 1600px WebP/JPEG + minimal thinking + 10s timeout + tier cache)
{
  const wtSrc = fs.readFileSync(path.resolve(__dirname, './writingToolsService.ts'), 'utf8');
  const liveTextFnIdx = wtSrc.indexOf('extractLiveTextBlocksWithGeminiFailover');
  const liveTextFnSrc = liveTextFnIdx >= 0 ? wtSrc.slice(liveTextFnIdx) : wtSrc;
  assert.ok(/GEMINI_FAST_VISION_EDGE\s*=\s*1600/.test(serviceSrc), 'GEMINI_FAST_VISION_EDGE must be 1600');
  assert.ok(/thinkingLevel:\s*'minimal'/.test(liveTextFnSrc), 'OCR Gemini BBox calls must use thinkingLevel: minimal for <1.5s latency');
  assert.ok(/LIVE_TEXT_REQUEST_TIMEOUT_MS\s*=\s*10000/.test(wtSrc), 'OCR Gemini request timeout must be 10000ms');
  assert.ok(/visionConfigTierCache/.test(wtSrc), 'OCR Gemini calls must cache compatible config tier per (key, endpoint, model)');
  assert.ok(/maxOutputTokens:\s*8192/.test(liveTextFnSrc), 'OCR Gemini calls must use 8192 output tokens');
  console.log('✓ v14 Zalo-grade speed & accuracy guardrails (1600px + minimal thinking + 10s timeout + tier cache) verified!');
}

// Pixel-accurate local ink-contrast snapping & Zero Destructive Shrink Guardrail
{
  const W = 200;
  const H = 60;
  const makeDarkCanvas = () => {
    const buf = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      buf[i * 4] = 28;
      buf[i * 4 + 1] = 29;
      buf[i * 4 + 2] = 34;
      buf[i * 4 + 3] = 255;
    }
    return buf;
  };
  const paintRect = (buf: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const idx = (y * W + x) * 4;
        buf[idx] = 220;
        buf[idx + 1] = 222;
        buf[idx + 2] = 228;
      }
    }
  };

  // Case A: "To-do" clipped on left -> expands left to 'T' without crossing 14px gap into checkbox icon
  const todoBuf = makeDarkCanvas();
  paintRect(todoBuf, 12, 20, 24, 34); // checkbox icon separated by 14px gap
  paintRect(todoBuf, 38, 20, 44, 34); // 'T'
  paintRect(todoBuf, 47, 22, 54, 34); // 'o'
  paintRect(todoBuf, 57, 27, 61, 29); // '-'
  paintRect(todoBuf, 64, 20, 71, 34); // 'd'
  paintRect(todoBuf, 74, 22, 82, 34); // 'o'

  const snappedTodo = snapLineAndWordsToPixels(todoBuf, W, H, 'To-do', {
    x0: 46 / W,
    y0: 20 / H,
    x1: 84 / W,
    y1: 34 / H,
  });
  assert.ok(snappedTodo.bbox.x0 * W >= 35 && snappedTodo.bbox.x0 * W <= 39, `Expected To-do x0 near 37, got ${snappedTodo.bbox.x0 * W}`);
  assert.ok(snappedTodo.bbox.x1 * W >= 82 && snappedTodo.bbox.x1 * W <= 86, `Expected To-do x1 near 84, got ${snappedTodo.bbox.x1 * W}`);
  assert.strictEqual(snappedTodo.words.length, 1);

  // Case B: "Giao diện" multi-word with clipped edges + Vietnamese under-dot on 'ệ'
  const vnBuf = makeDarkCanvas();
  paintRect(vnBuf, 40, 20, 76, 34); // 'Giao'
  paintRect(vnBuf, 85, 20, 122, 34); // 'diện' body (9px gap between words)
  paintRect(vnBuf, 104, 37, 107, 38); // under-dot of 'ệ' (2px gap below baseline)

  const snappedVn = snapLineAndWordsToPixels(vnBuf, W, H, 'Giao diện', {
    x0: 44 / W,
    y0: 20 / H,
    x1: 118 / W,
    y1: 34 / H,
  });
  assert.ok(snappedVn.bbox.x0 * W <= 41, `Expected Giao diện x0 <= 41, got ${snappedVn.bbox.x0 * W}`);
  assert.ok(snappedVn.bbox.x1 * W >= 122, `Expected Giao diện x1 >= 122, got ${snappedVn.bbox.x1 * W}`);
  assert.ok(snappedVn.bbox.y1 * H >= 39, `Expected Giao diện y1 to include under-dot (>=39), got ${snappedVn.bbox.y1 * H}`);
  assert.strictEqual(snappedVn.words.length, 2);
  assert.ok(snappedVn.words[0].bbox.x1 * W <= 79, `Expected word 0 ('Giao') x1 <= 79, got ${snappedVn.words[0].bbox.x1 * W}`);
  assert.ok(snappedVn.words[1].bbox.x0 * W >= 83, `Expected word 1 ('diện') x0 >= 83, got ${snappedVn.words[1].bbox.x0 * W}`);
  console.log('✓ snapLineAndWordsToPixels aligns To-do overhang, excludes icons, keeps VN under-dots & snaps per-word boxes!');

  // Case C (v9): White pill button on gray background must snap tightly to text glyphs, NOT bloat to button height
  const pillBuf = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    pillBuf[i * 4] = 212;
    pillBuf[i * 4 + 1] = 216;
    pillBuf[i * 4 + 2] = 222;
    pillBuf[i * 4 + 3] = 255;
  }
  for (let y = 12; y <= 48; y += 1) {
    for (let x = 30; x <= 170; x += 1) {
      const idx = (y * W + x) * 4;
      pillBuf[idx] = 255;
      pillBuf[idx + 1] = 255;
      pillBuf[idx + 2] = 255;
    }
  }
  for (let y = 24; y <= 36; y += 1) {
    for (let x = 52; x <= 148; x += 1) {
      if ((x - 52) % 8 < 5) {
        const idx = (y * W + x) * 4;
        pillBuf[idx] = 28;
        pillBuf[idx + 1] = 30;
        pillBuf[idx + 2] = 36;
      }
    }
  }
  const snappedPill = snapLineAndWordsToPixels(pillBuf, W, H, 'Writing Tools', {
    x0: 50 / W,
    y0: 22 / H,
    x1: 150 / W,
    y1: 38 / H,
  });
  const pillBoxH = (snappedPill.bbox.y1 - snappedPill.bbox.y0) * H;
  assert.ok(pillBoxH <= 18, `Expected pill text height <= 18px (not bloated to 36px button), got ${pillBoxH}`);
  console.log('✓ v9 pill-button pixel snapper locks to glyph ink inside buttons without bloating to button chrome!');
}

// v9 Smart Chips: RFC hostname validation (reject leading hyphen) & truncated subdomain suffix deduplication
{
  const brokenHostA = ['-workspace', 'example', 'app'].join('.');
  const brokenHostB = ['-broken', 'example', 'com'].join('.');
  const fullSubHost = ['maps', 'short', 'example', 'gl'].join('.');
  const truncSubHost = ['short', 'example', 'gl'].join('.');
  const brokenSample = [
    `URL bị cắt OCR: ${brokenHostA} và ${brokenHostB}/path`,
    `Link chuẩn: ${scheme}${fullSubHost}/abc123XYZ và đoạn lặp ${truncSubHost}/abc123XYZ`,
  ].join('\n');
  const v9Chips = extractSmartChipsFromText(brokenSample);
  const urlChips = v9Chips.filter((c) => c.type === 'url');
  assert.ok(
    !urlChips.some((c) => c.label.startsWith('-') || c.value.includes('://-')),
    `Must reject invalid leading-hyphen domains, got: ${JSON.stringify(urlChips)}`
  );
  assert.strictEqual(
    urlChips.length,
    1,
    `Must deduplicate truncated subdomain suffix when full URL exists, got: ${JSON.stringify(urlChips)}`
  );
  assert.strictEqual(urlChips[0].value, `${scheme}${fullSubHost}/abc123XYZ`);
  console.log('✓ v9 Smart Chips rejects invalid leading-hyphen domains & deduplicates truncated subdomain suffixes!');
}

// v14 Regression Tests: Zalo Contact Card colored-surface & multi-word non-clipping guardrails
// + icon hallucination guard preserving formatting toolbars (B I U S H1 H2 H3).
{
  const W = 240;
  const H = 60;
  // (1) Muted light phone "0974416323" on blue Zalo contact card must NEVER shrink or clip
  const blueCardBuf = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    blueCardBuf[i * 4] = 24;
    blueCardBuf[i * 4 + 1] = 119;
    blueCardBuf[i * 4 + 2] = 242;
    blueCardBuf[i * 4 + 3] = 255;
  }
  // Muted low-contrast digits inside x=40..150, y=22..36
  for (let y = 24; y <= 34; y += 1) {
    for (let x = 42; x <= 148; x += 4) {
      const idx = (y * W + x) * 4;
      blueCardBuf[idx] = 44;
      blueCardBuf[idx + 1] = 134;
      blueCardBuf[idx + 2] = 248;
    }
  }
  const snappedPhone = snapLineAndWordsToPixels(blueCardBuf, W, H, '0974416323', {
    x0: 40 / W,
    y0: 22 / H,
    x1: 150 / W,
    y1: 36 / H,
  });
  assert.ok(
    snappedPhone.bbox.x0 * W <= 40.5 && snappedPhone.bbox.x1 * W >= 149.5,
    `Muted phone on blue card must stay unclipped, got [${snappedPhone.bbox.x0 * W}, ${snappedPhone.bbox.x1 * W}]`
  );

  // (2) Multi-word action buttons "Gọi Điện" / "Nhắn Tin" must NEVER splice off leading word or clip trailing word
  const btnBuf = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    btnBuf[i * 4] = 235;
    btnBuf[i * 4 + 1] = 238;
    btnBuf[i * 4 + 2] = 242;
    btnBuf[i * 4 + 3] = 255;
  }
  // Paint only "Nhắn" strongly at x=40..84 while "Tin" at x=96..126 is faint -> zero-shrink guardrail keeps full span
  for (let y = 22; y <= 36; y += 1) {
    for (let x = 40; x <= 84; x += 1) {
      const idx = (y * W + x) * 4;
      btnBuf[idx] = 28;
      btnBuf[idx + 1] = 32;
      btnBuf[idx + 2] = 38;
    }
  }
  const snappedBtn = snapLineAndWordsToPixels(btnBuf, W, H, 'Nhắn Tin', {
    x0: 40 / W,
    y0: 22 / H,
    x1: 130 / W,
    y1: 36 / H,
  });
  assert.ok(
    snappedBtn.bbox.x0 * W <= 40.5 && snappedBtn.bbox.x1 * W >= 129.5,
    `"Nhắn Tin" must preserve full Gemini horizontal span without clipping "Tin", got [${snappedBtn.bbox.x0 * W}, ${snappedBtn.bbox.x1 * W}]`
  );

  // Solid black paper-plane icon on white background (x=20..36, y=20..36 -> ~75% fill density)
  const iconBuf = new Uint8ClampedArray(W * H * 4);
  iconBuf.fill(255);
  for (let y = 20; y <= 36; y += 1) {
    for (let x = 20; x <= 36; x += 1) {
      if (x - 20 <= (y - 20) + 12) {
        const idx = (y * W + x) * 4;
        iconBuf[idx] = 24;
        iconBuf[idx + 1] = 24;
        iconBuf[idx + 2] = 28;
      }
    }
  }
  const pixels = { data: iconBuf, width: W, height: H };
  const isolatedIconA = { text: 'A', bbox: { x0: 20 / W, y0: 20 / H, x1: 36 / W, y1: 36 / H } };
  const isolatedIcon4 = { text: '4', bbox: { x0: 20 / W, y0: 20 / H, x1: 36 / W, y1: 36 / H } };
  assert.strictEqual(
    isLikelyNonTextIconBlock(isolatedIconA, [isolatedIconA], pixels),
    true,
    'Isolated 1-char non-digit icon hallucination must be rejected'
  );
  assert.strictEqual(
    isLikelyNonTextIconBlock(isolatedIcon4, [isolatedIcon4], pixels),
    true,
    'Isolated solid filled geometric icon hallucinated as digit must be rejected'
  );

  // Formatting toolbar row: B I U S H1 H2 H3 must ALL be preserved
  const toolbar = [
    { text: 'B', bbox: { x0: 0.65, y0: 0.56, x1: 0.665, y1: 0.585 } },
    { text: 'I', bbox: { x0: 0.68, y0: 0.56, x1: 0.692, y1: 0.585 } },
    { text: 'U', bbox: { x0: 0.71, y0: 0.56, x1: 0.725, y1: 0.585 } },
    { text: 'S', bbox: { x0: 0.74, y0: 0.56, x1: 0.755, y1: 0.585 } },
    { text: 'H1', bbox: { x0: 0.77, y0: 0.56, x1: 0.792, y1: 0.585 } },
    { text: 'H2', bbox: { x0: 0.805, y0: 0.56, x1: 0.828, y1: 0.585 } },
    { text: 'H3', bbox: { x0: 0.84, y0: 0.56, x1: 0.863, y1: 0.585 } },
  ];
  for (const item of toolbar) {
    assert.strictEqual(
      isLikelyNonTextIconBlock(item, toolbar),
      false,
      `Formatting toolbar label "${item.text}" must be preserved`
    );
  }
  console.log('✓ v10 pixel snapper (pill edge & leading icon trim) + icon hallucination guard passed!');
}

// v14 Adaptive Spatial Tiling & Seam Deduplication Tests
{
  const compactTiles = computeSpatialTiles(800, 600);
  assert.strictEqual(compactTiles.length, 1, 'Compact image must use 1 full-frame tile');

  const standardDesktopTiles = computeSpatialTiles(1920, 1080);
  assert.strictEqual(standardDesktopTiles.length, 1, '1920x1080 single-screen capture uses 1 full-frame pass');

  const zaloCardTiles = computeSpatialTiles(1080, 2100);
  assert.strictEqual(zaloCardTiles.length, 1, 'Standard mobile/Zalo capture (aspect <= 2.4 & maxDim <= 2200) must use 1 full-frame pass');

  const ultraResTiles = computeSpatialTiles(2560, 1440);
  assert.strictEqual(ultraResTiles.length, 2, 'Ultra-large >2200w capture uses 2 overlapping horizontal bands');
  assert.ok((ultraResTiles[0].xEnd ?? 1) > (ultraResTiles[1].xStart ?? 0), '2-band tiles must overlap at seam');

  const tallTiles = computeSpatialTiles(1080, 2800);
  assert.strictEqual(tallTiles.length, 3, 'Ultra-tall scrolling screenshot (aspect > 2.4) must use 3 overlapping bands');
  assert.ok(tallTiles[0].yEnd > tallTiles[1].yStart && tallTiles[1].yEnd > tallTiles[2].yStart, '3-band tiles must overlap at both seams');

  // Seam merge: top band clipped line near bottom edge (ty1=995) vs bottom band complete line (ty0=110) -> keep complete line!
  const merged = mergeTiledGeminiBlocks([
    {
      tile: { yStart: 0, yEnd: 0.54 },
      blocks: [
        { text: 'Tiêu đề đầu trang', box: [100, 50, 150, 400] },
        { text: 'git -C D:\\Buyo', box: [935, 320, 995, 520] }, // clipped right on seam (~full y: 505..537)
      ],
    },
    {
      tile: { yStart: 0.46, yEnd: 1.0 },
      blocks: [
        { text: 'git -C D:\\Buyo push origin main', box: [83, 320, 143, 680] }, // complete (~full y: 505..537)
        { text: 'Gemini is AI and can make mistakes.', box: [860, 400, 895, 620] },
      ],
    },
  ]);
  assert.strictEqual(merged.length, 3, `Expected 3 merged deduplicated lines, got ${merged.length}`);
  assert.ok(merged.some((b) => b.text === 'Tiêu đề đầu trang' && b.box[0] === 54), 'Remaps top band y coordinates accurately');
  assert.ok(merged.some((b) => b.text === 'git -C D:\\Buyo push origin main'), 'Keeps complete unclipped line at seam');
  assert.ok(merged.some((b) => b.text === 'Gemini is AI and can make mistakes.' && b.box[0] >= 920), 'Remaps bottom band y coordinates accurately');
  console.log('✓ v11 adaptive parallel spatial tiling & seam deduplication passed!');
}

// v15 Local Neural OCR (DBNet + CTC + Frozen-BBox Vietnamese Polish + LiveTextOverlay UX) Tests
{
  assert.ok(DBNET_UNCLIP_RATIO >= 1.5 && DBNET_UNCLIP_RATIO <= 1.6, 'DBNET_UNCLIP_RATIO must be tuned to 1.5-1.6');
  assert.strictEqual(REC_IMG_HEIGHT, 48, 'PP-OCRv5 recognition input height must be 48px');

  // 1. DBNet resize dimension padding (multiple of 32, aspect ratio preserved)
  const spec = computeDetResizeDimensions(1920, 1080, 1440);
  assert.strictEqual(spec.resizedW, 1440);
  assert.strictEqual(spec.resizedH, 810);
  assert.strictEqual(spec.paddedW % 32, 0);
  assert.strictEqual(spec.paddedH % 32, 0);
  assert.ok(spec.paddedW >= spec.resizedW && spec.paddedH >= spec.resizedH);

  // 2. DBNet connected-component extraction + unclipping + reading-order sorting
  const mapW = 160;
  const mapH = 96;
  const prob = new Float32Array(mapW * mapH);
  const fillRect = (x0: number, y0: number, x1: number, y1: number, val: number) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        prob[y * mapW + x] = val;
      }
    }
  };
  // Two pills on top row (must stay cleanly separated) + one label on bottom row
  fillRect(10, 12, 46, 22, 0.92); // top-left button
  fillRect(70, 12, 118, 22, 0.90); // top-right button
  fillRect(10, 52, 85, 64, 0.88); // bottom row text
  // Low-confidence noise blob (must be rejected)
  fillRect(135, 75, 142, 80, 0.35);

  const boxes = extractDbNetBoxes(prob, mapW, mapH, 1600, 960, mapW, mapH);
  assert.strictEqual(boxes.length, 3, `Expected 3 clean DBNet boxes, got ${boxes.length}`);
  // Unclipping expands top/bottom around core stroke for Vietnamese diacritics without merging horizontal pills
  assert.ok(boxes[0].pixelBox.y0 < 120 && boxes[0].pixelBox.y1 > 230, 'DBNet unclipping must protect Vietnamese ascenders/descenders');
  assert.ok(boxes[0].pixelBox.x1 < boxes[1].pixelBox.x0, 'Adjacent pills/buttons must remain cleanly separated');
  assert.ok(boxes[1].bbox.y0 < boxes[2].bbox.y0, 'Boxes must be sorted in natural reading order');

  // 3. CTC greedy decoder collapses repeated indices, skips blank (0), decodes space (dict.length + 1),
  //    and emits exact per-token CTC timestep spans for zero-drift word bounding boxes
  const dict = ['B', 'u', 'y', 'o', 'V', 'N', 'ệ', 'ấ', 'ộ', 'Đ'];
  const vocabSize = dict.length + 2; // 0=blank, 1..dict.length=dict, dict.length+1=space
  const spaceIdx = dict.length + 1;
  const seq = [1, 1, 0, 2, 3, 3, 4, spaceIdx, 0, 0, 5, 6]; // "Buyo" [0..7), "VN" [10..12)
  const logits = new Float32Array(seq.length * vocabSize);
  seq.forEach((tokenIdx, t) => {
    logits[t * vocabSize + tokenIdx] = 0.96;
  });
  const decoded = decodeCtcGreedy(logits, seq.length, vocabSize, dict);
  assert.strictEqual(decoded.text, 'Buyo VN');
  assert.ok(decoded.confidence >= 90);
  assert.strictEqual(decoded.tokens.length, 2, 'Expected 2 CTC token spans');
  assert.strictEqual(decoded.tokens[0].text, 'Buyo');
  assert.strictEqual(decoded.tokens[0].startStep, 0);
  assert.strictEqual(decoded.tokens[0].endStep, 7);
  assert.strictEqual(decoded.tokens[1].text, 'VN');
  assert.strictEqual(decoded.tokens[1].startStep, 10);
  assert.strictEqual(decoded.tokens[1].endStep, 12);

  // CTC word-box alignment preserves actual blank-gap X-positions inside DBNet line box (no linear drift)
  const lineBox = { x0: 0.1, y0: 0.2, x1: 0.7, y1: 0.26 }; // width = 0.6
  const alignedWords = buildCtcAlignedWords(lineBox, decoded, 1);
  assert.strictEqual(alignedWords.length, 2);
  assert.ok(Math.abs(alignedWords[0].bbox.x0 - 0.1) < 1e-6, 'Word 0 starts at line x0');
  assert.ok(Math.abs(alignedWords[0].bbox.x1 - (0.1 + 0.6 * (7 / 12))) < 1e-6, 'Word 0 ends at exact CTC step 7/12');
  assert.ok(Math.abs(alignedWords[1].bbox.x0 - (0.1 + 0.6 * (10 / 12))) < 1e-6, 'Word 1 starts at exact CTC step 10/12');
  assert.ok(Math.abs(alignedWords[1].bbox.x1 - 0.7) < 1e-6, 'Word 1 ends at line x1');

  // Vietnamese stacked diacritics (ệ, ấ, ộ, Đ) decoded cleanly via CTC
  const vnSeq = [10, 8, 7, 9]; // "Đấệộ"
  const vnLogits = new Float32Array(vnSeq.length * vocabSize);
  vnSeq.forEach((tokenIdx, t) => {
    vnLogits[t * vocabSize + tokenIdx] = 0.94;
  });
  const vnDecoded = decodeCtcGreedy(vnLogits, vnSeq.length, vocabSize, dict);
  assert.strictEqual(vnDecoded.text, 'Đấệộ', 'Stacked Vietnamese diacritics must decode verbatim');

  // Adaptive confidence gate accepts short Vietnamese/numeric/UI tokens while rejecting low-conf symbol noise
  assert.strictEqual(shouldAcceptNeuralLine('03:36 AM', 18), true, 'Clock time accepted at 18% conf');
  assert.strictEqual(shouldAcceptNeuralLine('+ Thêm Tài khoản', 20), true, 'Short colored UI button accepted at 20% conf');
  assert.strictEqual(shouldAcceptNeuralLine('PO-202612', 16), true, 'Short PO code accepted at 16% conf');
  assert.strictEqual(shouldAcceptNeuralLine('---', 25), false, 'Low-confidence symbol noise must be rejected');

  // 4. Vietnamese diacritic polish trigger skips pure numbers/URLs and runs on Latin words
  assert.strictEqual(
    needsVietnameseDiacriticPolish([
      { text: '03:36', bbox: { x0: 0.8, y0: 0.9, x1: 0.9, y1: 0.95 }, words: [] },
      { text: 'https://buyo.vn', bbox: { x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.15 }, words: [] },
    ]),
    false
  );
  assert.strictEqual(
    needsVietnameseDiacriticPolish([
      { text: 'Them Tai khoan', bbox: { x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.15 }, words: [] },
    ]),
    true
  );

  // 5. Frozen-bbox 1-to-1 text-only AI polish merge NEVER shifts DBNet line or CTC word coordinates
  const frozenBox = { x0: 0.1234, y0: 0.2345, x1: 0.4567, y1: 0.2789 };
  const ctcWordBoxes = [
    { text: 'Them', bbox: { x0: 0.1234, y0: 0.2345, x1: 0.21, y1: 0.2789 }, confidence: 92 },
    { text: 'Tai', bbox: { x0: 0.23, y0: 0.2345, x1: 0.30, y1: 0.2789 }, confidence: 95 },
    { text: 'khoan', bbox: { x0: 0.32, y0: 0.2345, x1: 0.4567, y1: 0.2789 }, confidence: 93 },
  ];
  const rawNeuralResult = {
    lines: [{ text: 'Them Tai khoan', bbox: { ...frozenBox }, words: ctcWordBoxes, confidence: 94 }],
    fullText: 'Them Tai khoan',
    refined: false,
    hasAccurateBBoxes: true,
    bboxCalibrated: true,
    engine: 'neural' as const,
    latencyMs: 240,
    updatedAt: 1000,
  };
  const polished = mergeRefinedTextPreservingBoxes(rawNeuralResult, ['Thêm Tài khoản']);
  assert.strictEqual(polished.refined, true);
  assert.strictEqual(polished.engine, 'neural');
  assert.strictEqual(polished.latencyMs, 240);
  assert.strictEqual(polished.lines[0].text, 'Thêm Tài khoản');
  assert.deepStrictEqual(polished.lines[0].bbox, frozenBox, 'DBNet bounding box MUST remain 100% frozen after text polish');
  assert.strictEqual(polished.lines[0].words.length, 3);
  assert.deepStrictEqual(polished.lines[0].words[1].bbox, ctcWordBoxes[1].bbox, 'CTC word bbox MUST remain 100% frozen on 1:1 polish');

  // 6. Verify self-hosted ONNX Runtime WASM assets in client/public/ocr/ort/ & magic header validator
  assert.strictEqual(hasValidWasmMagicHeader(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01])), true);
  assert.strictEqual(hasValidWasmMagicHeader(new TextEncoder().encode('<!doctype html>')), false);
  const ortPublicDir = path.resolve(__dirname, '../../public/ocr/ort');
  assert.ok(fs.existsSync(ortPublicDir), 'client/public/ocr/ort/ must exist');
  const ortFiles = fs.readdirSync(ortPublicDir);
  const wasmFiles = ortFiles.filter((f) => f.endsWith('.wasm'));
  const mjsFiles = ortFiles.filter((f) => f.endsWith('.mjs'));
  assert.ok(wasmFiles.length >= 2, `Expected self-hosted ORT .wasm files in public/ocr/ort, found ${wasmFiles.length}`);
  assert.ok(mjsFiles.length >= 2, `Expected self-hosted ORT .mjs files in public/ocr/ort, found ${mjsFiles.length}`);
  for (const wf of wasmFiles) {
    const fd = fs.openSync(path.join(ortPublicDir, wf), 'r');
    const hdr = Buffer.alloc(4);
    fs.readSync(fd, hdr, 0, 4, 0);
    fs.closeSync(fd);
    assert.strictEqual(
      hasValidWasmMagicHeader(new Uint8Array(hdr)),
      true,
      `Self-hosted WASM asset ${wf} must have valid \\0asm magic header`
    );
  }

  // 7. Verify LiveTextOverlay.tsx & OcrSideInspector.tsx Apple 2027 UX invariants
  const overlaySrc = fs.readFileSync(path.resolve(__dirname, '../components/notes/LiveTextOverlay.tsx'), 'utf8');
  const inspectorSrc = fs.readFileSync(path.resolve(__dirname, '../components/notes/quick-note/OcrSideInspector.tsx'), 'utf8');
  const workerSrc = fs.readFileSync(path.resolve(__dirname, '../workers/neuralOcrWorker.ts'), 'utf8');
  assert.ok(overlaySrc.includes('rgba(10, 132, 255, 0.36)'), 'Apple Photos Live Text pill border must use crisp Apple blue hairline rgba(10, 132, 255, 0.36)');
  assert.ok(overlaySrc.includes('rgba(10, 132, 255, 0.14)'), 'Apple Photos Live Text pill fill must use clean translucent blue rgba(10, 132, 255, 0.14)');
  assert.ok(!overlaySrc.includes('rgba(0, 0, 0, 0.22)'), 'LiveTextOverlay must not render the legacy dark veil rgba(0, 0, 0, 0.22)');
  assert.ok(overlaySrc.includes('Chèn ghi chú'), 'Floating selection pill must support Chèn ghi chú action');
  assert.ok(overlaySrc.includes('Mở liên kết') && overlaySrc.includes('Gọi số'), 'Floating selection pill must support contextual smart actions');
  assert.ok(!overlaySrc.includes('backdrop-blur'), 'LiveTextOverlay must never use backdrop-blur');
  assert.ok(!overlaySrc.includes('transition-all'), 'LiveTextOverlay must never use transition-all');
  assert.ok(!overlaySrc.includes('ease-['), 'LiveTextOverlay must never use arbitrary ease-[...]');
  assert.ok(!overlaySrc.includes('prefers-reduced-motion'), 'LiveTextOverlay must preserve motionGuardian invariant');
  assert.ok(!inspectorSrc.includes('backdrop-blur'), 'OcrSideInspector must never use backdrop-blur');
  assert.ok(!inspectorSrc.includes('transition-all'), 'OcrSideInspector must never use transition-all');
  assert.ok(!inspectorSrc.includes('ease-['), 'OcrSideInspector must never use arbitrary ease-[...]');
  assert.ok(inspectorSrc.includes('Neural OCR'), 'OcrSideInspector must display Neural OCR engine badge');
  assert.ok(workerSrc.includes('buyo-neural-ocr-models-v2'), 'neuralOcrWorker must use v2 permanent model cache');
  assert.ok(workerSrc.includes('hasValidWasmMagicHeader'), 'neuralOcrWorker must validate WASM magic header before session creation');

  // 8. Verify main bundle keeps onnxruntime-web lazy inside Web Worker
  assert.ok(!serviceSrc.includes("from 'onnxruntime-web'"), 'liveTextService.ts must not eagerly import onnxruntime-web');
  assert.ok(serviceSrc.includes('recognizeWithNeuralOcr'), 'liveTextService.ts must wire Tier 1 Local Neural OCR');
  // 9. BUG-01 Regression Guard: extractSmartChipsFromText always preserves leading 0 on VN phones
  const vnEdgeChips = extractSmartChipsFromText(
    'Kho DC01: 0941\u200B 160 660 | Huy: 0918 696 538 | +84 0941 160 660'
  ).filter((c) => c.type === 'phone');
  assert.deepStrictEqual(
    vnEdgeChips.map((c) => ({ label: c.label, value: c.value })),
    [
      { label: '0941 160 660', value: '0941160660' },
      { label: '0918 696 538', value: '0918696538' },
    ],
    'BUG-01: extractSmartChipsFromText must preserve leading 0 for 0941 160 660 and 0918 696 538'
  );
  console.log('✓ v16 Local Neural OCR (Self-Hosted ORT WASM + CTC Word-Box + VN Diacritics + Apple 2027 UX) passed!');
}

// v17 Regression Tests: Downsampled DBNet coordinate mapping (paddedW !== mapW), colored-button/dark-taskbar recall,
// tight horizontal unclipping, glyph-ink snapping, and Apple 2027 Icon-Only Lightbox invariants
{
  // 1. Thresholds tuned for white-on-blue buttons, dark taskbars, and tiny toolbar labels (B I U S A H1 H2 H3)
  assert.strictEqual(DBNET_THRESH, 0.24, 'DBNET_THRESH must be 0.24 for high recall on colored/dark UI');
  assert.strictEqual(DBNET_BOX_THRESH, 0.45, 'DBNET_BOX_THRESH must be 0.45 for colored/dark UI buttons');
  assert.strictEqual(DBNET_MIN_BOX_SIZE_PX, 2, 'DBNET_MIN_BOX_SIZE_PX must be 2 to retain small toolbar glyphs');

  // 2. Downsampled DBNet map (mapW = paddedW / 4, mapH = paddedH / 4) MUST NOT drift toward right/bottom edges
  const origW = 1920;
  const origH = 1080;
  const resizedW = 1280;
  const resizedH = 720;
  const paddedW = 1280;
  const paddedH = 736; // 16px bottom padding
  const mapW = 320; // stride 4x
  const mapH = 184; // stride 4x
  const prob = new Float32Array(mapW * mapH);
  const fillMap = (x0: number, y0: number, x1: number, y1: number, val: number) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        prob[y * mapW + x] = val;
      }
    }
  };
  // Bottom-right dark taskbar clock "04:29 AM" at ~x: 90%..97%, y: 95%..98% in resized space
  // resized x: 1152..1240 -> map x: 288..310; resized y: 684..704 -> map y: 171..176
  fillMap(288, 171, 310, 176, 0.48); // lower prob white-on-dark taskbar clock
  // Tiny 2px-tall toolbar letter "B" in map space (prob 0.52)
  fillMap(40, 20, 44, 21, 0.52);

  const dsBoxes = extractDbNetBoxes(prob, mapW, mapH, origW, origH, resizedW, resizedH, {
    paddedW,
    paddedH,
  });
  assert.strictEqual(dsBoxes.length, 2, `Expected 2 detected boxes (toolbar glyph + dark taskbar clock), got ${dsBoxes.length}`);
  const clockBox = dsBoxes[1];
  assert.ok(
    clockBox.bbox.x0 >= 0.88 && clockBox.bbox.x1 <= 0.99,
    `Clock x must map accurately near [0.90, 0.97] without stride drift, got [${clockBox.bbox.x0.toFixed(3)}, ${clockBox.bbox.x1.toFixed(3)}]`
  );
  assert.ok(
    clockBox.bbox.y0 >= 0.93 && clockBox.bbox.y1 <= 1.0,
    `Clock y must map accurately near [0.95, 0.98] without stride drift, got [${clockBox.bbox.y0.toFixed(3)}, ${clockBox.bbox.y1.toFixed(3)}]`
  );

  // 3. Glyph-ink snapping trims trailing adjacent icon next to phone number & recovers clipped leading glyph
  const W = 200;
  const H = 48;
  const buf = new Uint8ClampedArray(W * H * 4);
  // Apple Blue button background (#0A84FF)
  for (let i = 0; i < W * H; i++) {
    buf[i * 4] = 10;
    buf[i * 4 + 1] = 132;
    buf[i * 4 + 2] = 255;
    buf[i * 4 + 3] = 255;
  }
  const paintWhite = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = (y * W + x) * 4;
        buf[p] = 255;
        buf[p + 1] = 255;
        buf[p + 2] = 255;
      }
    }
  };
  // White text "0941 160 660" at x=20..112, y=16..28, plus detached copy icon at x=126..136 (13px gap)
  paintWhite(20, 16, 112, 28);
  paintWhite(126, 16, 136, 28);
  const snappedNoIcon = snapDbNetBoxToGlyphInk(buf, W, W, H, {
    x0: 22 / W, // clipped 2px on left edge -> must micro-expand back to x=20
    y0: 14 / H,
    x1: 138 / W, // spilled onto adjacent copy icon -> must trim off icon
    y1: 30 / H,
  });
  assert.ok(
    snappedNoIcon.x0 * W <= 20.5,
    `snapDbNetBoxToGlyphInk must recover clipped leading glyph at x=20, got ${(snappedNoIcon.x0 * W).toFixed(1)}`
  );
  assert.ok(
    snappedNoIcon.x1 * W <= 116,
    `snapDbNetBoxToGlyphInk must trim detached trailing icon at x=126..136, got ${(snappedNoIcon.x1 * W).toFixed(1)}`
  );

  // 4. Apple 2027 Icon-Only Lightbox UX invariants
  const lightboxSrc = fs.readFileSync(
    path.resolve(__dirname, '../components/notes/quick-note/QuickNoteImageLightbox.tsx'),
    'utf8'
  );
  assert.ok(!lightboxSrc.includes('backdrop-blur'), 'QuickNoteImageLightbox must never use backdrop-blur');
  assert.ok(!lightboxSrc.includes('transition-all'), 'QuickNoteImageLightbox must never use transition-all');
  assert.ok(!lightboxSrc.includes('ease-['), 'QuickNoteImageLightbox must never use arbitrary ease-[...]');
  assert.ok(!lightboxSrc.includes('prefers-reduced-motion'), 'QuickNoteImageLightbox must preserve motionGuardian invariant');
  assert.ok(!/>\s*Hiện vùng chữ\s*</.test(lightboxSrc), 'Top Live Text toggle must be icon-only without visible Hiện vùng chữ label');
  assert.ok(!/>\s*Sao chép tất cả/.test(lightboxSrc), 'Top Copy All Text button must be icon-only without visible Sao chép tất cả label');
  assert.ok(!lightboxSrc.includes('Chép chữ'), 'Duplicate bottom Chép chữ text button must be removed');
  assert.ok(!/>\s*Ảnh ghi chú\s*</.test(lightboxSrc), 'Redundant visible Ảnh ghi chú top label must be removed');
  assert.ok(!lightboxSrc.includes('Kéo chọn chữ'), 'Noisy bottom helper text must be removed');
  console.log('✓ v17 DBNet stride mapping, colored/dark recall, glyph snapping & icon-only Apple 2027 Lightbox passed!');
}

// v18 Regression Tests: Dual-Polarity DBNet Recall (white text on dark/photo backgrounds),
// IoU-based deduplication merge, and zero bbox drift across 16:9, 16:10, 4:3, and 9:16 aspect ratios
{
  const mean: readonly [number, number, number] = [0.485, 0.456, 0.406];
  const std: readonly [number, number, number] = [0.229, 0.224, 0.225];
  // 2x1 RGBA buffer: pixel 0 is pure white text (255,255,255), pixel 1 is dark bg (16,16,16)
  const rgba = new Uint8ClampedArray([
    255, 255, 255, 255,
    16, 16, 16, 255,
  ]);
  const invTensor = buildInvertedDetTensorData(rgba, 2, mean, std);
  assert.strictEqual(invTensor.length, 3 * 2 * 1, 'Inverted tensor must have CHW size 3*W*H');
  // After inversion, white text becomes dark (lower normalized value) and dark bg becomes light (higher normalized value)
  assert.ok(invTensor[0] < invTensor[1], 'White text pixel must invert to darker intensity than dark background');

  // IoU calculation checks
  const boxA = { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.2 };
  const boxB = { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.2 };
  const boxDisjoint = { x0: 0.6, y0: 0.6, x1: 0.9, y1: 0.7 };
  assert.ok(Math.abs(computeBBoxIoU(boxA, boxB) - 1) < 1e-6, 'Identical boxes must have IoU = 1');
  assert.strictEqual(computeBBoxIoU(boxA, boxDisjoint), 0, 'Disjoint boxes must have IoU = 0');

  // mergeDualPolarityBoxes keeps primary boxes, recovers missed white-on-dark secondary boxes, and drops duplicates
  const primary = [
    { bbox: { x0: 0.1, y0: 0.5, x1: 0.45, y1: 0.55 }, pixelBox: { x0: 100, y0: 500, x1: 450, y1: 550 }, score: 0.91 },
  ];
  const secondary = [
    // Duplicate overlapping primary (IoU > 0.35) -> must be dropped
    { bbox: { x0: 0.11, y0: 0.5, x1: 0.44, y1: 0.55 }, pixelBox: { x0: 110, y0: 500, x1: 440, y1: 550 }, score: 0.78 },
    // White hero headline on dark/photo header (IoU = 0) -> must be recovered and sorted first
    { bbox: { x0: 0.15, y0: 0.08, x1: 0.85, y1: 0.16 }, pixelBox: { x0: 150, y0: 80, x1: 850, y1: 160 }, score: 0.82 },
  ];
  const merged = mergeDualPolarityBoxes(primary, secondary, 0.35);
  assert.strictEqual(merged.length, 2, `Expected 2 merged dual-polarity boxes, got ${merged.length}`);
  assert.ok(merged[0].bbox.y0 < merged[1].bbox.y0, 'Merged boxes must be sorted in top-to-bottom reading order');
  assert.strictEqual(merged[0].bbox.y0, 0.08, 'Recovered white-on-dark hero headline must appear first');

  // Zero DBNet bbox drift across 16:9, 16:10, 4:3, and 9:16 aspect ratios
  const aspectCases = [
    { label: '16:9', w: 1920, h: 1080 },
    { label: '16:10', w: 1920, h: 1200 },
    { label: '4:3', w: 1600, h: 1200 },
    { label: '9:16', w: 1080, h: 1920 },
  ];
  for (const tc of aspectCases) {
    const spec = computeDetResizeDimensions(tc.w, tc.h, 1440);
    const mW = spec.paddedW / 4;
    const mH = spec.paddedH / 4;
    const pMap = new Float32Array(mW * mH);
    // Place a text box at normalized [0.20..0.60] x [0.40..0.46] in resized image space
    const xStart = Math.round((spec.resizedW * 0.2) / 4);
    const xEnd = Math.round((spec.resizedW * 0.6) / 4);
    const yStart = Math.round((spec.resizedH * 0.4) / 4);
    const yEnd = Math.round((spec.resizedH * 0.46) / 4);
    for (let y = yStart; y <= yEnd; y++) {
      for (let x = xStart; x <= xEnd; x++) {
        pMap[y * mW + x] = 0.88;
      }
    }
    const res = extractDbNetBoxes(pMap, mW, mH, tc.w, tc.h, spec.resizedW, spec.resizedH, {
      paddedW: spec.paddedW,
      paddedH: spec.paddedH,
    });
    assert.strictEqual(res.length, 1, `${tc.label}: expected 1 box`);
    assert.ok(
      Math.abs(res[0].bbox.x0 - 0.2) < 0.03 && Math.abs(res[0].bbox.x1 - 0.6) < 0.03,
      `${tc.label}: X bbox drifted [${res[0].bbox.x0.toFixed(3)}, ${res[0].bbox.x1.toFixed(3)}]`
    );
    assert.ok(
      Math.abs(res[0].bbox.y0 - 0.4) < 0.03 && Math.abs(res[0].bbox.y1 - 0.46) < 0.03,
      `${tc.label}: Y bbox drifted [${res[0].bbox.y0.toFixed(3)}, ${res[0].bbox.y1.toFixed(3)}]`
    );
  }

  const workerSrcV18 = fs.readFileSync(path.resolve(__dirname, '../workers/neuralOcrWorker.ts'), 'utf8');
  assert.ok(workerSrcV18.includes('buildInvertedDetTensorData'), 'neuralOcrWorker must build inverted DBNet tensor for dual-polarity recall');
  assert.ok(workerSrcV18.includes('mergeDualPolarityBoxes'), 'neuralOcrWorker must merge primary + inverted DBNet boxes');
  console.log('✓ v18 Dual-Polarity DBNet Recall, IoU Merge & Multi-Aspect-Ratio Zero-Drift passed!');
}
