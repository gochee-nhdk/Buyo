export const PENDING_TODO_LINE_REGEX = /^(?:[-*•]\s*)?\[\s*\][ \t]*(.+)$/;
export const EMPTY_CHECKBOX_LINE_REGEX = /^(?:[-*•]\s*)?\[\s*\][ \t]*$/;
export const COMPLETED_TODO_LINE_REGEX = /^(?:[-*•]\s*)?\[x\]/i;

export interface PendingTodoItem {
  noteId: string;
  lineIndex: number;
  text: string;
}

export interface TaskReminderLike {
  id?: string;
  lineIndex?: number;
  taskText?: string;
  reminderAt?: string;
  reminderCompleted?: boolean;
}

export interface ChecklistLikeNote<TReminder extends TaskReminderLike = TaskReminderLike> {
  checklistContent?: string;
  content?: string;
  isLocked?: boolean;
  taskReminders?: TReminder[];
}

export function getNormalizedChecklistLines(
  note: Pick<ChecklistLikeNote, 'checklistContent' | 'content' | 'isLocked'>
): string[] {
  if (note.isLocked) return [];
  const rawSource =
    note.checklistContent && note.checklistContent.trim().length > 0
      ? note.checklistContent
      : (note.content || '').replace(/<[^>]+>/g, '\n');
  return rawSource.split(/\r?\n/);
}

/**
 * Pure helper that prepends a new pending checklist item safely without leaking HTML
 * fallback tags and keeps existing taskReminders line indices synchronized.
 */
export function prependChecklistTodoToNote<TReminder extends TaskReminderLike = TaskReminderLike>(
  note: ChecklistLikeNote<TReminder>,
  rawText: string
): { checklistContent: string; taskReminders?: TReminder[] } | null {
  const text = rawText.trim();
  if (!text || note.isLocked) return null;

  const existingLines = getNormalizedChecklistLines(note);
  const hasRealContent = existingLines.some((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !EMPTY_CHECKBOX_LINE_REGEX.test(trimmed);
  });

  if (!hasRealContent) {
    return {
      checklistContent: `- [ ] ${text}`,
      ...(Array.isArray(note.taskReminders) ? { taskReminders: note.taskReminders } : {}),
    };
  }

  const shiftedReminders = Array.isArray(note.taskReminders)
    ? note.taskReminders.map((tr) => {
        if (typeof tr.lineIndex === 'number') {
          const nextLineIndex = tr.lineIndex + 1;
          const nextId = tr.id === `task-${tr.lineIndex}` ? `task-${nextLineIndex}` : tr.id;
          return {
            ...tr,
            ...(nextId !== undefined ? { id: nextId } : {}),
            lineIndex: nextLineIndex,
          };
        }
        const idMatch = typeof tr.id === 'string' ? tr.id.match(/^task-(\d+)$/) : null;
        if (idMatch) {
          return {
            ...tr,
            id: `task-${Number(idMatch[1]) + 1}`,
          };
        }
        return tr;
      })
    : note.taskReminders;

  return {
    checklistContent: [`- [ ] ${text}`, ...existingLines].join('\n'),
    ...(shiftedReminders !== undefined ? { taskReminders: shiftedReminders } : {}),
  };
}

/**
 * Pure helper that toggles a pending checklist item to completed `[x]` reliably,
 * handling HTML-fallback notes, CRLF line endings, shifted indices, and taskReminders sync.
 */
