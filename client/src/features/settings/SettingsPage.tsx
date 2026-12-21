import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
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

export const SettingsPage: React.FC<{ isActive?: boolean }> = ({ isActive = true }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const resolvedInitialTab: SettingsTab = isValidSettingsTab(initialTab) ? initialTab : 'backup';
  const [activeTab, setActiveTab] = useState<SettingsTab>(resolvedInitialTab);
  const [visitedTabs, setVisitedTabs] = useState<Set<SettingsTab>>(() => new Set([resolvedInitialTab]));
  const { animationClass } = useDirectionalTab(activeTab, SETTINGS_TABS);

  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (isValidSettingsTab(paramTab) && paramTab !== activeTab) {
      setActiveTab(paramTab);
      setVisitedTabs((prev) => (prev.has(paramTab) ? prev : new Set(prev).add(paramTab)));
    }
  }, [searchParams, activeTab]);

  const handleTabChange = useCallback(
    (tab: string) => {
      if (!isValidSettingsTab(tab)) return;
      setActiveTab(tab);
      setVisitedTabs((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
      setSearchParams({ tab }, { replace: true });
    },
    [setSearchParams]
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
    // Defer IndexedDB & storage estimate queries past the 220ms sidebar spring glide
    const timerId = window.setTimeout(() => {
      void loadStats();
      void loadStorageAndSyncStatus();
    }, 220);
    return () => window.clearTimeout(timerId);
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
      <div className="sticky-liquid-header -mx-4 sm:-mx-5 lg:-mx-6 px-4 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-3">
        <div className="max-w-4xl mx-auto flex items-center justify-start overflow-x-auto py-1.5 pl-1 pr-6 sm:pr-1 scrollbar-none touch-pan-x w-full">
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
        <div className="relative">
          {visitedTabs.has('backup') && (
            <div className={activeTab === 'backup' ? `${animationClass} block` : 'hidden'}>
              <BackupTab
                counts={counts}
                storageBytes={storageBytes}
                onRefreshStats={loadStats}
                onRefreshSyncStatus={loadStorageAndSyncStatus}
              />
            </div>
          )}

          {visitedTabs.has('company') && (
            <div className={activeTab === 'company' ? `${animationClass} block` : 'hidden'}>
              <CompanyProfileTab />
            </div>
          )}

          {visitedTabs.has('shield') && (
            <div className={activeTab === 'shield' ? `${animationClass} block` : 'hidden'}>
              <ShieldTab
                storageStatus={storageStatus}
                lastAutoBackupTime={lastAutoBackupTime}
                isAutoSyncing={isAutoSyncing}
                onRefreshSyncStatus={loadStorageAndSyncStatus}
              />
            </div>
          )}

          {visitedTabs.has('smtp') && (
            <div className={activeTab === 'smtp' ? `${animationClass} block` : 'hidden'}>
              <SmtpTab />
            </div>
          )}

          {visitedTabs.has('ai') && (
            <div className={activeTab === 'ai' ? `${animationClass} block` : 'hidden'}>
              <AiKeysTab />
            </div>
          )}

          {visitedTabs.has('appearance') && (
            <div className={activeTab === 'appearance' ? `${animationClass} block` : 'hidden'}>
              <AppearanceTab />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
