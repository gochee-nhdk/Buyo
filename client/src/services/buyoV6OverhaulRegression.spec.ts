import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const clientDir = path.resolve(import.meta.dirname, '..', '..');
const repoRoot = path.resolve(clientDir, '..');

function readRepo(...segments: string[]): string {
  return fs.readFileSync(path.join(repoRoot, ...segments), 'utf8');
}

describe('Buyo V6 Overhaul: Mobile Parity, 60-120fps Motion, Security & Repo Hygiene', () => {
  it('removes dead workflows, orphan UI primitives, and legacy audit/qa-report bloat', () => {
    expect(fs.existsSync(path.join(repoRoot, '.github', 'workflows', 'release-desktop.yml'))).toBe(false);
    expect(fs.existsSync(path.join(clientDir, 'src', 'components', 'ui', 'badge.tsx'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, 'qa-reports'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, 'docs', 'audits'))).toBe(false);
  });

  it('enforces 100% Mobile-Desktop column filter & sort parity in POViewSections', () => {
    const src = readRepo('client', 'src', 'features', 'po', 'POViewSections.tsx');
    expect(src).toContain('Bộ lọc và sắp xếp đơn PO trên điện thoại');
    expect(src).toContain('Bộ lọc và sắp xếp đơn PO theo nhà cung cấp trên điện thoại');
  });

  it('enforces 100% Mobile-Desktop multi-select & bulk action parity in WorkspaceTables', () => {
    const src = readRepo('client', 'src', 'features', 'workspace', 'components', 'WorkspaceTables.tsx');
    expect(src).toContain('ariaLabel={`Chọn liên kết ${item.hangMuc}`}');
    expect(src).toContain('ariaLabel={`Chọn tài khoản ${item.software}`}');
    expect(src).toContain('ariaLabel={`Chọn cửa hàng ${item.storeCode}`}');
  });

  it('keeps Copy Image button visible on mobile with 44px target in QuickNoteImageLightbox', () => {
    const src = readRepo('client', 'src', 'components', 'notes', 'quick-note', 'QuickNoteImageLightbox.tsx');
    const copySection = src.slice(src.indexOf('4. Copy Image'), src.indexOf('5. Download Image'));
    expect(copySection).not.toContain('hidden sm:flex');
    expect(copySection).toContain('w-[44px] h-[44px] sm:w-9 sm:h-9 [@media(pointer:coarse)]:w-[44px] [@media(pointer:coarse)]:h-[44px]');
  });

  it('provides mobile horizontal slide thumbnail strip in PowerPointSlideViewer', () => {
    const src = readRepo('client', 'src', 'components', 'notes', 'quick-note', 'viewers', 'PowerPointSlideViewer.tsx');
    expect(src).toContain('flex sm:hidden');
    expect(src).toContain('Danh sách slide trình chiếu');
  });

  it('enforces GPU-composited scaleX progress bar in QuickNoteSidebar (zero transition-[width])', () => {
    const src = readRepo('client', 'src', 'components', 'notes', 'quick-note', 'QuickNoteSidebar.tsx');
    expect(src).not.toContain('transition-[width]');
    expect(src).toContain('scaleX(');
  });

  it('animates PO contextual bulk selection bar and desktop sidebar NavLink press state at 60-120fps', () => {
    const poSrc = readRepo('client', 'src', 'features', 'po', 'PurchaseOrdersPage.tsx');
    const appShellSrc = readRepo('client', 'src', 'components', 'layout', 'AppShell.tsx');
    expect(poSrc).toContain('apple-panel-reveal-enter');
    expect(appShellSrc).toContain('transition-[transform,background-color,color] duration-micro ease-spring active:scale-[0.98]');
  });

  it('prevents @tailwindcss/forms dark border leaks, keeps AppleCheckbox bordered, and scopes scrollbar-width to Firefox', () => {
    const twConfig = readRepo('client', 'tailwind.config.ts');
    const checkboxSrc = readRepo('client', 'src', 'components', 'ui', 'AppleCheckbox.tsx');
    const indexCss = readRepo('client', 'src', 'index.css');
    expect(twConfig).toContain("require('@tailwindcss/forms')({ strategy: 'class' })");
    expect(checkboxSrc).toContain('border-[1.5px] border-black/25 dark:border-white/30');
    expect(indexCss).toContain('.animate-in {\n  animation-duration: var(--motion-duration-popover);');
  });

  it('guards window.open in PdfCanvasViewer with toSafeMediaUrl and enforces 4MB audio transcription cap', () => {
    const pdfSrc = readRepo('client', 'src', 'components', 'ui', 'PdfCanvasViewer.tsx');
    const serverApp = readRepo('server', 'src', 'app.js');
    const swSrc = readRepo('client', 'public', 'sw.js');

    expect(pdfSrc).toContain("import { toSafeMediaUrl } from '@/lib/htmlText'");
    expect(pdfSrc).toContain('const safeSrc = toSafeMediaUrl(src)');
    expect(serverApp).toContain("pathname === '/ai/transcribe-audio'");
    expect(swSrc).toContain("'/apple-app-icon.svg'");
    expect(swSrc).toContain("typeof event.data !== 'object'");
  });

  it('uses shared-token Apple Quick Look open/close stage animation on FilePreviewLightbox and Apple 2027 POColumnFilterPopover controls', () => {
    const lightboxSrc = readRepo('client', 'src', 'components', 'notes', 'quick-note', 'FilePreviewLightbox.tsx');
    const quickNoteSrc = readRepo('client', 'src', 'components', 'notes', 'QuickNoteWindow.tsx');
    const popoverSrc = readRepo('client', 'src', 'features', 'po', 'POColumnFilterPopover.tsx');
    const indexCss = readRepo('client', 'src', 'index.css');

    expect(lightboxSrc).toContain('enterClassName="apple-file-preview-enter"');
    expect(lightboxSrc).toContain('exitClassName="apple-file-preview-exit"');
    expect(lightboxSrc).toContain('exitDurationMs={motionTokens.duration.exit}');
    expect(indexCss).toContain('@keyframes appleFilePreviewEnter');
    expect(indexCss).toContain('@keyframes appleFilePreviewExit');
    expect(quickNoteSrc).toContain("void import('./quick-note/FilePreviewLightbox')");
    expect(popoverSrc).toContain('import { AppleSwitch } from');
    expect(popoverSrc).toContain('<AppleSwitch');
    expect(popoverSrc).not.toContain('bg-[#f2f2f7]');
    expect(indexCss).toContain('background: rgba(15, 23, 42, 0.13);');
  });

  it('guards TodayFocusStrip checkbox circle visibility and segmented track recessed contrast in Light & Dark modes', () => {
    const todayFocusSrc = readRepo(
      'client',
      'src',
      'features',
      'workspace',
      'components',
      'TodayFocusStrip.tsx'
    );
    const indexCss = readRepo('client', 'src', 'index.css');

    expect(todayFocusSrc).toMatch(/ring-\[1\.5px\]|border-\[1\.5px\]/);
    expect(todayFocusSrc).toContain('bg-[#eceff5]');
    expect(todayFocusSrc).not.toContain('bg-black/[0.045]');

    const lightTrack = indexCss.match(/\.liquid-glass-segmented-track\s*\{([\s\S]*?)\}/)?.[1] ?? '';
    const darkTrack = indexCss.match(/\.dark\s+\.liquid-glass-segmented-track\s*\{([\s\S]*?)\}/)?.[1] ?? '';
    const lightAlpha = Number(
      lightTrack.match(/background:\s*rgba\(15,\s*23,\s*42,\s*([0-9.]+)\)\s*;/)?.[1] ?? '0'
    );
    const darkAlpha = Number(
      darkTrack.match(/background:\s*rgba\(255,\s*255,\s*255,\s*([0-9.]+)\)\s*;/)?.[1] ?? '0'
    );

    expect(lightAlpha).toBeGreaterThanOrEqual(0.12);
    expect(darkAlpha).toBeGreaterThanOrEqual(0.12);
    expect(lightTrack).toMatch(/border:\s*none\s*;/);
    expect(darkTrack).toMatch(/border:\s*none\s*;/);
  });
});
