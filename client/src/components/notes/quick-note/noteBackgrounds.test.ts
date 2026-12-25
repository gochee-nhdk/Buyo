import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VALID_NOTE_BACKGROUND_STYLES,
  resolveNoteBackgroundStyle,
  type QuickNoteBackgroundStyle,
  type QuickNoteColor,
  type QuickNoteItem,
} from '../../../types/workspace';
import {
  COLOR_MAP,
  NOTE_BACKGROUND_CLASS_MAP,
  NOTE_BACKGROUND_STYLES,
  getNoteAccentCssVars,
  getNoteBackgroundClassName,
} from './noteHelpers';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('=== NOTE BACKGROUND STYLES & READABILITY GUARDRAILS TESTS ===');

// 1. All 8 background styles are defined with complete Vietnamese metadata and static allowlisted classes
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
  assert.ok(meta.label.trim().length > 0, `Missing label for ${meta.id}`);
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
console.log('[PASS] 1. All 8 curated background styles have complete metadata & allowlisted class names');

// 2. Safe fallback to 'plain' for legacy undefined, null, or untrusted/XSS values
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
}
console.log('[PASS] 2. Untrusted/legacy backgroundStyle values safely fall back to plain');

// 3. All 5 QuickNoteColor themes define valid RGB CSS custom properties for background harmony
const NOTE_COLORS: QuickNoteColor[] = ['amber', 'blue', 'emerald', 'purple', 'rose'];
const RGB_TRIPLET_RE = /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/;
for (const color of NOTE_COLORS) {
  const entry = COLOR_MAP[color];
  assert.ok(entry, `Missing COLOR_MAP entry for ${color}`);
  assert.match(entry.accentRgb, RGB_TRIPLET_RE, `Invalid accentRgb for ${color}`);
  assert.match(entry.accentAltRgb, RGB_TRIPLET_RE, `Invalid accentAltRgb for ${color}`);
  const vars = getNoteAccentCssVars(color);
  assert.equal(vars['--note-accent-rgb'], entry.accentRgb);
  assert.equal(vars['--note-accent-alt-rgb'], entry.accentAltRgb);
}
console.log('[PASS] 3. All 5 QuickNoteColor accents map cleanly to CSS custom properties');

// 4. Verify index.css defines all 8 classes with zero blur/backdrop-filter and pointer-events: none
const indexCss = fs.readFileSync(path.resolve(__dirname, '../../../index.css'), 'utf8');
for (const styleId of EXPECTED_STYLES) {
  assert.ok(
    indexCss.includes(`.apple-note-bg-${styleId}`),
    `index.css must define .apple-note-bg-${styleId}`
  );
}
assert.ok(!/backdrop-filter\s*:/i.test(indexCss), 'index.css must keep zero backdrop-filter');
assert.ok(!/filter\s*:\s*[^;]*blur\(/i.test(indexCss), 'index.css must keep zero filter: blur()');
console.log('[PASS] 4. All 8 static CSS classes exist in index.css with zero blur/backdrop-filter');

// 5. Verify note JSON serialization round-trip preserves valid backgroundStyle and sanitizes invalid ones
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
const roundTripped = JSON.parse(JSON.stringify(sampleNote)) as QuickNoteItem;
assert.equal(resolveNoteBackgroundStyle(roundTripped.backgroundStyle), 'aurora');
assert.equal(resolveNoteBackgroundStyle({ ...roundTripped, backgroundStyle: 'invalid-bg' as any }.backgroundStyle), 'plain');
console.log('[PASS] 5. Backup/JSON serialization round-trips backgroundStyle cleanly');
