import React from 'react';

import { noteService } from './noteService';
import { getActiveDbName, STORAGE_SYNC_EVENT } from './storage/indexedDb';
import { QuickNoteItem, TaskReminder, EmailProviderType } from '@/types/workspace';
import { useNoteStore } from '@/stores/note-store';
import { usePOStore } from '@/stores/po-store';
import { useSecurityStore } from '@/stores/security-store';
import { getPOReminderSettings, poService } from './poService';
import {
  addDaysToISO,
  computePOStatus,
  formatISODateVi,
  getVietnamCurrentMinuteOfDay,
  getVietnamTodayISO,
  stripPOPrefix,
} from './poDateUtils';
import type { POReminderSettings, PurchaseOrderRecord } from '@/types/po';
import {
  SFCheckmarkCircleFill,
  SFClockFill,
  SFExclamationmarkTriangleFill,
  SFShippingboxFill,
} from '@/components/ui/AppleIcon';
import { api, COLD_START_TIMEOUT_MS, formatApiErrorMessage, getFallbackApiBaseUrl, HttpError, isConfirmedMissingApiRoute } from '@/lib/api';
import { htmlToPlainText } from '@/lib/htmlText';

import {
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
  VAULT_V2_PREFIX,
} from './localSecretVault';
import toast from 'react-hot-toast';
import { logRecoveredError } from '@/lib/logger';
import { classifySmtpFailure, recordReminderEmailDelivery, type ReminderEmailDeliveryState } from './reminderDeliveryStatus';

const PREFERRED_EMAIL_KEY = 'fm_user_preferred_reminder_email';
const PREFERRED_PROVIDER_KEY = 'fm_user_preferred_email_provider';
const LOCAL_SMTP_KEY = 'fm_user_smtp_vault';
const REMINDER_LOCK_NAME = 'fm_workspace_reminder_check_lock';
const REMINDER_LEASE_KEY = 'fm_workspace_reminder_check_lease';
const REMINDER_FIRED_LOG_KEY = 'fm_workspace_reminder_fired_log';
const REMINDER_CHANNEL_NAME = 'fm_workspace_reminder_sync';
const LEASE_TTL_MS = 15000;
const FIRED_DEDUPE_TTL_MS = 10 * 60 * 1000;
const AUTHORITATIVE_SCAN_INTERVAL_MS = 60_000;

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
  } catch (err) { logRecoveredError('reminderService', err); }
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

