import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeNoteHTML } from '../lib/sanitizeHtml';

const clientDir = path.resolve(import.meta.dirname, '..', '..');
const srcDir = path.join(clientDir, 'src');
const repoRoot = path.resolve(clientDir, '..');

function walkFiles(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

function isTestFile(filePath: string): boolean {
  return /\.(test|spec)\.(ts|tsx|js|mjs|cjs)$/.test(filePath);
}

const prodTsFiles = walkFiles(srcDir, ['.ts', '.tsx']).filter((f) => !isTestFile(f));
const allSrcCssAndTsFiles = walkFiles(srcDir, ['.ts', '.tsx', '.css']).filter((f) => !isTestFile(f));

describe('Buyo V7 Master Overhaul Regression Suite', () => {
  describe('Phase 1: Apple Design 2027 UX/UI Unity', () => {
    it('has zero custom role="switch" implementations outside AppleCheckbox.tsx', () => {
      const offenders: string[] = [];
      for (const file of prodTsFiles) {
        if (file.endsWith(path.join('components', 'ui', 'AppleCheckbox.tsx'))) continue;
        const content = fs.readFileSync(file, 'utf8');
        if (content.includes('role="switch"') || content.includes("role='switch'")) {
          offenders.push(path.relative(srcDir, file));
        }
      }
      expect(offenders).toEqual([]);
    });

    it('has zero backdrop-blur classes and zero raw <select> elements in production code', () => {
      const blurOffenders: string[] = [];
      const selectOffenders: string[] = [];
      for (const file of allSrcCssAndTsFiles) {
        const content = fs.readFileSync(file, 'utf8');
        if (/\bbackdrop-blur\b/.test(content)) {
          blurOffenders.push(path.relative(srcDir, file));
        }
        if (file.endsWith('.tsx') && /<select[\s>]/.test(content)) {
          selectOffenders.push(path.relative(srcDir, file));
        }
      }
      expect(blurOffenders).toEqual([]);
      expect(selectOffenders).toEqual([]);
    });

    it('uses canonical AppleSwitch in POFolderModal, borderless QuickNoteFloatingButton, and canonical Button in WritingToolDraftPanel', () => {
      const poFolderModal = fs.readFileSync(path.join(srcDir, 'features', 'po', 'POFolderModal.tsx'), 'utf8');
      const floatingBtn = fs.readFileSync(path.join(srcDir, 'components', 'notes', 'QuickNoteFloatingButton.tsx'), 'utf8');
      const draftPanel = fs.readFileSync(
        path.join(srcDir, 'components', 'notes', 'quick-note', 'WritingToolDraftPanel.tsx'),
        'utf8'
      );

      expect(poFolderModal).toContain('<AppleSwitch');
      expect(floatingBtn).not.toContain('border border-black');
      expect(floatingBtn).toContain('apple-badge-pop');
      expect(draftPanel).toContain("from '@/components/ui/button'");
      expect(draftPanel).toContain('<Button');
    });
  });

  describe('Phase 2: 60-120 FPS Always-On GPU Motion Unity', () => {
    it('enforces zero transition-all, zero CSS layout transitions, and centralized system motion policy', () => {
      const layoutTransOffenders: string[] = [];
      const reducedMotionOffenders: string[] = [];

      for (const file of allSrcCssAndTsFiles) {
        const content = fs.readFileSync(file, 'utf8');
        if (/\btransition-all\b/.test(content) || /transition-\[(?:width|height|max-width|max-height|padding|margin|top|left|right|bottom)/.test(content)) {
          layoutTransOffenders.push(path.relative(srcDir, file));
        }
        if (
          /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/i.test(content) ||
          (path.relative(srcDir, file).replace(/\\/g, '/') !== 'lib/reducedMotion.ts' && /matchMedia\(\s*['"]\(prefers-reduced-motion:\s*reduce\)['"]\s*\)/i.test(content)) ||
          /\bmotion-reduce:/.test(content)
        ) {
          reducedMotionOffenders.push(path.relative(srcDir, file));
        }
      }
      expect(layoutTransOffenders).toEqual([]);
      expect(reducedMotionOffenders).toEqual([]);
    });

    it('uses interruptible shared FLIP without scaling the sidebar text', () => {
      const appShell = fs.readFileSync(path.join(srcDir, 'components', 'layout', 'AppShell.tsx'), 'utf8');
      const sidebarMotion = fs.readFileSync(path.join(srcDir, 'lib', 'sidebarMotion.ts'), 'utf8');
      expect(appShell).toContain('useSidebarMotion(');
      expect(appShell).toContain('captureSidebarMotion()');
      expect(appShell).toContain('data-sidebar-motion-surface="true"');
      expect(appShell).not.toContain('sidebarFlipAnimRef');
      expect(sidebarMotion).toContain('node.animate(frames');
      expect(sidebarMotion).toContain('duration: motionTokens.duration.sidebar');
      expect(sidebarMotion).not.toContain('requestAnimationFrame(');
      expect(appShell).toContain('transform-gpu transition-transform duration-sidebar');
      expect(appShell).toContain('apple-badge-pop');
    });

    it('uses canonical semantic duration tokens instead of hardcoded numeric Tailwind durations across production TSX/TS', () => {
      const hardcodedDurationOffenders: string[] = [];
      const numericDurationRe = /\bduration-(?:75|100|150|200|300|500|700|1000)\b/;
      for (const file of prodTsFiles) {
        const content = fs.readFileSync(file, 'utf8');
        if (numericDurationRe.test(content)) {
          hardcodedDurationOffenders.push(path.relative(srcDir, file));
        }
      }
      expect(hardcodedDurationOffenders).toEqual([]);
    });
  });

  describe('Phase 3: Security & User Safety Hardening', () => {
    it('eliminates raw innerHTML string interpolation in noteHelpers.ts in favor of safe DOM APIs', () => {
      const noteHelpers = fs.readFileSync(
        path.join(srcDir, 'components', 'notes', 'quick-note', 'noteHelpers.ts'),
        'utf8'
      );
      expect(noteHelpers).not.toContain('IMG_DELETE_BTN_SVG');
      expect(noteHelpers).not.toContain('span.innerHTML');
      expect(noteHelpers).not.toContain('btn.innerHTML');
      expect(noteHelpers).toContain('createElementNS');
      expect(noteHelpers).toContain('sanitizeNoteHTML');
    });

    it('sanitizes every non-empty innerHTML assignment in QuickNoteWindow.tsx and ImageEditorModal.tsx', () => {
      const quickNote = fs.readFileSync(path.join(srcDir, 'components', 'notes', 'QuickNoteWindow.tsx'), 'utf8');
      const imageEditor = fs.readFileSync(path.join(srcDir, 'components', 'notes', 'ImageEditorModal.tsx'), 'utf8');
      const hydration = fs.readFileSync(path.join(srcDir, 'components', 'notes', 'quick-note', 'noteEditorHydration.ts'), 'utf8');
      // Cache hits must be safe without re-sanitizing an entire rich note on
      // every switch. The only additional sink accepts the branded result of
      // prepare(), whose final sanitizer is mandatory even for custom normalizers.
      expect(hydration).toMatch(/const html = sanitizeNoteHTML\(this\.normalize\(source, images\)\) as SanitizedEditorHtml/);
      expect(hydration).toMatch(/function mountPreparedNoteHtml\(editor: HTMLElement, html: SanitizedEditorHtml\): void \{\s*editor\.innerHTML = html;\s*\}/);
      expect(hydration.match(/\.innerHTML\s*=/g)).toHaveLength(1);
      expect(hydration).toContain('else mountPreparedNoteHtml(editor,html)');
      expect(hydration).toContain('record.observer.takeRecords()');
      expect(hydration).toContain('!allowed||dirty||record.editor.isConnected');
      expect(quickNote).toMatch(/const prepared = isNoteLocked \? null : editorHydration\.current\.prepare[\s\S]*?editorDomCache\.current\.mount\(editorRef\.current,activeNote\.id,prepared,activeNote\.images,!activeNote\.isLocked\)/);
      expect(quickNote).toMatch(/const html = editorHydration\.current\.prepare[\s\S]*?editorDomCache\.current\.mount\(editor,activeNote\.id,html,activeNote\.images,!activeNote\.isLocked\)/);
      expect(quickNote.match(/editorDomCache\.current\.mount\(/g)).toHaveLength(2);

      for (const [name, src] of [
        ['QuickNoteWindow.tsx', quickNote],
        ['ImageEditorModal.tsx', imageEditor],
      ] as const) {
        const lines = src.split(/\r?\n/);
        const unsafeSinks: string[] = [];
        lines.forEach((line, idx) => {
          if (/\.innerHTML\s*=(?!=)\s*(?!''|""|`\s*`)/.test(line) && !/\.innerHTML\s*=(?!=)\s*['"`]['"`]\s*;?/.test(line) && !line.includes('sanitizeNoteHTML(')) {
            unsafeSinks.push(`${name}:${idx + 1}: ${line.trim()}`);
          }
        });
        expect(unsafeSinks).toEqual([]);
      }
    });

    it('strips XSS payloads cleanly via sanitizeNoteHTML', () => {
      const payloads = [
        '<script>alert(1)</script><p>Safe</p>',
        '<img src="x" onerror="alert(1)" />',
        '<svg onload="alert(1)"></svg>',
        '<a href="javascript:alert(1)">Click</a>',
      ];
      for (const payload of payloads) {
        const clean = sanitizeNoteHTML(payload);
        expect(clean.toLowerCase()).not.toContain('<script');
        expect(clean.toLowerCase()).not.toContain('onerror=');
        expect(clean.toLowerCase()).not.toContain('onload=');
        expect(clean.toLowerCase()).not.toContain('javascript:');
      }
    });

    it('enforces rel="noopener noreferrer" on every target="_blank" link in production code', () => {
      const offenders: string[] = [];
      for (const file of prodTsFiles) {
        const content = fs.readFileSync(file, 'utf8');
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].includes('target="_blank"') || lines[i].includes("target='_blank'")) {
            const windowText = lines.slice(Math.max(0, i - 2), Math.min(lines.length, i + 4)).join(' ');
            if (!windowText.includes('noopener') || !windowText.includes('noreferrer')) {
              offenders.push(`${path.relative(srcDir, file)}:${i + 1}`);
            }
          }
        }
      }
      expect(offenders).toEqual([]);
    });

    it('hardens Permissions-Policy identically across vercel.json, client/vercel.json, server/src/lib/http.js, and SECURITY.md', () => {
      const rootVercel = fs.readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8');
      const clientVercel = fs.readFileSync(path.join(clientDir, 'vercel.json'), 'utf8');
      const serverHttp = fs.readFileSync(path.join(repoRoot, 'server', 'src', 'lib', 'http.js'), 'utf8');
      const securityMd = fs.readFileSync(path.join(repoRoot, 'SECURITY.md'), 'utf8');

      const requiredDirectives = [
        'payment=()',
        'usb=()',
        'bluetooth=()',
        'accelerometer=()',
        'gyroscope=()',
        'magnetometer=()',
        'display-capture=()',
      ];
      for (const directive of requiredDirectives) {
        expect(rootVercel).toContain(directive);
        expect(clientVercel).toContain(directive);
        expect(serverHttp).toContain(directive);
        expect(securityMd).toContain(directive);
      }
    });
  });

  describe('Phase 4: Repository Hygiene', () => {
    it('confirms the 8 unused SF Pro / SF UI font files have been removed', () => {
      const removedFonts = [
        'SF-Pro-Display-BlackItalic.otf',
        'SF-Pro-Display-HeavyItalic.otf',
        'SF-Pro-Display-LightItalic.otf',
        'SF-Pro-Display-Thin.otf',
        'SF-Pro-Display-ThinItalic.otf',
        'SF-Pro-Display-Ultralight.otf',
        'SF-Pro-Display-UltralightItalic.otf',
        'SFUIText-Regular.otf',
      ];
      for (const font of removedFonts) {
        expect(fs.existsSync(path.join(clientDir, 'public', 'fonts', font))).toBe(false);
      }
      expect(fs.readdirSync(path.join(clientDir,'public','fonts')).filter(name=>/^(SF[- ]|SFUI).*\.(otf|ttf|woff2?)$/i.test(name))).toEqual([]);
      const licensed=path.join(clientDir,'public','fonts','inter-v4.1');
      expect(fs.existsSync(path.join(licensed,'InterVariable.woff2'))).toBe(true);
      expect(fs.existsSync(path.join(licensed,'InterVariable-Italic.woff2'))).toBe(true);
      expect(fs.readFileSync(path.join(licensed,'OFL-Inter.txt'),'utf8')).toContain('SIL OPEN FONT LICENSE');
      expect(createHash('sha256').update(fs.readFileSync(path.join(licensed,'InterVariable.woff2'))).digest('hex')).toBe('693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3');
      expect(createHash('sha256').update(fs.readFileSync(path.join(licensed,'InterVariable-Italic.woff2'))).digest('hex')).toBe('e564f652916db6c139570fefb9524a77c4d48f30c92928de9db19b6b5c7a262a');


    });
  });

  describe('Phase 5: Runtime Stability & Diagnostics', () => {
    it('provides dev-gated logger.ts with zero bare catch {} and zero unguarded console.log/console.debug in production', () => {
      const loggerPath = path.join(srcDir, 'lib', 'logger.ts');
      expect(fs.existsSync(loggerPath)).toBe(true);
      const loggerSrc = fs.readFileSync(loggerPath, 'utf8');
      expect(loggerSrc).toContain('import.meta.env?.DEV');

      const bareCatchOffenders: string[] = [];
      const consoleOffenders: string[] = [];
      for (const file of prodTsFiles) {
        if (file === loggerPath) continue;
        const content = fs.readFileSync(file, 'utf8');
        if (/\bcatch\s*\{\s*\}/.test(content)) {
          bareCatchOffenders.push(path.relative(srcDir, file));
        }
        if (/\bconsole\.(log|debug)\s*\(/.test(content)) {
          consoleOffenders.push(path.relative(srcDir, file));
        }
      }
      expect(bareCatchOffenders).toEqual([]);
      expect(consoleOffenders).toEqual([]);
    });

    it('isolates routes and heavy overlays with ErrorBoundary', () => {
      const appShell = fs.readFileSync(path.join(srcDir, 'components', 'layout', 'AppShell.tsx'), 'utf8');
      const quickNote = fs.readFileSync(path.join(srcDir, 'components', 'notes', 'QuickNoteWindow.tsx'), 'utf8');
      expect(appShell).toContain('<ErrorBoundary');
      expect(quickNote).toContain('<ErrorBoundary');
    });
  });

  describe('Phase 6: 100% Mobile-to-Desktop Parity', () => {
    it('exposes touch-visible actions with >=44px mobile hit targets, mobile KPI filter pill, and 100dvh viewport rules', () => {
      const sidebar = fs.readFileSync(
        path.join(srcDir, 'components', 'notes', 'quick-note', 'QuickNoteSidebar.tsx'),
        'utf8'
      );
      const quickNote = fs.readFileSync(path.join(srcDir, 'components', 'notes', 'QuickNoteWindow.tsx'), 'utf8');
      const poPage = fs.readFileSync(path.join(srcDir, 'features', 'po', 'PurchaseOrdersPage.tsx'), 'utf8');
      const indexCss = fs.readFileSync(path.join(srcDir, 'index.css'), 'utf8');

      expect(sidebar).toContain('[@media(hover:none)]:opacity-100');
      expect(sidebar).toContain('min-w-[44px] min-h-[44px]');
      expect(quickNote).toContain('[@media(hover:none)]:opacity-100');
      expect(poPage).toContain("cn('inline-flex', activePillClass)");
      expect(indexCss).toContain('min-height: 100dvh;');
      expect(indexCss).toContain('height: 100dvh;');
    });
  });
});
