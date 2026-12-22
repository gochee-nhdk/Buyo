import { recordBackupTimestamp } from './backupHealth';
import { saveOrDownloadFile } from '../lib/platform';
/**
 * Buyo - Full Backup & Restore Service
 * Format: .buyobackup (and backward-compatible legacy .fmbackup; JSON with SHA-256 checksum)
 *
 * Covers ALL data: Links, Accounts, Stores, Notes (images + HTML),
 * Attachments (Blob → base64), Activities, System Settings.
 *
 * Security:
 * - SHA-256 checksum prevents tampered/corrupted imports
 * - HTML sanitizer strips <script>, on*, javascript:, data: URIs from Notes
 * - Max 50MB file size guard
 * - Magic byte verification (must start with valid JSON)
 * - No passwords are ever logged to console or activity records
 */

import { STORES, idbGetAll, idbPut, idbBulkPut, idbClear } from './storage/indexedDb';
import { noteService } from './noteService';
import { registerSnapshotPayloadProvider } from './autoBackupManager';
import { cryptoService } from './cryptoService';
import {
  sealSecret,
  unsealSecret,
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
} from './localSecretVault';
import { sanitizeUrl } from '@/lib/utils';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { useUiStore, type Theme } from '@/stores/ui-store';
import type { PurchaseOrderRecord } from '@/types/po';
import DOMPurify from 'dompurify';
import {
  COMPANY_PROFILE_STORAGE_KEY,
  getCompanyProfile,
  hasCompanyProfile,
  sanitizeCompanyProfile,
  saveCompanyProfile,
} from './companyProfileService';
import {
  LinkItem,
  AccountItem,
  StoreItem,
  ActivityLogItem,
  QuickNoteItem,
  CompanyProfile,
  SerializedAttachment,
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
} from '@/types/workspace';
import type { StoredAttachment } from './attachmentService';

// ──────────────────────────────────────────────
// CONSTANTS
// ──────────────────────────────────────────────
const MAX_IMPORT_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_JSON_DEPTH = 20;
export const BACKUP_FILE_EXT = '.buyobackup';
export const LEGACY_BACKUP_FILE_EXT = '.fmbackup';
const BACKUP_MIME = 'application/json';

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
const RICH_NOTE_FORMAT_RE = /<(?:h[1-6]|b|strong|i|em|u|s|strike|del|ins|sub|sup|mark|font|ul|ol|li|blockquote|table|code|pre|hr|img|a|details)\b|\bstyle\s*=/i;

/**
 * Rewrite all `data-file-id="..."` (and single-quoted) references inside note HTML
 * according to an `oldId -> newId` remap table so attachments never break after dedup or merge.
 */
