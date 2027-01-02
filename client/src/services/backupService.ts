import { recordBackupTimestamp } from './backupHealth';
import { saveOrDownloadFile } from '../lib/platform';
/**
 * Buyo - Full Backup & Restore Service (v1.3)
 * Format: .buyobackup (100% backward-compatible with v1.0-v1.2 .buyobackup & legacy .fmbackup)
 *
 * Covers ALL user data:
 * - IndexedDB (all 8 stores atomically): Links, Accounts, Stores, Notes (rich HTML + inline images + To-dos),
 *   Attachments (Blob -> base64), Activities, Purchase Orders, AND original PO PDF/image files (STORES.PO_FILES)
 * - localStorage: Company Profile (+ PNG logo), Custom Note/To-do Templates, PO Reminder Settings,
 *   UI Preferences (theme, lowPowerMode, sidebarCollapsed, todayStripCollapsed, exportExcelIncludePasswords),
 *   Reminder Email (vault-sealed) & Provider, Preferred AI Model, Privacy Analytics Opt-Out
 * - Opt-in Encrypted Secrets (AES-GCM-256 mandatory passphrase): Account Passwords, Locked Note Passwords,
 *   Gemini API Key Pool, SMTP Vault, Preferred Reminder Email
 *
 * Integrity & Atomicity:
 * - Single multi-store readonly IDB snapshot on export (zero torn cross-store references)
 * - Raw-byte SHA-256 deduplication & per-blob integrity verification on attachments and PO files
 * - Header + payload SHA-256 binding (`headerChecksum`) + AES-GCM-256 AAD binding on v1.3 encrypted backups
 * - Post-export envelope self-verification before saving to disk
 * - Pre-restore disk-backed safety snapshot (`FM_AUTO_SNAPSHOTS_DB`) + single atomic multi-store IDB commit/rollback
 * - Cross-tab Web Locks barrier + full Zustand/DOM hydration on restore & rollback
 */

import {
  ALL_STORE_NAMES,
  STORES,
  idbGetAll,
  idbReplaceAllStoresAtomic,
  estimateAtomicStoreWriteBytes,
  AtomicStoreCommitError,
  StorageQuotaError,
  idbSnapshotAllStores,
  isQuotaExceededError,
  notifyCrossTabStorageChange,
  withExclusiveStorageLock,
} from './storage/indexedDb';
import { noteService, extractAttachmentIdsFromNote } from './noteService';
import {
  readAutoSnapshotById,
  registerSnapshotPayloadProvider,
  savePreRestoreSafetySnapshot,
} from './autoBackupManager';
import {
  base64ToBytes,
  BackupAuthenticationError,
  bytesToBase64,
  cryptoService,
  sha256HexBytes,
} from './cryptoService';
import {
  sealSecret,
  unsealSecret,
  getCachedLocalSecret,
  setCachedLocalSecret,
  rehydrateUnlockedCache,
  flushPendingVaultWrites,
  VAULT_V2_PREFIX,
} from './localSecretVault';
import { sanitizeNoteHTML, sanitizeUrl } from '@/lib/sanitizeHtml';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { useUiStore, type Theme } from '@/stores/ui-store';
import { getPOReminderSettings } from './poService';
import type { POProjectFolder, PurchaseOrderRecord, StoredPOFile } from '@/types/po';
import {
  COMPANY_PROFILE_STORAGE_KEY,
  COMPANY_PROFILE_UPDATED_EVENT,
  getCompanyProfile,
  hasCompanyProfile,
  sanitizeCompanyProfile,
  saveCompanyProfile,
} from './companyProfileService';
import {
  CUSTOM_TEMPLATES_STORAGE_KEY,
  CUSTOM_TEMPLATES_UPDATED_EVENT,
  loadCustomNoteTemplates,
  replaceCustomNoteTemplates,
  sanitizeCustomNoteTemplates,
  type QuickNoteTemplate,
} from '@/components/notes/quick-note/noteTemplates';
import {
  LinkItem,
  AccountItem,
  StoreItem,
  ActivityLogItem,
  QuickNoteItem,
  CompanyProfile,
  SerializedAttachment,
  SerializedPOFile,
  SerializedCustomNoteTemplate,
  EmailProviderType,
  FMBackupFile,
  FMBackupManifest,
  FMBackupPayload,
  FMBackupSecrets,
  BackupExportOptions,
  BackupImportOptions,
  BackupImportResult,
  BUYO_BACKUP_APP_NAME,
  ACCEPTED_BACKUP_APP_NAMES,
  FM_BACKUP_VERSION,
  resolveNoteColor,
  resolveNoteBackgroundStyle,
} from '@/types/workspace';
import type { StoredAttachment } from './attachmentService';

// Re-export sanitizers for backward compatibility (canonical leaf module is @/lib/sanitizeHtml)
export { sanitizeNoteHTML, sanitizeUrl };

// ---------------------------------------------------------------------------
// CONSTANTS & LIVE STORAGE KEYS
// ---------------------------------------------------------------------------
export const MAX_IMPORT_BYTES = 250 * 1024 * 1024; // 250 MB ceiling (supports full workspaces with PO PDFs & attachments)
const MAX_JSON_DEPTH = 20;
export const BACKUP_FILE_EXT = '.buyobackup';
export const LEGACY_BACKUP_FILE_EXT = '.fmbackup';
const BACKUP_MIME = 'application/json';
import { SETTINGS_RESTORED_EVENT, LOCKED_NOTE_BACKUP_PLACEHOLDER } from '@/lib/backupConstants';
import { logRecoveredError } from '@/lib/logger';
export { SETTINGS_RESTORED_EVENT };

const LIVE_KEYS = {
  UI_PREFS: 'fm-ui-preferences',
  SIDEBAR_COLLAPSED: 'fm_sidebar_collapsed',
  TODAY_STRIP_COLLAPSED: 'fm_today_strip_collapsed',
  PREFERRED_EMAIL: 'fm_user_preferred_reminder_email',
  LEGACY_PREFERRED_EMAIL: 'fm_preferred_email',
  PREFERRED_EMAIL_PROVIDER: 'fm_user_preferred_email_provider',
  LEGACY_PREFERRED_EMAIL_PROVIDER: 'fm_preferred_email_provider',
  PREFERRED_AI_MODEL: 'gemini_preferred_model',
  ANALYTICS_OPT_OUT: 'buyo_analytics_opt_out',
  LEGACY_ANALYTICS_OPT_OUT: 'fm_analytics_opt_out',
  PO_REMINDER_SETTINGS: 'fm_po_reminder_settings_v1',
  SPOTLIGHT_RECENT: 'fm_spotlight_recent',
  HIDDEN_ZALO_PHONES: 'buyo_hidden_zalo_phones_v1',
  COMPANY_PROFILE: COMPANY_PROFILE_STORAGE_KEY,
  CUSTOM_TEMPLATES: CUSTOM_TEMPLATES_STORAGE_KEY,
} as const;

/**
 * Accepts .buyobackup and legacy .fmbackup files (case-insensitive), including
 * .json/.txt suffixes that iOS Safari, Mail, or chat apps sometimes append on download.
 */
export function isSupportedBackupFilename(filename: string): boolean {
  const lower = filename.trim().toLowerCase();
  const base = lower.replace(/\.(?:json|txt)$/i, '');
  return base.endsWith(BACKUP_FILE_EXT) || base.endsWith(LEGACY_BACKUP_FILE_EXT);
}

const DANGEROUS_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_THEMES = new Set<Theme>(['light', 'dark', 'auto_time', 'system']);
const ALLOWED_EMAIL_PROVIDERS = new Set<EmailProviderType>(['gmail', 'outlook', 'mailto']);
const RICH_NOTE_FORMAT_RE =
  /<(?:h[1-6]|b|strong|i|em|u|s|strike|del|ins|sub|sup|mark|font|ul|ol|li|blockquote|table|code|pre|hr|img|a|details)\b|\bstyle\s*=/i;
const SENSITIVE_SETTINGS_KEY_RE = /api.?key|secret|password|smtp|token|pin|recovery|vault/i;
const SAFE_BOOLEAN_UI_PREF_KEYS = new Set(['exportExcelIncludePasswords', 'lowPowerMode', 'lowPowerModeUserSet']);
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

