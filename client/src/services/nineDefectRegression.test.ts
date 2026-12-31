import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_ROOT = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

function walkSourceFiles(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

console.log('=== 9-DEFECT VISUAL, LAYOUT, OCR & CAMERA REGRESSION SUITE ===');

const indexCss = readSrc('index.css');
const appleDocIcon = readSrc('components/notes/quick-note/AppleDocIcon.tsx');
const noteHelpers = readSrc('components/notes/quick-note/noteHelpers.ts');
const quickNoteWindow = readSrc('components/notes/QuickNoteWindow.tsx');
const purchaseOrdersPage = readSrc('features/po/PurchaseOrdersPage.tsx');
const drawerSrc = readSrc('components/ui/drawer.tsx');
const poDetailDrawerSrc = readSrc('features/po/PODetailDrawer.tsx');
const lightboxSrc = readSrc('components/notes/quick-note/QuickNoteImageLightbox.tsx');
const globalSearchSrc = readSrc('components/ui/GlobalInlineSearch.tsx');
const appShellSrc = readSrc('components/layout/AppShell.tsx');
const cameraModalSrc = readSrc('components/notes/quick-note/QuickNoteCameraModal.tsx');
const liveTextServiceSrc = readSrc('services/liveTextService.ts');
const neuralOcrWorkerSrc = readSrc('workers/neuralOcrWorker.ts');
const sanitizeHtmlSrc = readSrc('lib/sanitizeHtml.ts');

// 1. Defect #1: File Attachment Squircle Icon Badges use data-icon-v="5" + undistorted pure SVG badge (viewBox="0 0 36 12")
assert.ok(appleDocIcon.includes('data-icon-v="5"'), 'AppleDocIcon.tsx must emit data-icon-v="5"');
assert.ok(appleDocIcon.includes('viewBox="0 0 36 12"'), 'AppleDocIcon.tsx must render SVG badge pill with viewBox="0 0 36 12"');
assert.ok(!appleDocIcon.includes('spacingAndGlyphs') && !appleDocIcon.includes('textLength'), 'AppleDocIcon.tsx must NOT horizontally stretch 4-char badges via textLength/spacingAndGlyphs');
assert.ok(noteHelpers.includes('data-icon-v="5"'), 'noteHelpers.ts must emit and auto-upgrade file cards to data-icon-v="5"');
assert.ok(noteHelpers.includes('viewBox="0 0 36 12"'), 'noteHelpers.ts getAppleDocSvg must use SVG badge pill with viewBox="0 0 36 12"');
assert.ok(!noteHelpers.includes('spacingAndGlyphs') && !noteHelpers.includes('textLength='), 'noteHelpers.ts must NOT horizontally stretch 4-char badges via textLength/spacingAndGlyphs');
assert.ok(
  sanitizeHtmlSrc.includes("'text'") && sanitizeHtmlSrc.includes("'textLength'"),
  'sanitizeHtml.ts must allow SVG <text> attributes so DOMPurify preserves v5 badges'
);
assert.ok(
  /\.apple-file-icon-ribbon\s*\{[^}]*width:\s*calc\(100%\s*-\s*8px\)/s.test(indexCss),
  '.apple-file-icon-ribbon must be horizontally inset via width: calc(100% - 8px) to prevent corner clipping'
);
console.log('[PASS] 1. Defect #1: File squircle icon badges locked to v5 undistorted inset SVG pill');

// 2. Defect #2: Uniform fixed 420x60 file cards, zero classic Windows scrollbar arrows, Smart Chip rail scroll fade
assert.ok(
  /\.apple-file-attachment\s*\{[^}]*width:\s*min\(100%,\s*420px\);[^}]*max-width:\s*420px;[^}]*height:\s*60px;/s.test(indexCss),
  '.apple-file-attachment must lock uniform dimensions width: min(100%, 420px), max-width: 420px, height: 60px'
);
assert.ok(
  !/\.apple-file-attachment\s*\{[^}]*408px/s.test(indexCss),
  '.apple-file-attachment must not cap desktop width at 408px'
);
assert.ok(
  indexCss.includes('.apple-thin-scrollbar::-webkit-scrollbar-button'),
  'index.css must suppress ::-webkit-scrollbar-button arrows on .apple-thin-scrollbar'
);
assert.ok(
  /@supports\s*\(-moz-appearance:\s*none\)\s*\{[^}]*\.apple-thin-scrollbar[^}]*scrollbar-width:\s*thin/s.test(indexCss),
  'scrollbar-width: thin must be scoped strictly to Firefox @supports (-moz-appearance: none)'
);
assert.ok(
  indexCss.includes('.apple-chip-rail-fade-right') && indexCss.includes('mask-image'),
  'index.css must define Smart Chip rail scroll fade masks'
);
assert.ok(
  quickNoteWindow.includes('apple-chip-rail-fade-right'),
  'QuickNoteWindow.tsx must apply Smart Chip rail fade classes'
);

