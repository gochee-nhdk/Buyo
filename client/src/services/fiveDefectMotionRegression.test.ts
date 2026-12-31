import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const srcRoot = path.resolve(__dirname, '..');

const readSrc = (relPath: string): string =>
  fs.readFileSync(path.join(srcRoot, relPath), 'utf8');

console.log('=== 5-DEFECT UI/DATA + 120 FPS PROMOTION REGRESSION TESTS ===');

// Defect #1: Accounts Table Password column cannot overflow onto "Đăng nhập" button
const accountRow = readSrc('features/workspace/components/AccountTableRow.tsx');
const workspaceTables = readSrc('features/workspace/components/WorkspaceTables.tsx');

assert.ok(
  /w-\[176px\]\s+max-w-\[176px\]\s+overflow-hidden/.test(accountRow),
  'Defect #1: AccountTableRow password <td> must lock w-[176px] max-w-[176px] overflow-hidden'
);
assert.ok(
  /flex items-center justify-between gap-1\.5 min-w-0 w-full/.test(accountRow),
  'Defect #1: AccountTableRow password inner flex container must enforce min-w-0 w-full'
);
assert.ok(
  !/noTruncate/.test(accountRow),
  'Defect #1: AccountTableRow password QuickCopyChip must NOT pass noTruncate'
);
assert.ok(
  /truncate leading-snug tracking-normal/.test(accountRow) &&
    /shrink-0/.test(accountRow),
  'Defect #1: AccountTableRow password text must truncate cleanly while keeping eye toggle shrink-0'
);
assert.ok(
  /<th className="px-3\.5 py-3 whitespace-nowrap w-\[176px\]">Mật khẩu<\/th>/.test(workspaceTables),
  'Defect #1: WorkspaceTables password <th> must match 176px width'
);
console.log('[PASS] Defect #1: Accounts password column overflow & eye-toggle lock verified');

// Defect #2: Stores / Accounts / Links drag badge cannot bleed across column boundaries
const storeRow = readSrc('features/workspace/components/StoreTableRow.tsx');
const linkRow = readSrc('features/workspace/components/LinkTableRow.tsx');

for (const [name, content] of [
  ['AccountTableRow.tsx', accountRow],
  ['StoreTableRow.tsx', storeRow],
  ['LinkTableRow.tsx', linkRow],
] as const) {
  assert.ok(
    !/Đang di chuyển/.test(content),
    `Defect #2: ${name} must not render overflowing inline "Đang di chuyển" badge inside narrow first <td>`
  );
  assert.ok(
    /overflow-hidden/.test(content) && /flex items-center gap-1\.5 min-w-0 overflow-hidden/.test(content),
    `Defect #2: ${name} first cell wrapper must enforce min-w-0 and overflow-hidden`
  );
}
console.log('[PASS] Defect #2: Zero overflowing drag badge across Stores/Accounts/Links rows verified');

// Defect #3: PO Folder context menu single-line labels, normalized "Xóa thư mục", right-aligned below trigger & toggle-close
const poFolderBar = readSrc('features/po/POFolderBar.tsx');

assert.ok(
  /w-\[208px\]/.test(poFolderBar),
  'Defect #3: POFolderBar context menu must use compact w-[208px] width'
);
assert.ok(
  /<span className="whitespace-nowrap">\{renderedMenu\.folder\.pinned \? 'Bỏ ghim đầu danh sách' : 'Ghim lên đầu'\}<\/span>/.test(
    poFolderBar
  ),
  'Defect #3: POFolderBar pin label must have whitespace-nowrap so it never wraps to 2 lines'
);
assert.ok(
  /<span className="whitespace-nowrap">Xóa thư mục<\/span>/.test(poFolderBar) &&
    !/Xoá thư mục/.test(poFolderBar),
  'Defect #3: POFolderBar delete label must be normalized to "Xóa thư mục" with whitespace-nowrap'
);
assert.ok(
  /data-folder-menu-trigger=\{folder\.id\}/.test(poFolderBar) &&
    /menuCoords = useAnchoredPopover/.test(poFolderBar) && /align: 'end'/.test(poFolderBar) &&
    /left: menuCoords.left/.test(poFolderBar) && !/const handleScroll = \(\) => setMenuState\(null\)/.test(poFolderBar),
  'Defect #3: POFolderBar must tag trigger with data-folder-menu-trigger and right-align below trigger'
);
console.log('[PASS] Defect #3: PO Folder context menu single-line, right-aligned & toggle-close verified');

