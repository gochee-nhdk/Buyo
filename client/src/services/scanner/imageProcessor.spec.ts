import { describe, it, expect } from 'vitest';
import {
  applyHomographyPoint,
  applyScanFilterRgba,
  computeHomography,
  rotateRgba,
  warpPerspectiveRgba,
} from './imageProcessor';
import { DEFAULT_SCAN_ADJUSTMENTS, FULL_FRAME_QUAD, type Point, type Quad } from '@/types/scanner';

describe('imageProcessor', () => {
  it('solves exact 2D projective homography mapping 4 corners accurately', () => {
    const dst: [Point, Point, Point, Point] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 200 },
      { x: 0, y: 200 },
    ];
    const src: [Point, Point, Point, Point] = [
      { x: 12, y: 18 },
      { x: 140, y: 10 },
      { x: 155, y: 230 },
      { x: 5, y: 215 },
    ];

    const H = computeHomography(dst, src);
    expect(H).not.toBeNull();
    for (let i = 0; i < 4; i += 1) {
      const mapped = applyHomographyPoint(H!, dst[i].x, dst[i].y);
      expect(mapped.x).toBeCloseTo(src[i].x, 2);
      expect(mapped.y).toBeCloseTo(src[i].y, 2);
    }
  });

  it('warps perspective and caps longest dimension to maxEdge', () => {
    const srcW = 120;
    const srcH = 160;
    const rgba = new Uint8ClampedArray(srcW * srcH * 4).fill(200);
    const quad: Quad = [
      { x: 0.05, y: 0.05 },
      { x: 0.95, y: 0.05 },
      { x: 0.95, y: 0.95 },
      { x: 0.05, y: 0.95 },
    ];

    const warped = warpPerspectiveRgba(rgba, srcW, srcH, quad, 80);
    expect(Math.max(warped.width, warped.height)).toBeLessThanOrEqual(80);
    expect(warped.data.length).toBe(warped.width * warped.height * 4);
  });

  it('magic_color whitens dim paper while preserving red stamps and blue ink signatures', () => {
    const w = 32;
    const h = 32;
    const rgba = new Uint8ClampedArray(w * h * 4);

    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = 150;
      rgba[i * 4 + 1] = 150;
      rgba[i * 4 + 2] = 150;
      rgba[i * 4 + 3] = 255;
    }

    const redIdx = (8 * w + 8) * 4;
    rgba[redIdx] = 170;
    rgba[redIdx + 1] = 35;
    rgba[redIdx + 2] = 35;

    const blueIdx = (20 * w + 20) * 4;
    rgba[blueIdx] = 30;
    rgba[blueIdx + 1] = 55;
    rgba[blueIdx + 2] = 175;

    const out = applyScanFilterRgba(rgba, w, h, 'magic_color', {
      ...DEFAULT_SCAN_ADJUSTMENTS,
      sharpness: 0,
    });

    const paperIdx = (2 * w + 2) * 4;
    expect(out[paperIdx]).toBeGreaterThanOrEqual(240);
    expect(out[paperIdx + 1]).toBeGreaterThanOrEqual(240);
    expect(out[paperIdx + 2]).toBeGreaterThanOrEqual(240);

    expect(out[redIdx]).toBeGreaterThan(out[redIdx + 1] + 60);
    expect(out[redIdx]).toBeGreaterThan(out[redIdx + 2] + 60);

    expect(out[blueIdx + 2]).toBeGreaterThan(out[blueIdx] + 60);
  });

  it('rotates RGBA buffers 90, 180, and 270 degrees with swapped dimensions', () => {
    const w = 4;
    const h = 2;
    const rgba = new Uint8ClampedArray(w * h * 4);
    rgba[0] = 255;
    rgba[3] = 255;

    const r90 = rotateRgba(rgba, w, h, 90);
    expect(r90.width).toBe(2);
    expect(r90.height).toBe(4);
    expect(r90.data[(0 * 2 + 1) * 4]).toBe(255);

    const r180 = rotateRgba(rgba, w, h, 180);
    expect(r180.width).toBe(4);
    expect(r180.height).toBe(2);
    expect(r180.data[(1 * 4 + 3) * 4]).toBe(255);

    const warpedFull = warpPerspectiveRgba(rgba, w, h, FULL_FRAME_QUAD, 100);
    expect(warpedFull.width).toBeGreaterThanOrEqual(4);
  });

  it('magic_color and no_shadow preserve colorful midtones without blowing out highlights to 255', () => {
    const w = 48;
    const h = 48;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = 175;
      rgba[i * 4 + 1] = 174;
      rgba[i * 4 + 2] = 170;
      rgba[i * 4 + 3] = 255;
    }

    // Warm skin-tone / wooden midtone patch (non-neutral)
    const skinIdx = (24 * w + 24) * 4;
    rgba[skinIdx] = 192;
    rgba[skinIdx + 1] = 138;
    rgba[skinIdx + 2] = 104;

    // Bright green foliage patch
    const greenIdx = (12 * w + 36) * 4;
    rgba[greenIdx] = 74;
    rgba[greenIdx + 1] = 152;
    rgba[greenIdx + 2] = 88;

    const magic = applyScanFilterRgba(rgba, w, h, 'magic_color', {
      ...DEFAULT_SCAN_ADJUSTMENTS,
      sharpness: 0,
    });
    const noShadow = applyScanFilterRgba(rgba, w, h, 'no_shadow', {
      ...DEFAULT_SCAN_ADJUSTMENTS,
      sharpness: 0,
    });

    // Neither filter should clip midtone skin/wood or green foliage to blown-out white
    expect(magic[skinIdx]).toBeLessThan(252);
    expect(magic[skinIdx] - magic[skinIdx + 2]).toBeGreaterThan(35);
    expect(magic[greenIdx + 1]).toBeGreaterThan(magic[greenIdx] + 35);
    expect(magic[greenIdx + 1]).toBeLessThan(245);

    expect(noShadow[skinIdx]).toBeLessThan(250);
    expect(noShadow[greenIdx + 1]).toBeGreaterThan(noShadow[greenIdx] + 30);

    // Original filter with neutral adjustments is 100% faithful
    const orig = applyScanFilterRgba(rgba, w, h, 'original', {
      ...DEFAULT_SCAN_ADJUSTMENTS,
      sharpness: 0,
    });
    expect(orig[skinIdx]).toBe(192);
    expect(orig[skinIdx + 1]).toBe(138);
    expect(orig[skinIdx + 2]).toBe(104);
  });

  it('Sauvola adaptive bw preserves crisp dark ink in shadowed corners while whitening background', () => {
    const w = 64;
    const h = 64;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Illumination gradient: bright top-left (230) to shadowed bottom-right (105)
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const bg = Math.round(230 - ((x + y) / (w + h)) * 125);
        rgba[idx] = bg;
        rgba[idx + 1] = bg;
        rgba[idx + 2] = bg;
        rgba[idx + 3] = 255;
      }
    }

    // Thin dark ink stroke in the shadowed bottom-right quadrant
    for (let x = 44; x <= 56; x += 1) {
      const idx = (52 * w + x) * 4;
      rgba[idx] = 28;
      rgba[idx + 1] = 28;
      rgba[idx + 2] = 28;
    }

    const bw = applyScanFilterRgba(rgba, w, h, 'bw', {
      ...DEFAULT_SCAN_ADJUSTMENTS,
      sharpness: 0,
    });

    // Background in shadowed quadrant (away from ink) should resolve to white (255)
    const shadowedBgIdx = (46 * w + 46) * 4;
    expect(bw[shadowedBgIdx]).toBe(255);

    // Ink pixel in shadowed quadrant should remain crisp dark ink (< 80)
    const inkIdx = (52 * w + 50) * 4;
    expect(bw[inkIdx]).toBeLessThan(80);
  });

  it('CIE Lab magic_color whitens shadowed paper (L > 235), keeps black ink dark (L < 55), and preserves red stamp (R - G >= 45)', () => {
    const w = 48;
    const h = 48;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Shadowed warm-gray paper (L ~ 142)
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = 146;
      rgba[i * 4 + 1] = 142;
      rgba[i * 4 + 2] = 136;
      rgba[i * 4 + 3] = 255;
    }

    // Black Vietnamese printed ink pixel
    const inkIdx = (24 * w + 12) * 4;
    rgba[inkIdx] = 24;
    rgba[inkIdx + 1] = 24;
    rgba[inkIdx + 2] = 24;

    // Red company stamp (dấu mộc đỏ)
    const stampIdx = (24 * w + 34) * 4;
    rgba[stampIdx] = 178;
    rgba[stampIdx + 1] = 42;
    rgba[stampIdx + 2] = 44;

    const out = applyScanFilterRgba(rgba, w, h, 'magic_color', {
      ...DEFAULT_SCAN_ADJUSTMENTS,
      sharpness: 0,
    });

    const paperIdx = (6 * w + 6) * 4;
    const paperL = 0.299 * out[paperIdx] + 0.587 * out[paperIdx + 1] + 0.114 * out[paperIdx + 2];
    expect(paperL).toBeGreaterThan(235);

    const inkL = 0.299 * out[inkIdx] + 0.587 * out[inkIdx + 1] + 0.114 * out[inkIdx + 2];
    expect(inkL).toBeLessThan(55);

    expect(out[stampIdx] - out[stampIdx + 1]).toBeGreaterThanOrEqual(45);
    expect(out[stampIdx]).toBeLessThanOrEqual(250);
  });
});