// ---------------------------------------------------------------------------
// ATTACHMENT / NOTE REFERENCE REMAP HELPERS
// ---------------------------------------------------------------------------
export function rewriteAttachmentIdsInHtml(html: string, idMap: Map<string, string>): string {
  if (!html || typeof html !== 'string' || idMap.size === 0) return html;
  return html.replace(/\bdata-file-id=(["'])([^"']+)\1/gi, (match, quote: string, oldId: string) => {
    const nextId = idMap.get(oldId);
    return nextId ? `data-file-id=${quote}${nextId}${quote}` : match;
  });
}

export function rewriteNotesAttachmentIds(notes: QuickNoteItem[], idMap: Map<string, string>): QuickNoteItem[] {
  if (idMap.size === 0) return notes;
  return notes.map((note) => {
    const nextContent = rewriteAttachmentIdsInHtml(note.content, idMap);
    let imagesChanged = false;
    const nextImages = Array.isArray(note.images)
      ? note.images.map((img) => {
          const remapped = img?.id ? idMap.get(img.id) : undefined;
          const originalRef = img?.originalAttachmentId ? idMap.get(img.originalAttachmentId) : undefined;
          if ((remapped && remapped !== img.id) || (originalRef && originalRef !== img.originalAttachmentId)) {
            imagesChanged = true;
            return { ...img, id: remapped ?? img.id, ...(originalRef ? { originalAttachmentId: originalRef } : {}) };
          }
          return img;
        })
      : note.images;

    if (nextContent === note.content && !imagesChanged) return note;
    return {
      ...note,
      content: nextContent,
      ...(imagesChanged ? { images: nextImages } : {}),
    };
  });
}

/** Verify references, not just the checksum of whatever bytes happen to be
 * present. Inline legacy image IDs are NOT attachment IDs; only explicit
 * original references and file cards require binary records. */
type BackupBinaryLinkIssue = { domain: 'attachments' | 'poFiles'; code: 'missing' | 'mismatch'; key: string };
type BinaryIdentity = { id: string; size: number; hash?: string };
async function hasExactStoredBinary(record: BinaryIdentity & { blob?: Blob; dataUrl?: string }, expectedHash: string, expectedSize: number): Promise<boolean> {
  if (record.hash !== expectedHash || record.size !== expectedSize) return false;
  try {
    const bytes = record.blob ? await blobToBytes(record.blob) : record.dataUrl ? dataUrlToBytes(record.dataUrl) : undefined;
    return Boolean(bytes && bytes.byteLength === expectedSize && constantTimeEqual(await sha256HexBytes(bytes), expectedHash));
  } catch {
    return false;
  }
}

export function collectBackupBinaryLinkIssues(
  notes: readonly QuickNoteItem[], attachments: readonly BinaryIdentity[],
  orders: readonly unknown[], poFiles: readonly BinaryIdentity[],
): BackupBinaryLinkIssue[] {
  const att = new Map(attachments.map(a => [a.id, a]));
  const po = new Map(poFiles.map(f => [f.id, f]));
  const issues: BackupBinaryLinkIssue[] = [];
  for (const note of notes) {
    if (typeof note.content === 'string') {
      for (const match of note.content.matchAll(/\bdata-file-id=(["'])([^"']+)\1/gi)) {
        if (!att.has(match[2])) issues.push({ domain: 'attachments', code: 'missing', key: note.id + ':file:' + match[2] });
      }
    }
    for (const image of Array.isArray(note.images) ? note.images : []) {
      if (!image || (!image.originalAttachmentId && image.originalSize === undefined && image.originalSha256 === undefined)) continue;
      const ref = image.originalAttachmentId;
      const key = note.id + ':image:' + image.id;
      if (typeof ref !== 'string' || !ref || !Number.isSafeInteger(image.originalSize) || Number(image.originalSize) < 1 ||
          typeof image.originalSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(image.originalSha256)) {
        issues.push({ domain: 'attachments', code: 'mismatch', key });
        continue;
      }
      const record = att.get(ref);
      if (!record) issues.push({ domain: 'attachments', code: 'missing', key });
      else if (record.size !== image.originalSize || record.hash !== image.originalSha256) {
        issues.push({ domain: 'attachments', code: 'mismatch', key });
      }
    }
  }
  for (const raw of orders) {
    if (!raw || typeof raw !== 'object') continue;
    const order = raw as Partial<PurchaseOrderRecord>;
    if (order.fileRefId && !po.has(order.fileRefId)) issues.push({ domain: 'poFiles', code: 'missing', key: order.id + ':po:' + order.fileRefId });
  }
  return issues;
}

function binaryLinkError(issues: readonly BackupBinaryLinkIssue[]): string {
  const imagesOrFiles = issues.filter(issue => issue.domain === 'attachments').length;
  const poFiles = issues.length - imagesOrFiles;
  return `Thiếu hoặc không khớp dữ liệu gốc: ${imagesOrFiles} liên kết ảnh/tệp ghi chú, ${poFiles} liên kết chứng từ PO. Không thể xác nhận bản sao lưu đầy đủ. Hãy phục hồi tệp gốc hoặc dùng bản sao lưu đầy đủ còn nguyên vẹn.`;
}

// ---------------------------------------------------------------------------
// SETTINGS & PREFERENCES COLLECTION (BKP-04 / SEC-10)
// ---------------------------------------------------------------------------
function readPreferredReminderEmailUnsealedSync(): string {
  const cached = getCachedLocalSecret(LIVE_KEYS.PREFERRED_EMAIL);
  if (cached && cached.trim()) return cached.trim();
  if (typeof localStorage === 'undefined') return '';
  const liveRaw = localStorage.getItem(LIVE_KEYS.PREFERRED_EMAIL)?.trim();
  if (liveRaw && !liveRaw.startsWith(VAULT_V2_PREFIX) && !liveRaw.startsWith('fmv1:')) {
    return liveRaw;
  }
  const legacyRaw = localStorage.getItem(LIVE_KEYS.LEGACY_PREFERRED_EMAIL)?.trim();
  if (legacyRaw && !legacyRaw.startsWith(VAULT_V2_PREFIX) && !legacyRaw.startsWith('fmv1:')) {
    return legacyRaw;
  }
  return '';
}

export function collectExportSettings(): FMBackupPayload['settings'] {
  let theme: string = 'system';
  const extraSettings: Record<string, unknown> = {};

  try {
    const liveUi = useUiStore.getState?.();
    if (liveUi) {
      if (typeof liveUi.theme === 'string' && ALLOWED_THEMES.has(liveUi.theme as Theme)) {
        theme = liveUi.theme;
      }
      if (typeof liveUi.lowPowerMode === 'boolean') extraSettings.lowPowerMode = liveUi.lowPowerMode;
      if (typeof liveUi.lowPowerModeUserSet === 'boolean') {
        extraSettings.lowPowerModeUserSet = liveUi.lowPowerModeUserSet;
      }
      if (typeof liveUi.exportExcelIncludePasswords === 'boolean') {
        extraSettings.exportExcelIncludePasswords = liveUi.exportExcelIncludePasswords;
      }
    }
  } catch (err) { logRecoveredError('backupService', err); }

  try {
    if (typeof localStorage !== 'undefined') {
      const uiPref = localStorage.getItem(LIVE_KEYS.UI_PREFS);
      if (uiPref) {
        const parsed = safeJsonParse<any>(uiPref);
        if (parsed?.state && typeof parsed.state === 'object' && !Array.isArray(parsed.state)) {
          for (const [k, v] of Object.entries(parsed.state)) {
            if (DANGEROUS_PROTO_KEYS.has(k) || v === undefined) continue;
            if (SAFE_BOOLEAN_UI_PREF_KEYS.has(k) && typeof v === 'boolean') {
              extraSettings[k] = v;
              continue;
            }
            if (SENSITIVE_SETTINGS_KEY_RE.test(k)) continue;
            extraSettings[k] = v;
          }
          if (typeof parsed.state.theme === 'string' && ALLOWED_THEMES.has(parsed.state.theme as Theme)) {
            theme = parsed.state.theme;
          }
        }
      }

      const sidebarCollapsed = localStorage.getItem(LIVE_KEYS.SIDEBAR_COLLAPSED);
      if (sidebarCollapsed === 'true' || sidebarCollapsed === 'false') {
        extraSettings.sidebarCollapsed = sidebarCollapsed === 'true';
      }

      const todayStripCollapsed = localStorage.getItem(LIVE_KEYS.TODAY_STRIP_COLLAPSED);
      if (todayStripCollapsed === 'true' || todayStripCollapsed === 'false') {
        extraSettings.todayStripCollapsed = todayStripCollapsed === 'true';
      }

      const preferredEmail = readPreferredReminderEmailUnsealedSync();
      if (preferredEmail && preferredEmail.length <= 254) {
        extraSettings.preferredEmail = preferredEmail;
      }

      const preferredProvider = (
        localStorage.getItem(LIVE_KEYS.PREFERRED_EMAIL_PROVIDER) ||
        localStorage.getItem(LIVE_KEYS.LEGACY_PREFERRED_EMAIL_PROVIDER)
      )?.trim();
      if (preferredProvider && ALLOWED_EMAIL_PROVIDERS.has(preferredProvider as EmailProviderType)) {
        extraSettings.preferredEmailProvider = preferredProvider as EmailProviderType;
      }

      const preferredAiModel = localStorage.getItem(LIVE_KEYS.PREFERRED_AI_MODEL)?.trim();
      if (preferredAiModel && /^[a-z0-9._-]{2,80}$/i.test(preferredAiModel)) {
        extraSettings.preferredAiModel = preferredAiModel;
      }

      const analyticsOptOut =
        localStorage.getItem(LIVE_KEYS.ANALYTICS_OPT_OUT) ??
        localStorage.getItem(LIVE_KEYS.LEGACY_ANALYTICS_OPT_OUT);
      if (analyticsOptOut === '1' || analyticsOptOut === 'true') {
        extraSettings.analyticsOptOut = true;
      } else if (analyticsOptOut === '0' || analyticsOptOut === 'false') {
        extraSettings.analyticsOptOut = false;
      }

      const spotlightRaw = localStorage.getItem(LIVE_KEYS.SPOTLIGHT_RECENT);
      if (spotlightRaw) {
        const parsedRecent = safeJsonParse<unknown>(spotlightRaw);
        if (Array.isArray(parsedRecent)) {
          const cleanRecent = parsedRecent
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim().slice(0, 120))
            .slice(0, 20);
          if (cleanRecent.length > 0) {
            extraSettings.spotlightRecent = cleanRecent;
          }
        }
      }

      const hiddenZaloRaw = localStorage.getItem(LIVE_KEYS.HIDDEN_ZALO_PHONES);
      if (hiddenZaloRaw) {
        const parsedHidden = safeJsonParse<unknown>(hiddenZaloRaw);
        if (Array.isArray(parsedHidden)) {
          const cleanHidden = Array.from(
            new Set(
              parsedHidden
                .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
                .map((item) => item.trim().slice(0, 32))
            )
          ).slice(0, 200);
          if (cleanHidden.length > 0) {
            extraSettings.hiddenZaloPhones = cleanHidden;
          }
        }
      }
    }
  } catch (err) { logRecoveredError('backupService', err); }

  return { ...extraSettings, theme };
}

function collectPOReminderSettingsForBackup(): Record<string, unknown> | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const raw = localStorage.getItem(LIVE_KEYS.PO_REMINDER_SETTINGS);
    if (!raw) return undefined;
    const parsed = safeJsonParse<Record<string, unknown>>(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

function sanitizePOReminderSettings(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  if (typeof src.enabled === 'boolean') clean.enabled = src.enabled;
  if (typeof src.notifyDMinus1 === 'boolean') clean.notifyDMinus1 = src.notifyDMinus1;
  if (typeof src.notifyOnDeliveryDay === 'boolean') clean.notifyOnDeliveryDay = src.notifyOnDeliveryDay;
  if (typeof src.notifyOverdueDigest === 'boolean') clean.notifyOverdueDigest = src.notifyOverdueDigest;
  if (typeof src.notifyHour === 'number' && Number.isInteger(src.notifyHour) && src.notifyHour >= 0 && src.notifyHour <= 23) {
    clean.notifyHour = src.notifyHour;
  }
  if (typeof src.notifyMinute === 'number' && Number.isInteger(src.notifyMinute) && src.notifyMinute >= 0 && src.notifyMinute <= 59) {
    clean.notifyMinute = src.notifyMinute;
  }
  if (typeof src.notifyDesktop === 'boolean') clean.notifyDesktop = src.notifyDesktop;
  if (typeof src.notifyEmail === 'boolean') clean.notifyEmail = src.notifyEmail;
  if (typeof src.recipientEmail === 'string' && src.recipientEmail.trim().length <= 254) {
    clean.recipientEmail = src.recipientEmail.trim();
  }
  return Object.keys(clean).length > 0 ? clean : null;
}

export function buildBackupManifest(
  links: LinkItem[],
  accounts: AccountItem[],
  stores: StoreItem[],
  allNotes: QuickNoteItem[],
  attachments: SerializedAttachment[],
  activities: ActivityLogItem[],
  settings: FMBackupPayload['settings'],
  purchaseOrders: PurchaseOrderRecord[] = [],
  companyProfile?: CompanyProfile | null,
  poFiles: SerializedPOFile[] = [],
  customNoteTemplates: SerializedCustomNoteTemplate[] = [],
  poFolders: POProjectFolder[] = []
): FMBackupManifest {
  const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

  let completedTasks = 0;
  let pendingTasks = 0;
  for (const todo of todoNotes) {
    const lines = String(todo.checklistContent || '').split(/\r?\n/);
    for (const line of lines) {
      if (/^(?:[-*•]\s*)?\[[xX]\]/.test(line.trim())) completedTasks += 1;
      else if (/^(?:[-*•]\s*)?\[\s\]/.test(line.trim())) pendingTasks += 1;
    }
  }

  const categorySet = new Set<string>();
  for (const link of links) {
    if (link.category && link.category.trim()) categorySet.add(link.category.trim());
  }

  return {
    schemaVersion: FM_BACKUP_VERSION,
    generatedAt: new Date().toISOString(),
    noteFormattingPreserved: true,
    binaryHashMode: 'raw-bytes',
    links: {
      total: links.length,
      favorites: links.filter((l) => Boolean(l.favorite)).length,
      categories: Array.from(categorySet).sort(),
    },
    accounts: {
      total: accounts.length,
      favorites: accounts.filter((a) => Boolean(a.favorite)).length,
      withPasswords: accounts.filter((a) => Boolean(a.password && a.password.trim())).length,
    },
    stores: {
      total: stores.length,
      favorites: stores.filter((s) => Boolean(s.favorite)).length,
    },
    notes: {
      total: textNotes.length,
      pinned: textNotes.filter((n) => Boolean(n.pinned)).length,
      locked: textNotes.filter((n) => Boolean(n.isLocked)).length,
      withRichFormatting: textNotes.filter((n) => RICH_NOTE_FORMAT_RE.test(n.content || '')).length,
      withImages: textNotes.filter((n) => (Array.isArray(n.images) && n.images.length > 0) || /<img\b/i.test(n.content || '')).length,
      withReminders: textNotes.filter((n) => Boolean(n.reminderAt)).length,
      totalTags: textNotes.reduce((sum, n) => sum + (Array.isArray(n.tags) ? n.tags.length : 0), 0),
    },
    todos: {
      total: todoNotes.length,
      completedTasks,
      pendingTasks,
      withReminders: todoNotes.filter((n) => Boolean(n.reminderAt) || (Array.isArray(n.taskReminders) && n.taskReminders.length > 0)).length,
    },
    attachments: {
      total: attachments.length,
      totalBytes: attachments.reduce((sum, a) => sum + (Number(a.size) || 0), 0),
    },
    poOrders: {
      total: purchaseOrders.length,
      received: purchaseOrders.filter((po) => po.status === 'received').length,
      active: purchaseOrders.filter((po) => po.status !== 'received' && po.status !== 'cancelled').length,
    },
    poFiles: {
      total: poFiles.length,
      totalBytes: poFiles.reduce((sum, f) => sum + (Number(f.size) || 0), 0),
    },
    customTemplates: {
      total: customNoteTemplates.length,
    },
    poFolders: { total: poFolders.length },
    hasCompanyProfile: hasCompanyProfile(companyProfile),
    activities: { total: activities.length },
    settingsKeys: Object.keys(settings).sort(),
  };
}

// ---------------------------------------------------------------------------
// SECRET PREPARATION & RESTORATION
// ---------------------------------------------------------------------------
export async function prepareAccountsForBackup(
  rawAccounts: AccountItem[],
  options: Pick<BackupExportOptions, 'includeAccountPasswords' | 'passphrase'> = {}
): Promise<AccountItem[]> {
  const includeAccountPasswords = options.includeAccountPasswords !== false;
  const hasPassphrase = Boolean(options.passphrase && options.passphrase.trim().length > 0);

  if (includeAccountPasswords && !hasPassphrase) {
    throw new Error(
      'Bắt buộc nhập mật khẩu mã hoá (Passphrase) khi sao lưu kèm mật khẩu tài khoản. Hãy nhập mật khẩu bảo vệ hoặc bỏ chọn "Kèm mật khẩu tài khoản".'
    );
  }

  if (!includeAccountPasswords) {
    return rawAccounts.map((acc) => ({ ...acc, password: '' }));
  }

  return Promise.all(
    rawAccounts.map(async (acc) => {
      let plainPassword = '';
      if (acc.password) {
        try {
          plainPassword = await unsealSecret(acc.password);
        } catch {
          plainPassword = '';
        }
      }
      return { ...acc, password: plainPassword };
    })
  );
}

const SECRET_BACKUP_KEYS = {
  geminiApiKeysPool: ['fm_gemini_api_keys_pool', 'fm_gemini_keys_pool'] as const,
  geminiApiKey: ['fm_gemini_api_key', 'gemini_api_key'] as const,
  smtpConfig: ['fm_user_smtp_vault', 'fm_local_smtp_config_v1'] as const,
  preferredReminderEmail: [LIVE_KEYS.PREFERRED_EMAIL, LIVE_KEYS.LEGACY_PREFERRED_EMAIL] as const,
};

async function readUnsealedLocalSecret(keys: readonly string[]): Promise<string> {
  for (const key of keys) {
    const cached = getCachedLocalSecret(key);
    if (cached && cached.trim()) return cached.trim();
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw && raw.trim()) {
        try {
          const unsealed = await unsealSecret(raw);
          if (unsealed && unsealed.trim()) return unsealed.trim();
        } catch {
          // Skip unreadable ciphertext
        }
      }
    }
  }
  return '';
}

export async function collectSecretsForBackup(
  options: Pick<BackupExportOptions, 'includeSecrets' | 'passphrase'> = {}
): Promise<FMBackupSecrets | undefined> {
  if (!options.includeSecrets) return undefined;
  const hasPassphrase = Boolean(options.passphrase && options.passphrase.trim().length > 0);
  if (!hasPassphrase) {
    throw new Error(
      'Bắt buộc nhập mật khẩu mã hoá (Passphrase) khi sao lưu kèm API Key & cấu hình SMTP.'
    );
  }

  const [geminiApiKeysPool, geminiApiKey, smtpConfig, preferredReminderEmail] = await Promise.all([
    readUnsealedLocalSecret(SECRET_BACKUP_KEYS.geminiApiKeysPool),
    readUnsealedLocalSecret(SECRET_BACKUP_KEYS.geminiApiKey),
    readUnsealedLocalSecret(SECRET_BACKUP_KEYS.smtpConfig),
    readUnsealedLocalSecret(SECRET_BACKUP_KEYS.preferredReminderEmail),
  ]);

  const secrets: FMBackupSecrets = {};
  if (geminiApiKeysPool) secrets.geminiApiKeysPool = geminiApiKeysPool;
  if (geminiApiKey) secrets.geminiApiKey = geminiApiKey;
  if (smtpConfig) secrets.smtpConfig = smtpConfig;
  if (preferredReminderEmail) secrets.preferredReminderEmail = preferredReminderEmail;

  return Object.keys(secrets).length > 0 ? secrets : undefined;
}

export async function restoreBackupSecrets(
  secrets: FMBackupSecrets | undefined,
  conflictStrategy: BackupImportOptions['conflictStrategy'] = 'skip'
): Promise<boolean> {
  if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets)) return false;
  let restoredAny = false;

  const applySecret = async (targetKey: string, fallbackKeys: readonly string[], incoming: unknown) => {
    if (typeof incoming !== 'string' || !incoming.trim()) return;
    if (conflictStrategy === 'skip') {
      const existing = await readUnsealedLocalSecret(fallbackKeys);
      if (existing) return;
    }
    await setCachedLocalSecret(targetKey, incoming.trim());
    restoredAny = true;
  };

  await applySecret('fm_gemini_api_keys_pool', SECRET_BACKUP_KEYS.geminiApiKeysPool, secrets.geminiApiKeysPool);
  await applySecret('fm_gemini_api_key', SECRET_BACKUP_KEYS.geminiApiKey, secrets.geminiApiKey);
  await applySecret('fm_user_smtp_vault', SECRET_BACKUP_KEYS.smtpConfig, secrets.smtpConfig);
  await applySecret(
    LIVE_KEYS.PREFERRED_EMAIL,
    SECRET_BACKUP_KEYS.preferredReminderEmail,
    secrets.preferredReminderEmail
  );

  return restoredAny;
}

// ---------------------------------------------------------------------------
// JSON & CHECKSUM HELPERS
// ---------------------------------------------------------------------------
function assertSafeJsonDepth(value: unknown, depth = 0): void {
  if (depth > MAX_JSON_DEPTH) {
    throw new Error('Cấu trúc dữ liệu JSON quá sâu hoặc không hợp lệ.');
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) {
      assertSafeJsonDepth(item, depth + 1);
    }
    return;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    assertSafeJsonDepth((value as Record<string, unknown>)[key], depth + 1);
  }
}

