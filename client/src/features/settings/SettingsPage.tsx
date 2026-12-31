import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  SFPaintpalette,
  SFEnvelope,
  SFShieldFill,
  SFArchivebox,
  SFKey,
  SFBuilding2,
} from '@/components/ui/AppleIcon';
import { dataService } from '@/services/dataService';
import { poService } from '@/services/poService';
import { persistentStorage, StorageStatus } from '@/services/storage/persistentStorage';
import { autoBackupManager } from '@/services/autoBackupManager';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { useDirectionalTab } from '@/lib/motion';
import { getMotionScrollBehavior } from '@/lib/reducedMotion';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { BackupTab, type WorkspaceCounts } from './components/BackupTab';
import { CompanyProfileTab } from './components/CompanyProfileTab';
import { ShieldTab } from './components/ShieldTab';
import { SmtpTab } from './components/SmtpTab';
import { AiKeysTab } from './components/AiKeysTab';
import { AppearanceTab } from './components/AppearanceTab';

const SETTINGS_TABS = ['backup', 'company', 'shield', 'smtp', 'ai', 'appearance'] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

const isValidSettingsTab = (val: string | null): val is SettingsTab =>
  Boolean(val && (SETTINGS_TABS as readonly string[]).includes(val));

const resolveSettingsTab = (searchStr: string): SettingsTab => {
  const param = new URLSearchParams(searchStr).get('tab');
  return isValidSettingsTab(param) ? param : 'backup';
};

