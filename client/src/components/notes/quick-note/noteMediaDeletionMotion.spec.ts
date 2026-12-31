import { describe, it, expect, vi, afterEach } from 'vitest';
import { captureNoteMediaVanish, computeMediaVanishGeometry, createMediaDeletionGate, persistNoteMediaRemoval } from './noteMediaDeletionMotion';
import { motionTokens } from '@/lib/motion';
import { useUiStore } from '@/stores/ui-store';

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height, width, height });

describe('note media deletion geometry and persistence', () => {
  it('clips only to the visible editor and converts scaled window coordinates', () => {
    const result = computeMediaVanishGeometry(rect(140, 180, 160, 140), rect(120, 200, 360, 220), rect(100, 180, 400, 240), 500, 300);
    expect(result).toEqual({ clip: { left: 25, top: 25, width: 450, height: 275 }, ghost: { left: 25, top: -25, width: 200, height: 175 } });
    expect(computeMediaVanishGeometry(rect(100, 100, 10, 10), rect(120, 200, 360, 220), rect(100, 180, 400, 240), 500, 300)).toBeNull();
    expect(computeMediaVanishGeometry(rect(140, 180, 160, 140), rect(120, 200, 360, 220), rect(0, 0, 0, 0), 500, 300)).toBeNull();
  });

  it('rejects a duplicate click until the previous operation settles, without blocking a different note', () => {
    const gate = createMediaDeletionGate();
    const releaseFirst = gate.enter('note-a');
    expect(releaseFirst).toBeTypeOf('function');
    expect(gate.enter('note-a')).toBeNull();
    const releaseOther = gate.enter('note-b');
    expect(releaseOther).toBeTypeOf('function');
    releaseFirst?.();
    const releaseSecond = gate.enter('note-a');
    releaseFirst?.(); // stale finally must not release the new operation
    expect(gate.enter('note-a')).toBeNull();
    releaseSecond?.();
    releaseOther?.();
  });

  it('starts the exit only after durable save and waits for the exit before releasing the action', async () => {
    let commit!: () => void;
    let finish!: () => void;
    const saved = vi.fn(() => 180);
    const failed = vi.fn();
    const visual = { finish: vi.fn(() => new Promise<void>((resolve) => { finish = resolve; })), cancel: vi.fn() };
    const operation = persistNoteMediaRemoval(() => new Promise<void>((resolve) => { commit = resolve; }), visual, saved, failed);
    const done = vi.fn();
    void operation.then(done);
    expect(saved).not.toHaveBeenCalled();
    expect(visual.finish).not.toHaveBeenCalled();
    commit();
    await Promise.resolve();
    expect(saved).toHaveBeenCalledOnce();
    expect(visual.finish).toHaveBeenCalledWith(180);
    expect(done).not.toHaveBeenCalled();
    finish();
    expect(await operation).toBe(true);
    expect(failed).not.toHaveBeenCalled();
  });

  it('on a quota failure cleans the snapshot and invokes rollback without success/exit', async () => {
    const visual = { finish: vi.fn(async () => {}), cancel: vi.fn() };
    const rollback = vi.fn();
    const success = vi.fn();
    expect(await persistNoteMediaRemoval(async () => { throw new DOMException('full', 'QuotaExceededError'); }, visual, success, rollback)).toBe(false);
    expect(visual.cancel).toHaveBeenCalledOnce();
    expect(rollback).toHaveBeenCalledOnce();
    expect(visual.finish).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
  });

  it('does not treat a failed visual animation as a failed saved deletion', async () => {
    const visual = { finish: vi.fn(async () => { throw Error('animation unsupported'); }), cancel: vi.fn() };
    const rollback = vi.fn();
    expect(await persistNoteMediaRemoval(async () => {}, visual, () => {}, rollback)).toBe(true);
    expect(visual.cancel).toHaveBeenCalledOnce();
    expect(rollback).not.toHaveBeenCalled();
  });
});