export function safeJsonParse<T = unknown>(raw: string): T {
  const parsed = JSON.parse(raw, (key, value) => {
    if (DANGEROUS_PROTO_KEYS.has(key)) return undefined;
    return value;
  });
  assertSafeJsonDepth(parsed);
  return parsed as T;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(text: string): Promise<string> {
  return cryptoService.sha256(text);
}

/**
 * Deterministic header checksum authenticating envelope metadata + payload checksum (v1.3, BKP-06).
 */
export async function computeHeaderChecksum(header: Omit<FMBackupFile['header'], 'headerChecksum'>): Promise<string> {
  const canonical = JSON.stringify({
    appName: header.appName,
    version: header.version,
    exportedAt: header.exportedAt,
    encrypted: Boolean(header.encrypted),
    checksum: header.checksum,
    totalItems: header.totalItems,
  });
  return sha256Hex(canonical);
}

function buildEncryptionAad(appName: string, version: string, exportedAt: string): string {
  return `buyo-backup|${version}|${appName}|${exportedAt}`;
}

// ---------------------------------------------------------------------------
// MEMORY-SAFE BLOB <-> BYTES / BASE64 HELPERS (BKP-02 / BKP-05)
// ---------------------------------------------------------------------------
async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    const buf = await blob.arrayBuffer();
    return new Uint8Array(buf);
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(reader.result));
        } else {
          reject(new Error('Không thể đọc dữ liệu nhị phân từ Blob.'));
        }
      };
      reader.onerror = () => reject(reader.error || new Error('Lỗi FileReader khi đọc tệp đính kèm.'));
      reader.readAsArrayBuffer(blob);
    });
  }
  throw new Error('Môi trường không hỗ trợ đọc dữ liệu nhị phân Blob.');
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return base64ToBytes(b64);
}

function bytesToBlob(bytes: Uint8Array, mimeType: string): Blob {
  // Blob itself snapshots the view. Avoid a second full-size temporary allocation for
  // normal ArrayBuffer-backed input, while retaining the exact view offset/length.
  const view = bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
  return new Blob([view], { type: mimeType || 'application/octet-stream' });
}

// ---------------------------------------------------------------------------
// INTERNAL PAYLOAD BUILDER (ATOMIC MULTI-STORE SNAPSHOT)
// ---------------------------------------------------------------------------
async function buildBackupPayloadInternal(options: {
  includeActivities: boolean;
  includeAccountPasswords: boolean;
  includeSecrets: boolean;
  includeAttachments: boolean;
  includePOFiles: boolean;
  passphrase?: string;
  allowUnencryptedSecrets?: boolean; // true ONLY for internal encrypted FM_AUTO_SNAPSHOTS_DB payloads
}): Promise<{
  payload: FMBackupPayload;
  payloadStr: string;
  itemCounts: FMBackupFile['header']['totalItems'];
}> {
  // Single atomic readonly IDB transaction across ALL 8 stores (zero torn references - BKP-06)
  const snapshot = await idbSnapshotAllStores(ALL_STORE_NAMES);
  const links = (snapshot[STORES.LINKS] as LinkItem[]) || [];
  const rawAccounts = (snapshot[STORES.ACCOUNTS] as AccountItem[]) || [];
  const stores = (snapshot[STORES.STORES] as StoreItem[]) || [];
  const rawNotes = (snapshot[STORES.NOTES] as QuickNoteItem[]) || [];
  // A manual full backup includes note content and attachments, even with account
  // credentials excluded. Never write locked note material to plaintext JSON.
  if (!options.allowUnencryptedSecrets && !options.passphrase?.trim() && rawNotes.some((note) => note.isLocked)) {
    throw new Error('Bắt buộc nhập mật khẩu mã hóa AES-GCM-256 khi có ghi chú khóa PIN để bảo vệ nội dung và tệp đính kèm.');
  }
  const rawActivities = options.includeActivities
    ? ((snapshot[STORES.ACTIVITIES] as ActivityLogItem[]) || [])
    : [];
  const rawAttachments = options.includeAttachments
    ? ((snapshot[STORES.ATTACHMENTS] as StoredAttachment[]) || [])
    : [];
  const rawPurchaseOrders = (snapshot[STORES.PURCHASE_ORDERS] as PurchaseOrderRecord[]) || [];
  const rawPOFolders = (snapshot[STORES.PO_FOLDERS] as POProjectFolder[]) || [];
  const rawPOFiles = options.includePOFiles
    ? ((snapshot[STORES.PO_FILES] as StoredPOFile[]) || [])
    : [];

  // Unseal note passwords for portable backup when encrypted (or internal vault-sealed snapshot)
  const shouldKeepNotePasswords = Boolean(options.passphrase?.trim()) || Boolean(options.allowUnencryptedSecrets);
  const allNotes: QuickNoteItem[] = await Promise.all(
    rawNotes.map(async (note) => {
      if (!shouldKeepNotePasswords) {
        return { ...note, password: '' };
      }
      if (!note.password) return note;
      try {
        const plain = await unsealSecret(note.password);
        if (note.isLocked && !plain) throw new Error('Locked note PIN unavailable');
        return { ...note, password: plain };
      } catch {
        // Do not claim a complete encrypted backup if an existing locked note PIN
        // could not actually be unsealed; the previous durable backup survives.
        if (note.isLocked) throw new Error('Không thể đọc PIN ghi chú đã khóa. Hãy mở kho bảo mật rồi thử sao lưu lại.');
        return { ...note, password: '' };
      }
    })
  );

  let accounts: AccountItem[];
  let secrets: FMBackupSecrets | undefined;
  if (options.allowUnencryptedSecrets) {
    accounts = await Promise.all(
      rawAccounts.map(async (acc) => ({
        ...acc,
        password: acc.password ? await unsealSecret(acc.password) : acc.password,
      }))
    );
    secrets = undefined;
  } else {
    [accounts, secrets] = await Promise.all([
      prepareAccountsForBackup(rawAccounts, {
        includeAccountPasswords: options.includeAccountPasswords,
        passphrase: options.passphrase,
      }),
      collectSecretsForBackup({
        includeSecrets: options.includeSecrets,
        passphrase: options.passphrase,
      }),
    ]);
  }

  // Serialize Note Attachments with raw-byte SHA-256 deduplication + oldId -> newId remap (BKP-05)
  const attachments: SerializedAttachment[] = [];
  const seenAttachmentHashes = new Map<string, string>();
  const exportAttachmentIdRemap = new Map<string, string>();
  for (const att of rawAttachments) {
    if (!att.blob && !att.dataUrl) {
      throw new Error(`Tệp đính kèm "${att.name || att.id}" bị thiếu dữ liệu nhị phân - xuất sao lưu bị hủy để tránh bản sao thiếu tệp.`);
    }
    let rawBytes: Uint8Array;
    if (att.blob) {
      rawBytes = await blobToBytes(att.blob);
    } else {
      rawBytes = dataUrlToBytes(att.dataUrl!);
    }
    if (rawBytes.byteLength === 0 && (att.size ?? 0) > 0) {
      throw new Error(`Không thể đọc nội dung tệp đính kèm "${att.name || att.id}".`);
    }

    const rawHash = await sha256HexBytes(rawBytes);
    const existingCanonicalId = seenAttachmentHashes.get(rawHash);
    if (existingCanonicalId) {
      if (att.id && att.id !== existingCanonicalId) {
        exportAttachmentIdRemap.set(att.id, existingCanonicalId);
      }
      continue;
    }
    seenAttachmentHashes.set(rawHash, att.id);

    attachments.push({
      id: att.id,
      name: att.name,
      type: att.type || att.blob?.type || 'application/octet-stream',
      size: rawBytes.byteLength,
      dataBase64: bytesToBase64(rawBytes),
      hash: rawHash,
      createdAt: att.createdAt,
    });
  }

  // Serialize Original PO PDF/Image Files (STORES.PO_FILES) with raw-byte SHA-256 dedup & fileRefId remap (BKP-01)
  const poFiles: SerializedPOFile[] = [];
  const seenPoFileHashes = new Map<string, string>();
  const exportPoFileIdRemap = new Map<string, string>();
  for (const pf of rawPOFiles) {
    if (!pf?.blob) {
      throw new Error(`Tệp gốc đơn PO "${pf?.name || pf?.id || 'unknown'}" bị thiếu dữ liệu nhị phân.`);
    }
    const rawBytes = await blobToBytes(pf.blob);
    if (rawBytes.byteLength === 0 && (pf.size ?? 0) > 0) {
      throw new Error(`Không thể đọc tệp gốc đơn PO "${pf.name || pf.id}".`);
    }
    const rawHash = await sha256HexBytes(rawBytes);
    const existingCanonicalId = seenPoFileHashes.get(rawHash);
    if (existingCanonicalId) {
      if (pf.id && pf.id !== existingCanonicalId) {
        exportPoFileIdRemap.set(pf.id, existingCanonicalId);
      }
      continue;
    }
    seenPoFileHashes.set(rawHash, pf.id);

    poFiles.push({
      id: pf.id,
      poId: pf.poId,
      name: pf.name,
      mimeType: pf.mimeType || pf.blob.type || 'application/pdf',
      size: rawBytes.byteLength,
      dataBase64: bytesToBase64(rawBytes),
      hash: rawHash,
      createdAt: pf.createdAt,
    });
  }

  const purchaseOrders: PurchaseOrderRecord[] =
    exportPoFileIdRemap.size > 0
      ? rawPurchaseOrders.map((po) => {
          if (po.fileRefId && exportPoFileIdRemap.has(po.fileRefId)) {
            return { ...po, fileRefId: exportPoFileIdRemap.get(po.fileRefId) };
          }
          return po;
        })
      : rawPurchaseOrders;

  const remappedNotes = rewriteNotesAttachmentIds(allNotes, exportAttachmentIdRemap);
  const binaryCoverage: NonNullable<FMBackupManifest['binaryCoverage']> = {
    attachments: options.includeAttachments ? 'complete' : 'omitted',
    poFiles: options.includePOFiles ? 'complete' : 'omitted',
  };
  const linkIssues = collectBackupBinaryLinkIssues(remappedNotes, attachments, purchaseOrders, poFiles)
    .filter(issue => binaryCoverage[issue.domain] === 'complete');
  if (linkIssues.length) throw new Error(binaryLinkError(linkIssues));
  const textNotes = remappedNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = remappedNotes.filter((n) => n.noteType === 'checklist');

  const settings = collectExportSettings();
  // When exporting unencrypted file, never write reminder email into plaintext settings
  if (!options.allowUnencryptedSecrets && !options.passphrase?.trim() && 'preferredEmail' in settings) {
    delete settings.preferredEmail;
  }

  const companyProfile = getCompanyProfile();
  const poReminderSettings = collectPOReminderSettingsForBackup();
  const customNoteTemplates: SerializedCustomNoteTemplate[] = loadCustomNoteTemplates();

  const manifest = buildBackupManifest(
    links,
    accounts,
    stores,
    remappedNotes,
    attachments,
    rawActivities,
    settings,
    purchaseOrders,
    companyProfile,
    poFiles,
    customNoteTemplates,
    rawPOFolders
  );

  manifest.binaryCoverage = binaryCoverage;

  const payload: FMBackupPayload = {
    links,
    accounts,
    stores,
    notes: remappedNotes,
    attachments,
    activities: rawActivities,
    poOrders: purchaseOrders,
    ...(rawPOFolders.length > 0 ? { poFolders: rawPOFolders } : {}),
    ...(options.includePOFiles ? { poFiles } : {}),
    ...(poReminderSettings ? { poReminderSettings } : {}),
    ...(hasCompanyProfile(companyProfile) ? { companyProfile } : {}),
    ...(customNoteTemplates.length > 0 ? { customNoteTemplates } : {}),
    settings,
    ...(secrets ? { secrets } : {}),
    manifest,
  };

  const payloadStr = JSON.stringify(payload);
  const itemCounts: FMBackupFile['header']['totalItems'] = {
    links: links.length,
    accounts: accounts.length,
    stores: stores.length,
    notes: textNotes.length,
    todos: todoNotes.length,
    attachments: attachments.length,
    poOrders: purchaseOrders.length,
    poFiles: poFiles.length,
    poFolders: rawPOFolders.length,
    customTemplates: customNoteTemplates.length,
  };

  return { payload, payloadStr, itemCounts };
}

// ---------------------------------------------------------------------------
// EXPORT (WITH POST-EXPORT SELF-VERIFICATION)
// ---------------------------------------------------------------------------
export interface BackupExportSummary {
  filename: string;
  bytes: number;
  encrypted: boolean;
  verified: boolean;
  totalItems: FMBackupFile['header']['totalItems'];
}

async function buildVerifiedBackupEnvelope(
  options: BackupExportOptions = {}
): Promise<{ backupFile: FMBackupFile; serialized: string }> {
  const {
    includeActivities = true,
    includeAccountPasswords = true,
    includeSecrets = false,
    includeAttachments = true,
    includePOFiles = true,
  } = options;
  const trimmedPassphrase = options.passphrase?.trim() || '';

  if ((includeAccountPasswords || includeSecrets) && !trimmedPassphrase) {
    throw new Error(
      'Bắt buộc nhập mật khẩu mã hoá (Passphrase) khi sao lưu kèm mật khẩu tài khoản hoặc API Key / SMTP. Hãy nhập mật khẩu bảo vệ hoặc bỏ chọn các mục nhạy cảm.'
    );
  }

  const { payloadStr, itemCounts } = await buildBackupPayloadInternal({
    includeActivities,
    includeAccountPasswords,
    includeSecrets,
    includeAttachments,
    includePOFiles,
    passphrase: trimmedPassphrase || undefined,
    allowUnencryptedSecrets: false,
  });

  const exportedAt = new Date().toISOString();
  let finalPayloadStr = payloadStr;
  let isEncrypted = false;

  if (trimmedPassphrase.length > 0) {
    const aad = buildEncryptionAad(BUYO_BACKUP_APP_NAME, FM_BACKUP_VERSION, exportedAt);
    const encPackage = await cryptoService.encrypt(payloadStr, trimmedPassphrase, aad);
    finalPayloadStr = JSON.stringify(encPackage);
    isEncrypted = true;
  }

  const checksum = await sha256Hex(finalPayloadStr);
  const baseHeader: Omit<FMBackupFile['header'], 'headerChecksum'> = {
    version: FM_BACKUP_VERSION,
    appName: BUYO_BACKUP_APP_NAME,
    exportedAt,
    checksum,
    encrypted: isEncrypted,
    totalItems: itemCounts,
  };
  const headerChecksum = await computeHeaderChecksum(baseHeader);

  const backupFile: FMBackupFile = {
    header: {
      ...baseHeader,
      headerChecksum,
    },
    payload: finalPayloadStr,
  };

  const serialized = JSON.stringify(backupFile);

  // Post-export self-verification (BKP-06): re-verify serialized envelope & checksums before saving
  const selfCheck = await validateParsedBackupEnvelope(safeJsonParse<FMBackupFile>(serialized));
  if (!selfCheck.valid) {
    throw new Error(`Tự kiểm tra bản sao lưu thất bại: ${selfCheck.error || 'checksum không hợp lệ'}`);
  }

  return { backupFile, serialized };
}

async function exportFullBackup(options: BackupExportOptions = {}): Promise<BackupExportSummary> {
  return withExclusiveStorageLock('buyo_backup_restore_lock', async () => {
    const { backupFile, serialized } = await buildVerifiedBackupEnvelope(options);
    const blob = new Blob([serialized], { type: BACKUP_MIME });
    const dateStr = backupFile.header.exportedAt.slice(0, 10);
    const encSuffix = backupFile.header.encrypted ? '_Encrypted' : '';
    const filename = `Buyo_Backup_${dateStr}${encSuffix}${BACKUP_FILE_EXT}`;
    const result = await saveOrDownloadFile({ blob, filename, mimeType: BACKUP_MIME });
    if (!result.saved) throw new Error('Chưa lưu được tệp sao lưu. Dữ liệu cục bộ vẫn giữ nguyên.');
    recordBackupTimestamp();
    return {
      filename,
      bytes: blob.size,
      encrypted: backupFile.header.encrypted,
      verified: true,
      totalItems: backupFile.header.totalItems,
    };
  });
}

