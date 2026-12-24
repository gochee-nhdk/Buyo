import { describe, it, expect } from 'vitest';
import {
  buildZeroWatermarkPdf,
  estimatePdfSizeBytes,
  sanitizeScanFilename,
} from './pdfExporter';

describe('pdfExporter', () => {
  it('generates a valid multi-page PDF 1.4 with /DCTDecode, auto-orientation, and zero watermark', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

    const pdfBytes = buildZeroWatermarkPdf([
      { jpegBytes: fakeJpeg, width: 1200, height: 1700 },
      { jpegBytes: fakeJpeg, width: 1800, height: 1200 },
    ]);

    const text = new TextDecoder('latin1').decode(pdfBytes);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain('/Type /Pages');
    expect(text).toContain('/Count 2');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(text).toContain('/MediaBox [0 0 841.89 595.28]');
    expect(text).toContain('xref\n');
    expect(text).toContain('startxref\n');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);

    expect(text.toLowerCase()).not.toContain('camscanner');
    expect(text.toLowerCase()).not.toContain('watermark');
  });

  it('orders estimated PDF size cleanly across HD > Balanced > Zalo tiers', () => {
    const mockPages = [
      { processedBlob: new Blob([new Uint8Array(200_000)]), width: 1600, height: 2200 },
      { processedBlob: new Blob([new Uint8Array(250_000)]), width: 1600, height: 2200 },
    ];

    const hd = estimatePdfSizeBytes(mockPages, 'hd');
    const balanced = estimatePdfSizeBytes(mockPages, 'balanced');
    const zalo = estimatePdfSizeBytes(mockPages, 'zalo');

    expect(hd).toBeGreaterThan(balanced);
    expect(balanced).toBeGreaterThan(zalo);
  });

  it('sanitizes filenames safely and appends extension once', () => {
    expect(sanitizeScanFilename('HĐMB: NCC/2026*', '.pdf')).toBe('HĐMB NCC 2026.pdf');
    expect(sanitizeScanFilename('Bao-gia.pdf', '.pdf')).toBe('Bao-gia.pdf');
    expect(sanitizeScanFilename('   ', '.zip')).toBe('Tai-lieu-quet.zip');
  });
});
