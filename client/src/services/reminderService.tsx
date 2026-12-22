import React from 'react';

import { noteService } from './noteService';
import { QuickNoteItem, TaskReminder, EmailProviderType } from '@/types/workspace';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { getPOReminderSettings, poService } from './poService';
import {
  addDaysToISO,
  computePOStatus,
  formatISODateVi,
  getVietnamCurrentMinuteOfDay,
  getVietnamTodayISO,
  stripPOPrefix,
} from './poParser';
import type { POReminderSettings, PurchaseOrderRecord } from '@/types/po';
import {
  SFClockFill,
  SFExclamationmarkTriangleFill,
  SFShippingboxFill,
} from '@/components/ui/AppleIcon';
import { api, COLD_START_TIMEOUT_MS, formatApiErrorMessage, getApiBaseUrl, HttpError } from '@/lib/api';
import {
  desktopSendNotification,
  desktopSendReminderEmail,
  desktopVerifySmtp,
  isTauriDesktop,
} from '@/lib/platform';
import {
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
  VAULT_V2_PREFIX,
} from './localSecretVault';
import toast from 'react-hot-toast';

const PREFERRED_EMAIL_KEY = 'fm_user_preferred_reminder_email';
const PREFERRED_PROVIDER_KEY = 'fm_user_preferred_email_provider';
const LOCAL_SMTP_KEY = 'fm_user_smtp_vault';
const REMINDER_LOCK_NAME = 'fm_workspace_reminder_check_lock';
const REMINDER_LEASE_KEY = 'fm_workspace_reminder_check_lease';
const REMINDER_FIRED_LOG_KEY = 'fm_workspace_reminder_fired_log';
const REMINDER_CHANNEL_NAME = 'fm_workspace_reminder_sync';
const LEASE_TTL_MS = 15000;
const FIRED_DEDUPE_TTL_MS = 10 * 60 * 1000;

interface ReminderLease {
  owner: string;
  expiresAt: number;
}

interface ReminderSyncMessage {
  type: 'REMINDER_FIRED';
  key: string;
  noteId: string;
  tabId: string;
  firedAt: number;
}