// ---------------------------------------------------------------------------
// VALIDATE (BEFORE IMPORT)
// ---------------------------------------------------------------------------
export interface BackupValidationResult {
  valid: boolean;
  header?: FMBackupFile['header'];
  parsed?: FMBackupFile;
  error?: string;
}

async function validateParsedBackupEnvelope(parsed: FMBackupFile): Promise<BackupValidationResult> {
  const h = parsed?.header;
  if (
    !h ||
    typeof h !== 'object' ||
    !ACCEPTED_BACKUP_APP_NAMES.has(h.appName) ||
    !h.version ||
    typeof h.checksum !== 'string' ||
    !SHA256_HEX_RE.test(h.checksum) ||
    !h.exportedAt
  ) {
    return { valid: false, error: 'File không phải backup hợp lệ của Buyo.' };
  }

  // Version compatibility: 100% backward compatible with v1.0, v1.1, v1.2 and v1.3
  const supportedVersions = ['1.0', '1.1', '1.2', '1.3'];
  if (!supportedVersions.includes(h.version as string) && !String(h.version).startsWith('1.')) {
    return {
      valid: false,
      error: `Phiên bản backup (${h.version}) không tương thích với phiên bản hiện tại (${FM_BACKUP_VERSION}).`,
    };
  }

  if (!parsed.payload || typeof parsed.payload !== 'string') {
    return { valid: false, error: 'File backup không có dữ liệu payload.' };
  }

  // Constant-time SHA-256 verification over payload
  const computedChecksum = await sha256Hex(parsed.payload);
  if (!constantTimeEqual(computedChecksum.toLowerCase(), h.checksum.toLowerCase())) {
    return {
      valid: false,
      error: 'Checksum không khớp - file có thể đã bị chỉnh sửa hoặc hỏng. Import bị từ chối để bảo vệ dữ liệu.',
    };
  }

  // v1.3 header authentication binding (verifies version, appName, exportedAt, encrypted, totalItems, checksum)
  if (h.headerChecksum !== undefined) {
    if (typeof h.headerChecksum !== 'string' || !SHA256_HEX_RE.test(h.headerChecksum)) {
      return {
        valid: false,
        error: 'Chữ ký kiểm tra Header không hợp lệ - file có thể đã bị chỉnh sửa.',
      };
    }
    const { headerChecksum: _ignored, ...baseHeader } = h;
    const expectedHeaderChecksum = await computeHeaderChecksum(baseHeader);
    if (!constantTimeEqual(expectedHeaderChecksum.toLowerCase(), h.headerChecksum.toLowerCase())) {
      return {
        valid: false,
        error: 'Checksum Header không khớp - thông tin đầu tệp sao lưu đã bị chỉnh sửa. Import bị từ chối.',
      };
    }
  }

  return { valid: true, header: h, parsed };
}

async function validateBackupFile(file: File): Promise<BackupValidationResult> {
  if (file.size > MAX_IMPORT_BYTES) {
    return {
      valid: false,
      error: `File quá lớn (${(file.size / 1024 / 1024).toFixed(1)} MB). Tối đa ${Math.round(MAX_IMPORT_BYTES / (1024 * 1024))} MB.`,
    };
  }

  let raw: string;
  try {
    raw = await file.text();
  } catch {
    return { valid: false, error: 'Không thể đọc file. File có thể bị hỏng.' };
  }

  const trimmed = raw.trimStart();
  if (!trimmed.startsWith('{')) {
    return { valid: false, error: 'Định dạng file không hợp lệ (không phải .buyobackup hoặc .fmbackup).' };
  }

  let parsed: FMBackupFile;
  try {
    parsed = safeJsonParse<FMBackupFile>(raw);
  } catch {
    return { valid: false, error: 'File JSON bị lỗi hoặc không hoàn chỉnh.' };
  }

  return validateParsedBackupEnvelope(parsed);
}

// ---------------------------------------------------------------------------
// WORKSPACE SNAPSHOT & CLEAN ATOMIC ROLLBACK (BKP-03)
// ---------------------------------------------------------------------------
interface WorkspaceRollbackSnapshot {
  stores: Record<(typeof ALL_STORE_NAMES)[number], unknown[]>;
  rawLocalStorage: Record<string, string | null>;
  uiState: {
    theme: Theme;
    lowPowerMode: boolean;
    lowPowerModeUserSet: boolean;
    exportExcelIncludePasswords: boolean;
  };
}

const ROLLBACK_LOCALSTORAGE_KEYS: readonly string[] = [
  LIVE_KEYS.UI_PREFS,
  LIVE_KEYS.SIDEBAR_COLLAPSED,
  LIVE_KEYS.TODAY_STRIP_COLLAPSED,
  LIVE_KEYS.PREFERRED_EMAIL,
  LIVE_KEYS.LEGACY_PREFERRED_EMAIL,
  LIVE_KEYS.PREFERRED_EMAIL_PROVIDER,
  LIVE_KEYS.LEGACY_PREFERRED_EMAIL_PROVIDER,
  LIVE_KEYS.PREFERRED_AI_MODEL,
  LIVE_KEYS.ANALYTICS_OPT_OUT,
  LIVE_KEYS.LEGACY_ANALYTICS_OPT_OUT,
  LIVE_KEYS.SPOTLIGHT_RECENT,
  LIVE_KEYS.HIDDEN_ZALO_PHONES,
  LIVE_KEYS.COMPANY_PROFILE,
  LIVE_KEYS.PO_REMINDER_SETTINGS,
  LIVE_KEYS.CUSTOM_TEMPLATES,
  'fm_gemini_api_keys_pool',
  'fm_gemini_api_key',
  'fm_user_smtp_vault',
];

function restoreOptionalStorageKey(key: string, value: string | null): void {
  if (typeof localStorage === 'undefined') return;
  if (localStorage.getItem(key) === value) return;
  if (value !== null) localStorage.setItem(key, value);
  else localStorage.removeItem(key);
}

function dispatchPostHydrationEvents(detail?: {
  sidebarCollapsed?: boolean;
  todayStripCollapsed?: boolean;
  secretsRestored?: boolean;
}): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
    window.dispatchEvent(new CustomEvent(COMPANY_PROFILE_UPDATED_EVENT, { detail: getCompanyProfile() }));
    window.dispatchEvent(new CustomEvent(CUSTOM_TEMPLATES_UPDATED_EVENT, { detail: loadCustomNoteTemplates() }));
    window.dispatchEvent(new Event('buyo:analytics-pref-changed'));
    window.dispatchEvent(new CustomEvent(SETTINGS_RESTORED_EVENT, { detail: detail || {} }));
    if (detail?.secretsRestored) {
      window.dispatchEvent(new CustomEvent('fm:api-key-health'));
    }
  } catch (err) { logRecoveredError('backupService', err); }
}

async function restoreWorkspaceSnapshot(
  snapshot: WorkspaceRollbackSnapshot,
  committedStores?: Parameters<typeof idbReplaceAllStoresAtomic>[0]
): Promise<void> {
  // Called only after the import transaction committed. An aborted IDB transaction
  // restores its own records and must never be rewritten under quota pressure.
  const failures: string[] = [];
  let idbRestored = false;
  try {
    await idbReplaceAllStoresAtomic(snapshot.stores, committedStores,
      committedStores ? [STORES.NOTES, STORES.ATTACHMENTS, STORES.PURCHASE_ORDERS, STORES.PO_FILES, STORES.PO_FOLDERS] : []);
    idbRestored = true;
  } catch (err) {
    logRecoveredError('backupService', err);
    failures.push('IndexedDB');
  }

  // Flush pending vault writes before reverting raw storage so an older async write
  // cannot overwrite the restored ciphertext. Skip keys that are already correct.
  try {
    await flushPendingVaultWrites();
  } catch (err) {
    logRecoveredError('backupService', err);
    failures.push('kho bảo mật');
  }
  for (const [key, value] of Object.entries(snapshot.rawLocalStorage)) {
    try {
      restoreOptionalStorageKey(key, value);
      if (typeof localStorage !== 'undefined' && localStorage.getItem(key) !== value) {
        throw new Error('Giá trị lưu trữ sau khi hoàn tác không khớp');
      }
    } catch (err) {
      logRecoveredError('backupService', err);
      failures.push('cài đặt cục bộ');
    }
  }
  try {
    await rehydrateUnlockedCache();
  } catch (err) {
    logRecoveredError('backupService', err);
    failures.push('kho bảo mật');
  }

  try {
    useUiStore.setState(snapshot.uiState);
    usePOStore.setState({ reminderSettings: getPOReminderSettings() });
  } catch (err) {
    logRecoveredError('backupService', err);
    failures.push('trạng thái giao diện');
  }

  try {
    // If rollback itself failed, reload from actual persistent records instead of
    // pretending the earlier note snapshot is again the source of truth.
    const notes = idbRestored
      ? snapshot.stores[STORES.NOTES] as QuickNoteItem[]
      : await idbGetAll<QuickNoteItem>(STORES.NOTES);
    noteService.saveLocalStorageNotesDirect(notes);
    await Promise.all([
      useNoteStore.getState().loadNotes({ refresh: true }),
      usePOStore.getState().loadOrders({ silent: true, refresh: true }),
    ]);
  } catch (err) {
    logRecoveredError('backupService', err);
    failures.push('đồng bộ ghi chú và PO');
  }

  dispatchPostHydrationEvents({ secretsRestored: true });
  notifyCrossTabStorageChange(['all']);
  if (failures.length) {
    throw new Error(`Không thể xác nhận hoàn tác đầy đủ: ${[...new Set(failures)].join(', ')}.`);
  }
}

// ---------------------------------------------------------------------------
// MANIFEST VERIFICATION (BKP-06)
// ---------------------------------------------------------------------------
function verifyPayloadAgainstManifest(payload: FMBackupPayload): string | null {
  const manifest = payload.manifest;
  if (!manifest || typeof manifest !== 'object') return null;

  const linksCount = Array.isArray(payload.links) ? payload.links.length : 0;
  const accountsCount = Array.isArray(payload.accounts) ? payload.accounts.length : 0;
  const storesCount = Array.isArray(payload.stores) ? payload.stores.length : 0;
  const notesArr = Array.isArray(payload.notes) ? payload.notes : [];
  const textNotesCount = notesArr.filter((n) => n?.noteType !== 'checklist').length;
  const todosCount = notesArr.filter((n) => n?.noteType === 'checklist').length;
  const attachmentsCount = Array.isArray(payload.attachments) ? payload.attachments.length : 0;
  const poOrdersCount = Array.isArray(payload.poOrders) ? payload.poOrders.length : 0;
  const poFilesCount = Array.isArray(payload.poFiles) ? payload.poFiles.length : 0;
  const foldersCount = Array.isArray(payload.poFolders) ? payload.poFolders.length : 0;
  const templatesCount = Array.isArray(payload.customNoteTemplates) ? payload.customNoteTemplates.length : 0;
  const activitiesCount = Array.isArray(payload.activities) ? payload.activities.length : 0;

  if (manifest.links && manifest.links.total !== linksCount) {
    return `Manifest không khớp số lượng Links (manifest=${manifest.links.total}, thực tế=${linksCount}).`;
  }
  if (manifest.accounts && manifest.accounts.total !== accountsCount) {
    return `Manifest không khớp số lượng Tài khoản (manifest=${manifest.accounts.total}, thực tế=${accountsCount}).`;
  }
  if (manifest.stores && manifest.stores.total !== storesCount) {
    return `Manifest không khớp số lượng Cửa hàng (manifest=${manifest.stores.total}, thực tế=${storesCount}).`;
  }
  if (manifest.notes && manifest.notes.total !== textNotesCount) {
    return `Manifest không khớp số lượng Ghi chú (manifest=${manifest.notes.total}, thực tế=${textNotesCount}).`;
  }
  if (manifest.todos && manifest.todos.total !== todosCount) {
    return `Manifest không khớp số lượng Việc cần làm (manifest=${manifest.todos.total}, thực tế=${todosCount}).`;
  }
  if (manifest.attachments && manifest.attachments.total !== attachmentsCount) {
    return `Manifest không khớp số lượng Tệp đính kèm (manifest=${manifest.attachments.total}, thực tế=${attachmentsCount}).`;
  }
  if (manifest.poOrders && manifest.poOrders.total !== poOrdersCount) {
    return `Manifest không khớp số lượng Đơn PO (manifest=${manifest.poOrders.total}, thực tế=${poOrdersCount}).`;
  }
  if (manifest.poFiles && manifest.poFiles.total !== poFilesCount) {
    return `Manifest không khớp số lượng Tệp PO gốc (manifest=${manifest.poFiles.total}, thực tế=${poFilesCount}).`;
  }
  if (manifest.poFolders && manifest.poFolders.total !== foldersCount) {
    return 'Manifest không khớp số lượng thư mục PO.';
  }
  if (manifest.customTemplates && manifest.customTemplates.total !== templatesCount) {
    return 'Manifest không khớp số lượng mẫu ghi chú.';
  }
  if (manifest.activities && manifest.activities.total !== activitiesCount) {
    return 'Manifest không khớp số lượng lịch sử hoạt động.';
  }
  return null;
}

/** Reject records that the current format importer would silently discard. Legacy format
 * normalization remains permissive for compatibility; current manifest-backed files must
 * be complete before a replace operation is allowed to commit.
 */
