import { logRecoveredError } from '@/lib/logger';
import { queryWorkerBuildId } from '@/lib/swUpdate';
import { getQuotaWriteFailures } from './writeHealth';
/**
 * Persistent Storage Service
 * Activates browser's navigator.storage.persist() API
 * to prevent browser from silently clearing IndexedDB / LocalStorage
 * when disk space is tight or cache cleanup occurs.
 */

export const STORAGE_WARNING_THRESHOLD = 80;
export const STORAGE_CRITICAL_THRESHOLD = 90;

export type StorageHealthLevel = 'ok' | 'warning' | 'critical';

export function getStorageHealthLevel(usagePercent?: number): StorageHealthLevel {
  if (typeof usagePercent !== 'number' || Number.isNaN(usagePercent)) return 'ok';
  if (usagePercent >= STORAGE_CRITICAL_THRESHOLD) return 'critical';
  if (usagePercent >= STORAGE_WARNING_THRESHOLD) return 'warning';
  return 'ok';
}

export interface StorageStatus {
  isPersisted: boolean;
  supported: boolean;
  quotaBytes?: number;
  usageBytes?: number;
  usagePercent?: number;
  healthLevel?: StorageHealthLevel;
  isSecureContext?: boolean;
  quotaWriteFailures?: ReadonlyArray<{ store: string; at: number }>;
}

export interface StorageReclaimResult {
  deletedSnapshots: number;
  deletedCaches: number;
  freedBytes: number;
}

export type PersistenceResult = 
  | { success: true; message: string }
  | { success: false; reason: 'unsupported' | 'insecure_context' | 'browser_denied' | 'error'; message: string };

