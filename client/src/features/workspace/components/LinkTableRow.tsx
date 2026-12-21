import React, { useRef } from 'react';
import {
  SFLine3Horizontal,
  SFArrowUpRightSquare,
  SFCheckmark,
  SFSquareOnSquare,
  SFPin,
  SFPinFill,
  SFPencil,
  SFTrash,
} from 'sf-symbols-lib';
import { LinkItem } from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';

export interface LinkTableRowProps {
  item: LinkItem;
  isDragged: boolean;
  isDragOver: boolean;
  dropPosition: 'top' | 'bottom' | null;
  copiedKey: string | null;
  isSelected?: boolean;
  isLastPinned?: boolean;
  onToggleSelect?: (id: string, e: React.MouseEvent) => void;
  onToggleFavorite?: (id: string, e: React.MouseEvent) => void;
  onDragStart: (id: string, e: React.DragEvent) => void;
  onDragOver: (id: string, e: React.DragEvent) => void;
  onDragLeave: (id: string, e: React.DragEvent) => void;
  onDrop: (id: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onCopy: (text: string, label: string, key: string) => void;
  onEdit: (item: LinkItem) => void;
  onDelete: (item: LinkItem) => void;
}

export const LinkTableRow = React.memo<LinkTableRowProps>(({
  item,
  isDragged,
  copiedKey,
  isSelected,
  isLastPinned,
  onToggleSelect,
  onToggleFavorite,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onCopy,
  onEdit,
  onDelete,
}) => {
  const dragHandlePressedRef = useRef(false);

  return (
    <tr
      draggable={false}
      onDragOver={(e) => onDragOver(item.id, e)}
      onDragLeave={(e) => onDragLeave(item.id, e)}
      onDrop={(e) => onDrop(item.id, e)}
      onDragEnd={() => {
        dragHandlePressedRef.current = false;
        onDragEnd();
      }}
      className={`content-auto transition-[background-color,box-shadow,opacity] duration-180 ease-smooth group relative ${
        isDragged
          ? 'bg-[#0071e3]/[0.06] dark:bg-[#2997ff]/[0.1] shadow-[inset_3px_0_0_#0071e3] dark:shadow-[inset_3px_0_0_#2997ff]'
          : isSelected
          ? 'bg-[#ebf3fc] dark:bg-[#172536] shadow-[inset_3px_0_0_#0071e3] dark:shadow-[inset_3px_0_0_#2997ff]'
          : item.favorite
          ? isLastPinned
            ? 'bg-[#fffcf4] dark:bg-[#1e1b13] hover:bg-[#fff7e6] dark:hover:bg-[#272216] shadow-[inset_3px_0_0_#FF9F0A,inset_0_-1.5px_0_rgba(255,159,10,0.28)] dark:shadow-[inset_3px_0_0_#FFB340,inset_0_-1.5px_0_rgba(255,179,64,0.28)]'
            : 'bg-[#fffcf4] dark:bg-[#1e1b13] hover:bg-[#fff7e6] dark:hover:bg-[#272216] shadow-[inset_3px_0_0_#FF9F0A] dark:shadow-[inset_3px_0_0_#FFB340]'
          : 'bg-white dark:bg-[#141418] hover:bg-[#f6f7fa] dark:hover:bg-[#1c1c22]'
      }`}
    >
      {/* Selection Checkbox */}
      <td className="w-10 px-2 py-3 text-center">
        {onToggleSelect && (
          <input
            type="checkbox"
            checked={!!isSelected}
            onChange={(e) => onToggleSelect(item.id, e as unknown as React.MouseEvent)}
            className="w-4 h-4 rounded-[5px] text-[#0071e3] dark:text-[#2997ff] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-150 ease-spring touch-manipulation align-middle"
            title="Chọn để thao tác hàng loạt (Xóa hoặc quản lý)"
          />
        )}
      </td>

      {/* Hang Muc + 1-Tap Apple Pin */}
      <td className="px-4 py-3 font-semibold text-[#1d1d1f] dark:text-white min-w-[160px] max-w-[260px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            data-drag-handle="true"
            onMouseDown={() => { dragHandlePressedRef.current = true; }}
            onMouseUp={() => { dragHandlePressedRef.current = false; }}
            onPointerDown={() => { dragHandlePressedRef.current = true; }}
            onPointerUp={() => { dragHandlePressedRef.current = false; }}
            className={`w-6 h-6 flex items-center justify-center rounded-md cursor-grab active:cursor-grabbing transition-[transform,opacity,color,background-color] duration-150 ease-spring touch-none select-none shrink-0 ${
              isDragged
                ? 'opacity-100 text-[#0071e3] dark:text-[#2997ff] bg-[#0071e3]/12 dark:bg-[#2997ff]/20'
                : 'opacity-30 group-hover:opacity-80 hover:opacity-100 text-[#8e8e93] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/[0.04] dark:hover:bg-white/[0.07]'
            }`}
            title="Kéo thả để sắp xếp thứ tự tùy ý (hoặc Alt + ↑ / ↓)"
          >
            <SFLine3Horizontal size={12.5} />
          </span>

          {onToggleFavorite && (
            <button
              type="button"
              onClick={(e) => onToggleFavorite(item.id, e)}
              aria-label={item.favorite ? 'Bỏ ghim liên kết' : 'Ghim liên kết lên đầu'}
              aria-pressed={!!item.favorite}
              title={item.favorite ? 'Đã ghim lên đầu • Bấm để bỏ ghim' : 'Ghim lên đầu danh sách'}
              className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-[transform,opacity,background-color,color] duration-180 ease-spring active:scale-85 cursor-pointer touch-manipulation ${
                item.favorite
                  ? 'opacity-100 bg-[#FF9F0A]/[0.14] hover:bg-[#FF9F0A]/[0.24] text-[#D97706] dark:text-[#FFB340]'
                  : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 scale-90 group-hover:scale-100 text-[#8e8e93] hover:text-[#D97706] dark:hover:text-[#FFB340] hover:bg-[#FF9F0A]/[0.12]'
              }`}
            >
              {item.favorite ? (
                <SFPinFill size={11.5} className="apple-pin-pop" />
              ) : (
                <SFPin size={11.5} className="rotate-[32deg]" />
              )}
            </button>
          )}

          <span
            className={`truncate tracking-[-0.01em] transition-opacity duration-150 ${isDragged ? 'opacity-45' : ''}`}
            title={item.hangMuc}
          >
            {item.hangMuc}
          </span>

          {isDragged && (
            <span className="shrink-0 text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/20 text-[#0071e3] dark:text-[#2997ff] whitespace-nowrap">
              Đang di chuyển
            </span>
          )}
        </div>
      </td>

      {/* Link 1-Click Action */}
      <td className="px-3.5 py-3 min-w-[130px]">
        {sanitizeUrl(item.link) ? (
          <div className="flex items-center gap-1.5">
            <a
              href={sanitizeUrl(item.link)}
              target="_blank"
              rel="noopener noreferrer"
              className="group/link inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold transition-[transform,background-color,border-color,color,box-shadow] duration-180 ease-spring active:scale-[0.95] hover:scale-[1.02] cursor-pointer bg-white/85 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.16] text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0071e3] dark:hover:text-[#2997ff] border border-black/[0.08] dark:border-white/12 shadow-[0_1px_2px_rgba(0,0,0,0.04),inset_0_0.5px_0_rgba(255,255,255,0.9)] hover:shadow-[0_4px_12px_rgba(0,113,227,0.16)] touch-manipulation"
              title="Mở liên kết trong tab mới"
            >
              <span>Mở link</span>
              <span className="w-3.5 h-3.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/20 flex items-center justify-center text-[#0071e3] dark:text-[#2997ff] group-hover/link:bg-[#0071e3] group-hover/link:text-white transition-[background-color,color,transform] duration-180 ease-spring group-hover/link:translate-x-[0.5px] group-hover/link:-translate-y-[0.5px] shrink-0">
                <SFArrowUpRightSquare size={9.5} />
              </span>
            </a>
            <button
              type="button"
              onClick={() => onCopy(item.link, 'đường dẫn', `link-${item.id}`)}
              className="w-6.5 h-6.5 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/[0.05] dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 transition-[transform,background-color,color] duration-150 ease-spring active:scale-85 cursor-pointer shrink-0 touch-manipulation"
              title="Sao chép link"
              aria-label="Sao chép link"
            >
              {copiedKey === `link-${item.id}` ? (
                <SFCheckmark size={13.5} className="text-[#34c759]" />
              ) : (
                <SFSquareOnSquare size={12.5} className="opacity-75 hover:opacity-100 transition-opacity duration-150" />
              )}
            </button>
          </div>
        ) : (
          <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
            Chưa có URL
          </span>
        )}
      </td>

      {/* Category */}
      <td className="px-3.5 py-3 min-w-[110px]">
        {item.category ? (
          <span
            className="text-[11.5px] px-2.5 py-[3px] rounded-full bg-black/[0.045] dark:bg-white/[0.08] text-[#515154] dark:text-[#b0b0b5] font-medium border border-black/[0.05] dark:border-white/[0.08] truncate inline-block max-w-[140px]"
            title={item.category}
          >
            {item.category}
          </span>
        ) : (
          <span className="text-xs text-[#a1a1a6] opacity-50">—</span>
        )}
      </td>

      {/* Note */}
      <td className="px-3.5 py-3 text-[#6e6e73] dark:text-[#98989d] min-w-[130px] max-w-[260px] select-text">
        <span className="truncate block select-text" title={item.note || ''}>
          {item.note || <span className="opacity-40 text-xs select-none">—</span>}
        </span>
      </td>

      {/* Actions */}
      <td
        className={`sticky right-0 z-10 px-3 sm:px-4 py-2.5 text-right whitespace-nowrap w-[96px] min-w-[96px] border-l border-black/[0.05] dark:border-white/[0.07] transition-colors duration-180 ease-smooth ${
          isDragged
            ? 'bg-[#f0f6fd] dark:bg-[#17202c] opacity-55'
            : isSelected
            ? 'bg-[#ebf3fc] dark:bg-[#172536]'
            : item.favorite
            ? isLastPinned
              ? 'bg-[#fffcf4] dark:bg-[#1e1b13] group-hover:bg-[#fff7e6] dark:group-hover:bg-[#272216] shadow-[inset_0_-1.5px_0_rgba(255,159,10,0.28)] dark:shadow-[inset_0_-1.5px_0_rgba(255,179,64,0.28)]'
              : 'bg-[#fffcf4] dark:bg-[#1e1b13] group-hover:bg-[#fff7e6] dark:group-hover:bg-[#272216]'
            : 'bg-white dark:bg-[#141418] group-hover:bg-[#f6f7fa] dark:group-hover:bg-[#1c1c22]'
        }`}
      >
        <div className="inline-flex items-center justify-end gap-0.5 opacity-80 group-hover:opacity-100 transition-opacity duration-150">
          <button
            type="button"
            onClick={() => onEdit(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/[0.06] dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white transition-[transform,background-color,color] duration-150 ease-spring active:scale-90 touch-manipulation cursor-pointer"
            title="Chỉnh sửa"
            aria-label="Chỉnh sửa"
          >
            <SFPencil size={14.5} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-rose-500/10 active:bg-rose-500/20 active:text-rose-700 text-[#76767b] hover:text-rose-600 transition-[transform,background-color,color] duration-150 ease-spring active:scale-90 touch-manipulation cursor-pointer"
            title="Xóa link"
            aria-label="Xóa link"
          >
            <SFTrash size={14.5} />
          </button>
        </div>
      </td>
    </tr>
  );
});

LinkTableRow.displayName = 'LinkTableRow';