function verifyCurrentBackupRecords(payload: FMBackupPayload, header: FMBackupFile['header']): string | null {
  if (header.version !== FM_BACKUP_VERSION || payload.manifest?.schemaVersion !== FM_BACKUP_VERSION) return null;

  const arrays: Array<[string, unknown, boolean]> = [
    ['Links', payload.links, false], ['Tài khoản', payload.accounts, false],
    ['Cửa hàng', payload.stores, false], ['Ghi chú', payload.notes, false],
    ['Tệp đính kèm', payload.attachments, false], ['Lịch sử', payload.activities, false],
    ['PO', payload.poOrders, true], ['Tệp PO', payload.poFiles, true],
    ['Thư mục PO', payload.poFolders, true], ['Mẫu ghi chú', payload.customNoteTemplates, true],
  ];
  for (const [label, records, optional] of arrays) {
    if (optional && records === undefined) continue;
    if (!Array.isArray(records) || records.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
      return `Nhóm ${label} chứa dữ liệu không hợp lệ.`;
    }
  }
  const coverage = payload.manifest?.binaryCoverage;
  if (coverage !== undefined) {
    if (!coverage || !['complete','omitted'].includes(coverage.attachments) || !['complete','omitted'].includes(coverage.poFiles)) {
      return 'Manifest có phạm vi tệp nhị phân không hợp lệ.';
    }
    if ((coverage.attachments === 'omitted' && payload.attachments.length > 0) ||
        (coverage.poFiles === 'omitted' && (payload.poFiles?.length ?? 0) > 0)) {
      return 'Manifest xung đột: khai báo bỏ tệp nhị phân nhưng lại chứa dữ liệu tệp.';
    }
    for (const domain of ['attachments','poFiles'] as const) {
      if (coverage[domain] !== 'complete') continue;
      const records = domain === 'attachments' ? payload.attachments : payload.poFiles ?? [];
      if (records.some(record => typeof record.id !== 'string' || !record.id || !Number.isSafeInteger(record.size) || record.size < 0 ||
          typeof record.hash !== 'string' || !/^[a-f0-9]{64}$/.test(record.hash)) ||
          new Set(records.map(record => record.id)).size !== records.length) {
        return 'Bản sao lưu đầy đủ có định danh, kích thước hoặc SHA-256 tệp nhị phân không hợp lệ.';
      }
    }
    const issues = collectBackupBinaryLinkIssues(payload.notes, payload.attachments, payload.poOrders ?? [], payload.poFiles ?? [])
      .filter(issue => coverage[issue.domain] === 'complete');
    if (issues.length) return binaryLinkError(issues);
  }
  if (payload.attachments.some((file) => typeof file.dataBase64 !== 'string') ||
      payload.poFiles?.some((file) => typeof file.dataBase64 !== 'string')) {
    return 'Tệp đính kèm hoặc tệp PO thiếu dữ liệu nhị phân.';
  }
  if (payload.poOrders?.some((entry) => {
    const po = entry as Partial<PurchaseOrderRecord>;
    return typeof po.poNumber !== 'string' || !po.poNumber.trim() || !Array.isArray(po.items);
  })) {
    return 'Có đơn PO thiếu số PO hoặc danh sách mặt hàng.';
  }
  if (payload.poFolders?.some((entry) => {
    const folder = entry as Partial<POProjectFolder>;
    return typeof folder.name !== 'string' || !folder.name.trim();
  })) {
    return 'Có thư mục PO thiếu tên.';
  }
  if (payload.customNoteTemplates && sanitizeCustomNoteTemplates(payload.customNoteTemplates).length !== payload.customNoteTemplates.length) {
    return 'Có mẫu ghi chú không hợp lệ hoặc trùng định danh.';
  }
  if (typeof header.totalItems?.poFolders === 'number' && header.totalItems.poFolders !== (payload.poFolders?.length ?? 0)) {
    return 'Header không khớp số lượng thư mục PO.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// IMPORT (STAGED + ATOMIC MULTI-STORE COMMIT + DISK PRE-RESTORE SNAPSHOT)
// ---------------------------------------------------------------------------
interface InternalImportOptions extends BackupImportOptions {
  /** When restoring a lightweight auto-snapshot (without binaries), keep existing IDB attachments/PO files still referenced. */
  preserveReferencedBinariesOnReplace?: boolean;
  /** Skip creating a nested pre-restore snapshot (e.g. during tests if disabled). */
  skipPreRestoreSnapshot?: boolean;
}

async function importFullBackup(
  fileOrParsed: File | FMBackupFile,
  options: InternalImportOptions,
  onProgress?: (msg: string) => void
): Promise<BackupImportResult> {
  return withExclusiveStorageLock('buyo_backup_restore_lock', async () => {
    const progress = (msg: string) => onProgress?.(msg);

    const result: BackupImportResult = {
      success: false,
      links: 0,
      accounts: 0,
      stores: 0,
      notes: 0,
      todos: 0,
      attachments: 0,
      poOrders: 0,
      poFiles: 0,
      customTemplates: 0,
      poFolders: 0,
      verified: false,
      recoveryStatus: 'unchanged',
      warnings: [],
      skipped: 0,
      errors: [],
    };

    // Step 1: ALWAYS verify envelope & checksums (even when passed a pre-parsed FMBackupFile - BKP-06)
    let backupFile: FMBackupFile;
    const isFileInput =
      typeof fileOrParsed === 'object' &&
      fileOrParsed !== null &&
      typeof (fileOrParsed as File).text === 'function';

    progress('Đang xác thực toàn vẹn tệp sao lưu...');
    const validation = isFileInput
      ? await validateBackupFile(fileOrParsed as File)
      : await validateParsedBackupEnvelope(fileOrParsed as FMBackupFile);

    if (!validation.valid || !validation.parsed) {
      result.errors.push(validation.error ?? 'Lỗi xác thực không xác định');
      return result;
    }
    backupFile = validation.parsed;

    // Step 2: Decrypt (with v1.3 AAD check when bound) & parse payload BEFORE any writes
    let payload: FMBackupPayload;
    try {
      if (backupFile.header.encrypted) {
        if (!options.passphrase || options.passphrase.trim().length === 0) {
          result.passphraseRetry = 'required';
          result.errors.push('File sao lưu này đã được mã hóa bảo vệ. Vui lòng nhập mật khẩu để giải mã.');
          return result;
        }
        try {
          const encPackage = safeJsonParse<any>(backupFile.payload);
          const aad = buildEncryptionAad(
            backupFile.header.appName,
            backupFile.header.version,
            backupFile.header.exportedAt
          );
          const decryptedStr = await cryptoService.decrypt(encPackage, options.passphrase.trim(), aad);
          payload = safeJsonParse<FMBackupPayload>(decryptedStr);
        } catch (decErr: any) {
          if (decErr instanceof BackupAuthenticationError) result.passphraseRetry = 'authentication_failed';
          result.errors.push(decErr?.message || 'Không thể giải mã dữ liệu sao lưu.');
          return result;
        }
      } else {
        payload = safeJsonParse<FMBackupPayload>(backupFile.payload);
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Invalid backup payload structure');
      }
    } catch {
      result.errors.push('Không thể giải mã payload từ file backup.');
      return result;
    }

    // Verify payload counts against manifest (BKP-06)
    const manifestMismatch = verifyPayloadAgainstManifest(payload) ?? verifyCurrentBackupRecords(payload, backupFile.header);
    if (manifestMismatch) {
      result.errors.push(`Dữ liệu sao lưu không toàn vẹn: ${manifestMismatch}`);
      return result;
    }

    const {
      conflictStrategy,
      restoreSettings = false,
      restoreSecrets = false,
      preserveReferencedBinariesOnReplace = false,
      skipPreRestoreSnapshot = false,
    } = options;
    const isReplaceMode = conflictStrategy === 'replace';
    const hasIncomingAttachments = Array.isArray(payload.attachments) && payload.attachments.length > 0;
    const hasIncomingPoFiles = Array.isArray(payload.poFiles) && payload.poFiles.length > 0;
    // Lightweight backups (e.g. auto-snapshots with 0 binaries) MUST preserve existing referenced binaries on replace
    const shouldPreserveAttachmentsOnReplace =
      isReplaceMode && (preserveReferencedBinariesOnReplace || !hasIncomingAttachments);
    const shouldPreservePoFilesOnReplace =
      isReplaceMode && (preserveReferencedBinariesOnReplace || !hasIncomingPoFiles);
    const isRawByteHashMode = payload.manifest?.binaryHashMode === 'raw-bytes';
    const now = new Date().toISOString();

    // Step 3: Capture full atomic pre-import snapshot across ALL 8 stores (NEVER swallow errors - BKP-03)
    progress('Đang tạo bản chụp an toàn trước khi khôi phục...');
    const preStores = await idbSnapshotAllStores(ALL_STORE_NAMES);
    const existingLinks = ((preStores[STORES.LINKS] as LinkItem[]) || []).map((x) => ({ ...x }));
    const existingAccounts = ((preStores[STORES.ACCOUNTS] as AccountItem[]) || []).map((x) => ({ ...x }));
    const existingStores = ((preStores[STORES.STORES] as StoreItem[]) || []).map((x) => ({ ...x }));
    const existingNotes = ((preStores[STORES.NOTES] as QuickNoteItem[]) || []).map((x) => ({ ...x }));
    const existingActivities = ((preStores[STORES.ACTIVITIES] as ActivityLogItem[]) || []).map((x) => ({ ...x }));
    const existingAttachments = ((preStores[STORES.ATTACHMENTS] as StoredAttachment[]) || []).map((x) => ({ ...x }));
    const existingPOs = ((preStores[STORES.PURCHASE_ORDERS] as PurchaseOrderRecord[]) || []).map((x) => ({ ...x }));
    const existingPOFiles = ((preStores[STORES.PO_FILES] as StoredPOFile[]) || []).map((x) => ({ ...x }));
    const existingPOFolders = ((preStores[STORES.PO_FOLDERS] as POProjectFolder[]) || []).map((x) => ({ ...x }));

    const rawLocalStorage: Record<string, string | null> = {};
    try {
      await flushPendingVaultWrites();
      if (typeof localStorage !== 'undefined') {
        for (const key of ROLLBACK_LOCALSTORAGE_KEYS) {
          rawLocalStorage[key] = localStorage.getItem(key);
        }
      }
    } catch (err) {
      logRecoveredError('backupService', err);
      result.errors.push('Không thể tạo trạng thái phục hồi cài đặt cục bộ. Đã hủy nhập trước khi ghi dữ liệu.');
      return result;
    }

    const prevUi = useUiStore.getState();
    const rollbackSnapshot: WorkspaceRollbackSnapshot = {
      stores: {
        [STORES.LINKS]: existingLinks.map((x) => ({ ...x })),
        [STORES.ACCOUNTS]: existingAccounts.map((x) => ({ ...x })),
        [STORES.STORES]: existingStores.map((x) => ({ ...x })),
        [STORES.NOTES]: existingNotes.map((x) => ({ ...x })),
        [STORES.ACTIVITIES]: existingActivities.map((x) => ({ ...x })),
        [STORES.ATTACHMENTS]: existingAttachments.map((x) => ({ ...x })),
        [STORES.PURCHASE_ORDERS]: existingPOs.map((x) => ({ ...x })),
        [STORES.PO_FILES]: existingPOFiles.map((x) => ({ ...x })),
        [STORES.PO_FOLDERS]: existingPOFolders.map((x) => ({ ...x })),
      },
      rawLocalStorage,
      uiState: {
        theme: prevUi.theme,
        lowPowerMode: prevUi.lowPowerMode,
        lowPowerModeUserSet: prevUi.lowPowerModeUserSet,
        exportExcelIncludePasswords: prevUi.exportExcelIncludePasswords,
      },
    };

    // Persist a disk-backed pre-restore safety checkpoint in FM_AUTO_SNAPSHOTS_DB if workspace has existing data
    const hasExistingData =
      existingLinks.length +
        existingAccounts.length +
        existingStores.length +
        existingNotes.length +
        existingPOs.length >
      0;
    if (hasExistingData && !skipPreRestoreSnapshot) {
      try {
        const preSnap = await generateBackupPayload({ includeAttachments: false, includePOFiles: false });
        const preSnapId = await savePreRestoreSafetySnapshot({
          payloadStr: preSnap.payloadStr,
          checksum: preSnap.checksum,
          counts: preSnap.itemCounts,
        });
        if (preSnapId) {
          result.preRestoreSnapshotId = preSnapId;
        }
      } catch {
        // Non-fatal: in-memory atomic rollback snapshot still protects this transaction
      }
    }

    const norm = (s: string) => (s || '').trim().toLowerCase();
    const mintId = (prefix?: string) => {
      const raw =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 9)}`;
      return prefix ? `${prefix}_${raw}` : raw;
    };

    // Step 4: Stage complete target state for ALL 8 stores in memory BEFORE mutating IndexedDB!
    const stagedLinks = new Map<string, LinkItem>(
      isReplaceMode ? [] : existingLinks.map((x) => [x.id, { ...x }])
    );
    const stagedAccounts = new Map<string, AccountItem>(
      isReplaceMode ? [] : existingAccounts.map((x) => [x.id, { ...x }])
    );
    const stagedStores = new Map<string, StoreItem>(
      isReplaceMode ? [] : existingStores.map((x) => [x.id, { ...x }])
    );
    const stagedAttachments = new Map<string, StoredAttachment>(
      isReplaceMode && !shouldPreserveAttachmentsOnReplace
        ? []
        : existingAttachments.map((x) => [x.id, { ...x }])
    );
    const stagedNotes = new Map<string, QuickNoteItem>(
      isReplaceMode ? [] : existingNotes.map((x) => [x.id, { ...x }])
    );
    const stagedActivities = new Map<string, ActivityLogItem>(
      isReplaceMode ? [] : existingActivities.map((x) => [x.id, { ...x }])
    );
    const stagedPOs = new Map<string, PurchaseOrderRecord>(
      isReplaceMode ? [] : existingPOs.map((x) => [x.id, { ...x }])
    );
    const stagedPOFiles = new Map<string, StoredPOFile>(
      isReplaceMode && !shouldPreservePoFilesOnReplace
        ? []
        : existingPOFiles.map((x) => [x.id, { ...x }])
    );
    const stagedPOFolders = new Map<string, POProjectFolder>(
      isReplaceMode ? [] : existingPOFolders.map((x) => [x.id, { ...x }])
    );

    const existingLinksList = isReplaceMode ? [] : existingLinks;
    const existingAccountsList = isReplaceMode ? [] : existingAccounts;
    const existingStoresList = isReplaceMode ? [] : existingStores;
    const existingAttachmentsList = isReplaceMode ? [] : existingAttachments;
    const existingNotesList = isReplaceMode ? [] : existingNotes;
    const existingActivitiesList = isReplaceMode ? [] : existingActivities;
    const existingPOsList = isReplaceMode ? [] : existingPOs;
    const existingPOFilesList = isReplaceMode ? [] : existingPOFiles;
    const existingPOFoldersList = isReplaceMode ? [] : existingPOFolders;

    let idbCommitted = false;
    let committedStoreData: Parameters<typeof idbReplaceAllStoresAtomic>[0] | undefined;
    try {
      // 4a. Links
      progress('Đang chuẩn bị Links...');
      for (const link of Array.isArray(payload.links) ? payload.links : []) {
        if (!link || typeof link !== 'object') continue;
        const safeLinkUrl = link.link ? sanitizeUrl(link.link) : '';
        const cleanLink: LinkItem = { ...link, link: safeLinkUrl };
        if (!isReplaceMode) {
          const dup = existingLinksList.find(
            (e) => norm(e.hangMuc) === norm(cleanLink.hangMuc) || (cleanLink.link && norm(e.link) === norm(cleanLink.link))
          );
          if (dup) {
            if (conflictStrategy === 'skip') {
              result.skipped++;
              continue;
            }
            if (conflictStrategy === 'overwrite') {
              stagedLinks.set(dup.id, { ...cleanLink, id: dup.id, updatedAt: now });
              result.links++;
              continue;
            }
          }
        }
        const nextLinkId = !cleanLink.id || stagedLinks.has(cleanLink.id) ? mintId() : cleanLink.id;
        stagedLinks.set(nextLinkId, { ...cleanLink, id: nextLinkId, updatedAt: isReplaceMode ? (cleanLink.updatedAt || now) : now });
        result.links++;
      }

      // 4b. Accounts (always seal passwords with local device AES-GCM-256 vault)
      progress('Đang chuẩn bị Tài khoản...');
      for (const acc of Array.isArray(payload.accounts) ? payload.accounts : []) {
        if (!acc || typeof acc !== 'object') continue;
        const safeAccLink = acc.link ? sanitizeUrl(acc.link) : '';
        const rawIncomingPassword = typeof acc.password === 'string' ? acc.password : '';
        const sealedIncomingPassword = rawIncomingPassword ? await sealSecret(rawIncomingPassword) : '';
        const cleanAcc: AccountItem = { ...acc, link: safeAccLink, password: sealedIncomingPassword };

        if (!isReplaceMode) {
          const dup = existingAccountsList.find(
            (e) => norm(e.software) === norm(cleanAcc.software) && norm(e.username) === norm(cleanAcc.username)
          );
          if (dup) {
            if (conflictStrategy === 'skip') {
              result.skipped++;
              continue;
            }
            if (conflictStrategy === 'overwrite') {
              const restoredPassword = sealedIncomingPassword ? sealedIncomingPassword : dup.password;
              stagedAccounts.set(dup.id, { ...cleanAcc, password: restoredPassword, id: dup.id, updatedAt: now });
              result.accounts++;
              continue;
            }
          }
        }
        const nextAccId = !cleanAcc.id || stagedAccounts.has(cleanAcc.id) ? mintId() : cleanAcc.id;
        stagedAccounts.set(nextAccId, { ...cleanAcc, id: nextAccId, updatedAt: isReplaceMode ? (cleanAcc.updatedAt || now) : now });
        result.accounts++;
      }

      // 4c. Stores
      progress('Đang chuẩn bị Cửa hàng...');
      for (const store of Array.isArray(payload.stores) ? payload.stores : []) {
        if (!store || typeof store !== 'object') continue;
        const safeMapsUrl = store.googleMaps ? sanitizeUrl(store.googleMaps) : '';
        const cleanStore: StoreItem = { ...store, googleMaps: safeMapsUrl };

        if (!isReplaceMode) {
          const dup = existingStoresList.find((e) => norm(e.storeCode) === norm(cleanStore.storeCode));
          if (dup) {
            if (conflictStrategy === 'skip') {
              result.skipped++;
              continue;
            }
            if (conflictStrategy === 'overwrite') {
              stagedStores.set(dup.id, { ...cleanStore, id: dup.id, updatedAt: now });
              result.stores++;
              continue;
            }
          }
        }
        const nextStoreId = !cleanStore.id || stagedStores.has(cleanStore.id) ? mintId() : cleanStore.id;
        stagedStores.set(nextStoreId, { ...cleanStore, id: nextStoreId, updatedAt: isReplaceMode ? (cleanStore.updatedAt || now) : now });
        result.stores++;
      }

      // 4d. Attachments BEFORE Notes (raw-byte SHA-256 verification + dedup + remap - BKP-05)
      progress('Đang xác thực & chuẩn bị Tệp đính kèm...');
      const importedAttachmentHashes = new Map<string, string>();
      const importAttachmentIdRemap = new Map<string, string>();
      const incomingAttachmentIds = new Set<string>();
      // A redacted mirror explicitly has no authority to replace a protected
      // locked Note or any of its source attachments, regardless of remapping.
      const protectedRedactedIds = new Set<string>();
      if (!backupFile.header.encrypted) {
        for (const note of payload.notes ?? []) {
          if (note?.isLocked && !note.password && note.content?.trim() === `<p>${LOCKED_NOTE_BACKUP_PLACEHOLDER}</p>`) {
            const retained = existingNotes.find(existing => existing.id === note.id);
            if (retained) for (const id of extractAttachmentIdsFromNote(retained)) protectedRedactedIds.add(id);
          }
        }
      }
      for (const att of Array.isArray(payload.attachments) ? payload.attachments : []) {
        if (!att || typeof att !== 'object' || typeof att.dataBase64 !== 'string') continue;
        if (att.id && incomingAttachmentIds.has(att.id)) throw new Error('Bản sao lưu chứa định danh tệp đính kèm trùng nhau.');
        if (att.id) incomingAttachmentIds.add(att.id);
        const rawBytes = base64ToBytes(att.dataBase64);
        const rawHash = await sha256HexBytes(rawBytes);
        if (payload.manifest?.binaryCoverage?.attachments === 'complete' && rawBytes.byteLength !== att.size) {
          throw new Error('Kích thước tệp đính kèm không khớp manifest.');
        }
        if (att.id && protectedRedactedIds.has(att.id)) {
          const old = existingAttachments.find(record => record.id === att.id);
          if (old && !(await hasExactStoredBinary(old,rawHash,rawBytes.byteLength))) {
            throw new Error('Bản sao lưu có xung đột tệp gốc của ghi chú khóa đã che nội dung.');
          }
        }

        // Verify per-blob hash when supplied in backup (strict raw-bytes on v1.3; accept legacy b64-hash on v1.0-v1.2)
        if (typeof att.hash === 'string' && SHA256_HEX_RE.test(att.hash)) {
          const declared = att.hash.toLowerCase();
          const matchesRaw = constantTimeEqual(rawHash.toLowerCase(), declared);
          if (!matchesRaw) {
            let matchesLegacyB64 = false;
            if (!isRawByteHashMode) {
              const legacyB64Hash = await sha256Hex(att.dataBase64);
              matchesLegacyB64 = constantTimeEqual(legacyB64Hash.toLowerCase(), declared);
            }
            if (!matchesLegacyB64) {
              throw new Error(`Tệp đính kèm "${att.name || att.id}" bị hỏng hoặc sai checksum SHA-256.`);
            }
          }
        }

        const batchCanonicalId = importedAttachmentHashes.get(rawHash);
        if (batchCanonicalId) {
          if (att.id && att.id !== batchCanonicalId) {
            importAttachmentIdRemap.set(att.id, batchCanonicalId);
          }
          result.skipped++;
          continue;
        }

        let targetAttachmentId = att.id || mintId('att');
        if (!isReplaceMode) {
          const dup = existingAttachmentsList.find((e) => e.id === att.id || (e.hash && e.hash === rawHash));
          if (dup) {
            // An ID collision is not a content collision. Preserve prior bytes
            // even in overwrite/skip modes, remapping the incoming references.
            if (!(await hasExactStoredBinary(dup, rawHash, rawBytes.byteLength))) {
              targetAttachmentId = mintId('att');
            } else if (conflictStrategy === 'skip') {
              if (dup.hash && dup.hash === rawHash && att.id && att.id !== dup.id) {
                importAttachmentIdRemap.set(att.id, dup.id);
              }
              importedAttachmentHashes.set(rawHash, dup.id);
              result.skipped++;
              continue;
            }
            else if (conflictStrategy === 'overwrite' || (dup.hash && dup.hash === rawHash)) {
              targetAttachmentId = dup.id;
            } else {
              targetAttachmentId = mintId('att');
            }
          }
        } else if (stagedAttachments.has(targetAttachmentId)) {
          targetAttachmentId = mintId('att');
        }

        if (att.id && att.id !== targetAttachmentId) {
          importAttachmentIdRemap.set(att.id, targetAttachmentId);
        }
        importedAttachmentHashes.set(rawHash, targetAttachmentId);

        stagedAttachments.set(targetAttachmentId, {
          id: targetAttachmentId,
          name: att.name,
          type: att.type || 'application/octet-stream',
          size: rawBytes.byteLength,
          blob: bytesToBlob(rawBytes, att.type || 'application/octet-stream'),
          hash: rawHash,
          createdAt: att.createdAt || now,
        });
        result.attachments++;
      }

      // 4e. Notes & To-dos (sanitized HTML + remapped data-file-id references)
      progress('Đang chuẩn bị Ghi chú & Danh sách việc cần làm...');
      let preservedRedactedNotes = 0;
      let missingRedactedNotes = 0;
      for (const note of Array.isArray(payload.notes) ? payload.notes : []) {
        if (!note || typeof note !== 'object') continue;
        // A folder mirror is intentionally redacted, not a complete locked note.
        // Never replace real local contents/PIN with its placeholder or create a
        // newly locked but unrecoverable empty note on a different device.
        const redacted = !backupFile.header.encrypted &&
          note.isLocked === true &&
          !note.password &&
          note.content?.trim() === `<p>${LOCKED_NOTE_BACKUP_PLACEHOLDER}</p>`;
        if (redacted) {
          const existing = existingNotes.find((item) => item.id === note.id);
          if (existing) {
            if (isReplaceMode) stagedNotes.set(existing.id, existing);
            const attachmentIds = new Set(extractAttachmentIdsFromNote(existing));
            // Protect the real binary on every conflict policy, including
            // an overwrite import containing a forged collision with its ID.
            for (const attachment of existingAttachments) {
              if (!attachmentIds.has(attachment.id)) continue;
              const incoming = stagedAttachments.get(attachment.id);
              if (incoming && incoming.blob !== attachment.blob &&
                  (!incoming.hash || !attachment.hash || incoming.hash !== attachment.hash ||
                    incoming.size !== attachment.size || incoming.type !== attachment.type)) {
                throw new Error('Tệp đính kèm xung đột với ghi chú đã khóa cần giữ nguyên. Đã hủy nhập để bảo vệ dữ liệu.');
              }
              stagedAttachments.set(attachment.id, attachment);
            }
            preservedRedactedNotes++;
          } else {
            missingRedactedNotes++;
          }
          result.skipped++;
          continue;
        }
        const isChecklist = note.noteType === 'checklist';
        const sanitizedHtml =
          sanitizeNoteHTML(note.content || (isChecklist ? '<p><br></p>' : '')) ||
          (isChecklist ? '<p><br></p>' : '');
        const cleanContent = rewriteAttachmentIdsInHtml(sanitizedHtml, importAttachmentIdRemap);
        const cleanChecklist = typeof note.checklistContent === 'string' ? note.checklistContent : '';
        const remappedImages = Array.isArray(note.images)
          ? note.images.map((img) => {
              const nextImgId = img?.id ? importAttachmentIdRemap.get(img.id) : undefined;
              const nextOriginalId = img?.originalAttachmentId ? importAttachmentIdRemap.get(img.originalAttachmentId) : undefined;
              return nextImgId || nextOriginalId
                ? { ...img, id: nextImgId ?? img.id, ...(nextOriginalId ? { originalAttachmentId: nextOriginalId } : {}) }
                : img;
            })
          : note.images;

        const sealedNotePassword = note.password ? await sealSecret(note.password) : '';
        const safeColor = resolveNoteColor(note.color, isChecklist ? 'blue' : 'amber');
        const safeBackgroundStyle = resolveNoteBackgroundStyle(note.backgroundStyle);

        if (!isReplaceMode) {
          const dup = existingNotesList.find((e) => e.id === note.id);
          if (dup) {
            if (conflictStrategy === 'skip') {
              result.skipped++;
              continue;
            }
            if (conflictStrategy === 'overwrite') {
              const restoredNotePassword = sealedNotePassword ? sealedNotePassword : (dup.password || '');
              stagedNotes.set(dup.id, {
                ...note,
                id: dup.id,
                password: restoredNotePassword,
                content: cleanContent,
                checklistContent: cleanChecklist,
                images: remappedImages,
                color: safeColor,
                backgroundStyle: safeBackgroundStyle,
                noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
                updatedAt: now,
              });
              if (isChecklist) result.todos++;
              else result.notes++;
              continue;
            }
            const nextNoteId = 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
            stagedNotes.set(nextNoteId, {
              ...note,
              id: nextNoteId,
              password: sealedNotePassword,
              content: cleanContent,
              checklistContent: cleanChecklist,
              images: remappedImages,
              color: safeColor,
              backgroundStyle: safeBackgroundStyle,
              noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
              updatedAt: now,
            });
            if (isChecklist) result.todos++;
            else result.notes++;
            continue;
          }
        }

        const nextNoteId = !note.id || stagedNotes.has(note.id) ? mintId('note') : note.id;
        stagedNotes.set(nextNoteId, {
          ...note,
          id: nextNoteId,
          password: sealedNotePassword,
          content: cleanContent,
          checklistContent: cleanChecklist,
          images: remappedImages,
          color: safeColor,
          backgroundStyle: safeBackgroundStyle,
          noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
        });
        if (isChecklist) result.todos++;
        else result.notes++;
      }

      if (preservedRedactedNotes > 0) {
        result.warnings?.push(`Đã giữ nguyên ${preservedRedactedNotes} ghi chú cục bộ: bản sao lưu này chỉ có nội dung đã che của ghi chú khóa.`);
      }
      if (missingRedactedNotes > 0) {
        result.warnings?.push(`Không thể khôi phục ${missingRedactedNotes} ghi chú đã khóa vì bản sao lưu không chứa nội dung và PIN. Hãy dùng bản sao lưu đầy đủ được mã hóa.`);
      }

      // 4f. Activities
      progress('Đang chuẩn bị Lịch sử hoạt động...');
      for (const act of Array.isArray(payload.activities) ? payload.activities : []) {
        if (!act || typeof act !== 'object') continue;
        if (!isReplaceMode) {
          const dup = existingActivitiesList.find((e) => e.id === act.id);
          if (dup) {
            if (conflictStrategy === 'skip') {
              result.skipped++;
              continue;
            }
            if (conflictStrategy === 'overwrite') {
              stagedActivities.set(dup.id, { ...act, id: dup.id });
              continue;
            }
            const nextActId = mintId('act');
            stagedActivities.set(nextActId, { ...act, id: nextActId });
            continue;
          }
        }
        const nextActId = !act.id || stagedActivities.has(act.id) ? mintId('act') : act.id;
        stagedActivities.set(nextActId, { ...act, id: nextActId });
      }

      // 4g. Original PO PDF/Image Files (STORES.PO_FILES) BEFORE Purchase Orders (BKP-01 / BKP-05)
      const incomingPOFiles = Array.isArray(payload.poFiles) ? payload.poFiles : [];
      const backupHasPOFiles = incomingPOFiles.length > 0;
      const importedPoFileHashes = new Map<string, string>();
      const importPoFileIdRemap = new Map<string, string>();
      const incomingPoFileIds = new Set<string>();

      if (backupHasPOFiles) {
        progress('Đang xác thực & chuẩn bị Tệp gốc PO (PDF/Ảnh)...');
        for (const pf of incomingPOFiles) {
          if (!pf || typeof pf !== 'object' || typeof pf.dataBase64 !== 'string') continue;
          if (pf.id && incomingPoFileIds.has(pf.id)) throw new Error('Bản sao lưu chứa định danh tệp PO trùng nhau.');
          if (pf.id) incomingPoFileIds.add(pf.id);
          const rawBytes = base64ToBytes(pf.dataBase64);
          const rawHash = await sha256HexBytes(rawBytes);
          if (payload.manifest?.binaryCoverage?.poFiles === 'complete' && rawBytes.byteLength !== pf.size) {
            throw new Error('Kích thước tệp PO gốc không khớp manifest.');
          }

          if (typeof pf.hash === 'string' && SHA256_HEX_RE.test(pf.hash)) {
            if (!constantTimeEqual(rawHash.toLowerCase(), pf.hash.toLowerCase())) {
              throw new Error(`Tệp gốc đơn PO "${pf.name || pf.id}" bị hỏng hoặc sai checksum SHA-256.`);
            }
          }

          const batchCanonicalId = importedPoFileHashes.get(rawHash);
          if (batchCanonicalId) {
            if (pf.id && pf.id !== batchCanonicalId) {
              importPoFileIdRemap.set(pf.id, batchCanonicalId);
            }
            result.skipped++;
            continue;
          }

          let targetPoFileId = pf.id || mintId('pofile');
          if (!isReplaceMode) {
            const dup = existingPOFilesList.find((e) => e.id === pf.id || (e.hash && e.hash === rawHash));
            if (dup) {
              if (!(await hasExactStoredBinary(dup, rawHash, rawBytes.byteLength))) {
                targetPoFileId = mintId('pofile');
              } else if (conflictStrategy === 'skip') {
                if (dup.hash && dup.hash === rawHash && pf.id && pf.id !== dup.id) {
                  importPoFileIdRemap.set(pf.id, dup.id);
                }
                importedPoFileHashes.set(rawHash, dup.id);
                result.skipped++;
                continue;
              }
              else if (conflictStrategy === 'overwrite' || (dup.hash && dup.hash === rawHash)) {
                targetPoFileId = dup.id;
              } else {
                targetPoFileId = mintId('pofile');
              }
            }
          } else if (stagedPOFiles.has(targetPoFileId)) {
            targetPoFileId = mintId('pofile');
          }

          if (pf.id && pf.id !== targetPoFileId) {
            importPoFileIdRemap.set(pf.id, targetPoFileId);
          }
          importedPoFileHashes.set(rawHash, targetPoFileId);

          stagedPOFiles.set(targetPoFileId, {
            id: targetPoFileId,
            poId: pf.poId || '',
            name: pf.name || 'po-document.pdf',
            mimeType: pf.mimeType || 'application/pdf',
            size: rawBytes.byteLength,
            blob: bytesToBlob(rawBytes, pf.mimeType || 'application/pdf'),
            hash: rawHash,
            createdAt: pf.createdAt || now,
          });
          result.poFiles = (result.poFiles || 0) + 1;
        }
      }

      // 4g-2. PO Project Folders (STORES.PO_FOLDERS) BEFORE Purchase Orders so folderId remaps cleanly
      const importPoFolderIdRemap = new Map<string, string>();
      if (Array.isArray(payload.poFolders) && payload.poFolders.length > 0) {
        progress('Đang chuẩn bị Thư mục Dự án PO...');
        for (const rawFolder of payload.poFolders) {
          if (!rawFolder || typeof rawFolder !== 'object') continue;
          const folder = rawFolder as Partial<POProjectFolder>;
          const cleanName = typeof folder.name === 'string' ? folder.name.trim() : '';
          if (!cleanName) continue;
          const cleanColor = typeof folder.color === 'string' && folder.color.trim() ? folder.color.trim() : '#0071e3';
          const sortOrder = typeof folder.sortOrder === 'number' && Number.isFinite(folder.sortOrder) ? folder.sortOrder : stagedPOFolders.size + 1;

          if (!isReplaceMode) {
            const dup = existingPOFoldersList.find(
              (e) => e.id === folder.id || norm(e.name) === norm(cleanName)
            );
            if (dup) {
              if (folder.id && folder.id !== dup.id) {
                importPoFolderIdRemap.set(folder.id, dup.id);
              }
              if (conflictStrategy === 'skip') {
                result.skipped++;
                continue;
              }
              if (conflictStrategy === 'overwrite') {
                stagedPOFolders.set(dup.id, {
                  id: dup.id,
                  name: cleanName,
                  color: cleanColor,
                  description: typeof folder.description === 'string' ? folder.description.trim() || undefined : dup.description,
                  pinned: typeof folder.pinned === 'boolean' ? folder.pinned : dup.pinned,
                  sortOrder,
                  createdAt: dup.createdAt || folder.createdAt || now,
                  updatedAt: now,
                });
                result.poFolders = (result.poFolders || 0) + 1;
                continue;
              }
            }
          }

          const nextFolderId = !folder.id || stagedPOFolders.has(folder.id) ? mintId('pofolder') : folder.id;
          if (folder.id && folder.id !== nextFolderId) {
            importPoFolderIdRemap.set(folder.id, nextFolderId);
          }
          stagedPOFolders.set(nextFolderId, {
            id: nextFolderId,
            name: cleanName,
            color: cleanColor,
            description: typeof folder.description === 'string' ? folder.description.trim() || undefined : undefined,
            pinned: Boolean(folder.pinned),
            sortOrder,
            createdAt: folder.createdAt || now,
            updatedAt: isReplaceMode ? (folder.updatedAt || now) : now,
          });
          result.poFolders = (result.poFolders || 0) + 1;
        }
      }

      const resolvePoFolderRef = (incomingFolderId?: string | null, existingLocalFolderId?: string | null): string | null => {
        if (incomingFolderId) {
          const remapped = importPoFolderIdRemap.get(incomingFolderId) || incomingFolderId;
          if (stagedPOFolders.has(remapped)) {
            return remapped;
          }
        }
        if (existingLocalFolderId && stagedPOFolders.has(existingLocalFolderId)) {
          return existingLocalFolderId;
        }
        return null;
      };

      // 4h. Purchase Orders (remapping fileRefId & folderId & preserving local fileRefId for legacy backups without poFiles)
      if (Array.isArray(payload.poOrders) && payload.poOrders.length > 0) {
        progress('Đang chuẩn bị Đơn mua hàng (PO)...');
        const normalizePoNum = (val?: string) =>
          (val || '')
            .trim()
            .replace(/^#?\s*PO\s*[-_.:/\s]+/i, '')
            .replace(/^#?\s*PO(?=[0-9]{3,})/i, '')
            .trim();

        const resolvePoFileRef = (incomingRef?: string, existingLocalRef?: string): string | undefined => {
          if (incomingRef) {
            const remapped = importPoFileIdRemap.get(incomingRef) || incomingRef;
            if (stagedPOFiles.has(remapped)) {
              return remapped;
            }
          }
          // Legacy v1.0-v1.2 backup without poFiles: preserve existing local fileRefId when valid!
          if (!backupHasPOFiles && existingLocalRef && stagedPOFiles.has(existingLocalRef)) {
            return existingLocalRef;
          }
          return undefined;
        };

        for (const rawPo of payload.poOrders) {
          if (!rawPo || typeof rawPo !== 'object') continue;
          const po = rawPo as Partial<PurchaseOrderRecord>;
          if (!po.poNumber || !Array.isArray(po.items)) continue;
          const cleanPoNumber = normalizePoNum(po.poNumber);

          if (!isReplaceMode) {
            const dup = existingPOsList.find(
              (e) => e.id === po.id || (cleanPoNumber && norm(normalizePoNum(e.poNumber)) === norm(cleanPoNumber))
            );
            if (dup) {
              if (conflictStrategy === 'skip') {
                result.skipped++;
                continue;
              }
              if (conflictStrategy === 'overwrite') {
                const resolvedFileRef = resolvePoFileRef(po.fileRefId, dup.fileRefId);
                const resolvedFolderRef = resolvePoFolderRef(po.folderId, dup.folderId);
                stagedPOs.set(dup.id, {
                  ...(po as PurchaseOrderRecord),
                  poNumber: cleanPoNumber,
                  id: dup.id,
                  folderId: resolvedFolderRef,
                  fileRefId: resolvedFileRef,
                  updatedAt: now,
                });
                if (resolvedFileRef) {
                  const pfRec = stagedPOFiles.get(resolvedFileRef);
                  if (pfRec) stagedPOFiles.set(resolvedFileRef, { ...pfRec, poId: dup.id });
                }
                result.poOrders = (result.poOrders || 0) + 1;
                continue;
              }
            }
          }

          const nextPoId = !po.id || stagedPOs.has(po.id) ? mintId('po') : po.id;
          const existingLocalForReplace =
            shouldPreservePoFilesOnReplace
              ? existingPOs.find((e) => e.id === nextPoId)?.fileRefId
              : undefined;
          const resolvedFileRef = resolvePoFileRef(po.fileRefId, existingLocalForReplace);
          const resolvedFolderRef = resolvePoFolderRef(po.folderId, null);
          stagedPOs.set(nextPoId, {
            ...(po as PurchaseOrderRecord),
            poNumber: cleanPoNumber,
            id: nextPoId,
            folderId: resolvedFolderRef,
            fileRefId: resolvedFileRef,
            updatedAt: isReplaceMode ? (po.updatedAt || now) : now,
          });
          if (resolvedFileRef) {
            const pfRec = stagedPOFiles.get(resolvedFileRef);
            if (pfRec) stagedPOFiles.set(resolvedFileRef, { ...pfRec, poId: nextPoId });
          }
          result.poOrders = (result.poOrders || 0) + 1;
        }
      }

      // If restoring a lightweight snapshot in replace mode, prune only unreferenced binaries safely
      if (shouldPreserveAttachmentsOnReplace) {
        const referencedAttIds = new Set<string>();
        for (const n of stagedNotes.values()) {
          for (const ref of extractAttachmentIdsFromNote(n)) referencedAttIds.add(ref);
        }
        for (const attId of Array.from(stagedAttachments.keys())) {
          if (!referencedAttIds.has(attId)) {
            stagedAttachments.delete(attId);
          }
        }
      }

      if (shouldPreservePoFilesOnReplace) {
        const referencedPoFileIds = new Set<string>();
        for (const po of stagedPOs.values()) {
          if (po.fileRefId) referencedPoFileIds.add(po.fileRefId);
        }
        for (const pfId of Array.from(stagedPOFiles.keys())) {
          if (!referencedPoFileIds.has(pfId)) {
            stagedPOFiles.delete(pfId);
          }
        }
      }

      const initialLinkIssues = new Set(collectBackupBinaryLinkIssues(existingNotes, existingAttachments, existingPOs, existingPOFiles)
        .map(issue => issue.domain + ':' + issue.code + ':' + issue.key));
      const stagedLinkIssues = collectBackupBinaryLinkIssues([...stagedNotes.values()], [...stagedAttachments.values()], [...stagedPOs.values()], [...stagedPOFiles.values()]);
      // Imported blobs have already been verified while decoding. Existing
      // local blobs used for omitted/legacy backups must be verified against
      // original-image links before claiming a complete restore.
      const verifiedOriginals = new Map<string, boolean>();
      for (const note of stagedNotes.values()) {
        for (const image of Array.isArray(note.images) ? note.images : []) {
          if (!image?.originalAttachmentId || !image.originalSha256 || !image.originalSize) continue;
          const record = stagedAttachments.get(image.originalAttachmentId);
          if (!record) continue;
          const key = image.originalAttachmentId + ':' + image.originalSha256 + ':' + image.originalSize;
          let valid = verifiedOriginals.get(key);
          if (valid === undefined) {
            valid = await hasExactStoredBinary(record, image.originalSha256, image.originalSize);
            verifiedOriginals.set(key, valid);
          }
          if (!valid && !stagedLinkIssues.some(issue => issue.domain === 'attachments' && issue.key === note.id + ':image:' + image.id)) {
            stagedLinkIssues.push({domain:'attachments', code:'mismatch', key:note.id + ':image:' + image.id});
          }
        }
      }
      const newLinkIssues = stagedLinkIssues.filter(issue => !initialLinkIssues.has(issue.domain + ':' + issue.code + ':' + issue.key));
      const strictLinkIssues = newLinkIssues.filter(issue => payload.manifest?.binaryCoverage?.[issue.domain] === 'complete');
      if (strictLinkIssues.length) throw new Error(binaryLinkError(strictLinkIssues));
      const unavailableIncomingPO = (payload.poOrders ?? []).filter(raw => {
        if (!raw || typeof raw !== 'object') return false;
        const order = raw as Partial<PurchaseOrderRecord>;
        return Boolean(order.fileRefId && !stagedPOFiles.has(importPoFileIdRemap.get(order.fileRefId) || order.fileRefId));
      }).length;
      // Lightweight / legacy backups may intentionally omit binaries. They
      // can still restore metadata, but not claim full binary verification.
      const incompleteBinaryRestore = stagedLinkIssues.length > 0 || unavailableIncomingPO > 0;
      if (incompleteBinaryRestore) {
        result.warnings?.push('Một số ảnh/tệp gốc hoặc chứng từ PO chưa có trong thiết bị. Đã phục hồi dữ liệu có thể đọc; chưa thể xác nhận toàn bộ tệp nhị phân. Hãy dùng bản sao lưu đầy đủ để khôi phục nguồn.');
      }

      // Legacy backups containing `scannedDocs` / `scannedPages` are ignored safely (stores removed in DB v9).

      // Step 5: SINGLE ATOMIC MULTI-STORE INDEXEDDB COMMIT (all 9 stores in 1 transaction!)
      committedStoreData = {
        [STORES.LINKS]: Array.from(stagedLinks.values()),
        [STORES.ACCOUNTS]: Array.from(stagedAccounts.values()),
        [STORES.STORES]: Array.from(stagedStores.values()),
        [STORES.NOTES]: Array.from(stagedNotes.values()),
        [STORES.ACTIVITIES]: Array.from(stagedActivities.values()),
        [STORES.ATTACHMENTS]: Array.from(stagedAttachments.values()),
        [STORES.PURCHASE_ORDERS]: Array.from(stagedPOs.values()),
        [STORES.PO_FILES]: Array.from(stagedPOFiles.values()),
        [STORES.PO_FOLDERS]: Array.from(stagedPOFolders.values()),
      };

      // Preflight against current origin estimates; these may not reflect transient
      // IDB limits, so real quota failures still use terminal transaction recovery.
      progress('Đang kiểm tra dung lượng khả dụng trước khi ghi...');
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        let estimate: StorageEstimate | undefined;
        try {
          estimate = await navigator.storage.estimate();
        } catch (err) {
          logRecoveredError('backupService', err);
        }
        const required = estimateAtomicStoreWriteBytes(committedStoreData, preStores);
        if (typeof estimate?.quota === 'number' && estimate.quota > 0 && typeof estimate.usage === 'number') {
          const available = Math.max(0, estimate.quota - estimate.usage);
          if (required > available) {
            throw new StorageQuotaError(
              `Dung lượng trống ước tính không đủ (cần khoảng ${(required / 1048576).toFixed(1)} MB, còn ${(available / 1048576).toFixed(1)} MB). Hãy giải phóng dung lượng rồi thử lại.`
            );
          }
        }
      }
      progress('Đang ghi nguyên tử các thay đổi vào cơ sở dữ liệu...');
      // A clean restore's promised exact snapshot and binary reference
      // graph depend on *all* original records, including new records created
      // while staging. Merge/overwrite preserve unrelated metadata edits but
      // must not consume stale binary/folder identities validated earlier.
      await idbReplaceAllStoresAtomic(committedStoreData, preStores,
        isReplaceMode ? ALL_STORE_NAMES : [STORES.ATTACHMENTS, STORES.PO_FILES, STORES.PO_FOLDERS]);
      idbCommitted = true;

      // Step 6: Restore Company Profile (logo PNG + enterprise details)
      if (payload.companyProfile && typeof payload.companyProfile === 'object') {
        const incomingCompany = sanitizeCompanyProfile(payload.companyProfile);
        if (hasCompanyProfile(incomingCompany)) {
          const existingCompany = getCompanyProfile();
          if (conflictStrategy === 'overwrite' || isReplaceMode || !hasCompanyProfile(existingCompany)) {
            progress('Đang khôi phục thông tin doanh nghiệp...');
            saveCompanyProfile(incomingCompany, { triggerSync: false });
            result.companyProfileRestored = true;
          }
        }
      }

      // Step 7: Restore Custom Note & To-do Templates (BKP-04)
      if (Array.isArray(payload.customNoteTemplates) && payload.customNoteTemplates.length > 0) {
        const sanitizedIncoming: QuickNoteTemplate[] = sanitizeCustomNoteTemplates(
          payload.customNoteTemplates
        ).map((tpl) => ({
          ...tpl,
          contentHtml: tpl.noteType === 'checklist' ? '' : sanitizeNoteHTML(tpl.contentHtml || ''),
        }));
        if (sanitizedIncoming.length > 0) {
          const existingTpls = isReplaceMode ? [] : loadCustomNoteTemplates();
          const byId = new Map(existingTpls.map((t) => [t.id, t]));
          let restoredTemplatesCount = 0;

          for (const tpl of sanitizedIncoming) {
            if (byId.has(tpl.id)) {
              if (conflictStrategy === 'skip') {
                result.skipped++;
                continue;
              }
              if (conflictStrategy === 'overwrite' || isReplaceMode) {
                byId.set(tpl.id, tpl);
                restoredTemplatesCount++;
                continue;
              }
              const freshId = `custom-tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
              byId.set(freshId, { ...tpl, id: freshId });
              restoredTemplatesCount++;
            } else {
              byId.set(tpl.id, tpl);
              restoredTemplatesCount++;
            }
          }

          replaceCustomNoteTemplates(Array.from(byId.values()), { triggerSync: false });
          result.customTemplates = restoredTemplatesCount;
        }
      } else if (isReplaceMode && Array.isArray(payload.customNoteTemplates)) {
        replaceCustomNoteTemplates([], { triggerSync: false });
      }

      // Step 8: Restore PO Reminder Settings & refresh usePOStore in-memory state (BKP-07)
      if (restoreSettings && payload.poReminderSettings) {
        const cleanPoSettings = sanitizePOReminderSettings(payload.poReminderSettings);
        if (cleanPoSettings && typeof localStorage !== 'undefined') {
          const existingRaw = isReplaceMode ? null : localStorage.getItem(LIVE_KEYS.PO_REMINDER_SETTINGS);
          const existingObj = existingRaw ? safeJsonParse<Record<string, unknown>>(existingRaw) : {};
          localStorage.setItem(
            LIVE_KEYS.PO_REMINDER_SETTINGS,
            JSON.stringify({
              ...(existingObj && typeof existingObj === 'object' ? existingObj : {}),
              ...cleanPoSettings,
            })
          );
        }
      }

      // Step 9: Restore UI Settings & Preferences (exact canonical keys + atomic Zustand hydration - BKP-04 / BKP-07)
      let restoredSidebarCollapsed: boolean | undefined;
      let restoredTodayStripCollapsed: boolean | undefined;
      if (restoreSettings && payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)) {
        const rawSettings = payload.settings as Record<string, unknown>;
        const uiPatch: Partial<{
          theme: Theme;
          lowPowerMode: boolean;
          lowPowerModeUserSet: boolean;
          exportExcelIncludePasswords: boolean;
        }> = {};

        if (typeof rawSettings.theme === 'string' && ALLOWED_THEMES.has(rawSettings.theme as Theme)) {
          uiPatch.theme = rawSettings.theme as Theme;
        }
        if (typeof rawSettings.lowPowerMode === 'boolean') {
          uiPatch.lowPowerMode = rawSettings.lowPowerMode;
        }
        if (typeof rawSettings.lowPowerModeUserSet === 'boolean') {
          uiPatch.lowPowerModeUserSet = rawSettings.lowPowerModeUserSet;
        }
        if (typeof rawSettings.exportExcelIncludePasswords === 'boolean') {
          uiPatch.exportExcelIncludePasswords = rawSettings.exportExcelIncludePasswords;
        }

        if (typeof localStorage !== 'undefined') {
          if (typeof rawSettings.sidebarCollapsed === 'boolean') {
            restoredSidebarCollapsed = rawSettings.sidebarCollapsed;
            localStorage.setItem(LIVE_KEYS.SIDEBAR_COLLAPSED, String(rawSettings.sidebarCollapsed));
          }
          if (typeof rawSettings.todayStripCollapsed === 'boolean') {
            restoredTodayStripCollapsed = rawSettings.todayStripCollapsed;
            localStorage.setItem(LIVE_KEYS.TODAY_STRIP_COLLAPSED, String(rawSettings.todayStripCollapsed));
          }
          if (typeof rawSettings.preferredEmail === 'string' && rawSettings.preferredEmail.trim().length <= 254) {
            const cleanEmail = rawSettings.preferredEmail.trim();
            if (cleanEmail) {
              // Seal reminder email into the canonical vault-managed key (never plaintext!)
              await setCachedLocalSecret(LIVE_KEYS.PREFERRED_EMAIL, cleanEmail);
            }
          }
          if (
            typeof rawSettings.preferredEmailProvider === 'string' &&
            ALLOWED_EMAIL_PROVIDERS.has(rawSettings.preferredEmailProvider as EmailProviderType)
          ) {
            localStorage.setItem(LIVE_KEYS.PREFERRED_EMAIL_PROVIDER, rawSettings.preferredEmailProvider);
          }
          if (
            typeof rawSettings.preferredAiModel === 'string' &&
            /^[a-z0-9._-]{2,80}$/i.test(rawSettings.preferredAiModel.trim())
          ) {
            localStorage.setItem(LIVE_KEYS.PREFERRED_AI_MODEL, rawSettings.preferredAiModel.trim());
          }
          if (typeof rawSettings.analyticsOptOut === 'boolean') {
            if (rawSettings.analyticsOptOut) localStorage.setItem(LIVE_KEYS.ANALYTICS_OPT_OUT, '1');
            else localStorage.removeItem(LIVE_KEYS.ANALYTICS_OPT_OUT);
          }
          if (Array.isArray(rawSettings.spotlightRecent)) {
            const cleanRecent = rawSettings.spotlightRecent
              .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
              .map((item) => item.trim().slice(0, 120))
              .slice(0, 20);
            if (cleanRecent.length > 0) {
              localStorage.setItem(LIVE_KEYS.SPOTLIGHT_RECENT, JSON.stringify(cleanRecent));
            }
          }
          if (Array.isArray(rawSettings.hiddenZaloPhones)) {
            const incomingHidden = rawSettings.hiddenZaloPhones
              .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
              .map((item) => item.trim().slice(0, 32));
            const existingHidden: string[] = (() => {
              if (isReplaceMode) return [];
              const rawExisting = localStorage.getItem(LIVE_KEYS.HIDDEN_ZALO_PHONES);
              const parsedExisting = rawExisting ? safeJsonParse<unknown>(rawExisting) : null;
              return Array.isArray(parsedExisting)
                ? parsedExisting.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
                : [];
            })();
            const mergedHidden = Array.from(new Set([...existingHidden, ...incomingHidden])).slice(0, 200);
            if (mergedHidden.length > 0) {
              localStorage.setItem(LIVE_KEYS.HIDDEN_ZALO_PHONES, JSON.stringify(mergedHidden));
            } else if (isReplaceMode) {
              localStorage.removeItem(LIVE_KEYS.HIDDEN_ZALO_PHONES);
            }
          }
        }

        // Hydrate Zustand useUiStore directly via setState() so persist middleware writes ONE consistent state
        if (Object.keys(uiPatch).length > 0) {
          useUiStore.setState(uiPatch);
        }
      }

      // Step 10: Restore encrypted API Keys, SMTP & reminder email (re-sealed with local device AES-GCM-256 vault)
      if (restoreSecrets && payload.secrets) {
        progress('Đang khôi phục API Key & cấu hình SMTP...');
        result.secretsRestored = await restoreBackupSecrets(payload.secrets, conflictStrategy);
      }

      // Step 11: Sync notes encrypted cache, hydrate Zustand stores & broadcast cross-tab refresh (BKP-07)
      try {
        const allNotesFromIdb = await idbGetAll<QuickNoteItem>(STORES.NOTES);
        noteService.saveLocalStorageNotesDirect(allNotesFromIdb);
        usePOStore.setState({ reminderSettings: getPOReminderSettings() });
        await Promise.all([
          useNoteStore.getState().loadNotes({ refresh: true }),
          usePOStore.getState().loadOrders({ silent: true, refresh: true }),
        ]);
      } catch (err) {
        console.warn('Store reload error after backup import:', err);
      }

      dispatchPostHydrationEvents({
        sidebarCollapsed: restoredSidebarCollapsed,
        todayStripCollapsed: restoredTodayStripCollapsed,
        secretsRestored: result.secretsRestored,
      });
      notifyCrossTabStorageChange(['all']);

      result.verified = !incompleteBinaryRestore;
      result.recoveryStatus = undefined;
      result.success =
        result.errors.length === 0 ||
        result.links +
          result.accounts +
          result.stores +
          result.notes +
          result.todos +
          result.attachments +
          (result.poOrders || 0) +
          (result.poFiles || 0) +
          (result.customTemplates || 0) >
          0 ||
        Boolean(result.companyProfileRestored);

      return result;
    } catch (writeErr: any) {
      // IDB rolls back all changes itself when the first transaction aborts.
      // Only a terminal committed transaction requires a second write to restore old state.
      if (idbCommitted || writeErr instanceof AtomicStoreCommitError) {
        progress('Phát hiện lỗi sau khi ghi dữ liệu - đang khôi phục trạng thái trước khi nhập...');
        try {
          await restoreWorkspaceSnapshot(rollbackSnapshot, committedStoreData);
          result.recoveryStatus = 'restored';
        } catch (rollbackErr: any) {
          console.error('Rollback failed after import error:', rollbackErr);
          result.recoveryStatus = 'failed';
          result.errors.push(`Lỗi hoàn tác dữ liệu: ${rollbackErr?.message || String(rollbackErr)}`);
        }
      } else {
        result.recoveryStatus = 'unchanged';
      }

      result.links = 0;
      result.accounts = 0;
      result.stores = 0;
      result.notes = 0;
      result.todos = 0;
      result.attachments = 0;
      result.poOrders = 0;
      result.poFiles = 0;
      result.poFolders = 0;
      result.customTemplates = 0;
      result.companyProfileRestored = false;
      result.secretsRestored = false;
      result.skipped = 0;
      result.verified = false;
      result.success = false;

      const isQuota = isQuotaExceededError(writeErr);
      const recoveryMessage = result.recoveryStatus === 'restored'
        ? 'Giao dịch phục hồi dữ liệu cũ đã hoàn tất.'
        : result.recoveryStatus === 'failed'
          ? 'KHÔNG thể xác nhận dữ liệu cũ đã được hoàn tác đầy đủ. Không xóa dữ liệu hoặc thử nhập lại; hãy kiểm tra bản sao lưu và trạng thái dữ liệu trước.'
          : 'Dữ liệu nhập chưa được ghi thành công vào kho dữ liệu chính.';
      const failureMessage = isQuota
        ? writeErr instanceof StorageQuotaError
          ? writeErr.message
          : 'Không đủ dung lượng lưu trữ (QuotaExceededError).'
        : `Lỗi trong quá trình nhập (${writeErr?.message || 'không xác định'}).`;
      result.errors.unshift(`${failureMessage} ${recoveryMessage}`);
      return result;
    }
  });
}

