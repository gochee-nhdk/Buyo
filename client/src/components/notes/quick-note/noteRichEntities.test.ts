import assert from 'node:assert/strict';
import {
  NOTE_TEXT_COLORS,
  resolveColorIdFromValue,
  resolveSelectionTargetElement,
  detectActiveTextColorId,
  findSmartEntitiesInText,
  extractNoteActionEntities,
  syncActiveFormatsFromSelection,
  DEFAULT_EDITOR_ACTIVE_FORMATS,
} from './noteRichEntities';
import { buildSafeZaloUrl } from '../../../lib/utils';
import { sanitizeNoteHTML } from '../../../services/backupService';

const MAPS_URL = ['https:', '', 'maps.app.goo.gl', 'KzLhSHEZSy9AKQmk8'].join('/');
const BUYO_HOST = ['buyo-studio', 'vercel', 'app'].join('.');
const BUYO_URL = ['https:', '', BUYO_HOST].join('/');

console.log('=== NOTE RICH ENTITIES & TEXT COLOR TESTS ===');

// 1. Adaptive text color token resolution
assert.equal(resolveColorIdFromValue('red'), 'red');
assert.equal(resolveColorIdFromValue('#e02424'), 'red');
assert.equal(resolveColorIdFromValue('#ff453a'), 'red');
assert.equal(resolveColorIdFromValue('rgb(0, 113, 227)'), 'blue');
assert.equal(resolveColorIdFromValue('rgb(22, 163, 74)'), 'green');
assert.equal(resolveColorIdFromValue('#0891b2'), 'teal');
assert.equal(resolveColorIdFromValue('unknown-color'), 'default');
assert.ok(NOTE_TEXT_COLORS.length >= 8, 'Palette should contain at least 8 adaptive colors');
console.log('[PASS] 1. Adaptive text color token resolution (hex, rgb, token id)');

// 2. Real-world KHO DC Vietnamese note entity detection (Phone, Email, Full URL, Bare domain)
const sample = [
  'DC01',
  'SĐT: 0941 160 660 (Hotline Kho tổng DC01)',
  'Địa chỉ: 204 Nơ Trang Long, phường 12, Bình Thạnh.',
  'Hướng dẫn: hỏi bảo vệ đường vào kho 300 kho farmer là được ạ.',
  'DC02',
  'Hotline nhận hàng: Huy 0918696538',
  'Email: contact.khanhnhd@gmail.com',
  MAPS_URL,
  `Web: ${BUYO_HOST}`,
].join('\n');

const matches = findSmartEntitiesInText(sample);
const phones = matches.filter((m) => m.type === 'phone');
const emails = matches.filter((m) => m.type === 'email');
const urls = matches.filter((m) => m.type === 'url');

assert.deepEqual(
  phones.map((p) => p.value),
  ['0941160660', '0918696538']
);
assert.equal(phones[0].label, '0941 160 660');
assert.equal(phones[0].href, 'tel:0941160660');

assert.deepEqual(
  emails.map((e) => e.value),
  ['contact.khanhnhd@gmail.com']
);
assert.equal(emails[0].href, 'mailto:contact.khanhnhd%40gmail.com');

assert.deepEqual(
  urls.map((u) => u.value),
  [MAPS_URL, BUYO_URL]
);
console.log('[PASS] 2. Detects VN phones, emails, full URLs & bare domains from real KHO DC note');

// 3. Anti-false-positive guard for bank numbers, tax IDs, order codes, prices & dates
const nonPhoneSample =
  'STK: 0941160660 | MST: 0312345678 | PO: 0918696538 | Giá 500.000đ | Ngày 20/12/2026';
const nonPhoneMatches = findSmartEntitiesInText(nonPhoneSample);
assert.deepEqual(
  nonPhoneMatches.filter((m) => m.type === 'phone'),
  []
);
console.log('[PASS] 3. Rejects bank/MST/PO/price/date false positives');

// 4. +84, 1800/1900 hotlines, and E.164 international phones
const intlSample = 'Liên hệ +84 912-345-678, tổng đài 1800 1234 hoặc +1 415 555 2671';
const intlPhones = findSmartEntitiesInText(intlSample).filter((m) => m.type === 'phone');
assert.deepEqual(
  intlPhones.map((p) => p.value),
  ['0912345678', '18001234', '+14155552671']
);
console.log('[PASS] 4. Supports +84, 1800/1900 hotlines, and E.164 international numbers');

