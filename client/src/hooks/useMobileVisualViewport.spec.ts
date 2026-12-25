import { describe, expect, it } from 'vitest';
import { computeMobileVisualViewport } from './useMobileVisualViewport';

describe('computeMobileVisualViewport', () => {
  it('returns null on desktop viewports (>= 640px)', () => {
    expect(computeMobileVisualViewport(640, 900, { offsetTop: 0, height: 900 })).toBeNull();
    expect(computeMobileVisualViewport(1280, 800, { offsetTop: 0, height: 800 })).toBeNull();
  });

  it('returns null when visualViewport is unavailable', () => {
    expect(computeMobileVisualViewport(393, 852, null)).toBeNull();
    expect(computeMobileVisualViewport(393, 852, undefined)).toBeNull();
  });

  it('computes mobile viewport geometry when keyboard is closed', () => {
    expect(computeMobileVisualViewport(393, 852, { offsetTop: -4, height: 852 })).toEqual({
      top: 0,
      height: 852,
      isKeyboardOpen: false,
    });
  });

  it('detects iOS soft keyboard open and clamps offsetTop/height on iPhone 16 Pro', () => {
    expect(computeMobileVisualViewport(393, 852, { offsetTop: 18.4, height: 516.6 })).toEqual({
      top: 18,
      height: 517,
      isKeyboardOpen: true,
    });
  });
});
