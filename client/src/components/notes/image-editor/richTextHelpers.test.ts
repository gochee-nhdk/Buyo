import assert from 'node:assert/strict';
import {
  applyTextCase,
  normalizeRuns,
  hasCustomRunStyles,
  runsToHtml,
  trimRichRuns,
  type BaseTextStyle,
} from './richTextHelpers';

const baseStyle: BaseTextStyle = {
  color: '#EF4444',
  fontFamily: 'SF Pro',
  fontSize: 24,
  isBold: true,
  isItalic: false,
  isUnderline: false,
  isStrikethrough: false,
};

// 1. Vietnamese case transforms
assert.equal(applyTextCase('chào buổi sáng', 'none'), 'chào buổi sáng');
assert.equal(applyTextCase('chào buổi sáng', 'uppercase'), 'CHÀO BUỔI SÁNG');
assert.equal(applyTextCase('đặt hàng nhanh (zalo)', 'capitalize'), 'Đặt Hàng Nhanh (Zalo)');

// 2. normalizeRuns merges adjacent runs with identical effective styles and strips base defaults
const normalized = normalizeRuns(
  [
    { text: 'Xin ', style: { color: '#EF4444', isBold: true } },
    { text: 'chào ', style: { color: '#ef4444' } },
    { text: 'Việt ', style: { color: '#0A84FF', isUnderline: true } },
    { text: 'Nam', style: { color: '#0A84FF', isUnderline: true } },
  ],
  baseStyle
);
assert.equal(normalized.length, 2);
assert.deepEqual(normalized[0], { text: 'Xin chào ' });
assert.deepEqual(normalized[1], {
  text: 'Việt Nam',
  style: { color: '#0A84FF', isUnderline: true },
});
assert.equal(hasCustomRunStyles(normalized), true);
assert.equal(hasCustomRunStyles([{ text: 'plain' }]), false);

// 3. trimRichRuns trims leading/trailing whitespace while keeping per-word styles intact
const trimmed = trimRichRuns(
  '  Xin chào Việt Nam  ',
  [
    { text: '  Xin ' },
    { text: 'chào', style: { color: '#10B981', isItalic: true } },
    { text: ' Việt Nam  ' },
  ],
  baseStyle
);
assert.equal(trimmed.text, 'Xin chào Việt Nam');
assert.equal(trimmed.runs.length, 3);
assert.deepEqual(trimmed.runs[0], { text: 'Xin ' });
assert.deepEqual(trimmed.runs[1], { text: 'chào', style: { color: '#10B981', isItalic: true } });
assert.deepEqual(trimmed.runs[2], { text: ' Việt Nam' });

// 4. runsToHtml escapes HTML safely and serializes data attributes + scaled font size
const html = runsToHtml(
  'A <B>\nC',
  [
    { text: 'A <B>\n' },
    { text: 'C', style: { color: '#0A84FF', fontSize: 32, isStrikethrough: true } },
  ],
  0.5
);
assert.ok(html.includes('A &lt;B&gt;<br>'));
assert.ok(html.includes('data-rt="1"'));
assert.ok(html.includes('data-color="#0A84FF"'));
assert.ok(html.includes('data-size="32"'));
assert.ok(html.includes('font-size:16px'));
assert.ok(html.includes('line-through'));

console.log('✅ richTextHelpers.test.ts passed');