export const SettingsPage: React.FC<{ isActive?: boolean; routeSearch?: string }> = React.memo(({ isActive = true, routeSearch = '' }) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(() =>
    resolveSettingsTab(routeSearch || (typeof window !== 'undefined' ? window.location.search : ''))
  );
  const [visitedTabs, setVisitedTabs] = useState<Set<SettingsTab>>(() => new Set([activeTab]));
  const { animationClass } = useDirectionalTab(activeTab, SETTINGS_TABS);

  useEffect(() => {
    if (!isActive || !routeSearch) return;
    const param = new URLSearchParams(routeSearch).get('tab');
    if (isValidSettingsTab(param)) {
      setActiveTab((prev) => (prev !== param ? param : prev));
    }
  }, [isActive, routeSearch]);

  const tabScrollRef = useRef<HTMLDivElement>(null);
  const [tabOverflow, setTabOverflow] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });
  const updateTabOverflow = useCallback(() => {
    const el = tabScrollRef.current;
    if (!el) return;
    const nextLeft = el.scrollLeft > 4;
    const nextRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setTabOverflow((prev) => (prev.left === nextLeft && prev.right === nextRight ? prev : { left: nextLeft, right: nextRight }));
  }, []);

  useEffect(() => {
    const el = tabScrollRef.current;
    if (!el) return;
    updateTabOverflow();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateTabOverflow) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [updateTabOverflow]);

  useEffect(() => {
    setVisitedTabs((prev) => (prev.has(activeTab) ? prev : new Set(prev).add(activeTab)));
    const container = tabScrollRef.current;
    if (!container) return;
    const activeBtn = container.querySelector<HTMLElement>('[aria-selected="true"]');
    activeBtn?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: getMotionScrollBehavior() });
  }, [activeTab]);

  const handleTabChange = useCallback(
    (tab: string) => {
      if (!isValidSettingsTab(tab) || tab === activeTab) return;
      setActiveTab(tab);
      setVisitedTabs((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        params.set('tab', tab);
        const nextUrl = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    },
    [activeTab]
  );

  const [counts, setCounts] = useState<WorkspaceCounts>({
    links: 0,
    accounts: 0,
    stores: 0,
    notes: 0,
    todos: 0,
    poOrders: 0,
    activities: 0,
  });
  const [storageBytes, setStorageBytes] = useState<number>(0);

  const [storageStatus, setStorageStatus] = useState<StorageStatus>({
    isPersisted: false,
    supported: false,
  });
  const [lastAutoBackupTime, setLastAutoBackupTime] = useState<Date | null>(
    autoBackupManager.getLastBackupTime()
  );
  const [isAutoSyncing, setIsAutoSyncing] = useState<boolean>(
    autoBackupManager.getIsSyncing()
  );

  const loadStats = useCallback(async () => {
    try {
      const [summary, acts, pos] = await Promise.all([
        dataService.getWorkspaceSummary(),
        dataService.getActivities(100),
        poService.getAllPOs().catch(() => []),
      ]);
      setCounts({
        links: summary.totalLinks,
        accounts: summary.totalAccounts,
        stores: summary.totalStores,
        notes: summary.totalNotes ?? 0,
        todos: summary.totalTodos ?? 0,
        poOrders: pos.length,
        activities: acts.length,
      });

      if (navigator.storage && navigator.storage.estimate) {
        const estimate = await navigator.storage.estimate();
        setStorageBytes(estimate.usage || 0);
      }
    } catch (err) {
      console.error('[SettingsPage] Failed to load workspace stats:', err);
    }
  }, []);

  const loadStorageAndSyncStatus = useCallback(async () => {
    try {
      const status = await persistentStorage.getStatus();
      let realPersisted = false;
      if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
        try {
          realPersisted = await navigator.storage.persisted();
        } catch {
          realPersisted = false;
        }
      }
      setStorageStatus({ ...status, isPersisted: realPersisted });
    } catch (err) {
      console.warn('[SettingsPage] Failed to load storage status:', err);
    }
  }, []);

  useEffect(() => {
    if (!isActive) return;
    void loadStats();
    void loadStorageAndSyncStatus();
  }, [isActive, loadStats, loadStorageAndSyncStatus]);

  useEffect(() => {
    const unsub = autoBackupManager.subscribe((time, syncing) => {
      setLastAutoBackupTime(time);
      setIsAutoSyncing(syncing);
    });
    return unsub;
  }, []);

  return (
    <div className="w-full pb-[calc(env(safe-area-inset-bottom,0px)+8rem)]">
      <div className="sticky-liquid-header -mx-4 sm:-mx-5 lg:-mx-6 px-4 sm:px-5 lg:px-6 py-2.5">
        <div
          ref={tabScrollRef}
          onScroll={updateTabOverflow}
          className={`max-w-4xl mx-auto flex items-center justify-start overflow-x-auto py-1.5 px-1 scrollbar-none touch-pan-x w-full ${
            tabOverflow.left && tabOverflow.right
              ? '[mask-image:linear-gradient(to_right,transparent,black_18px,black_calc(100%-22px),transparent)]'
              : tabOverflow.right
              ? '[mask-image:linear-gradient(to_right,black_calc(100%-22px),transparent)]'
              : tabOverflow.left
              ? '[mask-image:linear-gradient(to_right,transparent,black_18px)]'
              : ''
          }`}
        >
          <SegmentedNavigation
            label="Cài đặt hệ thống"
            activeId={activeTab}
            onChange={handleTabChange}
            items={[
              { id: 'backup', label: 'Sao lưu', icon: <SFArchivebox size={15} /> },
              { id: 'company', label: 'Doanh nghiệp', icon: <SFBuilding2 size={15} /> },
              { id: 'shield', label: 'Bảo mật', icon: <SFShieldFill size={15} /> },
              { id: 'smtp', label: 'Gửi mail', icon: <SFEnvelope size={15} /> },
              { id: 'ai', label: 'API Key', icon: <SFKey size={15} /> },
              { id: 'appearance', label: 'Giao diện', icon: <SFPaintpalette size={15} /> },
            ]}
          />
        </div>
      </div>

      <div className="max-w-4xl mx-auto mt-6">
        <h2 className="sr-only">Cài đặt hệ thống</h2>
        <div className="relative">
          {visitedTabs.has('backup') && (
            <div className={activeTab === 'backup' ? `${animationClass} block` : 'hidden'}>
              <ErrorBoundary inline resetKey={activeTab} fallbackTitle="Mục Sao lưu gặp sự cố hiển thị">
                <BackupTab
                  counts={counts}
                  storageBytes={storageBytes}
                  onRefreshStats={loadStats}
                  onRefreshSyncStatus={loadStorageAndSyncStatus}
                />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('company') && (
            <div className={activeTab === 'company' ? `${animationClass} block` : 'hidden'}>
              <ErrorBoundary inline resetKey={activeTab} fallbackTitle="Mục Doanh nghiệp gặp sự cố hiển thị">
                <CompanyProfileTab totalRecords={counts.links + counts.accounts + counts.stores + (counts.poOrders ?? 0)} />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('shield') && (
            <div className={activeTab === 'shield' ? `${animationClass} block` : 'hidden'}>
              <ErrorBoundary inline resetKey={activeTab} fallbackTitle="Mục Bảo mật gặp sự cố hiển thị">
                <ShieldTab
                  storageStatus={storageStatus}
                  lastAutoBackupTime={lastAutoBackupTime}
                  isAutoSyncing={isAutoSyncing}
                  onRefreshSyncStatus={loadStorageAndSyncStatus}
                />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('smtp') && (
            <div className={activeTab === 'smtp' ? `${animationClass} block` : 'hidden'}>
              <ErrorBoundary inline resetKey={activeTab} fallbackTitle="Mục Gửi mail gặp sự cố hiển thị">
                <SmtpTab />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('ai') && (
            <div className={activeTab === 'ai' ? `${animationClass} block` : 'hidden'}>
              <ErrorBoundary inline resetKey={activeTab} fallbackTitle="Mục API Key gặp sự cố hiển thị">
                <AiKeysTab isActive={isActive && activeTab === 'ai'} />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('appearance') && (
            <div className={activeTab === 'appearance' ? `${animationClass} block` : 'hidden'}>
              <ErrorBoundary inline resetKey={activeTab} fallbackTitle="Mục Giao diện gặp sự cố hiển thị">
                <AppearanceTab />
              </ErrorBoundary>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
SettingsPage.displayName = 'SettingsPage';