export function rewriteAttachmentIdsInHtml(html: string, idMap: Map<string, string>): string {
  if (!html || typeof html !== 'string' || idMap.size === 0) return html;
  return html.replace(/\bdata-file-id=(["'])([^"']+)\1/gi, (match, quote: string, oldId: string) => {
    const nextId = idMap.get(oldId);
    return nextId ? `data-file-id=${quote}${nextId}${quote}` : match;
  });
}

/**
 * Rewrite `data-file-id` references in note HTML and matching image IDs across a list of notes.
 */
export function rewriteNotesAttachmentIds(notes: QuickNoteItem[], idMap: Map<string, string>): QuickNoteItem[] {
  if (idMap.size === 0) return notes;
  return notes.map((note) => {
    const nextContent = rewriteAttachmentIdsInHtml(note.content, idMap);
    let imagesChanged = false;
    const nextImages = Array.isArray(note.images)
      ? note.images.map((img) => {
          const remapped = img?.id ? idMap.get(img.id) : undefined;
          if (remapped && remapped !== img.id) {
            imagesChanged = true;
            return { ...img, id: remapped };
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

const SENSITIVE_SETTINGS_KEY_RE = /api.?key|secret|password|smtp|token|pin|recovery|vault/i;

export function collectExportSettings(): FMBackupPayload['settings'] {
  let theme: string = 'system';
  const extraSettings: Record<string, unknown> = {};

  try {
    const liveTheme = useUiStore.getState()?.theme;
    if (typeof liveTheme === 'string' && ALLOWED_THEMES.has(liveTheme as Theme)) {
      theme = liveTheme;
    }
  } catch {}

  try {
    if (typeof localStorage !== 'undefined') {
      const uiPref = localStorage.getItem('fm-ui-preferences');
      if (uiPref) {
        const parsed = safeJsonParse<any>(uiPref);
        if (parsed?.state && typeof parsed.state === 'object' && !Array.isArray(parsed.state)) {
          for (const [k, v] of Object.entries(parsed.state)) {
            if (!DANGEROUS_PROTO_KEYS.has(k) && !SENSITIVE_SETTINGS_KEY_RE.test(k) && v !== undefined) {
              extraSettings[k] = v;
            }
          }
          if (typeof parsed.state.theme === 'string' && ALLOWED_THEMES.has(parsed.state.theme as Theme)) {
            theme = parsed.state.theme;
          }
        }
      }

      const sidebarCollapsed = localStorage.getItem('fm_sidebar_collapsed');
      if (sidebarCollapsed === 'true' || sidebarCollapsed === 'false') {
        extraSettings.sidebarCollapsed = sidebarCollapsed === 'true';
      }

      const preferredEmail = localStorage.getItem('fm_preferred_email')?.trim();
      if (preferredEmail && preferredEmail.length <= 254) {
        extraSettings.preferredEmail = preferredEmail;
      }

      const preferredProvider = localStorage.getItem('fm_preferred_email_provider')?.trim();
      if (preferredProvider && ALLOWED_EMAIL_PROVIDERS.has(preferredProvider as EmailProviderType)) {
        extraSettings.preferredEmailProvider = preferredProvider as EmailProviderType;
      }

      const preferredAiModel = localStorage.getItem('gemini_preferred_model')?.trim();
      if (preferredAiModel && /^[a-z0-9._-]{2,80}$/i.test(preferredAiModel)) {
        extraSettings.preferredAiModel = preferredAiModel;
      }

      const analyticsOptOut = localStorage.getItem('fm_analytics_opt_out');
      if (analyticsOptOut === '1' || analyticsOptOut === 'true') {
        extraSettings.analyticsOptOut = true;
      }
    }
  } catch {}

  return { ...extraSettings, theme };
}

const PO_REMINDER_SETTINGS_STORAGE_KEY = 'fm_po_reminder_settings_v1';

function collectPOReminderSettingsForBackup(): Record<string, unknown> | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const raw = localStorage.getItem(PO_REMINDER_SETTINGS_STORAGE_KEY);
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
  companyProfile?: CompanyProfile | null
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
    hasCompanyProfile: hasCompanyProfile(companyProfile),
    activities: { total: activities.length },
    settingsKeys: Object.keys(settings).sort(),
  };
}

/**
 * Enforce commercial backup security policy for Account passwords:
 * - When `includeAccountPasswords` is true (default), a non-empty passphrase is REQUIRED
 *   so plaintext passwords are NEVER written to an unencrypted .fmbackup file.
 * - When encrypted, passwords are unsealed from the local device vault so the AES-GCM-256
 *   encrypted backup remains portable across devices.
 * - When `includeAccountPasswords` is false, all account password fields are stripped.
 */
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

/**
 * Collect portable unsealed API Keys & SMTP configuration for encrypted .buyobackup exports.
 * Strictly requires a non-empty AES-GCM-256 passphrase so secrets are NEVER written in plaintext.
 */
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

  const [geminiApiKeysPool, geminiApiKey, smtpConfig] = await Promise.all([
    readUnsealedLocalSecret(SECRET_BACKUP_KEYS.geminiApiKeysPool),
    readUnsealedLocalSecret(SECRET_BACKUP_KEYS.geminiApiKey),
    readUnsealedLocalSecret(SECRET_BACKUP_KEYS.smtpConfig),
  ]);

  const secrets: FMBackupSecrets = {};
  if (geminiApiKeysPool) secrets.geminiApiKeysPool = geminiApiKeysPool;
  if (geminiApiKey) secrets.geminiApiKey = geminiApiKey;
  if (smtpConfig) secrets.smtpConfig = smtpConfig;

  return Object.keys(secrets).length > 0 ? secrets : undefined;
}

/**
 * Restore portable API Keys & SMTP configuration from a decrypted backup payload,
 * re-sealing each secret with the local device AES-GCM-256 vault.
 */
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

  return restoredAny;
}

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

// ──────────────────────────────────────────────
// SHA-256 CHECKSUM (Web Crypto API - built-in)
// ──────────────────────────────────────────────
async function sha256Hex(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function decodeHtmlEntitiesForSchemeCheck(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    // oxlint-disable-next-line no-control-regex -- security sanitizer stripping control chars before URI scheme check
    .replace(/[\u0000-\u0020\u007F-\u009F\u200B-\u200D\uFEFF]+/g, '')
    .toLowerCase();
}

function isDangerousUriValue(rawVal: string): boolean {
  const normalized = decodeHtmlEntitiesForSchemeCheck(rawVal);
  if (!normalized) return false;
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('file:') ||
    normalized.startsWith('blob:')
  ) {
    return true;
  }
  if (normalized.startsWith('data:')) {
    // Only allow safe raster image data URIs (explicitly disallow data:image/svg+xml and data:text/html)
    return !/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(normalized);
  }
  return false;
}

// ──────────────────────────────────────────────
// HTML SANITIZER (DOMPurify + Fallback for Headless/Node environments)
// Strips malicious content from imported and edited Note HTML
// ──────────────────────────────────────────────
export function sanitizeNoteHTML(dirty: string): string {
  if (!dirty || typeof dirty !== 'string') return '';

  let clean = dirty;

  // 1. First pass through DOMPurify if in DOM environment (Browser / jsdom)
  if (typeof window !== 'undefined') {
    try {
      const purifier = typeof (DOMPurify as any)?.sanitize === 'function'
        ? DOMPurify
        : typeof (DOMPurify as any) === 'function'
        ? (DOMPurify as any)(window)
        : null;

      if (purifier && typeof purifier.sanitize === 'function') {
        clean = purifier.sanitize(clean, {
          ALLOWED_TAGS: [
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins',
            'sub', 'sup', 'small', 'font', 'mark', 'code', 'pre', 'kbd',
            'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'details', 'summary', 'figure', 'figcaption',
            'span', 'div', 'br', 'hr', 'a', 'img',
            'table', 'caption', 'tr', 'td', 'th', 'tbody', 'thead', 'tfoot', 'colgroup', 'col',
            'svg', 'line', 'path', 'circle', 'rect', 'polyline', 'polygon', 'button'
          ],
          ALLOWED_ATTR: [
            'href', 'target', 'rel', 'src', 'alt', 'title', 'class', 'style', 'width', 'height',
            'color', 'face', 'size', 'colspan', 'rowspan', 'align', 'valign', 'start', 'reversed', 'dir', 'open',
            'role', 'aria-label', 'aria-checked',
            'contenteditable', 'data-media-type', 'data-checked', 'data-id', 'data-url', 'data-name', 'data-size',
            'data-file-id', 'data-file-url', 'data-file-name', 'data-file-ext', 'data-file-size', 'data-note-format', 'download',
            'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill', 'viewBox', 'type',
            'x1', 'y1', 'x2', 'y2', 'd', 'cx', 'cy', 'r', 'x', 'y', 'rx', 'ry', 'points'
          ],
          ALLOW_DATA_ATTR: true,
          FORBID_TAGS: [
            'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'select', 'textarea',
            'base', 'meta', 'link', 'frame', 'frameset', 'applet', 'template', 'noscript', 'marquee',
            'math', 'mtext', 'mglyph', 'malignmark', 'annotation-xml',
            'foreignobject', 'animate', 'animatetransform', 'animatemotion', 'set', 'use', 'handler', 'discard', 'feimage'
          ],
          FORBID_ATTR: [
            'onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'onbegin', 'onend',
            'onanimationstart', 'ontoggle', 'formaction', 'srcdoc', 'xlink:href', 'dynsrc', 'lowsrc'
          ],
        });
      }
    } catch {}
  }

  // 2. Headless/Defense-in-depth linear-time HTML tokenizer (zero regex tag/attribute filters)
  return sanitizeHtmlLinear(clean);
}

const FORBIDDEN_BLOCK_TAGS = new Set([
  'script', 'style', 'math', 'foreignobject', 'noscript', 'template', 'iframe', 'object', 'applet',
]);

const FORBIDDEN_HTML_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'select', 'textarea',
  'base', 'meta', 'link', 'frame', 'frameset', 'applet', 'template', 'noscript', 'marquee',
  'math', 'mtext', 'mglyph', 'malignmark', 'annotation-xml',
  'foreignobject', 'animate', 'animatetransform', 'animatemotion', 'set', 'use', 'handler', 'discard', 'feimage',
]);

const FORBIDDEN_HTML_ATTRS = new Set([
  'srcdoc', 'xlink:href', 'formaction', 'dynsrc', 'lowsrc',
]);

function isDangerousCssValue(styleVal: string): boolean {
  const lower = styleVal.toLowerCase();
  return (
    lower.includes('expression(') ||
    lower.includes('url(') ||
    lower.includes('-moz-binding') ||
    lower.includes('behavior:') ||
    lower.includes('@import') ||
    lower.includes('javascript:') ||
    /(?:expression\s*\(|url\s*\(|behavior\s*:|javascript\s*:)/i.test(styleVal)
  );
}

function sanitizeTagAttributes(rawAttrs: string): string {
  const out: string[] = [];
  const len = rawAttrs.length;
  let i = 0;

  while (i < len) {
    while (i < len && /\s/.test(rawAttrs[i])) i += 1;
    if (i >= len || rawAttrs[i] === '/') break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(rawAttrs[i])) i += 1;
    const attrName = rawAttrs.slice(nameStart, i);
    if (!attrName) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(rawAttrs[i])) i += 1;
    let hasValue = false;
    let quoteChar = '';
    let attrVal = '';

    if (i < len && rawAttrs[i] === '=') {
      hasValue = true;
      i += 1;
      while (i < len && /\s/.test(rawAttrs[i])) i += 1;
      if (i < len && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
        quoteChar = rawAttrs[i];
        i += 1;
        const valStart = i;
        while (i < len && rawAttrs[i] !== quoteChar) i += 1;
        attrVal = rawAttrs.slice(valStart, i);
        if (i < len && rawAttrs[i] === quoteChar) i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(rawAttrs[i])) i += 1;
        attrVal = rawAttrs.slice(valStart, i);
      }
    }

    const lowerName = attrName.toLowerCase();
    if (lowerName.startsWith('on') || FORBIDDEN_HTML_ATTRS.has(lowerName)) {
      continue;
    }

    if (hasValue && (lowerName === 'href' || lowerName === 'src' || lowerName === 'action')) {
      if (isDangerousUriValue(attrVal)) {
        out.push(`${attrName}=""`);
        continue;
      }
    }

    if (hasValue && lowerName === 'style') {
      if (isDangerousCssValue(attrVal)) {
        out.push('style=""');
        continue;
      }
    }

    if (hasValue) {
      const q = quoteChar || '"';
      out.push(`${attrName}=${q}${attrVal}${q}`);
    } else {
      out.push(attrName);
    }
  }

  return out.length > 0 ? ` ${out.join(' ')}` : '';
}

