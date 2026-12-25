import React, { useState, useEffect, useMemo, useRef, useCallback, useDeferredValue } from 'react';
import { useNavigate } from 'react-router-dom';
import { htmlToPlainText } from '@/lib/htmlText';
import {
  SFLink,
  SFShieldFill,
  SFStorefront,
  SFSquareGrid2x2Fill,
  SFGearshapeFill,
  SFArrowDownDocument,
  SFMoonFill,
  SFSunMaxFill,
  SFSquareAndPencil,
  SFChecklist,
  SFArchivebox,
  SFEnvelope,
  SFKey,
  SFPaintpalette,
  SFLock,
  SFBoltFill,
  SFSparkles,
  SFShippingboxFill,
} from 'sf-symbols-lib';
import toast from 'react-hot-toast';
import { formatStoreSummary } from '@/features/workspace/utils/storeFormat';
import { dataService } from '@/services/dataService';
import { LinkItem, AccountItem, StoreItem } from '@/types/workspace';
import { useUiStore, resolveTheme } from '@/stores/ui-store';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { useSecurityStore } from '@/stores/security-store';
import { sanitizeUrl } from '@/lib/utils';
import { copySensitiveToClipboard } from '@/lib/clipboardSecurity';
import { toggleThemeWithIris } from '@/lib/themeTransition';

export type FilterCategory =
  | 'all'
  | 'po'
  | 'note'
  | 'link'
  | 'account'
  | 'store'
  | 'setting'
  | 'action';

export const SEARCH_FILTER_CATEGORIES: readonly FilterCategory[] = [
  'all',
  'po',
  'note',
  'link',
  'account',
  'store',
  'setting',
  'action',
];

export interface PaletteItem {
  type: 'po' | 'note' | 'link' | 'account' | 'store' | 'setting' | 'action' | 'nav';
  id: string;
  label: string;
  sub?: string;
  tag?: string;
  searchText?: string;
  url?: string;
  mapsUrl?: string;
  path?: string;
  noteId?: string;
  poId?: string;
  poNumber?: string;
  copyText?: string;
  copyLabel?: string;
  icon: React.ReactNode;
  iconBg: string;
  iconColor: string;
  action?: () => void;
}

/** Normalize Vietnamese text for diacritic-insensitive search */
export const normalizeSearchText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export const stripHtmlToPlain = (html?: string): string => {
  if (!html) return '';
  return htmlToPlainText(html, { blockSeparator: ' ' }).replace(/\s+/g, ' ').trim();
};

export const scoreMatch = (item: PaletteItem, normalizedTokens: string[]): number => {
  if (normalizedTokens.length === 0) return 1;
  const labelNorm = normalizeSearchText(item.label);
  const subNorm = normalizeSearchText(item.sub || '');
  const tagNorm = normalizeSearchText(item.tag || '');
  const extraNorm = normalizeSearchText(item.searchText || '');
  const haystack = `${labelNorm} ${tagNorm} ${subNorm} ${extraNorm}`;

  for (const token of normalizedTokens) {
    if (!haystack.includes(token)) return 0;
  }

  const fullQuery = normalizedTokens.join(' ');
  if (labelNorm === fullQuery) return 100;
  if (labelNorm.startsWith(fullQuery)) return 85;
  if (labelNorm.includes(fullQuery)) return 70;
  if (normalizedTokens.every((t) => labelNorm.includes(t))) return 60;
  if (tagNorm.includes(fullQuery)) return 50;
  return 30;
};

/** Highlight matching text (supports exact & diacritic-insensitive Vietnamese match) */
export const HighlightedText: React.FC<{ text: string; query: string; className?: string }> = ({
  text,
  query,
  className = '',
}) => {
  const trimmed = query.trim();
  if (!trimmed) {
    return <span className={className}>{text}</span>;
  }

  let matchStart = text.toLowerCase().indexOf(trimmed.toLowerCase());
  let matchLen = trimmed.length;

  if (matchStart === -1) {
    const normQuery = normalizeSearchText(trimmed);
    if (normQuery) {
      let normText = '';
      const indexMap: number[] = [];
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]
          .toLowerCase()
          .replace(/đ/g, 'd')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        for (let k = 0; k < ch.length; k++) {
          normText += ch[k];
          indexMap.push(i);
        }
      }
      const normIdx = normText.indexOf(normQuery);
      if (normIdx !== -1 && normIdx + normQuery.length - 1 < indexMap.length) {
        matchStart = indexMap[normIdx];
        const matchEnd = indexMap[normIdx + normQuery.length - 1] + 1;
        matchLen = matchEnd - matchStart;
      }
    }
  }

  if (matchStart === -1) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span className={className}>
      {text.slice(0, matchStart)}
      <mark className="bg-[#0071e3]/15 dark:bg-[#2997ff]/25 text-[#0066cc] dark:text-[#4da6ff] font-semibold rounded-[3px]">
        {text.slice(matchStart, matchStart + matchLen)}
      </mark>
      {text.slice(matchStart + matchLen)}
    </span>
  );
};

