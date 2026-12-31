import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  SFLink,
  SFShieldFill,
  SFStorefront,
  SFPlus,
  SFArrowDownDocument,
  SFArrowUpDocument,
  SFDocumentOnClipboard,
} from 'sf-symbols-lib';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { useUiStore } from '@/stores/ui-store';
import { dataService } from '@/services/dataService';
import { LinkItem, AccountItem, StoreItem } from '@/types/workspace';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { useDirectionalTab } from '@/lib/motion';
import { sanitizeUrl } from '@/lib/utils';
import { copySensitiveToClipboard } from '@/lib/clipboardSecurity';
import toast from 'react-hot-toast';
import { useWorkspaceData, type WorkspaceTabType, type DeleteTarget } from './hooks/useWorkspaceData';
import { useTableDragAndDrop } from './hooks/useTableDragAndDrop';
import { WorkspaceSearchBar } from './components/WorkspaceSearchBar';
import { WorkspaceTables } from './components/WorkspaceTables';
import { BatchActionBar } from './components/BatchActionBar';
import { TodayFocusStrip } from './components/TodayFocusStrip';
import { sortLinksWithFavorites } from './utils/linkSort';
import { formatStoreSummary } from './utils/storeFormat';
import { isCurrentBatchDelete, pickVisibleSelection, snapshotBatchDelete, type BatchDeleteSnapshot } from './utils/batchSelection';

const loadQuickPasteModal = () =>
  import('@/components/excel/QuickPasteModal').then((m) => ({ default: m.QuickPasteModal }));
const loadLinkDrawerForm = () =>
  import('@/components/forms/LinkDrawerForm').then((m) => ({ default: m.LinkDrawerForm }));
const loadAccountDrawerForm = () =>
  import('@/components/forms/AccountDrawerForm').then((m) => ({ default: m.AccountDrawerForm }));
const loadStoreDrawerForm = () =>
  import('@/components/forms/StoreDrawerForm').then((m) => ({ default: m.StoreDrawerForm }));
const loadMapPreviewModal = () =>
  import('@/components/ui/MapPreviewModal').then((m) => ({ default: m.MapPreviewModal }));

const QuickPasteModal = React.lazy(loadQuickPasteModal);
const LinkDrawerForm = React.lazy(loadLinkDrawerForm);
const AccountDrawerForm = React.lazy(loadAccountDrawerForm);
const StoreDrawerForm = React.lazy(loadStoreDrawerForm);
const MapPreviewModal = React.lazy(loadMapPreviewModal);

const EMPTY_LINKS: LinkItem[] = [];
const EMPTY_ACCOUNTS: AccountItem[] = [];
const EMPTY_STORES: StoreItem[] = [];
const EMPTY_STRINGS: string[] = [];
const EMPTY_STORE_TYPE_COUNTS: Record<string, number> = {};

const TAB_ORDER = ['accounts', 'links', 'stores'] as const;

function resolveWorkspaceTab(raw: string | null): WorkspaceTabType {
  if (raw === 'links' || raw === 'stores') {
    return raw;
  }
  return 'accounts';
}

