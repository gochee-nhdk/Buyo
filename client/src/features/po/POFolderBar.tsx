import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  SFFolder,
  SFFolderBadgePlus,
  SFFolderFill,
  SFPencil,
  SFPin,
  SFPinFill,
  SFTrash,
} from '@/components/ui/AppleIcon';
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
      top?: number;
      bottom?: number;
      right: number;
      placement: 'bottom' | 'top';
    } | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const lastMenuStateRef = useRef(menuState);
    if (menuState) {
      lastMenuStateRef.current = menuState;
    }

    const { shouldRender: shouldRenderMenu, isExiting: isMenuExiting } = useAnimatedPresence(
      Boolean(menuState),
      150
    );

    const closeMenu = useCallback(() => setMenuState(null), []);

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
      const handleScroll = () => setMenuState(null);

      window.addEventListener('mousedown', handleOutside);
      window.addEventListener('keydown', handleEsc);
      window.addEventListener('resize', handleScroll);
      window.addEventListener('scroll', handleScroll, true);
      return () => {
        window.removeEventListener('mousedown', handleOutside);
        window.removeEventListener('keydown', handleEsc);
        window.removeEventListener('resize', handleScroll);
        window.removeEventListener('scroll', handleScroll, true);
      };
    }, [menuState]);

    const openFolderMenu = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>, folder: POProjectFolder) => {
        e.stopPropagation();
        if (menuState?.folder.id === folder.id) {
          setMenuState(null);
          return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const popoverHeight = 148;
        const margin = 12;
        const right = Math.max(margin, window.innerWidth - rect.right);
        const fitsBelow = rect.bottom + 6 + popoverHeight <= window.innerHeight - margin;
        const placement: 'bottom' | 'top' =
          fitsBelow || rect.top < popoverHeight + margin ? 'bottom' : 'top';
        const top =
          placement === 'bottom'
            ? Math.min(rect.bottom + 6, Math.max(margin, window.innerHeight - popoverHeight - margin))
            : undefined;
        const bottom =
          placement === 'top'
            ? Math.max(margin, window.innerHeight - rect.top + 6)
            : undefined;
        setMenuState({ folder, top, bottom, right, placement });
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
      setDragOverTarget(null);
      const poIds = extractDraggedPOIds(e.dataTransfer);
      if (poIds.length > 0) {
        onDropPOsOnFolder(poIds, targetFolderId);
      }
    };

    const renderedMenu = menuState ?? lastMenuStateRef.current;

    return (
      <div
        role="region"
        aria-label="Thư mục dự án PO"
        className="w-full overflow-x-auto scrollbar-none py-1"
      >
        <div className="inline-flex min-w-full sm:min-w-0 items-center gap-2 px-0.5">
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

          {/* User Project Folders (Unified Apple 2027 Pills with Stable Width) */}
          {folders.map((folder) => {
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
                    className={cn(
                      'w-2 h-2 rounded-full shrink-0',
                      isActive ? 'ring-1 ring-white/80' : ''
                    )}
                    style={{ backgroundColor: folder.color || '#0071e3' }}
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

          {/* Create Folder CTA */}
          <button
            type="button"
            onClick={onCreateFolder}
            className="inline-flex items-center gap-1.5 h-[40px] sm:h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold text-[#0071e3] dark:text-[#409cff] bg-[#0071e3]/10 dark:bg-[#0a84ff]/16 hover:bg-[#0071e3]/16 dark:hover:bg-[#0a84ff]/24 border-0 whitespace-nowrap shrink-0 select-none touch-manipulation cursor-pointer transition-[background-color,color,transform] duration-micro ease-spring active:scale-[0.97]"
          >
            <SFFolderBadgePlus size={13.5} />
            <span>Thư mục mới</span>
          </button>
        </div>

        {/* Portaled Apple 2027 Folder Action Popover */}
        {shouldRenderMenu &&
          renderedMenu &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Tùy chọn thư mục ${renderedMenu.folder.name}`}
              style={{
                position: 'fixed',
                right: renderedMenu.right,
                ...(renderedMenu.placement === 'top'
                  ? { bottom: renderedMenu.bottom }
                  : { top: renderedMenu.top }),
                zIndex: zIndexTokens.dropdown,
              }}
              className={cn(
                'w-[208px] rounded-[16px] bg-white dark:bg-[#242426] border border-black/[0.08] dark:border-white/[0.12] shadow-fm-modal p-1.5',
                renderedMenu.placement === 'top' ? 'origin-bottom-right' : 'origin-top-right',
                isMenuExiting ? 'apple-popover-exit' : 'apple-popover-enter'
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

              <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />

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
