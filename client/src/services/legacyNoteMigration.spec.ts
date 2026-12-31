import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuickNoteItem } from '@/types/workspace';

const state = vi.hoisted(() => ({ rows: [] as QuickNoteItem[], fail: false }));
vi.mock('./storage/indexedDb', () => ({
  STORES: { NOTES: 'notes' },
  idbGetAll: async () => structuredClone(state.rows),
  idbReplaceAllStoresAtomic: async (next: Record<string, QuickNoteItem[]>) => {
    if (state.fail) throw new DOMException('Quota reached', 'QuotaExceededError');
    state.rows = structuredClone(next.notes);
  },
  notifyCrossTabStorageChange: vi.fn(),
}));
vi.mock('./noteService', () => ({ noteService: { saveLocalStorageNotesDirect: vi.fn() } }));
vi.mock('./autoBackupManager', () => ({ autoBackupManager: { scheduleSync: vi.fn() } }));
import { migrateLegacyMixedNotes, planLegacyNoteMigration } from './legacyNoteMigration';

const now = '2026-12-31T11:50:00Z';
const make = (id: string, fields: Partial<QuickNoteItem> = {}): QuickNoteItem => ({
  id, title: 'Original title', content: '', checklistContent: '', noteType: 'note', color: 'amber',
  pinned: false, tags: [], images: [], createdAt: now, updatedAt: now, ...fields,
});
describe('Non-destructive legacy Note migration', () => {
  beforeEach(() => { state.rows = []; state.fail = false; });
  it('splits text and tasks without flattening formatting, preserving reminders and original identity', () => {
    const reminder = { id:'task-1', taskText:'Pending', reminderAt:now };
    const src = make('a', { content: '<p><strong>Tiếng Việt</strong></p>', checklistContent: '- [x] Done\n- [ ] Pending\n<unsafe>', taskReminders:[reminder] });
    const plan = planLegacyNoteMigration([src], now);
    expect(plan.changed).toBe(1);
    const [text, todo] = plan.next;
    expect(text.id).toBe('a');
    expect(text.content).toContain('<strong>Tiếng Việt</strong>');
    expect(text.content).toContain('&lt;unsafe&gt;');
    expect(todo.checklistContent).toBe('- [x] Done\n- [ ] Pending');
    expect(todo.id).toBe('a__buyo_legacy_todo');
    expect(todo.taskReminders).toEqual([reminder]);
    expect(text.taskReminders).toEqual([]);
    expect(planLegacyNoteMigration(plan.next, now).changed).toBe(0);
  });
  it('preserves rich content of legacy to-do and protects locked legacy notes', () => {
    const legacy = make('b', { noteType:'checklist', content:'<p><em>Rich</em></p>', checklistContent:'- [x] Completed' });
    const locked = make('c', { noteType:'checklist', isLocked:true, password:'sealed', content:'<p>Protected</p>' });
    const plan = planLegacyNoteMigration([legacy, locked], now);
    expect(plan.changed).toBe(1);
    expect(plan.next[0].checklistContent).toBe('- [x] Completed');
    expect(plan.next[1].content).toContain('<em>Rich</em>');
    expect(plan.next[2]).toEqual(locked);
  });
  it('retains completed blank tasks and does not overwrite a generated identity', () => {
    const blank = make('blank', { checklistContent:'- [x] ' });
    expect(planLegacyNoteMigration([blank], now).next[0].noteType).toBe('checklist');
    const src = make('a', { content:'<p>Text</p>', checklistContent:'- [x] Task' });
    const collision = make('a__buyo_legacy_todo');
    expect(planLegacyNoteMigration([src, collision], now).next).toEqual([src, collision]);
  });
  it('leaves both compartments untouched if the atomic persistence fails and retries once safely', async () => {
    const src = make('a', { noteType:'checklist', content:'<p>Other content</p>', checklistContent:'- [x] Task' });
    state.rows = [src];
    state.fail = true;
    await expect(migrateLegacyMixedNotes()).rejects.toThrow('Quota reached');
    expect(state.rows).toEqual([src]);
    state.fail = false;
    expect(await migrateLegacyMixedNotes()).toBe(1);
    expect(state.rows).toHaveLength(2);
    expect(await migrateLegacyMixedNotes()).toBe(0);
  });
});