// ---------------------------------------------------------------------------
// AUTO-SNAPSHOT PAYLOAD GENERATION & RESTORE
// ---------------------------------------------------------------------------
async function generateBackupPayload(
  options: { includeAttachments?: boolean; includePOFiles?: boolean } = {}
): Promise<{ payloadStr: string; checksum: string; itemCounts: FMBackupFile['header']['totalItems'] }> {
  const includeAttachments = options.includeAttachments !== false;
  const includePOFiles = options.includePOFiles !== false;

  const { payloadStr, itemCounts } = await buildBackupPayloadInternal({
    includeActivities: true,
    includeAccountPasswords: true,
    includeSecrets: false,
    includeAttachments,
    includePOFiles,
    allowUnencryptedSecrets: true,
  });

  const checksum = await sha256Hex(payloadStr);
  return { payloadStr, checksum, itemCounts };
}

/**
 * Restore an encrypted in-browser auto-snapshot through the verified, sanitized,
 * atomic rollback-protected import pipeline.
 * Supports on-demand decryption via `snapshot.id` when listed metadata-only (PERF-05).
 */
async function restoreFromAutoSnapshot(
  snapshot: { id?: string; payload?: string; checksum: string; createdAt: string; counts?: Record<string, number> },
  options: Pick<BackupImportOptions, 'conflictStrategy' | 'restoreSettings'> = {
    conflictStrategy: 'replace',
    restoreSettings: true,
  },
  onProgress?: (msg: string) => void
): Promise<BackupImportResult> {
  let effectivePayload = snapshot.payload || '';
  if (!effectivePayload && snapshot.id) {
    const loaded = await readAutoSnapshotById(snapshot.id);
    if (!loaded || !loaded.payload) {
      return {
        success: false,
        links: 0,
        accounts: 0,
        stores: 0,
        notes: 0,
        todos: 0,
        attachments: 0,
        poOrders: 0,
        poFiles: 0,
        skipped: 0,
        errors: ['Không thể giải mã bản chụp tự động (kho bảo mật đang khóa hoặc bản chụp không tồn tại).'],
      };
    }
    effectivePayload = loaded.payload;
  }

  const computedChecksum = await sha256Hex(effectivePayload);
  if (!constantTimeEqual(computedChecksum.toLowerCase(), String(snapshot.checksum || '').toLowerCase())) {
    return {
      success: false,
      links: 0,
      accounts: 0,
      stores: 0,
      notes: 0,
      todos: 0,
      attachments: 0,
      poOrders: 0,
      poFiles: 0,
      skipped: 0,
      errors: ['Checksum của bản chụp tự động không khớp - khôi phục bị hủy để bảo vệ dữ liệu.'],
    };
  }

  const totalItems: FMBackupFile['header']['totalItems'] = {
    links: Number(snapshot.counts?.links ?? 0),
    accounts: Number(snapshot.counts?.accounts ?? 0),
    stores: Number(snapshot.counts?.stores ?? 0),
    notes: Number(snapshot.counts?.notes ?? 0),
    todos: Number(snapshot.counts?.todos ?? 0),
    attachments: Number(snapshot.counts?.attachments ?? 0),
    poOrders: Number(snapshot.counts?.poOrders ?? 0),
    poFiles: Number(snapshot.counts?.poFiles ?? 0),
    customTemplates: Number(snapshot.counts?.customTemplates ?? 0),
  };

  const exportedAt = snapshot.createdAt || new Date().toISOString();
  const baseHeader: Omit<FMBackupFile['header'], 'headerChecksum'> = {
    version: FM_BACKUP_VERSION,
    appName: BUYO_BACKUP_APP_NAME,
    exportedAt,
    checksum: snapshot.checksum,
    encrypted: false,
    totalItems,
  };
  const headerChecksum = await computeHeaderChecksum(baseHeader);

  const syntheticFile: FMBackupFile = {
    header: {
      ...baseHeader,
      headerChecksum,
    },
    payload: effectivePayload,
  };

  return importFullBackup(
    syntheticFile,
    {
      ...options,
      preserveReferencedBinariesOnReplace: true,
    },
    onProgress
  );
}

// ---------------------------------------------------------------------------
// PUBLIC API (100% Local-First Export/Import)
// ---------------------------------------------------------------------------
export const backupService = {
  exportFullBackup,
  buildVerifiedBackupEnvelope,
  importFullBackup,
  validateBackupFile,
  sanitizeNoteHTML,
  generateBackupPayload,
  restoreFromAutoSnapshot,
  buildBackupManifest,
  computeHeaderChecksum,
};

// Register payload provider for AutoBackupManager (eliminates circular dynamic import warning)
registerSnapshotPayloadProvider(generateBackupPayload);
