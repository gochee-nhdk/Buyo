import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  computeAdaptiveDetMaxSide,
  DBNET_DET_MAX_SIDE,
  DBNET_DET_MAX_SIDE_WIDE,
  normalizeRecCropPolarity,
  shouldAcceptNeuralLine,
  snapDbNetBoxToGlyphInk,
} from './neuralOcrPostprocess';
import { formatBranchDisplay } from './poService';
import { computeAnchoredPopoverPosition } from '../hooks/useAnchoredPopover';
import { AI_PROVIDER_LIST } from './aiProviderRegistry';
import { AIProviderLogo, NAMED_AI_PROVIDER_LOGOS } from '../components/ui/AIProviderLogo';

const SRC_ROOT = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

function collectFilesRecursive(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

describe('Six UI/OCR/Brand-Logo Defects and 60-120fps Motion Regression Suite', () => {
  describe('1. POFolderBar context menu alignment and toggle-close', () => {
    const src = readSrc('features/po/POFolderBar.tsx');

    it('tags each folder trigger button with data-folder-menu-trigger and ignores it in handleOutside', () => {
      expect(src).toContain('data-folder-menu-trigger={folder.id}');
      expect(src).toContain('data-folder-menu-trigger');
      expect(src).toContain('dataset.folderMenuTrigger');
    });

    it('anchors the popover right-aligned below the trigger with compact w-[208px] width and upward flip', () => {
      expect(src).toContain('w-[208px]');
      expect(src).toContain('menuCoords = useAnchoredPopover');
      expect(src).toContain("align: 'end'");
      expect(src).toContain('transformOrigin:');
      const below=computeAnchoredPopoverPosition({anchorRect:{left:225,right:253,top:90,bottom:118,width:28,height:28},viewportW:390,viewportH:844,popoverWidth:208,preferredHeight:148,align:'end'});
      expect(below.placement).toBe('bottom');
      expect(below.left+below.width).toBe(253);
      expect(below.top).toBe(124);
      const above=computeAnchoredPopoverPosition({anchorRect:{left:18,right:46,top:570,bottom:598,width:28,height:28},viewportW:320,viewportH:640,popoverWidth:208,preferredHeight:148,align:'end'});
      expect(above.placement).toBe('top');
      expect(above.left).toBe(12);
      expect(src).not.toContain('const handleScroll = () => setMenuState(null)');

    });
  });

  describe('2. AppShell Quick Note header button is strictly borderless', () => {
    const src = readSrc('components/layout/AppShell.tsx');

    it('uses border-0 / !border-0 with crisp solid-surface fill, AppleNotesBadge, and active ring', () => {
      expect(src).toContain('!border-0 border-0');
      expect(src).toContain('!bg-white dark:!bg-[#2c2c2e]');
      expect(src).toContain('ring-2 ring-[#ff9500] dark:ring-[#ff9f0a]');
      expect(src).toContain('<AppleNotesBadge');
      expect(src).not.toContain('!border-[#ff9500]/35');
      expect(src).not.toContain('dark:!border-[#ff9f0a]/40');
    });
  });

  describe('3. Live Text OCR anti-drift, polarity normalization, small-text recall, and Apple Photos UX', () => {
    it('computeAdaptiveDetMaxSide raises detection resolution for wide desktop screenshots', () => {
      expect(computeAdaptiveDetMaxSide(1920, 1080)).toBe(DBNET_DET_MAX_SIDE_WIDE);
      expect(computeAdaptiveDetMaxSide(2560, 1440)).toBe(DBNET_DET_MAX_SIDE_WIDE);
      expect(computeAdaptiveDetMaxSide(1200, 800)).toBe(DBNET_DET_MAX_SIDE);
    });

    it('shouldAcceptNeuralLine preserves short Vietnamese and UI tokens', () => {
      expect(shouldAcceptNeuralLine('Ghi chú', 18)).toBe(true);
      expect(shouldAcceptNeuralLine('Mẫu', 18)).toBe(true);
      expect(shouldAcceptNeuralLine('04:29 AM', 18)).toBe(true);
      expect(shouldAcceptNeuralLine('+ Thêm Tài khoản', 18)).toBe(true);
    });

    it('snapDbNetBoxToGlyphInk does not jump onto an empty header strip above glyphs when a top divider exists', () => {
      const w = 100;
      const h = 100;
      const rgba = new Uint8ClampedArray(w * h * 4);
      // Fill white background
      for (let i = 0; i < w * h; i++) {
        rgba[i * 4] = 250;
        rgba[i * 4 + 1] = 250;
        rgba[i * 4 + 2] = 250;
        rgba[i * 4 + 3] = 255;
      }
      // Dark blue header band directly above the box (y = 0..19)
      for (let y = 0; y < 20; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4;
          rgba[p] = 20;
          rgba[p + 1] = 40;
          rgba[p + 2] = 80;
        }
      }
      // Single-pixel horizontal divider line at y = 20
      for (let x = 0; x < w; x++) {
        const p = (20 * w + x) * 4;
        rgba[p] = 100;
        rgba[p + 1] = 100;
        rgba[p + 2] = 100;
      }
      // Actual dark glyph ink inside y = 23..35, x = 20..70
      for (let y = 23; y <= 35; y++) {
        for (let x = 20; x <= 70; x += 4) {
          const p = (y * w + x) * 4;
          rgba[p] = 25;
          rgba[p + 1] = 25;
          rgba[p + 2] = 28;
        }
      }

      const rawBox = { x0: 0.18, y0: 0.2, x1: 0.74, y1: 0.36 };
      const snapped = snapDbNetBoxToGlyphInk(rgba, w, w, h, rawBox);

      const rawH = rawBox.y1 - rawBox.y0;
      const overlap = Math.max(0, Math.min(snapped.y1, rawBox.y1) - Math.max(snapped.y0, rawBox.y0));
      expect(overlap / rawH).toBeGreaterThanOrEqual(0.65);
      // Snapped box must stay over the glyph band (never jump above y = 0.19)
      expect(snapped.y0).toBeGreaterThanOrEqual(0.19);
    });

    it('normalizeRecCropPolarity inverts white-on-blue UI crops and leaves dark-on-light untouched', () => {
      const w = 64;
      const h = 24;

      // White text on Apple blue button (#007aff)
      const lightOnBlue = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        lightOnBlue[i * 4] = 0;
        lightOnBlue[i * 4 + 1] = 102;
        lightOnBlue[i * 4 + 2] = 220;
        lightOnBlue[i * 4 + 3] = 255;
      }
      for (let y = 6; y <= 17; y++) {
        for (let x = 8; x <= 56; x += 2) {
          const p = (y * w + x) * 4;
          lightOnBlue[p] = 255;
          lightOnBlue[p + 1] = 255;
          lightOnBlue[p + 2] = 255;
        }
      }
      const invRes = normalizeRecCropPolarity(lightOnBlue, w, h);
      expect(invRes.inverted).toBe(true);
      // Border should now be light (> 180) and glyph pixel should be dark (< 80)
      expect(invRes.rgba[0]).toBeGreaterThan(180);
      const glyphIdx = (10 * w + 10) * 4;
      expect(invRes.rgba[glyphIdx]).toBeLessThan(80);

      // Dark text on white background
      const darkOnLight = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        darkOnLight[i * 4] = 248;
        darkOnLight[i * 4 + 1] = 248;
        darkOnLight[i * 4 + 2] = 250;
        darkOnLight[i * 4 + 3] = 255;
      }
      for (let y = 6; y <= 17; y++) {
        for (let x = 8; x <= 56; x += 2) {
          const p = (y * w + x) * 4;
          darkOnLight[p] = 20;
          darkOnLight[p + 1] = 20;
          darkOnLight[p + 2] = 22;
        }
      }
      const normalRes = normalizeRecCropPolarity(darkOnLight, w, h);
      expect(normalRes.inverted).toBe(false);
    });

    it('LiveTextOverlay uses unscaled clientWidth/clientHeight lock, animationend resync, and Apple Photos pills without dark veil', () => {
      const overlaySrc = readSrc('components/notes/LiveTextOverlay.tsx');
      const rectFnStart = overlaySrc.indexOf('function computeRenderedImageRect');
      const rectFnEnd = overlaySrc.indexOf('const LIVE_TEXT_FONT_FAMILY');
      expect(rectFnStart).toBeGreaterThan(-1);
      expect(rectFnEnd).toBeGreaterThan(rectFnStart);
      const rectFnBody = overlaySrc.slice(rectFnStart, rectFnEnd);

      expect(rectFnBody).toContain('img.clientWidth');
      expect(rectFnBody).toContain('img.clientHeight');
      expect(rectFnBody).not.toContain('getBoundingClientRect');
      expect(overlaySrc).toContain("'animationend'");
      expect(overlaySrc).toContain('rgba(10, 132, 255, 0.14)');
      expect(overlaySrc).toContain('rgba(10, 132, 255, 0.36)');
      expect(overlaySrc).not.toContain('rgba(0, 0, 0, 0.22)');
    });
  });

  describe('4. QuickNoteImageLightbox minimalized 7-control top toolbar', () => {
    const src = readSrc('components/notes/quick-note/QuickNoteImageLightbox.tsx');

    it('removes duplicate OCR action buttons and decorative SFPhoto from top toolbar', () => {
      expect(src).not.toContain('SFDocumentOnDocument');
      expect(src).not.toContain('SFDocumentBadgePlus');
      expect(src).not.toContain('SFArrowClockwise');
      expect(src).not.toContain('SFPhoto');
      expect(src).toContain('w-[44px] h-[44px] sm:w-9 sm:h-9 [@media(pointer:coarse)]:w-[44px] [@media(pointer:coarse)]:h-[44px]');
    });
  });

  describe('5. PODetailDrawer Apple 2027 unified redesign and formatBranchDisplay fix', () => {
    it('formatBranchDisplay separates glued VN country suffix cleanly', () => {
      expect(formatBranchDisplay('P. Hiệp BìnhVN')).toBe('P. Hiệp Bình, VN');
      expect(formatBranchDisplay('Kho DC - P. Hiệp BìnhVN')).toBe('Kho DC - P. Hiệp Bình, VN');
      expect(formatBranchDisplay('P. Hiệp Bình, VN')).toBe('P. Hiệp Bình, VN');
    });

    it('PODetailDrawer uses SFArchivebox for partial delivery, AIProviderLogo for Gemini, and borderless solid surfaces', () => {
      const src = readSrc('features/po/PODetailDrawer.tsx');
      expect(src).toContain('SFArchivebox');
      expect(src).toContain('<AIProviderLogo provider="gemini"');
      expect(src).toContain('bg-[#f5f5f7] dark:bg-[#242428]');
      expect(src).not.toContain('bg-black/[0.03]');
    });
  });

  describe('6. Authentic official AI Provider brand logos (zero fake sparkles, zero @lobehub runtime imports)', () => {
    it('renders every named AIProvider in AI_PROVIDER_LIST as an official SVG with non-empty path/g geometry', () => {
      const namedProviders = AI_PROVIDER_LIST.filter((p) => p.id !== 'custom');
      expect(namedProviders.length).toBeGreaterThanOrEqual(27);
      for (const provider of namedProviders) {
        expect(
          NAMED_AI_PROVIDER_LOGOS[provider.id],
          `Missing authentic logo for provider: ${provider.id}`
        ).toBeDefined();
        const html = renderToStaticMarkup(
          React.createElement(AIProviderLogo, { provider: provider.id, size: 16 })
        );
        expect(html, `Missing wrapper attribute for ${provider.id}`).toContain(
          `data-provider-logo="${provider.id}"`
        );
        expect(html, `Missing <svg> for ${provider.id}`).toContain('<svg');
        expect(html, `Missing official SVG geometry for ${provider.id}`).toMatch(/<(path|g|circle|rect|polygon)\b/);
        expect(html).not.toContain('SFSparkles');
      }
    });

    it('uses React.useId() so multiple identical gradient logos never produce duplicate DOM id collisions', () => {
      for (const gradientProvider of ['gemini', 'minimax'] as const) {
        const html = renderToStaticMarkup(
          React.createElement(
            'div',
            null,
            React.createElement(AIProviderLogo, { provider: gradientProvider, size: 16 }),
            React.createElement(AIProviderLogo, { provider: gradientProvider, size: 20 })
          )
        );
        const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
        expect(ids.length, `Expected gradient IDs for ${gradientProvider}`).toBeGreaterThanOrEqual(2);
        expect(new Set(ids).size, `Duplicate gradient IDs found for ${gradientProvider}: ${ids.join(', ')}`).toBe(
          ids.length
        );
      }
    });

    it('zero source files in client/src import from @lobehub/icons or @lobehub/ui', () => {
      const files = collectFilesRecursive(SRC_ROOT, ['.ts', '.tsx', '.js', '.jsx', '.mjs']).filter(
        (f) => !f.endsWith('.test.ts') && !f.endsWith('.spec.ts') && !f.endsWith('.test.tsx') && !f.endsWith('.spec.tsx')
      );
      const forbiddenImport = /\b(?:from|import)\s*['"]@lobehub\/(?:icons|ui)(?:\/[^'"]*)?['"]|require\(\s*['"]@lobehub\/(?:icons|ui)/;
      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        expect(content, `Forbidden @lobehub import found in ${file}`).not.toMatch(forbiddenImport);
      }
    });

    it('AIProviderLogo.tsx and AiKeysTab.tsx never import or render SFSparkles or hand-drawn GeminiLogo', () => {
      const logoSrc = readSrc('components/ui/AIProviderLogo.tsx');
      const marksSrc = readSrc('components/ui/officialProviderBrandMarks.tsx');
      const keysSrc = readSrc('features/settings/components/AiKeysTab.tsx');
      expect(logoSrc).toContain("from './officialProviderBrandMarks'");
      expect(marksSrc).toContain('useId');
      expect(logoSrc).not.toMatch(/^import\s[^;]*SFSparkles/m);
      expect(logoSrc).not.toContain('<SFSparkles');
      expect(keysSrc).not.toContain('SFSparkles');
      expect(keysSrc).not.toContain('function GeminiLogo');
      expect(keysSrc).toContain('<AIProviderLogo');
    });
  });

  describe('7. Always-On 60-120fps motion policy and GPU-only tab spring', () => {
    it('contains zero @media (prefers-reduced-motion: reduce) or motion-reduce: rules anywhere in client/src', () => {
      const files = collectFilesRecursive(SRC_ROOT, ['.css', '.ts', '.tsx']).filter(
        (f) => !f.endsWith('.test.ts') && !f.endsWith('.spec.ts')
      );
      const forbiddenPattern = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)|motion-reduce:/i;
      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        expect(content, `Forbidden reduced-motion rule found in ${file}`).not.toMatch(forbiddenPattern);
      }
    });

    it('useAppleTabSpring mutates only GPU-composited transform inside the rAF step loop', () => {
      const motionSrc = readSrc('lib/motion.ts');
      const stepStart = motionSrc.indexOf('const step = (now: number)');
      const stepEnd = motionSrc.indexOf('rafId = requestAnimationFrame(step);', stepStart);
      expect(stepStart).toBeGreaterThan(-1);
      expect(stepEnd).toBeGreaterThan(stepStart);
      const stepBody = motionSrc.slice(stepStart, stepEnd);

      expect(stepBody).toContain('translate3d(');
      expect(stepBody).not.toContain('pill.style.width');
      expect(stepBody).not.toContain('pill.style.height');
    });
  });
});