function createTabId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch (_) {}
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function readFiredLog(): Record<string, number> {
  try {
    const raw = localStorage.getItem(REMINDER_FIRED_LOG_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const cleaned: Record<string, number> = {};
    for (const [k, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && now - ts < FIRED_DEDUPE_TTL_MS) {
        cleaned[k] = ts;
      }
    }
    return cleaned;
  } catch (_) {
    return {};
  }
}

function writeFiredLog(log: Record<string, number>): void {
  try {
    localStorage.setItem(REMINDER_FIRED_LOG_KEY, JSON.stringify(log));
  } catch (_) {}
}

interface StoredSmtpConfig {
  user: string;
  pass: string;
  host: string;
  port: number;
  senderName: string;
  configured: boolean;
}

function getLocalSmtp(): StoredSmtpConfig | null {
  try {
    const cached = getCachedLocalSecret(LOCAL_SMTP_KEY);
    if (cached) {
      return JSON.parse(cached);
    }
    // Legacy plaintext fallback before vault hydration completes
    const raw = localStorage.getItem(LOCAL_SMTP_KEY);
    if (!raw || raw.startsWith(VAULT_V2_PREFIX) || raw.startsWith('fmv1:')) return null;
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

async function saveLocalSmtp(config: StoredSmtpConfig): Promise<void> {
  try {
    await setCachedLocalSecret(LOCAL_SMTP_KEY, JSON.stringify(config));
  } catch (_) {}
}

function removeLocalSmtp(): void {
  try {
    removeCachedLocalSecret(LOCAL_SMTP_KEY);
  } catch (_) {}
}

function stripHtmlToText(html?: string | null): string {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]*>?/gm, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Sound effects disabled per user request
 */
export const playAppleChime = () => {
  // Silent no-op: sound effects disabled across app
};

function isJsonApiPayload(data: unknown): data is Record<string, any> {
  return Boolean(data && typeof data === 'object' && !Array.isArray(data));
}

/**
 * Dispatch SMTP relay calls to same-origin `/api/notifications/*` first (Vercel Serverless Functions
 * allow outbound SMTP ports 465/587 with zero cold start, whereas Render Free blocks outbound SMTP).
 * Automatically falls back to `VITE_API_URL` only when same-origin `/api` is unavailable.
 */
function isRenderFreeHost(baseUrl: string): boolean {
  return /(^https?:\/\/)?[^/]*\.onrender\.com(\/|$)/i.test(baseUrl);
}

async function postSmtpEndpoint<T = Record<string, any>>(
  endpointPath: '/notifications/verify-smtp' | '/notifications/send-reminder-email',
  payload: Record<string, unknown>
): Promise<T> {
  if (isTauriDesktop()) {
    if (endpointPath === '/notifications/verify-smtp') {
      return desktopVerifySmtp<T>(payload);
    }
    return desktopSendReminderEmail<T>(payload);
  }
  const sameOriginUrl = `/api${endpointPath}`;
  const externalBase = getApiBaseUrl();
  // Render Free blocks outbound SMTP ports 465/587 and cold-starts slowly; never fall back to it for SMTP
  const canFallbackToExternal = externalBase !== '/api' && !isRenderFreeHost(externalBase);

  try {
    const res = await api.post(sameOriginUrl, payload, {
      baseURL: '',
      timeout: 32000,
      suppressErrorToast: true,
      _usedFallbackBaseUrl: true,
      headers: { 'Content-Type': 'application/json' },
    });
    if (isJsonApiPayload(res.data) && 'success' in res.data) {
      return res.data as T;
    }
    // Same-origin returned non-JSON (e.g. SPA HTML fallback) - try external backend if configured
    if (!canFallbackToExternal) {
      throw new Error('Máy chủ gửi thư chưa phản hồi đúng định dạng JSON.');
    }
  } catch (err: unknown) {
    const axErr = err as HttpError<any>;
    const status = axErr?.response?.status;
    const data = axErr?.response?.data;

    // Real JSON API error from same-origin SMTP handler (e.g. 400 invalid App Password, 429 rate limit)
    if (isJsonApiPayload(data) && 'success' in data) {
      throw err;
    }
    // No external fallback available or non-fallback error (avoid hanging on Render Free)
    if (!canFallbackToExternal || (status !== undefined && status !== 404 && status !== 405 && status < 500)) {
      throw err;
    }
  }

  const fallbackRes = await api.post(endpointPath, payload, {
    timeout: COLD_START_TIMEOUT_MS,
    suppressErrorToast: true,
    showWakeupToast: true,
  });
  return fallbackRes.data as T;
}

class ReminderService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private isChecking = false;
  private readonly tabId = createTabId();
  private channel: BroadcastChannel | null = null;
  private recentlyFired = new Map<string, number>();
  private visibilityHandler: (() => void) | null = null;

  private initBroadcastChannel(): void {
    if (this.channel || typeof BroadcastChannel === 'undefined') return;
    try {
      const bc = new BroadcastChannel(REMINDER_CHANNEL_NAME);
      bc.onmessage = (event: MessageEvent<ReminderSyncMessage>) => {
        const msg = event?.data;
        if (!msg || msg.tabId === this.tabId) return;
        if (msg.type === 'REMINDER_FIRED' && msg.key) {
          this.recentlyFired.set(msg.key, msg.firedAt || Date.now());
          void useNoteStore.getState().loadNotes().catch(() => {});
          if (msg.key.startsWith('po:')) {
            void usePOStore.getState().loadOrders({ silent: true }).catch(() => {});
          }
        }
      };
      this.channel = bc;
    } catch (_) {
      this.channel = null;
    }
  }

  private closeBroadcastChannel(): void {
    if (!this.channel) return;
    try {
      this.channel.close();
    } catch (_) {}
    this.channel = null;
  }

  private hasRecentlyFired(dedupeKey: string): boolean {
    const now = Date.now();
    const memTs = this.recentlyFired.get(dedupeKey);
    if (memTs && now - memTs < FIRED_DEDUPE_TTL_MS) {
      return true;
    }
    const log = readFiredLog();
    const storedTs = log[dedupeKey];
    if (storedTs && now - storedTs < FIRED_DEDUPE_TTL_MS) {
      this.recentlyFired.set(dedupeKey, storedTs);
      return true;
    }
    return false;
  }

  private markReminderFired(dedupeKey: string, noteId: string): void {
    const now = Date.now();
    this.recentlyFired.set(dedupeKey, now);
    // Prune stale in-memory entries
    for (const [k, ts] of this.recentlyFired.entries()) {
      if (now - ts >= FIRED_DEDUPE_TTL_MS) {
        this.recentlyFired.delete(k);
      }
    }
    const log = readFiredLog();
    log[dedupeKey] = now;
    writeFiredLog(log);

    try {
      this.channel?.postMessage({
        type: 'REMINDER_FIRED',
        key: dedupeKey,
        noteId,
        tabId: this.tabId,
        firedAt: now,
      } satisfies ReminderSyncMessage);
    } catch (_) {}
  }

  private tryAcquireStorageLease(): boolean {
    try {
      const now = Date.now();
      const raw = localStorage.getItem(REMINDER_LEASE_KEY);
      if (raw) {
        const existing = JSON.parse(raw) as Partial<ReminderLease>;
        if (
          existing &&
          typeof existing.expiresAt === 'number' &&
          existing.expiresAt > now &&
          existing.owner &&
          existing.owner !== this.tabId
        ) {
          return false;
        }
      }
      const nextLease: ReminderLease = {
        owner: this.tabId,
        expiresAt: now + LEASE_TTL_MS,
      };
      localStorage.setItem(REMINDER_LEASE_KEY, JSON.stringify(nextLease));
      // Re-read to reduce race window between concurrent tabs
      const verifyRaw = localStorage.getItem(REMINDER_LEASE_KEY);
      if (!verifyRaw) return false;
      const verified = JSON.parse(verifyRaw) as Partial<ReminderLease>;
      return verified?.owner === this.tabId;
    } catch (_) {
      return true;
    }
  }

  private releaseStorageLease(): void {
    try {
      const raw = localStorage.getItem(REMINDER_LEASE_KEY);
      if (!raw) return;
      const existing = JSON.parse(raw) as Partial<ReminderLease>;
      if (existing?.owner === this.tabId) {
        localStorage.removeItem(REMINDER_LEASE_KEY);
      }
    } catch (_) {}
  }

  private async withCrossTabLock(fn: () => Promise<void>): Promise<void> {
    if (
      typeof navigator !== 'undefined' &&
      'locks' in navigator &&
      navigator.locks &&
      typeof navigator.locks.request === 'function'
    ) {
      try {
        await navigator.locks.request(
          REMINDER_LOCK_NAME,
          { ifAvailable: true },
          async (lock) => {
            if (!lock) return;
            await fn();
          }
        );
        return;
      } catch (_) {
        // Fall through to localStorage lease fallback
      }
    }

    if (!this.tryAcquireStorageLease()) {
      return;
    }
    try {
      await fn();
    } finally {
      this.releaseStorageLease();
    }
  }

  /**
   * Request browser notification permission
   */
  async requestNotificationPermission(): Promise<boolean> {
    if (isTauriDesktop()) {
      return true;
    }
    if (!('Notification' in window)) {
      return false;
    }
    if (Notification.permission === 'granted') {
      return true;
    }
    if (Notification.permission !== 'denied') {
      const permission = await Notification.requestPermission();
      return permission === 'granted';
    }
    return false;
  }

  /**
   * Get user's preferred email from storage (defaults to user's specified email)
   */
  getPreferredEmail(): string {
    try {
      const stored = localStorage.getItem(PREFERRED_EMAIL_KEY);
      if (stored) return stored;
      const userStr = localStorage.getItem('user');
      if (userStr) {
        const user = JSON.parse(userStr);
        if (user?.email) return user.email;
      }
      return '';
    } catch (_) {
      return '';
    }
  }

  /**
   * Save user's preferred email
   */
  setPreferredEmail(email: string): void {
    try {
      localStorage.setItem(PREFERRED_EMAIL_KEY, email);
    } catch (_) {}
  }

  /**
   * Get preferred email client provider (stored for compatibility)
   */
  getPreferredProvider(): EmailProviderType {
    try {
      return (localStorage.getItem(PREFERRED_PROVIDER_KEY) as EmailProviderType) || 'gmail';
    } catch (_) {
      return 'gmail';
    }
  }

  /**
   * Save preferred email client provider
   */
  setPreferredProvider(provider: EmailProviderType): void {
    try {
      localStorage.setItem(PREFERRED_PROVIDER_KEY, provider);
    } catch (_) {}
  }

  /**
   * Get SMTP configuration status (Checking both local vault and serverless endpoint)
   */
  async getSmtpStatus(): Promise<{
    configured: boolean;
    smtpHost?: string;
    smtpPort?: number;
    smtpUser?: string | null;
    fullUser?: string | null;
    senderName?: string;
  }> {
    const local = getLocalSmtp();

    if (local && local.user) {
      const maskedUser = local.user.replace(/^(.)(.*)(@.*)$/, (_, first, mid, last) => 
        `${first}${'*'.repeat(Math.max(mid.length, 3))}${last}`
      );
      return {
        configured: true,
        smtpHost: local.host || 'smtp.gmail.com',
        smtpPort: local.port || 587,
        smtpUser: maskedUser,
        fullUser: local.user,
        senderName: local.senderName || 'Buyo • Trợ lý Thu mua',
      };
    }

    try {
      const res = await api.get('/notifications/smtp-status', { suppressErrorToast: true });
      if (res.data?.configured) {
        return {
          configured: true,
          smtpHost: res.data?.smtpHost,
          smtpPort: res.data?.smtpPort,
          smtpUser: res.data?.smtpUser,
          fullUser: res.data?.fullUser,
          senderName: res.data?.senderName,
        };
      }
    } catch (_) {}

    return { configured: false };
  }

  /**
   * Save and verify SMTP configuration
   */
  async configureSmtp(config: {
    user: string;
    pass?: string;
    host?: string;
    port?: number;
    senderName?: string;
  }): Promise<{ success: boolean; message: string; configured?: boolean }> {
    const existingLocal = getLocalSmtp();
    const cleanUser = config.user.trim();
    const rawPass = (config.pass || '').trim().replace(/\s+/g, '');
    const canReuseSavedPass =
      !rawPass &&
      Boolean(existingLocal?.pass) &&
      existingLocal?.user?.trim().toLowerCase() === cleanUser.toLowerCase();
    const cleanPass = rawPass || (canReuseSavedPass ? existingLocal!.pass : '');

    if (!cleanPass) {
      return {
        success: false,
        message: 'Vui lòng nhập Mật khẩu ứng dụng (Google App Password 16 ký tự).',
      };
    }

    const cleanHost = config.host || 'smtp.gmail.com';
    const cleanPort = Number(config.port) || 465;
    const cleanSender = config.senderName || 'Buyo • Trợ lý Thu mua';

    // 1. Verify credentials live against SMTP relay (same-origin Vercel Function first -> Render fallback)
    let verifiedPort = cleanPort;
    try {
      const verifyRes = await postSmtpEndpoint<{ success?: boolean; smtpPort?: number }>(
        '/notifications/verify-smtp',
        {
          user: cleanUser,
          pass: cleanPass,
          host: cleanHost,
          port: cleanPort,
          senderName: cleanSender,
        }
      );
      if (verifyRes?.smtpPort && Number.isFinite(verifyRes.smtpPort)) {
        verifiedPort = verifyRes.smtpPort;
      }
    } catch (verifyErr: unknown) {
      return {
        success: false,
        message: formatApiErrorMessage(
          verifyErr,
          'Xác thực tài khoản gửi email thất bại. Vui lòng kiểm tra lại Google App Password.'
        ),
      };
    }

    // 2. Verified successfully! Await encrypted vault persistence before reporting success
    await saveLocalSmtp({
      user: cleanUser,
      pass: cleanPass,
      host: cleanHost,
      port: verifiedPort,
      senderName: cleanSender,
      configured: true,
    });

    return {
      success: true,
      message: 'Cấu hình SMTP thành công! Đã xác thực và lưu cục bộ trên trình duyệt.',
      configured: true,
    };
  }

  /**
   * Disconnect / Remove SMTP configuration
   */
  async disconnectSmtp(): Promise<{ success: boolean; message: string }> {
    removeLocalSmtp();
    return {
      success: true,
      message: 'Đã gỡ cấu hình gửi thư cục bộ',
    };
  }

  /**
   * Send automated system email notification via stateless backend relay
   */
  async sendAutomatedEmail(options: {
    to: string;
    subject?: string;
    content?: string;
    noteTitle?: string;
    taskText?: string;
    dueAt?: string | null;
  }): Promise<{ success: boolean; message?: string; configured?: boolean }> {
    const local = getLocalSmtp();
    if (!local || !local.user || !local.pass) {
      return {
        success: false,
        configured: false,
        message: 'Chưa có thông tin Gmail và Mật khẩu ứng dụng trong Cài đặt → Gửi mail.',
      };
    }
    try {
      const payload = {
        ...options,
        dueAt: options.dueAt || undefined,
        smtpConfig: {
          ...local,
          port: local.port || 465,
        },
      };
      const resData = await postSmtpEndpoint<{ success?: boolean; message?: string }>(
        '/notifications/send-reminder-email',
        payload
      );
      return {
        success: resData?.success ?? true,
        message: resData?.message || 'Đã gửi email thông báo thành công',
        configured: true,
      };
    } catch (err: unknown) {
      console.warn('sendAutomatedEmail dispatch error:', err);
      return {
        success: false,
        configured: Boolean(local),
        message: formatApiErrorMessage(
          err,
          'Không thể kết nối máy chủ gửi email. Vui lòng kiểm tra lại mạng hoặc App Password.'
        ),
      };
    }
  }

  /**
   * Start background monitoring
   */
  startMonitoring(): () => void {
    this.initBroadcastChannel();

    if (this.timer) {
      return () => this.stopMonitoring();
    }

    // Check immediately on startup
    void this.checkDueReminders().catch(() => {});

    // Check every 20 seconds only while tab is visible (visibilitychange re-checks immediately on return)
    this.timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void this.checkDueReminders().catch(() => {});
    }, 20000);

    // Re-check immediately when returning from a background/sleeping tab
    if (typeof document !== 'undefined' && !this.visibilityHandler) {
      this.visibilityHandler = () => {
        if (document.visibilityState === 'visible') {
          void this.checkDueReminders().catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }

    return () => this.stopMonitoring();
  }

  /**
   * Stop background monitoring
   */
  stopMonitoring(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    this.closeBroadcastChannel();
  }

  /**
   * Scan for notes and individual checklist items that have reached reminder time
   */
  private navigateToPO(poId?: string): void {
    try {
      const target = poId ? `/purchase-orders?po=${encodeURIComponent(poId)}` : '/purchase-orders';
      if (typeof window !== 'undefined') {
        window.history.pushState({}, '', target);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    } catch (_) {}
  }

  async checkDueReminders(): Promise<void> {
    if (this.isChecking) return;

    // Zero-IO fast path: skip opening IndexedDB every 20s when neither notes nor POs have active reminders
    const noteStoreState = useNoteStore.getState();
    const poStoreState = usePOStore.getState();
    const poSettings = getPOReminderSettings();
    const hasPendingNote = noteStoreState.notes.some(
      (n) =>
        (Boolean(n.reminderAt) && !n.reminderCompleted) ||
        (Array.isArray(n.taskReminders) &&
          n.taskReminders.some((tr) => Boolean(tr.reminderAt) && !tr.reminderCompleted))
    );
    const hasPendingPO =
      poSettings.enabled &&
      poStoreState.orders.some((p) => p.status === 'scheduled' || p.status === 'partially_received');

    if (
      !noteStoreState.loading &&
      poStoreState.initialized &&
      !hasPendingNote &&
      !hasPendingPO
    ) {
      return;
    }

    this.isChecking = true;

    try {
      await this.withCrossTabLock(async () => {
        const notes = hasPendingNote || noteStoreState.loading ? await noteService.getAllNotes() : [];
        const now = Date.now();

        for (const note of notes) {
          try {
            // 1. Note-level reminder check
            if (note.reminderAt && !note.reminderCompleted) {
              const reminderTime = new Date(note.reminderAt).getTime();
              if (reminderTime <= now) {
                const isOverdue = now - reminderTime > 4 * 60 * 60 * 1000;
                await this.fireNoteReminder(note, isOverdue);
              }
            }

            // 2. Checklist task-level reminders check
            if (note.taskReminders && note.taskReminders.length > 0) {
              const dueTasks: Array<{ task: TaskReminder; isOverdue: boolean }> = [];
              for (const tr of note.taskReminders) {
                if (tr.reminderAt && !tr.reminderCompleted) {
                  const reminderTime = new Date(tr.reminderAt).getTime();
                  if (reminderTime <= now) {
                    const isOverdue = now - reminderTime > 4 * 60 * 60 * 1000;
                    tr.reminderCompleted = true;
                    dueTasks.push({ task: tr, isOverdue });
                  }
                }
              }
              if (dueTasks.length > 0) {
                // Persist completion before firing notifications/emails so other tabs never re-fire
                await noteService.saveNote({
                  id: note.id,
                  taskReminders: note.taskReminders,
                });
                await useNoteStore.getState().loadNotes().catch(() => {});
                for (const { task, isOverdue } of dueTasks) {
                  await this.fireTaskReminder(note, task, isOverdue);
                }
              }
            }
          } catch (noteErr) {
            console.warn(`Error processing reminder for note ${note.id}:`, noteErr);
          }
        }

        // 3. Purchase Order (PO) delivery-date reminders
        await this.checkDuePOReminders();
      });
    } catch (err) {
      console.warn('Reminder check error:', err);
    } finally {
      this.isChecking = false;
    }
  }

  /**
   * Fire note-level reminder
   */
  async fireNoteReminder(note: QuickNoteItem, isOverdue = false): Promise<void> {
    const dedupeKey = `note:${note.id}:${note.reminderAt || ''}`;
    if (this.hasRecentlyFired(dedupeKey)) {
      return;
    }
    this.markReminderFired(dedupeKey, note.id);

    await noteService.saveNote({
      id: note.id,
      reminderCompleted: true,
    });
    await useNoteStore.getState().loadNotes().catch(() => {});

    playAppleChime();

    const titlePrefix = isOverdue ? '⚠️ Nhắc nhở quá hạn: ' : '⏰ Nhắc nhở: ';
    const plainContent = stripHtmlToText(note.content);

    // 1. Desktop Notification
    const noteNotifTitle = `${titlePrefix}${note.title || 'Ghi chú công việc'}`;
    const noteNotifBody = plainContent ? plainContent.slice(0, 140) : (isOverdue ? 'Công việc này đã quá hạn bạn đặt.' : 'Đã đến thời gian nhắc nhở công việc bạn đã đặt.');
    if (note.reminderNotifyDesktop !== false && isTauriDesktop()) {
      void desktopSendNotification(noteNotifTitle, noteNotifBody);
    } else if (note.reminderNotifyDesktop !== false && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(noteNotifTitle, {
          body: noteNotifBody,
          icon: '/logo.png?v=4',
        });
        notif.onclick = () => {
          window.focus();
          useNoteStore.getState().openNote(note.id);
        };
      } catch (_) {}
    }

    // 2. In-App Apple HUD Alert
    toast(
      (t) => (
        <div className="flex items-center gap-3 p-1">
          <div className={`w-9 h-9 rounded-2xl ${isOverdue ? 'bg-rose-500/15 border-rose-500/25 text-rose-600' : 'bg-amber-500/15 border-amber-500/25 text-amber-600'} border flex items-center justify-center shrink-0 shadow-xs`}>
            {isOverdue ? '⚠️' : '⏰'}
          </div>
          <div className="flex-1 min-w-0">
            <span className={`text-[11px] font-semibold ${isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {isOverdue ? 'Đã quá hạn' : 'Đến giờ nhắc hẹn'}
            </span>
            <p className="font-bold text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
              {note.title || 'Ghi chú công việc'}
            </p>
            <p className="text-[11.5px] text-[#86868b] dark:text-[#a1a1a6] truncate">
              {plainContent ? plainContent.slice(0, 60) : 'Nhấp để mở xem chi tiết công việc'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                toast.dismiss(t.id);
                useNoteStore.getState().openNote(note.id);
              }}
              className="px-3 py-1 rounded-full text-[11.5px] font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] transition-colors cursor-pointer"
            >
              Mở xem
            </button>
          </div>
        </div>
      ),
      {
        id: `reminder-${note.id}`,
        duration: 12000,
      }
    );

    // 3. Automated Email Notification
    const targetEmail = (note.reminderEmail && note.reminderEmail.trim()) || this.getPreferredEmail();
    if (note.reminderNotifyEmail && targetEmail) {
      this.sendAutomatedEmail({
        to: targetEmail,
        subject: `${titlePrefix}${note.title || 'Ghi chú công việc'}`,
        content: plainContent ? plainContent.slice(0, 500) : 'Đã đến thời gian nhắc nhở công việc bạn đã hẹn.',
        noteTitle: note.title || 'Ghi chú công việc',
        dueAt: note.reminderAt || undefined,
      }).then((res) => {
        if (res.success) {
          toast.success(`📧 Đã gửi email nhắc việc tới ${targetEmail}`, { id: `email-sent-${note.id}` });
        }
      }).catch((err) => {
        console.warn('Auto send note reminder email failed:', err);
      });
    }
  }


  /**
   * Fire task-level reminder for a specific checklist item
   */
  async fireTaskReminder(note: QuickNoteItem, task: TaskReminder, isOverdue = false): Promise<void> {
    const dedupeKey = `task:${note.id}:${task.id}:${task.reminderAt || ''}`;
    if (this.hasRecentlyFired(dedupeKey)) {
      return;
    }
    this.markReminderFired(dedupeKey, note.id);

    playAppleChime();

    const titlePrefix = isOverdue ? '⚠️ Nhắc việc quá hạn: ' : '⏰ Nhắc việc: ';

    // 1. Desktop Notification
    const taskNotifTitle = `${titlePrefix}${task.taskText}`;
    const taskNotifBody = `Ghi chú: "${note.title || 'Ghi chú mới'}" • ${isOverdue ? 'Đầu việc này đã quá hạn!' : 'Đã đến giờ thực hiện.'}`;
    if (note.reminderNotifyDesktop !== false && isTauriDesktop()) {
      void desktopSendNotification(taskNotifTitle, taskNotifBody);
    } else if (note.reminderNotifyDesktop !== false && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(taskNotifTitle, {
          body: taskNotifBody,
          icon: '/logo.png?v=4',
        });
        notif.onclick = () => {
          window.focus();
          useNoteStore.getState().openNote(note.id);
        };
      } catch (_) {}
    }

    // 2. In-App Apple HUD Alert
    toast(
      (t) => (
        <div className="flex items-center gap-3 p-1">
          <div className={`w-9 h-9 rounded-2xl ${isOverdue ? 'bg-rose-500/15 border-rose-500/25 text-rose-600' : 'bg-emerald-500/15 border-emerald-500/25 text-emerald-600'} border flex items-center justify-center shrink-0 shadow-xs`}>
            {isOverdue ? '⚠️' : '☑️'}
          </div>
          <div className="flex-1 min-w-0">
            <span className={`text-[11px] font-semibold ${isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              {isOverdue ? 'Việc đã quá hạn' : 'Việc cần làm'}
            </span>
            <p className="font-bold text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
              {task.taskText}
            </p>
            <p className="text-[11px] text-[#86868b] dark:text-[#a1a1a6] truncate">
              Trong: {note.title || 'Ghi chú mới'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                toast.dismiss(t.id);
                useNoteStore.getState().openNote(note.id);
              }}
              className="px-3 py-1 rounded-full text-[11.5px] font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] transition-colors cursor-pointer"
            >
              Mở note
            </button>
          </div>
        </div>
      ),
      {
        id: `task-reminder-${note.id}-${task.id}`,
        duration: 12000,
      }
    );

    // 3. Automated Email Notification
    const targetEmail = (note.reminderEmail && note.reminderEmail.trim()) || this.getPreferredEmail();
    if (note.reminderNotifyEmail && targetEmail) {
      this.sendAutomatedEmail({
        to: targetEmail,
        subject: `${titlePrefix}${task.taskText}`,
        content: `Mục việc: "${task.taskText}" trong ghi chú "${note.title || 'Ghi chú công việc'}" đã đến hạn hoàn thành.`,
        noteTitle: note.title || 'Ghi chú công việc',
        taskText: task.taskText,
        dueAt: task.reminderAt || undefined,
      }).then((res) => {
        if (res.success) {
          toast.success(`📧 Đã gửi email nhắc việc tới ${targetEmail}`, { id: `email-sent-task-${task.id}` });
        }
      }).catch((err) => {
        console.warn('Auto send task reminder email failed:', err);
      });
    }
  }

  /**
   * Scan open Purchase Orders for D-0 delivery day, D-1 heads-up, and D+1+ overdue digest
   */
  private async checkDuePOReminders(): Promise<void> {
    const settings = getPOReminderSettings();
    if (!settings.enabled) return;

    let orders: PurchaseOrderRecord[];
    try {
      orders = await poService.getAllPOs();
    } catch {
      return;
    }
    if (orders.length === 0) return;

    const todayISO = getVietnamTodayISO();
    const tomorrowISO = addDaysToISO(todayISO, 1);
    const currentMinutes = getVietnamCurrentMinuteOfDay();
    const targetMinutes = settings.notifyHour * 60 + (settings.notifyMinute ?? 0);
    const nowISO = new Date().toISOString();

    const overdueForDigest: PurchaseOrderRecord[] = [];

    for (const po of orders) {
      if (po.status !== 'scheduled' && po.status !== 'partially_received') continue;
      if (!po.deliveryDate) continue;

      const status = computePOStatus(po, todayISO);

      // 1. D-0: Delivery day reminder
      if (
        settings.notifyOnDeliveryDay &&
        status === 'due_today' &&
        currentMinutes >= targetMinutes &&
        !po.remindedAt?.d0
      ) {
        await this.firePOReminder(po, 'd0', settings, nowISO);
      }

      // 2. D-1: Heads-up reminder at 16:00+ the day before
      if (
        settings.notifyDMinus1 &&
        po.deliveryDate === tomorrowISO &&
        currentMinutes >= 16 * 60 &&
        !po.remindedAt?.dMinus1
      ) {
        await this.firePOReminder(po, 'dMinus1', settings, nowISO);
      }

      // 3. D+1+: Collect overdue POs for 1 daily consolidated digest
      if (
        settings.notifyOverdueDigest &&
        status === 'overdue' &&
        currentMinutes >= targetMinutes &&
        po.remindedAt?.lastOverdueDate !== todayISO
      ) {
        overdueForDigest.push(po);
      }
    }

    if (overdueForDigest.length > 0) {
      await this.firePOOverdueDigest(overdueForDigest, todayISO, settings);
    }
  }

  private async firePOReminder(
    po: PurchaseOrderRecord,
    kind: 'd0' | 'dMinus1',
    settings: POReminderSettings,
    nowISO: string
  ): Promise<void> {
    const dedupeKey = `po:${po.id}:${kind}:${po.deliveryDate}`;
    if (this.hasRecentlyFired(dedupeKey)) return;
    this.markReminderFired(dedupeKey, po.id);

    // Persist reminder marker BEFORE showing toast/email so concurrent tabs never double-fire
    await poService.updatePO(po.id, {
      remindedAt: {
        ...(po.remindedAt || {}),
        ...(kind === 'd0' ? { d0: nowISO } : { dMinus1: nowISO }),
      },
    });
    await usePOStore.getState().loadOrders({ silent: true }).catch(() => {});

    const isToday = kind === 'd0';
    const cleanPoNumber = stripPOPrefix(po.poNumber);
    const heading = isToday
      ? `Hôm nay giao hàng: ${cleanPoNumber}`
      : `Ngày mai giao hàng: ${cleanPoNumber}`;
    const detail = `${po.vendorName || 'Nhà cung cấp'} · ${po.items.length} SKU · ${Math.round(po.grandTotal || 0).toLocaleString('vi-VN')} ₫`;

    const poBody = `${detail} - Kiểm tra hàng thực tế đã về kho chưa.`;
    if (settings.notifyDesktop && isTauriDesktop()) {
      void desktopSendNotification(heading, poBody);
    } else if (settings.notifyDesktop && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(heading, {
          body: poBody,
          icon: '/logo.png?v=4',
        });
        notif.onclick = () => {
          window.focus();
          this.navigateToPO(po.id);
        };
      } catch (_) {}
    }

    toast(
      (t) => (
        <div className="flex items-center gap-3 p-1">
          <div className={`w-9 h-9 rounded-2xl border flex items-center justify-center shrink-0 shadow-xs ${isToday ? 'bg-amber-500/15 border-amber-500/25 text-amber-600 dark:text-amber-400' : 'bg-[#0071e3]/12 border-[#0071e3]/25 text-[#0071e3] dark:text-[#4da6ff]'}`}>
            {isToday ? <SFClockFill size={16} /> : <SFShippingboxFill size={16} />}
          </div>
          <div className="flex-1 min-w-0">
            <span className={`text-[11px] font-semibold ${isToday ? 'text-amber-600 dark:text-amber-400' : 'text-[#0071e3] dark:text-[#4da6ff]'}`}>
              {isToday ? 'Đến ngày giao hàng PO' : 'Nhắc trước ngày giao PO'}
            </span>
            <p className="font-semibold text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
              {cleanPoNumber} · {po.vendorName || 'Nhà cung cấp'}
            </p>
            <p className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate">
              Giao {formatISODateVi(po.deliveryDate)} · {po.items.length} SKU · {Math.round(po.grandTotal || 0).toLocaleString('vi-VN')} ₫
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              toast.dismiss(t.id);
              this.navigateToPO(po.id);
            }}
            className="px-3 py-1 rounded-full text-[11.5px] font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] transition-colors cursor-pointer shrink-0"
          >
            Kiểm tra
          </button>
        </div>
      ),
      {
        id: `po-reminder-${po.id}-${kind}`,
        duration: 14000,
      }
    );

    const targetEmail = (settings.recipientEmail && settings.recipientEmail.trim()) || this.getPreferredEmail();
    if (settings.notifyEmail && targetEmail) {
      void this.sendAutomatedEmail({
        to: targetEmail,
        subject: `[Buyo PO] ${heading}`,
        content: `Đơn mua hàng ${cleanPoNumber} (${po.vendorName}) có lịch giao hàng ngày ${formatISODateVi(po.deliveryDate)}. Tổng ${po.items.length} mặt hàng, giá trị ${Math.round(po.grandTotal || 0).toLocaleString('vi-VN')} ₫. Vui lòng kiểm tra hàng thực tế đã về kho chưa và cập nhật trạng thái trên Buyo.`,
        noteTitle: heading,
        dueAt: po.deliveryDate,
      }).catch(() => {});
    }
  }

  private async firePOOverdueDigest(
    overdueList: PurchaseOrderRecord[],
    todayISO: string,
    settings: POReminderSettings
  ): Promise<void> {
    const dedupeKey = `po:overdue_digest:${todayISO}`;
    if (this.hasRecentlyFired(dedupeKey)) return;
    this.markReminderFired(dedupeKey, overdueList[0].id);

    for (const po of overdueList) {
      await poService.updatePO(po.id, {
        remindedAt: {
          ...(po.remindedAt || {}),
          lastOverdueDate: todayISO,
        },
      });
    }
    await usePOStore.getState().loadOrders({ silent: true }).catch(() => {});

    const count = overdueList.length;
    const preview = overdueList
      .slice(0, 3)
      .map((p) => `${stripPOPrefix(p.poNumber)} (${p.vendorName || 'NCC'})`)
      .join(', ');
    const heading = `${count} đơn PO quá hạn giao chưa xác nhận về`;

    const overdueBody = `${preview}${count > 3 ? ` và ${count - 3} đơn khác` : ''}`;
    if (settings.notifyDesktop && isTauriDesktop()) {
      void desktopSendNotification(heading, overdueBody);
    } else if (settings.notifyDesktop && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(heading, {
          body: overdueBody,
          icon: '/logo.png?v=4',
        });
        notif.onclick = () => {
          window.focus();
          this.navigateToPO(overdueList.length === 1 ? overdueList[0].id : undefined);
        };
      } catch (_) {}
    }

    toast(
      (t) => (
        <div className="flex items-center gap-3 p-1">
          <div className="w-9 h-9 rounded-2xl bg-rose-500/15 border border-rose-500/25 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 shadow-xs">
            <SFExclamationmarkTriangleFill size={16} />
          </div>
          <div className="flex-1 min-w-0">
            <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              Tổng hợp PO quá hạn
            </span>
            <p className="font-semibold text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
              {heading}
            </p>
            <p className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate">
              {preview}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              toast.dismiss(t.id);
              this.navigateToPO(overdueList.length === 1 ? overdueList[0].id : undefined);
            }}
            className="px-3 py-1 rounded-full text-[11.5px] font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors cursor-pointer shrink-0"
          >
            Xem ngay
          </button>
        </div>
      ),
      {
        id: `po-overdue-digest-${todayISO}`,
        duration: 16000,
      }
    );

    const targetEmail = (settings.recipientEmail && settings.recipientEmail.trim()) || this.getPreferredEmail();
    if (settings.notifyEmail && targetEmail) {
      const lines = overdueList
        .map((p) => `- ${stripPOPrefix(p.poNumber)} | ${p.vendorName} | Hạn giao: ${formatISODateVi(p.deliveryDate)} | ${Math.round(p.grandTotal || 0).toLocaleString('vi-VN')} ₫`)
        .join('\n');
      void this.sendAutomatedEmail({
        to: targetEmail,
        subject: `[Buyo PO] ${heading}`,
        content: `Danh sách ${count} đơn mua hàng đã quá ngày giao dự kiến nhưng chưa xác nhận nhận hàng:\n${lines}`,
        noteTitle: heading,
        dueAt: todayISO,
      }).catch(() => {});
    }
  }
}

export const reminderService = new ReminderService();
