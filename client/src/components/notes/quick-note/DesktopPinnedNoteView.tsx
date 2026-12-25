import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QuickNoteItem } from '@/types/workspace';
import { buildSafeZaloUrl, cn } from '@/lib/utils';
import { htmlToPlainText } from '@/lib/htmlText';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import {
  AppleNotesBadge,
  SFCheckmark,
  SFCheckmarkSquare,
  SFDocument,
  SFLock,
  SFPlus,
  SFSquareOnSquare,
  SFXmark,
} from '@/components/ui/AppleIcon';
import {
  COLOR_MAP,
  NOTE_CANVAS_ELEVATED_SURFACE,
  getNoteAccentCssVars,
  getNoteBackgroundClassName,
  resolveNoteColor,
} from './noteHelpers';
import { convertMarkdownToNoteHtml, detectMarkdown } from './noteMarkdown';
import {
  isPinnedNoteLocked,
  isSafeExternalUrl,
  useDesktopPinnedNoteStore,
} from '@/hooks/useDesktopPinnedNote';

interface ParsedChecklistLine {
  lineIndex: number;
  completed: boolean;
  text: string;
}

function parseChecklistLines(raw?: string | null): ParsedChecklistLine[] {
  if (!raw) return [];
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const rows: ParsedChecklistLine[] = [];
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const match = trimmed.match(/^(?:[-*•]\s*)?\[([ xX])\]\s*(.*)$/);
    if (match) {
      rows.push({
        lineIndex: idx,
        completed: match[1].toLowerCase() === 'x',
        text: match[2],
      });
    } else {
      rows.push({
        lineIndex: idx,
        completed: false,
        text: trimmed.replace(/^[-*•]\s*/, ''),
      });
    }
  });
  return rows;
}

function serializeChecklistLines(rows: ParsedChecklistLine[]): string {
  return rows.map((row) => `- [${row.completed ? 'x' : ' '}] ${row.text}`).join('\n');
}

export interface DesktopPinnedNoteViewProps {
  note: QuickNoteItem;
  pipWindow: Window;
  unlockedNoteIds: string[];
  onUpdateNote: (id: string, fields: Partial<QuickNoteItem>) => Promise<void>;
  onReturnToBuyo: () => void;
  onUnpin: () => void;
}

