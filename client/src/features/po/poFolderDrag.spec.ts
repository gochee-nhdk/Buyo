import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  PO_DRAG_IDS_MIME,
  PO_DRAG_MIME,
  PO_DRAG_TEXT_PREFIX,
  extractDraggedPOIds,
  serializeDraggedPOIds,
} from './POFolderBar';
import { usePOStore } from '@/stores/po-store';
import { poService } from '@/services/poService';
import type { PurchaseOrderRecord } from '@/types/po';

function makeFakeDataTransfer(map: Record<string, string>): Pick<DataTransfer, 'getData'> {
  return {
    getData: (type: string) => map[type] ?? '',
  };
}

function makeOrder(id: string, folderId: string | null): PurchaseOrderRecord {
  return {
    id,
    poNumber: `PO-${id}`,
    documentDate: '2026-12-20',
    deliveryDate: '2026-12-28',
    vendorCode: 'NCC01',
    vendorName: 'Nha cung cap mau',
    branchCode: 'FM01',
    branchAddress: 'Quan 1',
    items: [],
    subtotal: 100000,
    totalDiscount: 0,
    totalVat: 0,
    grandTotal: 100000,
    status: 'open',
    folderId,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

describe('PO Multi-Drag Payload & Atomic Batch Folder Assignment', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('serializes and deduplicates multi-PO drag IDs cleanly', () => {
    const raw = serializeDraggedPOIds(['po-1', 'po-2', 'po-1', '  po-3  ', '']);
    expect(JSON.parse(raw)).toEqual(['po-1', 'po-2', 'po-3']);
  });

  it('extracts multi-PO IDs from application/x-buyo-po-ids with backward compatibility', () => {
    const multiDt = makeFakeDataTransfer({
      [PO_DRAG_IDS_MIME]: JSON.stringify(['po-10', 'po-11', 'po-10']),
      [PO_DRAG_MIME]: 'po-10',
    });
    expect(extractDraggedPOIds(multiDt)).toEqual(['po-10', 'po-11']);

    const singleLegacyDt = makeFakeDataTransfer({
      [PO_DRAG_MIME]: 'po-legacy-1',
    });
    expect(extractDraggedPOIds(singleLegacyDt)).toEqual(['po-legacy-1']);

    const textFallbackDt = makeFakeDataTransfer({
      'text/plain': `${PO_DRAG_TEXT_PREFIX}po-a,po-b,po-a`,
    });
    expect(extractDraggedPOIds(textFallbackDt)).toEqual(['po-a', 'po-b']);

    const invalidJsonDt = makeFakeDataTransfer({
      [PO_DRAG_IDS_MIME]: '{broken-json',
      [PO_DRAG_MIME]: 'po-fallback',
    });
    expect(extractDraggedPOIds(invalidJsonDt)).toEqual(['po-fallback']);
  });

  it('batchAssignPOsToFolder updates store atomically and supports full undo restoration', async () => {
    const initialOrders = [
      makeOrder('po-1', null),
      makeOrder('po-2', 'folder-old'),
      makeOrder('po-3', 'folder-keep'),
    ];
    usePOStore.setState({ orders: initialOrders });

    const spy = vi
      .spyOn(poService, 'batchAssignPOsToFolder')
      .mockImplementation(async (ids, folderId) => {
        const current = usePOStore.getState().orders;
        return current
          .filter((o) => ids.includes(o.id))
          .map((o) => ({ ...o, folderId }));
      });

    // Move po-1 and po-2 into folder-hamper
    const priorMap = new Map<string, string | null>([
      ['po-1', null],
      ['po-2', 'folder-old'],
    ]);
    await usePOStore.getState().batchAssignPOsToFolder(['po-1', 'po-2'], 'folder-hamper');

    const afterMove = usePOStore.getState().orders;
    expect(afterMove.find((o) => o.id === 'po-1')?.folderId).toBe('folder-hamper');
    expect(afterMove.find((o) => o.id === 'po-2')?.folderId).toBe('folder-hamper');
    expect(afterMove.find((o) => o.id === 'po-3')?.folderId).toBe('folder-keep');

    // Undo grouped by previous folderId
    const groups = new Map<string | null, string[]>();
    for (const [id, prevFolderId] of priorMap.entries()) {
      const list = groups.get(prevFolderId) ?? [];
      list.push(id);
      groups.set(prevFolderId, list);
    }
    await Promise.all(
      Array.from(groups.entries()).map(([prevFolderId, ids]) =>
        usePOStore.getState().batchAssignPOsToFolder(ids, prevFolderId)
      )
    );

    const afterUndo = usePOStore.getState().orders;
    expect(afterUndo.find((o) => o.id === 'po-1')?.folderId).toBeNull();
    expect(afterUndo.find((o) => o.id === 'po-2')?.folderId).toBe('folder-old');
    expect(afterUndo.find((o) => o.id === 'po-3')?.folderId).toBe('folder-keep');
    expect(spy).toHaveBeenCalledTimes(3);
  });
});
