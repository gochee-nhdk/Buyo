import { describe, it, expect } from 'vitest';
import { detectDocumentQuad } from './edgeDetector';
import {
  applySmartRenameChip,
  getActiveSmartRenameChip,
} from '@/features/scanner/ScanDocumentDetailView';

describe('edgeDetector & Smart Rename regression guards', () => {
  it('detects a clear white document rectangle on a dark background', () => {
    const w = 200;
    const h = 260;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Dark desk background
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = 28;
      rgba[i * 4 + 1] = 30;
      rgba[i * 4 + 2] = 34;
      rgba[i * 4 + 3] = 255;
    }

    // Crisp white A4-like paper centered in frame (18%..82% X, 15%..85% Y)
    for (let y = 39; y <= 221; y += 1) {
      for (let x = 36; x <= 164; x += 1) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 244;
        rgba[idx + 1] = 244;
        rgba[idx + 2] = 242;
      }
    }

    const result = detectDocumentQuad(rgba, w, h);
    expect(result.detected).toBe(true);
    expect(result.confidence).toBeGreaterThan(0.35);
    expect(result.quad[0].x).toBeGreaterThan(0.1);
    expect(result.quad[0].x).toBeLessThan(0.28);
    expect(result.quad[2].x).toBeGreaterThan(0.72);
    expect(result.quad[2].x).toBeLessThan(0.9);
  });

  it('rejects uniform flat scenes and border-hugging false positives', () => {
    const w = 160;
    const h = 200;

    // 1) Uniform flat grey frame
    const flat = new Uint8ClampedArray(w * h * 4).fill(128);
    expect(detectDocumentQuad(flat, w, h).detected).toBe(false);

    // 2) Border-hugging bright frame (3px border around entire viewport)
    const borderOnly = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const onBorder = x < 5 || x >= w - 5 || y < 5 || y >= h - 5;
        const v = onBorder ? 240 : 40;
        borderOnly[idx] = v;
        borderOnly[idx + 1] = v;
        borderOnly[idx + 2] = v;
        borderOnly[idx + 3] = 255;
      }
    }
    expect(detectDocumentQuad(borderOnly, w, h).detected).toBe(false);
  });

  it('swaps and toggles Smart Rename chips without stacking duplicate prefixes', () => {
    const base = 'Tài liệu 24-12-2026';

    const s1 = applySmartRenameChip(base, 'HĐMB');
    expect(s1).toBe('HĐMB Tài liệu 24-12-2026');
    expect(getActiveSmartRenameChip(s1)).toBe('HĐMB');

    // Swapping from HĐMB to ĐNTT replaces prefix cleanly
    const s2 = applySmartRenameChip(s1, 'ĐNTT');
    expect(s2).toBe('ĐNTT Tài liệu 24-12-2026');
    expect(getActiveSmartRenameChip(s2)).toBe('ĐNTT');

    // Swapping to compound prefix HĐMB+ĐNTT works cleanly
    const s3 = applySmartRenameChip(s2, 'HĐMB+ĐNTT');
    expect(s3).toBe('HĐMB+ĐNTT Tài liệu 24-12-2026');
    expect(getActiveSmartRenameChip(s3)).toBe('HĐMB+ĐNTT');

    // Clicking active chip again toggles it off
    const s4 = applySmartRenameChip(s3, 'HĐMB+ĐNTT');
    expect(s4).toBe(base);
    expect(getActiveSmartRenameChip(s4)).toBeNull();
  });
});