function sanitizeHtmlLinear(input: string): string {
  const out: string[] = [];
  const len = input.length;
  let i = 0;
  let skipBlockTag: string | null = null;

  while (i < len) {
    if (input[i] === '<') {
      let quote: string | null = null;
      let closeIdx = -1;
      for (let j = i + 1; j < len; j += 1) {
        const c = input[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '>') {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx === -1) {
        break;
      }

      const inner = input.slice(i + 1, closeIdx).trim();
      if (!inner || inner.startsWith('!--')) {
        i = closeIdx + 1;
        continue;
      }

      const isClosing = inner.startsWith('/');
      const isSelfClosing = !isClosing && inner.endsWith('/');
      const body = (isClosing ? inner.slice(1) : isSelfClosing ? inner.slice(0, -1) : inner).trim();
      let nameEnd = 0;
      while (nameEnd < body.length && !/[\s/]/.test(body[nameEnd])) nameEnd += 1;
      const tagName = body.slice(0, nameEnd);
      const lowerTag = tagName.toLowerCase();

      if (skipBlockTag) {
        if (isClosing && lowerTag === skipBlockTag) {
          skipBlockTag = null;
        }
        i = closeIdx + 1;
        continue;
      }

      if (!tagName || FORBIDDEN_HTML_TAGS.has(lowerTag)) {
        if (!isClosing && !isSelfClosing && FORBIDDEN_BLOCK_TAGS.has(lowerTag)) {
          skipBlockTag = lowerTag;
        }
        i = closeIdx + 1;
        continue;
      }

      if (isClosing) {
        out.push(`</${tagName}>`);
      } else {
        const rest = body.slice(nameEnd);
        const cleanAttrs = sanitizeTagAttributes(rest);
        out.push(`<${tagName}${cleanAttrs}${isSelfClosing ? ' /' : ''}>`);
      }

      i = closeIdx + 1;
      continue;
    }

    if (!skipBlockTag) {
      out.push(input[i]);
    }
    i += 1;
  }

  return out.join('');
}

// ──────────────────────────────────────────────
// BLOB ↔ BASE64 HELPERS
// ──────────────────────────────────────────────
async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const bstr = atob(base64);
  const u8arr = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i++) u8arr[i] = bstr.charCodeAt(i);
  return new Blob([u8arr], { type: mimeType });
}

// ──────────────────────────────────────────────
// EXPORT
// ──────────────────────────────────────────────
async function exportFullBackup(options: BackupExportOptions = {}): Promise<void> {
  const { includeActivities = true, includeAccountPasswords = true, includeSecrets = false } = options;
  const trimmedPassphrase = options.passphrase?.trim() || '';

  if ((includeAccountPasswords || includeSecrets) && !trimmedPassphrase) {
    throw new Error(
      'Bắt buộc nhập mật khẩu mã hoá (Passphrase) khi sao lưu kèm mật khẩu tài khoản hoặc API Key / SMTP. Hãy nhập mật khẩu bảo vệ hoặc bỏ chọn các mục nhạy cảm.'
    );
  }

  // 1. Collect all data from IndexedDB & noteService in parallel (guarantees both IDB + localStorage cache)
  const [links, rawAccounts, stores, allNotes, rawActivities, rawAttachments, purchaseOrders] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    noteService.getAllNotes(),
    includeActivities ? idbGetAll<ActivityLogItem>(STORES.ACTIVITIES) : Promise.resolve([]),
    idbGetAll<StoredAttachment>(STORES.ATTACHMENTS),
    idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS).catch(() => [] as PurchaseOrderRecord[]),
  ]);

  const [accounts, secrets] = await Promise.all([
    prepareAccountsForBackup(rawAccounts, {
      includeAccountPasswords,
      passphrase: trimmedPassphrase,
    }),
    collectSecretsForBackup({
      includeSecrets,
      passphrase: trimmedPassphrase,
    }),
  ]);

  const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

  // 2. Serialize attachments: Blob → base64 with BUG-012 SHA-256 deduplication + oldId -> newId remap
  const attachments: SerializedAttachment[] = [];
  const seenAttachmentHashes = new Map<string, string>(); // hash -> canonical attachment id
  const exportAttachmentIdRemap = new Map<string, string>(); // dropped dup id -> canonical id
  for (const att of rawAttachments) {
    try {
      if (!att.blob && !att.dataUrl) continue;
      let dataBase64 = '';
      if (att.blob) {
        dataBase64 = await blobToBase64(att.blob);
      } else if (att.dataUrl) {
        // Already a data URL - strip prefix
        const parts = att.dataUrl.split(',');
        dataBase64 = parts[1] ?? '';
      }
      if (!dataBase64) continue;

      const hash = att.hash || (await sha256Hex(dataBase64));
      const existingCanonicalId = seenAttachmentHashes.get(hash);
      if (existingCanonicalId) {
        if (att.id && att.id !== existingCanonicalId) {
          exportAttachmentIdRemap.set(att.id, existingCanonicalId);
        }
        continue; // BUG-012: Avoid duplicate attachment storage
      }
      seenAttachmentHashes.set(hash, att.id);

      attachments.push({
        id: att.id,
        name: att.name,
        type: att.type,
        size: att.size,
        dataBase64,
        hash,
        createdAt: att.createdAt,
      });
    } catch {
      // Skip unreadable attachments - don't fail the whole export
    }
  }

  // Rewrite any note HTML data-file-id references that pointed to deduplicated attachment IDs
  // Strip note passwords when exporting unencrypted (includeAccountPasswords === false)
  const remappedNotes = rewriteNotesAttachmentIds(allNotes, exportAttachmentIdRemap).map((n) =>
    includeAccountPasswords ? n : { ...n, password: '' }
  );

  // 3. Collect full settings, Company Profile, PO reminder settings & granular manifest
  const settings = collectExportSettings();
  const companyProfile = getCompanyProfile();
  const poReminderSettings = collectPOReminderSettingsForBackup();
  const manifest = buildBackupManifest(
    links,
    accounts,
    stores,
    remappedNotes,
    attachments,
    rawActivities,
    settings,
    purchaseOrders,
    companyProfile
  );

  // 4. Build payload (preserves 100% rich note formatting, checklists, reminders, attachments, POs, company profile, activities, settings & encrypted secrets)
  const payload: FMBackupPayload = {
    links,
    accounts,
    stores,
    notes: remappedNotes,
    attachments,
    activities: rawActivities,
    poOrders: purchaseOrders,
    ...(poReminderSettings ? { poReminderSettings } : {}),
    ...(hasCompanyProfile(companyProfile) ? { companyProfile } : {}),
    settings,
    ...(secrets ? { secrets } : {}),
    manifest,
  };

  const payloadStr = JSON.stringify(payload);
  let finalPayloadStr = payloadStr;
  let isEncrypted = false;

  // If user provided passphrase, encrypt using military-grade AES-GCM-256
  if (options.passphrase && options.passphrase.trim().length > 0) {
    const encPackage = await cryptoService.encrypt(payloadStr, options.passphrase.trim());
    finalPayloadStr = JSON.stringify(encPackage);
    isEncrypted = true;
  }

  // 5. Compute checksum over the actual payload being saved (ciphertext if encrypted, plaintext if not)
  const checksum = await sha256Hex(finalPayloadStr);

  // 6. Build backup file envelope
  const backupFile: FMBackupFile = {
    header: {
      version: FM_BACKUP_VERSION,
      appName: BUYO_BACKUP_APP_NAME,
      exportedAt: new Date().toISOString(),
      checksum,
      encrypted: isEncrypted,
      totalItems: {
        links: links.length,
        accounts: accounts.length,
        stores: stores.length,
        notes: textNotes.length,
        todos: todoNotes.length,
        attachments: attachments.length,
        poOrders: purchaseOrders.length,
      },
    },
    payload: finalPayloadStr,
  };

  // 7. Trigger download (compact JSON reduces .buyobackup size significantly)
  const blob = new Blob([JSON.stringify(backupFile)], { type: BACKUP_MIME });
  const dateStr = new Date().toISOString().slice(0, 10);
  const encSuffix = isEncrypted ? '_Encrypted' : '';
  const filename = `Buyo_Backup_${dateStr}${encSuffix}${BACKUP_FILE_EXT}`;
  const result = await saveOrDownloadFile({ blob, filename, mimeType: BACKUP_MIME });
  if (result.saved) {
    recordBackupTimestamp();
  }
}

