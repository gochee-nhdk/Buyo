
export interface LinkItem {
  id: string;
  stt?: number | null;
  hangMuc: string;
  link: string;
  note?: string;
  category?: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AccountItem {
  id: string;
  stt?: number | null;
  software: string;
  username: string;
  password?: string;
  link?: string;
  note?: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoreItem {
  id: string;
  stt?: number | null;
  storeCode: string;
  address: string;
  googleMaps?: string;
  type?: string;
  favorite?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityLogItem {
  id: string;
  timestamp: string;
  action: 'create' | 'update' | 'delete' | 'import' | 'export';
  dataset: 'LINK' | 'ACCOUNT' | 'STORE' | 'ALL';
  recordId: string;
  details: string; // Strictly NO credentials/passwords here!
}

export type DuplicateStrategy = 'skip' | 'update' | 'duplicate';

export type ExcelTargetDataset = 'LINK' | 'ACCOUNT' | 'STORE' | 'NOTE' | 'TODO' | 'IGNORE';

export interface SheetPreview {
  sheetName: string;
  targetDataset: ExcelTargetDataset;
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  rows: any[];
  errors: string[];
}

export interface ImportPreviewResult {
  fileName: string;
  fileSize: number;
  sheets: SheetPreview[];
}

export interface WorkspaceSummary {
  totalLinks: number;
  totalAccounts: number;
  totalStores: number;
  totalNotes?: number;
  totalTodos?: number;
  favoriteLinks: LinkItem[];
  recentStores: StoreItem[];
  recentActivities: ActivityLogItem[];
}

export type QuickNoteColor = 'none' | 'amber' | 'blue' | 'emerald' | 'purple' | 'rose';

export const VALID_NOTE_COLORS: ReadonlySet<QuickNoteColor> = new Set<QuickNoteColor>([
  'none',
  'amber',
  'blue',
  'emerald',
  'purple',
  'rose',
]);

export function resolveNoteColor(value: unknown, fallback: QuickNoteColor = 'amber'): QuickNoteColor {
  if (typeof value === 'string' && VALID_NOTE_COLORS.has(value as QuickNoteColor)) {
    return value as QuickNoteColor;
  }
  return fallback;
}

export type QuickNoteBackgroundStyle =
  | 'plain'
  | 'dot-grid'
  | 'ruled'
  | 'graph'
  | 'linen'
  | 'aurora'
  | 'editorial'
  | 'botanical';

export const VALID_NOTE_BACKGROUND_STYLES: ReadonlySet<QuickNoteBackgroundStyle> =
  new Set<QuickNoteBackgroundStyle>([
    'plain',
    'dot-grid',
    'ruled',
    'graph',
    'linen',
    'aurora',
    'editorial',
    'botanical',
  ]);

export function resolveNoteBackgroundStyle(value: unknown): QuickNoteBackgroundStyle {
  if (typeof value === 'string' && VALID_NOTE_BACKGROUND_STYLES.has(value as QuickNoteBackgroundStyle)) {
    return value as QuickNoteBackgroundStyle;
  }
  return 'plain';
}

export interface TaskReminder {
  id: string; // unique task identifier (e.g. task-0, or hash)
  taskText: string;
  reminderAt: string; // ISO datetime string
  reminderCompleted?: boolean;
}

export type EmailProviderType = 'gmail' | 'outlook' | 'mailto';

export interface NoteImageAttachment {
  id: string;
  url: string; // Lightweight persisted HD preview as Base64 data URL
  originalAttachmentId?: string; // Exact immutable Blob in the attachment store, absent for byte-identical previews/legacy notes
  originalSize?: number; // Original byte count; never used to guess another attachment ID
  originalSha256?: string; // Integrity binding across backup dedup/remapping
  name?: string;
  size?: number; // Size in bytes
  createdAt: string;
}

export interface QuickNoteItem {
  id: string;
  title: string;
  content: string;
  checklistContent?: string;
  noteType?: 'note' | 'checklist';
  pinned?: boolean;
  color?: QuickNoteColor;
  backgroundStyle?: QuickNoteBackgroundStyle;
  tags?: string[];
  images?: NoteImageAttachment[];
  reminderAt?: string | null;
  reminderEmail?: string | null;
  reminderNotifyDesktop?: boolean;
  reminderNotifyEmail?: boolean;
  reminderCompleted?: boolean;
  taskReminders?: TaskReminder[];
  emailProvider?: EmailProviderType;
  isLocked?: boolean;
  password?: string;
  createdAt: string;
  updatedAt: string;
}


/** Optional Enterprise / Company Profile for custom Excel export branding & backups */
export interface CompanyProfile {
  logoDataUrl?: string;    // Crisp PNG data URL (<= 256x256)
  companyName?: string;    // Tên công ty
  taxCode?: string;        // Mã số thuế
  taxAddress?: string;     // Địa chỉ thuế
  representative?: string; // Người đại diện
  phone?: string;          // Số điện thoại
  updatedAt?: string;
}

// ==================== BACKUP SYSTEM (.buyobackup / legacy .fmbackup) ====================

export const BUYO_BACKUP_APP_NAME = 'BUYO' as const;
export const FM_BACKUP_APP_NAME = 'FM_WORKSPACE' as const;
export const ACCEPTED_BACKUP_APP_NAMES = new Set<string>([
  BUYO_BACKUP_APP_NAME,
  FM_BACKUP_APP_NAME,
]);
export const FM_BACKUP_VERSION = '1.3' as const;

/** Serialized representation of a binary attachment (Blob -> base64) */
export interface SerializedAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataBase64: string; // Blob converted to base64
  hash?: string;      // SHA-256 checksum of raw binary bytes (dedup + integrity)
  createdAt: string;
}

/** Serialized representation of an original Purchase Order PDF/image file (Blob -> base64) */
export interface SerializedPOFile {
  id: string;
  poId: string;
  name: string;
  mimeType: string;
  size: number;
  dataBase64: string;
  hash: string;       // SHA-256 checksum of raw binary bytes
  createdAt: string;
}

/** Portable custom note/checklist template persisted in localStorage */
export interface SerializedCustomNoteTemplate {
  id: string;
  name: string;
  subtitle: string;
  icon: string;
  color: QuickNoteColor;
  noteType: 'note' | 'checklist';
  isChecklist?: boolean;
  isCustom?: boolean;
  title: string;
  contentHtml: string;
  checklistContent?: string;
}

/** Granular, human-auditable summary of every backed-up domain */
export interface FMBackupManifest {
  schemaVersion: string;
  generatedAt: string;
  noteFormattingPreserved: true;
  binaryHashMode?: 'raw-bytes';
  /** New exporters explicitly distinguish complete binaries from metadata-only snapshots. */
  binaryCoverage?: { attachments: 'complete' | 'omitted'; poFiles: 'complete' | 'omitted' };
  links: { total: number; favorites: number; categories: string[] };
  accounts: { total: number; favorites: number; withPasswords: number };
  stores: { total: number; favorites: number };
  notes: {
    total: number;
    pinned: number;
    locked: number;
    withRichFormatting: number;
    withImages: number;
    withReminders: number;
    totalTags: number;
  };
  todos: {
    total: number;
    completedTasks: number;
    pendingTasks: number;
    withReminders: number;
  };
  attachments: { total: number; totalBytes: number };
  poOrders?: { total: number; received: number; active: number };
  poFiles?: { total: number; totalBytes: number };
  poFolders?: { total: number };
  customTemplates?: { total: number };
  hasCompanyProfile?: boolean;
  activities: { total: number };
  settingsKeys: string[];
}

/** Backup file payload (all user data) */
export interface FMBackupPayload {
  links: LinkItem[];
  accounts: AccountItem[];
  stores: StoreItem[];
  notes: QuickNoteItem[]; // Full rich HTML formatting + checklistContent + images[] + taskReminders
  attachments: SerializedAttachment[];
  activities: ActivityLogItem[];
  poOrders?: unknown[];     // Purchase Orders (structured Buyo PO records)
  poFiles?: SerializedPOFile[]; // Original PO PDF/image binaries from STORES.PO_FILES
  scannedDocs?: unknown[];  // legacy backward compatibility (removed)
  scannedPages?: unknown[]; // legacy backward compatibility (removed)
  poReminderSettings?: Record<string, unknown>; // PO delivery reminder schedule & preferences
  companyProfile?: CompanyProfile | null;       // Optional Enterprise Profile (incl. logo PNG)
  customNoteTemplates?: SerializedCustomNoteTemplate[]; // User-created Quick Note & To-do templates
  poFolders?: unknown[];   // legacy v1.1 backward compatibility
  suppliers?: unknown[];   // legacy backward compatibility (removed)
  issues?: unknown[];      // legacy backward compatibility (removed)
  settings: {
    theme: string;
    lowPowerMode?: boolean;
    lowPowerModeUserSet?: boolean;
    exportExcelIncludePasswords?: boolean;
    sidebarCollapsed?: boolean;
    todayStripCollapsed?: boolean;
    preferredEmail?: string;
    preferredEmailProvider?: EmailProviderType;
    preferredAiModel?: string;
    analyticsOptOut?: boolean;
    hiddenZaloPhones?: string[];
    [key: string]: unknown;
  };
  /** Portable unsealed API Key & SMTP vault snapshot - ONLY written inside AES-GCM-256 encrypted backups */
  secrets?: FMBackupSecrets;
  manifest?: FMBackupManifest;
}

/** Optional encrypted-only secret payload for cross-device / domain migration */
export interface FMBackupSecrets {
  geminiApiKeysPool?: string;
  geminiApiKey?: string;
  smtpConfig?: string;
  preferredReminderEmail?: string;
}

/** Top-level .buyobackup (and legacy .fmbackup) file structure */
export interface FMBackupFile {
  header: {
    version: typeof FM_BACKUP_VERSION | '1.2' | '1.1' | '1.0';
    appName: typeof BUYO_BACKUP_APP_NAME | typeof FM_BACKUP_APP_NAME;
    exportedAt: string; // ISO timestamp
    checksum: string;   // SHA-256 hex of serialized payload string
    headerChecksum?: string; // v1.3: SHA-256 hex authenticating header fields + payload checksum
    encrypted: boolean;
    totalItems: {
      links: number;
      accounts: number;
      stores: number;
      notes: number;
      todos?: number;
      attachments: number;
      poOrders?: number;
      poFiles?: number;
      customTemplates?: number;
      poFolders?: number;
    };
  };
  payload: string; // JSON string of FMBackupPayload
}

/** Options for export */
export interface BackupExportOptions {
  includeActivities?: boolean;       // default: true
  includeAccountPasswords?: boolean; // default: true (requires passphrase when true)
  includeSecrets?: boolean;          // default: false (API Key & SMTP; requires passphrase when true)
  includeAttachments?: boolean;      // default: true
  includePOFiles?: boolean;          // default: true
  passphrase?: string;               // Required when includeAccountPasswords or includeSecrets is true
}

/** Options for import */
export interface BackupImportOptions {
  conflictStrategy: 'skip' | 'overwrite' | 'merge' | 'replace';
  restoreSettings?: boolean;   // default: false (safer)
  restoreSecrets?: boolean;    // default: false; only restore encrypted API/SMTP credentials when explicitly chosen
  passphrase?: string;         // Required if backup was encrypted
}

/** Result summary of an import operation */
export interface BackupImportResult {
  success: boolean;
  links: number;
  accounts: number;
  stores: number;
  notes: number;
  todos: number;
  attachments: number;
  poOrders?: number;
  poFiles?: number;
  customTemplates?: number;
  poFolders?: number;
  companyProfileRestored?: boolean;
  secretsRestored?: boolean;
  verified?: boolean;
  /** Whether the encrypted import can be retried with another passphrase. */
  passphraseRetry?: 'required' | 'authentication_failed';
  preRestoreSnapshotId?: string;
  /** Recovery outcome on failed import; absent on a successful import. */
  recoveryStatus?: 'unchanged' | 'restored' | 'failed';
  warnings?: string[];
  skipped: number;
  errors: string[];
}
