/** Minimal local delivery ledger: no recipient, title, content, or SMTP credentials. */
export type ReminderEmailDeliveryState = 'pending' | 'sent' | 'failed' | 'unknown';
export interface ReminderEmailDelivery {
  key: string;
  state: ReminderEmailDeliveryState;
  updatedAt: number;
}
const STORAGE_KEY = 'buyo_reminder_email_delivery_v1';
export const REMINDER_EMAIL_DELIVERY_EVENT = 'buyo:reminder-email-delivery';
const MAX_ENTRIES = 100;
const PENDING_UNKNOWN_AFTER_MS = 90_000;

export function classifySmtpFailure(status?: number, errorCode?: string): 'failed' | 'unknown' {
  if (errorCode === 'DeliveryUnconfirmed') return 'unknown';
  // Missing response or server-side error might follow SMTP acceptance.
  return status !== undefined && status >= 400 && status < 500 ? 'failed' : 'unknown';
}

export function readReminderEmailDeliveries(storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined, now = Date.now()): ReminderEmailDelivery[] {
  try {
    const values = JSON.parse(storage?.getItem(STORAGE_KEY) || '[]') as ReminderEmailDelivery[];
    if (!Array.isArray(values)) return [];
    return values.filter((entry) => entry && typeof entry.key === 'string' && typeof entry.updatedAt === 'number' &&
      ['pending', 'sent', 'failed', 'unknown'].includes(entry.state))
      .map((entry): ReminderEmailDelivery => entry.state === 'pending' && now - entry.updatedAt >= PENDING_UNKNOWN_AFTER_MS
        ? { ...entry, state: 'unknown' } : entry)
      .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

export function recordReminderEmailDelivery(key: string, state: ReminderEmailDeliveryState, storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined, now = Date.now()): void {
  try {
    const previous = readReminderEmailDeliveries(storage, now);
    const entries = [{ key, state, updatedAt: now }, ...previous.filter((entry) => entry.key !== key)].slice(0, MAX_ENTRIES);
    storage?.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Even if the ledger cannot be written, do not auto-retry an uncertain send.
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(REMINDER_EMAIL_DELIVERY_EVENT));
}
