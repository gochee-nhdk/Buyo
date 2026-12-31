import { describe, expect, it } from 'vitest';
import { computeMobileVisualViewport } from './useMobileVisualViewport';

describe('computeMobileVisualViewport', () => {
  it('returns null on desktop viewports (>= 768px) with a fine pointer', () => {
    expect(computeMobileVisualViewport(768, 900, { offsetTop: 0, height: 900 })).toBeNull();
    expect(computeMobileVisualViewport(1280, 800, { offsetTop: 0, height: 800 })).toBeNull();
  });

  it('tracks keyboard occlusion on touch-first tablets even in landscape', () => {
    expect(computeMobileVisualViewport(1194, 834, { offsetTop: 0, height: 465, scale: 1 }, true)).toEqual({
      top: 0, height: 465, isKeyboardOpen: true,
    });
    expect(computeMobileVisualViewport(667, 375, { offsetTop: 0, height: 198 }, false)).toEqual({
      top: 0, height: 198, isKeyboardOpen: true,
    });
  });
  it('does not mistake mobile pinch zoom for a soft keyboard', () => {
    expect(computeMobileVisualViewport(393, 852, { offsetTop: 260, height: 426, scale: 2 }, true)).toBeNull();
    expect(computeMobileVisualViewport(1194, 834, { offsetTop: 50, height: 592, scale: 1.5 }, true)).toBeNull();
  });
  it('clamps overscrolled/stale geometry without extending the panel beyond the layout viewport', () => {
    expect(computeMobileVisualViewport(393, 852, { offsetTop: 100, height: 800 })).toEqual({
      top: 100, height: 752, isKeyboardOpen: false,
    });
    expect(computeMobileVisualViewport(393, 852, { offsetTop: -20, height: 880 })).toEqual({
      top: 0, height: 852, isKeyboardOpen: false,
    });
    expect(computeMobileVisualViewport(393, 852, { offsetTop: 0, height: 0 })).toBeNull();
    expect(computeMobileVisualViewport(393, 852, { offsetTop: NaN, height: 500 })).toBeNull();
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
