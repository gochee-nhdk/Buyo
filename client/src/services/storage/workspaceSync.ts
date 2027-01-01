import { STORAGE_SYNC_EVENT } from './indexedDb';

/** Subscribe only to committed domain invalidations; collapse event bursts. */
function subscribeToDomainStorageRefresh(
  domain: string,
  target: EventTarget,
  refresh: () => void,
  isLocked: () => boolean,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const handle = (event: Event) => {
    const domains = (event as CustomEvent<{ domains?: string[] }>).detail?.domains;
    if (domains && !domains.some((name) => name === 'all' || name === domain)) return;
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

export function subscribeToPOStorageRefresh(target: EventTarget, refresh: () => void, isLocked: () => boolean): () => void {
  return subscribeToDomainStorageRefresh('po', target, refresh, isLocked);
}
export function subscribeToNoteStorageRefresh(target: EventTarget, refresh: () => void, isLocked: () => boolean): () => void {
  return subscribeToDomainStorageRefresh('notes', target, refresh, isLocked);
}
