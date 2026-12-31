import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  SFCheckmark,
  SFChevronDown,
  SFFolder,
  SFFolderBadgePlus,
  SFFolderFill,
  SFMagnifyingglass,
  SFPencil,
  SFPin,
  SFPinFill,
  SFTrash,
} from '@/components/ui/AppleIcon';
import { useAnchoredPopover } from '@/hooks/useAnchoredPopover';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { zIndexTokens } from '@/lib/designTokens';
import { cn } from '@/lib/utils';
import type { POFolderFilterId, POProjectFolder } from '@/types/po';

export const PO_DRAG_MIME = 'application/x-buyo-po-id';
export const PO_DRAG_IDS_MIME = 'application/x-buyo-po-ids';
export const PO_DRAG_TEXT_PREFIX = 'buyo-po:';

export interface POFolderStat {
  total: number;
  urgent: number;
}

interface POFolderBarProps {
  folders: POProjectFolder[];
  activeFolderId: POFolderFilterId;
  totalOrdersCount: number;
  unassignedCount: number;
  folderStats: Record<string, POFolderStat>;
  onSelectFolder: (folderId: POFolderFilterId) => void;
  onCreateFolder: () => void;
  onEditFolder: (folder: POProjectFolder) => void;
  onTogglePinFolder?: (folder: POProjectFolder) => void;
  onDeleteFolder: (folder: POProjectFolder) => void;
  onDropPOsOnFolder: (poIds: string[], targetFolderId: string | null) => void;
}

/**
 * Serializes one or more PO IDs into a deduplicated JSON array payload for drag-and-drop.
 */
export function serializeDraggedPOIds(poIds: string[]): string {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of poIds) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id && !seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  return JSON.stringify(unique);
}

/**
 * Extracts one or more dragged PO IDs from a DataTransfer-like object.
 * Supports multi-PO JSON payload (`application/x-buyo-po-ids`) with full
 * backward compatibility for single `application/x-buyo-po-id` and `text/plain`.
 */
export function extractDraggedPOIds(dt: Pick<DataTransfer, 'getData'>): string[] {
  const seen = new Set<string>();
  const pushUnique = (val: unknown, out: string[]) => {
    const id = typeof val === 'string' ? val.trim() : '';
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };

  const multiRaw = dt.getData(PO_DRAG_IDS_MIME);
  if (multiRaw) {
    try {
      const parsed = JSON.parse(multiRaw);
      if (Array.isArray(parsed)) {
        const out: string[] = [];
        for (const item of parsed) {
          pushUnique(item, out);
        }
        if (out.length > 0) return out;
      }
    } catch {
      // Fallback to single-ID payloads below
    }
  }

  const single = dt.getData(PO_DRAG_MIME);
  if (single && single.trim()) {
    return [single.trim()];
  }

  const text = dt.getData('text/plain');
  if (text && text.startsWith(PO_DRAG_TEXT_PREFIX)) {
    const payload = text.slice(PO_DRAG_TEXT_PREFIX.length);
    const out: string[] = [];
    for (const part of payload.split(',')) {
      pushUnique(part, out);
    }
    return out;
  }

  return [];
}

/**
 * Populates DataTransfer with single or multi-PO payloads and attaches a crisp
 * Apple Blue drag ghost badge when dragging multiple POs together.
 */
export function writeDraggedPOs(dt: DataTransfer, poIds: string[]): void {
  const cleanIds = JSON.parse(serializeDraggedPOIds(poIds)) as string[];
  if (cleanIds.length === 0) return;

  dt.setData(PO_DRAG_IDS_MIME, JSON.stringify(cleanIds));
  dt.setData(PO_DRAG_MIME, cleanIds[0]);
  dt.setData('text/plain', `${PO_DRAG_TEXT_PREFIX}${cleanIds.join(',')}`);
  dt.effectAllowed = 'move';

  if (cleanIds.length > 1 && typeof document !== 'undefined' && typeof dt.setDragImage === 'function') {
    const ghost = document.createElement('div');
    ghost.textContent = `Đang kéo ${cleanIds.length} đơn PO`;
    ghost.style.position = 'fixed';
    ghost.style.top = '-9999px';
    ghost.style.left = '-9999px';
    ghost.style.padding = '8px 14px';
    ghost.style.borderRadius = '9999px';
    ghost.style.background = '#0071e3';
    ghost.style.color = '#ffffff';
    ghost.style.fontFamily = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif';
    ghost.style.fontSize = '13px';
    ghost.style.fontWeight = '600';
    ghost.style.letterSpacing = '-0.01em';
    ghost.style.boxShadow = '0 8px 24px rgba(0, 113, 227, 0.35)';
    ghost.style.whiteSpace = 'nowrap';
    ghost.style.pointerEvents = 'none';
    document.body.appendChild(ghost);

    const rect = ghost.getBoundingClientRect();
    dt.setDragImage(ghost, Math.round(rect.width / 2), Math.round(rect.height / 2));

    const cleanup = () => {
      if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(cleanup);
    } else {
      setTimeout(cleanup, 0);
    }
  }
}

