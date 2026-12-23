import React, { useMemo, useState, useCallback } from 'react';
import {
  SFChecklist,
  SFBell,
  SFChevronDown,
  SFSparkles,
  SFPlus,
  SFCheckmark,
  SFArrowRight,
} from 'sf-symbols-lib';
import { useNoteStore } from '@/stores/note-store';
import { noteService } from '@/services/noteService';
import toast from 'react-hot-toast';

const COLLAPSE_STORAGE_KEY = 'fm_today_strip_collapsed';
const PENDING_TODO_LINE_REGEX = /^(?:[-*•]\s*)?\[\s*\][ \t]*(.+)$/;
const COMPLETED_TODO_LINE_REGEX = /^(?:[-*•]\s*)?\[x\]/i;

export interface PendingTodoItem {
  noteId: string;
  lineIndex: number;
  text: string;
}

interface TaskReminderLike {
  lineIndex?: number;
  taskText?: string;
  reminderAt?: string;
  reminderCompleted?: boolean;
}

interface ChecklistLikeNote<TReminder extends TaskReminderLike = TaskReminderLike> {
  checklistContent?: string;
  content?: string;
  taskReminders?: TReminder[];
}

export function getNormalizedChecklistLines(note: Pick<ChecklistLikeNote, 'checklistContent' | 'content'>): string[] {
  const rawSource =
    note.checklistContent && note.checklistContent.trim().length > 0
      ? note.checklistContent
      : (note.content || '').replace(/<[^>]+>/g, '\n');
  return rawSource.split(/\r?\n/);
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

  // Fallback: locate the first matching pending line by exact text if indices shifted
  if (targetIdx === -1) {
    targetIdx = lines.findIndex((line) => {
      const m = line.trim().match(PENDING_TODO_LINE_REGEX);
      return Boolean(m && m[1].trim() === normalizedTarget);
    });
  }

  // Secondary fallback: if directLine is still any unchecked checkbox line, complete it
  if (targetIdx === -1 && directLine !== undefined && PENDING_TODO_LINE_REGEX.test(directLine.trim())) {
    targetIdx = item.lineIndex;
  }

  if (targetIdx === -1) return null;

  lines[targetIdx] = lines[targetIdx].replace(/\[\s*\]/, '[x]');

  const updatedReminders = Array.isArray(note.taskReminders)
    ? note.taskReminders.map((tr) =>
        tr.lineIndex === targetIdx || (tr.taskText && tr.taskText.trim() === normalizedTarget)
          ? { ...tr, reminderCompleted: true }
          : tr
      )
    : note.taskReminders;

  return {
    checklistContent: lines.join('\n'),
    ...(updatedReminders !== undefined ? { taskReminders: updatedReminders } : {}),
  };
}

