import assert from 'node:assert/strict';
import { computeAnchoredPopoverPosition } from './useAnchoredPopover';

// 1. Opens below and locks top = rect.bottom + gap when enough space below
{
  const pos = computeAnchoredPopoverPosition({
    anchorRect: { top: 200, bottom: 232, left: 400, right: 500, width: 100, height: 32 },
    viewportW: 1280,
    viewportH: 800,
    popoverWidth: 264,
    preferredHeight: 320,
    align: 'end',
    gap: 6,
    margin: 12,
  });
  assert.equal(pos.placement, 'bottom');
  assert.equal(pos.top, 238);
  assert.equal(pos.bottom, undefined);
  assert.equal(pos.left, 236); // 500 - 264
  assert.equal(pos.originY, 'top');
  assert.equal(pos.isHidden, false);
}

// 2. Flips above and locks CSS bottom = viewportH - rect.top + gap (never floats with top math)
{
  const pos = computeAnchoredPopoverPosition({
    anchorRect: { top: 680, bottom: 712, left: 600, right: 720, width: 120, height: 32 },
    viewportW: 1000,
    viewportH: 800,
    popoverWidth: 264,
    preferredHeight: 340,
    align: 'end',
    gap: 6,
    margin: 12,
  });
  assert.equal(pos.placement, 'top');
  assert.equal(pos.top, undefined);
  assert.equal(pos.bottom, 126); // 800 - 680 + 6
  assert.equal(pos.left, 456); // 720 - 264
  assert.equal(pos.maxHeight, 800 - 126 - 12);
  assert.equal(pos.originY, 'bottom');
  assert.equal(pos.isHidden, false);
}

// 3. After layout shift pushes anchor down by 110px (e.g. active filter strip wraps), bottom updates cleanly to stay 6px above anchor
{
  const shifted = computeAnchoredPopoverPosition({
    anchorRect: { top: 750, bottom: 782, left: 600, right: 720, width: 120, height: 32 },
    viewportW: 1000,
    viewportH: 800,
    popoverWidth: 264,
    preferredHeight: 340,
    align: 'end',
    gap: 6,
    margin: 12,
  });
  assert.equal(shifted.placement, 'top');
  assert.equal(shifted.bottom, 56); // 800 - 750 + 6 -> glued 6px above anchor
}

// 4. Detects anchor scrolled completely out of viewport
{
  const hidden = computeAnchoredPopoverPosition({
    anchorRect: { top: -40, bottom: -8, left: 200, right: 320, width: 120, height: 32 },
    viewportW: 1000,
    viewportH: 800,
    popoverWidth: 264,
    preferredHeight: 300,
  });
  assert.equal(hidden.isHidden, true);
}

console.log('useAnchoredPopover tests passed.');
