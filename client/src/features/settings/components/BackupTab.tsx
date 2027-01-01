import React, { useState, useRef, useCallback, useEffect } from 'react';
import { getMotionScrollBehavior } from '@/lib/reducedMotion';
import { useShallow } from 'zustand/react/shallow';
import {
  SFInternaldrive,
  SFTrash,
  SFArrowDownDocument,
  SFCheckmarkCircleFill,
  SFArrowClockwise,
  SFTablecells,
  SFShieldFill,
  SFArrowUpDocument,
  SFEye,
  SFEyeSlash,
  SFLock,
  SFChevronDown,
} from '@/components/ui/AppleIcon';
import { SFExclamationmarkCircle } from 'sf-symbols-lib';
import { Button } from '@/components/ui/button';
import { AppleCollapsible } from '@/components/ui/AppleCollapsible';
import { dataService } from '@/services/dataService';
import { backupService, isSupportedBackupFilename } from '@/services/backupService';
import { autoBackupManager, MAX_AUTO_SNAPSHOTS, trimAutoSnapshots, type AutoSnapshotRecord } from '@/services/autoBackupManager';
import { persistentStorage, STORAGE_WARNING_THRESHOLD, type StorageStatus } from '@/services/storage/persistentStorage';
import { STORAGE_WRITE_HEALTH_EVENT } from '@/services/storage/writeHealth';
import {
  cleanupLegacyFmStorage,
  getLegacyFmStorageStatus,
  type LegacyFmStorageStatus,
} from '@/services/storage/dbMigration';
import {
  disconnectLocalBackupFolder,
  getLocalFolderStatus,
  pickLocalBackupFolder,
  syncPayloadToLocalFolder,
  type LocalFolderBackupStatus,
} from '@/services/localFolderBackup';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { CloseButton } from '@/components/ui/close-button';
import { AppleCheckbox, AppleSwitch } from '@/components/ui/AppleCheckbox';
import { useNoteStore } from '@/stores/note-store';
import { useUiStore } from '@/stores/ui-store';
import { formatBytes } from '@/lib/utils';
import toast from 'react-hot-toast';
import type { BackupImportOptions, BackupImportResult, FMBackupFile } from '@/types/workspace';
import { logRecoveredError } from '@/lib/logger';

export interface WorkspaceCounts {
  links: number;
  accounts: number;
  stores: number;
  notes: number;
  todos: number;
  poOrders?: number;
  activities: number;
}

interface BackupTabProps {
  counts: WorkspaceCounts;
  storageBytes: number;
  onRefreshStats: () => Promise<void>;
  onRefreshSyncStatus: () => Promise<void>;
}

