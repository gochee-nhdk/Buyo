import assert from 'node:assert/strict';
import {
  NOTE_TEXT_COLORS,
  resolveColorIdFromValue,
  findSmartEntitiesInText,
  extractNoteActionEntities,
} from './noteRichEntities';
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

console.log('ALL NOTE RICH ENTITIES TESTS PASSED!');