export const persistentStorage = {
  /**
   * Request persistent storage from the browser.
   * If granted, IndexedDB and LocalStorage are shielded from automatic eviction.
   */
  async requestPersistence(options?: { allowNotificationPrompt?: boolean }): Promise<PersistenceResult> {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist) {
      return {
        success: false,
        reason: 'unsupported',
        message: 'Trình duyệt này không hỗ trợ Storage Persistence API.',
      };
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return {
        success: false,
        reason: 'insecure_context',
        message: 'Trình duyệt yêu cầu kết nối an toàn (HTTPS hoặc localhost) để cấp quyền lưu trữ bền vững.',
      };
    }

    try {
      // First check if already persisted
      if (navigator.storage.persisted) {
        const already = await navigator.storage.persisted();
        if (already) {
          return {
            success: true,
            message: 'Quyền khóa lưu trữ vĩnh viễn đã được kích hoạt từ trước!',
          };
        }
      }

      // Always invoke navigator.storage.persist() when persisted() is false.
      // Never short-circuit on permissions.query('persistent-storage') because Chromium can
      // report 'granted' eligibility before the origin is actually marked persisted.
      let isPersisted = await navigator.storage.persist();

      // Only request Notification permission when explicitly triggered by user action (never on app startup)
      if (
        !isPersisted &&
        options?.allowNotificationPrompt &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
      ) {
        try {
          const notifPerm = await Notification.requestPermission();
          if (notifPerm === 'granted') {
            isPersisted = await navigator.storage.persist();
          }
        } catch (err) { logRecoveredError('persistentStorage', err); }
      }

      if (isPersisted) {
        return {
          success: true,
          message: '🛡️ Trình duyệt đã cấp quyền: Bộ nhớ được bảo vệ vĩnh viễn, không bao giờ bị xóa tự động!',
        };
      }

      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('fm_persistent_shield_enabled');
      }
      return {
        success: false,
        reason: 'browser_denied',
        message: 'Trình duyệt chưa cấp quyền lưu trữ vĩnh viễn. Hãy thêm trang vào dấu trang (Bookmark) hoặc cài đặt PWA rồi thử lại.',
      };
    } catch (err: any) {
      console.warn('Failed to request storage persistence:', err);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('fm_persistent_shield_enabled');
      }
      return {
        success: false,
        reason: 'error',
        message: err?.message || 'Không thể yêu cầu quyền lưu trữ vĩnh viễn từ trình duyệt.',
      };
    }
  },

  /**
   * Check if current origin already has persistent storage permissions,
   * plus current quota usage.
   */
  async getStatus(): Promise<StorageStatus> {
    const isSecureContext = typeof window !== 'undefined' ? window.isSecureContext : true;

    if (typeof navigator === 'undefined' || !navigator.storage) {
      return { isPersisted: false, supported: false, isSecureContext, quotaWriteFailures: getQuotaWriteFailures() };
    }

    let isPersisted = false;
    try {
      if (navigator.storage.persisted) {
        isPersisted = await navigator.storage.persisted();
      }
    } catch (err) { logRecoveredError('persistentStorage', err); }

    let quotaBytes: number | undefined;
    let usageBytes: number | undefined;
    let usagePercent: number | undefined;

    try {
      if (navigator.storage.estimate) {
        const estimate = await navigator.storage.estimate();
        quotaBytes = estimate.quota;
        usageBytes = estimate.usage;
        if (typeof quotaBytes === 'number' && quotaBytes > 0 && typeof usageBytes === 'number' && usageBytes >= 0) {
          usagePercent = Math.min(100, Math.round((usageBytes / quotaBytes) * 1000) / 10);
        }
      }
    } catch (err) { logRecoveredError('persistentStorage', err); }

    return {
      isPersisted,
      supported: true,
      quotaBytes,
      usageBytes,
      usagePercent,
      healthLevel: getStorageHealthLevel(usagePercent),
      quotaWriteFailures: getQuotaWriteFailures(),
      isSecureContext,
    };
  },

  /**
   * Safely reclaim browser storage by trimming old auto-snapshots (keeping the newest 1)
   * and clearing Cache Storage buckets without touching IndexedDB workspace data or localStorage.
   */
  async reclaimStorageSpace(
    trimSnapshotsFn?: (keepCount?: number) => Promise<number>
  ): Promise<StorageReclaimResult> {
    let beforeBytes = 0;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        beforeBytes = (await navigator.storage.estimate()).usage || 0;
      }
    } catch (err) { logRecoveredError('persistentStorage', err); }

    let deletedSnapshots = 0;
    if (trimSnapshotsFn) {
      try {
        deletedSnapshots = await trimSnapshotsFn(1);
      } catch (err) { logRecoveredError('persistentStorage', err); }
    }

    let deletedCaches = 0;
    try {
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        // Hashes do not sort by build age. Keep current/previous shell plus
        // the controller's specific build; never delete other apps' caches.
        const shellKeys = keys.filter((k) => k.startsWith('buyo-shell-'));
        const keep = new Set(shellKeys.slice(-2));
        const controller = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null;
        if (controller) {
          const activeId = await queryWorkerBuildId(controller);
          if (activeId) keep.add('buyo-shell-' + activeId);
          else for (const key of shellKeys) keep.add(key); // old worker cannot declare its build
        }
        for (const key of keys) {
          if (keep.has(key) || (!key.startsWith('buyo-shell-') && !key.startsWith('buyo-neural-ocr-'))) continue;
          if (await window.caches.delete(key)) {
            deletedCaches += 1;
          }
        }
      }
    } catch (err) { logRecoveredError('persistentStorage', err); }

    let afterBytes = beforeBytes;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        afterBytes = (await navigator.storage.estimate()).usage || 0;
      }
    } catch (err) { logRecoveredError('persistentStorage', err); }

    return {
      deletedSnapshots,
      deletedCaches,
      freedBytes: Math.max(0, beforeBytes - afterBytes),
    };
  },

  /**
   * Format bytes to readable MB / GB
   */
  formatBytes(bytes?: number): string {
    if (!bytes || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb < 1024) {
      return `${mb.toFixed(1)} MB`;
    }
    const gb = mb / 1024;
    return `${gb.toFixed(2)} GB`;
  },
};
