import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseOrderRecord } from '@/types/po';
const mocks = vi.hoisted(() => ({
  events: [] as string[],
  put: vi.fn(async (_name: string, row: unknown) => { mocks.events.push('commit'); return row; }),
  notify: vi.fn((domains: string[]) => { mocks.events.push('notify:' + domains.join(',')); }),
}));
vi.mock('./storage/indexedDb', async (importOriginal) => ({
  ...await importOriginal<typeof import('./storage/indexedDb')>(),
  idbPut: mocks.put,
  idbGetAll: vi.fn(async () => []),
  notifyCrossTabStorageChange: mocks.notify,
  withExclusiveStorageLock: async (_: string, task: () => Promise<unknown>) => task(),
}));
vi.mock('./autoBackupManager', () => ({ autoBackupManager: { scheduleSync: vi.fn() } }));
import { poService } from './poService';
describe('PO commit invalidation', () => {
  beforeEach(() => { mocks.events.length = 0; vi.clearAllMocks(); });
  const record = { id: 'qa-po', poNumber: 'PO-12345', updatedAt: '2026-12-31' } as PurchaseOrderRecord;
  it('only publishes after a successful persistent write', async () => {
    await poService.savePO(record);
    expect(mocks.events).toEqual(['commit', 'notify:po']);
    expect(mocks.notify).toHaveBeenCalledWith(['po']);
  });
  it('does not publish if commit fails', async () => {
    mocks.put.mockRejectedValueOnce(new Error('quota refused'));
    await expect(poService.savePO(record)).rejects.toThrow('quota refused');
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
