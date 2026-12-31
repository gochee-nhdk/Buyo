import type { QuickNoteItem } from '@/types/workspace';
import { htmlToPlainText } from '@/lib/htmlText';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import { STORES, idbGetAll, idbReplaceAllStoresAtomic, notifyCrossTabStorageChange } from './storage/indexedDb';
import { noteService } from './noteService';
import { autoBackupManager } from './autoBackupManager';

const TASK_LINE = /^(?:-\s*)?\[([ xX])\]/;
const escapeLine = (line: string) => line
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const split = (raw: string) => {
  const tasks: string[] = [], loose: string[] = [];
  for (const line of raw.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    if (TASK_LINE.test(line.trimStart())) tasks.push(line.trimStart());
    else loose.push(line);
  }
  return { tasks, loose };
};
const meaningfulHtml = (html: string) => Boolean(
  htmlToPlainText(html, { blockSeparator: '\n', stripAttachments: false }).trim() ||
  /<(?:img|video|audio|table|hr|iframe|object|svg)\b|data-file-id\s*=/i.test(html)
);
const appendLoose = (html: string, loose: string[]) => {
  if (!loose.length) return html;
  const escaped = loose.map(l => escapeLine(l)).join('\n');
  return `${meaningfulHtml(html) ? html : ''}<pre>${escaped}</pre>`;
};

export interface LegacyNoteMigrationPlan { next: QuickNoteItem[]; changed: number; }

/**
 * Normalize only legacy unprotected mixed notes. Never discard rich HTML,
 * attachment identities, non-checkbox text or task reminders. A source with
 * ambiguous pre-existing generated IDs is left untouched rather than duplicated.
 */
export function planLegacyNoteMigration(source: QuickNoteItem[], now: string): LegacyNoteMigrationPlan {
  const existingIds = new Set(source.map(n => n.id));
  const next: QuickNoteItem[] = [];
  let changed = 0;
  for (const note of source) {
    if (note.isLocked || note.password) { next.push(note); continue; }
    const html = note.content || '';
    const checklist = note.checklistContent || '';
    const { tasks, loose } = split(checklist);
    const hasMedia = Boolean(note.images?.length);
    const hasBody = meaningfulHtml(html);
    const newTextId = `${note.id}__buyo_legacy_text`;
    const newTodoId = `${note.id}__buyo_legacy_todo`;
    const title = note.title || 'Ghi chú';

    if (note.noteType === 'checklist') {
      if (!hasBody && !hasMedia && loose.length === 0) { next.push(note); continue; }
      if (existingIds.has(newTextId)) { next.push(note); continue; }
      // Preserve original rich HTML verbatim in the separate text note. Any
      // checkboxes embedded in the old HTML are also copied to the task list
      // when missing; the preserved HTML is never flattened to plain text.
      const htmlTasks = split(htmlToPlainText(html, { blockSeparator: '\n', stripAttachments: true })).tasks;
      const todoLines = [...tasks, ...htmlTasks.filter(line => !tasks.includes(line))];
      next.push(
        { ...note, content: '<p><br></p>', images: [], checklistContent: todoLines.join('\n') || '- [ ] ', updatedAt: now },
        { id: newTextId, title: `${title} (Ghi chú)`, content: sanitizeNoteHTML(appendLoose(html, loose)), checklistContent: '', noteType: 'note',
          images: note.images ?? [], tags: note.tags ?? [], pinned: note.pinned, color: 'amber', backgroundStyle: note.backgroundStyle,
          createdAt: now, updatedAt: now }
      );
      changed++;
      continue;
    }

    if (!checklist.trim() || (note.taskReminders?.length && tasks.length === 0)) { next.push(note); continue; }
    const meaningfulTasks = tasks.length > 0 && !(tasks.length === 1 && tasks[0].trim() === '- [ ]' && !note.taskReminders?.length);
    if (meaningfulTasks) {
      if (!hasBody && !hasMedia && loose.length === 0) {
        // No separate text document to preserve. Keep the original identity,
        // note-level reminder and task reminder associations.
        next.push({ ...note, noteType: 'checklist', content: '<p><br></p>', checklistContent: tasks.join('\n'), images: [], updatedAt: now });
      } else {
        if (existingIds.has(newTodoId)) { next.push(note); continue; }
        next.push(
          { ...note, content: sanitizeNoteHTML(appendLoose(html, loose)), noteType: 'note', checklistContent: '', taskReminders: [], updatedAt: now },
          { id: newTodoId, title: `${title} (To-do)`, content: '<p><br></p>', checklistContent: tasks.join('\n'), noteType: 'checklist',
            taskReminders: note.taskReminders ?? [], images: [], tags: note.tags ?? [], pinned: note.pinned, color: 'blue',
            createdAt: now, updatedAt: now }
        );
      }
      changed++;
    } else if (loose.length > 0) {
      next.push({ ...note, content: sanitizeNoteHTML(appendLoose(html, loose)), checklistContent: '', updatedAt: now });
      changed++;
    } else {
      // Blank task placeholders in a text note do not represent content.
      next.push({ ...note, checklistContent: '', updatedAt: now });
      changed++;
    }
  }
  return { next, changed };
}

/** Read the authoritative raw store and commit the complete delta together.
 * A quota failure, other-tab edit, or conflicting ID leaves every source
 * record exactly as it was. Do not use the lossy encrypted cache for migration.
 */
export async function migrateLegacyMixedNotes(): Promise<number> {
  const original = await idbGetAll<QuickNoteItem>(STORES.NOTES);
  const plan = planLegacyNoteMigration(original, new Date().toISOString());
  if (!plan.changed) return 0;
  await idbReplaceAllStoresAtomic({ [STORES.NOTES]: plan.next }, { [STORES.NOTES]: original });
  // The primary write is already durable. Cache refresh is secondary and
  // reads the latest store instead of publishing a potentially stale snapshot.
  try { noteService.saveLocalStorageNotesDirect(await idbGetAll<QuickNoteItem>(STORES.NOTES)); } catch { /* cache is non-authoritative */ }
  autoBackupManager.scheduleSync();
  notifyCrossTabStorageChange(['notes']);
  return plan.changed;
}
