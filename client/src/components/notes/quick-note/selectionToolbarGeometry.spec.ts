import { describe, expect, it } from 'vitest';
import { computeSelectionToolbarGeometry, intersectSelectionRects, type SelectionRect } from './selectionToolbarGeometry';
const rect = (left: number, top: number, right: number, bottom: number): SelectionRect => ({ left, top, right, bottom });
const view = rect(0, 0, 1363, 936);
const note = rect(623, 356, 1363, 936);
const editor = rect(648, 565, 1339, 863);
function assertInside(editorRect: SelectionRect, noteRect: SelectionRect, viewport: SelectionRect, lines: SelectionRect[]) {
  const g = computeSelectionToolbarGeometry(editorRect, noteRect, viewport, lines);
  expect(g).not.toBeNull();
  const bounds = intersectSelectionRects(editorRect, noteRect, viewport)!;
  expect(g!.top).toBeGreaterThanOrEqual(bounds.top + 8);
  expect(g!.top + g!.height).toBeLessThanOrEqual(bounds.bottom - 8);
  expect(g!.left - g!.width / 2).toBeGreaterThanOrEqual(bounds.left + 8);
  expect(g!.left + g!.width / 2).toBeLessThanOrEqual(bounds.right - 8);
  if (g!.maxMenuHeight > 0) {
    if (g!.openMenuUp) expect(g!.top - 10 - g!.maxMenuHeight).toBeGreaterThanOrEqual(bounds.top + 8);
    else expect(g!.top + g!.height + 10 + g!.maxMenuHeight).toBeLessThanOrEqual(bounds.bottom - 8);
  }
  return g!;
}
describe('viewport-clipped selection toolbar geometry', () => {
  it('reproduces the live 6781-character selection at scrollTop 807 without escaping up to header y=22', () => {
    const lines = Array.from({ length: 70 }, (_, i) => rect(650, -242 + 41 * i, 1320, -222 + 41 * i));
    const g = assertInside(editor, note, view, lines);
    expect(g.top).toBe(573);
    expect(g.openMenuUp).toBe(false);
  });
  it('keeps a selection at the end of a long note above its footer instead of overlapping y=877', () => {
    const lines = Array.from({ length: 70 }, (_, i) => rect(650, -2030 + i * 41, 1320, -2010 + i * 41));
    assertInside(editor, note, view, lines);
  });
  it('hides when scrolling completely past selected text, even if Range rect is still in the window viewport', () => {
    expect(computeSelectionToolbarGeometry(editor, note, view, [rect(650, 100, 1300, 126)])).toBeNull();
    expect(computeSelectionToolbarGeometry(editor, note, view, [rect(650, 894, 1300, 912)])).toBeNull();
  });
  it('chooses above a visible lower selection, below a visible upper selection', () => {
    const lower = assertInside(editor, note, view, [rect(700, 817, 930, 840)]);
    expect(lower.top + lower.height).toBeLessThan(817);
    const upper = assertInside(editor, note, view, [rect(700, 574, 930, 596)]);
    expect(upper.top).toBeGreaterThan(596);
  });
  it('anchors a partial selection intersecting the top edge to the visible editor', () => {
    assertInside(editor, note, view, [rect(650, 550, 1300, 580), rect(650, 585, 800, 607)]);
  });
  it('wraps toolbar in a compact window rather than escaping its side', () => {
    const compact = rect(850, 180, 1230, 660), body = rect(870, 320, 1210, 580);
    const g = assertInside(body, compact, view, [rect(875, 440, 1195, 460)]);
    expect(g.width).toBe(324); expect(g.height).toBe(68);
  });
  it('respects offset visual viewport after mobile keyboard and zoom', () => {
    const mobile = rect(0, 0, 390, 844), visible = rect(16, 190, 350, 590), body = rect(16, 214, 374, 760);
    assertInside(body, mobile, visible, [rect(18, 180, 370, 800)]);
  });
  it('returns null when editor is collapsed or too narrow, or viewport has no intersection', () => {
    expect(computeSelectionToolbarGeometry(rect(648, 565, 1339, 580), note, view, [rect(650, 566, 1300, 580)])).toBeNull();
    expect(computeSelectionToolbarGeometry(rect(648, 565, 760, 863), note, view, [rect(650, 566, 750, 580)])).toBeNull();
    expect(computeSelectionToolbarGeometry(editor, note, rect(0, 0, 500, 300), [editor])).toBeNull();
  });
  it('bounds menu even when there is very little room, without a false 140px minimum', () => {
    const short = rect(650, 550, 1300, 640);
    const g = assertInside(short, note, view, [short]);
    expect(g.maxMenuHeight).toBeLessThan(40);
  });
  it('keeps toolbar and popover inside all 100 varied scrolling/selection rectangles', () => {
    for(let i=0;i<100;i++) {
      const width = 230 + (i * 13 % 380), height = 140 + (i * 19 % 340);
      const body = rect(80, 100, 80 + width, 100 + height);
      assertInside(body, rect(70,80,900,800), rect(0,0,1000,800), [rect(70, 20+i, 190+width, 600+i)]);
    }
  });
});
