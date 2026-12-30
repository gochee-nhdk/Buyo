/**
 * Real write outcomes are independent of navigator.storage.estimate().
 * Keep only store names/timestamps, never record user data or error payloads.
 */
export const STORAGE_WRITE_HEALTH_EVENT = 'buyo:storage-write-health';
const SESSION_KEY = 'buyo_storage_failed_writes';
const failures = new Map<string, number>();
let hydrated = false;

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    if (typeof sessionStorage === 'undefined') return;
    const data = JSON.parse(sessionStorage.getItem(SESSION_KEY) || '{}') as Record<string, unknown>;
    for (const [key, value] of Object.entries(data)) {
      if (/^[a-z_]{1,48}$/.test(key) && typeof value === 'number' && Number.isFinite(value) && value > 0) {
        failures.set(key, value);
      }
    }
  } catch { /* private browsing or unavailable session storage */ }
}

function notify(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(Object.fromEntries(failures)));
    }
  } catch { /* memory state is still available */ }
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(STORAGE_WRITE_HEALTH_EVENT));
  } catch { /* observation must never change a transaction outcome */ }
}

export function reportQuotaWriteFailure(store: string, timestamp = Date.now()): void {
  hydrate();
  failures.set(store, timestamp);
  notify();
}

/** Only a committed write to the affected store clears its incident. */
export function reportCommittedWrite(store: string): void {
  hydrate();
  if (failures.delete(store)) notify();
}

export function getQuotaWriteFailures(): ReadonlyArray<{ store: string; at: number }> {
  hydrate();
  return [...failures.entries()].map(([store, at]) => ({ store, at }));
}
