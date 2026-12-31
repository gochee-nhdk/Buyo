import { STORAGE_SYNC_EVENT } from './indexedDb';

/** Subscribe only to committed PO-domain invalidations; collapse event bursts. */
export function subscribeToPOStorageRefresh(
  target: EventTarget,
  refresh: () => void,
  isLocked: () => boolean,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const handle = (event: Event) => {
    const domains = (event as CustomEvent<{ domains?: string[] }>).detail?.domains;
    if (domains && !domains.some((domain) => domain === 'all' || domain === 'po')) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!disposed && !isLocked()) refresh();
    }, 100);
  };
  target.addEventListener(STORAGE_SYNC_EVENT, handle);
  return () => {
    disposed = true;
    target.removeEventListener(STORAGE_SYNC_EVENT, handle);
    if (timer !== null) clearTimeout(timer);
  };
}
