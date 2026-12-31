import { describe, expect, it } from 'vitest';
import { tabPillTransform } from './motion';

function scales(transform: string): [number, number] {
  const match = /scale\(([^,]+), ([^)]+)\)/.exec(transform);
  if (!match) throw new Error('No pill scale');
  return [Number(match[1]), Number(match[2])];
}

describe('tab pill continuity', () => {
  it('preserves visible width immediately when a wider tab becomes active', () => {
    const before = scales(tabPillTransform(12, 80, 80, 0, false, true));
    const after = scales(tabPillTransform(12, 80, 160, 0, false, true));
    expect(before[0] * 80).toBe(after[0] * 160);
  });

  it('preserves visible size when a new target is selected mid-spring, including deformation', () => {
    const a = scales(tabPillTransform(134, 120, 150, -250, false, true));
    const b = scales(tabPillTransform(134, 120, 230, -250, false, true));
    expect(Math.abs(a[0] * 150 - b[0] * 230)).toBeLessThan(0.03);
    expect(a[1]).toBe(b[1]);
  });

  it('uses the locked base rather than the new target when the viewport resizes', () => {
    const transform = tabPillTransform(17, 112, 140, 0, false, false);
    expect(transform).toBe('translate3d(17.000px, 0, 0) scale(0.8, 1)');
    expect(scales(transform)[0] * 140).toBeCloseTo(112);
  });

  it('preserves vertical geometry and disables deformation when requested', () => {
    expect(tabPillTransform(21, 40, 80, 1000, true, false)).toBe('translate3d(0, 21.000px, 0) scale(1, 0.5)');
  });

  it('bounds deformation and guards zero base sizes', () => {
    expect(scales(tabPillTransform(0, 60, 60, 100000, false, true))).toEqual([1.065, 0.968]);
    expect(scales(tabPillTransform(0, 60, 0, 0, false, false))).toEqual([1, 1]);
  });
});
