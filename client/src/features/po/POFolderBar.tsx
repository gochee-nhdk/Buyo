import React, { useState } from 'react';
import {
  SFFolder,
  SFFolderBadgePlus,
  SFFolderFill,
  SFPencil,
  SFPinFill,
  SFTrash,
} from '@/components/ui/AppleIcon';
import { cn } from '@/lib/utils';
import type { POFolderFilterId, POProjectFolder } from '@/types/po';

export const PO_DRAG_MIME = 'application/x-buyo-po-id';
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
  onDeleteFolder: (folder: POProjectFolder) => void;
  onDropPOOnFolder: (poId: string, targetFolderId: string | null) => void;
}

function extractDraggedPOId(dt: DataTransfer): string | null {
  const custom = dt.getData(PO_DRAG_MIME);
  if (custom) return custom.trim();
  const text = dt.getData('text/plain');
  if (text && text.startsWith(PO_DRAG_TEXT_PREFIX)) {
    return text.slice(PO_DRAG_TEXT_PREFIX.length).trim();
  }
  return null;
}

function hasDraggedPO(dt: DataTransfer): boolean {
  const types = Array.from(dt.types || []);
  return types.includes(PO_DRAG_MIME) || types.includes('text/plain');
}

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
    onDeleteFolder,
    onDropPOOnFolder,
  }) => {
    const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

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
      const poId = extractDraggedPOId(e.dataTransfer);
      if (poId) {
        onDropPOOnFolder(poId, targetFolderId);
      }
    };

    return (
      <div
        role="region"
        aria-label="Thư mục dự án PO"
        className="w-full overflow-x-auto scrollbar-none py-0.5"
      >
        <div className="inline-flex min-w-full sm:min-w-0 items-center gap-1.5 px-0.5">
          {/* All POs */}
          <button
            type="button"
            aria-pressed={activeFolderId === 'all'}
            onClick={() => onSelectFolder('all')}
            className={cn(
              'inline-flex items-center gap-1.5 h-[34px] px-3 rounded-full text-[12.5px] whitespace-nowrap shrink-0 select-none touch-manipulation cursor-pointer transition-[background-color,color,transform,box-shadow] duration-micro ease-spring active:scale-[0.97]',
              activeFolderId === 'all'
                ? 'bg-[#1d1d1f] dark:bg-[#f5f5f7] text-white dark:text-[#1d1d1f] font-semibold shadow-xs'
                : 'bg-[var(--fm-surface-card)] text-[#1d1d1f] dark:text-[#f5f5f7] font-medium shadow-[0_1px_2px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.07)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_0_0_1px_rgba(255,255,255,0.09)] hover:bg-[var(--fm-surface-row-hover)]'
            )}
          >
            <SFFolderFill size={13} className={activeFolderId === 'all' ? 'opacity-90' : 'text-[#0071e3] dark:text-[#2997ff]'} />
            <span>Tất cả PO</span>
            <span
              className={cn(
                'min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                activeFolderId === 'all'
                  ? 'bg-white/20 dark:bg-black/15 text-current'
                  : 'bg-black/[0.06] dark:bg-white/[0.1] text-[#555558] dark:text-[#c7c7cc]'
              )}
            >
              {totalOrdersCount}
            </span>
          </button>

          {/* Unassigned POs (also droppable to remove from folder) */}
          <button
            type="button"
            aria-pressed={activeFolderId === 'unassigned'}
            onClick={() => onSelectFolder('unassigned')}
            onDragOver={(e) => handleDragOver(e, 'unassigned')}
            onDragLeave={(e) => handleDragLeave(e, 'unassigned')}
            onDrop={(e) => handleDrop(e, null)}
            title="Các đơn PO chưa được gán thư mục (có thể kéo thả PO vào đây để gỡ thư mục)"
            className={cn(
              'inline-flex items-center gap-1.5 h-[34px] px-3 rounded-full text-[12.5px] whitespace-nowrap shrink-0 select-none touch-manipulation cursor-pointer transition-[background-color,color,transform,box-shadow] duration-micro ease-spring active:scale-[0.97]',
              dragOverTarget === 'unassigned'
                ? 'bg-[#0071e3]/14 dark:bg-[#0a84ff]/24 text-[#0066cc] dark:text-[#64d2ff] font-semibold ring-2 ring-[#0071e3] scale-[1.02]'
                : activeFolderId === 'unassigned'
                ? 'bg-[#1d1d1f] dark:bg-[#f5f5f7] text-white dark:text-[#1d1d1f] font-semibold shadow-xs'
                : 'bg-[var(--fm-surface-card)] text-[#515154] dark:text-[#c7c7cc] font-medium shadow-[0_1px_2px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.07)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_0_0_1px_rgba(255,255,255,0.09)] hover:bg-[var(--fm-surface-row-hover)] hover:text-[#1d1d1f] dark:hover:text-[#f5f5f7]'
            )}
          >
            <SFFolder size={13} className="opacity-75" />
            <span>Chưa phân loại</span>
            <span
              className={cn(
                'min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                activeFolderId === 'unassigned'
                  ? 'bg-white/20 dark:bg-black/15 text-current'
                  : 'bg-black/[0.06] dark:bg-white/[0.1] text-[#555558] dark:text-[#c7c7cc]'
              )}
            >
              {unassignedCount}
            </span>
          </button>

          {/* User Project Folders */}
          {folders.map((folder) => {
            const isActive = activeFolderId === folder.id;
            const isDragTarget = dragOverTarget === folder.id;
            const stat = folderStats[folder.id] || { total: 0, urgent: 0 };
            return (
              <div
                key={folder.id}
                onDragOver={(e) => handleDragOver(e, folder.id)}
                onDragLeave={(e) => handleDragLeave(e, folder.id)}
                onDrop={(e) => handleDrop(e, folder.id)}
                className={cn(
                  'group inline-flex items-center h-[34px] rounded-full shrink-0 transition-[background-color,color,transform,box-shadow] duration-micro ease-spring',
                  isDragTarget
                    ? 'bg-[#0071e3]/14 dark:bg-[#0a84ff]/24 ring-2 ring-[#0071e3] scale-[1.03]'
                    : isActive
                    ? 'bg-[#edf5ff] dark:bg-[#13263d] shadow-[0_1px_3px_rgba(0,113,227,0.12),0_0_0_1.5px_rgba(0,113,227,0.45)] dark:shadow-[0_1px_4px_rgba(0,0,0,0.4),0_0_0_1.5px_rgba(41,151,255,0.55)]'
                    : 'bg-[var(--fm-surface-card)] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.07)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_0_0_1px_rgba(255,255,255,0.09)] hover:bg-[var(--fm-surface-row-hover)]'
                )}
              >
                <button
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onSelectFolder(folder.id)}
                  title={folder.description ? `${folder.name}: ${folder.description}` : folder.name}
                  className={cn(
                    'inline-flex items-center gap-1.5 h-full pl-3 pr-2.5 text-[12.5px] whitespace-nowrap select-none touch-manipulation cursor-pointer rounded-l-full',
                    !isActive && 'rounded-r-full',
                    isActive
                      ? 'font-semibold text-[#0055b3] dark:text-[#64d2ff]'
                      : 'font-medium text-[#1d1d1f] dark:text-[#f5f5f7]'
                  )}
                >
                  <SFFolderFill size={13} style={{ color: folder.color || '#0071e3' }} className="shrink-0" />
                  {folder.pinned && (
                    <SFPinFill size={9.5} className="text-[#86868b] dark:text-[#98989f] shrink-0" />
                  )}
                  <span className="max-w-[140px] truncate">{folder.name}</span>
                  <span
                    className={cn(
                      'min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                      isActive
                        ? 'bg-[#0071e3]/15 dark:bg-[#2997ff]/22 text-[#0055b3] dark:text-[#64d2ff]'
                        : 'bg-black/[0.06] dark:bg-white/[0.1] text-[#555558] dark:text-[#c7c7cc]'
                    )}
                  >
                    {stat.total}
                  </span>
                  {stat.urgent > 0 && (
                    <span
                      title={`${stat.urgent} đơn cần xử lý gấp`}
                      className="w-2 h-2 rounded-full bg-[#ff3b30] dark:bg-[#ff453a] shrink-0"
                    />
                  )}
                </button>

                {isActive && (
                  <div className="inline-flex items-center gap-0.5 pr-1.5 pl-0.5 border-l border-[#0071e3]/18 dark:border-[#2997ff]/25">
                    <button
                      type="button"
                      onClick={() => onEditFolder(folder)}
                      title={`Sửa thư mục ${folder.name}`}
                      aria-label={`Sửa thư mục ${folder.name}`}
                      className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[#0066cc] dark:text-[#64d2ff] hover:bg-[#0071e3]/15 dark:hover:bg-[#2997ff]/25 active:scale-90 transition-[background-color,transform] duration-micro cursor-pointer"
                    >
                      <SFPencil size={11} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteFolder(folder)}
                      title={`Xoá thư mục ${folder.name} (giữ nguyên toàn bộ đơn PO)`}
                      aria-label={`Xoá thư mục ${folder.name}`}
                      className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[#d70015] dark:text-[#ff6961] hover:bg-[#ff3b30]/14 dark:hover:bg-[#ff453a]/22 active:scale-90 transition-[background-color,transform] duration-micro cursor-pointer"
                    >
                      <SFTrash size={11} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {/* Create Folder CTA */}
          <button
            type="button"
            onClick={onCreateFolder}
            className="inline-flex items-center gap-1.5 h-[34px] px-3 rounded-full text-[12.5px] font-semibold text-[#0066cc] dark:text-[#2997ff] bg-[#0071e3]/[0.08] dark:bg-[#0a84ff]/[0.16] hover:bg-[#0071e3]/[0.14] dark:hover:bg-[#0a84ff]/[0.24] whitespace-nowrap shrink-0 select-none touch-manipulation cursor-pointer transition-[background-color,transform] duration-micro ease-spring active:scale-[0.97]"
          >
            <SFFolderBadgePlus size={13.5} />
            <span>Thư mục mới</span>
          </button>
        </div>
      </div>
    );
  }
);

POFolderBar.displayName = 'POFolderBar';
