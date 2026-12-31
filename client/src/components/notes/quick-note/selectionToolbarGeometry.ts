/** Viewport-fixed Note selection UI: geometry is based on what is actually visible,
 * never on the un-clipped DOM Range bounding box (which includes scrolled-out text).
 * This module is deliberately pure so desktop/mobile/scroll cases can be regression tested. */
export type SelectionRect = { top: number; right: number; bottom: number; left: number };
export type ToolbarGeometry = { top: number; left: number; width: number; height: number; openMenuUp: boolean; maxMenuHeight: number };

export function intersectSelectionRects(...rects: SelectionRect[]): SelectionRect | null {
  if (!rects.length || rects.some(r => ![r.top, r.right, r.bottom, r.left].every(Number.isFinite))) return null;
  const result = {
    top: Math.max(...rects.map(r => r.top)), right: Math.min(...rects.map(r => r.right)),
    bottom: Math.min(...rects.map(r => r.bottom)), left: Math.max(...rects.map(r => r.left)),
  };
  return result.right > result.left && result.bottom > result.top ? result : null;
}

export function computeSelectionToolbarGeometry(
  editor: SelectionRect,
  note: SelectionRect,
  viewport: SelectionRect,
  selectedLines: SelectionRect[],
): ToolbarGeometry | null {
  const visibleEditor = intersectSelectionRects(editor, note, viewport);
  if (!visibleEditor) return null;
  const visibleLines = selectedLines.map(line => intersectSelectionRects(line, visibleEditor)).filter((line): line is SelectionRect => line !== null);
  if (!visibleLines.length) return null; // selected text is entirely clipped by scrolling
  const pad = 8; // includes the small entrance-animation overshoot
  const gap = 10;
  const bounds = { top: visibleEditor.top + pad, bottom: visibleEditor.bottom - pad, left: visibleEditor.left + pad, right: visibleEditor.right - pad };
  const width = Math.min(366, bounds.right - bounds.left);
  if (width < 180) return null; // no space for a usable control group
  // At narrow widths the toolbar wraps its two formatting groups and AI button,
  // rather than shifting outside the editor or clipping small touch screens.
  const height = width >= 356 ? 36 : width >= 205 ? 68 : 100;
  if (bounds.bottom - bounds.top < height) return null;
  const minTop = Math.min(...visibleLines.map(r => r.top));
  const maxBottom = Math.max(...visibleLines.map(r => r.bottom));
  const minLeft = Math.min(...visibleLines.map(r => r.left));
  const maxRight = Math.max(...visibleLines.map(r => r.right));
  const above = minTop - height - gap;
  const below = maxBottom + gap;
  const maxTop = bounds.bottom - height;
  // Prefer above, then below. Full-viewport selections must overlap the selected
  // text; anchor to the visible top edge so the popover can open inside the editor.
  const top = above >= bounds.top && above <= maxTop ? above
    : below >= bounds.top && below <= maxTop ? below
    : bounds.top;
  const left = Math.max(bounds.left + width / 2, Math.min(bounds.right - width / 2, (minLeft + maxRight) / 2));
  const spaceAbove = top - bounds.top;
  const spaceBelow = bounds.bottom - (top + height);
  const openMenuUp = spaceBelow < 180 && spaceAbove > spaceBelow;
  const maxMenuHeight = Math.max(0, Math.min(280, Math.floor((openMenuUp ? spaceAbove : spaceBelow) - gap)));
  return { top, left, width, height, openMenuUp, maxMenuHeight };
}
