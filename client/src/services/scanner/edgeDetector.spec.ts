import { describe, it, expect } from 'vitest';
import {
  computeVideoCoverMetrics,
  detectDocumentQuad,
  mapOverlayToVideoNormalized,
  mapVideoNormalizedToOverlay,
} from './edgeDetector';
import {
  applySmartRenameChip,
  getActiveSmartRenameChip,
} from '@/features/scanner/ScanDocumentDetailView';

function fillPolygon(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  pts: Array<{ x: number; y: number }>,
  r: number,
  g: number,
  b: number
): void {
  const isInside = (px: number, py: number) => {
    let sign = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i];
      const bPt = pts[(i + 1) % pts.length];
      const cross = (bPt.x - a.x) * (py - a.y) - (bPt.y - a.y) * (px - a.x);
      if (Math.abs(cross) < 1e-6) continue;
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
    return sign !== 0;
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (isInside(x, y)) {
        const idx = (y * w + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }
  }
}

describe('edgeDetector & Smart Rename regression guards', () => {
  it('Test 1: isolates a tilted white A4 document on a dark desk cluttered with a bright stapler & corner scrap', () => {
    const w = 240;
    const h = 300;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Dark desk background (L = 45)
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = 45;
      rgba[i * 4 + 1] = 45;
      rgba[i * 4 + 2] = 45;
      rgba[i * 4 + 3] = 255;
    }

    // Tilted A4 document (L = 235)
    const docPts = [
      { x: 48, y: 48 }, // TL (0.20, 0.16)
      { x: 192, y: 54 }, // TR (0.80, 0.18)
      { x: 186, y: 252 }, // BR (0.775, 0.84)
      { x: 42, y: 246 }, // BL (0.175, 0.82)
    ];
    fillPolygon(rgba, w, h, docPts, 235, 235, 235);

    // Bright green/gray stapler clutter in the top-left corner (disconnected from paper)
    for (let y = 8; y <= 34; y += 1) {
      for (let x = 8; x <= 38; x += 1) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 175;
        rgba[idx + 1] = 225;
        rgba[idx + 2] = 185;
      }
    }

    // Adjacent paper corner scrap in bottom-right corner (disconnected from main A4 sheet)
    for (let y = 266; y <= 292; y += 1) {
      for (let x = 204; x <= 232; x += 1) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 230;
        rgba[idx + 1] = 230;
        rgba[idx + 2] = 230;
      }
    }

    const result = detectDocumentQuad(rgba, w, h);
    expect(result.detected).toBe(true);
    expect(result.quad).not.toBeNull();
    expect(result.strategy).toBe('blob');

    const expected = docPts.map((p) => ({ x: p.x / w, y: p.y / h }));
    for (let i = 0; i < 4; i += 1) {
      expect(Math.abs(result.quad![i].x - expected[i].x)).toBeLessThan(0.04);
      expect(Math.abs(result.quad![i].y - expected[i].y)).toBeLessThan(0.04);
    }
  });

  it('Test 2: locks onto white paper on a light desk via low-contrast Strategy B Hough fallback', () => {
    const w = 220;
    const h = 280;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Light beige desk (L ~ 202)
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = 204;
      rgba[i * 4 + 1] = 202;
      rgba[i * 4 + 2] = 198;
      rgba[i * 4 + 3] = 255;
    }

    // Bright white A4 sheet (L ~ 238) with subtle shadow edge (175) along perimeter
    const x0 = 40;
    const x1 = 180;
    const y0 = 42;
    const y1 = 238;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const onEdge = x <= x0 + 1 || x >= x1 - 1 || y <= y0 + 1 || y >= y1 - 1;
        const v = onEdge ? 172 : 240;
        const idx = (y * w + x) * 4;
        rgba[idx] = v;
        rgba[idx + 1] = v;
        rgba[idx + 2] = v;
      }
    }

    // Add light desk reflection band touching right border so Strategy A Otsu can be challenged
    for (let y = 0; y < h; y += 1) {
      for (let x = 192; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 232;
        rgba[idx + 1] = 232;
        rgba[idx + 2] = 232;
      }
    }

    const result = detectDocumentQuad(rgba, w, h);
    expect(result.detected).toBe(true);
    expect(result.quad).not.toBeNull();
    expect(Math.abs(result.quad![0].x - x0 / w)).toBeLessThan(0.05);
    expect(Math.abs(result.quad![0].y - y0 / h)).toBeLessThan(0.05);
    expect(Math.abs(result.quad![2].x - x1 / w)).toBeLessThan(0.05);
    expect(Math.abs(result.quad![2].y - y1 / h)).toBeLessThan(0.05);
  });

  it('Test 3: returns quad: null on uniform flat scenes, border-hugging frames, noisy clutter, and face-like oval', () => {
    const w = 160;
    const h = 200;

    // 1) Uniform flat grey frame
    const flat = new Uint8ClampedArray(w * h * 4).fill(128);
    const flatRes = detectDocumentQuad(flat, w, h);
    expect(flatRes.detected).toBe(false);
    expect(flatRes.quad).toBeNull();

    // 2) Border-hugging bright frame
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

    // 4) Soft circular face-like oval in center of room
    const face = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const dx = (x - w * 0.5) / (w * 0.24);
        const dy = (y - h * 0.45) / (h * 0.22);
        const r = Math.hypot(dx, dy);
        const v = r < 1 ? Math.round(180 - r * 35) : 70;
        const idx = (y * w + x) * 4;
        face[idx] = v;
        face[idx + 1] = Math.round(v * 0.85);
        face[idx + 2] = Math.round(v * 0.75);
        face[idx + 3] = 255;
      }
    }
    const faceRes = detectDocumentQuad(face, w, h);
    expect(faceRes.detected).toBe(false);
    expect(faceRes.quad).toBeNull();
  });

  it('Test 4: computes exact object-cover coordinate projections for portrait & landscape containers', () => {
    // Portrait phone 390x844 displaying 1920x1080 landscape video (cropped horizontally)
    const portraitMetrics = computeVideoCoverMetrics(1920, 1080, 390, 844);
    expect(portraitMetrics.drawH).toBeCloseTo(844, 4);
    expect(portraitMetrics.drawW).toBeCloseTo(844 * (1920 / 1080), 4);
    expect(portraitMetrics.offsetY).toBeCloseTo(0, 4);
    expect(portraitMetrics.offsetX).toBeCloseTo((390 - portraitMetrics.drawW) * 0.5, 4);

    // Center of video (0.5, 0.5) maps to exact center of container (195, 422)
    const pCenter = mapVideoNormalizedToOverlay({ x: 0.5, y: 0.5 }, portraitMetrics);
    expect(pCenter.x).toBeCloseTo(195, 3);
    expect(pCenter.y).toBeCloseTo(422, 3);

    // Round-trip inverse mapping on an in-view point
    const pInv = mapOverlayToVideoNormalized(pCenter.x, pCenter.y, portraitMetrics);
    expect(pInv.x).toBeCloseTo(0.5, 4);
    expect(pInv.y).toBeCloseTo(0.5, 4);

    // Landscape desktop 1440x900 displaying 1080x1920 portrait video (cropped vertically)
    const landscapeMetrics = computeVideoCoverMetrics(1080, 1920, 1440, 900);
    expect(landscapeMetrics.drawW).toBeCloseTo(1440, 4);
    expect(landscapeMetrics.drawH).toBeCloseTo(1440 * (1920 / 1080), 4);
    expect(landscapeMetrics.offsetX).toBeCloseTo(0, 4);
    expect(landscapeMetrics.offsetY).toBeCloseTo((900 - landscapeMetrics.drawH) * 0.5, 4);

    const lCenter = mapVideoNormalizedToOverlay({ x: 0.5, y: 0.5 }, landscapeMetrics);
    expect(lCenter.x).toBeCloseTo(720, 3);
    expect(lCenter.y).toBeCloseTo(450, 3);

    const lInv = mapOverlayToVideoNormalized(360, 450, landscapeMetrics);
    expect(lInv.x).toBeCloseTo(0.25, 4);
    expect(lInv.y).toBeCloseTo(0.5, 4);
  });

  it('swaps and toggles Smart Rename chips as clean suffixes without stacking', () => {
    const base = 'Vinamilk';

    const s1 = applySmartRenameChip(base, 'HĐMB');
    expect(s1).toBe('Vinamilk - HĐMB');
    expect(getActiveSmartRenameChip(s1)).toBe('HĐMB');

    const s2 = applySmartRenameChip(s1, 'ĐNTT');
    expect(s2).toBe('Vinamilk - ĐNTT');
    expect(getActiveSmartRenameChip(s2)).toBe('ĐNTT');

    const s3 = applySmartRenameChip(s2, 'Hóa đơn');
    expect(s3).toBe('Vinamilk - Hóa đơn');
    expect(getActiveSmartRenameChip(s3)).toBe('Hóa đơn');

    const s4 = applySmartRenameChip(s3, 'Hóa đơn');
    expect(s4).toBe(base);
    expect(getActiveSmartRenameChip(s4)).toBeNull();
  });
});