export const BackupTab: React.FC<BackupTabProps> = React.memo(
  ({ counts, storageBytes, onRefreshStats, onRefreshSyncStatus }) => {
    const [isRepairing, setIsRepairing] = useState(false);
    const [confirmResetOpen, setConfirmResetOpen] = useState(false);
    const [confirmSeedRestoreOpen, setConfirmSeedRestoreOpen] = useState(false);
    const { exportExcelIncludePasswords, setExportExcelIncludePasswords } = useUiStore(
      useShallow((s) => ({
        exportExcelIncludePasswords: s.exportExcelIncludePasswords,
        setExportExcelIncludePasswords: s.setExportExcelIncludePasswords,
      }))
    );
    const maskPasswordInExport = !exportExcelIncludePasswords;

    const [isExportingBackup, setIsExportingBackup] = useState(false);
    const [lastExportSummary, setLastExportSummary] = useState<{
      filename: string;
      bytes: number;
      encrypted: boolean;
      poFiles: number;
      attachments: number;
    } | null>(null);
    const [isImportingBackup, setIsImportingBackup] = useState(false);
    const [importProgress, setImportProgress] = useState('');
    const [importResult, setImportResult] = useState<BackupImportResult | null>(null);
    const [importConflictStrategy, setImportConflictStrategy] =
      useState<BackupImportOptions['conflictStrategy']>('skip');
    const [restoreSettingsOnImport, setRestoreSettingsOnImport] = useState(false);
    const [restoreSecretsOnImport, setRestoreSecretsOnImport] = useState(false);
    const backupFileInputRef = useRef<HTMLInputElement>(null);
    const exportPasswordInputRef = useRef<HTMLInputElement>(null);
    const importRunningRef = useRef(false);
    const fileValidationRef = useRef(false);

    const [exportPassword, setExportPassword] = useState('');
    const [includeAccountPasswords, setIncludeAccountPasswords] = useState(true);
    const [includeSecretsInBackup, setIncludeSecretsInBackup] = useState(true);
    const [showExportPassword, setShowExportPassword] = useState(false);
    const [importPassword, setImportPassword] = useState('');
    const [showImportPassword, setShowImportPassword] = useState(false);
    const [pendingEncryptedBackup, setPendingEncryptedBackup] = useState<FMBackupFile | null>(null);
    const [showPasswordPromptModal, setShowPasswordPromptModal] = useState(false);
    const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
    const [isRequestingPersist, setIsRequestingPersist] = useState(false);
    const [isReclaimingStorage, setIsReclaimingStorage] = useState(false);
    const [legacyStorageStatus, setLegacyStorageStatus] = useState<LegacyFmStorageStatus | null>(null);
    const [confirmLegacyCleanupOpen, setConfirmLegacyCleanupOpen] = useState(false);
    const [isCleaningLegacy, setIsCleaningLegacy] = useState(false);
    const [localFolderStatus, setLocalFolderStatus] = useState<LocalFolderBackupStatus | null>(null);
    const [isSyncingFolder, setIsSyncingFolder] = useState(false);
    const [isFolderSyncExpanded, setIsFolderSyncExpanded] = useState<boolean>(() => {
      if (typeof window === 'undefined') return true;
      const hasPicker = 'showDirectoryPicker' in window;
      const isMobile = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;
      return hasPicker && !isMobile;
    });
    const [autoSnapshots, setAutoSnapshots] = useState<AutoSnapshotRecord[]>([]);
    const [lastAutoBackupTime, setLastAutoBackupTime] = useState<Date | null>(null);
    const [isAutoSyncing, setIsAutoSyncing] = useState(false);
    const [pendingRestoreSnapshot, setPendingRestoreSnapshot] = useState<AutoSnapshotRecord | null>(null);
    const [isRestoringSnapshot, setIsRestoringSnapshot] = useState(false);

    const refreshStorageAndFolder = useCallback(async () => {
      try {
        // Storage health must remain visible even if a separate snapshot/folder read fails.
        const st = await persistentStorage.getStatus();
        setStorageStatus(st);
        const [folder, snaps, legacy] = await Promise.all([
          getLocalFolderStatus(),
          autoBackupManager.listSnapshots(),
          getLegacyFmStorageStatus(),
        ]);
        setLocalFolderStatus(folder);
        setAutoSnapshots(snaps);
        setLegacyStorageStatus(legacy);
      } catch (err) { logRecoveredError('BackupTab', err); }
    }, []);

    useEffect(() => {
      void refreshStorageAndFolder();
      const unsub = autoBackupManager.subscribe((time, syncing) => {
        setLastAutoBackupTime(time);
        setIsAutoSyncing(syncing);
        if (!syncing && time) {
          autoBackupManager.listSnapshots().then(setAutoSnapshots).catch(() => {});
        }
      });
      return unsub;
    }, [refreshStorageAndFolder]);

    useEffect(() => {
      const onWriteHealth = () => {
        void persistentStorage.getStatus().then(setStorageStatus).catch(() => {});
      };
      window.addEventListener(STORAGE_WRITE_HEALTH_EVENT, onWriteHealth);
      return () => window.removeEventListener(STORAGE_WRITE_HEALTH_EVENT, onWriteHealth);
    }, []);

    const handleReclaimCacheOnly = async () => {
      setIsReclaimingStorage(true);
      try {
        const result = await persistentStorage.reclaimStorageSpace();
        await refreshStorageAndFolder();
        toast.success(`Đã dọn ${result.deletedCaches} bộ nhớ đệm. Ghi chú, tệp đính kèm và bản chụp vẫn giữ nguyên. Hãy thử lưu lại.`);
      } catch {
        toast.error('Không thể dọn bộ nhớ đệm. Dữ liệu chưa bị xóa.');
      } finally {
        setIsReclaimingStorage(false);
      }
    };

    const handleManualAutoSnapshot = async () => {
      const ok = await autoBackupManager.triggerSync('manual');
      await refreshStorageAndFolder();
      if (ok) {
        toast.success('Dữ liệu đã có bản chụp mã hóa AES-GCM-256.');
      } else {
        toast.error('Không thể tạo bản chụp ngay lúc này.');
      }
    };

    const handleConfirmRestoreSnapshot = async () => {
      if (!pendingRestoreSnapshot) return;
      const target = pendingRestoreSnapshot;
      setPendingRestoreSnapshot(null);
      setIsRestoringSnapshot(true);
      try {
        const res = await backupService.restoreFromAutoSnapshot(target, {
          conflictStrategy: 'replace',
          restoreSettings: true,
        });
        if (res.success) {
          const total =
            res.links +
            res.accounts +
            res.stores +
            res.notes +
            (res.todos || 0) +
            res.attachments +
            (res.poOrders || 0) +
            (res.poFiles || 0) +
            (res.poFolders || 0) +
            (res.customTemplates || 0);
          toast.success(
            `✅ Đã khôi phục ${total} mục về đúng mốc bản chụp (tự động giữ các tệp PDF/đính kèm còn liên kết)!`,
            { duration: 6000 }
          );
          await onRefreshStats();
          await onRefreshSyncStatus();
          await refreshStorageAndFolder();
          await useNoteStore.getState().loadNotes().catch(() => {});
        } else {
          toast.error(res.errors[0] || 'Khôi phục bản chụp thất bại.');
        }
      } catch (err: any) {
        toast.error(err?.message || 'Lỗi khi khôi phục bản chụp tự động.');
      } finally {
        setIsRestoringSnapshot(false);
      }
    };

    const handleReclaimStorage = async () => {
      setIsReclaimingStorage(true);
      try {
        const res = await persistentStorage.reclaimStorageSpace(trimAutoSnapshots);
        await Promise.all([onRefreshStats(), onRefreshSyncStatus(), refreshStorageAndFolder()]);
        const freedText = res.freedBytes > 0 ? ` (~${formatBytes(res.freedBytes)})` : '';
        toast.success(
          `Đã dọn ${res.deletedSnapshots} bản chụp cũ và ${res.deletedCaches} bộ nhớ đệm${freedText}. Dữ liệu chính vẫn giữ nguyên.`
        );
      } catch {
        toast.error('Không thể dọn bộ nhớ đệm lúc này.');
      } finally {
        setIsReclaimingStorage(false);
      }
    };

    const handleConfirmCleanupLegacyFm = async () => {
      setConfirmLegacyCleanupOpen(false);
      setIsCleaningLegacy(true);
      try {
        const res = await cleanupLegacyFmStorage();
        await Promise.all([onRefreshStats(), refreshStorageAndFolder()]);
        if (res.cleaned) {
          toast.success(
            `Đã giải phóng ${res.deletedDbs.length} kho lưu trữ cũ (FM_*). Dữ liệu Buyo hiện tại vẫn an toàn 100%.`
          );
        } else {
          toast.error(res.reason || 'Chưa đủ điều kiện an toàn để dọn kho dữ liệu cũ.');
        }
      } catch {
        toast.error('Không thể dọn kho dữ liệu cũ lúc này.');
      } finally {
        setIsCleaningLegacy(false);
      }
    };

    const handleRequestPersistence = async () => {
      setIsRequestingPersist(true);
      try {
        const res = await persistentStorage.requestPersistence({ allowNotificationPrompt: true });
        if (res.success) {
          toast.success(res.message);
        } else {
          toast.error(res.message, { duration: 6000 });
        }
        await refreshStorageAndFolder();
      } finally {
        setIsRequestingPersist(false);
      }
    };

    const handlePickLocalFolder = async () => {
      setIsSyncingFolder(true);
      try {
        const status = await pickLocalBackupFolder();
        setLocalFolderStatus(status);
        const { payloadStr, itemCounts } = await backupService.generateBackupPayload({
          includeAttachments: false,
          includePOFiles: false,
        });
        const synced = await syncPayloadToLocalFolder(payloadStr, itemCounts, { requestPermissionIfNeeded: true });
        await refreshStorageAndFolder();
        if (synced) {
          toast.success(`Đã kết nối & sao lưu vào thư mục "${status.folderName}"!`);
        } else {
          toast.success(`Đã kết nối thư mục "${status.folderName}".`);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          toast.error(err?.message || 'Không thể kết nối thư mục sao lưu.');
        }
      } finally {
        setIsSyncingFolder(false);
      }
    };

    const handleManualFolderSync = async () => {
      setIsSyncingFolder(true);
      try {
        const { payloadStr, itemCounts } = await backupService.generateBackupPayload({
          includeAttachments: false,
          includePOFiles: false,
        });
        const ok = await syncPayloadToLocalFolder(payloadStr, itemCounts, { requestPermissionIfNeeded: true });
        await refreshStorageAndFolder();
        if (ok) {
          toast.success('Đã đồng bộ bản sao lưu mới nhất ra thư mục máy tính!');
        } else {
          toast.error('Chưa cấp quyền ghi vào thư mục. Hãy bấm chọn lại thư mục.');
        }
      } catch (err: any) {
        toast.error(err?.message || 'Đồng bộ ra thư mục thất bại.');
      } finally {
        setIsSyncingFolder(false);
      }
    };

    const handleDisconnectLocalFolder = async () => {
      await disconnectLocalBackupFolder();
      await refreshStorageAndFolder();
      toast.success('Đã ngắt kết nối thư mục sao lưu tự động.');
    };

    const handleRepairIDB = async () => {
      setIsRepairing(true);
      try {
        await dataService.resetInitialized();
        await onRefreshStats();
        await refreshStorageAndFolder();
        toast.success('IndexedDB đã được kiểm tra & kết nối lại thành công!', { id: 'idb-repair' });
      } catch {
        toast.error('Không thể tự sửa IndexedDB. Thử F5 hoặc mở tab mới.');
      } finally {
        setIsRepairing(false);
      }
    };

    const handleExportBackup = async () => {
      try {
        const { excelService } = await import('@/services/excelService');
        await excelService.exportFullWorkspace({ maskPasswords: maskPasswordInExport });
        toast.success(
          maskPasswordInExport
            ? 'Đã xuất Excel (mật khẩu đã ẩn ••••••••)'
            : 'Đã xuất Excel (kèm mật khẩu gốc)'
        );
      } catch {
        toast.error('Lỗi khi xuất file');
      }
    };

    const handleResetWorkspace = async () => {
      try {
        await dataService.clearAllData();
        toast.success('Đã xóa trắng toàn bộ dữ liệu. Workspace hiện hoàn toàn sạch để bạn nhập mới!');
        await onRefreshStats();
      } catch {
        toast.error('Lỗi khi reset workspace');
      }
    };

    const handleRestoreSeedData = async () => {
      try {
        await dataService.restoreSeedData();
        toast.success('🎉 Đã khôi phục toàn bộ dữ liệu mẫu mặc định của Buyo!');
        await onRefreshStats();
      } catch {
        toast.error('Lỗi khi khôi phục dữ liệu mẫu');
      }
    };

    const hasLockedNotes = useNoteStore((state) => state.notes.some((note) => note.isLocked));
    const requiresBackupPassphrase = includeAccountPasswords || includeSecretsInBackup || hasLockedNotes;

    const handleExportFMBackup = async () => {
      const trimmedPass = exportPassword.trim();
      if (requiresBackupPassphrase && !trimmedPass) {
        toast.error(
          'Bắt buộc nhập mật khẩu mã hóa khi có ghi chú khóa PIN hoặc khi xuất kèm mật khẩu tài khoản / API Key / SMTP.',
          { duration: 6000 }
        );
        return;
      }

      setIsExportingBackup(true);
      try {
        const summary = await backupService.exportFullBackup({
          includeActivities: true,
          includeAccountPasswords,
          includeSecrets: includeSecretsInBackup,
          includeAttachments: true,
          includePOFiles: true,
          passphrase: trimmedPass || undefined,
        });
        setLastExportSummary({
          filename: summary.filename,
          bytes: summary.bytes,
          encrypted: summary.encrypted,
          poFiles: summary.totalItems.poFiles ?? 0,
          attachments: summary.totalItems.attachments ?? 0,
        });
        const binaryNote =
          (summary.totalItems.poFiles ?? 0) > 0
            ? ` (gồm ${summary.totalItems.poFiles} tệp PO gốc & đã tự kiểm tra SHA-256)`
            : ' (đã tự kiểm tra toàn vẹn SHA-256)';
        if (trimmedPass) {
          toast.success(
            includeSecretsInBackup
              ? `🔒 Đã xuất file .buyobackup v1.3 MÃ HÓA (AES-GCM-256) kèm API Key & SMTP${binaryNote}!`
              : `🔒 Đã xuất file .buyobackup v1.3 MÃ HÓA (AES-GCM-256)${binaryNote}! Hãy nhớ mật khẩu để giải mã.`,
            { duration: 6000 }
          );
        } else {
          toast.success(
            `✅ Đã xuất file .buyobackup v1.3 không mã hóa${binaryNote} (đã loại mật khẩu, API Key & SMTP).`,
            { duration: 5500 }
          );
        }
      } catch (err: any) {
        console.error(err);
        toast.error(err?.message || 'Lỗi khi xuất file backup. Vui lòng thử lại.');
      } finally {
        setIsExportingBackup(false);
      }
    };

    const executeImportBackup = useCallback(
      async (parsedBackup: FMBackupFile, password?: string) => {
        if (importRunningRef.current) return;
        importRunningRef.current = true;
        setIsImportingBackup(true);
        setImportResult(null);
        setImportProgress('Đang kiểm tra và giải mã file...');

        try {
          const isLightweightBackup =
            (parsedBackup.header?.totalItems?.attachments ?? 0) === 0 &&
            (parsedBackup.header?.totalItems?.poFiles ?? 0) === 0;

          if (isLightweightBackup && importConflictStrategy === 'replace') {
            toast(
              'Bản sao lưu gọn không kèm tệp nhị phân, các tệp đính kèm hiện có trên máy vẫn sẽ được giữ nguyên.',
              { id: 'backup-lightweight-preserve-notice', duration: 5000 }
            );
          }

          const result = await backupService.importFullBackup(
            parsedBackup,
            {
              conflictStrategy: importConflictStrategy,
              restoreSettings: restoreSettingsOnImport,
              restoreSecrets: restoreSecretsOnImport,
              preserveReferencedBinariesOnReplace: isLightweightBackup,
              passphrase: password,
            },
            (msg) => setImportProgress(msg)
          );

          setImportResult(result);

          if (result.success) {
            const total =
              result.links +
              result.accounts +
              result.stores +
              result.notes +
              (result.todos || 0) +
              result.attachments +
              (result.poOrders || 0) +
              (result.poFiles || 0) +
              (result.poFolders || 0) +
              (result.customTemplates || 0);
            const extraParts: string[] = [];
            if (result.poOrders) extraParts.push(`${result.poOrders} PO`);
            if (result.poFiles) extraParts.push(`${result.poFiles} Tệp PO gốc`);
            if (result.poFolders) extraParts.push(`${result.poFolders} Thư mục PO`);
            if (result.customTemplates) extraParts.push(`${result.customTemplates} Mẫu ghi chú`);
            if (result.companyProfileRestored) extraParts.push('Hồ sơ DN');
            if (result.secretsRestored) extraParts.push('API Key & SMTP');
            const extraSuffix = extraParts.length > 0 ? `, ${extraParts.join(', ')}` : '';
            if (result.warnings?.length) {
              toast(`Đã nhập ${total} mục · Có dữ liệu được giữ nguyên hoặc không thể khôi phục. Xem lưu ý bên dưới.`, { duration: 8000 });
            } else {
              toast.success(
                `✅ Nhập thành công ${total} mục! (${result.links} Links, ${result.accounts} TK, ${result.stores} CH, ${result.notes} Ghi chú, ${result.todos || 0} To-do, ${result.attachments} Tệp${extraSuffix})`,
                { duration: 7000 }
              );
            }
            await onRefreshStats();
            await onRefreshSyncStatus();
            await useNoteStore.getState().loadNotes().catch((err) => {
              console.warn('[BackupTab] Failed to reload notes after import:', err);
            });
            setShowPasswordPromptModal(false);
            setPendingEncryptedBackup(null);
            setImportPassword('');
          } else {
            if (result.passphraseRetry) {
              setPendingEncryptedBackup(parsedBackup);
              setShowPasswordPromptModal(true);
            } else {
              // The password was accepted: close the modal so storage/recovery details
              // are visible immediately rather than suggesting another password attempt.
              setShowPasswordPromptModal(false);
              setPendingEncryptedBackup(null);
              setImportPassword('');
            }
            if (result.recoveryStatus === 'failed') {
              await Promise.allSettled([onRefreshStats(), onRefreshSyncStatus()]);
            }
            toast.error(`Nhập thất bại: ${result.errors[0] ?? 'Lỗi không xác định'}`, {
              duration: 7000,
            });
          }
        } catch (err: any) {
          console.error(err);
          toast.error(err?.message || 'Lỗi nghiêm trọng khi nhập dữ liệu.');
        } finally {
          importRunningRef.current = false;
          setIsImportingBackup(false);
          setImportProgress('');
        }
      },
      [importConflictStrategy, restoreSettingsOnImport, restoreSecretsOnImport, onRefreshStats, onRefreshSyncStatus]
    );

    const handleImportFMBackup = useCallback(
      async (e: React.ChangeEvent<HTMLInputElement>) => {
        const inputEl = e.currentTarget;
        const file = inputEl.files?.[0];
        if (!file || importRunningRef.current || fileValidationRef.current) return;

        if (!isSupportedBackupFilename(file.name)) {
          try {
            inputEl.value = '';
          } catch (err) { logRecoveredError('BackupTab', err); }
          toast.error('Vui lòng chọn file có đuôi .buyobackup (hoặc .fmbackup cũ) hợp lệ.');
          return;
        }

        // Show immediate busy feedback while reading and hashing large (20+ MB) backups on mobile
        fileValidationRef.current = true;
        setIsImportingBackup(true);
        let validation;
        try {
          validation = await backupService.validateBackupFile(file);
        } catch (err: any) {
          setIsImportingBackup(false);
          toast.error(err?.message || 'Không thể xác thực tệp sao lưu.');
          return;
        } finally {
          fileValidationRef.current = false;
          try {
            inputEl.value = '';
          } catch (err) { logRecoveredError('BackupTab', err); }
        }

        if (!validation.valid || !validation.parsed) {
          setIsImportingBackup(false);
          toast.error(`❌ File không hợp lệ: ${validation.error}`, { duration: 7000 });
          return;
        }

        if (validation.header?.encrypted) {
          setIsImportingBackup(false);
          setPendingEncryptedBackup(validation.parsed);
          setShowPasswordPromptModal(true);
          return;
        }

        await executeImportBackup(validation.parsed);
      },
      [executeImportBackup]
    );

    return (
      <div className="space-y-6">

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-5">
          <div className="flex items-center justify-between pb-3.5 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFInternaldrive size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Trạng thái lưu trữ
              </h3>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {storageStatus?.isPersisted ? (
                <div className="apple-badge-base apple-badge-success">
                  <SFCheckmarkCircleFill size={13} className="shrink-0" />
                  <span>Đã khóa lưu trữ vĩnh viễn</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleRequestPersistence}
                  disabled={isRequestingPersist}
                  className="apple-badge-base apple-badge-warning apple-status-action disabled:opacity-50"
                  title="Yêu cầu trình duyệt bảo vệ IndexedDB khỏi bị tự động xóa"
                >
                  <SFShieldFill size={12} className="shrink-0" />
                  <span>{isRequestingPersist ? 'Đang kích hoạt...' : 'Chưa khóa lưu trữ - Bật ngay'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRepairIDB}
                disabled={isRepairing}
                className="apple-badge-base apple-badge-info apple-status-action disabled:opacity-50"
                title="Tự động kiểm tra và kết nối lại IndexedDB"
              >
                <SFArrowClockwise size={12} className={isRepairing ? 'animate-spin' : ''} />
                <span>{isRepairing ? 'Đang sửa...' : 'Tự sửa IDB'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-center">
            {[
              { label: 'Links lưu trữ', value: String(counts.links), tone: 'text-[#1d1d1f] dark:text-[#f5f5f7]' },
              { label: 'Tài khoản', value: String(counts.accounts), tone: 'text-[#1d1d1f] dark:text-[#f5f5f7]' },
              { label: 'Cửa hàng', value: String(counts.stores), tone: 'text-[#1d1d1f] dark:text-[#f5f5f7]' },
              { label: 'Đơn PO', value: String(counts.poOrders ?? 0), tone: 'text-[#5856d6] dark:text-[#bf5af2]' },
              { label: 'Ghi chú', value: String(counts.notes), tone: 'text-[#d97706] dark:text-[#ffb340]' },
              { label: 'Việc cần làm', value: String(counts.todos), tone: 'text-[#0071e3] dark:text-[#64d2ff]' },
            ].map((item) => (
              <div
                key={item.label}
                className="min-h-[84px] px-3 py-3.5 rounded-[16px] bg-[#f5f5f7]/75 dark:bg-white/[0.045] flex flex-col items-center justify-center"
              >
                <div className={`text-[22px] leading-[28px] font-semibold tracking-tight tabular-nums ${item.tone}`}>
                  {item.value}
                </div>
                <div className="text-[11.5px] leading-4 text-[#6e6e73] dark:text-[#98989d] font-medium mt-1 whitespace-nowrap truncate max-w-full">
                  {item.label}
                </div>
              </div>
            ))}
            {(() => {
              const formattedSize = formatBytes(storageBytes);
              const sizeParts = formattedSize.match(/^([\d.,]+)\s*(.*)$/);
              const sizeNumber = sizeParts ? sizeParts[1] : formattedSize;
              const sizeUnit = sizeParts ? sizeParts[2] : '';
              const quotaLabel = storageStatus?.quotaBytes
                ? `${storageStatus.usagePercent ?? 0}% / ${formatBytes(storageStatus.quotaBytes)}`
                : 'Dung lượng';
              const quotaTitle = storageStatus?.quotaBytes
                ? `Đã dùng ${storageStatus.usagePercent ?? 0}% / ${formatBytes(storageStatus.quotaBytes)} (hạn mức do trình duyệt tự cấp theo ổ cứng trống)`
                : 'Dung lượng đang sử dụng';
              const healthLevel = storageStatus?.healthLevel ?? 'ok';
              const cardTone =
                healthLevel === 'critical'
                  ? 'bg-rose-500/10 dark:bg-rose-500/15'
                  : healthLevel === 'warning'
                  ? 'bg-amber-500/10 dark:bg-amber-500/15'
                  : 'bg-[#f5f5f7]/75 dark:bg-white/[0.045]';
              const valueTone =
                healthLevel === 'critical'
                  ? 'text-rose-600 dark:text-rose-400'
                  : healthLevel === 'warning'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-[#0071e3] dark:text-[#64d2ff]';
              return (
                <div
                  title={quotaTitle}
                  className={`col-span-2 sm:col-span-2 lg:col-span-1 min-h-[84px] px-3 py-3.5 rounded-[16px] flex flex-col items-center justify-center ${cardTone}`}
                >
                  <div className={`text-[22px] leading-[28px] font-semibold tracking-tight tabular-nums whitespace-nowrap ${valueTone}`}>
                    {sizeNumber}
                    {sizeUnit && (
                      <span className="text-[12.5px] font-medium ml-0.5 opacity-80">{sizeUnit}</span>
                    )}
                  </div>
                  <div className="text-[11.5px] leading-4 text-[#6e6e73] dark:text-[#98989d] font-medium mt-1 whitespace-nowrap truncate max-w-full">
                    {quotaLabel}
                  </div>
                </div>
              );
            })()}
          </div>

          {Boolean(storageStatus?.quotaWriteFailures?.length) && (
            <div role="alert" className="p-3 rounded-xl bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[12.5px] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span>
                Trình duyệt đã từ chối ghi dữ liệu (QuotaExceededError), dù dung lượng hiển thị có thể còn trống.
                {storageStatus?.quotaWriteFailures?.some((failure) => failure.store === 'snapshots') &&
                  ' Bản chụp gần đây chưa ghi thành công; các bản chụp cũ vẫn được giữ. '}
                Dung lượng chỉ là ước tính, không bảo đảm giao dịch ghi thành công. Hãy sao lưu dữ liệu,
                kiểm tra ổ đĩa trống, dọn cache an toàn rồi thử lại. Không xóa ghi chú hoặc tệp gốc để vượt hạn mức.
              </span>
              <Button type="button" variant="glass" size="sm" onClick={handleReclaimCacheOnly}
                disabled={isReclaimingStorage} className="shrink-0">
                {isReclaimingStorage ? 'Đang dọn...' : 'Dọn cache, giữ bản chụp'}
              </Button>
            </div>
          )}

          {storageStatus?.usagePercent !== undefined && storageStatus.usagePercent >= STORAGE_WARNING_THRESHOLD && (
            <div
              className={`p-3 rounded-xl text-[12.5px] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                storageStatus.healthLevel === 'critical'
                  ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              <span>
                {storageStatus.healthLevel === 'critical' ? '🚨' : '⚠️'} Bộ nhớ trình duyệt đã dùng{' '}
                <strong>{storageStatus.usagePercent}%</strong>. Hãy xuất file .buyobackup, bật đồng bộ Thư mục cục bộ hoặc dọn bớt bộ nhớ đệm & ảnh chụp cũ.
              </span>
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={handleReclaimStorage}
                disabled={isReclaimingStorage}
                className="shrink-0"
              >
                {isReclaimingStorage ? 'Đang dọn...' : 'Dọn đệm & bản chụp cũ'}
              </Button>
            </div>
          )}

          {legacyStorageStatus?.canSafelyCleanup && (
            <div className="flex items-center justify-between gap-3 flex-wrap text-[12.5px] px-3.5 py-2.5 rounded-[14px] bg-[#0071e3]/[0.07] dark:bg-[#2997ff]/[0.12] text-[#1d1d1f] dark:text-[#f5f5f7]">
              <span className="min-w-0">
                Dữ liệu đã chuyển sang kho <strong>BUYO_*</strong> an toàn. Vẫn còn{' '}
                <strong>{legacyStorageStatus.legacyDbNames.length}</strong> bản dự phòng cũ (<code className="text-[11.5px] font-mono">FM_*</code>) có thể dọn để tiết kiệm dung lượng.
              </span>
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={() => setConfirmLegacyCleanupOpen(true)}
                disabled={isCleaningLegacy}
                className="shrink-0"
              >
                {isCleaningLegacy ? 'Đang dọn...' : 'Dọn dữ liệu cũ (FM_*)'}
              </Button>
            </div>
          )}

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Tất cả dữ liệu được lưu trực tiếp trong IndexedDB của trình duyệt trên thiết bị của bạn. Dữ liệu không bị mất khi bạn bấm F5, refresh trình duyệt hoặc đóng mở lại website.
          </p>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFShieldFill size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                Bản chụp tự động trong trình duyệt
              </h3>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="apple-badge-base apple-badge-success">
                <SFCheckmarkCircleFill size={12} className="shrink-0" />
                <span>
                  {isAutoSyncing
                    ? 'Đang tự động sao lưu…'
                    : `Đang bật • ${autoSnapshots.length}/${MAX_AUTO_SNAPSHOTS} bản mã hóa`}
                </span>
              </div>
              <Button
                type="button"
                variant="glass"
                size="sm"
                onClick={handleManualAutoSnapshot}
                disabled={isAutoSyncing || isRestoringSnapshot}
                icon={<SFArrowClockwise size={13} className={isAutoSyncing ? 'animate-spin' : ''} />}
              >
                Tạo bản chụp ngay
              </Button>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Hệ thống tự động chụp toàn bộ Links, Tài khoản, Cửa hàng, Đơn mua hàng (PO) &amp; lịch nhắc giao, Thông tin doanh nghiệp (logo &amp; MST), Ghi chú (giữ nguyên toàn bộ định dạng HTML, tiêu đề, màu chữ, bảng biểu, checklist, nhắc hẹn) và Cài đặt hệ thống sau khi dữ liệu thay đổi, với khoảng cách tối thiểu 5 phút giữa các lần chụp tự động, mã hóa AES-GCM-256 trong IndexedDB. Khi đóng tab, việc chụp chỉ được thực hiện nếu trình duyệt cho phép hoàn tất; dùng Tạo bản chụp ngay khi cần.
            {lastAutoBackupTime && (
              <>
                {' '}Bản chụp đã lưu gần nhất:{' '}
                <strong className="text-[#1d1d1f] dark:text-[#f5f5f7]">
                  {lastAutoBackupTime.toLocaleString('vi-VN')}
                </strong>
              </>
            )}
          </p>

          {autoSnapshots.length > 0 ? (
            <div className="space-y-2">
              {autoSnapshots.map((snap, idx) => (
                <div
                  key={snap.id}
                  className="flex items-center justify-between gap-3 flex-wrap px-3.5 py-2.5 rounded-[14px] bg-[#f5f5f7]/75 dark:bg-white/[0.045]"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] tabular-nums">
                        {new Date(snap.createdAt).toLocaleString('vi-VN')}
                      </span>
                      {snap.reason === 'pre-restore' ? (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          An toàn trước khi nhập
                        </span>
                      ) : idx === 0 ? (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/18 text-[#0071e3] dark:text-[#64d2ff]">
                          Mới nhất
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] tabular-nums">
                      {snap.counts?.links ?? 0} Links • {snap.counts?.accounts ?? 0} TK • {snap.counts?.stores ?? 0} CH • {snap.counts?.poOrders ?? 0} PO • {snap.counts?.notes ?? 0} Ghi chú • {snap.counts?.todos ?? 0} Việc cần làm
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="glass"
                    size="sm"
                    disabled={isRestoringSnapshot}
                    onClick={() => setPendingRestoreSnapshot(snap)}
                    icon={<SFArrowDownDocument size={13} className="text-[#0071e3] dark:text-[#2997ff]" />}
                  >
                    Khôi phục
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6] px-3.5 py-3 rounded-[14px] bg-[#f5f5f7]/60 dark:bg-white/[0.03]">
              Chưa có bản chụp tự động nào. Bấm &ldquo;Tạo bản chụp ngay&rdquo; hoặc chỉnh sửa dữ liệu để hệ thống tự động tạo bản chụp đầu tiên.
            </div>
          )}
        </div>

        <div className="glass-material rounded-[22px] p-5 sm:p-6 shadow-xs">
          <button
            type="button"
            onClick={() => setIsFolderSyncExpanded((prev) => !prev)}
            aria-expanded={isFolderSyncExpanded}
            className="w-full text-left flex items-center justify-between gap-2 flex-wrap cursor-pointer touch-manipulation"
          >
            <div className="flex items-center gap-2 min-w-0">
              <SFInternaldrive size={18} className="text-[#0071e3] dark:text-[#2997ff] shrink-0" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Đồng bộ tự động ra thư mục máy tính
              </h3>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {localFolderStatus?.connected ? (
                <div className="apple-badge-base apple-badge-success">
                  <SFCheckmarkCircleFill size={12} className="shrink-0" />
                  <span>{localFolderStatus.folderName}</span>
                </div>
              ) : (
                <div className="apple-badge-base apple-badge-info">
                  <span>{localFolderStatus?.supported ? 'Chưa kết nối' : 'Chỉ hỗ trợ máy tính'}</span>
                </div>
              )}
              <SFChevronDown
                size={14}
                className={`text-[#86868b] transition-transform duration-popover ease-spring ${isFolderSyncExpanded ? 'rotate-180' : ''}`}
              />
            </div>
          </button>

          <AppleCollapsible open={isFolderSyncExpanded} openClassName="mt-4">
            <div className="space-y-4">
          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Tự động ghi bản sao nhẹ <code className="text-[12px] px-1.5 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/10 font-mono">Buyo_AutoBackup_Latest.buyobackup</code> (gồm Links, Tài khoản đã ẩn mật khẩu, Cửa hàng, Đơn PO, Ghi chú, To-do, Mẫu ghi chú &amp; Hồ sơ DN) vào thư mục <strong>Google Drive</strong> hoặc <strong>OneDrive</strong> trên máy. <em>(Bản tự động không bao gồm mật khẩu thô, nội dung ghi chú đã khóa, tệp đính kèm lớn và PDF PO gốc - hãy xuất .buyobackup thủ công để lưu trọn bộ tệp đính kèm &amp; PDF gốc.)</em>
          </p>

          {localFolderStatus?.lastSyncedAt && (
            <div className="text-[12px] text-[#86868b] dark:text-[#a1a1a6]">
              Lần đồng bộ gần nhất:{' '}
              <strong className="text-[#1d1d1f] dark:text-white">
                {new Date(localFolderStatus.lastSyncedAt).toLocaleString('vi-VN')}
              </strong>
            </div>
          )}

          {localFolderStatus?.lastError && (
            <div className="text-[12px] text-rose-600 dark:text-rose-400">
              ⚠️ {localFolderStatus.lastError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              onClick={handlePickLocalFolder}
              disabled={!localFolderStatus?.supported || isSyncingFolder}
              className="rounded-full"
            >
              <SFArrowDownDocument size={14} className="mr-1.5" />
              {localFolderStatus?.connected ? 'Đổi thư mục sao lưu' : 'Chọn thư mục sao lưu'}
            </Button>
            {localFolderStatus?.connected && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleManualFolderSync}
                  disabled={isSyncingFolder}
                  className="rounded-full"
                >
                  <SFArrowClockwise size={14} className={isSyncingFolder ? 'mr-1.5 animate-spin' : 'mr-1.5'} />
                  {isSyncingFolder ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
                </Button>
                <Button
                  type="button"
                  variant="macosBorderedDestructive"
                  onClick={handleDisconnectLocalFolder}
                  disabled={isSyncingFolder}
                  className="rounded-full font-semibold"
                >
                  <SFTrash size={14} className="mr-1.5" />
                  Ngắt kết nối
                </Button>
              </>
            )}
          </div>
            </div>
          </AppleCollapsible>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <SFShieldFill size={18} className="text-[#34c759]" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
                Sao lưu &amp; phục hồi toàn diện
              </h3>
            </div>
            <div className="apple-badge-base apple-badge-success">
              <SFLock size={12} className="shrink-0" />
              <span>Mã hóa AES-GCM-256</span>
            </div>
          </div>

          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Xuất <strong className="text-[#1d1d1f] dark:text-[#f5f5f7] font-semibold">toàn bộ dữ liệu chi tiết (v1.3)</strong> ra file{' '}
            <code className="text-[12px] px-1.5 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/10 font-mono">.buyobackup</code>{' '}
            (tương thích ngược hoàn toàn với v1.0-v1.2 và <code className="text-[12px] px-1 py-0.5 rounded-md bg-black/[0.05] dark:bg-white/10 font-mono">.fmbackup</code> cũ) - bao gồm Links, Tài khoản, Cửa hàng, <strong>Đơn mua hàng (PO), tệp PDF/ảnh PO gốc &amp; lịch nhắc giao hàng</strong>, <strong>Thông tin doanh nghiệp (Logo, MST, đại diện)</strong>, <strong>Mẫu ghi chú tùy chỉnh</strong>, <em>toàn bộ Ghi chú &amp; định dạng đầy đủ</em> (HTML, bảng biểu, checklist To-do, nhắc hẹn, ảnh &amp; tệp đính kèm), Lịch sử hoạt động và toàn bộ Cài đặt hệ thống.
            Mọi bản xuất được tự động xác thực SHA-256 trước khi lưu và hỗ trợ mã hóa AES-GCM-256.
          </p>

          <div className="p-3.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-1.5">
              <label
                htmlFor="fm-backup-export-password"
                className="text-[12px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5"
              >
                <SFLock size={13} className="text-[#0071e3]" />
                Mật khẩu bảo vệ file sao lưu {requiresBackupPassphrase ? '(Bắt buộc khi kèm dữ liệu nhạy cảm):' : '(Tùy chọn - AES-GCM-256):'}
              </label>
              {exportPassword.trim() ? (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  🔒 Đã bật mã hóa AES-GCM-256
                </span>
              ) : requiresBackupPassphrase ? (
                <span className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                  ⚠️ Bắt buộc nhập mật khẩu mã hóa
                </span>
              ) : (
                <span className="text-[11px] text-[#86868b] dark:text-[#a1a1a6] font-medium">
                  Xuất không mã hóa nếu không có ghi chú khóa PIN (đã loại mật khẩu tài khoản, API Key &amp; SMTP)
                </span>
              )}
            </div>
            <div className="relative flex items-center">
              <input
                ref={exportPasswordInputRef}
                id="fm-backup-export-password"
                type={showExportPassword ? 'text' : 'password'}
                placeholder={
                  requiresBackupPassphrase
                    ? 'Mật khẩu mã hóa AES-GCM-256...'
                    : 'Mật khẩu mã hóa (tùy chọn)...'
                }
                value={exportPassword}
                onChange={(e) => setExportPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 pr-12 overflow-hidden text-ellipsis rounded-control border-0 text-[16px] sm:text-[13px] bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] apple-input-focus text-fm-textPrimary font-mono"
              />
              <button
                type="button"
                onClick={() => setShowExportPassword(!showExportPassword)}
                className="absolute right-2.5 inset-y-0 my-auto w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,background-color,color] duration-popover ease-spring cursor-pointer select-none active:scale-90 touch-manipulation"
                title={showExportPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-label={showExportPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              >
                {showExportPassword ? <SFEyeSlash size={15} /> : <SFEye size={15} />}
              </button>
            </div>
            <div className="pt-1 flex flex-col items-start gap-2.5">
              <AppleCheckbox
                checked={includeAccountPasswords}
                onChange={setIncludeAccountPasswords}
                label="Kèm mật khẩu tài khoản trong file sao lưu (bắt buộc mã hóa AES-GCM-256)"
              />
              <AppleCheckbox
                checked={includeSecretsInBackup}
                onChange={setIncludeSecretsInBackup}
                label="Kèm API Key Gemini & cấu hình SMTP (bắt buộc mã hóa AES-GCM-256 - chuyển máy/đổi tên miền không cần cài lại)"
              />
            </div>
            {!exportPassword.trim() && requiresBackupPassphrase && (
              <div
                role="alert"
                className="flex items-start gap-3 px-3.5 py-3 rounded-2xl bg-black/[0.025] dark:bg-white/[0.04]"
              >
                <div className="w-7 h-7 rounded-xl bg-[#ff9500]/12 dark:bg-[#ff9f0a]/15 text-[#c97200] dark:text-[#ffb340] flex items-center justify-center shrink-0 mt-0.5">
                  <SFShieldFill size={14} />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-[12.5px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                    Cần đặt mật khẩu mã hóa AES-GCM-256
                  </p>
                  <p className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
                    Mật khẩu tài khoản, API Key và SMTP chỉ được đóng gói vào file{' '}
                    <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7]">.buyobackup</code>{' '}
                    khi đã mã hóa. Ghi chú khóa PIN luôn yêu cầu mã hóa toàn bộ bản sao lưu, kể cả khi bỏ chọn mật khẩu tài khoản.
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="glassProminent"
              size="sm"
              onClick={() => {
                if (requiresBackupPassphrase && !exportPassword.trim()) {
                  exportPasswordInputRef.current?.scrollIntoView({ behavior: getMotionScrollBehavior(), block: 'center' });
                  exportPasswordInputRef.current?.focus({ preventScroll: true });
                  toast('Nhập mật khẩu mã hóa AES-GCM-256 ở ô phía trên để xuất file sao lưu.', {
                    id: 'backup-need-password',
                  });
                  return;
                }
                void handleExportFMBackup();
              }}
              disabled={isExportingBackup}
              icon={isExportingBackup ? <SFArrowClockwise size={15} className="animate-spin" /> : <SFArrowUpDocument size={15} />}
              title={
                requiresBackupPassphrase && !exportPassword.trim()
                  ? 'Nhấp để chuyển tới ô nhập mật khẩu mã hóa AES-GCM-256'
                  : 'Xuất toàn bộ dữ liệu ra file .buyobackup'
              }
            >
              {isExportingBackup ? 'Đang xuất…' : exportPassword.trim() ? 'Xuất mã hóa' : requiresBackupPassphrase ? 'Nhập mật khẩu để xuất' : 'Xuất không mật khẩu'}
            </Button>

            <Button
              variant="glass"
              size="sm"
              onClick={() => backupFileInputRef.current?.click()}
              disabled={isImportingBackup}
              icon={isImportingBackup ? <SFArrowClockwise size={15} className="animate-spin" /> : <SFArrowDownDocument size={15} className="text-emerald-600 dark:text-emerald-400" />}
              title="Nhập dữ liệu từ file .buyobackup (hoặc .fmbackup cũ)"
            >
              {isImportingBackup ? 'Đang nhập…' : 'Nhập .buyobackup'}
            </Button>

            {/* Omit accept attribute so iOS/iPadOS Files picker does not grey out custom .buyobackup/.fmbackup extensions */}
            <input
              ref={backupFileInputRef}
              type="file"
              name="buyobackup-file-upload"
              autoComplete="off"
              className="sr-only"
              onChange={handleImportFMBackup}
            />
          </div>

          {lastExportSummary && !isExportingBackup && (
            <div className="flex items-center justify-between gap-2 flex-wrap px-3.5 py-2.5 rounded-[14px] bg-emerald-500/10 text-[12px] text-emerald-700 dark:text-emerald-300">
              <div className="flex items-center gap-2 min-w-0">
                <SFCheckmarkCircleFill size={14} className="shrink-0" />
                <span className="truncate">
                  Đã kiểm chứng SHA-256: <strong className="font-mono">{lastExportSummary.filename}</strong> ({formatBytes(lastExportSummary.bytes)} · {lastExportSummary.attachments} tệp ghi chú · {lastExportSummary.poFiles} tệp PO gốc)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLastExportSummary(null)}
                className="text-[11px] opacity-75 hover:opacity-100 cursor-pointer shrink-0"
              >
                Ẩn
              </button>
            </div>
          )}

          <div className="pt-1 space-y-2.5">
            <p className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">Tùy chọn khi nhập:</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { value: 'skip', label: 'Bỏ qua trùng', desc: 'Dữ liệu đã tồn tại sẽ không bị thay đổi' },
                  { value: 'overwrite', label: 'Ghi đè trùng', desc: 'Dữ liệu trùng sẽ được cập nhật từ backup' },
                  { value: 'merge', label: 'Gộp tất cả', desc: 'Thêm tất cả kể cả trùng (tạo bản mới)' },
                  { value: 'replace', label: 'Khôi phục sạch', desc: 'Thay thế toàn bộ dữ liệu hiện tại bằng đúng trạng thái file backup (có bản chụp an toàn trước khi ghi)' },
                ] as { value: BackupImportOptions['conflictStrategy']; label: string; desc: string }[]
              ).map(({ value, label, desc }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setImportConflictStrategy(value)}
                  title={desc}
                  className={[
                    'px-3.5 py-1.5 rounded-full text-[12px] font-semibold transform-gpu transition-[transform,background-color,border-color,color] duration-hover ease-spring active:duration-press hover:scale-[1.015] active:scale-[0.96] touch-manipulation cursor-pointer select-none',
                    importConflictStrategy === value
                      ? 'fm-tinted-pill-surface'
                      : 'liquid-lens-pill text-[#555558] dark:text-[#d1d1d6]',
                  ].join(' ')}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-col items-start gap-2.5 pt-0.5">
              <AppleCheckbox
                checked={restoreSecretsOnImport}
                onChange={setRestoreSecretsOnImport}
                size="sm"
                label="Khôi phục API Key AI & cấu hình SMTP (nếu có trong file mã hóa)"
                title="Tự động giải mã và lưu lại API Key & cấu hình SMTP vào kho bảo mật thiết bị"
              />
              <AppleCheckbox
                checked={restoreSettingsOnImport}
                onChange={setRestoreSettingsOnImport}
                size="sm"
                label="Khôi phục cài đặt giao diện & nhắc giao PO từ backup"
                title="Khôi phục các tùy chọn giao diện, nhắc giao PO và các tùy chọn ứng dụng đã lưu trong tệp sao lưu"
              />
            </div>
          </div>

          {isImportingBackup && importProgress && (
            <div className="flex items-center gap-2 px-4 py-3 rounded-[14px] bg-[#0071e3]/8 dark:bg-[#2997ff]/10">
              <SFArrowClockwise size={14} className="animate-spin text-[#0071e3] dark:text-[#2997ff] shrink-0" />
              <p className="text-[13px] text-[#0071e3] dark:text-[#2997ff] font-medium">{importProgress}</p>
            </div>
          )}

          {importResult && !isImportingBackup && (() => {
            const strategyLabels: Record<BackupImportOptions['conflictStrategy'], string> = {
              skip: 'Bỏ qua trùng',
              overwrite: 'Ghi đè trùng',
              merge: 'Gộp tất cả',
              replace: 'Khôi phục sạch',
            };
            const strategyLabel = strategyLabels[importConflictStrategy] || importConflictStrategy;
            const metricTiles = [
              { label: 'Links', count: importResult.links },
              { label: 'Tài khoản', count: importResult.accounts },
              { label: 'Cửa hàng', count: importResult.stores },
              { label: 'Ghi chú', count: importResult.notes },
              { label: 'Việc cần làm', count: importResult.todos || 0 },
              { label: 'Tệp ghi chú', count: importResult.attachments },
              { label: 'Đơn PO', count: importResult.poOrders || 0 },
              { label: 'Tệp PO gốc', count: importResult.poFiles || 0 },
              { label: 'Thư mục PO', count: importResult.poFolders || 0 },
              { label: 'Mẫu ghi chú', count: importResult.customTemplates || 0 },
            ];
            const totalImported = metricTiles.reduce((sum, item) => sum + item.count, 0);
            const statusSubtitle = importResult.success
              ? totalImported > 0 && importResult.skipped > 0
                ? `Đã nhập ${totalImported} mục mới · Bỏ qua hoặc giữ nguyên ${importResult.skipped} mục (${strategyLabel})`
                : totalImported > 0
                  ? `Đã nhập ${totalImported} mục mới vào không gian làm việc`
                  : importResult.skipped > 0
                    ? `Hoàn tất kiểm tra · Bỏ qua hoặc giữ nguyên ${importResult.skipped} mục (${strategyLabel})`
                    : 'Hoàn tất kiểm tra tệp sao lưu'
              : importResult.recoveryStatus === 'failed'
                ? 'Không thể xác nhận hoàn tác đầy đủ · Cần kiểm tra dữ liệu trước khi thử lại'
                : importResult.recoveryStatus === 'restored'
                  ? 'Nhập thất bại · Giao dịch phục hồi dữ liệu cũ đã hoàn tất'
                  : importResult.recoveryStatus === 'unchanged'
                    ? 'Nhập thất bại · Dữ liệu nhập chưa được ghi vào kho dữ liệu chính'
                    : 'Không thể nhập dữ liệu';
            const hasMetaPills =
              importResult.success &&
              Boolean(
                importResult.verified ||
                  importResult.customTemplates ||
                  importResult.companyProfileRestored ||
                  importResult.secretsRestored
              );

            return (
              <div
                role="status"
                aria-live="polite"
                className="page-glide-enter rounded-[18px] p-4 sm:p-5 bg-[var(--fm-surface-table-group)] border border-black/[0.06] dark:border-white/[0.08] space-y-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={[
                        'w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 mt-0.5',
                        importResult.success
                          ? 'bg-[#34c759]/12 dark:bg-[#30d158]/16 text-[#1d8348] dark:text-[#30d158]'
                          : 'bg-[#ff3b30]/12 dark:bg-[#ff453a]/16 text-[#d70015] dark:text-[#ff6961]',
                      ].join(' ')}
                    >
                      {importResult.success ? (
                        <SFCheckmarkCircleFill size={16} />
                      ) : (
                        <SFExclamationmarkCircle size={16} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold tracking-[-0.012em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                        {importResult.success ? (importResult.warnings?.length ? 'Nhập dữ liệu có lưu ý' : 'Nhập dữ liệu thành công') : 'Nhập dữ liệu có lỗi'}
                      </p>
                      <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-0.5 leading-relaxed">
                        {statusSubtitle}
                      </p>
                    </div>
                  </div>
                  <CloseButton
                    onClick={() => setImportResult(null)}
                    size="sm"
                    label="Đóng thông báo kết quả nhập"
                    title="Đóng thông báo"
                    className="shrink-0"
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-center">
                  {metricTiles.map(({ label, count }) => {
                    const hasImported = count > 0;
                    return (
                      <div
                        key={label}
                        className={[
                          'px-2.5 py-2.5 rounded-[12px] transition-colors',
                          hasImported
                            ? 'bg-[#34c759]/[0.06] dark:bg-[#30d158]/[0.1] border-[#34c759]/25 dark:border-[#30d158]/25'
                            : 'bg-white dark:bg-[#1c1c1e] border-black/[0.05] dark:border-white/[0.07]',
                        ].join(' ')}
                      >
                        <div
                          className={[
                            'text-[18px] font-semibold leading-tight tracking-[-0.02em] tabular-nums',
                            hasImported
                              ? 'text-[#1d8348] dark:text-[#30d158]'
                              : 'text-[#86868b] dark:text-[#636366]',
                          ].join(' ')}
                        >
                          {count}
                        </div>
                        <div className="text-[11px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] mt-1 truncate">
                          {label}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {hasMetaPills && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {importResult.verified && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#34c759]/12 dark:bg-[#30d158]/16 text-[#1d8348] dark:text-[#30d158]">
                        <SFShieldFill size={11} className="shrink-0" />
                        Đã xác thực toàn vẹn SHA-256
                      </span>
                    )}
                    {Boolean(importResult.customTemplates) && (
                      <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-black/[0.045] dark:bg-white/[0.08] text-[#555558] dark:text-[#d1d1d6]">
                        {importResult.customTemplates} mẫu ghi chú tùy chỉnh
                      </span>
                    )}
                    {importResult.companyProfileRestored && (
                      <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-black/[0.045] dark:bg-white/[0.08] text-[#555558] dark:text-[#d1d1d6]">
                        Đã khôi phục hồ sơ doanh nghiệp
                      </span>
                    )}
                    {importResult.secretsRestored && (
                      <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-black/[0.045] dark:bg-white/[0.08] text-[#555558] dark:text-[#d1d1d6]">
                        Đã khôi phục API Key &amp; SMTP
                      </span>
                    )}
                  </div>
                )}

                {!!importResult.warnings?.length && (
                  <div role="status" className="rounded-[12px] px-3 py-2.5 bg-amber-500/[0.08] dark:bg-amber-500/[0.12] space-y-1">
                    {importResult.warnings.map((warning, index) => (
                      <p key={index} className="text-[11.5px] text-amber-800 dark:text-amber-300 leading-relaxed">
                        {warning}
                      </p>
                    ))}
                  </div>
                )}

                {importResult.errors.length > 0 && (
                  <div className="rounded-[12px] px-3 py-2.5 bg-[#ff3b30]/[0.06] dark:bg-[#ff453a]/[0.1] space-y-1">
                    {importResult.errors.slice(0, 3).map((err, i) => (
                      <p key={i} className="text-[11.5px] text-[#d70015] dark:text-[#ff6961] leading-relaxed">
                        {err}
                      </p>
                    ))}
                    {importResult.errors.length > 3 && (
                      <p className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                        Và {importResult.errors.length - 3} lỗi khác
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          <div className="pt-2 border-t border-black/5 dark:border-white/8 flex items-start gap-2 text-[12px] text-[#76767b] dark:text-[#6e6e73]">
            <SFShieldFill size={12} className="text-[#34c759] shrink-0 mt-0.5" />
            <span>
              File .buyobackup (và .fmbackup cũ) được xác thực bằng SHA-256 checksum và mã hóa AES-GCM-256 chuẩn quân đội. Mọi nội dung Ghi chú được lọc bảo mật (HTML sanitization) trước khi nhập để ngăn chặn mã độc.
            </span>
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-[#e0e0e0] dark:border-white/10">
            <SFArrowDownDocument size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Trung tâm dữ liệu &amp; sao lưu Excel
            </h3>
          </div>
          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Nhập file Excel từ thiết bị của bạn, tải template mẫu hoặc xuất toàn bộ dữ liệu (LINK, ACCOUNT, DS CH) ra file Excel (.xlsx) bất kỳ lúc nào.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              variant="glassProminent"
              size="sm"
              onClick={handleExportBackup}
              icon={<SFArrowUpDocument size={15} />}
              title="Xuất toàn bộ Workspace (LINK, ACCOUNT, DS CH) ra file Excel (.xlsx)"
            >
              Xuất Excel
            </Button>

            <Button
              variant="glass"
              size="sm"
              onClick={() => window.dispatchEvent(new CustomEvent('fm:open-import'))}
              icon={<SFArrowDownDocument size={15} className="text-emerald-600 dark:text-emerald-400" />}
              title="Nạp file Excel vào Workspace"
            >
              Nhập Excel
            </Button>

            <Button
              variant="glass"
              size="sm"
              onClick={async () => {
                try {
                  const { excelService } = await import('@/services/excelService');
                  await excelService.downloadTemplate();
                  toast.success('Đã tải xuống file template mẫu Excel');
                } catch {
                  toast.error('Lỗi khi tải file mẫu Excel');
                }
              }}
              icon={<SFTablecells size={15} className="text-[#0071e3] dark:text-[#2997ff]" />}
              title="Tải file template mẫu Excel (.xlsx)"
            >
              Tải mẫu
            </Button>
          </div>

          <div className="rounded-[16px] px-4 py-3.5 bg-black/[0.025] dark:bg-white/[0.04] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors duration-popover select-none">
            <AppleSwitch
              checked={exportExcelIncludePasswords}
              onChange={setExportExcelIncludePasswords}
              title="Xuất file Excel kèm mật khẩu gốc"
              activeColor="green"
              className="w-full"
              label={
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0 transition-colors duration-popover ${
                      exportExcelIncludePasswords
                        ? 'bg-[#0071e3]/12 dark:bg-[#2997ff]/18 text-[#0071e3] dark:text-[#2997ff]'
                        : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#6e6e73] dark:text-[#a1a1a6]'
                    }`}
                  >
                    {exportExcelIncludePasswords ? <SFEye size={15} /> : <SFEyeSlash size={15} />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium text-[#1d1d1f] dark:text-white tracking-[-0.01em] leading-snug">
                      Xuất file Excel kèm mật khẩu gốc
                    </div>
                    <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] mt-0.5 leading-snug font-normal">
                      {exportExcelIncludePasswords
                        ? 'Sheet ACCOUNT sẽ hiển thị mật khẩu gốc khi xuất - hãy cẩn trọng khi chia sẻ tệp.'
                        : 'Mật khẩu trong sheet ACCOUNT được ẩn dạng •••••••• để an toàn khi chia sẻ.'}
                    </p>
                  </div>
                </div>
              }
            />
          </div>

          <div className="pt-3 border-t border-black/5 dark:border-white/10 space-y-2 text-xs text-[#76767b] dark:text-[#a1a1a6]">
            <div className="font-medium">Xuất nhanh từng sheet</div>
            <div className="grid grid-cols-3 gap-2 w-full sm:inline-grid sm:w-auto">
              <button
                type="button"
                onClick={() =>
                  import('@/services/excelService')
                    .then(({ excelService }) => excelService.exportDataset('LINK'))
                    .catch(() => toast.error('Lỗi khi xuất Sheet LINK'))
                }
                className="touch-manipulation min-h-[38px] px-2.5 py-1.5 rounded-xl sm:rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-[#0071e3]/10 text-[#1d1d1f] dark:text-white font-medium text-center whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Sheet LINK ({counts.links})
              </button>
              <button
                type="button"
                onClick={() =>
                  import('@/services/excelService')
                    .then(({ excelService }) =>
                      excelService.exportDataset('ACCOUNT', { maskPasswords: maskPasswordInExport })
                    )
                    .catch(() => toast.error('Lỗi khi xuất Sheet ACCOUNT'))
                }
                className="touch-manipulation min-h-[38px] px-2.5 py-1.5 rounded-xl sm:rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-emerald-500/10 text-[#1d1d1f] dark:text-white font-medium text-center whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Sheet ACCOUNT ({counts.accounts})
              </button>
              <button
                type="button"
                onClick={() =>
                  import('@/services/excelService')
                    .then(({ excelService }) => excelService.exportDataset('STORE'))
                    .catch(() => toast.error('Lỗi khi xuất Sheet DS CH'))
                }
                className="touch-manipulation min-h-[38px] px-2.5 py-1.5 rounded-xl sm:rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-amber-500/10 text-[#1d1d1f] dark:text-white font-medium text-center whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Sheet DS CH ({counts.stores})
              </button>
            </div>
          </div>
        </div>

        <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-[#e0e0e0] dark:border-white/10">
            <SFInternaldrive size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Bảo trì &amp; quản trị Workspace cục bộ
            </h3>
          </div>
          <p className="text-[13px] text-[#86868b] dark:text-[#a1a1a6] leading-relaxed">
            Bạn có thể chủ động khôi phục dữ liệu mẫu ban đầu của doanh nghiệp hoặc dọn sạch hoàn toàn để bắt đầu nhập dữ liệu mới. Hãy tải file sao lưu trước khi thực hiện các thao tác này.
          </p>
          <div className="flex items-center gap-3 flex-wrap pt-1">
            <Button
              variant="glass"
              size="sm"
              onClick={() => setConfirmSeedRestoreOpen(true)}
              icon={<SFArrowClockwise size={15} className="text-[#0071e3] dark:text-[#2997ff]" />}
              title="Khôi phục dữ liệu mẫu ban đầu"
            >
              Khôi phục mẫu
            </Button>

            <Button
              variant="danger"
              size="sm"
              onClick={() => setConfirmResetOpen(true)}
              icon={<SFTrash size={15} />}
              title="Xóa sạch toàn bộ dữ liệu để tạo Workspace trống"
            >
              Xóa sạch dữ liệu
            </Button>
          </div>
        </div>

        <ConfirmDeleteDialog
          isOpen={confirmResetOpen}
          onClose={() => setConfirmResetOpen(false)}
          onConfirm={handleResetWorkspace}
          title="Xác nhận xóa sạch toàn bộ dữ liệu?"
          description="Toàn bộ Links, Accounts, Stores và Lịch sử sẽ bị xóa. Hệ thống sẽ giữ workspace hoàn toàn trống để bạn nhập mới (không tự nạp lại dữ liệu mẫu)."
        />

        <ConfirmDeleteDialog
          isOpen={confirmSeedRestoreOpen}
          onClose={() => setConfirmSeedRestoreOpen(false)}
          onConfirm={handleRestoreSeedData}
          variant="restore"
          confirmText="Xác nhận khôi phục"
          title="Khôi phục dữ liệu mẫu ban đầu?"
          description="Hành động này sẽ ghi đè và nạp lại toàn bộ danh mục liên kết, tài khoản và địa điểm mẫu mặc định."
        />

        <ConfirmDeleteDialog
          isOpen={Boolean(pendingRestoreSnapshot)}
          onClose={() => setPendingRestoreSnapshot(null)}
          onConfirm={handleConfirmRestoreSnapshot}
          variant="restore"
          confirmText="Xác nhận khôi phục"
          title="Khôi phục từ bản chụp tự động?"
          description={
            pendingRestoreSnapshot
              ? `Dữ liệu trùng khớp sẽ được khôi phục về mốc ${new Date(pendingRestoreSnapshot.createdAt).toLocaleString('vi-VN')} (giữ nguyên toàn bộ định dạng ghi chú và tự động hoàn tác nếu có lỗi).`
              : ''
          }
        />

        <ConfirmDeleteDialog
          isOpen={confirmLegacyCleanupOpen}
          onClose={() => setConfirmLegacyCleanupOpen(false)}
          onConfirm={handleConfirmCleanupLegacyFm}
          title="Dọn bản dự phòng cơ sở dữ liệu cũ (FM_*)?"
          description={
            legacyStorageStatus
              ? `Hệ thống sẽ chỉ xóa ${legacyStorageStatus.legacyDbNames.length} kho lưu trữ cũ (${legacyStorageStatus.legacyDbNames.join(', ')}) sau khi đã xác thực kho BUYO_* hoạt động bình thường. Toàn bộ dữ liệu hiện tại của bạn vẫn giữ nguyên 100%.`
              : ''
          }
        />

        <AppleLiquidDialog
          isOpen={showPasswordPromptModal}
          onClose={() => {
            if (importRunningRef.current) return;
            setShowPasswordPromptModal(false);
            setPendingEncryptedBackup(null);
            setImportPassword('');
            setShowImportPassword(false);
          }}
          zIndex={10020}
          title="Mở khóa tệp sao lưu"
          overlayClassName="p-3 sm:p-4"
          contentClassName="relative w-full max-w-[420px] p-5 sm:p-6 rounded-[24px] bg-white dark:bg-[#1c1c1e] shadow-[0_24px_80px_rgba(0,0,0,0.25),inset_0_1.5px_1px_rgba(255,255,255,0.95)] dark:shadow-[0_28px_84px_rgba(0,0,0,0.65),inset_0_1.5px_1px_rgba(255,255,255,0.12)] space-y-4"
        >
          <CloseButton
            disabled={isImportingBackup}
            onClick={() => {
              if (importRunningRef.current) return;
              setShowPasswordPromptModal(false);
              setPendingEncryptedBackup(null);
              setImportPassword('');
              setShowImportPassword(false);
            }}
            size="sm"
            className="absolute top-4 right-4"
          />

          <div className="flex items-center gap-3 pr-8">
            <div className="w-10 h-10 rounded-2xl bg-[#0071e3]/12 dark:bg-[#0A84FF]/18 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center shrink-0">
              <SFLock size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-[16px] tracking-[-0.015em] text-[#1d1d1f] dark:text-[#f5f5f7] leading-snug">
                Mở khóa tệp sao lưu
              </h3>
              <p className="text-[12px] text-[#6e6e73] dark:text-[#98989f]">
                Được bảo vệ bằng mã hóa AES-GCM 256-bit
              </p>
            </div>
          </div>

          <p className="text-[13px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed">
            Nhập mật khẩu bạn đã đặt khi xuất tệp để giải mã và khôi phục dữ liệu vào workspace.
          </p>

          <div className="flex items-center h-11 px-4 rounded-full bg-black/[0.04] dark:bg-white/[0.07] apple-input-focus">
            <input
              type={showImportPassword ? 'text' : 'password'}
              placeholder="Nhập mật khẩu giải mã..."
              value={importPassword}
              disabled={isImportingBackup}
              onChange={(e) => setImportPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !importRunningRef.current && importPassword.trim() && pendingEncryptedBackup) {
                  executeImportBackup(pendingEncryptedBackup, importPassword.trim());
                }
              }}
              autoFocus
              className="flex-1 min-w-0 bg-transparent border-0 ring-0 outline-none focus:outline-none focus:ring-0 shadow-none text-[16px] sm:text-[13.5px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#8e8e93] dark:placeholder:text-[#636366] font-mono"
            />
            <button
              type="button"
              onClick={() => setShowImportPassword((prev) => !prev)}
              aria-label={showImportPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              title={showImportPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              className="ml-2 w-7 h-7 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors cursor-pointer shrink-0"
            >
              {showImportPassword ? <SFEyeSlash size={15} /> : <SFEye size={15} />}
            </button>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={isImportingBackup}
              onClick={() => {
                if (importRunningRef.current) return;
                setShowPasswordPromptModal(false);
                setPendingEncryptedBackup(null);
                setImportPassword('');
                setShowImportPassword(false);
              }}
              className="h-9 px-4 rounded-full text-[13px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.05] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] transition-[transform,background-color,border-color] duration-hover active:scale-[0.97] cursor-pointer"
            >
              Hủy bỏ
            </button>

            <Button
              variant="glassProminent"
              size="sm"
              disabled={isImportingBackup || !importPassword.trim()}
              aria-busy={isImportingBackup}
              onClick={() => {
                if (pendingEncryptedBackup) {
                  executeImportBackup(pendingEncryptedBackup, importPassword.trim());
                }
              }}
              className="h-9 rounded-full px-5 text-[13px] font-semibold"
            >
              {isImportingBackup ? 'Đang khôi phục…' : 'Giải mã & Khôi phục'}
            </Button>
          </div>
        </AppleLiquidDialog>
      </div>
    );
  }
);
