/** The geometry of the actual previous WAAPI FLIP, independent of DOM layout changes. */
export type FlipGeometry = { from: DOMRect; to: DOMRect };

/**
 * Reconstruct the visible rectangle before cancelling an interrupted FLIP.
 * WAAPI returns effect-eased progress, so affine translate/scale geometry is
 * interpolated correctly even after the next layout has already committed.
 * A pending animation starts at its source; a finished one is at its target.
 */
export function readInterruptedFlipRect(animation: Animation, { from, to }: FlipGeometry): DOMRect {
  const progress = animation.effect?.getComputedTiming().progress ??
    (animation.playState === 'finished' ? 1 : 0);
  const mix = (a: number, b: number) => a + (b - a) * progress;
  return new DOMRect(mix(from.x, to.x), mix(from.y, to.y),
    mix(from.width, to.width), mix(from.height, to.height));
}