// Defect #4: Active-folder filterCounts / uniqueVendors / uniqueBranches scoping + PO Drawer floating sheet + tone marks
const poPage = readSrc('features/po/PurchaseOrdersPage.tsx');
const poDrawer = readSrc('features/po/PODetailDrawer.tsx');

const uniqueBranchesMatch = poPage.match(/const uniqueBranches = useMemo\(\(\) => \{[\s\S]*?\}, \[([^\]]+)\]\);/);
assert.ok(
  uniqueBranchesMatch &&
    /for \(const \{ po \} of folderScopedRows\)/.test(uniqueBranchesMatch[0]) &&
    uniqueBranchesMatch[1].includes('folderScopedRows'),
  'Defect #4: uniqueBranches in PurchaseOrdersPage must be scoped to folderScopedRows'
);
const uniqueVendorsMatch = poPage.match(/const uniqueVendors = useMemo\(\(\) => \{[\s\S]*?\}, \[([^\]]+)\]\);/);
assert.ok(
  uniqueVendorsMatch &&
    /for \(const \{ po \} of folderScopedRows\)/.test(uniqueVendorsMatch[0]) &&
    uniqueVendorsMatch[1].includes('folderScopedRows'),
  'Defect #4: uniqueVendors in PurchaseOrdersPage must be scoped to folderScopedRows'
);
const filterCountsMatch = poPage.match(/const filterCounts = useMemo<POColumnFilterCounts>\(\(\) => \{[\s\S]*?\}, \[([^\]]+)\]\);/);
assert.ok(
  filterCountsMatch &&
    /total:\s*folderScopedRows\.length/.test(filterCountsMatch[0]) &&
    /for \(let i = 0; i < folderScopedRows\.length; i\+\+\)/.test(filterCountsMatch[0]) &&
    !/preparedRows/.test(filterCountsMatch[0]) &&
    filterCountsMatch[1].includes('folderScopedRows'),
  'Defect #4: filterCounts in PurchaseOrdersPage must be strictly scoped to folderScopedRows (never global preparedRows)'
);
assert.ok(
  /md:m-2\.5/.test(poDrawer) &&
    /md:h-\[calc\(100%-1\.25rem\)\]/.test(poDrawer) &&
    /md:rounded-\[24px\]/.test(poDrawer) &&
    /border-t md:border\b/.test(poDrawer),
  'Defect #4: PODetailDrawer desktop surface must use Apple 2027 floating Inspector Sheet geometry (zero corner notch)'
);
assert.ok(
  !/Xoá|Huỷ|xoá|huỷ/.test(poDrawer),
  'Defect #4: PODetailDrawer must normalize all Vietnamese tone marks ("Xóa đơn", "Hủy đơn", "Hủy")'
);
console.log('[PASS] Defect #4: Active-folder filter scoping & PO Detail Drawer polish verified');

// Defect #5: QuickPasteModal disabled button visual contrast, textarea resize-none, pipe placeholders, h-9 toolbar buttons
const quickPaste = readSrc('components/excel/QuickPasteModal.tsx');
const indexCss = readSrc('index.css');

