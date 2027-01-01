import { describe, expect, it, vi } from 'vitest';
import { STORAGE_SYNC_EVENT } from './indexedDb';
import { subscribeToNoteStorageRefresh, subscribeToPOStorageRefresh } from './workspaceSync';

describe('cross-tab PO refresh', () => {
  it('coalesces committed PO/restore events and ignores unrelated table/note mutations', () => {
    vi.useFakeTimers();
    try {
      const events = new EventTarget();
      const refresh = vi.fn();
      let locked = false;
      const stop = subscribeToPOStorageRefresh(events, refresh, () => locked);
      const notify = (domains: string[]) => events.dispatchEvent(new CustomEvent(STORAGE_SYNC_EVENT, { detail: { domains } }));
      notify(['notes']); notify(['accounts']); vi.advanceTimersByTime(100);
      expect(refresh).not.toHaveBeenCalled();
      notify(['po']); notify(['all']); notify(['po']); vi.advanceTimersByTime(99);
      expect(refresh).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1); expect(refresh).toHaveBeenCalledOnce();
      locked = true; notify(['po']); vi.advanceTimersByTime(100); expect(refresh).toHaveBeenCalledOnce();
      locked = false; notify(['po']); stop(); vi.advanceTimersByTime(100); notify(['all']); vi.advanceTimersByTime(100);
      expect(refresh).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
});

describe('cross-tab Note refresh',()=>{
  it('coalesces notes/all invalidations; respects lock and cleanup',()=>{
    vi.useFakeTimers();
    try{
      const events=new EventTarget(), refresh=vi.fn();let locked=false;
      const stop=subscribeToNoteStorageRefresh(events,refresh,()=>locked);
      const notify=(domains:string[])=>events.dispatchEvent(new CustomEvent(STORAGE_SYNC_EVENT,{detail:{domains}}));
      notify(['po']);notify(['accounts']);vi.advanceTimersByTime(100);expect(refresh).not.toHaveBeenCalled();
      notify(['notes']);notify(['all']);vi.advanceTimersByTime(100);expect(refresh).toHaveBeenCalledOnce();
      locked=true;notify(['notes']);vi.advanceTimersByTime(100);expect(refresh).toHaveBeenCalledOnce();
      locked=false;notify(['all']);stop();vi.advanceTimersByTime(100);expect(refresh).toHaveBeenCalledOnce();
    } finally {vi.useRealTimers();}
  });
});