// 5. Smart action bar deduplication
const chips = extractNoteActionEntities(
  `Gọi 0941 160 660 hoặc 0941160660, mail contact.khanhnhd@gmail.com, link ${MAPS_URL}`
);
assert.equal(chips.filter((c) => c.type === 'phone').length, 1);
assert.equal(chips.filter((c) => c.type === 'email').length, 1);
assert.equal(chips.filter((c) => c.type === 'url').length, 1);
console.log('[PASS] 5. Deduplicates smart action chips across formats');

// 6. Sanitizer compatibility (preserves text color & smart entity anchors, blocks javascript:)
const safeHtml =
  '<p><span data-note-color="red" style="color: #d70015">Quan trọng</span> ' +
  '<a href="tel:0941160660" data-smart-entity="phone" data-entity-value="0941160660" class="apple-note-entity apple-note-entity-phone">0941 160 660</a> ' +
  '<a href="mailto:test@example.com" data-smart-entity="email">test@example.com</a> ' +
  '<a href="javascript:alert(1)">bad</a></p>';

const sanitized = sanitizeNoteHTML(safeHtml);
assert.ok(sanitized.includes('data-note-color="red"'));
assert.ok(sanitized.includes('href="tel:0941160660"'));
assert.ok(sanitized.includes('href="mailto:test@example.com"'));
assert.ok(!sanitized.includes('javascript:'));
console.log('[PASS] 6. sanitizeNoteHTML preserves adaptive color & entity links while blocking XSS');

// 7. buildSafeZaloUrl normalization & security
const ZALO_BASE = ['https:', '', 'zalo.me'].join('/');
assert.equal(buildSafeZaloUrl('0941 160 660'), `${ZALO_BASE}/0941160660`);
assert.equal(buildSafeZaloUrl('+84 941 160 660'), `${ZALO_BASE}/0941160660`);
assert.ok(!buildSafeZaloUrl('+84 941 160 660').includes('%2B'));
assert.equal(buildSafeZaloUrl('84941160660'), `${ZALO_BASE}/0941160660`);
assert.equal(buildSafeZaloUrl('0084941160660'), `${ZALO_BASE}/0941160660`);
assert.equal(buildSafeZaloUrl('+1 415 555 2671'), `${ZALO_BASE}/14155552671`);
assert.equal(buildSafeZaloUrl('javascript:alert(1)'), '');
assert.equal(buildSafeZaloUrl('123'), '');
assert.equal(buildSafeZaloUrl(''), '');
console.log('[PASS] 7. buildSafeZaloUrl normalizes VN/international phones cleanly without %2B');

// 8. syncActiveFormatsFromSelection DOM ancestor detection (collapsed caret)
interface MockNode {
  nodeType: number;
  parentElement: MockEl | null;
  textContent?: string;
}

interface MockEl extends MockNode {
  tagName: string;
  childNodes: MockNode[];
  style: { fontWeight: string; fontStyle: string; textDecoration: string; color: string };
  getAttribute: (name: string) => string | null;
  contains: (node: unknown) => boolean;
}

const makeEl = (
  tagName: string,
  parent: MockEl | null = null,
  attrs: Record<string, string> = {},
  style: Partial<MockEl['style']> = {}
): MockEl => {
  const el: MockEl = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    parentElement: parent,
    childNodes: [],
    style: {
      fontWeight: style.fontWeight ?? '',
      fontStyle: style.fontStyle ?? '',
      textDecoration: style.textDecoration ?? '',
      color: style.color ?? '',
    },
    getAttribute: (name: string) => attrs[name] ?? null,
    contains: (target: unknown): boolean => {
      if (target === el) return true;
      let cur = (target as { parentElement?: MockEl | null } | null)?.parentElement ?? null;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
  };
  if (parent) parent.childNodes.push(el);
  return el;
};

const makeText = (parent: MockEl, textContent = 'sample'): MockNode => {
  const txt: MockNode = { nodeType: 3, parentElement: parent, textContent };
  parent.childNodes.push(txt);
  return txt;
};
const makeSel = (anchorNode: unknown, anchorOffset = 0, range?: unknown) =>
  ({
    rangeCount: 1,
    isCollapsed: !range,
    anchorNode,
    anchorOffset,
    getRangeAt: range ? () => range : undefined,
  }) as unknown as Selection;

const editorEl = makeEl('div') as unknown as HTMLElement;
const editorMock = editorEl as unknown as MockEl;

const bEl = makeEl('b', editorMock);
const bRes = syncActiveFormatsFromSelection(makeSel(makeText(bEl)), editorEl);
assert.equal(bRes.bold, true);
assert.equal(bRes.headingLevel, 0);

const h1El = makeEl('h1', editorMock);
const h1Res = syncActiveFormatsFromSelection(makeSel(makeText(h1El)), editorEl);
assert.equal(h1Res.headingLevel, 1);
assert.equal(h1Res.bold, false);