// Browser-free DOM double: assert that the ghost is a separate inert node,
// its lifecycle is bounded, and no animation state touches the real editor.
class FakeElement extends EventTarget {
  attrs = new Map<string, string>();
  classes = new Set<string>();
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  inert = false;
  connected = true;
  bounds = rect(0, 0, 320, 240);
  clientWidth = 320;
  clientHeight = 240;
  style = { setProperty: (key: string, value: string) => { this.attrs.set(key, value); } };
  ownerDocument!: { createElement: () => FakeElement; defaultView: EventTarget };
  classList = { add: (...x: string[]) => x.forEach((c) => this.classes.add(c)), remove: (...x: string[]) => x.forEach((c) => this.classes.delete(c)) };
  get isConnected() { return this.connected; }
  getBoundingClientRect() { return this.bounds; }
  contains(node: unknown) { return this.children.includes(node as FakeElement); }
  matches() { return false; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  querySelectorAll() { return [] as FakeElement[]; }
  append(el: FakeElement) { this.children.push(el); el.parent = this; }
  cloneNode() { const copy = new FakeElement(); copy.attrs = new Map(this.attrs); copy.classes = new Set(this.classes); return copy; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); this.connected = false; }
}

function createFixture(kind: 'image' | 'file') {
  const editor = new FakeElement();
  const host = new FakeElement();
  const source = new FakeElement();
  source.bounds = rect(12, 12, 160, 100);
  source.setAttribute(kind === 'image' ? 'data-image-id' : 'data-file-id', 'the-real-record');
  source.setAttribute('contenteditable', 'false');
  source.classes.add(kind === 'image' ? 'apple-img-wrapper' : 'apple-file-attachment');
  host.ownerDocument = { createElement: () => new FakeElement(), defaultView: new EventTarget() };
  editor.append(source);
  const disposed = vi.fn();
  const visual = captureNoteMediaVanish(host as unknown as HTMLElement, editor as unknown as HTMLElement, source as unknown as HTMLElement, kind, disposed);
  return { editor, host, source, visual, disposed };
}

describe('transient note media visuals', () => {
  const priorMotion = { lowPowerMode: useUiStore.getState().lowPowerMode, respectSystemReducedMotion: useUiStore.getState().respectSystemReducedMotion };
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); useUiStore.setState(priorMotion); });
  for (const kind of ['image', 'file'] as const) {
    it(`uses an inert ${kind} snapshot and never changes the saved occurrence`, async () => {
      vi.useFakeTimers();
      const { editor, host, source, visual, disposed } = createFixture(kind);
      expect(visual).not.toBeNull();
      expect(editor.children).toEqual([source]);
      expect(host.children).toHaveLength(1);
      const [clip] = host.children;
      const [ghost] = clip.children;
      expect(clip.inert).toBe(true);
      expect(clip.attrs.get('aria-hidden')).toBe('true');
      expect(ghost.attrs.has(kind === 'image' ? 'data-image-id' : 'data-file-id')).toBe(false);
      expect(ghost.attrs.has('contenteditable')).toBe(false);
      expect(ghost.classes.has(`apple-${kind === 'image' ? 'img' : 'file'}-vanishing`)).toBe(false);
      const finished = visual!.finish(100);
      expect(ghost.classes.has(`apple-${kind === 'image' ? 'img' : 'file'}-vanishing`)).toBe(true);
      expect(ghost.attrs.get('--note-media-vanish-delay')).toBe('100ms');
      expect(host.children).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(100 + motionTokens.duration.spatial + 80);
      await finished;
      expect(host.children).toHaveLength(0);
      expect(disposed).toHaveBeenCalledOnce();
      expect(editor.children).toEqual([source]);
      expect(source.attrs.get(kind === 'image' ? 'data-image-id' : 'data-file-id')).toBe('the-real-record');
    });
  }
  it('cancels on view switch or user scroll even before persistence completes', async () => {
    const { host, editor, visual } = createFixture('image');
    editor.dispatchEvent(new Event('wheel'));
    expect(host.children).toHaveLength(0);
    await visual?.finish();
    expect(host.children).toHaveLength(0);
  });
  it('low-power setting skips ghost creation and lets persistence proceed immediately', async () => {
    useUiStore.setState({ lowPowerMode: true });
    const { host, visual } = createFixture('file');
    expect(visual).toBeNull();
    expect(host.children).toHaveLength(0);
    expect(await persistNoteMediaRemoval(async () => {}, visual, () => {}, () => {})).toBe(true);
  });
  it('system reduction follows explicit opt-in and cancels a pending visual before deletion settles', async () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    useUiStore.setState({ lowPowerMode: false, respectSystemReducedMotion: false });
    const { host, visual } = createFixture('image');
    expect(visual).not.toBeNull();
    useUiStore.setState({ respectSystemReducedMotion: true });
    await visual!.finish();
    expect(host.children).toHaveLength(0);
  });

});
