import { describe, it, expect } from 'vitest';
import {
  AutoCaptureStabilityTracker,
  computeFrameMotionDelta,
  computeLaplacianVariance,
  computeQuadDrift,
} from './sharpnessEngine';
import type { Quad } from '@/types/scanner';

function createFlatRgba(width: number, height: number, value: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const idx = i * 4;
    data[idx] = value;
    data[idx + 1] = value;
    data[idx + 2] = value;
    data[idx + 3] = 255;
  }
  return data;
}

function createSharpPatternRgba(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const isDark = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
      const v = isDark ? 20 : 240;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  return data;
}

describe('sharpnessEngine', () => {
  it('scores sharp text-like patterns dramatically higher than flat/blurry patches', () => {
    const flat = createFlatRgba(64, 64, 180);
    const sharp = createSharpPatternRgba(64, 64);

    const flatScore = computeLaplacianVariance(flat, 64, 64);
    const sharpScore = computeLaplacianVariance(sharp, 64, 64);

    expect(flatScore).toBe(0);
    expect(sharpScore).toBeGreaterThan(500);
  });

  it('computes frame motion delta accurately', () => {
    const a = new Uint8Array([10, 20, 30, 40]);
    const b = new Uint8Array([10, 20, 30, 40]);
    const c = new Uint8Array([30, 40, 50, 60]);

    expect(computeFrameMotionDelta(a, b)).toBe(0);
    expect(computeFrameMotionDelta(a, c)).toBe(20);
    expect(computeFrameMotionDelta(null, a)).toBe(255);
  });

  it('requires 750ms of low motion and stable quad before triggering Auto-Capture', () => {
    const tracker = new AutoCaptureStabilityTracker({ requiredMs: 750 });
    const gray = new Uint8Array(64).fill(120);
    const quad: Quad = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ];

    const s0 = tracker.update({ gray, quad, detected: true, nowMs: 1000 });
    expect(s0.readyToCapture).toBe(false);

    const s1 = tracker.update({ gray, quad, detected: true, nowMs: 1100 });
    expect(s1.isHoldingSteady).toBe(true);
    expect(s1.readyToCapture).toBe(false);
    expect(s1.statusText).toBe('Giữ yên máy...');

    const s2 = tracker.update({ gray, quad, detected: true, nowMs: 1600 });
    expect(s2.readyToCapture).toBe(false);
    expect(s2.progress).toBeGreaterThan(0.5);

    const s3 = tracker.update({ gray, quad, detected: true, nowMs: 1860 });
    expect(s3.readyToCapture).toBe(true);
    expect(s3.progress).toBe(1);

    const shakenGray = new Uint8Array(64).fill(210);
    const s4 = tracker.update({ gray: shakenGray, quad, detected: true, nowMs: 1920 });
    expect(s4.isHoldingSteady).toBe(false);
    expect(s4.readyToCapture).toBe(false);
    expect(computeQuadDrift(quad, quad)).toBe(0);
  });
});
