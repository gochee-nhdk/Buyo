import React, { useRef } from 'react';
import {
  SFLine3Horizontal,
  SFCheckmark,
  SFSquareOnSquare,
  SFEye,
  SFEyeSlash,
  SFArrowUpRightSquare,
  SFKey,
  SFPin,
  SFPinFill,
  SFPencil,
  SFTrash,
} from 'sf-symbols-lib';
import { AccountItem } from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';

export interface AccountTableRowProps {
  item: AccountItem;
  isDragged: boolean;
  isDragOver: boolean;
  dropPosition: 'top' | 'bottom' | null;
  copiedKey: string | null;
  showPassword: boolean;
  isSelected?: boolean;
  isLastPinned?: boolean;
  onToggleSelect?: (id: string, e: React.MouseEvent) => void;
  onToggleFavorite?: (id: string, e: React.MouseEvent) => void;
  onTogglePassword: (id: string) => void;
  onDragStart: (id: string, e: React.DragEvent) => void;
  onDragOver: (id: string, e: React.DragEvent) => void;
  onDragLeave: (id: string, e: React.DragEvent) => void;
  onDrop: (id: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onCopy: (text: string, label: string, key: string) => void;
  onEdit: (item: AccountItem) => void;
  onDelete: (item: AccountItem) => void;
}

export const AccountTableRow = React.memo<AccountTableRowProps>(({
  item,
  isDragged,
  copiedKey,
  showPassword,
  isSelected,
  isLastPinned,
  onToggleSelect,
  onToggleFavorite,
  onTogglePassword,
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

      {/* Software + 1-Tap Apple Pin */}
      <td className="px-4 py-3 font-semibold text-[#1d1d1f] dark:text-white min-w-[140px] max-w-[180px]">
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
              aria-label={item.favorite ? 'Bỏ ghim tài khoản' : 'Ghim tài khoản lên đầu'}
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
          <span className={`truncate tracking-[-0.01em] transition-opacity duration-150 ${isDragged ? 'opacity-45' : ''}`} title={item.software}>{item.software}</span>
          {isDragged && (
            <span className="shrink-0 text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/20 text-[#0071e3] dark:text-[#2997ff] whitespace-nowrap">
              Đang di chuyển
            </span>
          )}
        </div>
      </td>

      {/* Username (Apple 1-Click Copy Chip) */}
      <td className="px-3.5 py-3 min-w-[130px] max-w-[210px]">
        <button
          type="button"
          onClick={() => onCopy(item.username, 'tài khoản', `user-${item.id}`)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 -ml-2.5 rounded-[9px] font-mono text-[13px] font-[450] transition-[transform,background-color,color,box-shadow] duration-150 ease-spring active:scale-[0.97] cursor-pointer group/user max-w-full touch-manipulation ${
            copiedKey === `user-${item.id}`
              ? 'bg-[#34c759]/12 dark:bg-[#30d158]/18 text-[#1d8348] dark:text-[#5de47a]'
              : 'bg-transparent hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#0A84FF]/[0.18] text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0066cc] dark:hover:text-[#70D7FF] active:bg-[#0071e3]/[0.14] dark:active:bg-[#0A84FF]/28'
          }`}
          title={`Bấm để sao chép Tên Đăng Nhập: ${item.username}`}
        >
          <span className="truncate max-w-[150px] leading-snug">
            {item.username}
          </span>
          {copiedKey === `user-${item.id}` ? (
            <SFCheckmark size={12.5} className="text-[#34c759] dark:text-[#5DE47A] shrink-0" />
          ) : (
            <SFSquareOnSquare size={12.5} className="text-[#86868b] opacity-0 group-hover/user:opacity-100 group-hover/user:text-[#0066cc] dark:group-hover/user:text-[#70D7FF] transition-opacity duration-150 shrink-0" />
          )}
        </button>
      </td>

      {/* Password (Apple 1-Click Copy Chip — tight pill hugging content + aligned eye column) */}
      <td className="px-3.5 py-3 min-w-[170px] max-w-[220px]">
        <div className="flex items-center justify-between gap-2 w-full max-w-[204px]">
          <div className="min-w-0 flex-1 flex items-center">
            <button
              type="button"
              onClick={() => onCopy(item.password || '', 'mật khẩu', `pass-${item.id}`)}
              className={`inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 -ml-2.5 rounded-[9px] font-mono text-[13px] font-[450] transition-[transform,background-color,color,box-shadow] duration-150 ease-spring active:scale-[0.97] cursor-pointer group/pass select-none touch-manipulation ${
                copiedKey === `pass-${item.id}`
                  ? 'bg-[#34c759]/12 dark:bg-[#30d158]/18 text-[#1d8348] dark:text-[#5de47a]'
                  : 'bg-transparent hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#0A84FF]/[0.18] text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0066cc] dark:hover:text-[#70D7FF] active:bg-[#0071e3]/[0.14] dark:active:bg-[#0A84FF]/28'
              }`}
              title="Bấm để sao chép Mật Khẩu"
            >
              <span
                className={`truncate leading-snug ${
                  showPassword ? 'tracking-normal' : 'tracking-[0.14em] text-[12px]'
                }`}
              >
                {showPassword ? item.password : '••••••••'}
              </span>
              {copiedKey === `pass-${item.id}` ? (
                <SFCheckmark size={12.5} className="text-[#34c759] dark:text-[#5DE47A] shrink-0" />
              ) : (
                <SFSquareOnSquare size={12.5} className="text-[#86868b] opacity-0 group-hover/pass:opacity-100 group-hover/pass:text-[#0066cc] dark:group-hover/pass:text-[#70D7FF] transition-opacity duration-150 shrink-0" />
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={() => onTogglePassword(item.id)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.1] active:bg-black/[0.1] dark:active:bg-white/[0.18] transition-[transform,opacity,background-color,color] duration-150 ease-spring active:scale-90 cursor-pointer shrink-0 touch-manipulation"
            title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          >
            {showPassword ? (
              <SFEyeSlash size={14} className="text-[#0071e3] dark:text-[#2997ff]" />
            ) : (
              <SFEye size={14} className="opacity-55 group-hover:opacity-90 hover:opacity-100 transition-opacity duration-150" />
            )}
          </button>
        </div>
      </td>

      {/* Link */}
      <td className="px-3.5 py-3 min-w-[130px]">
        {sanitizeUrl(item.link) ? (
          <div className="flex items-center gap-1.5">
            <a
              href={sanitizeUrl(item.link)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                if (item.username) {
                  onCopy(item.username, 'tên đăng nhập (sẵn sàng Ctrl+V)', `login-user-${item.id}`);
                }
              }}
              className="group/acc inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold transition-[transform,opacity,background-color,border-color,color] duration-150 active:scale-[0.95] hover:scale-[1.02] cursor-pointer bg-white/70 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.16] text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0071e3] dark:hover:text-[#2997ff] border border-black/[0.08] dark:border-white/12 shadow-[0_1px_3px_rgba(0,0,0,0.04),inset_0_1px_0.5px_rgba(255,255,255,0.9)] hover:shadow-[0_4px_14px_rgba(0,113,227,0.18)] touch-manipulation"
              title="Mở trang đăng nhập & tự sao chép Tên đăng nhập"
            >
              <span>Đăng nhập</span>
              <span className="w-3.5 h-3.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/20 flex items-center justify-center text-[#0066cc] dark:text-[#2997ff] group-hover/acc:bg-[#0071e3] group-hover/acc:text-white transition-colors duration-150 shrink-0">
                <SFArrowUpRightSquare size={10} />
              </span>
            </a>
            <button
              type="button"
              onClick={() =>
                onCopy(
                  `${item.software}\nTK: ${item.username}${item.password ? `\nMK: ${item.password}` : ''}${item.link ? `\nLink: ${item.link}` : ''}`,
                  'cặp TK & MK',
                  `acc-cred-${item.id}`
                )
              }
              className="w-6 h-6 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 transition-[transform,opacity,background-color,border-color,color] duration-150 active:scale-85 cursor-pointer shrink-0 touch-manipulation"
              title="Sao chép nhanh cả Tài khoản & Mật khẩu"
              aria-label="Sao chép cả tài khoản và mật khẩu"
            >
              {copiedKey === `acc-cred-${item.id}` ? (
                <SFCheckmark size={13.5} className="text-[#34c759]" />
              ) : (
                <SFKey size={12.5} className="opacity-70 hover:opacity-100 transition-opacity duration-150" />
              )}
            </button>
          </div>
        ) : (
          <span className="text-xs text-[#a1a1a6] opacity-50">—</span>
        )}
      </td>

      {/* Note */}
      <td className="px-3.5 py-3 text-slate-500 dark:text-slate-400 min-w-[120px] max-w-[240px] select-text">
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
        <div className="inline-flex items-center justify-end gap-1 opacity-90 group-hover:opacity-100 transition-opacity duration-150">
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
            title="Xóa tài khoản"
            aria-label="Xóa tài khoản"
          >
            <SFTrash size={15} />
          </button>
        </div>
      </td>
    </tr>
  );
});

AccountTableRow.displayName = 'AccountTableRow';
