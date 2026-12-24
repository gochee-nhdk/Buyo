import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { htmlToPlainText } from '@/lib/htmlText';
import {
  SFMagnifyingglass,
  SFArrowUpRightSquare,
  SFLink,
  SFShieldFill,
  SFStorefront,
  SFSquareGrid2x2Fill,
  SFGearshapeFill,
  SFArrowRight,
  SFArrowDownDocument,
  SFMoonFill,
  SFSunMaxFill,
  SFReturn,
  SFClock,
  SFSquareAndPencil,
  SFChecklist,
  SFArchivebox,
  SFEnvelope,
  SFKey,
  SFPaintpalette,
  SFLock,
  SFSquareOnSquare,
  SFCheckmark,
  SFBoltFill,
  SFSparkles,
  SFShippingboxFill,
} from 'sf-symbols-lib';
import { SFDocumentViewfinderFill } from 'sf-symbols-lib/monochrome';
import toast from 'react-hot-toast';
import { formatStoreSummary } from '@/features/workspace/utils/storeFormat';
import { dataService } from '@/services/dataService';
import { probeAllKeysRealtime } from '@/services/apiKeyHealth';
import {
  LinkItem,
  AccountItem,
  StoreItem,
} from '@/types/workspace';
import { useUiStore, resolveTheme } from '@/stores/ui-store';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { useScannerStore } from '@/stores/scanner-store';
import { useSecurityStore } from '@/stores/security-store';
import { cn, sanitizeUrl } from '@/lib/utils';
import { copySensitiveToClipboard } from '@/lib/clipboardSecurity';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import { CloseButton } from '@/components/ui/close-button';
import { toggleThemeWithIris } from '@/lib/themeTransition';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenImportModal?: () => void;
}

type FilterCategory = 'all' | 'po' | 'scanner' | 'note' | 'link' | 'account' | 'store' | 'setting' | 'action';

interface PaletteItem {
  type: 'po' | 'scanner' | 'note' | 'link' | 'account' | 'store' | 'setting' | 'action' | 'nav';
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
  scanDocId?: string;
  copyText?: string;
  copyLabel?: string;
  icon: React.ReactNode;
  iconBg: string;
  iconColor: string;
  action?: () => void;
}

// Normalize Vietnamese text for diacritic-insensitive search
const normalizeSearchText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const stripHtmlToPlain = (html?: string): string => {
  if (!html) return '';
  return htmlToPlainText(html, { blockSeparator: ' ' }).replace(/\s+/g, ' ').trim();
};