assert.ok(
  /disabled:!bg-black\/\[0\.07\]/.test(quickPaste) &&
    /disabled:!text-\[#86868b\]/.test(quickPaste) &&
    /\.fm-primary-pill-surface:disabled/.test(indexCss),
  'Defect #5: Disabled primary button must override unlayered .fm-primary-pill-surface so "Thêm 0 dòng" is clearly muted'
);
assert.ok(
  /resize-none\s+apple-thin-scrollbar/.test(quickPaste) && !/resize-y/.test(quickPaste),
  'Defect #5: QuickPasteModal textarea must use resize-none apple-thin-scrollbar'
);
assert.ok(
  /SAP Business One {2}\| {2}nguyen\.van\.a/.test(quickPaste) &&
    /Báo cáo tồn kho tuần {2}\| {2}https:/.test(quickPaste) &&
    /CH01 {2}\| {2}496 Nguyễn Thị Minh Khai/.test(quickPaste),
  'Defect #5: QuickPasteModal placeholders must use clear "  |  " separators across accounts, links, and stores'
);
assert.ok(
  /inline-flex items-center gap-1\.5 h-9 px-3/.test(quickPaste),
  'Defect #5: QuickPasteModal "Quét từ ảnh" and "Dán Clipboard" buttons must align at h-9'
);
console.log('[PASS] Defect #5: QuickPasteModal disabled button, textarea, placeholders & alignment verified');

// 120 FPS ProMotion Engine GPU & Zero-Double-rAF Invariants
const presenceHook = readSrc('hooks/useAnimatedPresence.ts');
assert.ok(
  /isEntered:\s*isOpen/.test(presenceHook) && !/requestAnimationFrame/.test(presenceHook),
  '120Hz ProMotion: useAnimatedPresence must have zero double-rAF dead latency'
);
assert.ok(
  /\.apple-popover-enter\s*\{[\s\S]*?contain:\s*layout style;/.test(indexCss) &&
    /\.apple-right-drawer-enter\s*\{[\s\S]*?contain:\s*layout style;/.test(indexCss) &&
    /\.apple-modal-enter,\s*\.liquid-droplet-enter\s*\{[\s\S]*?contain:\s*layout style;/.test(indexCss),
  '120Hz ProMotion: Animated overlays/drawers/modals must isolate paint/layout with contain: layout style'
);
console.log('[PASS] 120 FPS ProMotion Animation Engine invariants verified');

// 7-Defect Apple 2027 Borderless HIG & Layout Regression Guards
const mapModal = readSrc('components/ui/MapPreviewModal.tsx');
const calendarGrid = readSrc('components/ui/AppleCalendarGrid.tsx');

// Guard 1: AccountTableRow password QuickCopyChip: no flex-1 directly on QuickCopyChip, geometric dots, zero tracking-[0.14em]
const passwordChipBlock =
  accountRow
    .split('<QuickCopyChip')
    .find((chunk) => chunk.includes('label="mật khẩu"'))
    ?.split('onCopy=')[0] ?? '';
assert.ok(
  passwordChipBlock.length > 0 && !/\bflex-1\b/.test(passwordChipBlock),
  'Guard 1: AccountTableRow password <QuickCopyChip> must NOT apply flex-1 directly'
);
assert.ok(
  /rounded-full bg-current/.test(accountRow) && !/tracking-\[0\.14em\]/.test(accountRow),
  'Guard 1: AccountTableRow must use geometric rounded-full bg-current masked dots with zero tracking-[0.14em] drift'
);

// Guard 2: MapPreviewModal: absolute inset-0 iframe and zero decorative border on modal shell
const mapContentClass = mapModal.match(/contentClassName="([^"]+)"/)?.[1] ?? '';
assert.ok(
  /absolute inset-0 w-full h-full border-0/.test(mapModal),
  'Guard 2: MapPreviewModal <iframe> must use absolute inset-0 w-full h-full border-0'
);
assert.ok(
  mapContentClass.length > 0 && !/\bborder\b/.test(mapContentClass),
  'Guard 2: MapPreviewModal shell must have zero decorative border class'
);

// Guard 3: POFolderBar: zero "+ Tạo thư mục mới", zero black open-state pill, zero ring-1 border on popover
assert.ok(
  !/\+ Tạo thư mục mới/.test(poFolderBar),
  'Guard 3: POFolderBar must not render redundant "+ Tạo thư mục mới" prefix'
);
assert.ok(
  !/bg-\[#1d1d1f\]/.test(poFolderBar),
  'Guard 3: POFolderBar trigger must not use harsh black bg-[#1d1d1f] open-state pill'
);
assert.ok(
  !/ring-1\s+ring-black/.test(poFolderBar),
  'Guard 3: POFolderBar popover must have zero ring-1 border outline'
);

// Guard 4: AppleCalendarGrid: borderless Today cell (zero ring-1 or border)
const todayBranch = calendarGrid.match(/:\s*isToday\s*\?\s*'([^']+)'/)?.[1] ?? '';
assert.ok(
  todayBranch.length > 0 && !/\bring-1\b/.test(todayBranch) && !/\bborder\b/.test(todayBranch),
  'Guard 4: AppleCalendarGrid isToday cell must have zero ring-1 or border classes'
);

console.log('[PASS] 7-Defect Apple 2027 Borderless HIG & Layout regression guards verified');

// 4-Task PO & Quick Note Regression Guards (Borderless Reminder Modal, Right-Aligned PO Actions, Shared Icons, Smart Bulk Move)
const poReminderModal = readSrc('features/po/POReminderSettingsModal.tsx');
const appleDocIconSrc = readSrc('components/notes/quick-note/AppleDocIcon.tsx');
const noteHelpersSrc = readSrc('components/notes/quick-note/noteHelpers.ts');

assert.ok(
  !/\buppercase\b/.test(poReminderModal) &&
    !/\bring-1\b/.test(poReminderModal) &&
    !/\bborder(?:-[btlr])?\s+border-/.test(poReminderModal),
  'Task 1: POReminderSettingsModal must use Sentence-case headings and zero decorative ring-1/border outlines'
);
assert.ok(
  !/Bỏ chọn/.test(poPage) &&
    poPage.includes('sm:justify-end sm:ml-auto') &&
    poPage.includes('selectedFolderMembership') &&
    poPage.includes('isAllInFolder') &&
    poPage.includes('if (movableIds.length === 0) return;'),
  'Tasks 2 & 4: PurchaseOrdersPage must remove Bỏ chọn, right-align global actions, disable already-resident folders, and skip no-op moves'
);
assert.ok(
  appleDocIconSrc.includes("from './appleDocGlyphs'") &&
    noteHelpersSrc.includes("from './appleDocGlyphs'"),
  'Task 3: AppleDocIcon.tsx and noteHelpers.ts must share a single source of truth in appleDocGlyphs.ts'
);
console.log('[PASS] 4-Task PO & Quick Note regression guards verified');

// Buyo V5 Master Overhaul Permanent Regression Guards
const repoRoot = path.resolve(srcRoot, '..', '..');
const walkNonTestFiles = (dir: string): string[] => {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      results.push(...walkNonTestFiles(full));
    } else if (
      /\.(ts|tsx|css)$/.test(entry.name) &&
      !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)
    ) {
      results.push(full);
    }
  }
  return results;
};

