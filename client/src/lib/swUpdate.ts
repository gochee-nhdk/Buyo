export const BUILD_ID_PLACEHOLDER = '__BUILD_ID__';
export const SW_UPDATE_POLL_INTERVAL_MS = 60_000;
export const SW_UPDATE_MIN_THROTTLE_MS = 2_500;
export const SW_UPDATE_BROADCAST_CHANNEL = 'buyo-sw-update';

export type WaitingWorkerAction = 'activate-silently' | 'prompt-update';
export type ControllerChangeAction = 'reload' | 'prompt-reload' | 'ignore';

export function normalizeBuildId(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === BUILD_ID_PLACEHOLDER) return null;
  return trimmed;
}

export function readAppBuildId(doc: Document | null = typeof document !== 'undefined' ? document : null): string | null {
  if (!doc) return null;
  const meta = doc.querySelector('meta[name="fm-build-id"]');
  return normalizeBuildId(meta?.getAttribute('content'));
}

export function isNewerBuildAvailable(
  appBuildId: string | null,
  remoteBuildId: string | null
): boolean {
  const current = normalizeBuildId(appBuildId);
  const remote = normalizeBuildId(remoteBuildId);
  return Boolean(current && remote && current !== remote);
}

export async function fetchLatestBuildId(
  fetchImpl: typeof fetch | undefined = typeof fetch !== 'undefined' ? fetch : undefined,
  timeoutMs = 3500
): Promise<string | null> {
  if (!fetchImpl) return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { buildId?: string } | null;
    return normalizeBuildId(data?.buildId);
  } catch {
    return null;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

export function decideWaitingWorkerAction(
  appBuildId: string | null,
  waitingSwBuildId: string | null
): WaitingWorkerAction {
  const current = normalizeBuildId(appBuildId);
  const incoming = normalizeBuildId(waitingSwBuildId);
  // Page already loaded the exact same build (e.g. user manually reloaded via Network-First navigation):
  // activate the matching SW quietly so it cleans old caches without a false "update available" popup.
  if (current && incoming && current === incoming) {
    return 'activate-silently';
  }
  return 'prompt-update';
}

export function decideControllerChangeAction(
  userConfirmedReload: boolean,
  appBuildId: string | null,
  activeSwBuildId: string | null
): ControllerChangeAction {
  if (userConfirmedReload) {
    return 'reload';
  }
  const current = normalizeBuildId(appBuildId);
  const active = normalizeBuildId(activeSwBuildId);
  // Silent background takeover by the SW matching this already-updated page: never double-reload.
  if (current && active && current === active) {
    return 'ignore';
  }
  // Another open tab activated a newer SW while this tab is still on an older build:
  // prompt instead of forcibly reloading and wiping unsaved edits.
  if (current && active && current !== active) {
    return 'prompt-reload';
  }
  return 'ignore';
}

export function queryWorkerBuildId(
  worker: Pick<ServiceWorker, 'postMessage' | 'state'> | null | undefined,
  timeoutMs = 600
): Promise<string | null> {
  if (!worker || worker.state === 'redundant' || typeof MessageChannel === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const channel = new MessageChannel();
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      channel.port1.onmessage = null;
      channel.port1.close();
      resolve(normalizeBuildId(value));
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);
    channel.port1.onmessage = (event: MessageEvent<{ buildId?: string }>) => {
      finish(event.data?.buildId ?? null);
    };

    try {
      worker.postMessage({ type: 'GET_BUILD_ID' }, [channel.port2]);
    } catch {
      finish(null);
    }
  });
}

export function createThrottledUpdateChecker(
  checkFn: () => Promise<void> | void,
  minIntervalMs = SW_UPDATE_MIN_THROTTLE_MS,
  nowFn: () => number = () => Date.now()
) {
  let lastCheckAt = 0;
  let inFlight = false;

  return async (force = false): Promise<boolean> => {
    if (inFlight) return false;
    const now = nowFn();
    if (!force && lastCheckAt > 0 && now - lastCheckAt < minIntervalMs) {
      return false;
    }
    inFlight = true;
    lastCheckAt = now;
    try {
      await checkFn();
      return true;
    } catch {
      return false;
    } finally {
      inFlight = false;
    }
  };
}

/**
 * Dọn các bản shell cũ, không đụng vào shell hoạt động, worker đang chờ
 * hoặc model OCR. Current + previous cached build are retained for old tabs.
 */
export async function purgeAppShellCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const keys = (await caches.keys()).filter((key) => key.startsWith('buyo-shell-'));
    // Build IDs are hashes, not chronologically sortable.
    const keep = new Set(keys.slice(-2));
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      const activeId = await queryWorkerBuildId(navigator.serviceWorker.controller);
      if (!activeId) return; // Legacy controller: don't risk deleting its shell.
      keep.add('buyo-shell-' + activeId);
    }
    await Promise.allSettled(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key)));
  } catch {
    // Ignore restricted/private-mode CacheStorage errors
  }
}
