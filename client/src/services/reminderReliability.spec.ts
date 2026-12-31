import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  notes: { notes: [] as any[], loading: false, loadNotes: vi.fn(async () => {}) },
  po: { orders: [] as any[], initialized: true, loadOrders: vi.fn(async () => {}) },
  security: { isLocked: false },
  getAllNotes: vi.fn(async (): Promise<any[]> => []),
  saveNote: vi.fn(async () => ({})),
  getAllPOs: vi.fn(async (): Promise<any[]> => []),
  updatePO: vi.fn(async () => ({})),
  settings: { enabled: true, notifyOnDeliveryDay: true, notifyDMinus1: false, notifyOverdueDigest: true, notifyHour: 0, notifyMinute: 0 },
  toast: vi.fn(),
}));

vi.mock('@/stores/note-store', () => ({ useNoteStore: { getState: () => mocks.notes } }));
vi.mock('@/stores/po-store', () => ({ usePOStore: { getState: () => mocks.po } }));
vi.mock('@/stores/security-store', () => ({ useSecurityStore: { getState: () => mocks.security } }));
vi.mock('./noteService', () => ({ noteService: { getAllNotes: mocks.getAllNotes, saveNote: mocks.saveNote } }));
vi.mock('./poService', () => ({ poService: { getAllPOs: mocks.getAllPOs, updatePO: mocks.updatePO }, getPOReminderSettings: () => mocks.settings }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(mocks.toast, { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }) }));

import { ReminderService } from './reminderService';

describe('reminder reliability across stale tabs and storage errors', () => {
  let service: ReminderService;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-12-31T10:00:00Z'));
    vi.clearAllMocks();
    mocks.notes.notes = []; mocks.notes.loading = false;
    mocks.po.orders = []; mocks.po.initialized = true;
    mocks.security.isLocked = false;
    mocks.getAllNotes.mockResolvedValue([]);
    mocks.getAllPOs.mockResolvedValue([]);
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, value), removeItem: (key: string) => map.delete(key) });
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, _opts: unknown, callback: (lock: unknown) => Promise<unknown>) => callback({}) } });
    vi.stubGlobal('window', new EventTarget());
    service = new ReminderService();
  });
  afterEach(() => { service.stopMonitoring(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('rechecks persistent data on startup and after one minute even with empty cached stores', async () => {
    const fire = vi.spyOn(service, 'fireNoteReminder').mockResolvedValue(undefined);
    await service.checkDueReminders();
    expect(mocks.getAllNotes).toHaveBeenCalledTimes(1);
    expect(mocks.getAllPOs).toHaveBeenCalledTimes(1);
    await service.checkDueReminders();
    expect(mocks.getAllNotes).toHaveBeenCalledTimes(1);
    const note = { id: 'cross-tab-note', reminderAt: '2026-12-31T09:59:00Z', reminderCompleted: false };
    mocks.getAllNotes.mockResolvedValue([note]);
    vi.setSystemTime(new Date('2026-12-31T10:01:00Z'));
    await service.checkDueReminders();
    expect(fire).toHaveBeenCalledWith(note, false);
    expect(mocks.getAllPOs).toHaveBeenCalledTimes(2);
  });

  it('does not persist checklist completion if shield locks during pending IndexedDB read', async () => {
    let finish!: (notes: any[]) => void;
    mocks.getAllNotes.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const pending = service.checkDueReminders();
    mocks.security.isLocked = true;
    finish([{ id: 'locked', taskReminders: [{ reminderAt: '2026-12-31T09:00:00Z', reminderCompleted: false }] }]);
    await pending;
    expect(mocks.saveNote).not.toHaveBeenCalled();
    expect(mocks.getAllPOs).not.toHaveBeenCalled();
  });

  it('never re-executes an already-started Web Locks callback after it throws', async () => {
    const callback = vi.fn(async () => { throw new Error('write failed after work started'); });
    await expect((service as any).withCrossTabLock(callback)).rejects.toThrow('write failed');
    expect(callback).toHaveBeenCalledOnce();
  });

  it('does not deduplicate a due reminder whose completion failed to commit', async () => {
    const note = { id: 'note-retry', reminderAt: '2026-12-31T09:00:00Z', content: '', reminderNotifyDesktop: false, reminderNotifyEmail: false } as any;
    mocks.saveNote.mockRejectedValueOnce(new Error('quota'));
    await expect(service.fireNoteReminder(note)).rejects.toThrow('quota');
    // Reject the second save too: no notification or audio path runs in this test.
    mocks.saveNote.mockRejectedValueOnce(new Error('quota again'));
    await expect(service.fireNoteReminder(note)).rejects.toThrow('quota again');
    expect(mocks.saveNote).toHaveBeenCalledTimes(2);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
