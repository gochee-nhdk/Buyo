import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VALID_NOTE_COLORS,
  VALID_NOTE_BACKGROUND_STYLES,
  resolveNoteColor,
  resolveNoteBackgroundStyle,
  type QuickNoteBackgroundStyle,
  type QuickNoteColor,
  type QuickNoteItem,
} from '../../../types/workspace';
import {
  COLOR_MAP,
  NOTE_BACKGROUND_CLASS_MAP,
  NOTE_BACKGROUND_STYLES,
  NOTE_COLOR_ORDER,
  getNoteAccentCssVars,
  getNoteBackgroundClassName,
} from './noteHelpers';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('=== NOTE APPEARANCE, NEUTRAL DEFAULT & BACKGROUND STYLES TESTS ===');

// 1. All 8 background styles have concise non-truncating Vietnamese labels & static classes
const EXPECTED_STYLES: QuickNoteBackgroundStyle[] = [
  'plain',
  'dot-grid',
  'ruled',
  'graph',
  'linen',
  'aurora',
  'editorial',
  'botanical',
];

assert.equal(NOTE_BACKGROUND_STYLES.length, 8, 'Must expose exactly 8 curated background styles');
assert.equal(VALID_NOTE_BACKGROUND_STYLES.size, 8, 'Allowlist Set must contain all 8 styles');

const seenIds = new Set<string>();
for (const meta of NOTE_BACKGROUND_STYLES) {
  assert.ok(!seenIds.has(meta.id), `Duplicate background style id: ${meta.id}`);
  seenIds.add(meta.id);
  assert.ok(VALID_NOTE_BACKGROUND_STYLES.has(meta.id), `Allowlist missing ${meta.id}`);
  assert.ok(meta.label.trim().length > 0 && meta.label.length <= 12, `Label too long or empty for ${meta.id}: "${meta.label}"`);
  assert.ok(meta.description.trim().length > 0, `Missing description for ${meta.id}`);
  assert.ok(meta.group === 'paper' || meta.group === 'creative', `Invalid group for ${meta.id}`);
  assert.equal(
    getNoteBackgroundClassName(meta.id),
    `apple-note-bg-${meta.id}`,
    `Class name mismatch for ${meta.id}`
  );
  assert.equal(NOTE_BACKGROUND_CLASS_MAP[meta.id], `apple-note-bg-${meta.id}`);
}

for (const id of EXPECTED_STYLES) {
  assert.ok(seenIds.has(id), `Expected style ${id} is missing`);
}
console.log('[PASS] 1. All 8 curated background styles have concise labels & allowlisted class names');

// 2. Neutral 'none' color + all 5 tinted colors are valid and define clean RGB CSS custom properties
const EXPECTED_COLORS: QuickNoteColor[] = ['none', 'amber', 'blue', 'emerald', 'purple', 'rose'];
assert.equal(VALID_NOTE_COLORS.size, 6, 'VALID_NOTE_COLORS must include none + 5 tints');
assert.deepEqual([...NOTE_COLOR_ORDER], EXPECTED_COLORS, 'NOTE_COLOR_ORDER must start with none');

const RGB_TRIPLET_RE = /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/;
for (const color of EXPECTED_COLORS) {
  const entry = COLOR_MAP[color];
  assert.ok(entry, `Missing COLOR_MAP entry for ${color}`);
  assert.equal(resolveNoteColor(color), color, `resolveNoteColor failed for ${color}`);
  assert.match(entry.accentRgb, RGB_TRIPLET_RE, `Invalid accentRgb for ${color}`);
  assert.match(entry.accentAltRgb, RGB_TRIPLET_RE, `Invalid accentAltRgb for ${color}`);
  assert.ok(entry.activeRing.length > 0, `Missing activeRing for ${color}`);
  const vars = getNoteAccentCssVars(color);
  assert.equal(vars['--note-accent-rgb'], entry.accentRgb);
  assert.equal(vars['--note-accent-alt-rgb'], entry.accentAltRgb);
}
assert.equal(COLOR_MAP.none.canvasBg, 'bg-white dark:bg-[#1c1c1e]', 'Neutral none color must use pure white / Apple dark elevated canvas');
assert.equal(COLOR_MAP.none.accentRgb, '100, 116, 139', 'Neutral none color must use cool neutral slate RGB');
console.log('[PASS] 2. Neutral none + 5 tinted QuickNoteColor accents map cleanly to CSS custom properties');