const tsxFiles = walkSourceFiles(SRC_ROOT, ['.tsx']);
const filesWithScrollbarThin = tsxFiles.filter((f) => /\bscrollbar-thin\b/.test(fs.readFileSync(f, 'utf8')));
assert.strictEqual(
  filesWithScrollbarThin.length,
  0,
  `Found legacy Tailwind scrollbar-thin in TSX files (use apple-thin-scrollbar): ${filesWithScrollbarThin.join(', ')}`
);
console.log('[PASS] 2. Defect #2: Full-width attachment cards, zero scrollbar-thin/Windows arrows & Smart Chip fade');

// 3. Defect #3: PO KPI Card "Giá trị chờ giao" symmetric 2-line height without redundant 3rd-line full VND block
const kpiBlockMatch = purchaseOrdersPage.match(/showCompactOnMobile[\s\S]*?<\/button>/);
assert.ok(kpiBlockMatch, 'KPI card block with showCompactOnMobile must exist in PurchaseOrdersPage.tsx');
const kpiBlock = kpiBlockMatch[0];
assert.ok(
  purchaseOrdersPage.includes('group relative h-full flex items-center'),
  'PO KPI cards must enforce symmetric h-full height'
);
assert.ok(
  !/sm:hidden\s+text-\[11px\]/.test(kpiBlock),
  'PO KPI card must NOT render a redundant 3rd-line full VND block on mobile (< sm)'
);
console.log('[PASS] 3. Defect #3: PO KPI cards enforce symmetric 2-line Apple 2027 height without double-value stack');

// 4. Defect #4: Mobile Bottom Sheet / Drawer Drag Handle unified inside chrome header with zero negative -mb-*
assert.ok(
  !/-mb-/.test(drawerSrc),
  'drawer.tsx must not use negative bottom margin (-mb-*) on mobile drag handle'
);
assert.ok(
  /bg-\[var\(--fm-surface-chrome\)\][\s\S]{0,300}w-10 h-1\.5/.test(drawerSrc),
  'drawer.tsx must place the mobile drag handle inside the unified chrome header surface'
);
assert.ok(
  !/-mb-/.test(poDetailDrawerSrc),
  'PODetailDrawer.tsx must not use negative bottom margin (-mb-*) on mobile drag handle'
);
console.log('[PASS] 4. Defect #4: Mobile drawer drag handles sit inside unified chrome header with zero -mb-*');

// 5. Defect #5: Lightbox toolbar icon buttons locked to 1:1 circular geometry (aspect-square + rounded-full)
const headerMatch = lightboxSrc.match(/<header[\s\S]*?<\/header>/);
assert.ok(headerMatch, 'QuickNoteImageLightbox.tsx must contain a <header> toolbar');
const headerHtml = headerMatch[0];
const buttonBlocks = headerHtml.split(/<button\b/).slice(1).map((part) => part.split('</button>')[0] ?? '');
assert.ok(buttonBlocks.length >= 6, `Expected >= 6 icon buttons in Lightbox header, found ${buttonBlocks.length}`);
for (const btn of buttonBlocks) {
  assert.ok(btn.includes('aspect-square'), `Lightbox header button missing aspect-square: ${btn.slice(0, 120)}`);
  assert.ok(btn.includes('rounded-full'), `Lightbox header button missing rounded-full: ${btn.slice(0, 120)}`);
}
console.log('[PASS] 5. Defect #5: All Lightbox studio toolbar buttons locked to 1:1 aspect-square circular geometry');

