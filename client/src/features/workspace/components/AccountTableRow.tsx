import React from 'react';
import {
  SFLine3Horizontal,
  SFCheckmark,
  SFEye,
  SFEyeSlash,
  SFArrowUpRightSquare,
  SFKey,
  SFPin,
  SFPinFill,
  SFPencil,
  SFTrash,
} from 'sf-symbols-lib';
import { AppleCheckbox } from '@/components/ui/AppleCheckbox';
import { QuickCopyChip } from '@/components/ui/QuickCopyChip';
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
  return (
    <tr
      draggable={false}
      onDragOver={(e) => onDragOver(item.id, e)}
      onDragLeave={(e) => onDragLeave(item.id, e)}
      onDrop={(e) => onDrop(item.id, e)}
      onDragEnd={onDragEnd}
      className={`apple-cv-row [contain:style] transition-[background-color,opacity] duration-popover ease-smooth group relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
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
          <AppleCheckbox
            size="sm"
            checked={!!isSelected}
            ariaLabel={`Chọn tài khoản ${item.software}`}
            onChange={(_checked, e) => onToggleSelect(item.id, e as unknown as React.MouseEvent)}
            title="Chọn để thao tác hàng loạt (Xóa hoặc quản lý)"
            className="align-middle"
          />
        )}
      </td>

      {/* Software + 1-Tap Apple Pin */}
      <td className="px-4 py-3 font-semibold text-[#1d1d1f] dark:text-white min-w-[140px] max-w-[180px] overflow-hidden">
        <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
          <span
            data-drag-handle="true"
            className={`w-6 h-6 flex items-center justify-center rounded-md cursor-grab active:cursor-grabbing transition-[transform,opacity,color,background-color] duration-hover ease-spring touch-none select-none shrink-0 ${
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
              className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-[transform,opacity,background-color,color] duration-popover ease-spring active:scale-85 cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3] dark:focus-visible:ring-[#5ac8fa] ${
                item.favorite
                  ? 'opacity-100 bg-[#FF9F0A]/[0.14] hover:bg-[#FF9F0A]/[0.24] text-[#D97706] dark:text-[#FFB340]'
                  : 'opacity-45 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#D97706] dark:hover:text-[#FFB340] hover:bg-[#FF9F0A]/[0.12]'
              }`}
            >
              {item.favorite ? (
                <SFPinFill size={11.5} className="apple-pin-pop" />
              ) : (
                <SFPin size={11.5} className="rotate-[32deg]" />
              )}
            </button>
          )}
          <span className={`truncate tracking-[-0.01em] transition-opacity duration-hover ${isDragged ? 'opacity-45' : ''}`} title={item.software}>{item.software}</span>
        </div>
      </td>

      {/* Username (Unified QuickCopyChip) */}
      <td className="px-3.5 py-3 w-[180px]">
        <QuickCopyChip
          value={item.username}
          label="tài khoản"
          size="sm"
          className="font-[450] max-w-full"
          textClassName="truncate max-w-full leading-snug"
          title={`Nhấn để sao chép tên đăng nhập: ${item.username}`}
          copied={copiedKey === `user-${item.id}`}
          onCopy={() => onCopy(item.username, 'tài khoản', `user-${item.id}`)}
        />
      </td>

      {/* Password (Unified QuickCopyChip - renders '-' directly when password is empty instead of fake dots) */}
      <td className="px-3.5 py-3 w-[176px] max-w-[176px] overflow-hidden">
        {item.password && item.password.trim() ? (
          <div className="flex items-center justify-between gap-1.5 min-w-0 w-full">
            <div className="min-w-0 flex-1 flex items-center">
              <QuickCopyChip
                value={showPassword ? item.password : '••••••••'}
                displayContent={
                  showPassword ? undefined : (
                    <span className="inline-flex items-center gap-[3.5px] h-[18px]" aria-hidden="true">
                      {Array.from({ length: 8 }).map((_, idx) => (
                        <span key={idx} className="w-[4.5px] h-[4.5px] rounded-full bg-current shrink-0" />
                      ))}
                    </span>
                  )
                }
                copyValue={item.password}
                label="mật khẩu"
                size="sm"
                className="font-[450] max-w-full"
                textClassName={showPassword ? 'truncate leading-snug tracking-normal' : 'leading-snug'}
                title={showPassword ? `Nhấn để sao chép: ${item.password}` : 'Nhấn để sao chép Mật Khẩu'}
                copied={copiedKey === `pass-${item.id}`}
                onCopy={() => onCopy(item.password || '', 'mật khẩu', `pass-${item.id}`)}
              />
            </div>
            <button
              type="button"
              onClick={() => onTogglePassword(item.id)}
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#636366] dark:text-[#b4b4be] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.1] active:bg-black/[0.1] dark:active:bg-white/[0.18] transition-[transform,opacity,background-color,color] duration-hover ease-spring active:scale-90 cursor-pointer shrink-0 touch-manipulation"
              title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              {showPassword ? (
                <SFEyeSlash size={14} className="text-[#0071e3] dark:text-[#5ac8fa]" />
              ) : (
                <SFEye size={14} className="opacity-80 group-hover:opacity-100 transition-opacity duration-hover" />
              )}
            </button>
          </div>
        ) : (
          <span className="text-xs text-[#86868b] dark:text-[#98989f] select-none">-</span>
        )}
      </td>

      {/* Link */}
      <td className="px-3.5 py-3 w-[152px] whitespace-nowrap">
        {sanitizeUrl(item.link) ? (
          <div className="inline-flex items-center gap-1.5 flex-nowrap">
            <a
              href={sanitizeUrl(item.link)}
              target="_blank"
              rel="noopener noreferrer"
              draggable={false}
              onClick={() => {
                if (item.username) {
                  onCopy(item.username, 'tên đăng nhập (sẵn sàng Ctrl+V)', `login-user-${item.id}`);
                }
              }}
              className="group/acc inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0 bg-[#0071e3]/12 dark:bg-[#0a84ff]/20 text-[#0066cc] dark:text-[#64d2ff] hover:bg-[#0071e3] dark:hover:bg-[#0a84ff] hover:text-white active:scale-[0.96] transition-[background-color,color,transform] duration-popover ease-spring cursor-pointer touch-manipulation [-webkit-user-drag:none]"
              title="Mở trang đăng nhập và tự sao chép tên đăng nhập"
            >
              <span className="whitespace-nowrap">Đăng nhập</span>
              <SFArrowUpRightSquare size={10.5} className="transition-transform duration-popover ease-spring group-hover/acc:scale-110 shrink-0" />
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
              className={`w-6.5 h-6.5 rounded-full flex items-center justify-center transition-[transform,background-color,color] duration-micro ease-spring active:scale-[0.92] cursor-pointer shrink-0 touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/40 ${
                copiedKey === `acc-cred-${item.id}`
                  ? 'bg-[#34c759]/14 dark:bg-[#30d158]/20 text-[#0f7a3a] dark:text-[#5de47a]'
                  : 'text-[#636366] dark:text-[#b4b4be] hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#2997ff]/[0.15] hover:text-[#0066cc] dark:hover:text-[#5ac8fa]'
              }`}
              title="Sao chép nhanh cả Tài khoản & Mật khẩu"
              aria-label="Sao chép cả tài khoản và mật khẩu"
            >
              {copiedKey === `acc-cred-${item.id}` ? (
                <SFCheckmark size={13} className="text-[#34c759] dark:text-[#5de47a] transition-transform duration-micro ease-spring scale-105" />
              ) : (
                <SFKey size={12.5} className="opacity-85 hover:opacity-100 transition-opacity duration-micro" />
              )}
            </button>
          </div>
        ) : (
          <span className="text-xs text-[#a1a1a6] opacity-50">-</span>
        )}
      </td>

      {/* Note */}
      <td className="px-3.5 py-3 text-[#5c5c61] dark:text-[#a1a1a6] min-w-0 select-text">
        <span className="truncate block select-text" title={item.note || ''}>
          {item.note || <span className="opacity-55 text-xs select-none">-</span>}
        </span>
      </td>

      {/* Actions */}
      <td
        className={`sticky right-0 z-10 px-3 sm:px-4 py-2.5 text-right whitespace-nowrap w-[96px] border-l border-black/[0.05] dark:border-white/[0.07] transition-colors duration-popover ease-smooth ${
          isDragged
            ? 'bg-[#f0f6fd] dark:bg-[#17202c] opacity-55'
            : isSelected
            ? 'bg-[var(--fm-surface-row-selected)] group-hover:bg-[#dcebff] dark:group-hover:bg-[#1d334f]'
            : 'bg-[var(--fm-surface-card)] group-hover:bg-[var(--fm-surface-row-hover)]'
        }`}
      >
        <div className="inline-flex items-center justify-end gap-1 opacity-90 group-hover:opacity-100 transition-opacity duration-hover">
          <button
            type="button"
            onClick={() => onEdit(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white transition-[transform,opacity,background-color,border-color,color] duration-hover active:scale-90 touch-manipulation cursor-pointer"
            title="Chỉnh sửa"
            aria-label="Chỉnh sửa"
          >
            <SFPencil size={15} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-rose-500/10 active:bg-rose-500/20 active:text-rose-700 text-[#76767b] hover:text-rose-600 transition-[transform,opacity,background-color,border-color,color] duration-hover active:scale-90 touch-manipulation cursor-pointer"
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