function hasDraggedPO(dt: DataTransfer): boolean {
  const types = Array.from(dt.types || []);
  return (
    types.includes(PO_DRAG_IDS_MIME) ||
    types.includes(PO_DRAG_MIME) ||
    types.includes('text/plain')
  );
}

function normalizeFolderQuery(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const MAX_QUICK_PINNED = 4;

const RESTING_PILL_CLASS =
  'bg-white dark:bg-[#242426] text-[#1d1d1f] dark:text-[#f5f5f7] font-medium border-0 shadow-[0_1px_3px_rgba(15,23,42,0.06)] dark:shadow-none hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e]';

const ACTIVE_PILL_CLASS =
  'bg-[#0071e3] dark:bg-[#0a84ff] text-white font-semibold border-0 shadow-[0_2px_8px_rgba(0,113,227,0.28)] dark:shadow-[0_2px_10px_rgba(10,132,255,0.34)]';

const DRAG_TARGET_CLASS =
  'ring-2 ring-[#0071e3] dark:ring-[#2997ff] bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64d2ff] font-semibold border-0 scale-[1.03]';

const RESTING_BADGE_CLASS =
  'bg-black/[0.06] dark:bg-white/[0.1] text-[#555558] dark:text-[#c7c7cc]';

const ACTIVE_BADGE_CLASS = 'bg-white/22 text-white';

export const POFolderBar: React.FC<POFolderBarProps> = React.memo(
  ({
    folders,
    activeFolderId,
    totalOrdersCount,
    unassignedCount,
    folderStats,
    onSelectFolder,
    onCreateFolder,
    onEditFolder,
    onTogglePinFolder,
    onDeleteFolder,
    onDropPOsOnFolder,
  }) => {
    const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
    const [menuState, setMenuState] = useState<{
      folder: POProjectFolder;
      anchorEl: HTMLButtonElement;
    } | null>(null);
    const [managerOpen, setManagerOpen] = useState(false);
    const [managerSearch, setManagerSearch] = useState('');

    const menuRef = useRef<HTMLDivElement | null>(null);
    const managerTriggerRef = useRef<HTMLButtonElement | null>(null);
    const managerPopoverRef = useRef<HTMLDivElement | null>(null);
    const managerSearchRef = useRef<HTMLInputElement | null>(null);
    const dragAutoOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastMenuStateRef = useRef(menuState);
    if (menuState) {
      lastMenuStateRef.current = menuState;
    }

    const { shouldRender: shouldRenderMenu, isExiting: isMenuExiting } = useAnimatedPresence(
      Boolean(menuState),
      150
    );
    const { shouldRender: shouldRenderManager, isExiting: isManagerExiting } = useAnimatedPresence(
      managerOpen,
      150
    );

    // A touch scroll or focus adjustment can occur after tapping a horizontally
    // scrolled folder. Reposition instead of dismissing the open menu.
    const menuCoords = useAnchoredPopover({
      active: shouldRenderMenu,
      anchorEl: menuState?.anchorEl ?? lastMenuStateRef.current?.anchorEl ?? null,
      popoverWidth: 208,
      preferredHeight: 148,
      align: 'end',
      gap: 6,
      margin: 12,
      onAnchorHidden: menuState ? () => setMenuState(null) : undefined,
    });

    const managerCoords = useAnchoredPopover({
      active: shouldRenderManager,
      anchorEl: managerTriggerRef.current,
      popoverWidth: 320,
      preferredHeight: 380,
      align: 'start',
      gap: 6,
      margin: 12,
      onAnchorHidden: managerOpen ? () => setManagerOpen(false) : undefined,
    });

    const closeMenu = useCallback(() => setMenuState(null), []);
    const closeManager = useCallback(() => {
      setManagerOpen(false);
      setManagerSearch('');
    }, []);

    const clearDragAutoOpen = useCallback(() => {
      if (dragAutoOpenTimerRef.current) {
        clearTimeout(dragAutoOpenTimerRef.current);
        dragAutoOpenTimerRef.current = null;
      }
    }, []);

    useEffect(() => () => clearDragAutoOpen(), [clearDragAutoOpen]);

    // Zone 1 quick-switch folders: show all directly when <= 4; otherwise up to 4 pinned + active unpinned
    const quickSwitchFolders = useMemo(() => {
      if (folders.length <= MAX_QUICK_PINNED) {
        return folders;
      }
      const pinned = folders.filter((f) => f.pinned);
      const selected = pinned.slice(0, MAX_QUICK_PINNED);
      if (activeFolderId !== 'all' && activeFolderId !== 'unassigned') {
        const activeFolder = folders.find((f) => f.id === activeFolderId);
        if (activeFolder && !selected.some((f) => f.id === activeFolder.id)) {
          selected.push(activeFolder);
        }
      }
      return selected;
    }, [folders, activeFolderId]);

    const showManagerTrigger =
      folders.length > MAX_QUICK_PINNED || quickSwitchFolders.length < folders.length;

    // Zone 2 grouped folders inside Folder Manager Popover
    const { pinnedList, otherList } = useMemo(() => {
      const q = normalizeFolderQuery(managerSearch);
      const matches = q
        ? folders.filter((f) => {
            const nameMatch = normalizeFolderQuery(f.name).includes(q);
            const descMatch = f.description ? normalizeFolderQuery(f.description).includes(q) : false;
            return nameMatch || descMatch;
          })
        : folders;
      const pinned: POProjectFolder[] = [];
      const other: POProjectFolder[] = [];
      for (const folder of matches) {
        if (folder.pinned) pinned.push(folder);
        else other.push(folder);
      }
      return { pinnedList: pinned, otherList: other };
    }, [folders, managerSearch]);

    // Auto-focus desktop search input when Folder Manager opens with >= 4 folders
    useEffect(() => {
      if (!managerOpen || folders.length < 4) return;
      if (typeof window !== 'undefined' && window.innerWidth < 640) return;
      const raf = requestAnimationFrame(() => {
        managerSearchRef.current?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(raf);
    }, [managerOpen, folders.length]);

    // Viewport tracking alone cannot see an anchor clipped by the horizontal
    // rail. Observe the actual intersection; partially visible controls stay open.
    const menuAnchor = menuState?.anchorEl;
    useEffect(() => {
      if (!menuAnchor || typeof IntersectionObserver === 'undefined') return;
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.target === menuAnchor && !entry.isIntersecting)) {
          setMenuState(current => current?.anchorEl === menuAnchor ? null : current);
        }
      });
      observer.observe(menuAnchor);
      return () => observer.disconnect();
    }, [menuAnchor]);

    // Outside click & Escape for per-pill quick context menu
    useEffect(() => {
      if (!menuState) return;
      const activeFolderIdForMenu = menuState.folder.id;
      const handleOutside = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (menuRef.current && target && menuRef.current.contains(target)) return;
        const triggerBtn = target?.closest?.('[data-folder-menu-trigger]') as HTMLElement | null;
        if (triggerBtn?.dataset.folderMenuTrigger === activeFolderIdForMenu) return;
        setMenuState(null);
      };
      const handleEsc = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setMenuState(null);
      };
      window.addEventListener('mousedown', handleOutside);
      window.addEventListener('keydown', handleEsc);
      return () => {
        window.removeEventListener('mousedown', handleOutside);
        window.removeEventListener('keydown', handleEsc);
      };
    }, [menuState]);

    // Outside click & Escape for Folder Manager Popover
    useEffect(() => {
      if (!managerOpen) return;
      const handleOutside = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (managerPopoverRef.current && target && managerPopoverRef.current.contains(target)) return;
        if (managerTriggerRef.current && target && managerTriggerRef.current.contains(target)) return;
        closeManager();
      };
      const handleEsc = (e: KeyboardEvent) => {
        if (e.key === 'Escape') closeManager();
      };
      window.addEventListener('mousedown', handleOutside);
      window.addEventListener('keydown', handleEsc);
      return () => {
        window.removeEventListener('mousedown', handleOutside);
        window.removeEventListener('keydown', handleEsc);
      };
    }, [managerOpen, closeManager]);

    const openFolderMenu = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>, folder: POProjectFolder) => {
        e.stopPropagation();
        setManagerOpen(false);
        if (menuState?.folder.id === folder.id) {
          setMenuState(null);
          return;
        }
        setMenuState({ folder, anchorEl: e.currentTarget });
      },
      [menuState?.folder.id]
    );

    const handleDragOver = (e: React.DragEvent, targetKey: string) => {
      if (!hasDraggedPO(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (dragOverTarget !== targetKey) {
        setDragOverTarget(targetKey);
      }
    };

    const handleDragLeave = (e: React.DragEvent, targetKey: string) => {
      if (dragOverTarget === targetKey && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDragOverTarget(null);
      }
    };

    const handleDrop = (e: React.DragEvent, targetFolderId: string | null) => {
      e.preventDefault();
      e.stopPropagation();
      clearDragAutoOpen();
      setDragOverTarget(null);
      const poIds = extractDraggedPOIds(e.dataTransfer);
      if (poIds.length > 0) {
        onDropPOsOnFolder(poIds, targetFolderId);
        if (managerOpen) {
          closeManager();
        }
      }
    };

    const handleManagerTriggerDragOver = (e: React.DragEvent) => {
      if (!hasDraggedPO(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (dragOverTarget !== '__manager__') {
        setDragOverTarget('__manager__');
      }
      if (!managerOpen && !dragAutoOpenTimerRef.current) {
        dragAutoOpenTimerRef.current = setTimeout(() => {
          dragAutoOpenTimerRef.current = null;
          setManagerOpen(true);
        }, 300);
      }
    };

    const handleManagerTriggerDragLeave = (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        clearDragAutoOpen();
        if (dragOverTarget === '__manager__') {
          setDragOverTarget(null);
        }
      }
    };

    const renderedMenu = menuState ?? lastMenuStateRef.current;

    const renderManagerFolderRow = (folder: POProjectFolder) => {
      const isActive = activeFolderId === folder.id;
      const isDragTarget = dragOverTarget === `mgr:${folder.id}`;
      const stat = folderStats[folder.id] || { total: 0, urgent: 0 };
      const urgentCount = stat.urgent;

      return (
        <div
          key={folder.id}
          onDragOver={(e) => handleDragOver(e, `mgr:${folder.id}`)}
          onDragLeave={(e) => handleDragLeave(e, `mgr:${folder.id}`)}
          onDrop={(e) => handleDrop(e, folder.id)}
          className={cn(
            'relative group/row flex items-center gap-2.5 px-2.5 h-10 rounded-[12px] transition-[background-color,color,transform,box-shadow] duration-micro ease-spring',
            isDragTarget
              ? 'ring-2 ring-[#0071e3] dark:ring-[#2997ff] bg-[#0071e3]/12 dark:bg-[#0a84ff]/20'
              : isActive
              ? 'bg-[#0071e3]/10 dark:bg-[#0a84ff]/18'
              : 'hover:bg-black/[0.045] dark:hover:bg-white/[0.07]'
          )}
        >
          <button
            type="button"
            onClick={() => {
              onSelectFolder(folder.id);
              closeManager();
            }}
            className="flex-1 min-w-0 h-full flex items-center gap-2.5 text-left cursor-pointer focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: folder.color || '#0071e3' }}
            />
            <span
              className={cn(
                'flex-1 min-w-0 truncate text-[13px]',
                isActive
                  ? 'font-semibold text-[#0066cc] dark:text-[#64d2ff]'
                  : 'font-medium text-[#1d1d1f] dark:text-[#f5f5f7]'
              )}
            >
              {folder.name}
            </span>
            <span className="shrink-0 inline-flex items-center gap-1.5">
              {urgentCount > 0 && (
                <span
                  title={`${urgentCount} đơn cần chú ý`}
                  className="shrink-0 px-1.5 py-0.5 rounded-full bg-rose-500/12 dark:bg-rose-500/20 text-[#d70015] dark:text-[#ff6961] text-[10.5px] font-semibold tabular-nums"
                >
                  {urgentCount} gấp
                </span>
              )}
              <span className="shrink-0 min-w-[22px] h-[20px] px-1.5 inline-flex items-center justify-center rounded-full bg-black/[0.055] dark:bg-white/[0.09] text-[#555558] dark:text-[#c7c7cc] text-[11px] font-semibold tabular-nums">
                {stat.total}
              </span>
              <span className="w-3.5 shrink-0 inline-flex items-center justify-center" aria-hidden="true">
                {isActive && (
                  <SFCheckmark
                    size={11}
                    className="text-[#0071e3] dark:text-[#64d2ff]"
                  />
                )}
              </span>
            </span>
          </button>

          {/* Overlaid floating quick-action buttons on desktop (zero dead whitespace when idle) */}
          <div
            className={cn(
              'absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 pl-4 rounded-r-[10px] bg-gradient-to-l from-white via-white to-transparent dark:from-[#2c2c2e] dark:via-[#2c2c2e] opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto group-focus-within/row:opacity-100 group-focus-within/row:pointer-events-auto [@media(hover:none)]:static [@media(hover:none)]:translate-y-0 [@media(hover:none)]:pl-0 [@media(hover:none)]:bg-none [@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto transition-opacity duration-micro',
              isActive && 'from-[#edf5fd] via-[#edf5fd] dark:from-[#1d2d40] dark:via-[#1d2d40]'
            )}
          >
            {onTogglePinFolder && (
              <button
                type="button"
                aria-label={folder.pinned ? `Bỏ ghim ${folder.name}` : `Ghim ${folder.name}`}
                title={folder.pinned ? 'Bỏ ghim' : 'Ghim lên thanh nhanh'}
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePinFolder(folder);
                }}
                className={cn(
                  'w-6 h-6 rounded-full inline-flex items-center justify-center cursor-pointer transition-[background-color,color,transform] duration-micro active:scale-90',
                  folder.pinned
                    ? 'text-[#f59e0b] hover:bg-amber-500/12'
                    : 'text-[#6e6e73] dark:text-[#98989f] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1]'
                )}
              >
                {folder.pinned ? <SFPinFill size={11} /> : <SFPin size={11} />}
              </button>
            )}
            <button
              type="button"
              aria-label={`Sửa thư mục ${folder.name}`}
              title="Đổi tên / Sửa"
              onClick={(e) => {
                e.stopPropagation();
                closeManager();
                onEditFolder(folder);
              }}
              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[#6e6e73] dark:text-[#98989f] hover:text-[#0071e3] dark:hover:text-[#4da6ff] hover:bg-[#0071e3]/10 cursor-pointer transition-[background-color,color,transform] duration-micro active:scale-90"
            >
              <SFPencil size={11} />
            </button>
            <button
              type="button"
              aria-label={`Xóa thư mục ${folder.name}`}
              title="Xóa thư mục"
              onClick={(e) => {
                e.stopPropagation();
                closeManager();
                onDeleteFolder(folder);
              }}
              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[#6e6e73] dark:text-[#98989f] hover:text-[#ff3b30] dark:hover:text-[#ff453a] hover:bg-[#ff3b30]/10 cursor-pointer transition-[background-color,color,transform] duration-micro active:scale-90"
            >
              <SFTrash size={11} />
            </button>
          </div>
        </div>
      );
    };

    return (
      <div
        role="region"
        aria-label="Thư mục dự án PO"
        className="w-full flex items-center justify-between gap-2 py-1"
      >
        {/* Zone 1 (Quick-Switch Pills) + Zone 2 (Folder Manager Trigger) */}
        <div className="min-w-0 flex-1 flex items-center gap-2 overflow-x-auto scrollbar-none px-0.5 py-0.5">
          {/* All POs */}
          <button
            type="button"
            aria-pressed={activeFolderId === 'all'}
            onClick={() => onSelectFolder('all')}
            className={cn(
              'inline-flex items-center gap-1.5 h-[40px] sm:h-[36px] px-3.5 rounded-full text-[12.5px] whitespace-nowrap shrink-0 select-none touch-manipulation cursor-pointer transition-[background-color,color,border-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.97]',
              activeFolderId === 'all' ? ACTIVE_PILL_CLASS : RESTING_PILL_CLASS
            )}
          >
            <SFFolderFill
              size={13}
              className={activeFolderId === 'all' ? 'text-white/90' : 'text-[#0071e3] dark:text-[#2997ff]'}
            />
            <span>Tất cả PO</span>
            <span
              className={cn(
                'min-w-[19px] h-[19px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                activeFolderId === 'all' ? ACTIVE_BADGE_CLASS : RESTING_BADGE_CLASS
              )}
            >
              {totalOrdersCount}
            </span>
          </button>

          {/* Unassigned POs (droppable to remove from folder) */}
          <button
            type="button"
            aria-pressed={activeFolderId === 'unassigned'}
            onClick={() => onSelectFolder('unassigned')}
            onDragOver={(e) => handleDragOver(e, 'unassigned')}
            onDragLeave={(e) => handleDragLeave(e, 'unassigned')}
            onDrop={(e) => handleDrop(e, null)}
            title="Các đơn PO chưa được gán thư mục (có thể kéo thả 1 hoặc nhiều PO vào đây để gỡ thư mục)"
            className={cn(
              'inline-flex items-center gap-1.5 h-[40px] sm:h-[36px] px-3.5 rounded-full text-[12.5px] whitespace-nowrap shrink-0 select-none touch-manipulation cursor-pointer transition-[background-color,color,border-color,transform,box-shadow] duration-micro ease-spring active:scale-[0.97]',
              dragOverTarget === 'unassigned'
                ? DRAG_TARGET_CLASS
                : activeFolderId === 'unassigned'
                ? ACTIVE_PILL_CLASS
                : RESTING_PILL_CLASS
            )}
          >
            <SFFolder
              size={13}
              className={activeFolderId === 'unassigned' ? 'text-white/90' : 'text-[#6e6e73] dark:text-[#98989f]'}
            />
            <span>Chưa phân loại</span>
            <span
              className={cn(
                'min-w-[19px] h-[19px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                activeFolderId === 'unassigned' ? ACTIVE_BADGE_CLASS : RESTING_BADGE_CLASS
              )}
            >
              {unassignedCount}
            </span>
          </button>

          {/* Pinned Favorites (up to 4) + Currently Active Unpinned Folder */}
          {quickSwitchFolders.map((folder) => {
            const isActive = activeFolderId === folder.id;
            const isDragTarget = dragOverTarget === folder.id;
            const stat = folderStats[folder.id] || { total: 0, urgent: 0 };
            const isMenuOpen = menuState?.folder.id === folder.id;

            return (
              <div
                key={folder.id}
                onDragOver={(e) => handleDragOver(e, folder.id)}
                onDragLeave={(e) => handleDragLeave(e, folder.id)}
                onDrop={(e) => handleDrop(e, folder.id)}
                className={cn(
                  'group inline-flex items-center h-[40px] sm:h-[36px] rounded-full shrink-0 transition-[background-color,color,transform,box-shadow] duration-micro ease-spring',
                  isDragTarget
                    ? DRAG_TARGET_CLASS
                    : isActive
                    ? ACTIVE_PILL_CLASS
                    : RESTING_PILL_CLASS
                )}
              >
                <button
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onSelectFolder(folder.id)}
                  title={folder.description ? `${folder.name}: ${folder.description}` : folder.name}
                  className="inline-flex items-center gap-1.5 h-full pl-3.5 pr-1.5 text-[12.5px] whitespace-nowrap select-none touch-manipulation cursor-pointer rounded-l-full active:scale-[0.98] transition-transform duration-micro ease-spring"
                >
                  <span
                    aria-hidden="true"
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: isActive ? '#ffffff' : (folder.color || '#0071e3') }}
                  />
                  {folder.pinned && (
                    <SFPinFill
                      size={9.5}
                      className={cn(
                        'shrink-0',
                        isActive ? 'text-white/85' : 'text-[#86868b] dark:text-[#98989f]'
                      )}
                    />
                  )}
                  <span className="max-w-[148px] truncate">{folder.name}</span>
                  <span
                    className={cn(
                      'min-w-[19px] h-[19px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                      isActive ? ACTIVE_BADGE_CLASS : RESTING_BADGE_CLASS
                    )}
                  >
                    {stat.total}
                  </span>
                </button>

                <button
                  type="button"
                  data-folder-menu-trigger={folder.id}
                  aria-label={`Tùy chọn thư mục ${folder.name}`}
                  aria-haspopup="menu"
                  aria-expanded={isMenuOpen}
                  title={`Tùy chọn thư mục ${folder.name}`}
                  onClick={(e) => openFolderMenu(e, folder)}
                  className={cn(
                    'w-7 h-7 mr-1 rounded-full inline-flex items-center justify-center shrink-0 cursor-pointer touch-manipulation active:scale-90 transition-[background-color,color,transform] duration-micro ease-spring',
                    isActive
                      ? 'text-white/85 hover:text-white hover:bg-white/18'
                      : 'text-[#86868b] dark:text-[#98989f] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1]'
                  )}
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                    <circle cx="3.25" cy="8" r="1.4" />
                    <circle cx="8" cy="8" r="1.4" />
                    <circle cx="12.75" cy="8" r="1.4" />
                  </svg>
                </button>
              </div>
            );
          })}

          {/* Zone 2: Unified Searchable Folder Picker & Manager Popover Trigger (only when > 4 folders or overflow) */}
          {showManagerTrigger && (
            <button
              ref={managerTriggerRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={managerOpen}
              aria-label={`Quản lý tất cả ${folders.length} thư mục`}
              onClick={() => {
                setMenuState(null);
                setManagerOpen((prev) => !prev);
              }}
              onDragOver={handleManagerTriggerDragOver}
              onDragLeave={handleManagerTriggerDragLeave}
              title="Mở danh sách tìm kiếm & quản lý toàn bộ thư mục (kéo PO giữ lên đây để thả vào bất kỳ thư mục nào)"
              className={cn(
                'inline-flex items-center gap-1.5 h-[40px] sm:h-[36px] px-3.5 rounded-full text-[12.5px] whitespace-nowrap shrink-0 select-none touch-manipulation cursor-pointer transition-[background-color,color,transform,box-shadow] duration-micro ease-spring active:scale-[0.97]',
                dragOverTarget === '__manager__'
                  ? DRAG_TARGET_CLASS
                  : managerOpen
                  ? 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/22 text-[#0071e3] dark:text-[#5ac8fa] font-semibold border-0'
                  : RESTING_PILL_CLASS
              )}
            >
              <SFFolder
                size={13}
                className={
                  managerOpen
                    ? 'text-[#0071e3] dark:text-[#5ac8fa]'
                    : 'text-[#0071e3] dark:text-[#2997ff]'
                }
              />
              <span>Tất cả thư mục</span>
              <span
                className={cn(
                  'min-w-[19px] h-[19px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                  managerOpen
                    ? 'bg-[#0071e3]/16 dark:bg-[#0a84ff]/28 text-[#0071e3] dark:text-[#5ac8fa]'
                    : RESTING_BADGE_CLASS
                )}
              >
                {folders.length}
              </span>
              <SFChevronDown
                size={10}
                className={cn(
                  'transition-transform duration-hover ease-spring',
                  managerOpen && 'rotate-180'
                )}
              />
            </button>
          )}
        </div>

        {/* Zone 3: Sticky Right Action (+ Thư mục mới) */}
        <button
          type="button"
          onClick={onCreateFolder}
          className="inline-flex items-center gap-1.5 h-[40px] sm:h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold text-[#0071e3] dark:text-[#409cff] bg-[#0071e3]/10 dark:bg-[#0a84ff]/16 hover:bg-[#0071e3]/16 dark:hover:bg-[#0a84ff]/24 border-0 whitespace-nowrap shrink-0 select-none touch-manipulation cursor-pointer transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97]"
        >
          <SFFolderBadgePlus size={13.5} />
          <span>Thư mục mới</span>
        </button>

        {/* Zone 2 Portal: Apple 2027 Searchable Folder Manager Popover */}
        {shouldRenderManager &&
          managerCoords &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={managerPopoverRef}
              role="dialog"
              aria-label="Quản lý thư mục dự án PO"
              style={{
                position: 'fixed',
                top: managerCoords.placement === 'bottom' ? managerCoords.top : undefined,
                bottom: managerCoords.placement === 'top' ? managerCoords.bottom : undefined,
                left: managerCoords.left,
                width: Math.min(320, managerCoords.width),
                maxHeight: Math.min(440, managerCoords.maxHeight),
                zIndex: zIndexTokens.dropdown,
                transformOrigin: `${managerCoords.originX} ${managerCoords.originY}`,
              }}
              className={cn(
                'w-[320px] max-w-[calc(100vw-2rem)] flex flex-col rounded-[20px] bg-white dark:bg-[#1c1c1e] shadow-[0_20px_54px_rgba(0,0,0,0.14),0_4px_16px_rgba(0,0,0,0.06)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.68)] overflow-hidden select-none',
                isManagerExiting
                  ? 'apple-popover-exit pointer-events-none'
                  : 'apple-popover-enter pointer-events-auto'
              )}
            >
              {/* Instant Search Bar (shown when >= 4 folders) */}
              {folders.length >= 4 && (
                <div className="p-2.5 pb-1.5">
                  <div className="relative">
                    <SFMagnifyingglass
                      size={13}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6e6e73] dark:text-[#98989f] pointer-events-none"
                    />
                    <input
                      ref={managerSearchRef}
                      type="text"
                      value={managerSearch}
                      onChange={(e) => setManagerSearch(e.target.value)}
                      placeholder="Tìm thư mục..."
                      aria-label="Tìm thư mục"
                      className="w-full h-9 pl-8 pr-3 rounded-[12px] bg-[#f5f5f7] dark:bg-[#2c2c2e] border-0 focus:bg-[#ededf0] dark:focus:bg-[#363638] apple-input-focus outline-none text-[16px] sm:text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b] dark:placeholder:text-[#98989f] transition-colors duration-micro"
                    />
                  </div>
                </div>
              )}

              {/* Grouped Folder Rows (all rows are live PO drop targets) */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain apple-thin-scrollbar p-1.5 space-y-2">
                {pinnedList.length === 0 && otherList.length === 0 ? (
                  <div className="py-6 text-center text-[12.5px] text-[#6e6e73] dark:text-[#98989f]">
                    Không tìm thấy thư mục phù hợp
                  </div>
                ) : (
                  <>
                    {pinnedList.length > 0 && (
                      <div className="space-y-0.5">
                        <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[#86868b] dark:text-[#98989f]">
                          Đã ghim
                        </div>
                        {pinnedList.map(renderManagerFolderRow)}
                      </div>
                    )}

                    {otherList.length > 0 && (
                      <div className="space-y-0.5">
                        <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[#86868b] dark:text-[#98989f]">
                          Tất cả thư mục
                        </div>
                        {otherList.map(renderManagerFolderRow)}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Sticky Bottom CTA */}
              <div className="p-2 bg-[#f5f5f7] dark:bg-[#242426]">
                <button
                  type="button"
                  onClick={() => {
                    closeManager();
                    onCreateFolder();
                  }}
                  className="w-full h-9 px-3 rounded-[12px] inline-flex items-center justify-center gap-1.5 text-[12.5px] font-semibold text-[#0071e3] dark:text-[#409cff] hover:bg-[#0071e3]/10 dark:hover:bg-[#0a84ff]/16 transition-[background-color,transform] duration-micro ease-spring active:scale-[0.98] cursor-pointer"
                >
                  <SFFolderBadgePlus size={13.5} />
                  <span>Tạo thư mục mới</span>
                </button>
              </div>
            </div>,
            document.body
          )}

        {/* Portaled Apple 2027 Per-Pill Folder Action Popover */}
        {shouldRenderMenu &&
          renderedMenu &&
          menuCoords &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Tùy chọn thư mục ${renderedMenu.folder.name}`}
              style={{
                position: 'fixed',
                left: menuCoords.left,
                width: menuCoords.width,
                maxHeight: menuCoords.maxHeight,
                ...(menuCoords.placement === 'top'
                  ? { bottom: menuCoords.bottom }
                  : { top: menuCoords.top }),
                transformOrigin: `${menuCoords.originX} ${menuCoords.originY}`,
                zIndex: zIndexTokens.dropdown,
              }}
              className={cn(
                'w-[208px] rounded-[16px] bg-white dark:bg-[#242426] shadow-fm-modal p-1.5 overflow-y-auto overscroll-contain',
                isMenuExiting ? 'apple-popover-exit pointer-events-none' : 'apple-popover-enter'
              )}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = renderedMenu.folder;
                  closeMenu();
                  onEditFolder(target);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-[13px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.09] transition-colors duration-micro cursor-pointer text-left"
              >
                <SFPencil size={13} className="text-[#0071e3] dark:text-[#2997ff] shrink-0" />
                <span className="whitespace-nowrap">Đổi tên / Sửa</span>
              </button>

              {onTogglePinFolder && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = renderedMenu.folder;
                    closeMenu();
                    onTogglePinFolder(target);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-[13px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.05] dark:hover:bg-white/[0.09] transition-colors duration-micro cursor-pointer text-left"
                >
                  {renderedMenu.folder.pinned ? (
                    <SFPin size={13} className="text-[#6e6e73] dark:text-[#a1a1a6] shrink-0" />
                  ) : (
                    <SFPinFill size={13} className="text-[#f59e0b] shrink-0" />
                  )}
                  <span className="whitespace-nowrap">{renderedMenu.folder.pinned ? 'Bỏ ghim đầu danh sách' : 'Ghim lên đầu'}</span>
                </button>
              )}

              <div className="my-1" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = renderedMenu.folder;
                  closeMenu();
                  onDeleteFolder(target);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] text-[13px] font-medium text-[#ff3b30] dark:text-[#ff453a] hover:bg-[#ff3b30]/10 dark:hover:bg-[#ff453a]/16 transition-colors duration-micro cursor-pointer text-left"
              >
                <SFTrash size={13} className="shrink-0" />
                <span className="whitespace-nowrap">Xóa thư mục</span>
              </button>
            </div>,
            document.body
          )}
      </div>
    );
  }
);

POFolderBar.displayName = 'POFolderBar';
