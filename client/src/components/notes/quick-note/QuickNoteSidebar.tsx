import React from 'react';
import {
  SFSquareAndPencil,
  SFMagnifyingglass,
  SFXmark,
  SFLock,
  SFLockOpen,
  SFPin,
  SFTrash,
  SFClock,
} from 'sf-symbols-lib';
import { cn } from '@/lib/utils';
import { SidebarToggleButton } from '@/components/ui/SidebarToggleButton';
import type { QuickNoteItem } from '@/types/workspace';
import { formatNotePreview, matchesNoteSmartFilter, type NoteSmartFilter } from './noteHelpers';
import { useHorizontalRail } from './horizontalRail';

export const QUICK_NOTE_LIST_PANEL_ID = 'quick-note-list-panel';

type NoteListMode = 'text' | 'checklist';
const SMART_FILTERS: ReadonlyArray<{ id: NoteSmartFilter; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'pinned', label: 'Đã ghim' },
  { id: 'locked', label: 'Đã khóa' },
  { id: 'attachments', label: 'Có tệp' },
  { id: 'reminders', label: 'Nhắc việc' },
];
const listLabel = (mode: NoteListMode) => mode === 'checklist' ? 'danh sách việc cần làm' : 'danh sách ghi chú';

/** One persistent disclosure, visually in the common leading header slot.
 * Keeping the same DOM button avoids losing pointer/keyboard focus when
 * an opening animation is reversed while the panel is still sliding. */
export const QuickNoteListDisclosureButton = React.forwardRef<HTMLButtonElement, {
  isOpen: boolean;
  isCompactWindow: boolean;
  isMobileScreen: boolean;
  panelRendered: boolean;
  editorMode: NoteListMode;
  onOpen: () => void;
  onClose: () => void;
}>(({ isOpen, isCompactWindow, isMobileScreen, panelRendered, editorMode, onOpen, onClose }, ref) => {
  if (isCompactWindow) return null;
  const label = `${isOpen ? 'Ẩn' : 'Hiện'} ${listLabel(editorMode)}`;
  return (
    <div className={cn('absolute left-3 sm:left-4 h-12 flex items-center z-40 pointer-events-none',
      isMobileScreen ? 'top-[calc(env(safe-area-inset-top,0px)+20px)] left-[calc(env(safe-area-inset-left,0px)+12px)] sm:left-[calc(env(safe-area-inset-left,0px)+16px)]' : 'top-0'
    )}>
      <SidebarToggleButton
        ref={ref}
        compact
        className="pointer-events-auto"
        onClick={isOpen ? onClose : onOpen}
        aria-label={label}
        title={label}
        aria-expanded={isOpen}
        aria-controls={panelRendered ? QUICK_NOTE_LIST_PANEL_ID : undefined}
      />
    </div>
  );
});
QuickNoteListDisclosureButton.displayName = 'QuickNoteListDisclosureButton';

/** Matches the persistent disclosure size, so neither header title jumps. */
export const NoteListDisclosureSlot = () => <span aria-hidden="true" className="w-9 sm:w-7 [@media(pointer:coarse)]:w-11 shrink-0" />;

export interface QuickNoteSidebarProps {
  isExiting: boolean;
  isMobileScreen: boolean;
  editorMode: NoteListMode;
  filteredNotes: QuickNoteItem[];
  activeNoteId: string | undefined;
  unlockedNoteIds: string[];
  searchTerm: string;
  onSearchChange: (val: string) => void;
  onClose: () => void;
  onCreateNewNote: (mode: 'note' | 'checklist') => void;
  onSelectNote: (noteId: string) => void;
  onToggleLockNote: (noteId: string, isCurrentlyUnlocked: boolean) => void;
  onTogglePinNote: (noteId: string) => void;
  onRequestDeleteNote: (target: { id: string; title: string }) => void;
}