export const UnifiedWorkspacePage: React.FC<{ isActive?: boolean; routeSearch?: string }> = React.memo(({ isActive = true, routeSearch = '' }) => {
  const [activeTab, setActiveTab] = useState<WorkspaceTabType>(() => {
    const initialSearch = routeSearch || (typeof window !== 'undefined' ? window.location.search : '');
    return resolveWorkspaceTab(new URLSearchParams(initialSearch).get('tab'));
  });

  // Keep activeTab in sync when URL query param changes while this route is active
  useEffect(() => {
    if (!isActive || !routeSearch) return;
    const tabFromUrl = new URLSearchParams(routeSearch).get('tab');
    if (tabFromUrl) {
      const resolved = resolveWorkspaceTab(tabFromUrl);
      setActiveTab((prev) => (prev !== resolved ? resolved : prev));
    }
  }, [isActive, routeSearch]);

  const { animationClass } = useDirectionalTab(activeTab, TAB_ORDER);

  const {
    links,
    accounts,
    stores,
    loading,
    loadError,
    loadData,
    upsertLink,
    upsertAccount,
    upsertStore,
    handleReorder,
    handleToggleFavorite,
    handleToggleFavoriteAccount,
    handleToggleFavoriteStore,
    deleteSingleItem,
    deleteBatchItems,
  } = useWorkspaceData();

  const {
    draggedId,
    dragOverId,
    dropPosition,
    dragGhostRef,
    handleDragStart,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleDragEnd,
    handlePointerDown,
    handleTouchStart,
    handleKeyboardReorder,
  } = useTableDragAndDrop(activeTab, handleReorder);

  // Search & Filter
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedStoreType, setSelectedStoreType] = useState('ALL');
  const [quickPasteOpen, setQuickPasteOpen] = useState(false);
  const [hasOpenedQuickPaste, setHasOpenedQuickPaste] = useState(false);

  useEffect(() => {
    if (quickPasteOpen && !hasOpenedQuickPaste) {
      setHasOpenedQuickPaste(true);
    }
  }, [quickPasteOpen, hasOpenedQuickPaste]);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
    }, 120);
    return () => clearTimeout(handler);
  }, [search]);

  // Inline Password reveal & 1-Click Copy state
  const [showPasswordMap, setShowPasswordMap] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Drawers & Modals (lazy-mounted on first open so initial startup stays lean)
  const [linkDrawerOpen, setLinkDrawerOpen] = useState(false);
  const [hasOpenedLinkDrawer, setHasOpenedLinkDrawer] = useState(false);
  const [editingLink, setEditingLink] = useState<LinkItem | null>(null);

  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [hasOpenedAccountDrawer, setHasOpenedAccountDrawer] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountItem | null>(null);

  const [storeDrawerOpen, setStoreDrawerOpen] = useState(false);
  const [hasOpenedStoreDrawer, setHasOpenedStoreDrawer] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreItem | null>(null);
  const [previewMapStore, setPreviewMapStore] = useState<StoreItem | null>(null);
  const [hasOpenedMapPreview, setHasOpenedMapPreview] = useState(false);

  useEffect(() => {
    if (linkDrawerOpen && !hasOpenedLinkDrawer) setHasOpenedLinkDrawer(true);
  }, [linkDrawerOpen, hasOpenedLinkDrawer]);

  useEffect(() => {
    if (accountDrawerOpen && !hasOpenedAccountDrawer) setHasOpenedAccountDrawer(true);
  }, [accountDrawerOpen, hasOpenedAccountDrawer]);

  useEffect(() => {
    if (storeDrawerOpen && !hasOpenedStoreDrawer) setHasOpenedStoreDrawer(true);
  }, [storeDrawerOpen, hasOpenedStoreDrawer]);

  useEffect(() => {
    if (previewMapStore && !hasOpenedMapPreview) setHasOpenedMapPreview(true);
  }, [previewMapStore, hasOpenedMapPreview]);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const selectionOwnerRef = useRef(activeTab);
  const [batchDeleteTarget, setBatchDeleteTarget] = useState<BatchDeleteSnapshot | null>(null);
  const batchDeleteOpen = Boolean(batchDeleteTarget);
  const lastBatchDeleteTargetRef = useRef<BatchDeleteSnapshot | null>(null);
  if (batchDeleteTarget) lastBatchDeleteTargetRef.current = batchDeleteTarget;
  const shownBatchDeleteTarget = batchDeleteTarget ?? lastBatchDeleteTargetRef.current;
  const batchDeleteInFlightRef = useRef(false);
  const batchContextRef = useRef({ activeTab, isActive });
  batchContextRef.current = { activeTab, isActive };

  useEffect(() => {
    // This page is cached by AppShell. A portal must never retain an actionable
    // selection across hidden routes or a different workspace dataset.
    selectionOwnerRef.current = activeTab;
    setSelectedIds((prev) => prev.size ? new Set<string>() : prev);
    setBatchDeleteTarget(null);
  }, [activeTab, isActive]);

  // Handle deep-link URL params: ?tab=<tab>&action=add and ?tab=<tab>&q=<query>
  useEffect(() => {
    if (!isActive || !routeSearch) return;
    const params = new URLSearchParams(routeSearch);
    const actionFromUrl = params.get('action');
    const qFromUrl = params.get('q');
    if (actionFromUrl !== 'add' && qFromUrl === null) return;

    const resolvedTab = resolveWorkspaceTab(params.get('tab'));

    if (actionFromUrl === 'add') {
      if (resolvedTab === 'links') {
        setEditingLink(null);
        setLinkDrawerOpen(true);
      } else if (resolvedTab === 'accounts') {
        setEditingAccount(null);
        setAccountDrawerOpen(true);
      } else if (resolvedTab === 'stores') {
        setEditingStore(null);
        setStoreDrawerOpen(true);
      }
    }

    if (qFromUrl !== null) {
      setSearch(qFromUrl);
      setDebouncedSearch(qFromUrl);
    }

    params.delete('action');
    params.delete('q');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
  }, [isActive, routeSearch]);

  // Listen to global workspace refresh event (e.g. after Excel import)
  useEffect(() => {
    const handleWorkspaceRefresh = (event: Event) => {
      const domains = (event as CustomEvent<{ domains?: string[] }>).detail?.domains;
      if (domains && !domains.some((domain) => ['all', 'links', 'accounts', 'stores'].includes(domain))) return;
      void loadData({ silent: true });
    };
    window.addEventListener('fm:workspace-refresh', handleWorkspaceRefresh);
    return () => window.removeEventListener('fm:workspace-refresh', handleWorkspaceRefresh);
  }, [loadData]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const hasOpenOverlay =
        linkDrawerOpen ||
        accountDrawerOpen ||
        storeDrawerOpen ||
        !!previewMapStore ||
        !!deleteTarget ||
        quickPasteOpen ||
        batchDeleteOpen;
      if (
        isActive &&
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        selectedIds.size > 0 &&
        !hasOpenOverlay
      ) {
        setSelectedIds(new Set());
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedIds.size,
    linkDrawerOpen,
    accountDrawerOpen,
    storeDrawerOpen,
    previewMapStore,
    deleteTarget,
    batchDeleteOpen,
    quickPasteOpen,
    isActive,
  ]);

  const handleTogglePassword = useCallback((id: string) => {
    setShowPasswordMap((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleTabChange = useCallback((tab: WorkspaceTabType) => {
    setActiveTab(tab);
    setSearch('');
    setSelectedCategory('ALL');
    setSelectedStoreType('ALL');
    setSelectedIds(new Set());
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      params.set('tab', tab);
      const nextUrl = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, []);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = useCallback((text: string, label: string, key: string) => {
    if (!text) {
      toast.error('Không có nội dung để sao chép');
      return;
    }
    const lowerLabel = label.toLowerCase();
    const isSensitive =
      key.startsWith('pass-') ||
      key.startsWith('combo-') ||
      lowerLabel.includes('mật khẩu') ||
      lowerLabel.includes('tk & mk') ||
      lowerLabel.includes('tk&mk');

    const copyPromise = isSensitive
      ? copySensitiveToClipboard(text)
      : navigator.clipboard.writeText(text).then(
          () => true,
          () => false
        );

    copyPromise
      .then((ok) => {
        if (!ok) {
          toast.error('Trình duyệt từ chối quyền sao chép');
          return;
        }
        setCopiedKey(key);
        toast.success(
          isSensitive ? `Đã sao chép ${label} (tự xóa sau 45s)` : `Đã sao chép ${label}`,
          { id: 'clipboard-copy', duration: 1500 }
        );
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 1800);
      })
      .catch(() => {
        toast.error('Trình duyệt từ chối quyền sao chép');
      });
  }, []);

  const handleEditLink = useCallback((item: LinkItem) => {
    setEditingLink(item);
    setLinkDrawerOpen(true);
  }, []);

  const handleDeleteLink = useCallback((item: LinkItem) => {
    setDeleteTarget({ type: 'links', id: item.id, label: item.hangMuc });
  }, []);

  const handleEditAccount = useCallback((item: AccountItem) => {
    setEditingAccount(item);
    setAccountDrawerOpen(true);
  }, []);

  const handleDeleteAccount = useCallback((item: AccountItem) => {
    setDeleteTarget({ type: 'accounts', id: item.id, label: item.software });
  }, []);

  const handleEditStore = useCallback((item: StoreItem) => {
    setEditingStore(item);
    setStoreDrawerOpen(true);
  }, []);

  const handleDeleteStore = useCallback((item: StoreItem) => {
    setDeleteTarget({ type: 'stores', id: item.id, label: item.storeCode });
  }, []);

  const handlePreviewMapStore = useCallback((item: StoreItem) => {
    setPreviewMapStore(item);
  }, []);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    try {
      await deleteSingleItem(deleteTarget);
      setDeleteTarget(null);
    } catch {
      toast.error('Lỗi khi xóa mục này', { id: 'delete-status' });
    }
  }, [deleteTarget, deleteSingleItem]);

  const categories = useMemo(() => {
    if (activeTab !== 'links') return EMPTY_STRINGS;
    const set = new Set<string>();
    links.forEach((l) => {
      if (l.category?.trim()) set.add(l.category.trim());
    });
    return Array.from(set).sort();
  }, [activeTab, links]);

  const filteredLinks = useMemo(() => {
    if (activeTab !== 'links') return EMPTY_LINKS;
    let result = links;
    if (selectedCategory !== 'ALL') result = result.filter((l) => l.category === selectedCategory);
    if (debouncedSearch.trim()) {
      const q = debouncedSearch.trim().toLowerCase();
      result = result.filter(
        (l) =>
          l.hangMuc.toLowerCase().includes(q) ||
          (l.category && l.category.toLowerCase().includes(q)) ||
          (l.note && l.note.toLowerCase().includes(q)) ||
          (l.link && l.link.toLowerCase().includes(q))
      );
    }
    return sortLinksWithFavorites(result);
  }, [activeTab, links, debouncedSearch, selectedCategory]);

  const { storeTypes, storeTypeCounts } = useMemo(() => {
    if (activeTab !== 'stores') {
      return {
        storeTypes: EMPTY_STRINGS,
        storeTypeCounts: EMPTY_STORE_TYPE_COUNTS,
      };
    }
    const counts: Record<string, number> = {};
    stores.forEach((s) => {
      const t = s.type?.trim();
      if (t) {
        counts[t] = (counts[t] || 0) + 1;
      }
    });
    return {
      storeTypes: Object.keys(counts).sort(),
      storeTypeCounts: counts,
    };
  }, [activeTab, stores]);

  const filteredAccounts = useMemo(() => {
    if (activeTab !== 'accounts') return EMPTY_ACCOUNTS;
    let result = accounts;
    if (debouncedSearch.trim()) {
      const q = debouncedSearch.trim().toLowerCase();
      result = result.filter(
        (a) =>
          a.software.toLowerCase().includes(q) ||
          a.username.toLowerCase().includes(q) ||
          (a.link && a.link.toLowerCase().includes(q)) ||
          (a.note && a.note.toLowerCase().includes(q))
      );
    }
    return [...result].sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
  }, [activeTab, accounts, debouncedSearch]);

  const filteredStores = useMemo(() => {
    if (activeTab !== 'stores') return EMPTY_STORES;
    let result = stores;
    if (selectedStoreType !== 'ALL') {
      result = result.filter((s) => s.type?.trim() === selectedStoreType);
    }
    if (debouncedSearch.trim()) {
      const q = debouncedSearch.trim().toLowerCase();
      result = result.filter(
        (s) =>
          s.storeCode.toLowerCase().includes(q) ||
          s.address.toLowerCase().includes(q) ||
          (s.type && s.type.toLowerCase().includes(q))
      );
    }
    return [...result].sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
  }, [activeTab, stores, debouncedSearch, selectedStoreType]);

  // Use intersection immediately, even in the render before the pruning effect.
  // Hidden/deleted rows must never be targeted by a toolbar action.
  const visibleSelection = useMemo(() => isActive && selectionOwnerRef.current === activeTab
    ? pickVisibleSelection(selectedIds, activeTab === 'links' ? filteredLinks : activeTab === 'accounts' ? filteredAccounts : filteredStores)
    : new Set<string>(), [isActive, activeTab, selectedIds, filteredLinks, filteredAccounts, filteredStores]);
  useEffect(() => {
    if (selectedIds.size !== visibleSelection.size) setSelectedIds(visibleSelection);
  }, [selectedIds, visibleSelection]);

  const batchLinkTargets = useMemo(() => activeTab === 'links'
    ? filteredLinks.filter((link) => visibleSelection.has(link.id)).map((link) => sanitizeUrl(link.link)).filter((url): url is string => Boolean(url))
    : [], [activeTab, filteredLinks, visibleSelection]);

  const handleClearFilters = useCallback(() => {
    setSearch('');
    setDebouncedSearch('');
    setSelectedCategory('ALL');
    setSelectedStoreType('ALL');
  }, []);

  const handleToggleSelect = useCallback((id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    const currentList =
      activeTab === 'links'
        ? filteredLinks
        : activeTab === 'accounts'
        ? filteredAccounts
        : filteredStores;
    if (visibleSelection.size === currentList.length && currentList.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(currentList.map((i) => i.id)));
    }
  }, [activeTab, filteredLinks, filteredAccounts, filteredStores, visibleSelection.size]);


  const handleBatchOpenLinks = useCallback(() => {
    if (!isActive || activeTab !== 'links' || !batchLinkTargets.length) return;
    const maxTabs = 10;
    const targets = batchLinkTargets.slice(0, maxTabs);
    for (const safeUrl of targets) window.open(safeUrl, '_blank', 'noopener,noreferrer');
    // With noopener/noreferrer, even an opened tab can produce null. Don't
    // mistake that for failure or claim a confirmed count the browser won't expose.
    if (batchLinkTargets.length > maxTabs) {
      toast(`Đã gửi yêu cầu mở ${maxTabs} liên kết đầu tiên (giới hạn 10 tab/lần). Trình duyệt có thể chặn một số tab.`);
    } else {
      toast(`Đã gửi yêu cầu mở ${targets.length} liên kết. Nếu không thấy tab mới, hãy kiểm tra quyền cửa sổ bật lên.`, { id: 'batch-open' });
    }
  }, [activeTab, isActive, batchLinkTargets]);

  const handleBatchCopy = useCallback(async () => {
    if (!isActive || visibleSelection.size === 0) return;
    let lines: string[] = [];
    if (activeTab === 'stores') {
      lines = filteredStores.filter((s) => visibleSelection.has(s.id)).map((s) => formatStoreSummary(s));
    } else if (activeTab === 'links') {
      lines = filteredLinks.filter((l) => visibleSelection.has(l.id)).map((l) => `• ${l.hangMuc}: ${l.link}${l.note ? ` (${l.note})` : ''}`);
    } else {
      lines = filteredAccounts.filter((a) => visibleSelection.has(a.id)).map((a) => `• ${a.software} - TK: ${a.username}${a.link ? ` (${a.link})` : ''}`);
    }
    if (lines.length === 0) return;
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast.success(`Đã sao chép ${lines.length} mục đã chọn (sẵn sàng dán Zalo/Email)!`, { id: 'batch-copy' });
    } catch {
      toast.error('Trình duyệt từ chối quyền sao chép.');
    }
  }, [isActive, visibleSelection, activeTab, filteredStores, filteredLinks, filteredAccounts]);

  const handleRequestBatchDelete = useCallback(() => {
    if (!isActive || batchDeleteInFlightRef.current) return;
    setBatchDeleteTarget(snapshotBatchDelete(activeTab, visibleSelection));
  }, [activeTab, visibleSelection, isActive]);

  const handleConfirmBatchDelete = useCallback(async () => {
    if (batchDeleteInFlightRef.current) return;
    const target = batchDeleteTarget;
    if (!isCurrentBatchDelete(target, activeTab, visibleSelection, isActive)) {
      setBatchDeleteTarget(null);
      toast.error('Danh sách đã chọn đã thay đổi. Vui lòng chọn và xác nhận lại.');
      return;
    }
    batchDeleteInFlightRef.current = true;
    try {
      await deleteBatchItems(target.tab, [...target.ids]);
      // A late save from an older tab must not clear another tab's selection.
      const context = batchContextRef.current;
      if (context.isActive && context.activeTab === target.tab) {
        const deletedIds = new Set(target.ids);
        setSelectedIds((prev) => new Set([...prev].filter((id) => !deletedIds.has(id))));
      }
      setBatchDeleteTarget(null);
    } catch (err) {
      console.error('Lỗi khi xóa hàng loạt:', err);
      toast.error('Lỗi khi xóa hàng loạt các mục');
    } finally {
      batchDeleteInFlightRef.current = false;
    }
  }, [batchDeleteTarget, activeTab, visibleSelection, isActive, deleteBatchItems]);

  const handleOpenAdd = useCallback(() => {
    if (activeTab === 'links') {
      setEditingLink(null);
      setLinkDrawerOpen(true);
    } else if (activeTab === 'accounts') {
      setEditingAccount(null);
      setAccountDrawerOpen(true);
    } else if (activeTab === 'stores') {
      setEditingStore(null);
      setStoreDrawerOpen(true);
    }
  }, [activeTab]);

  const exportExcelIncludePasswords = useUiStore((s) => s.exportExcelIncludePasswords);

  const handleExport = useCallback(async () => {
    const dataset = activeTab === 'links' ? 'LINK' : activeTab === 'accounts' ? 'ACCOUNT' : 'STORE';
    try {
      const { excelService } = await import('@/services/excelService');
      await excelService.exportDataset(dataset, { maskPasswords: !exportExcelIncludePasswords });
    } catch (err) {
      console.error('Lỗi khi xuất Excel:', err);
      toast.error('Không thể xuất file Excel. Vui lòng thử lại.');
    }
  }, [activeTab, exportExcelIncludePasswords]);

  const resultCount =
    activeTab === 'links'
      ? filteredLinks.length
      : activeTab === 'accounts'
      ? filteredAccounts.length
      : filteredStores.length;

  return (
    <div className="w-full pb-[calc(env(safe-area-inset-bottom,0px)+5.5rem)]">
      {/* Top Bar: Sheet Tabs & Action Bar */}
      <div className="sticky-liquid-header -mx-4 sm:-mx-5 lg:-mx-6 px-4 sm:px-5 lg:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-3 lg:gap-4">
          <div className="max-w-full overflow-x-auto scrollbar-none flex-shrink-0">
            <SegmentedNavigation
              label="Danh mục bảng tính"
              activeId={activeTab}
              onChange={(tab) => handleTabChange(tab as WorkspaceTabType)}
              items={[
                { id: 'accounts', label: 'Tài khoản', icon: <SFShieldFill size={16} /> },
                { id: 'links', label: 'Links', icon: <SFLink size={16} /> },
                { id: 'stores', label: 'DS Cửa hàng', icon: <SFStorefront size={16} /> },
              ]}
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0">
            <Button
              variant="liquiGlass"
              size="sm"
              className="h-[38px] px-3.5 sm:px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
              onPointerEnter={() => void loadQuickPasteModal().catch(() => {})}
              onClick={() => setQuickPasteOpen(true)}
              icon={<SFDocumentOnClipboard size={14} className="text-amber-600 dark:text-amber-400" />}
              title="Dán nhanh nhiều dòng từ Excel, Google Sheets hoặc Zalo"
            >
              Dán nhanh
            </Button>

            <Button
              variant="liquiGlass"
              size="sm"
              className="h-[38px] px-3.5 sm:px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
              onClick={() => window.dispatchEvent(new CustomEvent('fm:open-import'))}
              icon={<SFArrowDownDocument size={14} className="text-emerald-600 dark:text-emerald-400" />}
              title="Nhập file Excel vào hệ thống"
            >
              Nhập
            </Button>

            <Button
              variant="liquiGlass"
              size="sm"
              className="h-[38px] px-3.5 sm:px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
              onClick={handleExport}
              icon={<SFArrowUpDocument size={14} className="text-[#0066cc] dark:text-[#2997ff]" />}
              title={
                activeTab === 'accounts'
                  ? exportExcelIncludePasswords
                    ? 'Xuất danh sách tài khoản ra Excel (có chứa mật khẩu gốc)'
                    : 'Xuất danh sách tài khoản ra Excel (mật khẩu được ẩn ••••••••)'
                  : 'Xuất bảng tính hiện tại ra file Excel (.xlsx)'
              }
            >
              Xuất
            </Button>

            <Button
              variant="primary"
              className="h-[38px] px-4 rounded-full text-[13px] leading-none font-semibold shadow-sm flex-1 basis-full sm:basis-auto sm:flex-initial justify-center whitespace-nowrap shrink-0"
              onClick={handleOpenAdd}
              icon={<SFPlus size={15} />}
            >
              {activeTab === 'accounts' && 'Thêm Tài khoản'}
              {activeTab === 'links' && 'Thêm Link'}
              {activeTab === 'stores' && 'Thêm Cửa hàng'}
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto space-y-4 mt-4">
        <TodayFocusStrip />

        <WorkspaceSearchBar
          activeTab={activeTab}
          search={search}
          onSearchChange={setSearch}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          categories={categories}
          links={links}
          selectedStoreType={selectedStoreType}
          onSelectStoreType={setSelectedStoreType}
          storeTypes={storeTypes}
          storeTypeCounts={storeTypeCounts}
          totalStoresCount={stores.length}
          resultCount={resultCount}
          loading={loading}
        />

        <WorkspaceTables
          activeTab={activeTab}
              animationClass={animationClass}
              loading={loading}
              loadError={loadError}
              onRetryLoad={loadData}
              search={search}
              selectedCategory={selectedCategory}
              selectedStoreType={selectedStoreType}
              onClearFilters={handleClearFilters}
              onOpenAdd={handleOpenAdd}
              filteredLinks={filteredLinks}
              filteredAccounts={filteredAccounts}
              filteredStores={filteredStores}
              selectedIds={visibleSelection}
              onToggleSelect={handleToggleSelect}
              onSelectAll={handleSelectAll}
              draggedId={draggedId}
              dragOverId={dragOverId}
              dropPosition={dropPosition}
              dragGhostRef={dragGhostRef}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onDragEnd={handleDragEnd}
              onPointerDownRow={handlePointerDown}
              onTouchStartRow={handleTouchStart}
              onKeyboardReorder={handleKeyboardReorder}
              copiedKey={copiedKey}
              onCopy={handleCopy}
              showPasswordMap={showPasswordMap}
              onTogglePassword={handleTogglePassword}
              onEditLink={handleEditLink}
              onDeleteLink={handleDeleteLink}
              onToggleFavoriteLink={handleToggleFavorite}
              onEditAccount={handleEditAccount}
              onDeleteAccount={handleDeleteAccount}
              onToggleFavoriteAccount={handleToggleFavoriteAccount}
              onPreviewMapStore={handlePreviewMapStore}
              onEditStore={handleEditStore}
              onDeleteStore={handleDeleteStore}
              onToggleFavoriteStore={handleToggleFavoriteStore}
        />

        {(linkDrawerOpen || hasOpenedLinkDrawer) && (
          <ErrorBoundary compact fallbackTitle="Biểu mẫu liên kết gặp sự cố">
            <React.Suspense fallback={null}>
              <LinkDrawerForm
                isOpen={linkDrawerOpen}
                onClose={() => setLinkDrawerOpen(false)}
                onSave={async (data) => {
                  if (editingLink) {
                    const saved = await dataService.updateLink(editingLink.id, data);
                    upsertLink(saved);
                    toast.success('Đã cập nhật link', { id: 'save-drawer-status' });
                  } else {
                    const saved = await dataService.createLink(data);
                    upsertLink(saved);
                    toast.success('Đã tạo liên kết mới', { id: 'save-drawer-status' });
                  }
                }}
                initialData={editingLink}
                existingCategories={categories}
              />
            </React.Suspense>
          </ErrorBoundary>
        )}

        {(accountDrawerOpen || hasOpenedAccountDrawer) && (
          <ErrorBoundary compact fallbackTitle="Biểu mẫu tài khoản gặp sự cố">
            <React.Suspense fallback={null}>
              <AccountDrawerForm
                isOpen={accountDrawerOpen}
                onClose={() => setAccountDrawerOpen(false)}
                onSave={async (data) => {
                  if (editingAccount) {
                    const saved = await dataService.updateAccount(editingAccount.id, data);
                    upsertAccount(saved);
                    toast.success('Đã cập nhật tài khoản', { id: 'save-drawer-status' });
                  } else {
                    const saved = await dataService.createAccount(data);
                    upsertAccount(saved);
                    toast.success('Đã tạo tài khoản mới', { id: 'save-drawer-status' });
                  }
                }}
                initialData={editingAccount}
              />
            </React.Suspense>
          </ErrorBoundary>
        )}

        {(storeDrawerOpen || hasOpenedStoreDrawer) && (
          <ErrorBoundary compact fallbackTitle="Biểu mẫu cửa hàng gặp sự cố">
            <React.Suspense fallback={null}>
              <StoreDrawerForm
                isOpen={storeDrawerOpen}
                onClose={() => setStoreDrawerOpen(false)}
                onSave={async (data) => {
                  if (editingStore) {
                    const saved = await dataService.updateStore(editingStore.id, data);
                    upsertStore(saved);
                    toast.success('Đã cập nhật cửa hàng', { id: 'save-drawer-status' });
                  } else {
                    const saved = await dataService.createStore(data);
                    upsertStore(saved);
                    toast.success('Đã thêm cửa hàng mới', { id: 'save-drawer-status' });
                  }
                }}
                initialData={editingStore}
              />
            </React.Suspense>
          </ErrorBoundary>
        )}

        <ConfirmDeleteDialog
          isOpen={!!deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
          title={`Xóa ${
            deleteTarget?.type === 'links'
              ? 'liên kết'
              : deleteTarget?.type === 'accounts'
              ? 'tài khoản'
              : 'cửa hàng'
          }?`}
          description={`Bạn có chắc chắn muốn xóa "${deleteTarget?.label}"? Thao tác này không thể hoàn tác.`}
        />

        {isActive && <BatchActionBar
          selectedCount={visibleSelection.size}
          openCount={Math.min(10, batchLinkTargets.length)}
          onBatchCopy={handleBatchCopy}
          onBatchOpenLinks={activeTab === 'links' ? handleBatchOpenLinks : undefined}
          onBatchDelete={handleRequestBatchDelete}
          onClearSelection={() => setSelectedIds(new Set())}
        />}

        {(!!previewMapStore || hasOpenedMapPreview) && (
          <ErrorBoundary compact fallbackTitle="Bản đồ xem nhanh gặp sự cố">
            <React.Suspense fallback={null}>
              <MapPreviewModal
                isOpen={!!previewMapStore}
                onClose={() => setPreviewMapStore(null)}
                store={previewMapStore}
              />
            </React.Suspense>
          </ErrorBoundary>
        )}

        {(quickPasteOpen || hasOpenedQuickPaste) && (
          <ErrorBoundary compact fallbackTitle="Cửa sổ Dán nhanh gặp sự cố">
            <React.Suspense fallback={null}>
              <QuickPasteModal
                isOpen={quickPasteOpen}
                activeTab={activeTab}
                onClose={() => setQuickPasteOpen(false)}
                onImported={async () => {
                  await loadData({ silent: true });
                  window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
                }}
              />
            </React.Suspense>
          </ErrorBoundary>
        )}

        <ConfirmDeleteDialog
          isOpen={isActive && batchDeleteOpen}
          onClose={() => setBatchDeleteTarget(null)}
          onConfirm={handleConfirmBatchDelete}
          title={`Xóa hàng loạt ${shownBatchDeleteTarget?.ids.length ?? 0} mục?`}
          description={`Bạn có chắc chắn muốn xóa ${shownBatchDeleteTarget?.ids.length ?? 0} mục đã chọn trong bảng ${
            shownBatchDeleteTarget?.tab === 'links' ? 'Links' : shownBatchDeleteTarget?.tab === 'accounts' ? 'Tài khoản' : 'Cửa hàng'
          }? Thao tác này không thể hoàn tác.`}
        />
      </div>
    </div>
  );
});
UnifiedWorkspacePage.displayName = 'UnifiedWorkspacePage';