const nonTestFiles = walkNonTestFiles(srcRoot);
const v5Violations = {
  transitionAll: [] as string[],
  reducedMotion: [] as string[],
  offBrandBlue: [] as string[],
  rawRangeInput: [] as string[],
  decorativeRing1: [] as string[],
};

for (const filePath of nonTestFiles) {
  const content = fs.readFileSync(filePath, 'utf8');
  const rel = path.relative(srcRoot, filePath).replace(/\\/g, '/');

  if (/\btransition-all\b/.test(content)) {
    v5Violations.transitionAll.push(rel);
  }
  if (
    /@media\s*\(\s*prefers-reduced-motion/i.test(content) ||
    (rel !== 'lib/reducedMotion.ts' && /matchMedia\s*\([^)]*prefers-reduced-motion/i.test(content)) ||
    /\bmotion-reduce:/.test(content)
  ) {
    v5Violations.reducedMotion.push(rel);
  }
  if (/\b(?:bg|text|border|ring|from|to|via)-blue-(?:500|600|700)\b/.test(content)) {
    v5Violations.offBrandBlue.push(rel);
  }
  if (/<input\b[^>]*type=["']range["']/.test(content)) {
    v5Violations.rawRangeInput.push(rel);
  }
  if (/(?<![:-\w])ring-1(?![-\w])/.test(content)) {
    v5Violations.decorativeRing1.push(rel);
  }
}

assert.strictEqual(
  v5Violations.transitionAll.length,
  0,
  `Buyo V5: Zero transition-all allowed in client/src/ (found: ${v5Violations.transitionAll.join(', ')})`
);
assert.strictEqual(
  v5Violations.reducedMotion.length,
  0,
  `Buyo V5: No unconditional system motion media rules or local motion-reduce classes; use lib/reducedMotion.ts (found: ${v5Violations.reducedMotion.join(', ')})`
);
assert.strictEqual(
  v5Violations.offBrandBlue.length,
  0,
  `Buyo V5: Zero off-brand blue-500/600/700 classes allowed in client/src/ (found: ${v5Violations.offBrandBlue.join(', ')})`
);
assert.strictEqual(
  v5Violations.rawRangeInput.length,
  0,
  `Buyo V5: Zero raw <input type="range"> allowed in client/src/; use AppleSlider (found: ${v5Violations.rawRangeInput.join(', ')})`
);
assert.strictEqual(
  v5Violations.decorativeRing1.length,
  0,
  `Buyo V5: Zero decorative ring-1 outlines allowed in client/src/ (found: ${v5Violations.decorativeRing1.join(', ')})`
);

const rootVercel = fs.readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8');
const clientVercel = fs.readFileSync(path.join(repoRoot, 'client', 'vercel.json'), 'utf8');
assert.ok(
  rootVercel.includes("object-src 'none'") && clientVercel.includes("object-src 'none'"),
  "Buyo V5: Both vercel.json and client/vercel.json must enforce CSP object-src 'none'"
);

const gitignore = fs.readFileSync(path.join(repoRoot, '.gitignore'), 'utf8');
assert.ok(
  /^Microsoft\/$/m.test(gitignore),
  'Buyo V5: .gitignore must ignore accidental PowerShell Microsoft/ cache directory'
);

// GPU FLIP Fullscreen & Expand/Collapse Motion Regression Guards (60-120 FPS)
const appleLiquidDialogSrc = readSrc('components/ui/AppleLiquidDialog.tsx');
const filePreviewLightboxSrc = readSrc('components/notes/quick-note/FilePreviewLightbox.tsx');
const writingToolDraftPanelSrc = readSrc('components/notes/quick-note/WritingToolDraftPanel.tsx');
const wordViewerSrc = readSrc('components/notes/quick-note/viewers/WordDocumentViewer.tsx');
const pptViewerSrc = readSrc('components/notes/quick-note/viewers/PowerPointSlideViewer.tsx');
const pdfViewerSrc = readSrc('components/ui/PdfCanvasViewer.tsx');

assert.ok(
  appleLiquidDialogSrc.includes('getBoundingClientRect') &&
    appleLiquidDialogSrc.includes('translate3d(') &&
    appleLiquidDialogSrc.includes('scale(') &&
    appleLiquidDialogSrc.includes('panel.animate(') &&
    appleLiquidDialogSrc.includes('motionTokens.duration.spatial') &&
    appleLiquidDialogSrc.includes('motionTokens.easing.spring') &&
    !appleLiquidDialogSrc.includes('borderRadius') &&
    appleLiquidDialogSrc.includes('flipAnimRef.current.cancel()') &&
    appleLiquidDialogSrc.includes('ResizeObserver') &&
    !/transition-\[(?:width|height|max-width|max-height|padding)/.test(appleLiquidDialogSrc),
  'GPU FLIP: AppleLiquidDialog must implement compositor-only WAAPI FLIP morph with ResizeObserver, in-flight cancellation, and zero CSS layout transitions'
);
assert.ok(
  filePreviewLightboxSrc.includes('fullscreen={effectiveFullscreen}') &&
    filePreviewLightboxSrc.includes('active:scale-95') &&
    !/transition-\[(?:width|height|max-width|max-height|padding)/.test(filePreviewLightboxSrc),
  'GPU FLIP: FilePreviewLightbox must delegate fullscreen morphing cleanly to AppleLiquidDialog without layout transitions'
);
assert.ok(
  writingToolDraftPanelSrc.includes('getBoundingClientRect') &&
    writingToolDraftPanelSrc.includes('translate3d(') &&
    writingToolDraftPanelSrc.includes('scale(') &&
    writingToolDraftPanelSrc.includes('panel.animate(') &&
    writingToolDraftPanelSrc.includes('cubic-bezier(0.22, 1, 0.36, 1)') &&
    writingToolDraftPanelSrc.includes('flipAnimRef.current.cancel()'),
  'GPU FLIP: WritingToolDraftPanel must implement WAAPI FLIP expand/collapse morph with in-flight cancellation'
);
assert.ok(
  wordViewerSrc.includes('transition-transform duration-popover ease-fluid transform-gpu') &&
    pptViewerSrc.includes('transition-transform duration-popover ease-fluid transform-gpu') &&
    pdfViewerSrc.includes('transition-transform duration-popover ease-fluid transform-gpu'),
  'GPU Zoom: WordDocumentViewer, PowerPointSlideViewer, and PdfCanvasViewer must use GPU transform transitions with semantic duration-popover token'
);

console.log('[PASS] GPU FLIP fullscreen, WritingToolDraftPanel & document zoom regression guards verified');
console.log('[PASS] Buyo V5 Master Overhaul permanent regression guards verified');
console.log('=== ALL 5-DEFECT & 120 FPS PROMOTION REGRESSION TESTS PASSED ===');
