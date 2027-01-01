import React, { useMemo, useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import {
  SFChecklist,
  SFBell,
  SFChevronDown,
  SFSparkles,
  SFPlus,
  SFCheckmark,
  SFArrowRight,
} from 'sf-symbols-lib';
import { useShallow } from 'zustand/react/shallow';
import { useNoteStore } from '@/stores/note-store';
import { useReducedMotion } from '@/lib/motion';
import { noteService } from '@/services/noteService';
import { SETTINGS_RESTORED_EVENT } from '@/lib/backupConstants';
import toast from 'react-hot-toast';
import {
  COMPLETED_TODO_LINE_REGEX,
  PENDING_TODO_LINE_REGEX,
  completeChecklistTodoInNote,
  computeVisibleTodoCount,
  getNormalizedChecklistLines,
  prependChecklistTodoToNote,
  type PendingTodoItem,
} from './todayFocusHelpers';

export {
  completeChecklistTodoInNote,
  getNormalizedChecklistLines,
  prependChecklistTodoToNote,
  type PendingTodoItem,
};

const COLLAPSE_STORAGE_KEY = 'fm_today_strip_collapsed';
const MAX_INLINE_TODO_CANDIDATES = 24;

type CompletingPhase = 'checking' | 'exiting';

function getTodoItemKey(item: PendingTodoItem, occurrenceIndex = 0): string {
  return `${item.noteId}::${item.text}::${occurrenceIndex}`;
}

export const TodayFocusStrip: React.FC = React.memo(
  () => {
    // Subscribe only to checklist notes & notes with active reminders (skips re-renders on text-note typing)
    const notes = useNoteStore(
      useShallow((state) =>
        state.notes.filter(
          (n) => !n.isLocked && (n.noteType === 'checklist' || (Boolean(n.reminderAt) && !n.reminderCompleted))
        )
      )
    );
    const activeChecklistId = useNoteStore((state) => state.activeChecklistId);
    const openNote = useNoteStore((state) => state.openNote);
    const selectNote = useNoteStore((state) => state.selectNote);
    const loadNotes = useNoteStore((state) => state.loadNotes);
    const updateNote = useNoteStore((state) => state.updateNote);
    const reducedMotion = useReducedMotion();

    const [quickTaskText, setQuickTaskText] = useState('');
    const [completingPhases, setCompletingPhases] = useState<Record<string, CompletingPhase>>({});
    const timersRef = useRef<Map<string, number[]>>(new Map());
    const pendingCompletionRef = useRef<Map<string, PendingTodoItem>>(new Map());
    const todoListContainerRef = useRef<HTMLDivElement | null>(null);
    const todoMeasureRef = useRef<HTMLDivElement | null>(null);
    const [visibleTodoCount, setVisibleTodoCount] = useState<number>(MAX_INLINE_TODO_CANDIDATES);
    const [isTouchOrMobile, setIsTouchOrMobile] = useState<boolean>(() => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
      return window.matchMedia('(max-width: 639px), (pointer: coarse)').matches;
    });

    const [collapsed, setCollapsed] = useState<boolean>(() => {
      try {
        return localStorage.getItem(COLLAPSE_STORAGE_KEY) === 'true';
      } catch {
        return false;
      }
    });

    useEffect(() => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
      const mq = window.matchMedia('(max-width: 639px), (pointer: coarse)');
      const syncViewport = () => setIsTouchOrMobile(mq.matches);
      syncViewport();
      mq.addEventListener('change', syncViewport);
      return () => mq.removeEventListener('change', syncViewport);
    }, []);

    useEffect(() => {
      const timers = timersRef.current;
      const pending = pendingCompletionRef.current;
      const handleSettingsRestored = () => {
        try {
          setCollapsed(localStorage.getItem(COLLAPSE_STORAGE_KEY) === 'true');
        } catch {
          // Ignore storage errors
        }
      };
      window.addEventListener(SETTINGS_RESTORED_EVENT, handleSettingsRestored);
      return () => {
        window.removeEventListener(SETTINGS_RESTORED_EVENT, handleSettingsRestored);
        timers.forEach((ids) => ids.forEach((id) => window.clearTimeout(id)));
        timers.clear();
        pending.clear();
      };
    }, []);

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
      const candidatePending: PendingTodoItem[] = [];

      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);
      const endOfTodayMs = endOfToday.getTime();

      // Prioritize activeChecklistId first in a single pass without intermediate array allocations
      let orderedNotes = notes;
      if (activeChecklistId) {
        const activeIndex = notes.findIndex((n) => n.id === activeChecklistId);
        if (activeIndex > 0) {
          orderedNotes = [notes[activeIndex], ...notes.slice(0, activeIndex), ...notes.slice(activeIndex + 1)];
        }
      }

      for (const note of orderedNotes) {
        if (note.noteType === 'checklist') {
          if (!firstTodoNoteId) firstTodoNoteId = note.id;
          const lines = getNormalizedChecklistLines(note);
          lines.forEach((line, lineIndex) => {
            const trimmed = line.trim();
            const pendingMatch = trimmed.match(PENDING_TODO_LINE_REGEX);
            if (pendingMatch) {
              pendingTasks += 1;
              if (candidatePending.length < MAX_INLINE_TODO_CANDIDATES) {
                candidatePending.push({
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
        candidatePending,
      };
    }, [notes, activeChecklistId]);

    const handleQuickAddTodo = useCallback(
      async (e: React.FormEvent) => {
        e.preventDefault();
        const text = quickTaskText.trim();
        if (!text) return;

        try {
          const latestState = useNoteStore.getState();
          const checklistNote =
            (latestState.activeChecklistId
              ? latestState.notes.find(
                  (n) => n.id === latestState.activeChecklistId && n.noteType === 'checklist' && !n.isLocked
                )
              : undefined) || latestState.notes.find((n) => n.noteType === 'checklist' && !n.isLocked);

          if (checklistNote) {
            const nextUpdate = prependChecklistTodoToNote(checklistNote, text);
            if (nextUpdate) {
              await updateNote(checklistNote.id, nextUpdate);
            }
          } else {
            const saved = await noteService.saveNote({
              title: 'Việc hôm nay',
              content: '<p><br></p>',
              checklistContent: `- [ ] ${text}`,
              noteType: 'checklist',
              color: 'blue',
              pinned: false,
              images: [],
            });
            await loadNotes();
            selectNote(saved.id);
          }

          setQuickTaskText('');
          if (collapsed) {
            setCollapsed(false);
            try {
              localStorage.setItem(COLLAPSE_STORAGE_KEY, 'false');
            } catch {
              // Ignore storage errors
            }
          }
        } catch {
          toast.error('Không thể thêm việc lúc này.');
        }
      },
      [quickTaskText, updateNote, loadNotes, selectNote, collapsed]
    );

    const clearCompletingKey = useCallback((key: string) => {
      const existingTimers = timersRef.current.get(key);
      if (existingTimers) {
        existingTimers.forEach((id) => window.clearTimeout(id));
        timersRef.current.delete(key);
      }
      pendingCompletionRef.current.delete(key);
      setCompletingPhases((prev) => {
        if (!prev[key]) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
    }, []);

    const commitTodoCompletion = useCallback(
      async (item: PendingTodoItem, key: string) => {
        try {
          // Always read latest store snapshot so rapid multi-ticks never overwrite each other
          const latestTarget = useNoteStore.getState().notes.find((n) => n.id === item.noteId);
          if (!latestTarget || latestTarget.isLocked) return;

          const nextUpdate = completeChecklistTodoInNote(latestTarget, item);
          if (!nextUpdate) return;

          await updateNote(latestTarget.id, nextUpdate);
        } catch {
          toast.error('Không thể đánh dấu hoàn thành lúc này.');
        } finally {
          clearCompletingKey(key);
        }
      },
      [updateNote, clearCompletingKey]
    );

    const handleCompleteInlineTodo = useCallback(
      (item: PendingTodoItem, stableKey?: string) => {
        const key = stableKey || getTodoItemKey(item);
        if (completingPhases[key]) return;

        if (reducedMotion) {
          setCompletingPhases((prev) => ({ ...prev, [key]: 'checking' }));
          void commitTodoCompletion(item, key);
          return;
        }

        setCompletingPhases((prev) => ({ ...prev, [key]: 'checking' }));

        const exitTimer = window.setTimeout(() => {
          setCompletingPhases((prev) => (prev[key] ? { ...prev, [key]: 'exiting' } : prev));
        }, 190);

        const commitTimer = window.setTimeout(() => {
          pendingCompletionRef.current.delete(key);
          void commitTodoCompletion(item, key);
        }, 360);

        pendingCompletionRef.current.set(key, item);
        timersRef.current.set(key, [exitTimer, commitTimer]);
      },
      [completingPhases, reducedMotion, commitTodoCompletion]
    );

    useEffect(() => {
      if (!reducedMotion) return;
      // A preference change mid-exit must not make the user wait on visual timers.
      // Remove the pending entry before invoking the commit to avoid duplicate saves.
      for (const [key, item] of pendingCompletionRef.current) {
        pendingCompletionRef.current.delete(key);
        timersRef.current.get(key)?.forEach((id) => window.clearTimeout(id));
        timersRef.current.delete(key);
        void commitTodoCompletion(item, key);
      }
    }, [reducedMotion, commitTodoCompletion]);

    const handleOpenTodos = useCallback(() => {
      openNote(summary.firstTodoNoteId ?? undefined, 'checklist');
    }, [summary.firstTodoNoteId, openNote]);

    const handleOpenReminders = useCallback(() => {
      if (summary.firstReminderNoteId) {
        openNote(summary.firstReminderNoteId);
      } else {
        openNote(undefined, 'checklist');
      }
    }, [summary.firstReminderNoteId, openNote]);

    // Dynamically measure how many todo pills fit inside the real strip width (up to 2 neat rows)
    const recomputeVisibleTodos = useCallback(() => {
      const container = todoListContainerRef.current;
      const measureEl = todoMeasureRef.current;
      if (!container || !measureEl || summary.candidatePending.length === 0) return;

      const containerWidth = container.clientWidth;
      if (containerWidth <= 0) return;

      const itemNodes = measureEl.querySelectorAll<HTMLElement>('[data-measure-todo]');
      const itemWidths = Array.from(itemNodes, (el) => Math.ceil(el.getBoundingClientRect().width));
      const overflowNode = measureEl.querySelector<HTMLElement>('[data-measure-overflow]');
      const overflowPillWidth = overflowNode ? Math.ceil(overflowNode.getBoundingClientRect().width) : 124;

      const nextCount = computeVisibleTodoCount(itemWidths, summary.pendingTasks, containerWidth, {
        gap: 8,
        overflowPillWidth,
        maxRows: 2,
      });
      setVisibleTodoCount((prev) => (prev === nextCount ? prev : nextCount));
    }, [summary.candidatePending, summary.pendingTasks]);

    useLayoutEffect(() => {
      if (collapsed || summary.candidatePending.length === 0) return;
      recomputeVisibleTodos();
      const container = todoListContainerRef.current;
      if (!container || typeof ResizeObserver === 'undefined') return;
      let rafId: number | null = null;
      const observer = new ResizeObserver(() => {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          recomputeVisibleTodos();
        });
      });
      observer.observe(container);
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        observer.disconnect();
      };
    }, [collapsed, summary.candidatePending, recomputeVisibleTodos]);

    const visiblePendingWithKeys = useMemo(() => {
      const sliced = summary.candidatePending.slice(0, visibleTodoCount);
      const seenCounts = new Map<string, number>();
      return sliced.map((item) => {
        const base = `${item.noteId}::${item.text}`;
        const occ = seenCounts.get(base) || 0;
        seenCounts.set(base, occ + 1);
        return { item, stableKey: getTodoItemKey(item, occ) };
      });
    }, [summary.candidatePending, visibleTodoCount]);

    const activeCompletingCount = useMemo(
      () => visiblePendingWithKeys.filter(({ stableKey }) => Boolean(completingPhases[stableKey])).length,
      [visiblePendingWithKeys, completingPhases]
    );
    const displayedPendingTasks = Math.max(0, summary.pendingTasks - activeCompletingCount);
    const remainingHiddenCount = Math.max(0, summary.pendingTasks - visiblePendingWithKeys.length);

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
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#eceff5] dark:bg-white/[0.10] text-[#6e6e73] dark:text-[#c7c7cc]">
              {todayLabel}
            </span>

            {/* Compact Live Status Pills */}
            <button
              type="button"
              onClick={handleOpenTodos}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[0.8125rem] [@media(pointer:coarse)]:min-h-[44px] font-medium bg-[#0071e3]/10 dark:bg-[#0A84FF]/22 text-[#0066cc] dark:text-[#70D7FF] hover:bg-[#0071e3]/18 dark:hover:bg-[#0A84FF]/30 active:scale-95 transition-[transform,background-color] duration-hover ease-spring cursor-pointer"
              title="Mở danh sách To-do trong Ghi chú nhanh"
            >
              <SFChecklist size={11.5} />
              <span className="tabular-nums font-semibold">{displayedPendingTasks}</span>
              <span>việc</span>
            </button>

            {summary.dueReminders > 0 && (
              <button
                type="button"
                onClick={handleOpenReminders}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[0.8125rem] [@media(pointer:coarse)]:min-h-[44px] font-semibold bg-amber-500/14 text-amber-700 dark:text-amber-300 hover:bg-amber-500/22 active:scale-95 transition-[transform,background-color] duration-hover ease-spring cursor-pointer"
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
              className="flex items-center flex-1 min-w-0 md:w-64 lg:w-72 h-9 [@media(pointer:coarse)]:h-[52px] rounded-full bg-[var(--fm-surface-input)] pl-3.5 pr-1 gap-1.5 shadow-[inset_0_1px_1px_rgba(0,0,0,0.02)] focus-within:bg-[var(--fm-surface-input-focus)] apple-input-focus"
            >
              <input
                type="text"
                value={quickTaskText}
                onChange={(e) => setQuickTaskText(e.target.value)}
                placeholder={isTouchOrMobile ? 'Thêm nhanh việc cần làm...' : 'Thêm nhanh việc cần làm... (Enter)'}
                aria-label="Thêm nhanh việc cần làm"
                className="flex-1 min-w-0 bg-transparent border-0 !outline-none focus:!outline-none focus-visible:!outline-none focus:ring-0 p-0 [@media(pointer:coarse)]:min-h-[44px] text-[max(1rem,16px)] sm:text-[0.8125rem] [@media(pointer:coarse)]:text-[max(1rem,16px)] leading-normal overflow-hidden text-ellipsis text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#6e6e73] dark:placeholder:text-[#a1a1a6]"
              />
              <button
                type="submit"
                disabled={!quickTaskText.trim()}
                className="w-7 h-7 [@media(pointer:coarse)]:w-[44px] [@media(pointer:coarse)]:h-[44px] rounded-full shrink-0 bg-[#0071e3] hover:bg-[#0066cc] disabled:bg-black/[0.07] dark:disabled:bg-white/[0.09] text-white disabled:text-[#86868b] flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer disabled:cursor-default touch-manipulation"
                title="Thêm vào To-do"
                aria-label="Thêm việc"
              >
                <SFPlus size={12.5} />
              </button>
            </form>

            {summary.candidatePending.length > 0 && (
              <button
                type="button"
                onClick={handleToggleCollapse}
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Hiện danh sách việc chưa xong' : 'Thu gọn danh sách việc'}
                className="w-7 h-7 [@media(pointer:coarse)]:w-[44px] [@media(pointer:coarse)]:h-[44px] rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/10 active:scale-90 transition-[transform,background-color,color] duration-popover ease-spring cursor-pointer shrink-0 touch-manipulation"
                title={collapsed ? 'Hiện việc chưa xong' : 'Thu gọn'}
              >
                <SFChevronDown
                  size={12.5}
                  className={`transition-transform duration-popover ease-spring ${collapsed ? '-rotate-90' : 'rotate-0'}`}
                />
              </button>
            )}
          </div>
        </div>

        {/* Smooth Expandable Live Pending Tasks (only rendered when tasks exist) */}
        {summary.candidatePending.length > 0 && (
          <div
            aria-hidden={collapsed}
            className={`grid transition-[grid-template-rows,opacity,margin] duration-modal ease-spring ${
              collapsed ? 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none' : 'grid-rows-[1fr] opacity-100 mt-2.5'
            }`}
          >
            <div className="overflow-hidden relative">
              {/* Hidden single-pass width probe so pills fill available width without wrapping flicker */}
              <div
                ref={todoMeasureRef}
                aria-hidden="true"
                className="pointer-events-none invisible absolute left-0 top-0 flex items-center gap-2 whitespace-nowrap"
              >
                {summary.candidatePending.map((task) => (
                  <span
                    key={`measure-${task.noteId}-${task.lineIndex}`}
                    data-measure-todo="true"
                    className="inline-flex items-center gap-2 h-8 max-w-full pl-2 pr-3.5 rounded-full text-[12.5px] font-medium leading-[1.4]"
                  >
                    <span className="w-[18px] h-[18px] shrink-0" />
                    <span className="block min-w-0 truncate leading-[1.4] py-0.5 max-w-[220px] sm:max-w-[260px]">{task.text}</span>
                  </span>
                ))}
                <span
                  data-measure-overflow="true"
                  className="inline-flex items-center gap-1 h-8 px-3 rounded-full text-[12px] font-semibold leading-none"
                >
                  <span>+{summary.pendingTasks} việc khác</span>
                  <SFArrowRight size={10.5} />
                </span>
              </div>
              <div
                ref={todoListContainerRef}
                className="pt-2.5 border-t border-black/[0.05] dark:border-white/[0.07] flex items-center gap-2 flex-wrap"
              >
                {visiblePendingWithKeys.map(({ item: task, stableKey: key }) => {
                  const phase = completingPhases[key];
                  const isCompleting = Boolean(phase);
                  const isExiting = phase === 'exiting';

                  return (
                    <button
                      key={key}
                      type="button"
                      tabIndex={collapsed ? -1 : 0}
                      disabled={isCompleting}
                      aria-busy={isCompleting}
                      onClick={() => handleCompleteInlineTodo(task, key)}
                      className={`group/task inline-flex items-center gap-2 h-8 max-w-full pl-2 pr-3.5 rounded-full text-[12.5px] font-medium leading-[1.4] transition-[transform,background-color,color,opacity] duration-popover ease-spring touch-manipulation ${
                        isCompleting
                          ? 'bg-emerald-500/14 dark:bg-emerald-500/22 text-emerald-700 dark:text-emerald-300 cursor-default'
                          : 'bg-[#eceff5] dark:bg-white/[0.11] hover:bg-emerald-500/14 dark:hover:bg-emerald-500/20 text-[#1d1d1f] dark:text-[#f5f5f7] shadow-[inset_0_0.5px_1px_rgba(15,23,42,0.05)] active:scale-95 cursor-pointer'
                      } ${isExiting ? 'todo-pill-complete-exit pointer-events-none' : ''}`}
                      title={`${task.text} • Bấm để đánh dấu hoàn thành`}
                      aria-label={`Đánh dấu hoàn thành: ${task.text}`}
                    >
                      <span className="relative w-[18px] h-[18px] flex items-center justify-center shrink-0">
                        {isCompleting && (
                          <span
                            aria-hidden="true"
                            className="todo-check-ring absolute inset-0 rounded-full border-2 border-emerald-500/80 pointer-events-none"
                          />
                        )}
                        <span
                          className={`w-[18px] h-[18px] rounded-full flex items-center justify-center transition-colors duration-hover ${
                            isCompleting
                              ? 'ring-[1.5px] ring-inset ring-emerald-500 bg-emerald-500 text-white todo-check-pop'
                              : 'ring-[1.5px] ring-inset ring-black/28 dark:ring-white/34 bg-white dark:bg-[#2c2c34] group-hover/task:ring-emerald-500 group-hover/task:bg-emerald-500 text-transparent group-hover/task:text-white'
                          }`}
                        >
                          <SFCheckmark size={10} />
                        </span>
                      </span>
                      <span
                        className={`block min-w-0 truncate leading-[1.4] py-0.5 max-w-[220px] sm:max-w-[260px] transition-opacity duration-hover ${
                          isCompleting ? 'line-through opacity-75' : ''
                        }`}
                      >
                        {task.text}
                      </span>
                    </button>
                  );
                })}
                {remainingHiddenCount > 0 && (
                  <button
                    type="button"
                    onClick={handleOpenTodos}
                    className="inline-flex items-center gap-1 h-8 px-3 rounded-full text-[12px] font-semibold leading-none text-[#0066cc] dark:text-[#2997ff] bg-[#0071e3]/10 dark:bg-[#2997ff]/14 hover:bg-[#0071e3]/16 dark:hover:bg-[#2997ff]/22 active:scale-95 transition-[transform,background-color] duration-hover ease-spring cursor-pointer"
                  >
                    <span>+{remainingHiddenCount} việc khác</span>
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