// 6. Defect #6: Live Text OCR Dual-Polarity Recall + v20 Content-Bound Cache Key
assert.ok(
  liveTextServiceSrc.includes("const CACHE_KEY_VERSION = 'v20'"),
  'liveTextService.ts must use CACHE_KEY_VERSION = v20'
);
assert.ok(
  neuralOcrWorkerSrc.includes('buildInvertedDetTensorData') &&
    neuralOcrWorkerSrc.includes('mergeDualPolarityBoxes'),
  'neuralOcrWorker.ts must run dual-polarity inverted DBNet pass and IoU merge'
);
console.log('[PASS] 6. Defect #6: Live Text OCR dual-polarity recall & v20 content-bound cache key verified');

// 7. Defect #7: Quick Search Footer "Mở rộng tìm kiếm" matching rounded bottom corners
assert.ok(
  globalSearchSrc.includes('rounded-b-[22px]') && globalSearchSrc.includes('rounded-b-[18px]'),
  'GlobalInlineSearch.tsx footer button must match rounded-b-[22px] (mobile) and rounded-b-[18px] (desktop)'
);
console.log('[PASS] 7. Defect #7: GlobalInlineSearch footer matches container bottom curves cleanly');

// 8. Defect #8: Quick Note Header Button micro-badge optical separation
assert.ok(
  appShellSrc.includes('-top-1 -right-1 min-w-[16px] h-[16px]'),
  'AppShell.tsx Quick Note badge must use micro-badge sizing (-top-1 -right-1 min-w-[16px] h-[16px])'
);
assert.ok(
  /<AppleNotesBadge\s+size=\{22\}/.test(appShellSrc),
  'AppShell.tsx Quick Note button must render AppleNotesBadge at 22px for crisp contrast and badge clearance'
);
console.log('[PASS] 8. Defect #8: Quick Note header badge has clean micro-badge clearance in Light & Dark modes');

// 9. Defect #9: Camera Capture Modal suppresses Chromium/Edge hover overlays & locks Apple 2027 Camera Studio
assert.ok(cameraModalSrc.includes('disablePictureInPicture'), 'Camera <video> must set disablePictureInPicture');
assert.ok(cameraModalSrc.includes('disableRemotePlayback'), 'Camera <video> must set disableRemotePlayback');
assert.ok(
  cameraModalSrc.includes('controlsList="nodownload nofullscreen noremoteplayback"'),
  'Camera <video> must set controlsList="nodownload nofullscreen noremoteplayback"'
);
assert.ok(cameraModalSrc.includes('pointer-events-none'), 'Camera <video> must use pointer-events-none');
assert.ok(cameraModalSrc.includes('scale-x-[-1]'), 'Camera <video> must mirror front-facing preview naturally');
console.log('[PASS] 9. Defect #9: Camera Studio suppresses browser PiP/hover overlays and mirrors front camera');

// 10. Guardrail #1: Always-On 120 FPS Motion Policy - ZERO prefers-reduced-motion or motion-reduce: in client/src/
const allCodeFiles = walkSourceFiles(SRC_ROOT, ['.ts', '.tsx', '.css']).filter(
  (f) => !f.endsWith('.test.ts') && !f.endsWith('.spec.ts') && !f.endsWith('.spec.tsx')
);
const motionViolations = allCodeFiles.filter((f) => {
  const content = fs.readFileSync(f, 'utf8');
  return /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)|motion-reduce:/.test(content);
});
assert.strictEqual(
  motionViolations.length,
  0,
  `Always-On 120 FPS Motion Policy violation in: ${motionViolations.join(', ')}`
);
console.log('[PASS] 10. Always-On 120 FPS Motion Policy: zero prefers-reduced-motion or motion-reduce: in client/src/');

console.log('=== ALL 10 PERMANENT REGRESSION CHECKS PASSED ===');