// 3. Safe fallback for untrusted/legacy color and backgroundStyle values
const invalidInputs: unknown[] = [
  undefined,
  null,
  '',
  'marble',
  'plain" onclick="alert(1)',
  '../../etc/passwd',
  123,
  {},
];
for (const bad of invalidInputs) {
  assert.equal(resolveNoteBackgroundStyle(bad), 'plain', `Expected fallback to plain for ${String(bad)}`);
  assert.equal(getNoteBackgroundClassName(bad), 'apple-note-bg-plain');
  assert.equal(resolveNoteColor(bad, 'none'), 'none', `Expected fallback to none for ${String(bad)}`);
}
console.log('[PASS] 3. Untrusted/legacy color and backgroundStyle values safely fall back');

// 4. Verify index.css defines all 8 classes, header breathing mask, organic paper grain, and zero blur/backdrop-filter
const indexCss = fs.readFileSync(path.resolve(__dirname, '../../../index.css'), 'utf8');
for (const styleId of EXPECTED_STYLES) {
  assert.ok(
    indexCss.includes(`.apple-note-bg-${styleId}`),
    `index.css must define .apple-note-bg-${styleId}`
  );
}
assert.ok(
  indexCss.includes('apple-note-canvas:not(.apple-note-canvas-compact).apple-note-bg-dot-grid::before'),
  'index.css must mask stationery patterns below the header/toolbar on full canvas'
);
assert.ok(
  indexCss.includes('feTurbulence'),
  'linen style must use organic SVG feTurbulence grain rather than plaid linear gradients'
);
assert.ok(
  indexCss.includes("viewBox='0 0 320 220'"),
  'botanical style must use the 320x220 flush-anchored silk contour waves SVG mask'
);
assert.ok(
  indexCss.includes('mask-position: right bottom;'),
  'botanical silk waves must anchor flush to right bottom corner with zero mid-air cutoff'
);
assert.equal(
  NOTE_BACKGROUND_STYLES.find((s) => s.id === 'botanical')?.label,
  'Sóng lụa',
  'botanical persisted key must display as Sóng lụa'
);
assert.ok(!/backdrop-filter\s*:/i.test(indexCss), 'index.css must keep zero backdrop-filter');
assert.ok(!/filter\s*:\s*[^;]*blur\(/i.test(indexCss), 'index.css must keep zero filter: blur()');
console.log('[PASS] 4. All 8 redesigned CSS surfaces, header mask, and anti-lag guardrails verified');

// 5. Verify reset-to-default & JSON backup round-trip semantics
const sampleNote: QuickNoteItem = {
  id: 'note_bg_test_1',
  title: 'Test Note',
  content: '<p>Hello Buyo</p>',
  noteType: 'note',
  color: 'emerald',
  backgroundStyle: 'aurora',
  createdAt: '2026-12-25T00:00:00.000Z',
  updatedAt: '2026-12-25T00:00:00.000Z',
};
const resetNote: QuickNoteItem = {
  ...sampleNote,
  color: 'none',
  backgroundStyle: 'plain',
};
const roundTripped = JSON.parse(JSON.stringify(resetNote)) as QuickNoteItem;
assert.equal(resolveNoteColor(roundTripped.color), 'none');
assert.equal(resolveNoteBackgroundStyle(roundTripped.backgroundStyle), 'plain');
console.log('[PASS] 5. Default reset (none + plain) and backup JSON round-trip verified');
