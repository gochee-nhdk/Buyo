import assert from 'node:assert/strict';
import type { NoteImageAttachment } from '@/types/workspace';
import { resolveNoteImageBindings, updateNoteImageById, deleteNoteImageById, isRenderableNoteImageUrl } from './noteImageIdentity';
import { generateInlineImageHtml } from './noteHelpers';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';

const jpeg = 'data:image/jpeg;base64,/9j/4AAQ';
const png = 'data:image/png;base64,iVBORw0KGgo=';
const edited = 'data:image/png;base64,iVBORw0KGgoAAA=';
const svg = 'data:image/svg+xml;base64,PHN2Zy8+';
const make = (id: string, name: string, url: string): NoteImageAttachment =>
  ({ id, name, url, createdAt: '2026-12-30T00:00:00Z' });
const originals = [make('jpg-a', 'one.jpg', jpeg), make('jpg-b', 'two.jpg', jpeg), make('png-c', 'three.png', png), make('svg-d', 'four.svg', svg)];

const legacy = resolveNoteImageBindings([
  { id: '', src: jpeg, alt: 'two.jpg' },
  { id: '', src: jpeg, alt: 'one.jpg' },
  { id: '', src: png, alt: 'three.png' },
  { id: '', src: png, alt: 'four.svg' }, // formerly corrupted by "first raster image" fallback
  { id: '', src: '', alt: 'unavailable.jpg' },
], originals);
assert.deepEqual(legacy.slice(0, 4).map((x) => x.id), ['jpg-b', 'jpg-a', 'png-c', 'svg-d']);
assert.equal(legacy[3].src, '', 'Never display SVG record as unrelated PNG');
assert.equal(legacy[4].src, '', 'Missing data must stay unavailable, never inherit another image');

const dupId = resolveNoteImageBindings([{ id: 'jpg-a', src: jpeg, alt: 'one.jpg' }, { id: 'jpg-a', src: jpeg, alt: 'one.jpg' }], originals);
assert.notEqual(dupId[0].id, dupId[1].id, 'Copied HTML receives independent identity');
assert.equal(dupId[1].src, jpeg);
const updated = updateNoteImageById(originals, { ...originals[0], url: edited });
assert.equal(updated[0].url, edited);
assert.equal(updated[1].url, jpeg, 'Identical URL image remains untouched');
assert.equal(updated[2].url, png);
assert.equal(updated[3].url, svg);
assert.deepEqual(deleteNoteImageById(updated, 'jpg-a').map((x) => x.id), ['jpg-b', 'png-c', 'svg-d']);
assert.equal(isRenderableNoteImageUrl(svg), false);
assert.equal(isRenderableNoteImageUrl('data:image/tiff;base64,AA=='), false);
assert.equal(isRenderableNoteImageUrl('blob:stale'), false);

const html = sanitizeNoteHTML(generateInlineImageHtml(jpeg, 'one.jpg', 'jpg-a') + generateInlineImageHtml(jpeg, 'two.jpg', 'jpg-b'));
assert.ok(html.includes('data-image-id="jpg-a"') && html.includes('data-image-id="jpg-b"'), 'Sanitizer preserves distinct occurrence IDs');
assert.ok(!html.includes('data:image/svg+xml'), 'Inline image never renders SVG');
console.log('[PASS] note image identity, duplicate URL isolation, unavailable legacy sources, and HTML ID preservation');