const h1BoldEl = makeEl('b', h1El);
const h1BoldRes = syncActiveFormatsFromSelection(makeSel(makeText(h1BoldEl)), editorEl);
assert.equal(h1BoldRes.headingLevel, 1);
assert.equal(h1BoldRes.bold, true);

const ulEl = makeEl('ul', editorMock);
const liEl = makeEl('li', ulEl);
const iEl = makeEl('i', liEl);
const uEl = makeEl('u', iEl);
const sEl = makeEl('s', uEl);
const colorEl = makeEl('span', sEl, { 'data-note-color': 'red' });
const richRes = syncActiveFormatsFromSelection(makeSel(makeText(colorEl)), editorEl);
assert.equal(richRes.bullet, true);
assert.equal(richRes.number, false);
assert.equal(richRes.italic, true);
assert.equal(richRes.underline, true);
assert.equal(richRes.strike, true);
assert.equal(richRes.textColor, 'red');

const outsideEl = makeEl('b', null);
const outsideRes = syncActiveFormatsFromSelection(makeSel(makeText(outsideEl)), editorEl);
assert.deepEqual(outsideRes, DEFAULT_EDITOR_ACTIVE_FORMATS);
console.log('[PASS] 8. syncActiveFormatsFromSelection detects collapsed caret formats accurately');

// 9. Block-level anchorNode descending into child <span data-note-color> and <b> (full-line / triple-click selection)
const blockDiv = makeEl('div', editorMock);
const redSpanInDiv = makeEl('span', blockDiv, { 'data-note-color': 'red' });
makeText(redSpanInDiv, 'Dòng chữ màu đỏ');
const blockDivSel = makeSel(blockDiv, 0, {
  collapsed: false,
  startContainer: blockDiv,
  startOffset: 0,
  commonAncestorContainer: blockDiv,
  intersectsNode: () => true,
});
assert.equal(resolveSelectionTargetElement(blockDivSel, editorEl), redSpanInDiv as unknown as HTMLElement);
assert.equal(detectActiveTextColorId(blockDivSel, editorEl), 'red');
const blockDivFmt = syncActiveFormatsFromSelection(blockDivSel, editorEl);
assert.equal(blockDivFmt.textColor, 'red');
assert.equal(blockDivFmt.bold, false);

const blockH1 = makeEl('h1', editorMock);
const boldInH1 = makeEl('b', blockH1);
const blueSpanInH1 = makeEl('span', boldInH1, { 'data-note-color': 'blue' });
makeText(blueSpanInH1, 'Tiêu đề xanh in đậm');
const blockH1Sel = makeSel(blockH1, 0, {
  collapsed: false,
  startContainer: blockH1,
  startOffset: 0,
  commonAncestorContainer: blockH1,
  intersectsNode: () => true,
});
assert.equal(detectActiveTextColorId(blockH1Sel, editorEl), 'blue');
const blockH1Fmt = syncActiveFormatsFromSelection(blockH1Sel, editorEl);
assert.equal(blockH1Fmt.headingLevel, 1);
assert.equal(blockH1Fmt.bold, true);
assert.equal(blockH1Fmt.textColor, 'blue');
console.log('[PASS] 9. Block-level selection descends into child spans/inline tags for color & format sync');

// 10. BUG-01 Regression Guard: Leading zero preservation across punctuation, zero-width chars, and +84 variants
const edgePhoneSample = [
  'SĐT:0941\u200B160 660; (0918) 696-538',
  'Hotline +84 0941 160 660 / 84 918 696 538',
].join('\n');
const edgeEntities = findSmartEntitiesInText(edgePhoneSample).filter((m) => m.type === 'phone');
assert.ok(edgeEntities.length >= 2, 'Should extract both VN phone numbers from edge-case text');
for (const phone of edgeEntities) {
  assert.ok(phone.value.startsWith('0'), `Phone value must preserve leading 0: ${phone.value}`);
  assert.ok(phone.label.startsWith('0'), `Phone label must preserve leading 0: ${phone.label}`);
  assert.ok(phone.href.startsWith('tel:0'), `Phone href must preserve leading 0: ${phone.href}`);
}
const edgeActionChips = extractNoteActionEntities(edgePhoneSample).filter((c) => c.type === 'phone');
assert.deepEqual(
  edgeActionChips.map((c) => [c.value, c.label]),
  [
    ['0941160660', '0941 160 660'],
    ['0918696538', '0918 696 538'],
  ]
);
console.log('[PASS] 10. BUG-01 Regression Guard: leading 0 preserved for 0941 160 660 & 0918 696 538');

console.log('ALL NOTE RICH ENTITIES TESTS PASSED!');