export interface UseGlobalSearchOptions {
  active: boolean;
  query: string;
  activeCategory?: FilterCategory;
  maxAllResults?: number;
  onAfterExecute?: () => void;
  onOpenImportModal?: () => void;
}

export interface UseGlobalSearchResult {
  results: PaletteItem[];
  counts: Record<FilterCategory, number>;
  recentSearches: string[];
  popularTags: string[];
  copiedItemId: string | null;
  saveRecentTerm: (term: string) => void;
  clearRecentSearches: (e: React.MouseEvent) => void;
  handleQuickCopy: (e: React.MouseEvent, item: PaletteItem) => Promise<void>;
  handleExecute: (item: PaletteItem) => void;
}

const RECENT_STORAGE_KEY = 'fm_spotlight_recent';

function readRecentSearches(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_STORAGE_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

export function useGlobalSearch({
  active,
  query,
  activeCategory = 'all',
  maxAllResults = 24,
  onAfterExecute,
  onOpenImportModal,
}: UseGlobalSearchOptions): UseGlobalSearchResult {
  const deferredQuery = useDeferredValue(query);
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [stores, setStores] = useState<StoreItem[]>([]);
  const notes = useNoteStore((s) => s.notes);
  const orders = usePOStore((s) => s.orders);
  const isLocked = useSecurityStore((s) => s.isLocked);
  const dataDirtyRef = useRef(true);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigate = useNavigate();
  const theme = useUiStore((s) => s.theme);
  const isDarkTheme = resolveTheme(theme) === 'dark';

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Invalidate cached workspace datasets whenever data mutates elsewhere in the app
  useEffect(() => {
    const markDirty = () => {
      dataDirtyRef.current = true;
    };
    window.addEventListener('fm:workspace-refresh', markDirty);
    return () => window.removeEventListener('fm:workspace-refresh', markDirty);
  }, []);

  // Drop cached decrypted accounts immediately when local screen shield locks
  useEffect(() => {
    if (isLocked) {
      setLinks([]);
      setAccounts([]);
      setStores([]);
      dataDirtyRef.current = true;
    }
  }, [isLocked]);

  // Lazily load workspace datasets only when search is active (focused/opened)
  useEffect(() => {
    if (!active) return;
    let cancelled = false;

    const poState = usePOStore.getState();
    if (!poState.initialized && !poState.loading) {
      void poState.loadOrders().catch(() => {});
    }

    if (dataDirtyRef.current) {
      Promise.all([
        dataService.getLinks().catch(() => null),
        dataService.getAccounts().catch(() => null),
        dataService.getStores().catch(() => null),
      ]).then(([nextLinks, nextAccounts, nextStores]) => {
        if (cancelled) return;
        if (nextLinks) setLinks(nextLinks);
        if (nextAccounts) setAccounts(nextAccounts);
        if (nextStores) setStores(nextStores);
        if (nextLinks && nextAccounts && nextStores) {
          dataDirtyRef.current = false;
        }
      });
    }

    setRecentSearches(readRecentSearches());

    return () => {
      cancelled = true;
    };
  }, [active]);

  const finishAction = useCallback(() => {
    onAfterExecute?.();
  }, [onAfterExecute]);

  const saveRecentTerm = useCallback((term: string) => {
    if (!term || term.trim().length < 2) return;
    try {
      const clean = term.trim();
      setRecentSearches((prev) => {
        const updated = [clean, ...prev.filter((t) => t.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
        try {
          localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
    } catch {}
  }, []);

  const clearRecentSearches = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_STORAGE_KEY);
    } catch {}
  }, []);

  const handleQuickCopy = useCallback(async (e: React.MouseEvent, item: PaletteItem) => {
    e.stopPropagation();
    e.preventDefault();
    if (!item.copyText) return;
    try {
      const isSensitive = item.type === 'account' || item.copyLabel === 'mật khẩu';
      const ok = isSensitive
        ? await copySensitiveToClipboard(item.copyText)
        : await navigator.clipboard.writeText(item.copyText).then(
            () => true,
            () => false
          );
      if (!ok) {
        toast.error('Trình duyệt từ chối quyền sao chép');
        return;
      }
      const key = `${item.type}-${item.id}`;
      setCopiedItemId(key);
      toast.success(
        isSensitive
          ? `Đã sao chép ${item.copyLabel || 'nội dung'} (tự xóa sau 45s)!`
          : `Đã sao chép ${item.copyLabel || 'nội dung'}!`,
        { id: `cp-copy-${key}` }
      );
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedItemId((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      toast.error('Trình duyệt từ chối quyền sao chép');
    }
  }, []);

  const settingItems = useMemo<PaletteItem[]>(
    () => [
      {
        type: 'setting',
        id: 'set-backup',
        label: 'Sao lưu & phục hồi dữ liệu (.buyobackup / Excel)',
        sub: 'Xuất nhập file .buyobackup mã hóa AES-GCM-256, Excel, trạng thái IndexedDB',
        tag: 'Cài đặt',
        searchText: 'backup buyobackup fmbackup excel xlsx indexeddb dung luong xuat nhap khoi phuc xoa sach reset du lieu',
        path: '/settings?tab=backup',
        icon: <SFArchivebox size={16} />,
        iconBg: 'bg-blue-500/12 dark:bg-blue-500/20',
        iconColor: 'text-blue-600 dark:text-blue-400',
      },
      {
        type: 'setting',
        id: 'set-shield',
        label: 'Bảo mật & khóa màn hình (PIN / Passphrase)',
        sub: 'Cài mã PIN 6 số, khóa màn hình Screen Shield, lưu trữ bền vững, mã khôi phục',
        tag: 'Cài đặt',
        searchText: 'bao mat pin passphrase khoa man hinh screen shield persistent storage recovery key local-first',
        path: '/settings?tab=shield',
        icon: <SFShieldFill size={16} />,
        iconBg: 'bg-emerald-500/12 dark:bg-emerald-500/20',
        iconColor: 'text-emerald-600 dark:text-emerald-400',
      },
      {
        type: 'setting',
        id: 'set-smtp',
        label: 'Gửi mail tự động (Gmail SMTP)',
        sub: 'Cấu hình Gmail App Password để gửi lịch nhắc ghi chú và đầu việc qua email',
        tag: 'Cài đặt',
        searchText: 'gui mail email gmail smtp app password nhac nho lich nhac',
        path: '/settings?tab=smtp',
        icon: <SFEnvelope size={16} />,
        iconBg: 'bg-sky-500/12 dark:bg-sky-500/20',
        iconColor: 'text-sky-600 dark:text-sky-400',
      },
      {
        type: 'setting',
        id: 'set-ai',
        label: 'Khóa API Gemini (AI & OCR)',
        sub: 'Quản lý Gemini API Key cho nhận diện chữ trong ảnh OCR và Writing Tools',
        tag: 'Cài đặt',
        searchText: 'api key gemini ai ocr writing tools doc chu trong anh quet chu',
        path: '/settings?tab=ai',
        icon: <SFKey size={16} />,
        iconBg: 'bg-violet-500/12 dark:bg-violet-500/20',
        iconColor: 'text-violet-600 dark:text-violet-400',
      },
      {
        type: 'setting',
        id: 'set-appearance',
        label: 'Giao diện & chế độ máy yếu',
        sub: 'Chuyển giao diện sáng/tối, tự động theo giờ, bật/tắt chế độ máy yếu',
        tag: 'Cài đặt',
        searchText: 'giao dien theme sang toi dark light mode may yeu low power animation hieu ung',
        path: '/settings?tab=appearance',
        icon: <SFPaintpalette size={16} />,
        iconBg: 'bg-amber-500/12 dark:bg-amber-500/20',
        iconColor: 'text-amber-600 dark:text-amber-400',
      },
    ],
    []
  );

  const navItems = useMemo<PaletteItem[]>(
    () => [
      {
        type: 'nav',
        id: 'nav-dash',
        label: 'Bàn làm việc',
        sub: 'Trang chủ quản lý Tài khoản, Links và Danh sách cửa hàng',
        tag: 'Trang',
        searchText: 'ban lam viec trang chu dashboard home',
        path: '/',
        icon: <SFSquareGrid2x2Fill size={16} />,
        iconBg: 'bg-blue-500/12 dark:bg-blue-500/20',
        iconColor: 'text-blue-600 dark:text-blue-400',
      },
      {
        type: 'nav',
        id: 'nav-accounts',
        label: 'Tài khoản & Phần mềm',
        sub: 'Két bảo mật thông tin đăng nhập SAP, POS, hệ thống nội bộ',
        tag: 'Trang',
        searchText: 'tai khoan phan mem account login mat khau',
        path: '/?tab=accounts',
        icon: <SFShieldFill size={16} />,
        iconBg: 'bg-emerald-500/12 dark:bg-emerald-500/20',
        iconColor: 'text-emerald-600 dark:text-emerald-400',
      },
      {
        type: 'nav',
        id: 'nav-links',
        label: 'Links & Phím tắt',
        sub: 'Danh mục liên kết hệ thống, báo cáo và vận hành',
        tag: 'Trang',
        searchText: 'links lien ket phim tat bookmark',
        path: '/?tab=links',
        icon: <SFLink size={16} />,
        iconBg: 'bg-sky-500/12 dark:bg-sky-500/20',
        iconColor: 'text-sky-600 dark:text-sky-400',
      },
      {
        type: 'nav',
        id: 'nav-stores',
        label: 'Danh sách cửa hàng (DS CH)',
        sub: 'Tra cứu mã cửa hàng, địa chỉ và vị trí Google Maps',
        tag: 'Trang',
        searchText: 'cua hang ds ch chi nhanh dia chi maps',
        path: '/?tab=stores',
        icon: <SFStorefront size={16} />,
        iconBg: 'bg-amber-500/12 dark:bg-amber-500/20',
        iconColor: 'text-amber-600 dark:text-amber-400',
      },
      {
        type: 'nav',
        id: 'nav-po',
        label: 'Quản lý Đơn PO',
        sub: 'Theo dõi đơn đặt hàng, lịch giao, nhà cung cấp và kiểm hàng',
        tag: 'Trang',
        searchText: 'quan ly don po purchase order don dat hang nha cung cap lich giao',
        path: '/purchase-orders',
        icon: <SFShippingboxFill size={16} />,
        iconBg: 'bg-orange-500/12 dark:bg-orange-500/20',
        iconColor: 'text-orange-600 dark:text-orange-400',
      },
      {
        type: 'nav',
        id: 'nav-settings',
        label: 'Cài đặt & Dữ liệu',
        sub: 'Sao lưu, bảo mật, gửi mail SMTP, API Key và giao diện',
        tag: 'Trang',
        searchText: 'cai dat du lieu settings config',
        path: '/settings',
        icon: <SFGearshapeFill size={16} />,
        iconBg: 'bg-slate-500/12 dark:bg-slate-500/20',
        iconColor: 'text-slate-600 dark:text-slate-400',
      },
    ],
    []
  );

  const systemActions = useMemo<PaletteItem[]>(
    () => [
      {
        type: 'action',
        id: 'wf-start-shift',
        label: 'Khởi động ca làm việc',
        sub: 'Mở Bàn làm việc → Mở Ghi chú nhanh → Quét ngầm trạng thái khóa Gemini AI',
        tag: 'Tác vụ',
        searchText: 'khoi dong ca lam viec bat dau ngay moi workflow chuoi tac vu nhanh shortcuts',
        icon: <SFBoltFill size={16} />,
        iconBg: 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/22',
        iconColor: 'text-[#0071e3] dark:text-[#64d2ff]',
        action: () => {
          finishAction();
          navigate('/?tab=links');
          useNoteStore.getState().openNote();
          import('@/services/apiKeyHealth')
            .then(({ probeAllKeysRealtime }) => probeAllKeysRealtime())
            .catch(() => {});
          toast.success('Đã khởi động ca làm việc: Bàn làm việc, Ghi chú & kiểm tra AI sẵn sàng.');
        },
      },
      {
        type: 'action',
        id: 'wf-backup-report',
        label: 'Sao lưu & Xuất báo cáo nhanh',
        sub: 'Xuất file Excel 6 sheet → Mở ngay khu vực mã hóa .buyobackup',
        tag: 'Tác vụ',
        searchText: 'sao luu xuat bao cao excel buyobackup backup nhanh workflow chuoi tac vu',
        icon: <SFArchivebox size={16} />,
        iconBg: 'bg-emerald-500/12 dark:bg-emerald-500/20',
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        action: () => {
          finishAction();
          const maskPasswords = !useUiStore.getState().exportExcelIncludePasswords;
          navigate('/settings?tab=backup');
          import('@/services/excelService')
            .then(({ excelService }) => excelService.exportFullWorkspace({ maskPasswords }))
            .then(() => {
              toast.success('Đã tải Excel 6 sheet và mở sẵn trang sao lưu .buyobackup.');
            })
            .catch(() => {
              toast.error('Không thể xuất file Excel lúc này.');
            });
        },
      },
      {
        type: 'action',
        id: 'wf-focus-mode',
        label: 'Chế độ Tập trung sâu (Focus)',
        sub: 'Chuyển giao diện Tối dịu mắt → Tạo ghi chú mới → Mở sẵn trình soạn thảo',
        tag: 'Tác vụ',
        searchText: 'tap trung sau focus mode dark mode ghi chu moi viet nhanh workflow chuoi tac vu',
        icon: <SFMoonFill size={16} />,
        iconBg: 'bg-indigo-500/12 dark:bg-indigo-500/20',
        iconColor: 'text-indigo-600 dark:text-indigo-400',
        action: () => {
          finishAction();
          if (!isDarkTheme) {
            toggleThemeWithIris('dark');
          }
          useNoteStore.getState().createNote();
          toast.success('Đã bật chế độ Tập trung sâu và tạo sẵn ghi chú mới.');
        },
      },
      {
        type: 'action',
        id: 'wf-ai-health',
        label: 'Kiểm tra sức khỏe AI & OCR',
        sub: 'Mở trang Khóa API Gemini → Tự động quét xác thực hạn mức toàn bộ khóa',
        tag: 'Tác vụ',
        searchText: 'kiem tra suc khoe ai ocr gemini api key quet han muc quota workflow chuoi tac vu',
        icon: <SFSparkles size={16} />,
        iconBg: 'bg-violet-500/12 dark:bg-violet-500/20',
        iconColor: 'text-violet-600 dark:text-violet-400',
        action: () => {
          finishAction();
          navigate('/settings?tab=ai');
          import('@/services/apiKeyHealth')
            .then(({ probeAllKeysRealtime }) => probeAllKeysRealtime())
            .then((results) => {
              const ready = results.filter((r) => r.status === 'active').length;
              toast.success(
                ready > 0
                  ? `Quét xong: ${ready}/${results.length} khóa Gemini sẵn sàng.`
                  : 'Đã quét xong danh sách khóa Gemini.'
              );
            })
            .catch(() => {});
        },
      },
      {
        type: 'action',
        id: 'wf-end-shift-lock',
        label: 'Đóng ca an toàn (Xóa clipboard & Khóa)',
        sub: 'Xóa trắng bộ nhớ tạm chống lộ mật khẩu → Khóa màn hình bảo vệ ngay',
        tag: 'Tác vụ',
        searchText: 'dong ca an toan khoa man hinh xoa clipboard pin lock shield workflow chuoi tac vu',
        icon: <SFLock size={16} />,
        iconBg: 'bg-rose-500/12 dark:bg-rose-500/20',
        iconColor: 'text-rose-600 dark:text-rose-400',
        action: () => {
          finishAction();
          navigator.clipboard?.writeText('').catch(() => {});
          const sec = useSecurityStore.getState();
          if (sec.isLockEnabled) {
            sec.lockNow();
          } else {
            navigate('/settings?tab=shield');
            toast('Đã xóa bộ nhớ tạm. Hãy bật mã PIN tại đây để khóa màn hình 1 chạm.');
          }
        },
      },
      {
        type: 'action',
        id: 'act-quick-note',
        label: 'Mở cửa sổ Ghi chú nhanh',
        sub: 'Xem và chỉnh sửa ghi chú, việc cần làm (Alt + N)',
        tag: 'Thao tác',
        searchText: 'mo ghi chu quick note todo viec can lam alt n',
        icon: <SFSquareAndPencil size={16} />,
        iconBg: 'bg-amber-500/12 dark:bg-amber-500/20',
        iconColor: 'text-amber-600 dark:text-amber-400',
        action: () => {
          finishAction();
          useNoteStore.getState().openNote();
        },
      },
      {
        type: 'action',
        id: 'act-import',
        label: 'Nhập dữ liệu từ file Excel',
        sub: 'Tải tệp bảng tính (.xlsx, .xls, .csv) vào hệ thống',
        tag: 'Thao tác',
        searchText: 'nhap excel import xlsx csv bang tinh',
        icon: <SFArrowDownDocument size={16} />,
        iconBg: 'bg-emerald-500/12 dark:bg-emerald-500/20',
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        action: () => {
          finishAction();
          if (onOpenImportModal) {
            onOpenImportModal();
          } else {
            navigate('/settings?tab=backup');
          }
        },
      },
      {
        type: 'action',
        id: 'act-theme',
        label: `Chuyển sang giao diện ${isDarkTheme ? 'sáng (Light Mode)' : 'tối (Dark Mode)'}`,
        sub: 'Đổi nhanh tông màu giao diện Sáng / Tối',
        tag: 'Thao tác',
        searchText: 'chuyen giao dien sang toi dark mode light mode theme',
        icon: isDarkTheme ? <SFSunMaxFill size={16} /> : <SFMoonFill size={16} />,
        iconBg: 'bg-violet-500/12 dark:bg-violet-500/20',
        iconColor: 'text-violet-600 dark:text-violet-400',
        action: () => {
          finishAction();
          toggleThemeWithIris(isDarkTheme ? 'light' : 'dark');
        },
      },
      {
        type: 'action',
        id: 'act-new-link',
        label: 'Thêm link mới',
        sub: 'Mở biểu mẫu thêm liên kết vào danh sách Links',
        tag: 'Thao tác',
        searchText: 'them link moi tao lien ket',
        icon: <SFLink size={16} />,
        iconBg: 'bg-sky-500/12 dark:bg-sky-500/20',
        iconColor: 'text-sky-600 dark:text-sky-400',
        action: () => {
          navigate('/?tab=links&action=add');
          finishAction();
        },
      },
      {
        type: 'action',
        id: 'act-new-account',
        label: 'Thêm tài khoản phần mềm mới',
        sub: 'Lưu thông tin đăng nhập mới vào danh sách Tài khoản',
        tag: 'Thao tác',
        searchText: 'them tai khoan moi tao account',
        icon: <SFShieldFill size={16} />,
        iconBg: 'bg-teal-500/12 dark:bg-teal-500/20',
        iconColor: 'text-teal-600 dark:text-teal-400',
        action: () => {
          navigate('/?tab=accounts&action=add');
          finishAction();
        },
      },
      {
        type: 'action',
        id: 'act-new-store',
        label: 'Thêm chi nhánh cửa hàng mới',
        sub: 'Đăng ký mã cửa hàng mới vào danh mục hệ thống',
        tag: 'Thao tác',
        searchText: 'them cua hang chi nhanh moi',
        icon: <SFStorefront size={16} />,
        iconBg: 'bg-amber-500/12 dark:bg-amber-500/20',
        iconColor: 'text-amber-600 dark:text-amber-400',
        action: () => {
          navigate('/?tab=stores&action=add');
          finishAction();
        },
      },
    ],
    [isDarkTheme, onOpenImportModal, navigate, finishAction]
  );

  const { results, counts } = useMemo(() => {
    const normalizedQuery = normalizeSearchText(deferredQuery);
    const tokens = normalizedQuery ? normalizedQuery.split(' ').filter(Boolean) : [];

    const allNotes: PaletteItem[] = notes.map((n) => {
      const isChecklist = n.noteType === 'checklist';
      const title = n.title?.trim() || (isChecklist ? 'Danh sách việc mới' : 'Ghi chú mới');
      const plainBody = n.isLocked
        ? ''
        : stripHtmlToPlain(isChecklist ? n.checklistContent || n.content : n.content);

      let sub = '';
      if (n.isLocked) {
        sub = 'Nội dung đã khóa bảo vệ bằng mã PIN';
      } else if (isChecklist) {
        const lines = (n.checklistContent || n.content || '')
          .replace(/<[^>]+>/g, '\n')
          .split('\n');
        const checklistTasks = lines
          .map((line) => line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/))
          .filter((match): match is RegExpMatchArray => Boolean(match && match[2].trim()));
        const total = checklistTasks.length;
        const done = checklistTasks.filter((match) => match[1].toLowerCase() === 'x').length;
        const previewItems = checklistTasks
          .map((match) => match[2].trim())
          .slice(0, 2)
          .join(' • ');
        sub =
          total > 0
            ? `${done}/${total} việc hoàn thành${previewItems ? ` - ${previewItems}` : ''}`
            : plainBody || 'Danh sách việc cần làm';
      } else {
        sub = plainBody ? plainBody.slice(0, 120) : 'Ghi chú trống';
      }

      return {
        type: 'note',
        id: n.id,
        noteId: n.id,
        label: title,
        sub,
        tag: n.isLocked ? 'Đã khóa' : isChecklist ? 'Việc cần làm' : 'Ghi chú',
        searchText: `${plainBody} ${isChecklist ? 'todo checklist viec can lam' : 'ghi chu note'}`,
        icon: n.isLocked ? (
          <SFLock size={15} />
        ) : isChecklist ? (
          <SFChecklist size={16} />
        ) : (
          <SFSquareAndPencil size={15} />
        ),
        iconBg: isChecklist
          ? 'bg-blue-500/12 dark:bg-blue-500/20'
          : 'bg-amber-500/12 dark:bg-amber-500/20',
        iconColor: isChecklist
          ? 'text-blue-600 dark:text-blue-400'
          : 'text-amber-600 dark:text-amber-400',
      };
    });

    const allLinks: PaletteItem[] = links.map((l) => ({
      type: 'link',
      id: l.id,
      label: l.hangMuc,
      sub: l.category
        ? `${l.category}${l.note ? ` • ${l.note}` : ''}`
        : l.note || l.link || 'Liên kết làm việc',
      tag: l.category || 'Links',
      searchText: `${l.link || ''} ${l.note || ''}`,
      url: l.link,
      copyText: l.link || undefined,
      copyLabel: 'đường dẫn',
      icon: <SFLink size={16} />,
      iconBg: 'bg-sky-500/12 dark:bg-sky-500/20',
      iconColor: 'text-sky-600 dark:text-sky-400',
    }));

    const allAccounts: PaletteItem[] = accounts.map((a) => ({
      type: 'account',
      id: a.id,
      label: a.software,
      sub: `${a.username}${a.note ? ` • ${a.note}` : ''}`,
      tag: 'Tài khoản',
      searchText: `${a.username} ${a.link || ''} ${a.note || ''}`,
      path: '/?tab=accounts',
      copyText: a.password || a.username || undefined,
      copyLabel: a.password ? 'mật khẩu' : 'tài khoản',
      icon: <SFShieldFill size={16} />,
      iconBg: 'bg-emerald-500/12 dark:bg-emerald-500/20',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
    }));

    const allStores: PaletteItem[] = stores.map((s) => ({
      type: 'store',
      id: s.id,
      label: `${s.storeCode} - Chi nhánh / Địa điểm`,
      sub: s.address || 'Chưa cập nhật địa chỉ',
      tag: s.storeCode,
      searchText: `${s.storeCode} ${s.address || ''} ${s.googleMaps || ''}`,
      mapsUrl: s.googleMaps,
      path: '/?tab=stores',
      copyText: formatStoreSummary(s),
      copyLabel: 'thông tin cửa hàng',
      icon: <SFStorefront size={16} />,
      iconBg: 'bg-amber-500/12 dark:bg-amber-500/20',
      iconColor: 'text-amber-600 dark:text-amber-400',
    }));

    const allPOs: PaletteItem[] = orders.map((po) => {
      const itemSearch = (po.items || [])
        .map((it) => `${it.internalCode || ''} ${it.barcode || ''} ${it.itemName || ''}`)
        .join(' ');
      const subParts = [
        po.vendorName || po.vendorCode,
        po.branchCode,
        po.deliveryDate ? `Giao ${po.deliveryDate}` : '',
      ].filter(Boolean);
      return {
        type: 'po',
        id: po.id,
        poId: po.id,
        poNumber: po.poNumber,
        label: po.poNumber || 'Đơn PO',
        sub: subParts.join(' • ') || po.sourceFileName || 'Đơn đặt hàng',
        tag: 'Đơn PO',
        searchText: `${po.poNumber || ''} ${po.vendorName || ''} ${po.vendorCode || ''} ${po.branchCode || ''} ${po.branchAddress || ''} ${po.note || ''} ${po.trackingNote || ''} ${itemSearch}`,
        path: `/purchase-orders?po=${encodeURIComponent(po.id)}&q=${encodeURIComponent(po.poNumber || '')}`,
        copyText: po.poNumber || undefined,
        copyLabel: 'số PO',
        icon: <SFShippingboxFill size={16} />,
        iconBg: 'bg-orange-500/12 dark:bg-orange-500/20',
        iconColor: 'text-orange-600 dark:text-orange-400',
      };
    });

    const filterAndSort = (items: PaletteItem[]) => {
      if (tokens.length === 0) return items;
      return items
        .map((item) => ({ item, score: scoreMatch(item, tokens) }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.item);
    };

    const matchedPOs = filterAndSort(allPOs);
    const matchedNotes = filterAndSort(allNotes);
    const matchedLinks = filterAndSort(allLinks);
    const matchedAccounts = filterAndSort(allAccounts);
    const matchedStores = filterAndSort(allStores);
    const matchedSettings = filterAndSort(settingItems);
    const matchedActions = filterAndSort([...systemActions, ...navItems]);

    const countsObj: Record<FilterCategory, number> = {
      all:
        matchedPOs.length +
        matchedNotes.length +
        matchedLinks.length +
        matchedAccounts.length +
        matchedStores.length +
        matchedSettings.length +
        matchedActions.length,
      po: matchedPOs.length,
      note: matchedNotes.length,
      link: matchedLinks.length,
      account: matchedAccounts.length,
      store: matchedStores.length,
      setting: matchedSettings.length,
      action: matchedActions.length,
    };

    let list: PaletteItem[] = [];
    if (activeCategory === 'all') {
      if (tokens.length > 0) {
        const combined = [
          ...matchedPOs,
          ...matchedNotes,
          ...matchedLinks,
          ...matchedAccounts,
          ...matchedStores,
          ...matchedSettings,
          ...matchedActions,
        ];
        list = combined
          .map((item) => ({ item, score: scoreMatch(item, tokens) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, maxAllResults)
          .map((entry) => entry.item);
      } else {
        list = [
          navItems[0],
          systemActions[0],
          systemActions[1],
          systemActions[2],
          systemActions[3],
          settingItems[0],
        ];
      }
    } else if (activeCategory === 'po') {
      list = matchedPOs;
    } else if (activeCategory === 'note') {
      list = matchedNotes;
    } else if (activeCategory === 'link') {
      list = matchedLinks;
    } else if (activeCategory === 'account') {
      list = matchedAccounts;
    } else if (activeCategory === 'store') {
      list = matchedStores;
    } else if (activeCategory === 'setting') {
      list = matchedSettings;
    } else if (activeCategory === 'action') {
      list = matchedActions;
    }

    return { results: list, counts: countsObj };
  }, [deferredQuery, activeCategory, maxAllResults, orders, notes, links, accounts, stores, settingItems, systemActions, navItems]);

  const handleExecute = useCallback(
    (item: PaletteItem) => {
      if (query.trim()) {
        saveRecentTerm(query.trim());
      } else if (item.label) {
        saveRecentTerm(item.label);
      }

      if (item.action) {
        item.action();
        return;
      }

      if (item.type === 'note' && item.noteId) {
        const targetNoteId = item.noteId;
        finishAction();
        const store = useNoteStore.getState();
        if (store.notes.some((n) => n.id === targetNoteId)) {
          store.openNote(targetNoteId);
        } else {
          store.loadNotes().then(() => {
            useNoteStore.getState().openNote(targetNoteId);
          });
        }
        return;
      }

      if (item.type === 'po' && item.poId) {
        navigate(
          item.path ||
            `/purchase-orders?po=${encodeURIComponent(item.poId)}&q=${encodeURIComponent(item.poNumber || '')}`
        );
      } else if (item.type === 'link') {
        const safeUrl = sanitizeUrl(item.url);
        if (safeUrl) {
          window.open(safeUrl, '_blank', 'noopener,noreferrer');
        } else {
          navigate(`/?tab=links&q=${encodeURIComponent(item.label || '')}`);
        }
      } else if (item.type === 'account') {
        navigate(`/?tab=accounts&q=${encodeURIComponent(item.label || '')}`);
      } else if (item.type === 'store') {
        const safeMapsUrl = sanitizeUrl(item.mapsUrl);
        if (safeMapsUrl) {
          window.open(safeMapsUrl, '_blank', 'noopener,noreferrer');
        } else {
          navigate(`/?tab=stores&q=${encodeURIComponent(item.tag || item.label || '')}`);
        }
      } else if ((item.type === 'nav' || item.type === 'setting') && item.path) {
        navigate(item.path);
      }
      finishAction();
    },
    [query, saveRecentTerm, navigate, finishAction]
  );

  const popularTags = useMemo(() => {
    const dynamic: string[] = [];
    const pushUnique = (val?: string) => {
      const cleaned = val?.trim();
      if (cleaned && cleaned.length <= 22 && !dynamic.includes(cleaned)) {
        dynamic.push(cleaned);
      }
    };
    accounts.slice(0, 2).forEach((a) => pushUnique(a.software));
    stores.slice(0, 2).forEach((s) => pushUnique(s.storeCode));
    notes.slice(0, 1).forEach((n) => pushUnique(n.title));
    const fallback = ['SAP', 'POS', 'FM01', 'Sao lưu', 'API Key'];
    for (const item of fallback) {
      if (dynamic.length >= 5) break;
      pushUnique(item);
    }
    return dynamic.slice(0, 5);
  }, [accounts, stores, notes]);

  return {
    results,
    counts,
    recentSearches,
    popularTags,
    copiedItemId,
    saveRecentTerm,
    clearRecentSearches,
    handleQuickCopy,
    handleExecute,
  };
}
