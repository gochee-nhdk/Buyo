import React from 'react';
import {
  SFLine3Horizontal,
  SFCheckmark,
  SFMappinAndEllipse,
  SFArrowUpRightSquare,
  SFDocumentOnClipboard,
  SFPin,
  SFPinFill,
  SFPencil,
  SFTrash,
} from 'sf-symbols-lib';
import { QuickCopyChip } from '@/components/ui/QuickCopyChip';
import { StoreItem } from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';
import { formatStoreSummary } from '../utils/storeFormat';

export interface StoreTableRowProps {
  item: StoreItem;
  isDragged: boolean;
  isDragOver: boolean;
  dropPosition: 'top' | 'bottom' | null;
  copiedKey: string | null;
  isSelected?: boolean;
  onToggleSelect?: (id: string, e: React.MouseEvent) => void;
  onToggleFavorite?: (id: string, e: React.MouseEvent) => void;
  onDragStart: (id: string, e: React.DragEvent) => void;
  onDragOver: (id: string, e: React.DragEvent) => void;
  onDragLeave: (id: string, e: React.DragEvent) => void;
  onDrop: (id: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onCopy: (text: string, label: string, key: string) => void;
  onPreviewMap: (item: StoreItem) => void;
  onEdit: (item: StoreItem) => void;
  onDelete: (item: StoreItem) => void;
}

export const StoreTableRow = React.memo<StoreTableRowProps>(({
  item,
  isDragged,
  copiedKey,
  isSelected,
  onToggleSelect,
  onToggleFavorite,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onCopy,
  onPreviewMap,
  onEdit,
  onDelete,
}) => {
  return (
    <tr
      draggable={false}
      onDragOver={(e) => onDragOver(item.id, e)}
      onDragLeave={(e) => onDragLeave(item.id, e)}
      onDrop={(e) => onDrop(item.id, e)}
      onDragEnd={onDragEnd}
      className={`apple-cv-row [contain:style] transition-[background-color,opacity] duration-180 ease-smooth group relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
        isDragged
          ? 'bg-[#0071e3]/[0.06] dark:bg-[#2997ff]/[0.1] shadow-[inset_3px_0_0_#0071e3] dark:shadow-[inset_3px_0_0_#2997ff]'
          : isSelected
          ? 'bg-[var(--fm-surface-row-selected)] hover:bg-[#dcebff] dark:hover:bg-[#1d334f] shadow-[inset_3px_0_0_#0071e3] dark:shadow-[inset_3px_0_0_#2997ff]'
          : 'bg-[var(--fm-surface-card)] hover:bg-[var(--fm-surface-row-hover)]'
      }`}
    >
      {/* Selection Checkbox */}
      <td className="w-11 min-w-[44px] pl-4 pr-2 py-3 text-center">
        {onToggleSelect && (
          <input
            type="checkbox"
            checked={!!isSelected}
            aria-label={`Chọn cửa hàng ${item.storeCode}`}
            onChange={(e) => onToggleSelect(item.id, e as unknown as React.MouseEvent)}
            className="w-4 h-4 rounded-[5px] text-[#0071e3] dark:text-[#2997ff] border-black/20 dark:border-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] focus-visible:ring-offset-1 cursor-pointer active:scale-90 transition-transform duration-150 ease-spring touch-manipulation align-middle"
            title="Chọn để thao tác hàng loạt (Xóa hoặc quản lý)"
          />
        )}
      </td>

      {/* Store Code + 1-Tap Apple Pin */}
      <td className="px-4 py-3 font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] min-w-[120px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            data-drag-handle="true"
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
              aria-label={item.favorite ? 'Bỏ ghim cửa hàng' : 'Ghim cửa hàng lên đầu'}
              aria-pressed={!!item.favorite}
              title={item.favorite ? 'Đã ghim lên đầu • Bấm để bỏ ghim' : 'Ghim lên đầu danh sách'}
              className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-[transform,opacity,background-color,color] duration-180 ease-spring active:scale-85 cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
                item.favorite
                  ? 'opacity-100 bg-[#FF9F0A]/[0.14] hover:bg-[#FF9F0A]/[0.24] text-[#D97706] dark:text-[#FFB340]'
                  : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [@media(hover:none)]:scale-100 scale-90 group-hover:scale-100 text-[#8e8e93] hover:text-[#D97706] dark:hover:text-[#FFB340] hover:bg-[#FF9F0A]/[0.12]'
              }`}
            >
              {item.favorite ? (
                <SFPinFill size={11.5} className="apple-pin-pop" />
              ) : (
                <SFPin size={11.5} className="rotate-[32deg]" />
              )}
            </button>
          )}
          <QuickCopyChip
            value={item.storeCode || ''}
            label="mã cửa hàng"
            size="sm"
            className={isDragged ? 'opacity-45' : undefined}
            title={`Nhấn để sao chép Mã cửa hàng: ${item.storeCode}`}
            copied={copiedKey === `store-code-${item.id}`}
            onCopy={() => onCopy(item.storeCode || '', 'mã cửa hàng', `store-code-${item.id}`)}
          />
          {isDragged && (
            <span className="shrink-0 text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/20 text-[#0071e3] dark:text-[#2997ff] whitespace-nowrap">
              Đang di chuyển
            </span>
          )}
        </div>
      </td>

      {/* Address (Unified QuickCopyChip) */}
      <td className="px-3.5 py-3 min-w-0">
        <QuickCopyChip
          value={item.address || ''}
          label="địa chỉ"
          size="sm"
          mono={false}
          className="font-[450] text-left max-w-full"
          textClassName="truncate max-w-full"
          title={`Nhấn để sao chép địa chỉ: ${item.address}`}
          copied={copiedKey === `store-${item.id}`}
          onCopy={() => onCopy(item.address || '', 'địa chỉ', `store-${item.id}`)}
        />
      </td>

      {/* Type */}
      <td className="px-3.5 py-3 w-[120px] whitespace-nowrap">
        {item.type ? (
          <span className="text-[11.5px] px-2.5 py-[3px] rounded-full bg-black/[0.055] dark:bg-white/[0.1] text-[#424245] dark:text-[#d1d1d6] font-medium inline-block truncate max-w-[100px]" title={item.type}>
            {item.type}
          </span>
        ) : (
          <span className="text-xs text-[#6e6e73] dark:text-[#98989f]">-</span>
        )}
      </td>

      {/* Google Maps Link / In-app Preview */}
      <td className="px-3.5 py-3 w-[164px] whitespace-nowrap">
        {item.googleMaps || item.address ? (
          (() => {
            const externalMapsUrl =
              sanitizeUrl(item.googleMaps) ||
              (item.address
                ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.address)}`
                : '');
            return (
              <div className="inline-flex items-center gap-1.5 flex-nowrap">
                <button
                  type="button"
                  onClick={() => onPreviewMap(item)}
                  className="group/map inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0 bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64d2ff] hover:bg-[#0071e3] dark:hover:bg-[#0a84ff] hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-200 ease-spring cursor-pointer touch-manipulation"
                  title="Xem trước bản đồ Google Maps trong ứng dụng"
                >
                  <SFMappinAndEllipse size={11} className="transition-transform duration-200 ease-spring group-hover/map:scale-110 shrink-0" />
                  <span className="whitespace-nowrap">Xem bản đồ</span>
                </button>
                {externalMapsUrl && (
                  <a
                    href={externalMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    draggable={false}
                    aria-label={`Mở Google Maps của ${item.storeCode} trong tab mới`}
                    className="w-6.5 h-6.5 rounded-full flex items-center justify-center text-[#5c5c61] dark:text-[#a1a1a6] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 active:bg-black/10 dark:active:bg-white/20 transition-[transform,opacity,background-color,border-color,color] duration-150 shrink-0 touch-manipulation [-webkit-user-drag:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa]"
                    title="Mở trang Google Maps ngoài tab mới"
                  >
                    <SFArrowUpRightSquare size={12} className="opacity-85 hover:opacity-100" />
                  </a>
                )}
              </div>
            );
          })()
        ) : (
          <span className="text-xs text-[#6e6e73] dark:text-[#98989f]">Chưa có vị trí</span>
        )}
      </td>

      {/* Actions */}
      <td
        className={`sticky right-0 z-10 px-3 sm:px-4 py-2.5 text-right whitespace-nowrap w-[120px] border-l border-black/[0.05] dark:border-white/[0.07] transition-colors duration-180 ease-smooth ${
          isDragged
            ? 'bg-[#f0f6fd] dark:bg-[#17202c] opacity-55'
            : isSelected
            ? 'bg-[var(--fm-surface-row-selected)] group-hover:bg-[#dcebff] dark:group-hover:bg-[#1d334f]'
            : 'bg-[var(--fm-surface-card)] group-hover:bg-[var(--fm-surface-row-hover)]'
        }`}
      >
        <div className="inline-flex items-center justify-end gap-1 opacity-95 group-hover:opacity-100 transition-opacity duration-150">
          <button
            type="button"
            onClick={() => onCopy(formatStoreSummary(item), 'thông tin cửa hàng', `store-summary-${item.id}`)}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,background-color,color] duration-micro ease-spring active:scale-90 touch-manipulation cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 ${
              copiedKey === `store-summary-${item.id}`
                ? 'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#0f7a3a] dark:text-[#5de47a]'
                : 'text-[#5c5c61] dark:text-[#a1a1a6] hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#2997ff]/[0.15] hover:text-[#0066cc] dark:hover:text-[#5ac8fa]'
            }`}
            title="Sao chép chuẩn Zalo/Email ([Mã CH] - Địa chỉ - Link Maps)"
            aria-label="Sao chép thông tin chuẩn cửa hàng"
          >
            {copiedKey === `store-summary-${item.id}` ? (
              <SFCheckmark size={14} className="text-[#34c759] dark:text-[#5de47a] transition-transform duration-micro ease-spring scale-105" />
            ) : (
              <SFDocumentOnClipboard size={14.5} />
            )}
          </button>
          <button
            type="button"
            onClick={() => onEdit(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white transition-[transform,opacity,background-color,border-color,color] duration-150 active:scale-90 touch-manipulation cursor-pointer"
            title="Chỉnh sửa"
            aria-label="Chỉnh sửa"
          >
            <SFPencil size={15} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-rose-500/10 active:bg-rose-500/20 active:text-rose-700 text-[#76767b] hover:text-rose-600 transition-[transform,opacity,background-color,border-color,color] duration-150 active:scale-90 touch-manipulation cursor-pointer"
            title="Xóa cửa hàng"
            aria-label="Xóa cửa hàng"
          >
            <SFTrash size={15} />
          </button>
        </div>
      </td>
    </tr>
  );
});

StoreTableRow.displayName = 'StoreTableRow';