// PO delivery reminders are scheduled by calendar day, not by a ten-minute
// interval. Retain scoped markers throughout the Vietnam day, including
// reloads and restoration of earlier PO data. Note reminders keep their TTL.
function isFiredMarkerCurrent(key: string, ts: number, now: number): boolean {
  if (!Number.isFinite(ts)) return false;
  if (key.startsWith('po:')) {
    const today = getVietnamTodayISO(new Date(now));
    if (key.startsWith('po:overdue_digest:')) return key.endsWith(`:${today}`);
    return getVietnamTodayISO(new Date(ts)) === today;
  }
  return now - ts < FIRED_DEDUPE_TTL_MS;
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
      if (typeof ts === 'number' && isFiredMarkerCurrent(k, ts, now)) {
        cleaned[k] = ts;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function writeFiredLog(log: Record<string, number>): void {
  try {
    localStorage.setItem(REMINDER_FIRED_LOG_KEY, JSON.stringify(log));
  } catch (err) { logRecoveredError('reminderService', err); }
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
  } catch {
    return null;
  }
}

async function saveLocalSmtp(config: StoredSmtpConfig): Promise<void> {
  try {
    await setCachedLocalSecret(LOCAL_SMTP_KEY, JSON.stringify(config));
  } catch (err) { logRecoveredError('reminderService', err); }
}

function removeLocalSmtp(): void {
  try {
    removeCachedLocalSecret(LOCAL_SMTP_KEY);
  } catch (err) { logRecoveredError('reminderService', err); }
}

function stripHtmlToText(html?: string | null): string {
  if (!html) return '';
  return htmlToPlainText(html, { blockSeparator: ' ' }).replace(/\s+/g, ' ').trim();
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
  try {
    const candidate = /^https?:\/\//i.test(baseUrl) ? baseUrl : `https://${baseUrl}`;
    const hostname = new URL(candidate).hostname.toLowerCase();
    return hostname === 'onrender.com' || hostname.endsWith('.onrender.com');
  } catch {
    return false;
  }
}

async function postSmtpEndpoint<T = Record<string, any>>(
  endpointPath: '/notifications/verify-smtp' | '/notifications/send-reminder-email',
  payload: Record<string, unknown>
): Promise<T> {
  const sameOriginUrl = `/api${endpointPath}`;
  const externalBase = getFallbackApiBaseUrl();
  // Render Free blocks outbound SMTP ports 465/587 and cold-starts slowly; never fall back to it for SMTP
  const canFallbackToExternal = Boolean(externalBase && !isRenderFreeHost(externalBase));
  const mayReplay = endpointPath === '/notifications/verify-smtp';

  try {
    const res = await api.post(sameOriginUrl, payload, {
      baseURL: '',
      timeout: 32000,
      suppressErrorToast: true,
      _usedFallbackBaseUrl: true,
      headers: { 'Content-Type': 'application/json' },
    });
    if (isJsonApiPayload(res.data) && typeof res.data.success === 'boolean') {
      return res.data as T;
    }
    // Same-origin returned non-JSON (e.g. SPA HTML fallback) - try external backend if configured
    if (!canFallbackToExternal || !mayReplay) {
      throw new Error('Chưa thể xác nhận gửi thư. Vui lòng kiểm tra thư đã gửi trước khi thử lại.');
    }
  } catch (err: unknown) {
    const axErr = err as HttpError<any>;
    const status = axErr?.response?.status;
    const data = axErr?.response?.data;

    // Real JSON API error from same-origin SMTP handler (e.g. 400 invalid App Password, 429 rate limit)
    if (isJsonApiPayload(data) && typeof data.success === 'boolean' && !isConfirmedMissingApiRoute(axErr)) {
      throw err;
    }
    // No external fallback available or non-fallback error (avoid hanging on Render Free)
    if (!canFallbackToExternal || (!mayReplay && !isConfirmedMissingApiRoute(axErr)) ||
        (status !== undefined && status !== 404 && status !== 405 && status < 500)) {
      throw err;
    }
  }

  const fallbackRes = await api.post(endpointPath, payload, {
    timeout: COLD_START_TIMEOUT_MS,
    suppressErrorToast: true,
    showWakeupToast: true,
    baseURL: externalBase ?? undefined,
  });
  if (!isJsonApiPayload(fallbackRes.data) || typeof fallbackRes.data.success !== 'boolean') {
    throw new Error('Chưa thể xác nhận gửi thư. Vui lòng kiểm tra thư đã gửi trước khi thử lại.');
  }
  return fallbackRes.data as T;
}

export class ReminderService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private isChecking = false;
  private readonly tabId = createTabId();
  private channel: BroadcastChannel | null = null;
  private recentlyFired = new Map<string, number>();
  private visibilityHandler: (() => void) | null = null;
  private storageHandler: ((event: Event) => void) | null = null;
  private nextAuthoritativeScanAt = 0;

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
            void usePOStore.getState().loadOrders({ silent: true, refresh: true }).catch(() => {});
          }
        }
      };
      this.channel = bc;
    } catch {
      this.channel = null;
    }
  }

  private closeBroadcastChannel(): void {
    if (!this.channel) return;
    try {
      this.channel.close();
    } catch (err) { logRecoveredError('reminderService', err); }
    this.channel = null;
  }

  private hasRecentlyFired(dedupeKey: string): boolean {
    const now = Date.now();
    const memTs = this.recentlyFired.get(dedupeKey);
    if (memTs !== undefined && isFiredMarkerCurrent(dedupeKey, memTs, now)) {
      return true;
    }
    const log = readFiredLog();
    const storedTs = log[dedupeKey];
    if (storedTs !== undefined && isFiredMarkerCurrent(dedupeKey, storedTs, now)) {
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
      if (!isFiredMarkerCurrent(k, ts, now)) {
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
    } catch (err) { logRecoveredError('reminderService', err); }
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
    } catch {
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
    } catch (err) { logRecoveredError('reminderService', err); }
  }

  private async withCrossTabLock(fn: () => Promise<void>): Promise<void> {
    if (
      typeof navigator !== 'undefined' &&
      'locks' in navigator &&
      navigator.locks &&
      typeof navigator.locks.request === 'function'
    ) {
      let callbackStarted = false;
      try {
        await navigator.locks.request(
          REMINDER_LOCK_NAME,
          { ifAvailable: true },
          async (lock) => {
            if (!lock) return;
            callbackStarted = true;
            await fn();
          }
        );
        return;
      } catch (error) {
        // A callback failure is not a lock acquisition failure. Do not replay
        // a potentially partially completed reminder scan.
        if (callbackStarted) throw error;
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
      const stored = getCachedLocalSecret(PREFERRED_EMAIL_KEY);
      if (stored) return stored;
      const userStr = localStorage.getItem('user');
      if (userStr) {
        const user = JSON.parse(userStr);
        if (user?.email) return user.email;
      }
      return '';
    } catch {
      return '';
    }
  }

  /**
   * Save user's preferred email (encrypted via localSecretVault AES-256-GCM)
   */
  setPreferredEmail(email: string): void {
    try {
      const trimmed = (email || '').trim();
      if (!trimmed) {
        removeCachedLocalSecret(PREFERRED_EMAIL_KEY);
      } else {
        void setCachedLocalSecret(PREFERRED_EMAIL_KEY, trimmed);
      }
    } catch (err) { logRecoveredError('reminderService', err); }
  }

  /**
   * Get preferred email client provider (stored for compatibility)
   */
  getPreferredProvider(): EmailProviderType {
    try {
      return (localStorage.getItem(PREFERRED_PROVIDER_KEY) as EmailProviderType) || 'gmail';
    } catch {
      return 'gmail';
    }
  }

  /**
   * Save preferred email client provider
   */
  setPreferredProvider(provider: EmailProviderType): void {
    try {
      localStorage.setItem(PREFERRED_PROVIDER_KEY, provider);
    } catch (err) { logRecoveredError('reminderService', err); }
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
    } catch (err) { logRecoveredError('reminderService', err); }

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
    mailType?: 'smtp_test' | 'overdue_urgent' | 'due_soon_today' | 'task_reminder' | 'note_reminder' | 'summary_digest';
    meta?: {
      category?: string;
      projectFolder?: string;
      itemCount?: number;
      priority?: 'low' | 'normal' | 'high' | 'urgent';
    };
  }): Promise<{ success: boolean; message?: string; configured?: boolean; deliveryState: Exclude<ReminderEmailDeliveryState, 'pending'> }> {
    const local = getLocalSmtp();
    if (!local || !local.user || !local.pass) {
      return {
        success: false,
        configured: false,
        deliveryState: 'failed',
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
      const resData = await postSmtpEndpoint<{ success?: boolean; message?: string; error?: string }>(
        '/notifications/send-reminder-email',
        payload
      );
      return {
        success: resData?.success === true,
        message: resData?.message || (resData?.success ? 'Đã gửi email thông báo thành công' : 'Máy chủ chưa xác nhận gửi email.'),
        deliveryState: resData?.success === true ? 'sent' : resData?.error === 'DeliveryUnconfirmed' ? 'unknown' : 'failed',
        configured: true,
      };
    } catch (err: unknown) {
      // HttpError.config can contain SMTP credentials; do not log the object.
      const safeError = err instanceof HttpError ? { code: err.code, status: err.response?.status } : { type: 'smtp_dispatch_error' };
      logRecoveredError('reminderService', safeError);
      const deliveryState = classifySmtpFailure(err instanceof HttpError ? err.response?.status : undefined, err instanceof HttpError ? err.response?.data?.error : undefined);
      return {
        success: false,
        configured: Boolean(local),
        deliveryState,
        message: deliveryState === 'unknown'
          ? 'Chưa thể xác nhận email đã được gửi hay chưa. Vui lòng kiểm tra thư đã gửi trước khi thử lại.'
          : formatApiErrorMessage(
              err,
              'Không thể kết nối máy chủ gửi email. Vui lòng kiểm tra lại mạng hoặc App Password.'
            ),
      };
    }
  }


  private async sendTrackedReminderEmail(dedupeKey: string, options: Parameters<ReminderService['sendAutomatedEmail']>[0]): Promise<void> {
    if (!options.to.trim()) {
      recordReminderEmailDelivery(dedupeKey, 'failed');
      toast.error('Không gửi được email nhắc việc: chưa có địa chỉ người nhận.');
      return;
    }
    // Keep the reminder's local firing marker separate from mail delivery.
    // In-flight records become unknown if the app closes before a response.
    recordReminderEmailDelivery(dedupeKey, 'pending');
    try {
      const result = await this.sendAutomatedEmail(options);
      recordReminderEmailDelivery(dedupeKey, result.deliveryState);
      if (result.deliveryState === 'sent') {
        toast.success('Đã gửi email nhắc việc.', { id: `email-delivery-${dedupeKey}` });
      } else {
        toast.error(result.deliveryState === 'unknown'
          ? 'Chưa xác nhận được email nhắc việc. Kiểm tra thư đã gửi trước khi thử lại.'
          : 'Email nhắc việc chưa gửi được. Kiểm tra Cài đặt → Gửi mail.',
          { id: `email-delivery-${dedupeKey}`, duration: 12000 });
      }
    } catch {
      recordReminderEmailDelivery(dedupeKey, 'unknown');
      toast.error('Chưa xác nhận được email nhắc việc. Không tự động gửi lại.');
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

    // The cached stores may not have loaded yet or may be stale.
    this.nextAuthoritativeScanAt = 0;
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
          this.nextAuthoritativeScanAt = 0;
          void this.checkDueReminders().catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }

    if (typeof window !== 'undefined' && !this.storageHandler) {
      this.storageHandler = (event) => {
        const domains = (event as CustomEvent<{ domains?: string[] }>).detail?.domains;
        if (domains && !domains.some((domain) => ['all', 'notes', 'po'].includes(domain))) return;
        // Coalesce writes received during a scan; the next visible tick is authoritative.
        this.nextAuthoritativeScanAt = 0;
      };
      window.addEventListener(STORAGE_SYNC_EVENT, this.storageHandler);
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
    if (this.storageHandler && typeof window !== 'undefined') {
      window.removeEventListener(STORAGE_SYNC_EVENT, this.storageHandler);
      this.storageHandler = null;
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
    } catch (err) { logRecoveredError('reminderService', err); }
  }

  async checkDueReminders(): Promise<void> {
    if (this.isChecking) return;
    // Security (SEC-05): never reveal note/PO reminders while the local screen shield is locked
    if (useSecurityStore.getState().isLocked) return;

    const authoritativeScan = Date.now() >= this.nextAuthoritativeScanAt;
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
      !authoritativeScan &&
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
        if (useSecurityStore.getState().isLocked) return;
        // Even empty cached stores cannot suppress checks forever (e.g. writes
        // from another tab with stale in-memory state or unavailable broadcasts).
        if (authoritativeScan) this.nextAuthoritativeScanAt = Date.now() + AUTHORITATIVE_SCAN_INTERVAL_MS;
        const notes = authoritativeScan || hasPendingNote || noteStoreState.loading ? await noteService.getAllNotes() : [];
        const now = Date.now();

        for (const note of notes) {
          if (useSecurityStore.getState().isLocked) return;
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
            if (useSecurityStore.getState().isLocked) return;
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
            this.nextAuthoritativeScanAt = 0;
            console.warn(`Error processing reminder for note ${note.id}:`, noteErr);
          }
        }

        // 3. Purchase Order (PO) delivery-date reminders
        if (!useSecurityStore.getState().isLocked) await this.checkDuePOReminders();
      });
    } catch (err) {
      this.nextAuthoritativeScanAt = 0;
      console.warn('Reminder check error:', err);
    } finally {
      this.isChecking = false;
    }
  }

  /**
   * Fire note-level reminder
   */
  async fireNoteReminder(note: QuickNoteItem, isOverdue = false): Promise<void> {
    if (useSecurityStore.getState().isLocked) return;
    const dedupeKey = `note:${note.id}:${note.reminderAt || ''}`;
    if (this.hasRecentlyFired(dedupeKey)) {
      return;
    }
    await noteService.saveNote({
      id: note.id,
      reminderCompleted: true,
    });
    this.markReminderFired(dedupeKey, note.id);
    await useNoteStore.getState().loadNotes().catch(() => {});
    if (useSecurityStore.getState().isLocked) return;

    playAppleChime();

    const titlePrefix = isOverdue ? 'Nhắc nhở quá hạn: ' : 'Nhắc nhở: ';
    const LOCKED_NOTE_MASK = '[Ghi chú đã khóa bằng mã PIN]';
    const plainContent = note.isLocked ? LOCKED_NOTE_MASK : stripHtmlToText(note.content);
    const safeNoteTitle = note.isLocked ? LOCKED_NOTE_MASK : (note.title || 'Ghi chú công việc');

    // 1. Desktop Notification
    const noteNotifTitle = `${titlePrefix}${safeNoteTitle}`;
    const noteNotifBody = note.isLocked
      ? LOCKED_NOTE_MASK
      : plainContent
      ? plainContent.slice(0, 140)
      : (isOverdue ? 'Công việc này đã quá hạn bạn đặt.' : 'Đã đến thời gian nhắc nhở công việc bạn đã đặt.');
    if (note.reminderNotifyDesktop !== false && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(noteNotifTitle, {
          body: noteNotifBody,
          icon: '/icon-192.png?v=7',
        });
        notif.onclick = () => {
          window.focus();
          useNoteStore.getState().openNote(note.id);
        };
      } catch (err) { logRecoveredError('reminderService', err); }
    }

    // 2. In-App Apple 2027 Dynamic Banner Alert
    toast(
      (t) => (
        <div className="flex items-center gap-3.5 w-[min(calc(100vw-48px),360px)]">
          <div
            aria-hidden="true"
            className={`w-10 h-10 rounded-[14px] flex items-center justify-center shrink-0 ${
              isOverdue
                ? 'bg-[#ff3b30]/12 text-[#d70015] dark:bg-[#ff453a]/18 dark:text-[#ff6961]'
                : 'bg-[#ff9500]/12 text-[#c93400] dark:bg-[#ff9f0a]/18 dark:text-[#ffb340]'
            }`}
          >
            {isOverdue ? <SFExclamationmarkTriangleFill size={19} /> : <SFClockFill size={19} />}
          </div>
          <div className="flex-1 min-w-0 space-y-0.5">
            <span
              className={`block text-[11.5px] font-semibold tracking-[-0.005em] leading-none ${
                isOverdue ? 'text-[#d70015] dark:text-[#ff6961]' : 'text-[#c93400] dark:text-[#ffb340]'
              }`}
            >
              {isOverdue ? 'Đã quá hạn' : 'Đến giờ nhắc hẹn'}
            </span>
            <p className="font-bold text-[14px] text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.015em] leading-snug truncate">
              {safeNoteTitle}
            </p>
            <p className="text-[12px] font-medium text-[#6e6e73] dark:text-[#98989d] leading-snug truncate">
              {plainContent ? plainContent.slice(0, 60) : 'Nhấp để mở xem chi tiết công việc'}
            </p>
          </div>
          <div className="flex items-center shrink-0 pl-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toast.dismiss(t.id);
                useNoteStore.getState().openNote(note.id);
              }}
              className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] active:scale-[0.96] transition-[background-color,transform] duration-hover cursor-pointer"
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
    if (note.reminderNotifyEmail) {
      void this.sendTrackedReminderEmail(dedupeKey, {
        to: targetEmail,
        subject: `${titlePrefix}${safeNoteTitle}`,
        content: plainContent ? plainContent.slice(0, 500) : 'Đã đến thời gian nhắc nhở công việc bạn đã hẹn.',
        noteTitle: safeNoteTitle,
        dueAt: note.reminderAt || undefined,
        mailType: isOverdue ? 'overdue_urgent' : 'note_reminder',
        meta: { category: 'Ghi chú nhanh', priority: isOverdue ? 'urgent' : 'normal' },
      });
    }
  }


  /**
   * Fire task-level reminder for a specific checklist item
   */
  async fireTaskReminder(note: QuickNoteItem, task: TaskReminder, isOverdue = false): Promise<void> {
    if (useSecurityStore.getState().isLocked) return;
    const dedupeKey = `task:${note.id}:${task.id}:${task.reminderAt || ''}`;
    if (this.hasRecentlyFired(dedupeKey)) {
      return;
    }
    this.markReminderFired(dedupeKey, note.id);

    playAppleChime();

    const titlePrefix = isOverdue ? 'Nhắc việc quá hạn: ' : 'Nhắc việc: ';
    const safeTaskText = note.isLocked ? '[Ghi chú đã khóa bằng mã PIN]' : task.taskText;
    const safeNoteTitle = note.isLocked ? '[Ghi chú đã khóa bằng mã PIN]' : (note.title || 'Ghi chú công việc');

    // 1. Desktop Notification
    const taskNotifTitle = `${titlePrefix}${safeTaskText}`;
    const taskNotifBody = note.isLocked
      ? '[Ghi chú đã khóa bằng mã PIN]'
      : `Ghi chú: "${safeNoteTitle}" • ${isOverdue ? 'Đầu việc này đã quá hạn!' : 'Đã đến giờ thực hiện.'}`;
    if (note.reminderNotifyDesktop !== false && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(taskNotifTitle, {
          body: taskNotifBody,
          icon: '/icon-192.png?v=7',
        });
        notif.onclick = () => {
          window.focus();
          useNoteStore.getState().openNote(note.id);
        };
      } catch (err) { logRecoveredError('reminderService', err); }
    }

    // 2. In-App Apple 2027 Dynamic Banner Alert
    toast(
      (t) => (
        <div className="flex items-center gap-3.5 w-[min(calc(100vw-48px),360px)]">
          <div
            aria-hidden="true"
            className={`w-10 h-10 rounded-[14px] flex items-center justify-center shrink-0 ${
              isOverdue
                ? 'bg-[#ff3b30]/12 text-[#d70015] dark:bg-[#ff453a]/18 dark:text-[#ff6961]'
                : 'bg-[#34c759]/12 text-[#248a3d] dark:bg-[#30d158]/18 dark:text-[#30d158]'
            }`}
          >
            {isOverdue ? <SFExclamationmarkTriangleFill size={19} /> : <SFCheckmarkCircleFill size={19} />}
          </div>
          <div className="flex-1 min-w-0 space-y-0.5">
            <span
              className={`block text-[11.5px] font-semibold tracking-[-0.005em] leading-none ${
                isOverdue ? 'text-[#d70015] dark:text-[#ff6961]' : 'text-[#248a3d] dark:text-[#30d158]'
              }`}
            >
              {isOverdue ? 'Việc đã quá hạn' : 'Việc cần làm'}
            </span>
            <p className="font-bold text-[14px] text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.015em] leading-snug truncate">
              {safeTaskText}
            </p>
            <p className="text-[12px] font-medium text-[#6e6e73] dark:text-[#98989d] leading-snug truncate">
              Trong: {safeNoteTitle}
            </p>
          </div>
          <div className="flex items-center shrink-0 pl-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toast.dismiss(t.id);
                useNoteStore.getState().openNote(note.id);
              }}
              className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] active:scale-[0.96] transition-[background-color,transform] duration-hover cursor-pointer"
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
    if (note.reminderNotifyEmail) {
      void this.sendTrackedReminderEmail(dedupeKey, {
        to: targetEmail,
        subject: `${titlePrefix}${safeTaskText}`,
        content: note.isLocked
          ? '[Ghi chú đã khóa bằng mã PIN] - Vui lòng mở Buyo và nhập mã PIN để xem chi tiết đầu việc.'
          : `Mục việc: "${task.taskText}" trong ghi chú "${safeNoteTitle}" đã đến hạn hoàn thành.`,
        noteTitle: safeNoteTitle,
        taskText: safeTaskText,
        dueAt: task.reminderAt || undefined,
        mailType: isOverdue ? 'overdue_urgent' : 'task_reminder',
        meta: { category: 'Đầu việc ghi chú', priority: isOverdue ? 'urgent' : 'high' },
      });
    }
  }

  /**
   * Scan open Purchase Orders for D-0 delivery day, D-1 heads-up, and D+1+ overdue digest
   */
  private async checkDuePOReminders(): Promise<void> {
    const settings = getPOReminderSettings();
    if (!settings.enabled) return;

    const dbName = getActiveDbName();
    let orders: PurchaseOrderRecord[];
    try {
      orders = await poService.getAllPOs();
    } catch {
      this.nextAuthoritativeScanAt = 0;
      return;
    }
    if (orders.length === 0 || useSecurityStore.getState().isLocked || getActiveDbName() !== dbName) return;

    const todayISO = getVietnamTodayISO();
    const tomorrowISO = addDaysToISO(todayISO, 1);
    const currentMinutes = getVietnamCurrentMinuteOfDay();
    const targetMinutes = settings.notifyHour * 60 + (settings.notifyMinute ?? 0);
    const overdueForDigest: PurchaseOrderRecord[] = [];
    const digestAlreadyMarked = orders.some(po => po.remindedAt?.lastOverdueDate === todayISO);

    for (const po of orders) {
      if (useSecurityStore.getState().isLocked) return;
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
        await this.firePOReminder(po, 'd0', settings, todayISO, dbName);
      }

      // 2. D-1: Heads-up reminder at 16:00+ the day before
      if (
        settings.notifyDMinus1 &&
        po.deliveryDate === tomorrowISO &&
        currentMinutes >= 16 * 60 &&
        !po.remindedAt?.dMinus1
      ) {
        await this.firePOReminder(po, 'dMinus1', settings, todayISO, dbName);
      }

      // 3. D+1+: Collect overdue POs for 1 daily consolidated digest
      if (
        settings.notifyOverdueDigest &&
        !digestAlreadyMarked &&
        status === 'overdue' &&
        currentMinutes >= targetMinutes &&
        po.remindedAt?.lastOverdueDate !== todayISO
      ) {
        overdueForDigest.push(po);
      }
    }

    if (overdueForDigest.length > 0) {
      await this.firePOOverdueDigest(overdueForDigest, todayISO, settings, dbName);
    }
  }

  private async firePOReminder(
    po: PurchaseOrderRecord,
    kind: 'd0' | 'dMinus1',
    settings: POReminderSettings,
    todayISO: string,
    dbName: string,
  ): Promise<void> {
    const allowed = () => !useSecurityStore.getState().isLocked && getActiveDbName() === dbName;
    if (!allowed()) return;
    const dedupeKey = `po:${encodeURIComponent(dbName)}:${po.id}:${kind}:${po.deliveryDate}`;
    if (this.hasRecentlyFired(dedupeKey)) return;
    const [claimed] = await poService.claimPOReminders([po], kind, todayISO, dbName, allowed);
    if (!claimed) return;
    po = claimed;
    this.markReminderFired(dedupeKey, po.id);
    if (!allowed()) return;
    await usePOStore.getState().loadOrders({ silent: true, refresh: true }).catch(() => {});
    if (!allowed()) return;

    const isToday = kind === 'd0';
    const cleanPoNumber = stripPOPrefix(po.poNumber);
    const heading = isToday
      ? `Hôm nay giao hàng: ${cleanPoNumber}`
      : `Ngày mai giao hàng: ${cleanPoNumber}`;
    const detail = `${po.vendorName || 'Nhà cung cấp'} · ${po.items.length} SKU · ${Math.round(po.grandTotal || 0).toLocaleString('vi-VN')} ₫`;

    const poBody = `${detail} - Kiểm tra hàng thực tế đã về kho chưa.`;
    if (settings.notifyDesktop && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(heading, {
          body: poBody,
          icon: '/icon-192.png?v=7',
        });
        notif.onclick = () => {
          window.focus();
          this.navigateToPO(po.id);
        };
      } catch (err) { logRecoveredError('reminderService', err); }
    }

    toast(
      (t) => (
        <div className="flex items-center gap-3.5 w-[min(calc(100vw-48px),360px)]">
          <div
            aria-hidden="true"
            className={`w-10 h-10 rounded-[14px] flex items-center justify-center shrink-0 ${
              isToday
                ? 'bg-[#ff9500]/12 text-[#c93400] dark:bg-[#ff9f0a]/18 dark:text-[#ffb340]'
                : 'bg-[#0071e3]/12 text-[#0071e3] dark:bg-[#0a84ff]/18 dark:text-[#4da6ff]'
            }`}
          >
            {isToday ? <SFClockFill size={19} /> : <SFShippingboxFill size={19} />}
          </div>
          <div className="flex-1 min-w-0 space-y-0.5">
            <span
              className={`block text-[11.5px] font-semibold tracking-[-0.005em] leading-none ${
                isToday ? 'text-[#c93400] dark:text-[#ffb340]' : 'text-[#0071e3] dark:text-[#4da6ff]'
              }`}
            >
              {isToday ? 'Đến ngày giao hàng PO' : 'Nhắc trước ngày giao PO'}
            </span>
            <p className="font-bold text-[14px] text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.015em] leading-snug truncate">
              {cleanPoNumber} · {po.vendorName || 'Nhà cung cấp'}
            </p>
            <p className="text-[12px] font-medium text-[#6e6e73] dark:text-[#98989d] leading-snug truncate">
              Giao {formatISODateVi(po.deliveryDate)} · {po.items.length} SKU · {Math.round(po.grandTotal || 0).toLocaleString('vi-VN')} ₫
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toast.dismiss(t.id);
              this.navigateToPO(po.id);
            }}
            className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] active:scale-[0.96] transition-[background-color,transform] duration-hover cursor-pointer shrink-0"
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
    if (settings.notifyEmail) {
      const folderName = po.folderId
        ? usePOStore.getState().folders.find((f) => f.id === po.folderId)?.name
        : undefined;
      void this.sendTrackedReminderEmail(dedupeKey, {
        to: targetEmail,
        subject: `[Buyo PO] ${heading}`,
        content: `Đơn mua hàng ${cleanPoNumber} (${po.vendorName}) có lịch giao hàng ngày ${formatISODateVi(po.deliveryDate)}. Tổng ${po.items.length} mặt hàng, giá trị ${Math.round(po.grandTotal || 0).toLocaleString('vi-VN')} ₫. Vui lòng kiểm tra hàng thực tế đã về kho chưa và cập nhật trạng thái trên Buyo.`,
        noteTitle: heading,
        dueAt: po.deliveryDate,
        mailType: 'due_soon_today',
        meta: {
          category: 'Đơn mua hàng (PO)',
          ...(folderName ? { projectFolder: folderName } : {}),
          itemCount: po.items.length,
          priority: 'high',
        },
      });
    }
  }

  private async firePOOverdueDigest(
    overdueList: PurchaseOrderRecord[],
    todayISO: string,
    settings: POReminderSettings,
    dbName: string,
  ): Promise<void> {
    const allowed = () => !useSecurityStore.getState().isLocked && getActiveDbName() === dbName;
    if (!allowed()) return;
    const dedupeKey = `po:overdue_digest:${encodeURIComponent(dbName)}:${todayISO}`;
    if (this.hasRecentlyFired(dedupeKey)) return;
    // Never publish a local firing marker before durable PO markers commit;
    // interrupted/quota-failed batches must be retryable without a partial digest.
    overdueList = await poService.claimPOReminders(overdueList, 'overdue', todayISO, dbName, allowed);
    if (!overdueList.length) return;
    this.markReminderFired(dedupeKey, overdueList[0].id);
    if (!allowed()) return;
    await usePOStore.getState().loadOrders({ silent: true, refresh: true }).catch(() => {});
    if (!allowed()) return;

    const count = overdueList.length;
    const preview = overdueList
      .slice(0, 3)
      .map((p) => `${stripPOPrefix(p.poNumber)} (${p.vendorName || 'NCC'})`)
      .join(', ');
    const heading = `${count} đơn PO quá hạn giao chưa xác nhận về`;

    const overdueBody = `${preview}${count > 3 ? ` và ${count - 3} đơn khác` : ''}`;
    if (settings.notifyDesktop && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const notif = new Notification(heading, {
          body: overdueBody,
          icon: '/icon-192.png?v=7',
        });
        notif.onclick = () => {
          window.focus();
          this.navigateToPO(overdueList.length === 1 ? overdueList[0].id : undefined);
        };
      } catch (err) { logRecoveredError('reminderService', err); }
    }

    toast(
      (t) => (
        <div className="flex items-center gap-3.5 w-[min(calc(100vw-48px),360px)]">
          <div
            aria-hidden="true"
            className="w-10 h-10 rounded-[14px] bg-[#ff3b30]/12 text-[#d70015] dark:bg-[#ff453a]/18 dark:text-[#ff6961] flex items-center justify-center shrink-0"
          >
            <SFExclamationmarkTriangleFill size={19} />
          </div>
          <div className="flex-1 min-w-0 space-y-0.5">
            <span className="block text-[11.5px] font-semibold tracking-[-0.005em] leading-none text-[#d70015] dark:text-[#ff6961]">
              Tổng hợp PO quá hạn
            </span>
            <p className="font-bold text-[14px] text-[#1d1d1f] dark:text-[#f5f5f7] tracking-[-0.015em] leading-snug truncate">
              {heading}
            </p>
            <p className="text-[12px] font-medium text-[#6e6e73] dark:text-[#98989d] leading-snug truncate">
              {preview}
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toast.dismiss(t.id);
              this.navigateToPO(overdueList.length === 1 ? overdueList[0].id : undefined);
            }}
            className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold bg-[#ff3b30] text-white hover:bg-[#e0332a] active:scale-[0.96] transition-[background-color,transform] duration-hover cursor-pointer shrink-0"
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
    if (settings.notifyEmail) {
      const lines = overdueList
        .map((p) => `- ${stripPOPrefix(p.poNumber)} | ${p.vendorName} | Hạn giao: ${formatISODateVi(p.deliveryDate)} | ${Math.round(p.grandTotal || 0).toLocaleString('vi-VN')} ₫`)
        .join('\n');
      void this.sendTrackedReminderEmail(dedupeKey, {
        to: targetEmail,
        subject: `[Buyo PO] ${heading}`,
        content: `Danh sách ${count} đơn mua hàng đã quá ngày giao dự kiến nhưng chưa xác nhận nhận hàng:\n${lines}`,
        noteTitle: heading,
        dueAt: todayISO,
        mailType: 'summary_digest',
        meta: { category: 'Tổng hợp PO quá hạn', itemCount: count, priority: 'urgent' },
      });
    }
  }
}

export const reminderService = new ReminderService();
