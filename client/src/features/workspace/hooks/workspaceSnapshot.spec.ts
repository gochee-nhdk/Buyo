import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  getLinks: vi.fn(), getAccounts: vi.fn(), getStores: vi.fn(),
}));
vi.mock('@/services/dataService', () => ({ dataService: mocks }));
import { clearWorkspaceDataCache, loadWorkspaceSnapshotForView, prefetchWorkspaceData } from './useWorkspaceData';

beforeEach(() => {
  clearWorkspaceDataCache();
  for (const fn of Object.values(mocks)) fn.mockReset().mockResolvedValue([]);
});
afterEach(() => clearWorkspaceDataCache());

describe('workspace bootstrap avoids duplicated IndexedDB and decrypted-account reads', () => {
  it('coalesces boot prefetch, immediate view mount, and StrictMode effects', async () => {
    await Promise.all([prefetchWorkspaceData(), ...Array.from({ length: 20 }, () => loadWorkspaceSnapshotForView(true))]);
    for (const fn of Object.values(mocks)) expect(fn).toHaveBeenCalledTimes(1);
  });
  it('explicit refresh always reads again', async () => {
    await prefetchWorkspaceData();
    await loadWorkspaceSnapshotForView(false);
    for (const fn of Object.values(mocks)) expect(fn).toHaveBeenCalledTimes(2);
  });
  it('failed initial read does not poison the cache', async () => {
    mocks.getAccounts.mockRejectedValueOnce(new Error('read failed'));
    await expect(prefetchWorkspaceData()).rejects.toThrow('read failed');
    await expect(loadWorkspaceSnapshotForView(true)).resolves.toEqual({ links: [], accounts: [], stores: [] });
    expect(mocks.getAccounts).toHaveBeenCalledTimes(2);
  });
  it('lock invalidates decrypted cached data and stale in-flight results', async () => {
    let finish!: (value: unknown[]) => void;
    mocks.getAccounts.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const stale = prefetchWorkspaceData();
    clearWorkspaceDataCache();
    const fresh = await prefetchWorkspaceData();
    finish([{ id: 'old-record' }]);
    await stale;
    expect(await prefetchWorkspaceData()).toBe(fresh);
    expect(fresh.accounts).toEqual([]);
    expect(mocks.getAccounts).toHaveBeenCalledTimes(2);
  });
});