export function completeChecklistTodoInNote<TReminder extends TaskReminderLike = TaskReminderLike>(
  note: ChecklistLikeNote<TReminder>,
  item: Pick<PendingTodoItem, 'lineIndex' | 'text'>
): { checklistContent: string; taskReminders?: TReminder[] } | null {
  const lines = getNormalizedChecklistLines(note);
  const normalizedTarget = item.text.trim();

  let targetIdx = -1;
  const directLine = lines[item.lineIndex];
  if (directLine !== undefined) {
    const directMatch = directLine.trim().match(PENDING_TODO_LINE_REGEX);
    if (directMatch && directMatch[1].trim() === normalizedTarget) {
      targetIdx = item.lineIndex;
    }
  }

  // A stale index may be resolved only to a unique pending row; repeated wording is
  // not enough to identify the intended task after a concurrent edit.
  if (targetIdx === -1) {
    const matches = lines.flatMap((line, index) => {
      const m = line.trim().match(PENDING_TODO_LINE_REGEX);
      return m && m[1].trim() === normalizedTarget ? [index] : [];
    });
    if (matches.length === 1) targetIdx = matches[0];
  }

  // Never complete an unrelated task when a stale row index points at another
  // pending item. Exact text is mandatory if the index moved.
  if (targetIdx === -1) return null;

  lines[targetIdx] = lines[targetIdx].replace(/\[\s*\]/, '[x]');

  const identicalTextCount = lines.filter(line =>
    line.trim().replace(/^(?:[-*•]\s*)?\[(?:x|\s*)\][ \t]*/i, '').trim() === normalizedTarget
  ).length;
  const updatedReminders = Array.isArray(note.taskReminders)
    ? note.taskReminders.map((tr) => {
        const hasIdentity = typeof tr.lineIndex === 'number' || /^task-\d+$/.test(tr.id || '');
        const exactRow = typeof tr.lineIndex === 'number' ? tr.lineIndex === targetIdx : tr.id === `task-${targetIdx}`;
        return exactRow || (!hasIdentity && identicalTextCount === 1 && tr.taskText?.trim() === normalizedTarget)
          ? { ...tr, reminderCompleted: true }
          : tr;
      })
    : note.taskReminders;

  return {
    checklistContent: lines.join('\n'),
    ...(updatedReminders !== undefined ? { taskReminders: updatedReminders } : {}),
  };
}

function fitsInRows(
  widths: number[],
  containerWidth: number,
  gap: number,
  maxRows: number
): boolean {
  let rows = 1;
  let rowWidth = 0;
  for (const rawWidth of widths) {
    const w = Math.min(Math.max(0, rawWidth), containerWidth);
    if (rowWidth === 0) {
      rowWidth = w;
    } else if (rowWidth + gap + w <= containerWidth) {
      rowWidth += gap + w;
    } else {
      rows += 1;
      if (rows > maxRows) return false;
      rowWidth = w;
    }
  }
  return true;
}

/**
 * Computes the maximum number of inline todo pills that fit cleanly inside the
 * available container width (up to `maxRows` rows), reserving space for the
 * "+N việc khác ->" pill only when at least one pending item must be hidden.
 */
export function computeVisibleTodoCount(
  itemWidths: number[],
  totalPendingCount: number,
  containerWidth: number,
  options?: { gap?: number; overflowPillWidth?: number; maxRows?: number }
): number {
  if (itemWidths.length === 0 || totalPendingCount <= 0) return 0;
  const gap = options?.gap ?? 8;
  const overflowPillWidth = options?.overflowPillWidth ?? 124;
  const maxRows = options?.maxRows ?? 2;

  if (containerWidth <= 0) {
    return Math.min(itemWidths.length, 6);
  }

  // If every pending item fits within maxRows, show all of them without any overflow pill.
  if (
    totalPendingCount <= itemWidths.length &&
    fitsInRows(itemWidths, containerWidth, gap, maxRows)
  ) {
    return itemWidths.length;
  }

  // Otherwise, fit as many pills as possible alongside the "+N việc khác ->" pill.
  const maxWithOverflow = Math.min(itemWidths.length, Math.max(0, totalPendingCount - 1));
  for (let count = maxWithOverflow; count >= 1; count -= 1) {
    if (fitsInRows([...itemWidths.slice(0, count), overflowPillWidth], containerWidth, gap, maxRows)) {
      return count;
    }
  }

  return 1;
}