export const DesktopPinnedNoteView: React.FC<DesktopPinnedNoteViewProps> = ({
  note,
  pipWindow,
  unlockedNoteIds,
  onUpdateNote,
  onReturnToBuyo,
  onUnpin,
}) => {
  const isLocked = isPinnedNoteLocked(note, unlockedNoteIds);
  const safeColor = resolveNoteColor(note.color, 'amber');
  const colorMeta = COLOR_MAP[safeColor];
  const accentVars = useMemo(() => getNoteAccentCssVars(safeColor), [safeColor]);
  const bgClassName = useMemo(
    () => getNoteBackgroundClassName(note.backgroundStyle),
    [note.backgroundStyle]
  );

  const isChecklistMode = note.noteType === 'checklist';

  const [titleDraft, setTitleDraft] = useState(note.title || '');
  const [newTaskText, setNewTaskText] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [copied, setCopied] = useState(false);

  const editorRef = useRef<HTMLDivElement | null>(null);
  const titleFocusedRef = useRef(false);
  const editorFocusedRef = useRef(false);
  const lastHtmlRef = useRef<string>(sanitizeNoteHTML(note.content || ''));
  const pendingFieldsRef = useRef<Partial<QuickNoteItem> | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteIdRef = useRef(note.id);
  noteIdRef.current = note.id;

  const flushPendingEdits = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const pending = pendingFieldsRef.current;
    if (!pending) return;
    pendingFieldsRef.current = null;
    void onUpdateNote(noteIdRef.current, pending).finally(() => {
      setSaveState('saved');
    });
  }, [onUpdateNote]);

  const scheduleUpdate = useCallback(
    (fields: Partial<QuickNoteItem>) => {
      pendingFieldsRef.current = { ...(pendingFieldsRef.current || {}), ...fields };
      setSaveState('saving');
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        flushPendingEdits();
      }, 250);
    },
    [flushPendingEdits]
  );

  // Register flush handler with the PiP controller so unpin/pagehide never loses unsaved edits
  useEffect(() => {
    useDesktopPinnedNoteStore.getState().registerFlushHandler(flushPendingEdits);
    return () => {
      flushPendingEdits();
      useDesktopPinnedNoteStore.getState().registerFlushHandler(null);
    };
  }, [flushPendingEdits]);

  // Sync PiP window title cleanly
  useEffect(() => {
    if (!pipWindow.closed) {
      pipWindow.document.title = `${(titleDraft || note.title || '').trim() || 'Ghi chú'} - Buyo`;
    }
  }, [pipWindow, titleDraft, note.title]);

  // Sync external title updates from Buyo without clobbering active typing
  useEffect(() => {
    if (!titleFocusedRef.current) {
      setTitleDraft(note.title || '');
    }
  }, [note.id, note.title]);

  // Sync external note HTML updates from Buyo without clobbering active typing cursor
  useEffect(() => {
    if (isLocked || isChecklistMode) return;
    const sanitized = sanitizeNoteHTML(note.content || '');
    if (editorRef.current && (!editorFocusedRef.current || sanitized !== lastHtmlRef.current)) {
      if (!editorFocusedRef.current || editorRef.current.innerHTML !== sanitized) {
        if (!editorFocusedRef.current) {
          editorRef.current.innerHTML = sanitized;
          lastHtmlRef.current = sanitized;
        }
      }
    }
  }, [note.id, note.content, isLocked, isChecklistMode]);

  // Reset editor DOM when switching pinned note id or returning from locked/checklist mode
  useEffect(() => {
    if (isLocked || isChecklistMode || !editorRef.current) return;
    const sanitized = sanitizeNoteHTML(note.content || '');
    editorRef.current.innerHTML = sanitized;
    lastHtmlRef.current = sanitized;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, isLocked, isChecklistMode]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const checklistRows = useMemo(
    () => parseChecklistLines(note.checklistContent),
    [note.checklistContent]
  );

  const completedCount = useMemo(
    () => checklistRows.filter((r) => r.completed).length,
    [checklistRows]
  );

  const plainCharCount = useMemo(() => {
    if (isChecklistMode) return checklistRows.length;
    return htmlToPlainText(note.content || '', { blockSeparator: '\n' }).trim().length;
  }, [isChecklistMode, checklistRows.length, note.content]);

  const handleModeSwitch = (targetMode: 'note' | 'checklist') => {
    if (isLocked) return;
    if ((targetMode === 'checklist') === isChecklistMode) return;
    flushPendingEdits();
    const updates: Partial<QuickNoteItem> = { noteType: targetMode };
    if (targetMode === 'checklist' && !note.checklistContent?.trim()) {
      updates.checklistContent = '';
    }
    void onUpdateNote(note.id, updates);
  };

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setTitleDraft(next);
    scheduleUpdate({ title: next });
  };

  const handleEditorInput = () => {
    if (!editorRef.current) return;
    const sanitized = sanitizeNoteHTML(editorRef.current.innerHTML);
    lastHtmlRef.current = sanitized;
    scheduleUpdate({ content: sanitized });
  };

  const handleEditorPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const plain = e.clipboardData?.getData('text/plain') || '';
    if (!plain) return;

    const detection = detectMarkdown(plain);
    if (!detection.isMarkdown) return;

    e.preventDefault();
    const converted = sanitizeNoteHTML(convertMarkdownToNoteHtml(plain, { forEditor: true }));
    const doc = pipWindow.document;
    const sel = doc.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const fragment = range.createContextualFragment(converted);
      const lastNode = fragment.lastChild;
      range.insertNode(fragment);
      if (lastNode) {
        range.setStartAfter(lastNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      handleEditorInput();
    }
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a') as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (isSafeExternalUrl(href)) {
      e.preventDefault();
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
    // Check phone/Zalo quick link if present via data attribute
    const phone = anchor.getAttribute('data-phone');
    if (phone) {
      const zaloUrl = buildSafeZaloUrl(phone);
      if (isSafeExternalUrl(zaloUrl)) {
        e.preventDefault();
        window.open(zaloUrl, '_blank', 'noopener,noreferrer');
      }
    }
  };

  const handleToggleChecklistRow = (rowIndex: number) => {
    const nextRows = checklistRows.map((row, idx) =>
      idx === rowIndex ? { ...row, completed: !row.completed } : row
    );
    setSaveState('saving');
    void onUpdateNote(note.id, { checklistContent: serializeChecklistLines(nextRows) }).finally(() => {
      setSaveState('saved');
    });
  };

  const handleAddChecklistRow = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskText.trim();
    if (!trimmed) return;
    const nextRows: ParsedChecklistLine[] = [
      ...checklistRows,
      { lineIndex: checklistRows.length, completed: false, text: trimmed },
    ];
    setNewTaskText('');
    setSaveState('saving');
    void onUpdateNote(note.id, { checklistContent: serializeChecklistLines(nextRows) }).finally(() => {
      setSaveState('saved');
    });
  };

  const handleCopyPlainText = async () => {
    if (isLocked) return;
    const textToCopy = isChecklistMode
      ? checklistRows.map((r) => `${r.completed ? '[x]' : '[ ]'} ${r.text}`).join('\n')
      : htmlToPlainText(note.content || '', { blockSeparator: '\n' }).trim();
    const fullText = [titleDraft.trim(), textToCopy].filter(Boolean).join('\n\n');
    if (!fullText) return;

    try {
      if (pipWindow.navigator?.clipboard?.writeText) {
        await pipWindow.navigator.clipboard.writeText(fullText);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullText);
      }
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard write may fail if document lacks focus
    }
  };

  return (
    <div
      style={accentVars as React.CSSProperties}
      className={cn(
        'w-full h-screen flex flex-col overflow-hidden text-[#1d1d1f] dark:text-[#f5f5f7] select-none',
        colorMeta.canvasBg,
        bgClassName,
        'apple-note-canvas-compact'
      )}
    >
      {/* Compact Native-Style Header (Solid Apple Surface) */}
      <header className="h-11 shrink-0 px-2.5 flex items-center justify-between gap-2 bg-[#fafafb] dark:bg-[#222226] border-b border-black/[0.08] dark:border-white/[0.1]">
        <div className="flex items-center gap-2 min-w-0">
          <AppleNotesBadge size={18} className="shrink-0" />
          {!isLocked && (
            <div
              role="tablist"
              aria-label="Chế độ ghi chú"
              className="inline-flex items-center p-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.09] shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!isChecklistMode}
                onClick={() => handleModeSwitch('note')}
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold transition-[background-color,color] duration-150 ease-spring cursor-pointer',
                  !isChecklistMode
                    ? 'bg-white dark:bg-[#3a3a3c] text-[#1d1d1f] dark:text-white shadow-xs'
                    : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
                )}
              >
                <SFDocument size={11} />
                <span>Ghi chú</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isChecklistMode}
                onClick={() => handleModeSwitch('checklist')}
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold transition-[background-color,color] duration-150 ease-spring cursor-pointer',
                  isChecklistMode
                    ? 'bg-white dark:bg-[#3a3a3c] text-[#1d1d1f] dark:text-white shadow-xs'
                    : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
                )}
              >
                <SFCheckmarkSquare size={11} />
                <span>To-do</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isLocked && (
            <button
              type="button"
              onClick={() => void handleCopyPlainText()}
              className={cn(
                'w-7 h-7 rounded-full flex items-center justify-center transition-[transform,background-color,border-color,color] duration-150 ease-spring active:scale-90 cursor-pointer',
                copied
                  ? 'bg-emerald-500/15 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                  : cn(NOTE_CANVAS_ELEVATED_SURFACE, 'text-[#48484a] hover:text-[#1d1d1f] dark:text-[#d1d1d6] dark:hover:text-white')
              )}
              title={copied ? 'Đã sao chép nội dung' : 'Sao chép văn bản thuần'}
              aria-label="Sao chép văn bản thuần"
            >
              {copied ? <SFCheckmark size={13} /> : <SFSquareOnSquare size={13} />}
            </button>
          )}

          <button
            type="button"
            onClick={onReturnToBuyo}
            className={cn(
              'h-7 px-2.5 rounded-full inline-flex items-center gap-1 text-[11px] font-semibold text-[#0071e3] dark:text-[#2997ff] transition-[transform,background-color,border-color] duration-150 ease-spring active:scale-95 cursor-pointer',
              NOTE_CANVAS_ELEVATED_SURFACE
            )}
            title="Mở ghi chú này trong Buyo"
          >
            <span>Mở trong Buyo</span>
          </button>

          <button
            type="button"
            onClick={onUnpin}
            className={cn(
              'w-7 h-7 rounded-full flex items-center justify-center text-[#48484a] hover:text-[#1d1d1f] dark:text-[#d1d1d6] dark:hover:text-white transition-[transform,background-color,border-color,color] duration-150 ease-spring active:scale-90 cursor-pointer',
              NOTE_CANVAS_ELEVATED_SURFACE
            )}
            title="Đóng ghim"
            aria-label="Đóng ghim"
          >
            <SFXmark size={13} />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      {isLocked ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-full max-w-[280px] p-5 rounded-[22px] bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.12] shadow-sm flex flex-col items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#0071e3]/12 dark:bg-[#0a84ff]/18 flex items-center justify-center text-[#0071e3] dark:text-[#2997ff]">
              <SFLock size={22} />
            </div>
            <div className="space-y-1">
              <h3 className="text-[14px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Ghi chú đang được khóa
              </h3>
              <p className="text-[12px] leading-relaxed text-[#6e6e73] dark:text-[#a1a1a6]">
                Nội dung riêng tư được bảo vệ. Hãy mở khóa bằng mã PIN trong Buyo để tiếp tục.
              </p>
            </div>
            <button
              type="button"
              onClick={onReturnToBuyo}
              className="mt-1 h-8 px-4 rounded-full bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] dark:hover:bg-[#1c8eff] text-white text-[12.5px] font-semibold transition-[transform,background-color] duration-150 ease-spring active:scale-95 cursor-pointer"
            >
              Mở khóa trong Buyo
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Editable Title */}
          <div className="px-3.5 pt-3 pb-1.5 shrink-0">
            <input
              type="text"
              value={titleDraft}
              onChange={handleTitleChange}
              onFocus={() => {
                titleFocusedRef.current = true;
              }}
              onBlur={() => {
                titleFocusedRef.current = false;
                flushPendingEdits();
              }}
              placeholder="Tiêu đề ghi chú..."
              aria-label="Tiêu đề ghi chú"
              className="w-full bg-transparent border-0 outline-none text-[16px] font-bold tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b]/70 select-text"
            />
          </div>

          {isChecklistMode ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-1 space-y-1.5 apple-thin-scrollbar select-text">
                {checklistRows.length === 0 ? (
                  <p className="text-[12.5px] text-[#86868b] py-3">
                    Chưa có đầu việc nào. Thêm việc mới ở ô bên dưới.
                  </p>
                ) : (
                  checklistRows.map((row, idx) => (
                    <label
                      key={`${row.lineIndex}-${idx}`}
                      className="flex items-start gap-2.5 py-1.5 px-2 rounded-xl hover:bg-white/85 dark:hover:bg-white/[0.12] hover:shadow-2xs transition-[background-color] duration-150 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={row.completed}
                        onChange={() => handleToggleChecklistRow(idx)}
                        className="mt-0.5 h-4 w-4 rounded border-black/25 dark:border-white/30 text-[#0071e3] focus:ring-[#0071e3] cursor-pointer shrink-0"
                      />
                      <span
                        className={cn(
                          'text-[13.5px] leading-snug break-words flex-1',
                          row.completed
                            ? 'line-through text-[#636366] dark:text-[#a1a1a6]'
                            : 'text-[#1d1d1f] dark:text-[#f5f5f7]'
                        )}
                      >
                        {row.text || '(Trống)'}
                      </span>
                    </label>
                  ))
                )}
              </div>

              <form
                onSubmit={handleAddChecklistRow}
                className="px-3 py-2 border-t border-black/[0.07] dark:border-white/[0.09] flex items-center gap-1.5 shrink-0 bg-white/90 dark:bg-[#1c1c1e]/92"
              >
                <input
                  type="text"
                  value={newTaskText}
                  onChange={(e) => setNewTaskText(e.target.value)}
                  placeholder="Thêm việc cần làm..."
                  aria-label="Thêm việc cần làm"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-white/92 dark:bg-[#2a2a30]/92 border border-black/[0.09] dark:border-white/[0.13] focus:border-[#0071e3]/50 outline-none text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#636366] dark:placeholder:text-[#a1a1a6] shadow-[0_1px_2px_rgba(15,23,42,0.04)] select-text"
                />
                <button
                  type="submit"
                  disabled={!newTaskText.trim()}
                  className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-40 text-white transition-[transform,background-color,opacity] duration-150 ease-spring active:scale-90 cursor-pointer shrink-0"
                  title="Thêm việc"
                  aria-label="Thêm việc"
                >
                  <SFPlus size={14} />
                </button>
              </form>
            </div>
          ) : (
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="Nội dung ghi chú"
              onInput={handleEditorInput}
              onPaste={handleEditorPaste}
              onClick={handleEditorClick}
              onFocus={() => {
                editorFocusedRef.current = true;
              }}
              onBlur={() => {
                editorFocusedRef.current = false;
                flushPendingEdits();
              }}
              className="flex-1 min-h-0 overflow-y-auto px-3.5 pb-4 pt-0.5 text-[13.5px] leading-[1.6] text-[#1d1d1f] dark:text-[#f5f5f7] outline-none select-text apple-thin-scrollbar [&_a]:text-[#0071e3] dark:[&_a]:text-[#2997ff] [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
            />
          )}
        </div>
      )}

      {/* Compact Footer Strip */}
      <footer className="h-7 shrink-0 px-3 flex items-center justify-between text-[11px] font-medium text-[#636366] dark:text-[#a1a1a6] bg-[#fafafb] dark:bg-[#222226] border-t border-black/[0.07] dark:border-white/[0.09] tabular-nums">
        <span>{saveState === 'saving' ? 'Đang lưu...' : 'Đã lưu'}</span>
        <span>
          {isLocked
            ? 'Đang khóa'
            : isChecklistMode
              ? `${completedCount}/${checklistRows.length} việc`
              : `${plainCharCount} ký tự`}
        </span>
      </footer>
    </div>
  );
};