export const QuickNoteSidebar: React.FC<QuickNoteSidebarProps> = React.memo(
  ({
    isExiting,
    isMobileScreen,
    editorMode,
    filteredNotes,
    activeNoteId,
    unlockedNoteIds,
    searchTerm,
    onSearchChange,
    onClose,
    onCreateNewNote,
    onSelectNote,
    onToggleLockNote,
    onTogglePinNote,
    onRequestDeleteNote,
  }) => {
    const [smartFilters, setSmartFilters] = React.useState<Record<NoteListMode, NoteSmartFilter>>({ text: 'all', checklist: 'all' });
    const smartFilter = smartFilters[editorMode];
    const { railRef:filterRailRef, contentRef:filterContentRef } = useHorizontalRail(`${editorMode}:${smartFilter}`);
    const setSmartFilter = (id: NoteSmartFilter) => setSmartFilters(prev => ({ ...prev, [editorMode]: id }));
    const visibleNotes = React.useMemo(() => smartFilter === 'all' ? filteredNotes :
      filteredNotes.filter(note => matchesNoteSmartFilter(note, smartFilter, unlockedNoteIds.includes(note.id))),
      [filteredNotes, smartFilter, unlockedNoteIds]);
    const hasSearchFilter = Boolean(searchTerm.trim() || smartFilter !== 'all');
    return (
      <>
        {isMobileScreen && <div
          aria-hidden="true"
          data-sidebar-motion-key="note-scrim"
          data-sidebar-motion-opacity="true"
          onClick={onClose}
          className={cn(
            'absolute inset-0 z-20 bg-black/[0.16] dark:bg-black/45',
            isExiting ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
          )}
        />}
        <div
          id={QUICK_NOTE_LIST_PANEL_ID}
          data-sidebar-motion-key="note-panel"
          data-sidebar-motion-enter="left"
          style={{ transform: isExiting ? 'translate3d(-100%, 0, 0)' : 'translate3d(0, 0, 0)' }}
          role="region"
          aria-label={editorMode === 'checklist' ? 'Danh sách việc cần làm' : 'Danh sách ghi chú'}
          aria-hidden={isExiting}
          inert={isExiting}
          className={cn(
            'absolute left-0 bottom-0 w-full max-w-[288px] z-30 flex flex-col overflow-hidden bg-[#fbfbfd] dark:bg-[#1c1c1e] shrink-0 border-r border-black/[0.08] dark:border-white/[0.10] shadow-[8px_0_28px_rgba(0,0,0,0.08)] dark:shadow-[10px_0_32px_rgba(0,0,0,0.45)] [contain:layout_style]',
            isMobileScreen ? 'top-5' : 'top-0',
            isMobileScreen &&
              'pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)]',
            isExiting ? 'pointer-events-none' : 'pointer-events-auto'
          )}
        >
          <div className="px-3 sm:px-4 pb-2.5 border-b border-black/[0.06] dark:border-white/[0.08] space-y-2">
            {/* Same leading slot, height and padding as the closed Notes title bar. */}
            <div className="h-12 flex items-center gap-2 sm:gap-2.5">
              <NoteListDisclosureSlot />
              <div className="flex flex-1 items-center gap-1.5 min-w-0">
                <h4 className="text-[14.5px] font-semibold tracking-[-0.015em] text-fm-textPrimary truncate">
                  {editorMode === 'checklist' ? 'Việc cần làm' : 'Ghi chú'}
                </h4>
                <span className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-fm-textSecondary tabular-nums shrink-0">
                  {visibleNotes.length}{smartFilter !== 'all' && `/${filteredNotes.length}`}
                </span>
              </div>

              <button
                type="button"
                onClick={() => onCreateNewNote(editorMode === 'checklist' ? 'checklist' : 'note')}
                className="w-11 h-11 sm:w-7 sm:h-7 shrink-0 rounded-lg flex items-center justify-center text-fm-accent hover:bg-[#0071e3]/10 dark:hover:bg-[#0A84FF]/15 transition-[transform,background-color] duration-hover ease-spring cursor-pointer active:scale-92 touch-manipulation focus-visible:outline-2 focus-visible:outline-macos-blue/50"
                title={editorMode === 'checklist' ? 'Tạo danh sách việc mới' : 'Tạo ghi chú mới'}
                aria-label={editorMode === 'checklist' ? 'Tạo danh sách việc mới' : 'Tạo ghi chú mới'}
              >
                <SFSquareAndPencil size={15} />
              </button>
            </div>

            <div className="relative">
              <SFMagnifyingglass
                size={13}
                className="text-[#86868b] dark:text-[#8e8e93] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                placeholder={editorMode === 'checklist' ? 'Tìm danh sách việc' : 'Tìm ghi chú, #tag, tệp…'}
                aria-label={editorMode === 'checklist' ? 'Tìm danh sách việc' : 'Tìm ghi chú, thẻ và tệp'}
                value={searchTerm}
                onChange={(e) => onSearchChange(e.target.value)}
                className="w-full h-9 sm:h-8 pl-8 pr-7 rounded-[9px] text-[16px] sm:text-[12.5px] bg-black/[0.045] dark:bg-white/[0.08] border-0 focus:bg-white dark:focus:bg-[#26262c] apple-input-focus text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-fm-textSecondary apple-input-recessed"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="w-4 h-4 rounded-full bg-black/[0.12] dark:bg-white/[0.16] hover:bg-black/[0.18] dark:hover:bg-white/[0.24] text-[#555558] dark:text-[#d1d1d6] flex items-center justify-center absolute right-2 inset-y-0 my-auto cursor-pointer active:scale-90 transition-[transform,background-color,color] duration-hover ease-spring"
                >
                  <SFXmark size={9} />
                </button>
              )}
            </div>
            <div ref={filterRailRef} role="group" aria-label="Lọc nhanh ghi chú"
              className="min-w-0 w-full overflow-x-auto overflow-y-hidden touch-pan-x overscroll-x-contain [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20">
              <div ref={filterContentRef} className="relative flex flex-nowrap w-max min-w-full items-center gap-1.5 p-1">
              {SMART_FILTERS.filter(filter => editorMode !== 'checklist' || filter.id !== 'attachments').map(filter => (
                <button
                  key={filter.id}
                  type="button"
                  aria-pressed={smartFilter === filter.id}
                  onClick={() => setSmartFilter(filter.id)}
                  className={cn(
                    'shrink-0 whitespace-nowrap min-h-7 [@media(pointer:coarse)]:min-h-11 px-2.5 rounded-pill text-[11.5px] font-semibold transition-[background-color,color,transform] duration-hover ease-spring active:scale-95 touch-pan-x cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-macos-blue/50',
                    smartFilter === filter.id
                      ? 'apple-chip-active text-[#0066cc] dark:text-[#64b5ff]'
                      : 'apple-chip-raised text-fm-textPrimary'
                  )}
                >
                  {filter.label}
                </button>
              ))}
              </div>
            </div>
          </div>

          <div
            className="flex-1 overflow-y-auto overscroll-y-contain touch-pan-y px-2 py-2 space-y-0.5 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20"
            style={{ contain: 'layout' }}
          >
            {visibleNotes.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <p className="text-[13px] font-medium text-[#555558] dark:text-[#a1a1a6]">
                  {hasSearchFilter
                    ? 'Không tìm thấy kết quả phù hợp'
                    : editorMode === 'checklist'
                      ? 'Chưa có danh sách việc nào'
                      : 'Chưa có ghi chú nào'}
                </p>
                {hasSearchFilter && (
                  <button
                    type="button"
                    onClick={() => { onSearchChange(''); setSmartFilter('all'); }}
                    className="mt-2 px-3 py-1 rounded-full text-[12px] font-medium text-[#0071e3] dark:text-[#2997ff] bg-[#0071e3]/10 hover:bg-[#0071e3]/18 transition-colors cursor-pointer"
                  >
                    Xóa bộ lọc
                  </button>
                )}
              </div>
            ) : (
              visibleNotes.map((note) => {
                const isSelected = note.id === activeNoteId;
                const isChecklistNote = note.noteType === 'checklist';
                const isUnlocked = unlockedNoteIds.includes(note.id);
                const isLockedAndHidden = note.isLocked && !isUnlocked;
                const hasNoteReminder = !isLockedAndHidden && Boolean(note.reminderAt && !note.reminderCompleted);
                const hasTaskReminder = !isLockedAndHidden && Boolean((note.taskReminders || []).some((tr) => !tr.reminderCompleted));

                let checklistSnippet = '';
                let checklistTotalCount = 0;
                let checklistDoneCount = 0;
                let checklistPercentVal = 0;
                if (isChecklistNote && !isLockedAndHidden) {
                  const plain = (note.checklistContent || note.content || '').replace(/<[^>]+>/g, '\n');
                  const lines = plain.split('\n');
                  const checklistTasks = lines
                    .map((line) => line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/))
                    .filter((match): match is RegExpMatchArray => Boolean(match && match[2].trim()));
                  checklistTotalCount = checklistTasks.length;
                  checklistDoneCount = checklistTasks.filter((match) => match[1].toLowerCase() === 'x').length;
                  checklistPercentVal =
                    checklistTotalCount > 0 ? Math.round((checklistDoneCount / checklistTotalCount) * 100) : 0;
                  checklistSnippet =
                    checklistTotalCount > 0 ? `${checklistDoneCount}/${checklistTotalCount} việc hoàn thành` : '';
                }

                return (
                  <div
                    key={note.id}
                    role="button"
                    tabIndex={0}
                    aria-current={isSelected ? 'true' : undefined}
                    onClick={() => onSelectNote(note.id)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectNote(note.id);
                      }
                    }}
                    className={`list-row-perf group relative px-3 py-2.5 rounded-[10px] cursor-pointer transition-[background-color] duration-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5AC8FA] ${
                      isSelected
                        ? 'bg-[#0071e3]/[0.11] dark:bg-[#0A84FF]/[0.20]'
                        : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-0.5 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          {note.isLocked && (
                            <span title={isLockedAndHidden ? 'Ghi chú đã khóa mật khẩu' : 'Ghi chú được bảo vệ'}>
                              <SFLock size={11.5} className="text-[#0071e3] dark:text-[#2997ff] shrink-0" />
                            </span>
                          )}
                          <h5
                            className={`text-[13px] font-semibold truncate leading-snug tracking-[-0.01em] ${
                              isSelected ? 'text-[#0066cc] dark:text-[#4da6ff]' : 'text-[#1d1d1f] dark:text-white'
                            }`}
                          >
                            {note?.title || (isChecklistNote ? 'Danh sách việc mới' : 'Ghi chú mới')}
                          </h5>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {note.isLocked && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleLockNote(note.id, isUnlocked);
                              }}
                              aria-label={isUnlocked ? 'Khóa lại ghi chú' : 'Mở khóa ghi chú'}
                              className={`min-w-[44px] min-h-[44px] -my-2 sm:my-0 sm:min-w-0 sm:min-h-0 sm:w-6 sm:h-6 rounded-md flex items-center justify-center transition-[opacity,background-color,color,transform] duration-hover ease-spring cursor-pointer active:scale-90 touch-manipulation ${
                                isUnlocked
                                  ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/12'
                                  : 'text-fm-accent hover:bg-[#0071e3]/12'
                              }`}
                              title={
                                isUnlocked
                                  ? 'Đang mở khóa - Nhấp để khóa lại'
                                  : 'Đang khóa - Nhấp để nhập mã PIN mở khóa'
                              }
                            >
                              {isUnlocked ? <SFLockOpen size={12.5} /> : <SFLock size={12.5} />}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onTogglePinNote(note.id);
                            }}
                            aria-label={note.pinned ? 'Bỏ ghim ghi chú' : 'Ghim ghi chú lên đầu'}
                            className={`min-w-[44px] min-h-[44px] -my-2 sm:my-0 sm:min-w-0 sm:min-h-0 sm:w-6 sm:h-6 rounded-md flex items-center justify-center transition-[opacity,background-color,color,transform] duration-hover ease-spring cursor-pointer active:scale-90 touch-manipulation ${
                              note.pinned
                                ? 'text-amber-500 dark:text-amber-400 hover:bg-amber-500/12 opacity-100'
                                : 'text-fm-textTertiary hover:text-amber-500 hover:bg-black/[0.06] dark:hover:bg-white/10 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:opacity-100'
                            }`}
                            title={note.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                          >
                            <SFPin size={12.5} className={note.pinned ? 'fill-amber-500' : ''} />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRequestDeleteNote({
                                id: note.id,
                                title: note.title?.trim() || 'Ghi chú không tên',
                              });
                            }}
                            aria-label="Xóa ghi chú"
                            className="min-w-[44px] min-h-[44px] -my-2 sm:my-0 sm:min-w-0 sm:min-h-0 sm:w-6 sm:h-6 rounded-md flex items-center justify-center text-fm-textTertiary hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-500/10 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:opacity-100 transition-[opacity,background-color,color,transform] duration-hover ease-spring cursor-pointer active:scale-90 touch-manipulation"
                            title="Xóa ghi chú"
                          >
                            <SFTrash size={12.5} />
                          </button>
                        </div>
                      </div>

                      {isLockedAndHidden ? (
                        <p className="text-[12px] text-[#6e6e73] dark:text-[#8e8e93] italic flex items-center gap-1">
                          <SFLock size={11} /> Nội dung đã được khóa
                        </p>
                      ) : isChecklistNote ? (
                        <div className="space-y-1.5">
                          <p className="text-[12px] text-[#555558] dark:text-[#a1a1a6] flex items-center justify-between">
                            <span className="truncate">{checklistSnippet || 'Chưa có việc nào'}</span>
                            {checklistTotalCount > 0 && (
                              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 ml-1.5 shrink-0 tabular-nums">
                                {checklistPercentVal}%
                              </span>
                            )}
                          </p>
                          {checklistTotalCount > 0 && (
                            <div className="w-full h-1.5 bg-black/[0.07] dark:bg-white/10 rounded-full overflow-hidden">
                              <div
                                className="h-full w-full origin-left transform-gpu bg-gradient-to-r from-[#0088FF] to-emerald-500 rounded-full transition-transform duration-hover ease-spring"
                                style={{ transform: `scaleX(${Math.max(0, Math.min(1, checklistPercentVal / 100))})` }}
                              />
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-[12px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed line-clamp-2">
                          {formatNotePreview(note.content)}
                        </p>
                      )}

                      <div className="flex items-center justify-between mt-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[11px] text-[#6e6e73] dark:text-[#8e8e93] font-medium tabular-nums shrink-0">
                            {new Date(note.updatedAt).toLocaleDateString('vi-VN', {
                              day: '2-digit',
                              month: '2-digit',
                            })}
                          </span>
                          {note.isLocked && (
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded-md font-medium bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] shrink-0">
                              {isLockedAndHidden ? 'Đã khóa' : 'Bảo vệ'}
                            </span>
                          )}
                          {(hasNoteReminder || hasTaskReminder) && (
                            <span
                              className="inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-md bg-amber-500/12 dark:bg-amber-400/15 text-amber-700 dark:text-amber-300 font-medium shrink-0"
                              title="Có cài lịch nhắc nhở"
                            >
                              <SFClock size={10.5} className="shrink-0" />
                              <span>Nhắc</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </>
    );
  }
);
