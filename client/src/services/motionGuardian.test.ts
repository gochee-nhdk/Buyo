import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('=== ALWAYS-ON APPLE MOTION & LOW-POWER MODE TESTS ===');

const srcRoot = path.resolve(__dirname, '..');
const walkByExt = (dir: string, exts: readonly string[]): string[] => {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkByExt(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
};

// 1. Verify Always-On Motion Policy: ZERO @media (prefers-reduced-motion: reduce) & ZERO motion-reduce: classes
const indexCss = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf8');
assert.ok(
  !/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/i.test(indexCss),
  'index.css must contain ZERO @media (prefers-reduced-motion: reduce) blocks (Always-On Motion Policy)'
);
const liveTextTsx = fs.readFileSync(
  path.resolve(__dirname, '../components/notes/LiveTextOverlay.tsx'),
  'utf8'
);
assert.ok(
  !/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/i.test(liveTextTsx),
  'LiveTextOverlay.tsx must contain ZERO @media (prefers-reduced-motion: reduce) blocks'
);
const motionReduceFiles = walkByExt(srcRoot, ['.tsx', '.css']).filter((f) =>
  /\bmotion-reduce:/.test(fs.readFileSync(f, 'utf8'))
);
assert.strictEqual(
  motionReduceFiles.length,
  0,
  `Disallowed motion-reduce: utility class found in: ${motionReduceFiles.join(', ')}`
);
console.log('[PASS] 1. Always-On Motion Policy: 0 @media (prefers-reduced-motion: reduce) and 0 motion-reduce: classes');

// 2. Verify Zero Liquid Glass / Zero backdrop-filter / Zero CSS blur() across index.css
assert.ok(
  !/(?:-webkit-)?backdrop-filter\s*:/i.test(indexCss),
  'index.css must contain ZERO backdrop-filter declarations (Solid-Surface Anti-Lag policy)'
);
assert.ok(
  !/filter\s*:\s*[^;]*blur\(/i.test(indexCss),
  'index.css must contain ZERO filter: blur() declarations'
);
assert.ok(
  /html\[data-low-power="true"\]\s*\.ambient-canvas-mesh[\s\S]*?display\s*:\s*none\s*!important/i.test(indexCss),
  'index.css must hide ambient canvas layers when html[data-low-power="true"]'
);
console.log('[PASS] 2. Zero Liquid Glass: index.css has 0 backdrop-filter and 0 filter: blur()');

// 3. Verify main.tsx does not call motionGuardian.enforceMotion()
const mainTsx = fs.readFileSync(path.resolve(__dirname, '../main.tsx'), 'utf8');
assert.ok(
  !/motionGuardian\.enforceMotion\s*\(/i.test(mainTsx),
  'main.tsx must NOT call motionGuardian.enforceMotion()'
);
console.log('[PASS] 3. main.tsx stays clean without monkey-patching matchMedia');

// 4. Verify system preference is opt-in, independent of manual low-power state
let reducedMotionMatches = true;
const fakeWindow: any = {
  matchMedia: (q: string) => ({
    matches: q.includes('reduce') ? reducedMotionMatches : false,
    media: q,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
};
const fakeDocument: any = {
  documentElement: {
    dataset: {} as Record<string, string>,
  },
};
(globalThis as any).window = fakeWindow;
(globalThis as any).document = fakeDocument;
// Zustand persists UI settings; isolate that side effect from Node storage.
const storage = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  },
});

fakeWindow.localStorage = globalThis.localStorage;
const { motionGuardian, shouldReduceMotion, triggerLiquidSpringClick } = await import('./motionGuardian');
const { useUiStore, detectDefaultLowPowerMode } = await import('../stores/ui-store');
motionGuardian.enforceMotion();
useUiStore.setState({ lowPowerMode: false, lowPowerModeUserSet: false, respectSystemReducedMotion: false });

assert.strictEqual(shouldReduceMotion(), false, 'OS reduce alone must not change default Buyo animation');
useUiStore.getState().setRespectSystemReducedMotion(true);
assert.strictEqual(shouldReduceMotion(), true, 'Explicit OS opt-in must honor a reduced-motion system');
assert.strictEqual(useUiStore.getState().lowPowerMode, false, 'System opt-in cannot mutate manual low power');
reducedMotionMatches = false;
assert.strictEqual(shouldReduceMotion(), false, 'Changing OS preference must update imperative effects');
console.log('[PASS] 4. Effective motion policy preserves default and honors explicit opt-in');

// 5. Verify WAAPI pulse runs in normal mode, and skips for either reduction path
let animateCalls = 0;
const fakeButton: any = { animate: () => { animateCalls += 1; } };

reducedMotionMatches = true;
useUiStore.getState().setRespectSystemReducedMotion(false);
triggerLiquidSpringClick(fakeButton);
assert.strictEqual(animateCalls, 1, 'Default still animates even with OS reduce');
useUiStore.getState().setRespectSystemReducedMotion(true);
triggerLiquidSpringClick(fakeButton);
assert.strictEqual(animateCalls, 1, 'OS opt-in skips the pulse');
reducedMotionMatches = false;
useUiStore.getState().setLowPowerMode(true);
triggerLiquidSpringClick(fakeButton);
assert.strictEqual(animateCalls, 1, 'Manual low power also skips the pulse');
useUiStore.getState().setLowPowerMode(false);
triggerLiquidSpringClick(fakeButton);
assert.strictEqual(animateCalls, 2, 'Normal effective policy animates again');
useUiStore.getState().setRespectSystemReducedMotion(false);
console.log('[PASS] 5. triggerLiquidSpringClick uses the shared effective policy');

// 6. Verify detectDefaultLowPowerMode() in ui-store.ts ignores OS prefers-reduced-motion
Object.defineProperty(globalThis, 'navigator', {
  value: { hardwareConcurrency: 8 },
  configurable: true,
});

reducedMotionMatches = false;
assert.strictEqual(detectDefaultLowPowerMode(), false, '8 cores + normal motion -> lowPowerMode defaults false');

reducedMotionMatches = true;
assert.strictEqual(detectDefaultLowPowerMode(), false, '8 cores + OS prefers-reduced-motion: reduce -> lowPowerMode still defaults false');

reducedMotionMatches = false;
Object.defineProperty(globalThis, 'navigator', {
  value: { hardwareConcurrency: 4 },
  configurable: true,
});
assert.strictEqual(detectDefaultLowPowerMode(), true, 'hardwareConcurrency <= 4 -> lowPowerMode defaults true');
console.log('[PASS] 6. detectDefaultLowPowerMode() ignores OS reduced-motion and checks <= 4 CPU cores only');

// 7. Performance & 120fps Compositor Anti-Regression Guards
const quickNoteBtn = fs.readFileSync(
  path.resolve(__dirname, '../components/notes/QuickNoteFloatingButton.tsx'),
  'utf8'
);
assert.ok(
  !/animate-ping/.test(quickNoteBtn) && !/backdrop-blur-\[36px\]/.test(quickNoteBtn),
  'QuickNoteFloatingButton must not run infinite animate-ping or 36px backdrop-blur'
);

const motionTs = fs.readFileSync(path.resolve(__dirname, '../lib/motion.ts'), 'utf8');
const stepFnMatch = motionTs.match(/const step = \(now: number\) => \{[\s\S]*?state\.rafId = requestAnimationFrame\(step\);\s*\};/);
assert.ok(stepFnMatch, 'useAppleTabSpring step() function must exist in motion.ts');
assert.ok(
  !/pill\.style\.(?:width|height)\s*=/.test(stepFnMatch![0]),
  'useAppleTabSpring rAF step() must NOT mutate pill.style.width/height (causes layout thrashing)'
);

const appShellTsx = fs.readFileSync(
  path.resolve(__dirname, '../components/layout/AppShell.tsx'),
  'utf8'
);
assert.ok(
  /\(isNoteOpen\s*\|\|\s*hasOpenedQuickNote\)\s*&&[\s\S]*?<QuickNoteWindow\s*\/>/.test(appShellTsx),
  'AppShell.tsx must lazy-mount QuickNoteWindow immediately on first open without a useEffect delay frame'
);
assert.ok(
  /requestIdleCallback/.test(appShellTsx),
  'AppShell.tsx must prefetch frequently opened lazy chunks during browser idle time'
);

const useAnimatedPresenceTs = fs.readFileSync(
  path.resolve(__dirname, '../hooks/useAnimatedPresence.ts'),
  'utf8'
);
assert.ok(
  /shouldRender:\s*isOpen\s*\|\|\s*\(mounted\s*&&\s*!reduce\)/.test(useAnimatedPresenceTs) &&
    /const reduce = useReducedMotion\(\)/.test(useAnimatedPresenceTs) &&
    /\[isOpen, durationMs, mounted, reduce\]/.test(useAnimatedPresenceTs),
  'useAnimatedPresence must render on frame 0 and reactively skip exit duration under effective reduced motion'
);

const stickyHeaderMatch = indexCss.match(/\.sticky-liquid-header\s*\{[^}]*\}/);
assert.ok(
  stickyHeaderMatch && !/backdrop-filter\s*:\s*blur\(24px\)/i.test(stickyHeaderMatch[0]),
  '.sticky-liquid-header must not run heavy blur(24px) behind a 98.5% opaque background'
);

const workspaceTablesTsx = fs.readFileSync(
  path.resolve(__dirname, '../features/workspace/components/WorkspaceTables.tsx'),
  'utf8'
);
assert.ok(
  !/backdrop-blur-/.test(workspaceTablesTsx),
  'WorkspaceTables.tsx must not apply backdrop-blur on the full-viewport data table container'
);
assert.ok(
  /\{activeTab === 'links' &&/.test(workspaceTablesTsx) &&
    /\{activeTab === 'accounts' &&/.test(workspaceTablesTsx) &&
    /\{activeTab === 'stores' &&/.test(workspaceTablesTsx),
  'WorkspaceTables.tsx must render only the active tab panel instead of reconciling all 3 tabs on every click'
);
assert.ok(
  /copiedKey\s*&&\s*copiedKey\.endsWith\(item\.id\)/.test(workspaceTablesTsx),
  'WorkspaceTables.tsx must scope copiedKey per row to avoid full-table re-render cascades on copy'
);

const dataServiceTs = fs.readFileSync(path.resolve(__dirname, './dataService.ts'), 'utf8');
assert.ok(
  !/await\s+this\.logActivity\s*\(/.test(dataServiceTs),
  'dataService.ts must not block CRUD mutations on await this.logActivity()'
);

// Scan all .tsx files under client/src to guarantee ZERO backdrop-blur (Zero Liquid Glass policy)
const walkTsx = (dir: string): string[] => walkByExt(dir, ['.tsx']);
const blurFiles = walkTsx(srcRoot).filter((f) =>
  /\bbackdrop-blur/.test(fs.readFileSync(f, 'utf8'))
);
assert.strictEqual(
  blurFiles.length,
  0,
  `Disallowed backdrop-blur found in: ${blurFiles.join(', ')}`
);

// Ensure opaque pill surfaces never run redundant backdrop-filter GPU readbacks
for (const cls of ['.fm-primary-pill-surface', '.glass-btn-prominent', '.fm-danger-pill-surface', '.fm-success-pill-surface']) {
  const match = indexCss.match(new RegExp(`\\${cls}[^{]*\\{[^}]*\\}`));
  assert.ok(
    match && !/backdrop-filter\s*:/i.test(match[0]),
    `${cls} is an opaque pill surface and must not apply backdrop-filter`
  );
}

// Ensure <tr> elements never animate box-shadow on hover
for (const rowFile of ['LinkTableRow.tsx', 'AccountTableRow.tsx', 'StoreTableRow.tsx']) {
  const rowContent = fs.readFileSync(
    path.resolve(__dirname, `../features/workspace/components/${rowFile}`),
    'utf8'
  );
  const trMatch = rowContent.match(/<tr[\s\S]*?>/);
  assert.ok(
    trMatch && !/box-shadow/.test(trMatch[0]) && !/hover:shadow-\[/.test(trMatch[0]),
    `${rowFile} <tr> must not animate box-shadow on hover (causes table-wide repaint storms)`
  );
}

// 8. Layer-Stacking & Unified Button Anti-Regression Guards
const stickyZMatch = stickyHeaderMatch![0].match(/z-index\s*:\s*(\d+)/);
assert.ok(
  stickyZMatch && Number(stickyZMatch[1]) >= 40,
  '.sticky-liquid-header must keep z-index >= 40 so scrolled search bars never overlap it'
);
const workspaceSearchBarTsx = fs.readFileSync(
  path.resolve(__dirname, '../features/workspace/components/WorkspaceSearchBar.tsx'),
  'utf8'
);
assert.ok(
  !/className="relative\s+z-(?:40|50)/.test(workspaceSearchBarTsx),
  'WorkspaceSearchBar root container must stay below .sticky-liquid-header (z-index < 40)'
);
assert.ok(
  /className="relative\s+z-0\s+isolate\b/.test(workspaceTablesTsx) &&
    !/\bz-(?:30|40|50)\b/.test(workspaceTablesTsx),
  'WorkspaceTables must isolate its stacking context at z-0 and never use z-30+ that slices through WorkspaceSearchBar dropdowns'
);
console.log('[PASS] 7. 120fps Compositor, Zero-Delay Click & Anti-Lag Regression Guards passed');
console.log('[PASS] 8. Sticky Header Layer-Stacking Anti-Regression Guard passed');

// 9. Motion Token Single Source of Truth Sync (motion.ts <-> index.css) - ProMotion 120Hz Contract
const tokenPairs: Array<[string, string, number]> = [
  ['press', '--motion-duration-press', 80],
  ['micro', '--motion-duration-micro', 120],
  ['hover', '--motion-duration-hover', 140],
  ['tabContent', '--motion-duration-tab', 180],
  ['exit', '--motion-duration-exit', 150],
  ['popover', '--motion-duration-popover', 180],
  ['modal', '--motion-duration-modal', 220],
  ['drawer', '--motion-duration-drawer', 240],
  ['toast', '--motion-duration-toast', 220],
  ['sidebar', '--motion-duration-sidebar', 220],
  ['spatial', '--motion-duration-spatial', 260],
  ['themeIris', '--motion-duration-iris', 340],
  ['themeIrisClose', '--motion-duration-iris-close', 300],
];
for (const [tsKey, cssVar, ms] of tokenPairs) {
  assert.ok(
    new RegExp(`${tsKey}\\s*:\\s*${ms}`).test(motionTs) &&
      new RegExp(`${cssVar}\\s*:\\s*${ms}ms`).test(indexCss),
    `motion.ts ${tsKey} (${ms}) must stay synced with index.css ${cssVar} (${ms}ms)`
  );
}
assert.ok(
  /stiffness\s*:\s*580/.test(motionTs) &&
    /damping\s*:\s*38/.test(motionTs) &&
    /mass\s*:\s*0\.55/.test(motionTs),
  'motion.ts spring must use ProMotion 120Hz crisp tuning (stiffness: 580, damping: 38, mass: 0.55)'
);
assert.ok(
  !/requestAnimationFrame\s*\(\s*\(\)\s*=>\s*\{[\s\S]*?requestAnimationFrame/.test(useAnimatedPresenceTs) &&
    /isEntered:\s*isOpen/.test(useAnimatedPresenceTs),
  'useAnimatedPresence.ts must activate isEntered immediately on Frame 0 with zero double-rAF dead latency'
);
console.log('[PASS] 9. Motion Tokens (motion.ts <-> index.css) & Zero-Double-rAF 120Hz ProMotion Guard passed');

// 10. Zero Ambiguous Tailwind Arbitrary Easing Guard (arbitrary ease brackets conflict with tailwindcss-animate)
const arbitraryEasePattern = new RegExp('\\b' + 'ease' + '-\\[[^\\]]+\\]');
const arbitraryEaseFiles = walkTsx(srcRoot).filter((f) =>
  arbitraryEasePattern.test(fs.readFileSync(f, 'utf8'))
);
assert.strictEqual(
  arbitraryEaseFiles.length,
  0,
  `Ambiguous arbitrary Tailwind easing class found (use named tokens ease-smooth/ease-spring/ease-fluid/ease-snappy/ease-exit instead): ${arbitraryEaseFiles.join(', ')}`
);
console.log('[PASS] 10. Zero Ambiguous Tailwind Arbitrary Easing Guard passed');

// 11. Cross-Platform / Cross-OS / Apple HIG 2027 linear() Spring & Legacy Hardware Guards
assert.ok(
  /@supports\s*\(\s*animation-timing-function\s*:\s*linear\(0,\s*1\)\s*\)/.test(indexCss) &&
    /--motion-ease-spring:\s*linear\(/.test(indexCss),
  'index.css must progressively enhance --motion-ease-spring with native CSS linear() spring inside @supports'
);
const gleamMatch = indexCss.match(/@keyframes\s+appleGlassGleam\s*\{[\s\S]*?\}\s*\}/);
assert.ok(
  gleamMatch && !/background-position/.test(gleamMatch[0]) && /translate3d/.test(gleamMatch[0]),
  'appleGlassGleam must use GPU-only translate3d instead of main-thread background-position repaints'
);
assert.ok(
  /@media\s*\(\s*hover\s*:\s*none\s*\)/.test(indexCss) &&
    /@media\s*\(\s*pointer\s*:\s*coarse\s*\)/.test(indexCss),
  'index.css must include touch hover-safety (@media (hover: none)) and coarse-pointer ergonomics (@media (pointer: coarse))'
);
const indexHtml = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const themeInitJs = fs.readFileSync(path.resolve(__dirname, '../../public/theme-init.js'), 'utf8');
const indexHtmlWithoutNoscript = indexHtml.replace(/<noscript>[\s\S]*?<\/noscript>/gi, '');
assert.ok(
  !/\bonload\s*=/i.test(indexHtml),
  'index.html must contain ZERO inline onload= handlers (CSP-safe async font loading)'
);
assert.ok(
  !/<link\b[^>]*rel=["']stylesheet["'][^>]*fonts\.googleapis\.com/i.test(indexHtmlWithoutNoscript) &&
    !/<link\b[^>]*fonts\.googleapis\.com[^>]*rel=["']stylesheet["']/i.test(indexHtmlWithoutNoscript),
  'index.html must not render-block on external Google Fonts stylesheet outside <noscript>'
);
assert.ok(
  /<script\s+src="\/theme-init\.js"\s*><\/script>/i.test(indexHtml) &&
    /(?:fonts\.googleapis\.com|createElement\s*\(\s*['"]link['"]\s*\)|media\s*=\s*['"]all['"])/i.test(themeInitJs),
  'index.html must delegate CSP-safe async font activation to /theme-init.js'
);
Object.defineProperty(globalThis, 'navigator', {
  value: { hardwareConcurrency: 8, deviceMemory: 2 },
  configurable: true,
});
assert.strictEqual(
  detectDefaultLowPowerMode(),
  true,
  'deviceMemory <= 2 GB must auto-enable lowPowerMode even when hardwareConcurrency > 4'
);
console.log('[PASS] 11. Cross-Platform, Apple HIG 2027 linear() Spring & Legacy Hardware Guards passed');

// 12. WCAG 2.2 AA Focus Visible (Light+Dark), Windows Forced Colors & Adaptive Container Queries Guards
assert.ok(
  /button:focus-visible[\s\S]*?outline:\s*2px solid #0071e3/i.test(indexCss) &&
    /\.dark button:focus-visible[\s\S]*?outline:\s*2px solid #5AC8FA/i.test(indexCss),
  'index.css must define high-contrast :focus-visible rings for both Light and Dark modes (WCAG 2.2 SC 2.4.7)'
);
assert.ok(
  /@media\s*\(\s*forced-colors\s*:\s*active\s*\)/i.test(indexCss),
  'index.css must include @media (forced-colors: active) support for Windows High Contrast mode'
);
assert.ok(
  /@container\s+workspace-main\s*\(\s*max-width\s*:\s*599px\s*\)/i.test(indexCss) &&
    /@media\s*\(\s*max-width\s*:\s*360px\s*\)/i.test(indexCss),
  'index.css must include adaptive @container workspace-main and 320px reflow guard rules'
);
assert.ok(
  /adaptive-workspace-main/.test(appShellTsx) && /aria-label="Điều hướng chính"/.test(appShellTsx),
  'AppShell.tsx must wire adaptive-workspace-main container and labeled primary navigation landmark'
);
console.log('[PASS] 12. WCAG 2.2 AA Focus, Forced Colors, 320px Reflow & Container Query Guards passed');

// 13. Sticky Header, iOS Mobile Viewport & Checklist Persistence Regression Guards
const srcDir = path.resolve(__dirname, '..');
const workspacePageTsx = fs.readFileSync(
  path.join(srcDir, 'features', 'workspace', 'UnifiedWorkspacePage.tsx'),
  'utf8'
);
const settingsPageTsx = fs.readFileSync(
  path.join(srcDir, 'features', 'settings', 'SettingsPage.tsx'),
  'utf8'
);
const poPageTsx = fs.readFileSync(
  path.join(srcDir, 'features', 'po', 'PurchaseOrdersPage.tsx'),
  'utf8'
);
const poDrawerTsx = fs.readFileSync(
  path.join(srcDir, 'features', 'po', 'PODetailDrawer.tsx'),
  'utf8'
);
const quickNoteTsx = fs.readFileSync(
  path.join(srcDir, 'components', 'notes', 'QuickNoteWindow.tsx'),
  'utf8'
);

assert.ok(
  !/sticky-liquid-header[^"\n]*-mt-/.test(workspacePageTsx) &&
    !/sticky-liquid-header[^"\n]*-mt-/.test(settingsPageTsx),
  'sticky-liquid-header must not use negative -mt-* margins inside contain:layout keep-alive panes'
);
assert.ok(
  /text-\[16px\]\s+sm:text-\[13px\]/.test(poPageTsx),
  'PO search input must use >=16px on mobile to prevent iOS Safari focus auto-zoom'
);
assert.ok(
  /sm:hidden space-y-2/.test(poDrawerTsx) && /hidden sm:block/.test(poDrawerTsx),
  'PODetailDrawer must render responsive mobile item cards alongside the desktop table'
);
assert.ok(
  /window\.visualViewport/.test(quickNoteTsx) &&
    /hadPendingDebounce/.test(quickNoteTsx) &&
    /savePendingDraftRef\.current/.test(quickNoteTsx),
  'QuickNoteWindow must track visualViewport on mobile and guard savePendingDraft against stale overwrites'
);
console.log('[PASS] 13. Sticky Header, iOS Mobile Viewport & Checklist Persistence Regression Guards passed');

// 14. Master Audit Anti-Regression Guards (Keyboard Accessibility, Toast Live Region, Zero Dead Infinite Animations)
const tailwindConfigTs = fs.readFileSync(path.resolve(__dirname, '../../tailwind.config.ts'), 'utf8');
assert.ok(
  !/liquid-float|ios-caustic/.test(tailwindConfigTs),
  'tailwind.config.ts must not keep unused decorative infinite animations (liquid-float / ios-caustic)'
);
const appTsx = fs.readFileSync(path.join(srcDir, 'app', 'App.tsx'), 'utf8');
assert.ok(
  !/apple-toast-shimmer/.test(appTsx) &&
    /role=\{isError \? 'alert' : 'status'\}/.test(appTsx),
  'App.tsx WorkspaceToaster must use accessible live-region roles without decorative apple-toast-shimmer'
);
const poTableRowTsx = fs.readFileSync(
  path.join(srcDir, 'features', 'po', 'POTableRow.tsx'),
  'utf8'
);
assert.ok(
  /tabIndex=\{0\}/.test(poTableRowTsx) && /onKeyDown=/.test(poTableRowTsx),
  'POTableRow.tsx must keep keyboard Enter/Space activation on PO rows and mobile cards'
);
const inputTsx = fs.readFileSync(path.join(srcDir, 'components', 'ui', 'input.tsx'), 'utf8');
assert.ok(
  /React\.useId\(\)/.test(inputTsx) && /aria-describedby=\{describedBy\}/.test(inputTsx),
  'Input.tsx must use React.useId() and bind error/helper feedback via aria-describedby'
);
assert.ok(
  !/focus-visible:outline-none ring-0 focus:ring-0/.test(appShellTsx),
  'AppShell.tsx logo button must preserve visible keyboard focus ring (WCAG 2.2 SC 2.4.7)'
);
console.log('[PASS] 14. Master Audit Accessibility, Solid-Surface Toast & Zero Dead Animation Guards passed');

// 15. Master Audit Pass 2 Anti-Regression Guards (Zero Box-Shadow Transitions, Zero Layout will-change, Borderless PO KPI, Keyboard Focus Rings)
const pass2NoBoxShadowFiles = [
  path.join(srcDir, 'features', 'workspace', 'components', 'AccountTableRow.tsx'),
  path.join(srcDir, 'features', 'workspace', 'components', 'LinkTableRow.tsx'),
  path.join(srcDir, 'features', 'workspace', 'components', 'StoreTableRow.tsx'),
  path.join(srcDir, 'components', 'ui', 'AppleDatePicker.tsx'),
  path.join(srcDir, 'features', 'po', 'POColumnFilterPopover.tsx'),
  path.join(srcDir, 'features', 'po', 'POReminderSettingsModal.tsx'),
  path.join(srcDir, 'features', 'po', 'PurchaseOrdersPage.tsx'),
  path.join(srcDir, 'components', 'security', 'LocalLockScreen.tsx'),
  path.join(srcDir, 'features', 'settings', 'components', 'ShieldTab.tsx'),
  path.join(srcDir, 'components', 'notes', 'quick-note', 'FilePreviewLightbox.tsx'),
  path.join(srcDir, 'components', 'notes', 'QuickNoteWindow.tsx'),
  path.join(srcDir, 'components', 'notes', 'image-editor', 'AppleColorSpectrum.tsx'),
  path.join(srcDir, 'components', 'notes', 'ImageEditorModal.tsx'),
];
for (const filePath of pass2NoBoxShadowFiles) {
  const src = fs.readFileSync(filePath, 'utf8');
  assert.ok(
    !/transition-\[[^\]]*box-shadow[^\]]*\]/.test(src),
    `${path.basename(filePath)} must not animate box-shadow in transition-[...] (causes main-thread paint thrashing)`
  );
}
const lightboxTsx = fs.readFileSync(
  path.join(srcDir, 'components', 'notes', 'quick-note', 'FilePreviewLightbox.tsx'),
  'utf8'
);
assert.ok(
  !/will-change-\[width,height/.test(lightboxTsx),
  'FilePreviewLightbox.tsx must not promote layout properties (width/height) via will-change'
);
assert.ok(
  !/appleDropIconFloat|apple-dropzone-icon-float/.test(indexCss) &&
    !/apple-dropzone-icon-float/.test(quickNoteTsx),
  'index.css and QuickNoteWindow.tsx must not use continuous infinite dropzone float animation'
);
const poColFilterTsx = fs.readFileSync(
  path.join(srcDir, 'features', 'po', 'POColumnFilterPopover.tsx'),
  'utf8'
);
assert.ok(
  /group\/day[^\n]*focus-visible:ring-2/.test(poColFilterTsx),
  'POColumnFilterPopover.tsx calendar day buttons must preserve visible keyboard focus ring'
);
assert.ok(
  /rounded-\[18px\]\s+border-0/.test(poPageTsx),
  'PurchaseOrdersPage.tsx PO KPI cards must remain strictly borderless (border-0 tonal elevation)'
);
console.log('[PASS] 15. Master Audit Pass 2 Zero Box-Shadow Transitions, Focus Rings & Borderless KPI Guards passed');

// 16. Wave 1 Motion & Interaction Engine Guards (Zero Idle rAF Loops, Zero 9999px Scrims, Zero Dead Animation Classes)
const anchoredPopoverTs = fs.readFileSync(
  path.join(srcDir, 'hooks', 'useAnchoredPopover.ts'),
  'utf8'
);
assert.ok(
  !/requestAnimationFrame\s*\(\s*tick\s*\)/.test(anchoredPopoverTs) &&
    /ResizeObserver/.test(anchoredPopoverTs) &&
    /cancelAnimationFrame/.test(anchoredPopoverTs),
  'useAnchoredPopover.ts must use event-driven ResizeObserver + single rAF coalescing with ZERO unconditional idle rAF tick loops'
);

const tableDndTs = fs.readFileSync(
  path.join(srcDir, 'features', 'workspace', 'hooks', 'useTableDragAndDrop.ts'),
  'utf8'
);
assert.ok(
  /if\s*\(\s*!draggedId\s*\)\s*return;[\s\S]*?window\.addEventListener\(\s*'pointermove'/.test(tableDndTs) &&
    /requestAnimationFrame\s*\(\s*flushPointerMove\s*\)/.test(tableDndTs),
  'useTableDragAndDrop.ts must gate global pointermove listeners on active drag and coalesce moves via requestAnimationFrame'
);

assert.strictEqual(
  fs.existsSync(path.join(srcDir, 'components', 'notes', 'SnippingToolOverlay.tsx')),
  false,
  'SnippingToolOverlay.tsx must remain removed from the codebase'
);
const cropOverlayTsx = fs.readFileSync(
  path.join(srcDir, 'components', 'notes', 'image-editor', 'CropOverlay.tsx'),
  'utf8'
);
assert.ok(
  !/0\s+0\s+0\s+9999px/.test(cropOverlayTsx),
  'CropOverlay.tsx must use 4-rect scrims instead of 0 0 0 9999px box-shadow repaint storms'
);

const deadAnimClassPattern = new RegExp(
  '\\b(?:apple-modal-panel-(?:enter|exit)|animate-fade-' + 'in-up)\\b'
);
const wave1CheckedAnimFiles = [
  path.join(srcDir, 'components', 'notes', 'QuickNoteFloatingButton.tsx'),
  path.join(srcDir, 'features', 'po', 'POActiveFilterStrip.tsx'),
  path.join(srcDir, 'features', 'po', 'POColumnFilterPopover.tsx'),
  path.join(srcDir, 'features', 'po', 'PurchaseOrdersPage.tsx'),
];
const deadAnimClassFiles = wave1CheckedAnimFiles.filter((f) =>
  deadAnimClassPattern.test(fs.readFileSync(f, 'utf8'))
);
assert.strictEqual(
  deadAnimClassFiles.length,
  0,
  `Undefined animation class found in TSX: ${deadAnimClassFiles.join(', ')}`
);

const loadingTsx = fs.readFileSync(
  path.join(srcDir, 'components', 'ui', 'loading.tsx'),
  'utf8'
);
assert.ok(
  !/transition-\[width\]/.test(loadingTsx) && /scaleX\(/.test(loadingTsx),
  'loading.tsx ContextualLoading progress bar must animate GPU transform scaleX() instead of layout width'
);
console.log('[PASS] 16. Wave 1 Zero Idle rAF Loops, Zero 9999px Scrims & Zero Dead Animation Class Guards passed');

// 17. PO Danh sách <-> Theo NCC Keep-Alive & Anti-Lag Regression Guards
const poViewSectionsTsx = fs.readFileSync(
  path.join(srcDir, 'features', 'po', 'POViewSections.tsx'),
  'utf8'
);
assert.ok(
  /hasMountedSupplier/.test(poPageTsx) &&
    /<POListSection\b/.test(poPageTsx) &&
    /<POSupplierSection\b/.test(poPageTsx) &&
    /viewMode === 'list' \? undefined : 'hidden'/.test(poPageTsx) &&
    /viewMode === 'supplier' \? undefined : 'hidden'/.test(poPageTsx),
  'PurchaseOrdersPage.tsx must keep POListSection and POSupplierSection mounted via CSS hidden + lazy hasMountedSupplier (no DOM unmount/remount storm)'
);
assert.ok(
  !/if\s*\(\s*(?:deferredViewMode|viewMode)\s*!==\s*'supplier'\s*\)\s*return\s*\[\s*\]/.test(poPageTsx) &&
    /new Intl\.Collator\('vi'\)/.test(poPageTsx),
  'PurchaseOrdersPage.tsx must retain memoized supplierGroups across toggles and sort with Intl.Collator'
);
assert.ok(
  /export const POListSection\b[^=]*=\s*React\.memo/.test(poViewSectionsTsx) &&
    /export const POSupplierSection\b[^=]*=\s*React\.memo/.test(poViewSectionsTsx) &&
    /SUPPLIER_GROUP_INITIAL_ROWS\s*=/.test(poViewSectionsTsx) &&
    /\[contain:layout_style\]/.test(poViewSectionsTsx) &&
    !/page-glide-enter/.test(poViewSectionsTsx),
  'POViewSections.tsx must isolate both views with React.memo, contain:layout_style, capped initial supplier rows, and zero page-glide-enter on expanded supplier bodies'
);
console.log('[PASS] 17. PO Danh sách <-> Theo NCC Keep-Alive, Memoization & Anti-Lag Guards passed');

// 18. Big Update V2 120fps Compositor-Only, GPU Memory & Type-Safety Guards
const walkProductionTs = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkProductionTs(full));
    else if ((entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) && !/\.(?:test|spec)\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
};

const allProdFiles = walkProductionTs(srcRoot);
const transitionAllFiles = allProdFiles.filter((f) =>
  /\btransition-all\b/.test(fs.readFileSync(f, 'utf8'))
);
assert.strictEqual(
  transitionAllFiles.length,
  0,
  `Disallowed transition-all found in production files: ${transitionAllFiles.join(', ')}`
);
assert.ok(
  !/transition\s*:\s*all\b/i.test(indexCss),
  'index.css must contain ZERO transition: all declarations'
);

const kfRegex = /@keyframes\s+([a-zA-Z0-9_-]+)\s*\{([\s\S]*?\})\s*\}/g;
const layoutKeyframes: string[] = [];
let kfMatch: RegExpExecArray | null;
while ((kfMatch = kfRegex.exec(indexCss)) !== null) {
  if (/(?:^|[\s;{])(top|left|right|bottom|width|height|margin|padding|box-shadow)\s*:/m.test(kfMatch[2])) {
    layoutKeyframes.push(kfMatch[1]);
  }
}
assert.strictEqual(
  layoutKeyframes.length,
  0,
  `index.css @keyframes must only animate compositor properties (found layout/box-shadow props in: ${layoutKeyframes.join(', ')})`
);

const willChangeMatches = indexCss.match(/will-change\s*:/g) || [];
assert.ok(
  willChangeMatches.length <= 4,
  `index.css must keep will-change declarations minimal (<= 4 active layers, found ${willChangeMatches.length})`
);

const edgeScaleViolations = walkTsx(srcRoot).filter((f) => {
  if (/\.(?:test|spec)\.tsx$/.test(f)) return false;
  const content = fs.readFileSync(f, 'utf8');
  return /(?:w-full[^"`\n]*\bborder-[tb](?![a-z])[^"`\n]*active:scale-|\bborder-[tb](?![a-z])[^"`\n]*w-full[^"`\n]*active:scale-)/.test(content);
});
assert.strictEqual(
  edgeScaleViolations.length,
  0,
  `Full-bleed border-t/border-b outer button must not apply active:scale-* (found in: ${edgeScaleViolations.join(', ')})`
);

const prodAsAnyFiles = allProdFiles.filter((f) => /\bas any\b/.test(fs.readFileSync(f, 'utf8')));
assert.strictEqual(
  prodAsAnyFiles.length,
  0,
  `Production TypeScript files must contain ZERO 'as any' casts (found in: ${prodAsAnyFiles.join(', ')})`
);
console.log('[PASS] 18. Big Update V2 120fps Compositor-Only, GPU Layer Budget & Zero as-any Guards passed');

// 19. Big Update V4 Mobile Zero-Auto-Zoom, SVG XSS Elimination & Content-Visibility Guards
assert.ok(
  /width=device-width/.test(indexHtml) &&
    /initial-scale=1\.0/.test(indexHtml) &&
    /viewport-fit=cover/.test(indexHtml) &&
    /interactive-widget=resizes-content/.test(indexHtml),
  'index.html viewport meta tag must set width=device-width, initial-scale=1.0, viewport-fit=cover, and interactive-widget=resizes-content'
);
assert.ok(
  /touch-action:\s*manipulation/.test(indexCss) &&
    /\.buyo-pinch-zoom/.test(indexCss) &&
    /-webkit-text-size-adjust:\s*100%/.test(indexCss) &&
    /@media\s*\(\s*pointer:\s*coarse\s*\)\s*,\s*\(\s*max-width:\s*1024px\s*\)[\s\S]*?\[contenteditable="true"\][\s\S]*?font-size:\s*16px\s*!important/.test(indexCss),
  'index.css must enforce unlayered 16px !important mobile anti-zoom and universal touch-action: manipulation with .buyo-pinch-zoom opt-in'
);
assert.ok(
  !/dangerouslySetInnerHTML/.test(lightboxTsx),
  'FilePreviewLightbox.tsx must render Apple document icons via declarative JSX with ZERO dangerouslySetInnerHTML'
);
assert.ok(
  /\.apple-cv-row\s*\{[\s\S]*?content-visibility:\s*auto/.test(indexCss) &&
    /apple-cv-row/.test(poTableRowTsx),
  'index.css and POTableRow.tsx must apply content-visibility: auto via .apple-cv-row'
);
console.log('[PASS] 19. Big Update V3 Mobile Zero-Auto-Zoom, Declarative SVG & Content-Visibility Guards passed');

// 20. Zero-Stall Cold-Start & Frame-0 ProMotion 120Hz Spring Guards
assert.ok(
  /isEntered:\s*isOpen/.test(useAnimatedPresenceTs) &&
    !/requestAnimationFrame\s*\([\s\S]*?requestAnimationFrame/.test(useAnimatedPresenceTs),
  'useAnimatedPresence.ts must expose isEntered immediately on Frame 0 (zero double-rAF dead latency)'
);
assert.ok(
  /\.apple-enter-prepare\s*\{/.test(indexCss) &&
    /\.apple-panel-reveal-enter\s*\{/.test(indexCss),
  'index.css must define .apple-enter-prepare and .apple-panel-reveal-enter for zero-drop enters'
);
assert.ok(
  /const loaders:/.test(appShellTsx) &&
    /runStep/.test(appShellTsx),
  'AppShell.tsx must use sequential staggered chunk preloading (loaders + runStep) instead of 5-way burst'
);
assert.ok(
  /windowPresence\.isEntered/.test(quickNoteTsx),
  'QuickNoteWindow.tsx must gate enter animation on windowPresence.isEntered'
);
const aiKeysTabTsx = fs.readFileSync(
  path.join(srcDir, 'features', 'settings', 'components', 'AiKeysTab.tsx'),
  'utf8'
);
assert.ok(
  /AppleCollapsible/.test(aiKeysTabTsx) &&
    /h-10\s+px-3\.5/.test(aiKeysTabTsx),
  'AiKeysTab.tsx must animate Advanced Provider panel via AppleCollapsible and keep uniform h-10 symmetrical control geometry'
);
console.log('[PASS] 20. Zero-Stall Cold-Start, Two-Frame Enter & Apple 2027 UI Parity Guards passed');

// 21. SSR Minimal-DOM Safety & Vercel Config Header Parity Regression Guards
const prevDocForSsr = globalThis.document;
try {
  Object.defineProperty(globalThis, 'document', {
    value: { body: {} },
    configurable: true,
    writable: true,
  });
  assert.strictEqual(
    shouldReduceMotion(),
    false,
    'shouldReduceMotion() must return false without throwing when document.documentElement is undefined (SSR/minimal DOM)'
  );
} finally {
  Object.defineProperty(globalThis, 'document', {
    value: prevDocForSsr,
    configurable: true,
    writable: true,
  });
}

const repoRootDir = path.resolve(__dirname, '../../..');
const rootVercel = JSON.parse(fs.readFileSync(path.join(repoRootDir, 'vercel.json'), 'utf8')) as {
  headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
};
const clientVercel = JSON.parse(fs.readFileSync(path.join(repoRootDir, 'client/vercel.json'), 'utf8')) as {
  headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
};
const getHeaderValue = (cfg: typeof rootVercel, key: string): string =>
  cfg.headers?.find((h) => h.source === '/(.*)')?.headers.find((x) => x.key === key)?.value || '';
assert.strictEqual(
  getHeaderValue(rootVercel, 'Permissions-Policy'),
  getHeaderValue(clientVercel, 'Permissions-Policy'),
  'Root vercel.json and client/vercel.json must keep identical Permissions-Policy (microphone=(self) for Talk-to-Text)'
);
assert.strictEqual(
  getHeaderValue(rootVercel, 'Content-Security-Policy'),
  getHeaderValue(clientVercel, 'Content-Security-Policy'),
  'Root vercel.json and client/vercel.json must keep identical Content-Security-Policy (including Neural OCR mirrors)'
);
console.log('[PASS] 21. SSR Minimal-DOM Safety & Vercel Security Header Parity Guards passed');

console.log('=== ALL ALWAYS-ON MOTION, LOW-POWER & ANTI-LAG PERFORMANCE TESTS PASSED ===');