const scoreMatch = (item: PaletteItem, normalizedTokens: string[]): number => {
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

// Highlight matching text (supports exact & diacritic-insensitive match)
const HighlightedText: React.FC<{ text: string; query: string; className?: string }> = ({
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

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onOpenImportModal,
}) => {
  const { shouldRender: isMounted, isExiting: isClosing } = useAnimatedPresence(
    isOpen,
    motionTokens.duration.exit
  );
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<FilterCategory>('all');
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [stores, setStores] = useState<StoreItem[]>([]);
  const notes = useNoteStore((s) => s.notes);
  const orders = usePOStore((s) => s.orders);
  const scannedDocs = useScannerStore((s) => s.documents);
  const isLocked = useSecurityStore((s) => s.isLocked);
  const dataDirtyRef = useRef(true);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  // Body scroll lock & focus restoration while Spotlight dialog is mounted
  useEffect(() => {
    if (!isMounted) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const releaseScrollLock = acquireBodyScrollLock();
    return () => {
      releaseScrollLock();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        try {
          prev.focus({ preventScroll: true });
        } catch {
          prev.focus();
        }
      }
    };
  }, [isMounted]);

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

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const theme = useUiStore((s) => s.theme);
  const isDarkTheme = resolveTheme(theme) === 'dark';

  const handleItemMouseEnter = (idx: number) => {
    setSelectedIndex(idx);
  };

  // Load workspace data (Links, Accounts, Stores) with cancellation guard & cache invalidation; Notes come directly from useNoteStore
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setQuery('');
    setActiveCategory('all');
    setSelectedIndex(-1);

    // Lazily warm PO & Scanner store caches without delaying Spotlight open
    const poState = usePOStore.getState();
    if (!poState.initialized && !poState.loading) {
      void poState.loadOrders().catch(() => {});
    }
    const scannerState = useScannerStore.getState();
    if (!scannerState.initialized && !scannerState.loading) {
      void scannerState.loadDocuments().catch(() => {});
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

    try {
      const saved = JSON.parse(localStorage.getItem('fm_spotlight_recent') || '[]');
      if (Array.isArray(saved)) {
        setRecentSearches(saved);
      }
    } catch {
      setRecentSearches([]);
    }

    const focusTimer = setTimeout(() => {
      if (cancelled) return;
      inputRef.current?.focus();
      listRef.current?.scrollTo({ top: 0 });
    }, 50);

    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
    };
  }, [isOpen]);

  const handleClose = useCallback(() => {
    if (isClosing) return;
    onClose();
  }, [isClosing, onClose]);

  const saveRecentTerm = useCallback((term: string) => {
    if (!term || term.trim().length < 2) return;
    try {
      const clean = term.trim();
      setRecentSearches((prev) => {
        const updated = [clean, ...prev.filter((t) => t.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
        try {
          localStorage.setItem('fm_spotlight_recent', JSON.stringify(updated));
        } catch {}
        return updated;
      });
    } catch {}
  }, []);

  const clearRecentSearches = (e: React.MouseEvent) => {
    e.stopPropagation();
    setRecentSearches([]);
    try {
      localStorage.removeItem('fm_spotlight_recent');
    } catch {}
  };

  // Settings sections & deep-linkable features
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

  // Navigation routes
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
        id: 'nav-scanner',
        label: 'Scanner',
        sub: 'Quét hợp đồng nhiều trang chống mờ, xuất PDF không đóng dấu mờ',
        tag: 'Trang',
        searchText: 'quet tai lieu scanner camscanner pdf hop dong hdmb dntt',
        path: '/scanner',
        icon: <SFDocumentViewfinderFill size={16} />,
        iconBg: 'bg-sky-500/12 dark:bg-sky-500/20',
        iconColor: 'text-sky-600 dark:text-sky-400',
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

  // Multi-step 1-click chained workflows (Apple Shortcuts style) + quick actions
  const systemActions = useMemo<PaletteItem[]>(
    () => [
      {
        type: 'action',
        id: 'wf-start-shift',
        label: 'Khởi động ca làm việc',
        sub: 'Mở Bàn làm việc → Mở Ghi chú nhanh → Quét ngầm trạng thái khóa Gemini AI',
        searchText: 'khoi dong ca lam viec bat dau ngay moi workflow chuoi tac vu nhanh shortcuts',
        icon: <SFBoltFill size={16} />,
        iconBg: 'bg-[#0071e3]/12 dark:bg-[#0a84ff]/22',
        iconColor: 'text-[#0071e3] dark:text-[#64d2ff]',
        action: () => {
          handleClose();
          navigate('/?tab=links');
          useNoteStore.getState().openNote();
          probeAllKeysRealtime().catch(() => {});
          toast.success('Đã khởi động ca làm việc: Bàn làm việc, Ghi chú & kiểm tra AI sẵn sàng.');
        },
      },
      {
        type: 'action',
        id: 'wf-backup-report',
        label: 'Sao lưu & Xuất báo cáo nhanh',
        sub: 'Xuất file Excel 6 sheet → Mở ngay khu vực mã hóa .buyobackup',
        searchText: 'sao luu xuat bao cao excel buyobackup backup nhanh workflow chuoi tac vu',
        icon: <SFArchivebox size={16} />,
        iconBg: 'bg-emerald-500/12 dark:bg-emerald-500/20',
        iconColor: 'text-emerald-600 dark:text-emerald-400',
        action: () => {
          handleClose();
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
        searchText: 'tap trung sau focus mode dark mode ghi chu moi viet nhanh workflow chuoi tac vu',
        icon: <SFMoonFill size={16} />,
        iconBg: 'bg-indigo-500/12 dark:bg-indigo-500/20',
        iconColor: 'text-indigo-600 dark:text-indigo-400',
        action: () => {
          handleClose();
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
        searchText: 'kiem tra suc khoe ai ocr gemini api key quet han muc quota workflow chuoi tac vu',
        icon: <SFSparkles size={16} />,
        iconBg: 'bg-violet-500/12 dark:bg-violet-500/20',
        iconColor: 'text-violet-600 dark:text-violet-400',
        action: () => {
          handleClose();
          navigate('/settings?tab=ai');
          probeAllKeysRealtime()
            .then((results) => {
              const ready = results.filter((r) => r.status === 'active').length;
              toast.success(ready > 0 ? `Quét xong: ${ready}/${results.length} khóa Gemini sẵn sàng.` : 'Đã quét xong danh sách khóa Gemini.');
            })
            .catch(() => {});
        },
      },
      {
        type: 'action',
        id: 'wf-end-shift-lock',
        label: 'Đóng ca an toàn (Xóa clipboard & Khóa)',
        sub: 'Xóa trắng bộ nhớ tạm chống lộ mật khẩu → Khóa màn hình bảo vệ ngay',
        searchText: 'dong ca an toan khoa man hinh xoa clipboard pin lock shield workflow chuoi tac vu',
        icon: <SFLock size={16} />,
        iconBg: 'bg-rose-500/12 dark:bg-rose-500/20',
        iconColor: 'text-rose-600 dark:text-rose-400',
        action: () => {
          handleClose();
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
          handleClose();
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
          handleClose();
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
          handleClose();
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
          handleClose();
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
          handleClose();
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
          handleClose();
        },
      },
    ],
    [isDarkTheme, onOpenImportModal, navigate, handleClose]
  );

  // Filter, score, and rank results across every entity in Buyo
  const { results, counts } = useMemo(() => {
    const normalizedQuery = normalizeSearchText(query);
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

    const allScannedDocs: PaletteItem[] = scannedDocs.map((doc) => ({
      type: 'scanner',
      id: doc.id,
      scanDocId: doc.id,
      label: doc.title,
      sub: `${doc.pageCount} trang${doc.tags.length ? ` · ${doc.tags.join(', ')}` : ''}${doc.ocrSummary ? ` · ${doc.ocrSummary.slice(0, 70)}` : ''}`,
      tag: doc.tags[0] || 'Tài liệu scan',
      searchText: `${doc.tags.join(' ')} ${doc.ocrSummary || ''} tai lieu scan quet pdf`,
      icon: <SFDocumentViewfinderFill size={15} />,
      iconBg: 'bg-sky-500/12 dark:bg-sky-500/20',
      iconColor: 'text-sky-600 dark:text-sky-400',
    }));

    const matchedPOs = filterAndSort(allPOs);
    const matchedScannedDocs = filterAndSort(allScannedDocs);
    const matchedNotes = filterAndSort(allNotes);
    const matchedLinks = filterAndSort(allLinks);
    const matchedAccounts = filterAndSort(allAccounts);
    const matchedStores = filterAndSort(allStores);
    const matchedSettings = filterAndSort(settingItems);
    const matchedActions = filterAndSort([...systemActions, ...navItems]);

    const countsObj: Record<FilterCategory, number> = {
      all:
        matchedPOs.length +
        matchedScannedDocs.length +
        matchedNotes.length +
        matchedLinks.length +
        matchedAccounts.length +
        matchedStores.length +
        matchedSettings.length +
        matchedActions.length,
      po: matchedPOs.length,
      scanner: matchedScannedDocs.length,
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
        // Rank all matched items globally by score so the best match always floats to the top
        const combined = [
          ...matchedPOs,
          ...matchedScannedDocs,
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
          .slice(0, 24)
          .map((entry) => entry.item);
      } else {
        // Clean, uncluttered curated zero-state suggestions
        list = [
          navItems[0], // Bàn làm việc
          systemActions[0], // Mở Ghi chú nhanh
          systemActions[1], // Tạo ghi chú mới
          systemActions[2], // Nhập Excel
          systemActions[3], // Chuyển giao diện
          settingItems[0], // Sao lưu & phục hồi
        ];
      }
    } else if (activeCategory === 'po') {
      list = matchedPOs;
    } else if (activeCategory === 'scanner') {
      list = matchedScannedDocs;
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
  }, [query, activeCategory, orders, scannedDocs, notes, links, accounts, stores, settingItems, systemActions, navItems]);

  // Reset highlight & scroll on query/category change: only auto-highlight when user actively typed a query
  useEffect(() => {
    setSelectedIndex(query.trim().length > 0 && results.length > 0 ? 0 : -1);
    listRef.current?.scrollTo({ top: 0 });
  }, [query, activeCategory, results.length]);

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
        handleClose();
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

      if (item.type === 'scanner' && item.scanDocId) {
        const targetDocId = item.scanDocId;
        handleClose();
        navigate(`/scanner?doc=${encodeURIComponent(targetDocId)}`);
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
      } else if (
        (item.type === 'nav' || item.type === 'setting') &&
        item.path
      ) {
        navigate(item.path);
      }
      handleClose();
    },
    [query, saveRecentTerm, navigate, handleClose]
  );

  // Compact dynamic quick-lookup suggestions (shown only when there is no recent history)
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

  // Keyboard navigation & shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (isOpen) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          handleClose();
        }
        return;
      }
      if (!isOpen || isClosing) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        handleClose();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const catKeys: FilterCategory[] = ['all', 'po', 'scanner', 'note', 'link', 'account', 'store', 'setting', 'action'];
        const currentIdx = catKeys.indexOf(activeCategory);
        const nextIdx = e.shiftKey
          ? (currentIdx - 1 + catKeys.length) % catKeys.length
          : (currentIdx + 1) % catKeys.length;
        setActiveCategory(catKeys[nextIdx]);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => {
          if (results.length === 0) return -1;
          if (prev < 0) return 0;
          return prev < results.length - 1 ? prev + 1 : 0;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => {
          if (results.length === 0) return -1;
          if (prev <= 0) return results.length - 1;
          return prev - 1;
        });
      } else if (e.key === 'Home') {
        if (results.length > 0) {
          e.preventDefault();
          setSelectedIndex(0);
        }
      } else if (e.key === 'End') {
        if (results.length > 0) {
          e.preventDefault();
          setSelectedIndex(results.length - 1);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const targetIdx = selectedIndex >= 0 && selectedIndex < results.length ? selectedIndex : 0;
        if (results[targetIdx]) {
          handleExecute(results[targetIdx]);
        }
      } else if (
        e.key === ' ' &&
        document.activeElement !== inputRef.current &&
        selectedIndex >= 0 &&
        results[selectedIndex]
      ) {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl?.getAttribute('role') === 'option') {
          e.preventDefault();
          handleExecute(results[selectedIndex]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isClosing, results, selectedIndex, activeCategory, handleClose, handleExecute]);

  // Keep keyboard-selected result scrolled into view
  useEffect(() => {
    if (selectedIndex < 0 || !listRef.current) return;
    const activeBtn = listRef.current.querySelector<HTMLElement>(`[data-cp-index="${selectedIndex}"]`);
    activeBtn?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!isMounted) return null;

  const filterTabs: { id: FilterCategory; label: string; count: number }[] = [
    { id: 'all', label: 'Tất cả', count: counts.all },
    { id: 'po', label: 'Đơn PO', count: counts.po },
    { id: 'scanner', label: 'Tài liệu scan', count: counts.scanner },
    { id: 'note', label: 'Ghi chú', count: counts.note },
    { id: 'link', label: 'Links', count: counts.link },
    { id: 'account', label: 'Tài khoản', count: counts.account },
    { id: 'store', label: 'Cửa hàng', count: counts.store },
    { id: 'setting', label: 'Cài đặt', count: counts.setting },
    { id: 'action', label: 'Tác vụ', count: counts.action },
  ];

  return createPortal(
    <div className="fixed inset-0 z-spotlight flex items-start justify-center pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] sm:pt-20 pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:px-4 pb-[env(safe-area-inset-bottom,0px)]">
      {/* Backdrop */}
      <div
        className={cn(
          'fixed inset-0 bg-black/45 dark:bg-black/70',
          isClosing ? 'liquid-backdrop-exit' : 'liquid-backdrop-enter'
        )}
        onClick={handleClose}
      />

      {/* Main Spotlight Dialog */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tìm kiếm nhanh Spotlight"
        className={cn(
          'relative w-[calc(100vw-24px)] sm:w-full max-w-2xl sm:max-w-[700px] max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-7rem)] bg-white dark:bg-[#1c1c1e] rounded-[22px] shadow-[0_32px_90px_rgba(0,0,0,0.32),0_10px_30px_rgba(0,0,0,0.12),inset_0_1.5px_1px_rgba(255,255,255,1)] dark:shadow-[0_36px_100px_rgba(0,0,0,0.85),0_12px_36px_rgba(0,0,0,0.6),inset_0_1.5px_1px_rgba(255,255,255,0.14)] border border-black/10 dark:border-white/14 overflow-hidden overscroll-contain z-10 flex flex-col',
          isClosing ? 'liquid-droplet-exit' : 'liquid-droplet-enter'
        )}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 sm:px-5 py-3.5 border-b border-black/[0.06] dark:border-white/10 bg-white dark:bg-[#1e1e24]">
          <div className="w-8 h-8 rounded-xl bg-[#0071e3]/10 dark:bg-[#2997ff]/15 text-[#0066cc] dark:text-[#2997ff] flex items-center justify-center shrink-0">
            <SFMagnifyingglass size={16} />
          </div>

          <input
            ref={inputRef}
            autoFocus
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-autocomplete="list"
            aria-activedescendant={selectedIndex >= 0 ? `cp-option-${selectedIndex}` : undefined}
            aria-label="Tìm ghi chú, links, tài khoản, cửa hàng, cài đặt"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm kiếm trong Buyo..."
            className="w-full text-[16.5px] tracking-[-0.015em] bg-transparent text-[#1d1d1f] dark:text-white placeholder:text-[#86868b] dark:placeholder:text-[#8e8e93] border-0 outline-none ring-0 p-0 shadow-none font-normal"
            style={{ outline: 'none', boxShadow: 'none', border: 'none', caretColor: '#0071e3' }}
          />

          <div className="flex items-center gap-1.5 shrink-0">
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                className="px-2.5 py-1 rounded-full text-[12px] font-medium bg-black/[0.05] dark:bg-white/10 hover:bg-black/[0.1] dark:hover:bg-white/15 text-[#555558] dark:text-[#d1d1d6] transition-colors cursor-pointer active:scale-95 touch-manipulation"
                aria-label="Xóa từ khóa tìm kiếm"
                title="Xóa từ khóa tìm kiếm"
              >
                Xóa
              </button>
            )}

            <CloseButton
              onClick={handleClose}
              size="md"
              className="ml-0.5"
              title="Đóng tìm kiếm (Esc)"
            />
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div
          role="tablist"
          aria-label="Lọc danh mục tìm kiếm"
          className="flex items-center sm:flex-wrap gap-1.5 px-4 py-2 border-b border-black/[0.05] dark:border-white/[0.07] bg-[#f9f9fb] dark:bg-white/[0.02] overflow-x-auto sm:overflow-visible scrollbar-none touch-pan-x"
        >
          {filterTabs.map((cat, catIdx, arr) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={activeCategory === cat.id}
              aria-controls="command-palette-listbox"
              onClick={() => setActiveCategory(cat.id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  setActiveCategory(arr[(catIdx + 1) % arr.length].id);
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  setActiveCategory(arr[(catIdx - 1 + arr.length) % arr.length].id);
                }
              }}
              className={cn(
                'px-2.5 py-1 rounded-full font-semibold active:scale-95 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer flex items-center gap-1.5 whitespace-nowrap text-[12px]',
                activeCategory === cat.id
                  ? 'bg-[#0071e3] text-white shadow-[0_2px_8px_rgba(0,113,227,0.32)]'
                  : 'bg-black/[0.045] dark:bg-white/[0.07] text-[#555558] dark:text-[#d1d1d6] hover:bg-black/[0.08] dark:hover:bg-white/[0.13] hover:text-[#1d1d1f] dark:hover:text-white'
              )}
            >
              <span>{cat.label}</span>
              <span
                className={cn(
                  'text-[10.5px] font-medium tabular-nums',
                  activeCategory === cat.id ? 'text-white/90' : 'text-[#86868b] dark:text-[#98989f]'
                )}
              >
                {cat.count}
              </span>
            </button>
          ))}
        </div>

        <div className="sr-only" role="status" aria-live="polite">
          {query ? `Có ${results.length} kết quả cho ${query}` : `${results.length} mục đề xuất`}
        </div>

        {/* Content Body */}
        <div
          ref={listRef}
          className="flex-1 min-h-0 max-h-[440px] sm:max-h-[470px] overflow-y-auto overscroll-contain scrollbar-thin px-3.5 py-3 space-y-2 scroll-smooth"
        >
          {/* Single clean chip row when query is empty (Recent OR Quick Suggestions - never both stacked) */}
          {!query && (
            <div className="px-1.5 pb-1.5 space-y-3">
              {recentSearches.length > 0 ? (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                      <SFClock size={12.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                      Tìm kiếm gần đây
                    </span>
                    <button
                      type="button"
                      onClick={clearRecentSearches}
                      className="text-[11.5px] text-[#0066cc] dark:text-[#2997ff] hover:underline font-medium cursor-pointer"
                    >
                      Xóa lịch sử
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {recentSearches.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => setQuery(term)}
                        className="px-3 py-1 text-[12px] rounded-full bg-black/[0.04] dark:bg-white/[0.08] hover:bg-[#0071e3]/10 dark:hover:bg-[#2997ff]/15 hover:text-[#0066cc] dark:hover:text-[#4da6ff] text-[#1d1d1f] dark:text-white active:scale-95 transition-[transform,background-color,color] duration-150 border border-black/[0.06] dark:border-white/10 cursor-pointer font-medium"
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-2">
                    Tìm kiếm phổ biến
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {popularTags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setQuery(tag)}
                        className="px-3 py-1 text-[12px] rounded-full bg-black/[0.04] dark:bg-white/[0.08] hover:bg-[#0071e3]/10 dark:hover:bg-[#2997ff]/15 hover:text-[#0066cc] dark:hover:text-[#4da6ff] text-[#1d1d1f] dark:text-[#f5f5f7] active:scale-95 transition-[transform,background-color,color] duration-150 border border-black/[0.06] dark:border-white/10 cursor-pointer font-medium"
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-black/[0.06] dark:border-white/10 pt-2.5 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                {activeCategory === 'all' ? 'Đề xuất hàng đầu' : filterTabs.find((t) => t.id === activeCategory)?.label}
              </div>
            </div>
          )}

          {/* Clean Sentence-case Results Header when searching */}
          {query && (
            <div className="px-1.5 pt-0.5 pb-1 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center justify-between">
              <span>
                Kết quả cho &ldquo;{query}&rdquo; ({results.length})
              </span>
            </div>
          )}

          {/* Results List */}
          {results.length > 0 ? (
            <div
              id="command-palette-listbox"
              role="listbox"
              aria-label="Kết quả tìm kiếm"
              className="space-y-1"
              onMouseLeave={() => {
                if (!query.trim()) setSelectedIndex(-1);
              }}
            >
              {results.map((item, idx) => {
                const isSelected = idx === selectedIndex;
                const copyKey = `${item.type}-${item.id}`;
                const isCopied = copiedItemId === copyKey;
                return (
                  <div
                    key={`${item.type}-${item.id || item.path}-${idx}`}
                    id={`cp-option-${idx}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    data-cp-index={idx}
                    onClick={() => handleExecute(item)}
                    onMouseEnter={() => handleItemMouseEnter(idx)}
                    className={cn(
                      'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left active:scale-[0.99] transition-[transform,background-color] duration-150 ease-spring group cursor-pointer',
                      isSelected
                        ? 'bg-[#0071e3]/10 dark:bg-[#0A84FF]/26 dark:ring-1 dark:ring-[#64D2FF]/25'
                        : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.06]'
                    )}
                  >
                    {/* Category Icon */}
                    <div
                      className={cn(
                        'w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150',
                        item.iconBg,
                        item.iconColor,
                        isSelected ? 'scale-105' : 'group-hover:scale-105'
                      )}
                    >
                      {item.icon}
                    </div>

                    {/* Title & Subtitle */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <HighlightedText
                          text={item.label}
                          query={query}
                          className={cn(
                            'truncate text-[13.5px]',
                            isSelected
                              ? 'text-[#0066cc] dark:text-white font-semibold'
                              : 'text-[#1d1d1f] dark:text-white font-medium'
                          )}
                        />
                        {item.tag && (
                          <span className={cn(
                            'text-[10.5px] font-medium px-1.5 py-0.5 rounded-md shrink-0',
                            isSelected
                              ? 'bg-black/[0.06] dark:bg-white/15 text-[#555558] dark:text-white/90'
                              : 'bg-black/[0.045] dark:bg-white/[0.09] text-[#6e6e73] dark:text-[#c7c7cc]'
                          )}>
                            {item.tag}
                          </span>
                        )}
                      </div>
                      {item.sub && (
                        <div className={cn(
                          'text-[12px] truncate mt-0.5',
                          isSelected ? 'text-[#555558] dark:text-[#e5e5ea]' : 'text-[#636366] dark:text-[#a1a1a6]'
                        )}>
                          <HighlightedText text={item.sub} query={query} />
                        </div>
                      )}
                    </div>

                    {/* 1-Click Direct Copy Action */}
                    {item.copyText && (
                      <button
                        type="button"
                        onClick={(e) => handleQuickCopy(e, item)}
                        className={cn(
                          'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-[background-color,color,transform,opacity] duration-200 ease-spring active:scale-[0.96] cursor-pointer shrink-0',
                          isCopied
                            ? 'bg-emerald-500/14 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                            : 'bg-black/[0.05] dark:bg-white/[0.09] hover:bg-[#0071e3] dark:hover:bg-[#0a84ff] hover:text-white text-[#555558] dark:text-[#d1d1d6] opacity-90 group-hover:opacity-100'
                        )}
                        title={`Sao chép nhanh ${item.copyLabel || 'nội dung'}`}
                        aria-label={`Sao chép ${item.copyLabel || 'nội dung'}`}
                      >
                        {isCopied ? (
                          <SFCheckmark size={11.5} />
                        ) : (
                          <SFSquareOnSquare size={11.5} />
                        )}
                        <span className="hidden sm:inline">
                          {isCopied
                            ? 'Đã chép'
                            : item.type === 'account'
                            ? 'Chép MK'
                            : item.type === 'store'
                            ? 'Chép CH'
                            : 'Chép'}
                        </span>
                      </button>
                    )}

                    {/* Right Action Hint */}
                    {isSelected ? (
                      <div className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/16 text-[11px] font-semibold text-[#0066cc] dark:text-white shrink-0">
                        <span>Mở</span>
                        <SFReturn size={12} />
                      </div>
                    ) : item.url || item.mapsUrl ? (
                      <SFArrowUpRightSquare size={14} className="shrink-0 text-[#86868b] opacity-40 group-hover:opacity-80 transition-opacity" />
                    ) : (
                      <SFArrowRight size={14} className="shrink-0 text-[#86868b] opacity-40 group-hover:opacity-80 transition-opacity" />
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div id="command-palette-listbox" role="listbox" aria-label="Kết quả tìm kiếm" className="py-10 text-center px-4">
              <div className="w-10 h-10 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.06] dark:border-white/10 flex items-center justify-center mx-auto mb-2.5 text-[#76767b]">
                <SFMagnifyingglass size={20} className="opacity-45" />
              </div>
              <p className="text-[13.5px] font-medium text-[#1d1d1f] dark:text-white">
                Không tìm thấy kết quả cho &ldquo;{query}&rdquo;
              </p>
              <p className="text-[12px] text-[#6e6e73] dark:text-[#98989f] mt-1 max-w-sm mx-auto">
                Thử tìm theo tên ghi chú, mã cửa hàng (FM01), phần mềm (SAP, POS) hoặc cài đặt.
              </p>
              {activeCategory !== 'all' && (
                <button
                  type="button"
                  onClick={() => setActiveCategory('all')}
                  className="mt-3 px-3 py-1.5 rounded-full text-[12px] font-medium text-[#0066cc] dark:text-[#2997ff] bg-[#0071e3]/10 dark:bg-[#2997ff]/15 hover:bg-[#0071e3]/18 transition-colors cursor-pointer"
                >
                  Tìm trong tất cả danh mục
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer Navigation Bar */}
        <div className="hidden sm:flex px-5 py-2.5 border-t border-black/[0.06] dark:border-white/10 bg-[#f5f5f7]/90 dark:bg-[#18181c]/90 items-center justify-between text-[11.5px] text-[#636366] dark:text-[#98989f]">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-[#272729] rounded border border-black/[0.08] dark:border-white/10 shadow-2xs font-semibold text-[#1d1d1f] dark:text-white">
                ↑↓
              </kbd>
              <span>di chuyển</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-[#272729] rounded border border-black/[0.08] dark:border-white/10 shadow-2xs font-semibold text-[#1d1d1f] dark:text-white">
                ↵
              </kbd>
              <span>mở</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-[#272729] rounded border border-black/[0.08] dark:border-white/10 shadow-2xs font-semibold text-[#1d1d1f] dark:text-white">
                Tab
              </kbd>
              <span>đổi lọc</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-[#272729] rounded border border-black/[0.08] dark:border-white/10 shadow-2xs font-semibold text-[#1d1d1f] dark:text-white">
                Esc
              </kbd>
              <span>đóng</span>
            </span>
          </div>

          <span className="font-semibold text-[11px] text-[#6e6e73] dark:text-[#8e8e93]">
            Buyo Spotlight
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
};
