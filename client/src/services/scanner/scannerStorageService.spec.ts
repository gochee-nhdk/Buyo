import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  buildDefaultScanTitle,
  hasDuplicateScanTitle,
  suggestUniqueScanTitle,
} from '../scannerStorageService';

function collectFiles(dir: string, exts: string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

describe('scannerStorageService & Apple 2027 HIG / Security Guards', () => {
  it('generates sequential unique scan titles on duplicate collisions', () => {
    const existing = ['HĐMB Thiên Bảo', 'HĐMB Thiên Bảo (1)', 'ĐNTT tháng 12'];
    expect(suggestUniqueScanTitle('HĐMB Thiên Bảo', existing)).toBe('HĐMB Thiên Bảo (2)');
    expect(suggestUniqueScanTitle('HĐMB Thiên Bảo (1)', existing)).toBe('HĐMB Thiên Bảo (2)');
    expect(suggestUniqueScanTitle('Báo giá mới', existing)).toBe('Báo giá mới');
    expect(suggestUniqueScanTitle('HĐMB Thiên Bảo', existing, 'HĐMB Thiên Bảo')).toBe(
      'HĐMB Thiên Bảo'
    );
  });

  it('detects duplicate document titles case-insensitively', () => {
    const docs = [
      { id: 'd1', title: 'HĐMB Công Ty A' },
      { id: 'd2', title: 'ĐNTT 01' },
    ];
    expect(hasDuplicateScanTitle('hđmb công ty a', docs, 'd2')).toBe(true);
    expect(hasDuplicateScanTitle('HĐMB Công Ty A', docs, 'd1')).toBe(false);
    expect(buildDefaultScanTitle(new Date(2026, 11, 24, 9, 5))).toBe('Tài liệu 24-12-2026 0905');
  });

  it('enforces Apple 2027 HIG Solid-Surface and leak/XSS guards across all Scanner files', () => {
    const clientSrc = path.resolve(import.meta.dirname, '..', '..');
    const files = [
      ...collectFiles(path.join(clientSrc, 'features', 'scanner'), ['.ts', '.tsx']),
      ...collectFiles(path.join(clientSrc, 'services', 'scanner'), ['.ts']).filter(
        (f) => !f.endsWith('.spec.ts') && !f.endsWith('.test.ts')
      ),
    ];

    expect(files.length).toBeGreaterThanOrEqual(9);

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      expect(src, `${path.basename(file)} must not use backdrop-blur`).not.toMatch(/backdrop-blur/);
      expect(src, `${path.basename(file)} must not use backdrop-filter`).not.toMatch(/backdrop-filter/);
      expect(src, `${path.basename(file)} must not use transition-all`).not.toMatch(/\btransition-all\b/);
      expect(src, `${path.basename(file)} must not use arbitrary ease-[...]`).not.toMatch(/ease-\[/);
      expect(src, `${path.basename(file)} must not use dangerouslySetInnerHTML`).not.toMatch(
        /dangerouslySetInnerHTML/
      );

      expect(src, `${path.basename(file)} must not use raw checkbox inputs`).not.toMatch(
        /type\s*=\s*["']checkbox["']/
      );
      expect(src, `${path.basename(file)} must not use em or en dashes`).not.toMatch(/[\u2013\u2014]/);

      if (src.includes('URL.createObjectURL(')) {
        expect(src, `${path.basename(file)} must pair createObjectURL with revokeObjectURL`).toContain(
          'URL.revokeObjectURL('
        );
      }
    }
  });

  it('verifies Sidebar ordering (Scanner below Quản lý PO), Spotlight, Quick Note card, and Zoom/Badge guards', () => {
    const clientSrc = path.resolve(import.meta.dirname, '..', '..');
    const appShell = fs.readFileSync(path.join(clientSrc, 'components', 'layout', 'AppShell.tsx'), 'utf8');
    const poIdx = appShell.indexOf("to: '/purchase-orders'");
    const scannerIdx = appShell.indexOf("to: '/scanner'");
    const settingsIdx = appShell.indexOf("to: '/settings'");

    expect(poIdx).toBeGreaterThan(-1);
    expect(scannerIdx).toBeGreaterThan(poIdx);
    expect(settingsIdx).toBeGreaterThan(scannerIdx);
    expect(appShell).toContain("label: 'Scanner'");
    expect(appShell).not.toContain('Quét tài liệu');

    const palette = fs.readFileSync(
      path.join(clientSrc, 'components', 'ui', 'command-palette.tsx'),
      'utf8'
    );
    expect(palette).toContain("label: 'Scanner'");
    expect(palette).toContain('useScannerStore');

    const shareModal = fs.readFileSync(
      path.join(clientSrc, 'features', 'scanner', 'ScanShareModal.tsx'),
      'utf8'
    );
    expect(shareModal).toContain('generateFileCardHtml');

    const detailView = fs.readFileSync(
      path.join(clientSrc, 'features', 'scanner', 'ScanDocumentDetailView.tsx'),
      'utf8'
    );
    expect(detailView).not.toContain('fixed top-[84px]');
    expect(detailView).toContain('rotateImageBlobClockwise');
    expect(detailView).toContain('ocrCancelledRef');

    const cameraModal = fs.readFileSync(
      path.join(clientSrc, 'features', 'scanner', 'ScannerCameraModal.tsx'),
      'utf8'
    );
    expect(cameraModal).toContain('bg-white dark:bg-white');
    expect(cameraModal).toContain('forceDark');
  });
});