export const TodayFocusStrip: React.FC = React.memo(
  () => {
    const notes = useNoteStore((state) => state.notes);
    const openNote = useNoteStore((state) => state.openNote);
    const toggleNote = useNoteStore((state) => state.toggleNote);
    const loadNotes = useNoteStore((state) => state.loadNotes);
    const updateNote = useNoteStore((state) => state.updateNote);

    const [quickTaskText, setQuickTaskText] = useState('');
    const [collapsed, setCollapsed] = useState<boolean>(() => {
      try {
        return localStorage.getItem(COLLAPSE_STORAGE_KEY) === 'true';
      } catch {
        return false;
      }
    });

    const handleToggleCollapse = useCallback(() => {
      setCollapsed((prev) => {
        const next = !prev;
        try {
          localStorage.setItem(COLLAPSE_STORAGE_KEY, String(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
    }, []);

    const summary = useMemo(() => {
      let pendingTasks = 0;
      let completedTasks = 0;
      let dueReminders = 0;
      let firstTodoNoteId: string | null = null;
      let firstReminderNoteId: string | null = null;
      const topPending: PendingTodoItem[] = [];

      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);
      const endOfTodayMs = endOfToday.getTime();

      for (const note of notes) {
        if (note.noteType === 'checklist') {
          if (!firstTodoNoteId) firstTodoNoteId = note.id;
          const lines = getNormalizedChecklistLines(note);
          lines.forEach((line, lineIndex) => {
            const trimmed = line.trim();
            const pendingMatch = trimmed.match(PENDING_TODO_LINE_REGEX);
            if (pendingMatch) {
              pendingTasks += 1;
              if (topPending.length < 3) {
                topPending.push({
                  noteId: note.id,
                  lineIndex,
                  text: pendingMatch[1].trim(),
                });
              }
            } else if (COMPLETED_TODO_LINE_REGEX.test(trimmed)) {
              completedTasks += 1;
            }
          });
          if (Array.isArray(note.taskReminders)) {
            for (const tr of note.taskReminders) {
              if (!tr.reminderCompleted && tr.reminderAt && new Date(tr.reminderAt).getTime() <= endOfTodayMs) {
                dueReminders += 1;
                if (!firstReminderNoteId) firstReminderNoteId = note.id;
              }
            }
          }
        }
        if (note.reminderAt && !note.reminderCompleted) {
          if (new Date(note.reminderAt).getTime() <= endOfTodayMs) {
            dueReminders += 1;
            if (!firstReminderNoteId) firstReminderNoteId = note.id;
          }
        }
      }

      return {
        pendingTasks,
        completedTasks,
        dueReminders,
        firstTodoNoteId,
        firstReminderNoteId,
        topPending,
      };
    }, [notes]);

    const handleQuickAddTodo = useCallback(
      async (e: React.FormEvent) => {
        e.preventDefault();
        const text = quickTaskText.trim();
        if (!text) return;

        try {
          const checklistNote = notes.find((n) => n.noteType === 'checklist');
          if (checklistNote) {
            const existing = (checklistNote.checklistContent || checklistNote.content || '').trim();
            const nextChecklist = existing ? `- [ ] ${text}\n${existing}` : `- [ ] ${text}`;
            await updateNote(checklistNote.id, { checklistContent: nextChecklist });
          } else {
            await noteService.saveNote({
              title: 'Việc hôm nay',
              content: '<p><br></p>',
              checklistContent: `- [ ] ${text}`,
              noteType: 'checklist',
              color: 'blue',
              pinned: false,
              images: [],
            });
            await loadNotes();
          }
          setQuickTaskText('');
          if (collapsed) setCollapsed(false);
        } catch {
          toast.error('Không thể thêm việc lúc này.');
        }
      },
      [quickTaskText, notes, updateNote, loadNotes, collapsed]
    );

    const [completingKeys, setCompletingKeys] = useState<Record<string, boolean>>({});

    const handleCompleteInlineTodo = useCallback(
      async (item: PendingTodoItem) => {
        const key = `${item.noteId}-${item.lineIndex}`;
        if (completingKeys[key]) return;
        const target = notes.find((n) => n.id === item.noteId);
        if (!target) return;

        const nextUpdate = completeChecklistTodoInNote(target, item);
        if (!nextUpdate) {
          toast.error('Không tìm thấy dòng công việc để cập nhật.');
          return;
        }

        setCompletingKeys((prev) => ({ ...prev, [key]: true }));
        try {
          await updateNote(target.id, nextUpdate);
        } catch {
          toast.error('Không thể đánh dấu hoàn thành lúc này.');
        } finally {
          setCompletingKeys((prev) => {
            if (!prev[key]) return prev;
            const copy = { ...prev };
            delete copy[key];
            return copy;
          });
        }
      },
      [completingKeys, notes, updateNote]
    );

    const handleOpenTodos = useCallback(() => {
      if (summary.firstTodoNoteId) {
        openNote(summary.firstTodoNoteId);
      } else {
        toggleNote();
      }
    }, [summary.firstTodoNoteId, openNote, toggleNote]);

    const handleOpenReminders = useCallback(() => {
      if (summary.firstReminderNoteId) {
        openNote(summary.firstReminderNoteId);
      } else {
        toggleNote();
      }
    }, [summary.firstReminderNoteId, openNote, toggleNote]);

    const todayLabel = useMemo(() => {
      return new Date().toLocaleDateString('vi-VN', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
      });
    }, []);

    return (
      <section
        aria-label="Tổng quan và thêm nhanh việc hôm nay"
        className="glass-material rounded-[20px] px-3.5 py-2.5 sm:px-4 shadow-xs transition-[background-color,border-color] duration-hover ease-spring"
      >
        {/* Single Compact Header + Inline Quick-Add To-do Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="w-6 h-6 rounded-full bg-[#0071e3]/12 dark:bg-[#0A84FF]/22 text-[#0066cc] dark:text-[#70D7FF] flex items-center justify-center shrink-0">
              <SFSparkles size={12.5} />
            </span>
            <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white tracking-tight">
              Việc hôm nay
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.08] text-[#6e6e73] dark:text-[#c7c7cc]">
              {todayLabel}
            </span>

            {/* Compact Live Status Pills */}
            <button
              type="button"
              onClick={handleOpenTodos}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#0071e3]/10 dark:bg-[#0A84FF]/22 border border-transparent dark:border-[#64D2FF]/25 text-[#0066cc] dark:text-[#70D7FF] hover:bg-[#0071e3]/18 dark:hover:bg-[#0A84FF]/30 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
              title="Mở danh sách To-do trong Ghi chú nhanh"
            >
              <SFChecklist size={11.5} />
              <span className="tabular-nums font-semibold">{summary.pendingTasks}</span>
              <span>việc</span>
            </button>

            {summary.dueReminders > 0 && (
              <button
                type="button"
                onClick={handleOpenReminders}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-amber-500/14 text-amber-700 dark:text-amber-300 hover:bg-amber-500/22 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                title="Mở nhắc nhở đến hạn hôm nay"
              >
                <SFBell size={11} className="text-amber-500" />
                <span className="tabular-nums">{summary.dueReminders}</span>
                <span>nhắc nhở</span>
              </button>
            )}
          </div>

          {/* Inline Quick Add To-do + Collapse Toggle */}
          <div className="flex items-center gap-1.5 w-full md:w-auto">
            <form
              onSubmit={handleQuickAddTodo}
              className="flex items-center flex-1 md:w-64 lg:w-72 h-9 rounded-full bg-white/85 dark:bg-white/[0.06] border border-black/[0.09] dark:border-white/[0.12] pl-3.5 pr-1 gap-1.5 shadow-[inset_0_1px_1px_rgba(0,0,0,0.02)] focus-within:bg-white dark:focus-within:bg-[#1e1e26] focus-within:border-[#0071e3] dark:focus-within:border-[#2997ff] focus-within:ring-[3px] focus-within:ring-[#0071e3]/15 dark:focus-within:ring-[#2997ff]/20 transition-[background-color,border-color] duration-180 ease-spring"
            >
              <input
                type="text"
                value={quickTaskText}
                onChange={(e) => setQuickTaskText(e.target.value)}
                placeholder="Thêm nhanh việc cần làm... (Enter)"
                aria-label="Thêm nhanh việc cần làm"
                className="flex-1 min-w-0 bg-transparent border-0 !outline-none focus:!outline-none focus-visible:!outline-none focus:ring-0 p-0 text-[16px] sm:text-[12.5px] leading-none text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b] dark:placeholder:text-[#98989f]"
              />
              <button
                type="submit"
                disabled={!quickTaskText.trim()}
                className="w-7 h-7 rounded-full shrink-0 bg-[#0071e3] hover:bg-[#0066cc] disabled:bg-black/[0.07] dark:disabled:bg-white/[0.09] text-white disabled:text-[#86868b] flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer disabled:cursor-default touch-manipulation"
                title="Thêm vào To-do"
                aria-label="Thêm việc"
              >
                <SFPlus size={12.5} />
              </button>
            </form>

            {summary.topPending.length > 0 && (
              <button
                type="button"
                onClick={handleToggleCollapse}
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Hiện danh sách việc chưa xong' : 'Thu gọn danh sách việc'}
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/10 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring cursor-pointer shrink-0 touch-manipulation"
                title={collapsed ? 'Hiện việc chưa xong' : 'Thu gọn'}
              >
                <SFChevronDown
                  size={12.5}
                  className={`transition-transform duration-200 ease-spring ${collapsed ? '-rotate-90' : 'rotate-0'}`}
                />
              </button>
            )}
          </div>
        </div>

        {/* Smooth Expandable Live Pending Tasks (only rendered when tasks exist) */}
        {summary.topPending.length > 0 && (
          <div
            className={`grid transition-[grid-template-rows,opacity,margin] duration-modal ease-spring ${
              collapsed ? 'grid-rows-[0fr] opacity-0 mt-0' : 'grid-rows-[1fr] opacity-100 mt-2.5'
            }`}
          >
            <div className="overflow-hidden">
              <div className="pt-2.5 border-t border-black/[0.05] dark:border-white/[0.07] flex items-center gap-2 flex-wrap">
                {summary.topPending.map((task) => (
                  <button
                    key={`${task.noteId}-${task.lineIndex}`}
                    type="button"
                    onClick={() => handleCompleteInlineTodo(task)}
                    className="group/task inline-flex items-center gap-2 h-8 max-w-full pl-2 pr-3.5 rounded-full text-[12.5px] font-medium leading-none bg-black/[0.045] dark:bg-white/[0.08] hover:bg-emerald-500/12 dark:hover:bg-emerald-500/18 text-[#1d1d1f] dark:text-[#f5f5f7] active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer touch-manipulation"
                    title="Bấm để đánh dấu hoàn thành ngay"
                  >
                    <span className="w-[18px] h-[18px] rounded-full border-[1.5px] border-black/22 dark:border-white/28 group-hover/task:border-emerald-500 group-hover/task:bg-emerald-500 text-transparent group-hover/task:text-white flex items-center justify-center transition-colors duration-150 shrink-0">
                      <SFCheckmark size={10} />
                    </span>
                    <span className="truncate max-w-[220px] sm:max-w-[260px]">{task.text}</span>
                  </button>
                ))}
                {summary.pendingTasks > summary.topPending.length && (
                  <button
                    type="button"
                    onClick={handleOpenTodos}
                    className="inline-flex items-center gap-1 h-8 px-3 rounded-full text-[12px] font-semibold leading-none text-[#0066cc] dark:text-[#2997ff] bg-[#0071e3]/10 dark:bg-[#2997ff]/14 hover:bg-[#0071e3]/16 dark:hover:bg-[#2997ff]/22 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                  >
                    <span>+{summary.pendingTasks - summary.topPending.length} việc khác</span>
                    <SFArrowRight size={10.5} />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }
);

TodayFocusStrip.displayName = 'TodayFocusStrip';
