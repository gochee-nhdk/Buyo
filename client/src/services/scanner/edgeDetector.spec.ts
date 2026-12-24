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
    expect(result.quad).not.toBeNull();
    expect(result.confidence).toBeGreaterThan(0.35);
    expect(result.quad![0].x).toBeGreaterThan(0.1);
    expect(result.quad![0].x).toBeLessThan(0.28);
    expect(result.quad![2].x).toBeGreaterThan(0.72);
    expect(result.quad![2].x).toBeLessThan(0.9);
  });

  it('returns quad: null on uniform flat scenes, border-hugging frames, and noisy clutter', () => {
    const w = 160;
    const h = 200;

    // 1) Uniform flat grey frame
    const flat = new Uint8ClampedArray(w * h * 4).fill(128);
    const flatRes = detectDocumentQuad(flat, w, h);
    expect(flatRes.detected).toBe(false);
    expect(flatRes.quad).toBeNull();

    // 2) Border-hugging bright frame (5px border around entire viewport)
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
    const borderRes = detectDocumentQuad(borderOnly, w, h);
    expect(borderRes.detected).toBe(false);
    expect(borderRes.quad).toBeNull();

    // 3) High-frequency textured room/desk clutter with no paper contrast
    const clutter = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const v = ((x * 37 + y * 53) % 90) + 70;
        clutter[idx] = v;
        clutter[idx + 1] = v;
        clutter[idx + 2] = v;
        clutter[idx + 3] = 255;
      }
    }
    const clutterRes = detectDocumentQuad(clutter, w, h);
    expect(clutterRes.detected).toBe(false);
    expect(clutterRes.quad).toBeNull();
  });

  it('swaps and toggles Smart Rename chips as clean suffixes without stacking', () => {
    const base = 'Vinamilk';

    const s1 = applySmartRenameChip(base, 'HĐMB');
    expect(s1).toBe('Vinamilk - HĐMB');
    expect(getActiveSmartRenameChip(s1)).toBe('HĐMB');

    // Swapping from HĐMB to ĐNTT replaces suffix cleanly
    const s2 = applySmartRenameChip(s1, 'ĐNTT');
    expect(s2).toBe('Vinamilk - ĐNTT');
    expect(getActiveSmartRenameChip(s2)).toBe('ĐNTT');

    // Swapping to Hóa đơn works cleanly
    const s3 = applySmartRenameChip(s2, 'Hóa đơn');
    expect(s3).toBe('Vinamilk - Hóa đơn');
    expect(getActiveSmartRenameChip(s3)).toBe('Hóa đơn');

    // Clicking active chip again toggles it off
    const s4 = applySmartRenameChip(s3, 'Hóa đơn');
    expect(s4).toBe(base);
    expect(getActiveSmartRenameChip(s4)).toBeNull();
  });
});