// ──────────────────────────────────────────────
// VALIDATE (before import)
// ──────────────────────────────────────────────
export interface BackupValidationResult {
  valid: boolean;
  header?: FMBackupFile['header'];
  parsed?: FMBackupFile;
  error?: string;
}

async function validateBackupFile(file: File): Promise<BackupValidationResult> {
  // Guard 1: file size
  if (file.size > MAX_IMPORT_BYTES) {
    return { valid: false, error: `File quá lớn (${(file.size / 1024 / 1024).toFixed(1)} MB). Tối đa 50 MB.` };
  }

  // Guard 2: read and parse JSON
  let raw: string;
  try {
    raw = await file.text();
  } catch {
    return { valid: false, error: 'Không thể đọc file. File có thể bị hỏng.' };
  }

  // Guard 3: starts with valid JSON object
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

  // Guard 4: check required header fields (accepts both BUYO and legacy FM_WORKSPACE)
  const h = parsed?.header;
  if (
    !h ||
    typeof h !== 'object' ||
    !ACCEPTED_BACKUP_APP_NAMES.has(h.appName) ||
    !h.version ||
    typeof h.checksum !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(h.checksum) ||
    !h.exportedAt
  ) {
    return { valid: false, error: 'File không phải backup hợp lệ của Buyo.' };
  }

  // Guard 5: version compatibility (100% backward compatible with v1.0, v1.1 and v1.2)
  const supportedVersions = ['1.0', '1.1', '1.2'];
  if (!supportedVersions.includes(h.version as any) && !String(h.version).startsWith('1.')) {
    return {
      valid: false,
      error: `Phiên bản backup (${h.version}) không tương thích với phiên bản hiện tại (${FM_BACKUP_VERSION}).`,
    };
  }

  // Guard 6: checksum integrity (constant-time SHA-256 comparison)
  if (!parsed.payload || typeof parsed.payload !== 'string') {
    return { valid: false, error: 'File backup không có dữ liệu payload.' };
  }

  const computedChecksum = await sha256Hex(parsed.payload);
  if (!constantTimeEqual(computedChecksum.toLowerCase(), h.checksum.toLowerCase())) {
    return {
      valid: false,
      error: 'Checksum không khớp - file có thể đã bị chỉnh sửa hoặc hỏng. Import bị từ chối để bảo vệ dữ liệu.',
    };
  }

  return { valid: true, header: h, parsed };
}

interface WorkspaceRollbackSnapshot {
  links: LinkItem[];
  accounts: AccountItem[];
  stores: StoreItem[];
  notes: QuickNoteItem[];
  activities: ActivityLogItem[];
  attachments: StoredAttachment[];
  purchaseOrders: PurchaseOrderRecord[];
  uiPreferencesRaw: string | null;
  sidebarCollapsedRaw: string | null;
  preferredEmailRaw: string | null;
  preferredEmailProviderRaw: string | null;
  preferredAiModelRaw: string | null;
  analyticsOptOutRaw: string | null;
  companyProfileRaw: string | null;
  poReminderSettingsRaw: string | null;
  geminiApiKeysPoolRaw: string | null;
  geminiApiKeyRaw: string | null;
  smtpVaultRaw: string | null;
  theme: Theme;
}

function restoreOptionalStorageKey(key: string, value: string | null): void {
  if (typeof localStorage === 'undefined') return;
  if (value !== null) localStorage.setItem(key, value);
  else localStorage.removeItem(key);
}

async function restoreWorkspaceSnapshot(snapshot: WorkspaceRollbackSnapshot): Promise<void> {
  const restoreStore = async <T>(storeName: (typeof STORES)[keyof typeof STORES], items: T[]) => {
    await idbClear(storeName);
    if (items.length > 0) {
      await idbBulkPut<T>(storeName, items);
    }
  };

  await restoreStore(STORES.LINKS, snapshot.links);
  await restoreStore(STORES.ACCOUNTS, snapshot.accounts);
  await restoreStore(STORES.STORES, snapshot.stores);
  await restoreStore(STORES.NOTES, snapshot.notes);
  await restoreStore(STORES.ACTIVITIES, snapshot.activities);
  await restoreStore(STORES.ATTACHMENTS, snapshot.attachments);
  await restoreStore(STORES.PURCHASE_ORDERS, snapshot.purchaseOrders);

  try {
    restoreOptionalStorageKey('fm-ui-preferences', snapshot.uiPreferencesRaw);
    restoreOptionalStorageKey('fm_sidebar_collapsed', snapshot.sidebarCollapsedRaw);
    restoreOptionalStorageKey('fm_preferred_email_provider', snapshot.preferredEmailProviderRaw);
    restoreOptionalStorageKey('gemini_preferred_model', snapshot.preferredAiModelRaw);
    restoreOptionalStorageKey('fm_analytics_opt_out', snapshot.analyticsOptOutRaw);
    restoreOptionalStorageKey(COMPANY_PROFILE_STORAGE_KEY, snapshot.companyProfileRaw);
    restoreOptionalStorageKey(PO_REMINDER_SETTINGS_STORAGE_KEY, snapshot.poReminderSettingsRaw);
    if (snapshot.preferredEmailRaw === null) removeCachedLocalSecret('fm_preferred_email');
    else await setCachedLocalSecret('fm_preferred_email', snapshot.preferredEmailRaw);
    if (snapshot.geminiApiKeysPoolRaw === null) removeCachedLocalSecret('fm_gemini_api_keys_pool');
    else await setCachedLocalSecret('fm_gemini_api_keys_pool', snapshot.geminiApiKeysPoolRaw);
    if (snapshot.geminiApiKeyRaw === null) removeCachedLocalSecret('fm_gemini_api_key');
    else await setCachedLocalSecret('fm_gemini_api_key', snapshot.geminiApiKeyRaw);
    if (snapshot.smtpVaultRaw === null) removeCachedLocalSecret('fm_user_smtp_vault');
    else await setCachedLocalSecret('fm_user_smtp_vault', snapshot.smtpVaultRaw);
  } catch {}

  try {
    useUiStore.getState().setTheme(snapshot.theme);
  } catch {}

  try {
    noteService.saveLocalStorageNotesDirect(snapshot.notes);
  } catch {}
}

