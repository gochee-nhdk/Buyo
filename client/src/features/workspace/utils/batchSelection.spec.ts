import { describe, expect, it } from 'vitest';
import { computeBatchToolbarRegion, formatBatchCount, isCurrentBatchDelete, pickVisibleSelection, snapshotBatchDelete } from './batchSelection';

describe('workspace batch toolbar safety and geometry', () => {
  it('anchors in the center region of the workspace instead of the entire viewport', () => {
    expect(computeBatchToolbarRegion(1280, 900, { left: 240, right: 1280 }, null)).toEqual({ left: 240, right: 0, bottom: 0, width: 1040 });
    expect(computeBatchToolbarRegion(320, 700, { left: 0, right: 320 }, null)).toEqual({ left: 0, right: 0, bottom: 0, width: 320 });
  });
  it('clamps to the visible viewport, including mobile keyboard and pinch zoom', () => {
    expect(computeBatchToolbarRegion(1200, 900, { left: 240, right: 1200 }, { offsetLeft: 300, offsetTop: 100, width: 600, height: 500 })).toEqual({ left: 300, right: 300, bottom: 300, width: 600 });
    expect(computeBatchToolbarRegion(375, 812, null, { offsetLeft: 0, offsetTop: 0, width: 375, height: 480 })).toEqual({ left: 0, right: 0, bottom: 332, width: 375 });
    expect(computeBatchToolbarRegion(375, 812, { left: -200, right: -100 }, null)).toEqual({ left: 0, right: 0, bottom: 0, width: 375 });
  });
  it('bounds the displayed count without mutating the exact selection count', () => {
    expect([1, 9, 10, 99, 100, 9999, 10000].map(formatBatchCount)).toEqual(['1', '9', '10', '99', '100', '9999', '9999+']);
  });
  it('uses only selected rows still present in the current visible dataset', () => {
    const selected = new Set(['existing', 'hidden', 'deleted']);
    const visible = pickVisibleSelection(selected, [{ id: 'existing' }, { id: 'not-selected' }]);
    expect([...visible]).toEqual(['existing']);
    expect([...selected]).toEqual(['existing', 'hidden', 'deleted']);
  });
  it('takes a stable copy of the exact confirmation set, not a live mutable Set', () => {
    const selected = new Set(['a', 'b']);
    const target = snapshotBatchDelete('links', selected);
    selected.delete('b'); selected.add('c');
    expect(target).toEqual({ tab: 'links', ids: ['a', 'b'] });
    expect(isCurrentBatchDelete(target, 'links', selected, true)).toBe(false);
    expect(isCurrentBatchDelete(target, 'links', new Set(['b', 'a']), true)).toBe(true);
  });
  it('rejects a stale confirmation on tab/route/filter change, even with identical counts', () => {
    const target = snapshotBatchDelete('links', new Set(['a', 'b']));
    expect(isCurrentBatchDelete(target, 'stores', new Set(['a', 'b']), true)).toBe(false);
    expect(isCurrentBatchDelete(target, 'links', new Set(['a', 'b']), false)).toBe(false);
    expect(isCurrentBatchDelete(target, 'links', new Set(['a']), true)).toBe(false);
    expect(isCurrentBatchDelete(target, 'links', new Set(['a', 'c']), true)).toBe(false);
    expect(isCurrentBatchDelete(snapshotBatchDelete('links', new Set()), 'links', new Set(), true)).toBe(false);
  });
});
