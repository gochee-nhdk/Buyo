import { describe, it, expect } from 'vitest';
import {
  applySmartRenameChip,
  getActiveSmartRenameChip,
} from '@/features/scanner/ScanDocumentDetailView';
import {
  hasDuplicateScanTitle,
  suggestUniqueScanTitle,
} from '@/services/scannerStorageService';
import { generateFileCardHtml } from '@/components/notes/quick-note/noteHelpers';
import type { ScannedDocument } from '@/types/scanner';

function makeDoc(id: string, title: string): ScannedDocument {
  return {
    id,
    title,
    tags: [],
    pageIds: [],
    pageCount: 1,
    coverThumbBlob: new Blob([]),
    totalSizeBytes: 1024,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

describe('Scanner Smart Procurement Rename & Quick Note PDF attachment card', () => {
  it('formats <NCC> - <CHỨNG TỪ> suffix cleanly and replaces instead of stacking', () => {
    expect(applySmartRenameChip('CP Vietnam', 'HĐMB')).toBe('CP Vietnam - HĐMB');
    expect(applySmartRenameChip('CP Vietnam - HĐMB', 'Báo giá')).toBe('CP Vietnam - Báo giá');
    expect(applySmartRenameChip('CP Vietnam - Báo giá', 'Hóa đơn')).toBe('CP Vietnam - Hóa đơn');
    expect(getActiveSmartRenameChip('CP Vietnam - Hóa đơn')).toBe('Hóa đơn');
    expect(applySmartRenameChip('CP Vietnam - Hóa đơn', 'Hóa đơn')).toBe('CP Vietnam');
  });

  it('detects duplicate document titles case-insensitively and suggests incremental suffix', () => {
    const docs = [
      makeDoc('1', 'Vinamilk - HĐMB'),
      makeDoc('2', 'Vinamilk - HĐMB (1)'),
    ];
    expect(hasDuplicateScanTitle('vinamilk - hđmb', docs, '3')).toBe(true);
    expect(hasDuplicateScanTitle('Vinamilk - HĐMB', docs, '1')).toBe(false);
    expect(
      suggestUniqueScanTitle(
        'Vinamilk - HĐMB',
        docs.map((d) => d.title),
        'Other'
      )
    ).toBe('Vinamilk - HĐMB (2)');
  });

  it('generates safe Quick Note file card HTML with escaped metadata', () => {
    const html = generateFileCardHtml(
      'att_123',
      'Vinamilk - HĐMB <test>.pdf',
      'pdf',
      '200 KB'
    );
    expect(html).toContain('data-file-id="att_123"');
    expect(html).not.toContain('<test>');
    expect(html).toContain('&lt;test&gt;');
    expect(html).not.toContain('onerror=');
  });
});
