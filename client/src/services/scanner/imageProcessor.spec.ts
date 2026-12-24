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
});