// ──────────────────────────────────────────────
// IMPORT
// ──────────────────────────────────────────────
async function importFullBackup(
  fileOrParsed: File | FMBackupFile,
  options: BackupImportOptions,
  onProgress?: (msg: string) => void
): Promise<BackupImportResult> {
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
    poFolders: 0,
    skipped: 0,
    errors: [],
  };

  // ── Step 1: Validate (single-pass: reuse already-validated FMBackupFile when provided)
  let backupFile: FMBackupFile;
  const isFileInput =
    typeof fileOrParsed === 'object' &&
    fileOrParsed !== null &&
    typeof (fileOrParsed as File).text === 'function';

  if (isFileInput) {
    progress('Đang xác thực file backup...');
    const validation = await validateBackupFile(fileOrParsed as File);
    if (!validation.valid || !validation.parsed) {
      result.errors.push(validation.error ?? 'Lỗi xác thực không xác định');
      return result;
    }
    backupFile = validation.parsed;
  } else {
    const candidate = fileOrParsed as FMBackupFile;
    if (!candidate?.header || typeof candidate.payload !== 'string') {
      result.errors.push('Dữ liệu backup đã phân tích không hợp lệ.');
      return result;
    }
    backupFile = candidate;
  }

  // ── Step 2: Decrypt & parse payload (prototype-pollution & depth protected) BEFORE any writes
  let payload: FMBackupPayload;
  try {
    if (backupFile.header.encrypted) {
      if (!options.passphrase || options.passphrase.trim().length === 0) {
        result.errors.push('File sao lưu này đã được mã hóa bảo vệ. Vui lòng nhập mật khẩu để giải mã.');
        return result;
      }
      try {
        const encPackage = safeJsonParse<any>(backupFile.payload);
        const decryptedStr = await cryptoService.decrypt(encPackage, options.passphrase.trim());
        payload = safeJsonParse<FMBackupPayload>(decryptedStr);
      } catch (decErr: any) {
        result.errors.push(decErr.message || 'Mật khẩu giải mã không chính xác.');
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

  const { conflictStrategy, restoreSettings = false, restoreSecrets = true } = options;
  const now = new Date().toISOString();

  // ── Step 3: Capture full pre-import rollback snapshot & conflict baseline
  progress('Đang tạo bản chụp an toàn trước khi nhập...');
  const [
    existingLinks,
    existingAccounts,
    existingStores,
    existingNotes,
    existingActivities,
    existingAttachments,
    existingPOs,
  ] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    idbGetAll<QuickNoteItem>(STORES.NOTES),
    idbGetAll<ActivityLogItem>(STORES.ACTIVITIES),
    idbGetAll<StoredAttachment>(STORES.ATTACHMENTS),
    idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS).catch(() => [] as PurchaseOrderRecord[]),
  ]);

  let uiPreferencesRaw: string | null = null;
  let sidebarCollapsedRaw: string | null = null;
  let preferredEmailRaw: string | null = null;
  let preferredEmailProviderRaw: string | null = null;
  let preferredAiModelRaw: string | null = null;
  let analyticsOptOutRaw: string | null = null;
  let companyProfileRaw: string | null = null;
  let poReminderSettingsRaw: string | null = null;
  let geminiApiKeysPoolRaw: string | null = null;
  let geminiApiKeyRaw: string | null = null;
  let smtpVaultRaw: string | null = null;
  try {
    if (typeof localStorage !== 'undefined') {
      uiPreferencesRaw = localStorage.getItem('fm-ui-preferences');
      sidebarCollapsedRaw = localStorage.getItem('fm_sidebar_collapsed');
      preferredEmailRaw = localStorage.getItem('fm_preferred_email');
      preferredEmailProviderRaw = localStorage.getItem('fm_preferred_email_provider');
      preferredAiModelRaw = localStorage.getItem('gemini_preferred_model');
      analyticsOptOutRaw = localStorage.getItem('fm_analytics_opt_out');
      companyProfileRaw = localStorage.getItem(COMPANY_PROFILE_STORAGE_KEY);
      poReminderSettingsRaw = localStorage.getItem(PO_REMINDER_SETTINGS_STORAGE_KEY);
      geminiApiKeysPoolRaw = localStorage.getItem('fm_gemini_api_keys_pool');
      geminiApiKeyRaw = localStorage.getItem('fm_gemini_api_key');
      smtpVaultRaw = localStorage.getItem('fm_user_smtp_vault');
    }
  } catch {}

  let previousTheme: Theme = 'system';
  try {
    previousTheme = useUiStore.getState().theme;
  } catch {}

  const rollbackSnapshot: WorkspaceRollbackSnapshot = {
    links: existingLinks.map((x) => ({ ...x })),
    accounts: existingAccounts.map((x) => ({ ...x })),
    stores: existingStores.map((x) => ({ ...x })),
    notes: existingNotes.map((x) => ({ ...x })),
    activities: existingActivities.map((x) => ({ ...x })),
    attachments: existingAttachments.map((x) => ({ ...x })),
    purchaseOrders: existingPOs.map((x) => ({ ...x })),
    uiPreferencesRaw,
    sidebarCollapsedRaw,
    preferredEmailRaw,
    preferredEmailProviderRaw,
    preferredAiModelRaw,
    analyticsOptOutRaw,
    companyProfileRaw,
    poReminderSettingsRaw,
    geminiApiKeysPoolRaw,
    geminiApiKeyRaw,
    smtpVaultRaw,
    theme: previousTheme,
  };

  const norm = (s: string) => (s || '').trim().toLowerCase();
  const mintId = (prefix?: string) => {
    const raw =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 9)}`;
    return prefix ? `${prefix}_${raw}` : raw;
  };

  const existingLinkIds = new Set(existingLinks.map((e) => e.id));
  const existingAccountIds = new Set(existingAccounts.map((e) => e.id));
  const existingStoreIds = new Set(existingStores.map((e) => e.id));
  const existingActivityIds = new Set(existingActivities.map((e) => e.id));

  try {
    // ── Step 4: Import Links
    progress('Đang nhập Links...');
    for (const link of Array.isArray(payload.links) ? payload.links : []) {
      if (!link || typeof link !== 'object') continue;
      const safeLinkUrl = link.link ? sanitizeUrl(link.link) : '';
      const cleanLink: LinkItem = { ...link, link: safeLinkUrl };
      const dup = existingLinks.find(
        (e) => norm(e.hangMuc) === norm(cleanLink.hangMuc) || (cleanLink.link && norm(e.link) === norm(cleanLink.link))
      );
      if (dup) {
        if (conflictStrategy === 'skip') { result.skipped++; continue; }
        if (conflictStrategy === 'overwrite') {
          await idbPut<LinkItem>(STORES.LINKS, { ...cleanLink, id: dup.id, updatedAt: now });
          result.links++;
          continue;
        }
      }
      const nextLinkId = !cleanLink.id || existingLinkIds.has(cleanLink.id) ? mintId() : cleanLink.id;
      existingLinkIds.add(nextLinkId);
      await idbPut<LinkItem>(STORES.LINKS, { ...cleanLink, id: nextLinkId, updatedAt: now });
      result.links++;
    }

    // ── Step 5: Import Accounts (always seal passwords with local device AES-GCM-256 vault)
    progress('Đang nhập Tài khoản...');
    for (const acc of Array.isArray(payload.accounts) ? payload.accounts : []) {
      if (!acc || typeof acc !== 'object') continue;
      const safeAccLink = acc.link ? sanitizeUrl(acc.link) : '';
      const rawIncomingPassword = typeof acc.password === 'string' ? acc.password : '';
      const sealedIncomingPassword = rawIncomingPassword
        ? await sealSecret(rawIncomingPassword)
        : '';
      const cleanAcc: AccountItem = { ...acc, link: safeAccLink, password: sealedIncomingPassword };
      const dup = existingAccounts.find(
        (e) => norm(e.software) === norm(cleanAcc.software) && norm(e.username) === norm(cleanAcc.username)
      );
      if (dup) {
        if (conflictStrategy === 'skip') { result.skipped++; continue; }
        if (conflictStrategy === 'overwrite') {
          // If incoming backup stripped passwords (unencrypted export), preserve existing local sealed password!
          const restoredPassword = sealedIncomingPassword ? sealedIncomingPassword : dup.password;
          await idbPut<AccountItem>(STORES.ACCOUNTS, { ...cleanAcc, password: restoredPassword, id: dup.id, updatedAt: now });
          result.accounts++;
          continue;
        }
      }
      const nextAccId = !cleanAcc.id || existingAccountIds.has(cleanAcc.id) ? mintId() : cleanAcc.id;
      existingAccountIds.add(nextAccId);
      await idbPut<AccountItem>(STORES.ACCOUNTS, { ...cleanAcc, id: nextAccId, updatedAt: now });
      result.accounts++;
    }

    // ── Step 6: Import Stores
    progress('Đang nhập Cửa hàng...');
    for (const store of Array.isArray(payload.stores) ? payload.stores : []) {
      if (!store || typeof store !== 'object') continue;
      const safeMapsUrl = store.googleMaps ? sanitizeUrl(store.googleMaps) : '';
      const cleanStore: StoreItem = { ...store, googleMaps: safeMapsUrl };
      const dup = existingStores.find((e) => norm(e.storeCode) === norm(cleanStore.storeCode));
      if (dup) {
        if (conflictStrategy === 'skip') { result.skipped++; continue; }
        if (conflictStrategy === 'overwrite') {
          await idbPut<StoreItem>(STORES.STORES, { ...cleanStore, id: dup.id, updatedAt: now });
          result.stores++;
          continue;
        }
      }
      const nextStoreId = !cleanStore.id || existingStoreIds.has(cleanStore.id) ? mintId() : cleanStore.id;
      existingStoreIds.add(nextStoreId);
      await idbPut<StoreItem>(STORES.STORES, { ...cleanStore, id: nextStoreId, updatedAt: now });
      result.stores++;
    }

    // ── Step 7: Import Attachments BEFORE Notes so we can build oldId -> newId remap for data-file-id
    progress('Đang nhập Tệp đính kèm...');
    const importedAttachmentHashes = new Map<string, string>(); // hash -> canonical targetAttachmentId
    const importAttachmentIdRemap = new Map<string, string>(); // old att.id -> new targetAttachmentId
    for (const att of Array.isArray(payload.attachments) ? payload.attachments : []) {
      if (!att || typeof att !== 'object' || typeof att.dataBase64 !== 'string' || !att.dataBase64) continue;
      // Always recompute SHA-256 from actual dataBase64 instead of trusting a potentially forged hash
      const hash = await sha256Hex(att.dataBase64);
      const batchCanonicalId = importedAttachmentHashes.get(hash);
      if (batchCanonicalId) {
        if (att.id && att.id !== batchCanonicalId) {
          importAttachmentIdRemap.set(att.id, batchCanonicalId);
        }
        result.skipped++;
        continue;
      }

      const dup = existingAttachments.find((e) => e.id === att.id || (e.hash && e.hash === hash));
      let targetAttachmentId = att.id || mintId('att');
      if (dup) {
        if (conflictStrategy === 'skip') {
          if (dup.hash && dup.hash === hash && att.id && att.id !== dup.id) {
            importAttachmentIdRemap.set(att.id, dup.id);
          }
          importedAttachmentHashes.set(hash, dup.id);
          result.skipped++;
          continue;
        }
        if (conflictStrategy === 'overwrite' || (dup.hash && dup.hash === hash)) {
          // Overwrite existing record (including hash-matched duplicates) instead of creating duplicate IDs
          targetAttachmentId = dup.id;
        } else {
          // Merge mode with same ID but different content: mint a fresh ID
          targetAttachmentId = mintId('att');
        }
      }

      if (att.id && att.id !== targetAttachmentId) {
        importAttachmentIdRemap.set(att.id, targetAttachmentId);
      }
      importedAttachmentHashes.set(hash, targetAttachmentId);

      const blob = base64ToBlob(att.dataBase64, att.type);
      const record: StoredAttachment = {
        id: targetAttachmentId,
        name: att.name,
        type: att.type,
        size: att.size,
        blob,
        hash,
        createdAt: att.createdAt,
      };
      await idbPut<StoredAttachment>(STORES.ATTACHMENTS, record);
      result.attachments++;
    }

    // ── Step 8: Import Notes & To-dos (Checklists) with remapped data-file-id references
    progress('Đang nhập Ghi chú & Danh sách việc cần làm (To-do)...');
    for (const note of Array.isArray(payload.notes) ? payload.notes : []) {
      if (!note || typeof note !== 'object') continue;
      const isChecklist = note.noteType === 'checklist';
      // Always sanitize note HTML regardless of noteType to prevent checklist-mode XSS bypass
      const sanitizedHtml = sanitizeNoteHTML(note.content || (isChecklist ? '<p><br></p>' : '')) || (isChecklist ? '<p><br></p>' : '');
      const cleanContent = rewriteAttachmentIdsInHtml(sanitizedHtml, importAttachmentIdRemap);
      const cleanChecklist = typeof note.checklistContent === 'string' ? note.checklistContent : '';
      const remappedImages = Array.isArray(note.images)
        ? note.images.map((img) => {
            const nextImgId = img?.id ? importAttachmentIdRemap.get(img.id) : undefined;
            return nextImgId ? { ...img, id: nextImgId } : img;
          })
        : note.images;

      const dup = existingNotes.find((e) => e.id === note.id);
      if (dup) {
        if (conflictStrategy === 'skip') {
          result.skipped++;
          continue;
        }
        const sealedNotePassword = note.password ? await sealSecret(note.password) : '';
        if (conflictStrategy === 'overwrite') {
          // Preserve existing local sealed note password when importing an unencrypted/scrubbed backup
          const restoredNotePassword = sealedNotePassword ? sealedNotePassword : (dup.password || '');
          const sanitized: QuickNoteItem = {
            ...note,
            password: restoredNotePassword,
            content: cleanContent,
            checklistContent: cleanChecklist,
            images: remappedImages,
            noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
            updatedAt: now,
          };
          await idbPut<QuickNoteItem>(STORES.NOTES, sanitized);
          if (isChecklist) result.todos++; else result.notes++;
          continue;
        }
        // merge: add with new id to avoid collision
        const sanitized: QuickNoteItem = {
          ...note,
          id: 'note_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
          password: sealedNotePassword,
          content: cleanContent,
          checklistContent: cleanChecklist,
          images: remappedImages,
          noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
          updatedAt: now,
        };
        await idbPut<QuickNoteItem>(STORES.NOTES, sanitized);
        if (isChecklist) result.todos++; else result.notes++;
        continue;
      }
      // No conflict
      const sealedNotePassword = note.password ? await sealSecret(note.password) : note.password;
      const sanitized: QuickNoteItem = {
        ...note,
        password: sealedNotePassword,
        content: cleanContent,
        checklistContent: cleanChecklist,
        images: remappedImages,
        noteType: note.noteType || (cleanChecklist ? 'checklist' : 'note'),
      };
      await idbPut<QuickNoteItem>(STORES.NOTES, sanitized);
      if (isChecklist) result.todos++; else result.notes++;
    }

    // ── Step 9: Restore full activities array
    progress('Đang nhập Lịch sử hoạt động...');
    for (const act of Array.isArray(payload.activities) ? payload.activities : []) {
      if (!act || typeof act !== 'object') continue;
      const dup = existingActivities.find((e) => e.id === act.id);
      if (dup) {
        if (conflictStrategy === 'skip') {
          result.skipped++;
          continue;
        }
        if (conflictStrategy === 'overwrite') {
          await idbPut<ActivityLogItem>(STORES.ACTIVITIES, { ...act, id: dup.id });
          continue;
        }
        const nextActId = mintId('act');
        existingActivityIds.add(nextActId);
        await idbPut<ActivityLogItem>(STORES.ACTIVITIES, { ...act, id: nextActId });
        continue;
      }
      const nextActId = !act.id || existingActivityIds.has(act.id) ? mintId('act') : act.id;
      existingActivityIds.add(nextActId);
      await idbPut<ActivityLogItem>(STORES.ACTIVITIES, { ...act, id: nextActId });
    }

    // ── Step 9b: Import Purchase Orders (only structured Buyo PO records with poNumber & items)
    if (Array.isArray(payload.poOrders) && payload.poOrders.length > 0) {
      progress('Đang nhập Đơn mua hàng (PO)...');
      const normalizePoNum = (val?: string) =>
        (val || '').trim().replace(/^#?\s*PO\s*[-_.:/\s]+/i, '').replace(/^#?\s*PO(?=[0-9]{3,})/i, '').trim();
      const existingPOIds = new Set(existingPOs.map((e) => e.id));
      for (const rawPo of payload.poOrders) {
        if (!rawPo || typeof rawPo !== 'object') continue;
        const po = rawPo as Partial<PurchaseOrderRecord>;
        if (!po.poNumber || !Array.isArray(po.items)) continue;
        const cleanPoNumber = normalizePoNum(po.poNumber);
        const dup = existingPOs.find(
          (e) => e.id === po.id || (cleanPoNumber && norm(normalizePoNum(e.poNumber)) === norm(cleanPoNumber))
        );
        if (dup) {
          if (conflictStrategy === 'skip') {
            result.skipped++;
            continue;
          }
          if (conflictStrategy === 'overwrite') {
            await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, {
              ...(po as PurchaseOrderRecord),
              poNumber: cleanPoNumber,
              id: dup.id,
              updatedAt: now,
            });
            result.poOrders = (result.poOrders || 0) + 1;
            continue;
          }
        }
        const nextPoId = !po.id || existingPOIds.has(po.id) ? mintId('po') : po.id;
        existingPOIds.add(nextPoId);
        await idbPut<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, {
          ...(po as PurchaseOrderRecord),
          poNumber: cleanPoNumber,
          id: nextPoId,
          updatedAt: now,
        });
        result.poOrders = (result.poOrders || 0) + 1;
      }
    }

    // ── Step 9c: Restore optional Company Profile (logo PNG + enterprise details)
    if (payload.companyProfile && typeof payload.companyProfile === 'object') {
      const incomingCompany = sanitizeCompanyProfile(payload.companyProfile);
      if (hasCompanyProfile(incomingCompany)) {
        const existingCompany = getCompanyProfile();
        if (conflictStrategy === 'overwrite' || !hasCompanyProfile(existingCompany)) {
          progress('Đang khôi phục thông tin doanh nghiệp...');
          saveCompanyProfile(incomingCompany, { triggerSync: false });
          result.companyProfileRestored = true;
        }
      }
    }

    // ── Step 9d: Restore PO Reminder Settings
    if ((restoreSettings || conflictStrategy === 'overwrite') && payload.poReminderSettings) {
      const cleanPoSettings = sanitizePOReminderSettings(payload.poReminderSettings);
      if (cleanPoSettings && typeof localStorage !== 'undefined') {
        try {
          const existingRaw = localStorage.getItem(PO_REMINDER_SETTINGS_STORAGE_KEY);
          const existingObj = existingRaw ? safeJsonParse<Record<string, unknown>>(existingRaw) : {};
          localStorage.setItem(
            PO_REMINDER_SETTINGS_STORAGE_KEY,
            JSON.stringify({ ...(existingObj && typeof existingObj === 'object' ? existingObj : {}), ...cleanPoSettings })
          );
        } catch {}
      }
    }

    // ── Step 10: Restore full settings (opt-in only, allowlisted theme + non-sensitive app preferences)
    if (restoreSettings && payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)) {
      const uiStoreSettings: Record<string, unknown> = {};
      const rawSettings = payload.settings as Record<string, unknown>;
      for (const [k, v] of Object.entries(rawSettings)) {
        if (DANGEROUS_PROTO_KEYS.has(k) || SENSITIVE_SETTINGS_KEY_RE.test(k) || v === undefined) continue;
        if (k === 'theme') {
          if (typeof v === 'string' && ALLOWED_THEMES.has(v as Theme)) {
            uiStoreSettings.theme = v;
          }
          continue;
        }
        if (
          k === 'sidebarCollapsed' ||
          k === 'preferredEmail' ||
          k === 'preferredEmailProvider' ||
          k === 'preferredAiModel' ||
          k === 'analyticsOptOut'
        ) {
          continue;
        }
        uiStoreSettings[k] = v;
      }

      if (typeof localStorage !== 'undefined') {
        if (Object.keys(uiStoreSettings).length > 0) {
          const uiPref = localStorage.getItem('fm-ui-preferences');
          const current = uiPref ? safeJsonParse<any>(uiPref) : { state: {}, version: 0 };
          current.state = { ...current.state, ...uiStoreSettings };
          localStorage.setItem('fm-ui-preferences', JSON.stringify(current));
        }
        if (typeof rawSettings.sidebarCollapsed === 'boolean') {
          localStorage.setItem('fm_sidebar_collapsed', String(rawSettings.sidebarCollapsed));
        }
        if (typeof rawSettings.preferredEmail === 'string' && rawSettings.preferredEmail.trim().length <= 254) {
          localStorage.setItem('fm_preferred_email', rawSettings.preferredEmail.trim());
        }
        if (typeof rawSettings.preferredEmailProvider === 'string' && ALLOWED_EMAIL_PROVIDERS.has(rawSettings.preferredEmailProvider as EmailProviderType)) {
          localStorage.setItem('fm_preferred_email_provider', rawSettings.preferredEmailProvider);
        }
        if (typeof rawSettings.preferredAiModel === 'string' && /^[a-z0-9._-]{2,80}$/i.test(rawSettings.preferredAiModel.trim())) {
          localStorage.setItem('gemini_preferred_model', rawSettings.preferredAiModel.trim());
        }
        if (typeof rawSettings.analyticsOptOut === 'boolean') {
          if (rawSettings.analyticsOptOut) localStorage.setItem('fm_analytics_opt_out', '1');
          else localStorage.removeItem('fm_analytics_opt_out');
        }
      }

      if (typeof uiStoreSettings.theme === 'string' && ALLOWED_THEMES.has(uiStoreSettings.theme as Theme)) {
        useUiStore.getState().setTheme(uiStoreSettings.theme as Theme);
      }
      if (typeof uiStoreSettings.lowPowerMode === 'boolean') {
        useUiStore.getState().setLowPowerMode(uiStoreSettings.lowPowerMode);
      }
    }

    // ── Step 10b: Restore encrypted API Keys & SMTP vault (re-sealed with local AES-GCM-256 vault)
    if (restoreSecrets && payload.secrets) {
      progress('Đang khôi phục API Key & cấu hình SMTP...');
      result.secretsRestored = await restoreBackupSecrets(payload.secrets, conflictStrategy);
    }
  } catch (writeErr: any) {
    // Automatic rollback on write error or QuotaExceededError so existing workspace data remains intact
    progress('Phát hiện lỗi ghi dữ liệu - đang hoàn tác về trạng thái trước khi nhập...');
    try {
      await restoreWorkspaceSnapshot(rollbackSnapshot);
    } catch (rollbackErr: any) {
      console.error('Rollback failed after import error:', rollbackErr);
      result.errors.push(`Lỗi hoàn tác dữ liệu: ${rollbackErr?.message || String(rollbackErr)}`);
    }

    result.links = 0;
    result.accounts = 0;
    result.stores = 0;
    result.notes = 0;
    result.todos = 0;
    result.attachments = 0;
    result.poOrders = 0;
    result.skipped = 0;
    result.success = false;

    const isQuota =
      writeErr?.name === 'QuotaExceededError' ||
      String(writeErr?.message || '').toLowerCase().includes('quota');
    result.errors.unshift(
      isQuota
        ? 'Bộ nhớ trình duyệt đã đầy (QuotaExceededError). Đã tự động hoàn tác giữ nguyên dữ liệu cũ.'
        : `Lỗi ghi dữ liệu trong quá trình nhập (${writeErr?.message || 'không xác định'}). Đã tự động hoàn tác giữ nguyên dữ liệu cũ.`
    );
    return result;
  }

  // ── Step 11: Sync notes cache to localStorage and refresh active UI stores
  try {
    const allNotesFromIdb = await idbGetAll<QuickNoteItem>(STORES.NOTES);
    noteService.saveLocalStorageNotesDirect(allNotesFromIdb);
    await useNoteStore.getState().loadNotes();
    await usePOStore.getState().loadOrders({ silent: true });
  } catch (err) {
    console.warn('Store reload error after backup import:', err);
  }

  result.success = result.errors.length === 0 || (
    result.links + result.accounts + result.stores + result.notes + result.todos + result.attachments + (result.poOrders || 0) > 0 ||
    Boolean(result.companyProfileRestored)
  );

  return result;
}

/**
 * Generate backup payload object without triggering a file download.
 * Set `includeAttachments: false` for lightweight automated snapshots in `FM_AUTO_SNAPSHOTS_DB`
 * so heavy binary attachments remain solely in `STORES.ATTACHMENTS` and are never duplicated 3x.
 */
async function generateBackupPayload(
  options: { includeAttachments?: boolean } = {}
): Promise<{ payloadStr: string; checksum: string; itemCounts: any }> {
  const includeAttachments = options.includeAttachments !== false;

  const [links, rawAccounts, stores, allNotes, rawActivities, rawAttachments, purchaseOrders] = await Promise.all([
    idbGetAll<LinkItem>(STORES.LINKS),
    idbGetAll<AccountItem>(STORES.ACCOUNTS),
    idbGetAll<StoreItem>(STORES.STORES),
    noteService.getAllNotes(),
    idbGetAll<ActivityLogItem>(STORES.ACTIVITIES),
    includeAttachments ? idbGetAll<StoredAttachment>(STORES.ATTACHMENTS) : Promise.resolve([] as StoredAttachment[]),
    idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS).catch(() => [] as PurchaseOrderRecord[]),
  ]);

  const accounts: AccountItem[] = await Promise.all(
    rawAccounts.map(async (acc) => ({
      ...acc,
      password: acc.password ? await unsealSecret(acc.password) : acc.password,
    }))
  );

  const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

  const attachments: SerializedAttachment[] = [];
  const seenAttachmentHashes = new Map<string, string>();
  const exportAttachmentIdRemap = new Map<string, string>();
  if (includeAttachments) {
    for (const att of rawAttachments) {
      try {
        if (!att.blob && !att.dataUrl) continue;
        let dataBase64 = '';
        if (att.blob) {
          dataBase64 = await blobToBase64(att.blob);
        } else if (att.dataUrl) {
          const parts = att.dataUrl.split(',');
          dataBase64 = parts[1] ?? '';
        }
        if (!dataBase64) continue;
        const hash = att.hash || (await sha256Hex(dataBase64));
        const existingCanonicalId = seenAttachmentHashes.get(hash);
        if (existingCanonicalId) {
          if (att.id && att.id !== existingCanonicalId) {
            exportAttachmentIdRemap.set(att.id, existingCanonicalId);
          }
          continue;
        }
        seenAttachmentHashes.set(hash, att.id);
        attachments.push({
          id: att.id,
          name: att.name,
          type: att.type,
          size: att.size,
          dataBase64,
          hash,
          createdAt: att.createdAt,
        });
      } catch {}
    }
  }

  const remappedNotes = includeAttachments
    ? rewriteNotesAttachmentIds(allNotes, exportAttachmentIdRemap)
    : allNotes;
  const settings = collectExportSettings();
  const companyProfile = getCompanyProfile();
  const poReminderSettings = collectPOReminderSettingsForBackup();
  const manifest = buildBackupManifest(
    links,
    accounts,
    stores,
    remappedNotes,
    attachments,
    rawActivities,
    settings,
    purchaseOrders,
    companyProfile
  );

  const payload: FMBackupPayload = {
    links,
    accounts,
    stores,
    notes: remappedNotes,
    attachments,
    activities: rawActivities,
    poOrders: purchaseOrders,
    ...(poReminderSettings ? { poReminderSettings } : {}),
    ...(hasCompanyProfile(companyProfile) ? { companyProfile } : {}),
    settings,
    manifest,
  };

  const payloadStr = JSON.stringify(payload);
  const checksum = await sha256Hex(payloadStr);

  return {
    payloadStr,
    checksum,
    itemCounts: {
      links: links.length,
      accounts: accounts.length,
      stores: stores.length,
      notes: textNotes.length,
      todos: todoNotes.length,
      attachments: attachments.length,
      poOrders: purchaseOrders.length,
    },
  };
}

/**
 * Restore an encrypted in-browser auto-snapshot through the same verified, sanitized,
 * rollback-protected import pipeline used for .fmbackup files.
 */
async function restoreFromAutoSnapshot(
  snapshot: { payload: string; checksum: string; createdAt: string; counts?: Record<string, number> },
  options: Pick<BackupImportOptions, 'conflictStrategy' | 'restoreSettings'> = {
    conflictStrategy: 'overwrite',
    restoreSettings: true,
  },
  onProgress?: (msg: string) => void
): Promise<BackupImportResult> {
  const computedChecksum = await sha256Hex(snapshot.payload);
  if (!constantTimeEqual(computedChecksum.toLowerCase(), String(snapshot.checksum || '').toLowerCase())) {
    return {
      success: false,
      links: 0,
      accounts: 0,
      stores: 0,
      notes: 0,
      todos: 0,
      attachments: 0,
      skipped: 0,
      errors: ['Checksum của bản chụp tự động không khớp - khôi phục bị hủy để bảo vệ dữ liệu.'],
    };
  }

  const syntheticFile: FMBackupFile = {
    header: {
      version: FM_BACKUP_VERSION,
      appName: BUYO_BACKUP_APP_NAME,
      exportedAt: snapshot.createdAt || new Date().toISOString(),
      checksum: snapshot.checksum,
      encrypted: false,
      totalItems: {
        links: Number(snapshot.counts?.links ?? 0),
        accounts: Number(snapshot.counts?.accounts ?? 0),
        stores: Number(snapshot.counts?.stores ?? 0),
        notes: Number(snapshot.counts?.notes ?? 0),
        todos: Number(snapshot.counts?.todos ?? 0),
        attachments: Number(snapshot.counts?.attachments ?? 0),
        poOrders: Number(snapshot.counts?.poOrders ?? 0),
      },
    },
    payload: snapshot.payload,
  };

  return importFullBackup(syntheticFile, options, onProgress);
}

// ──────────────────────────────────────────────
// PUBLIC API (100% Local-First Export/Import)
// ──────────────────────────────────────────────
export const backupService = {
  exportFullBackup,
  importFullBackup,
  validateBackupFile,
  sanitizeNoteHTML,
  generateBackupPayload,
  restoreFromAutoSnapshot,
  buildBackupManifest,
};

// Register payload provider for AutoBackupManager (eliminates circular dynamic import warning)
registerSnapshotPayloadProvider(generateBackupPayload);
