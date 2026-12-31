import { describe, it, expect, vi, afterEach } from 'vitest';
import { captureNoteMediaVanish, computeMediaFlyoutGeometry, createMediaDeletionGate, persistNoteMediaRemoval } from './noteMediaDeletionMotion';
import { motionTokens } from '@/lib/motion';
import { useUiStore } from '@/stores/ui-store';

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height, width, height });

describe('note media deletion geometry and persistence', () => {
  it('clips initially hidden pixels and clears the nearest horizontal viewport edge', () => {
    const viewport=rect(0,0,1000,700);
    const result=computeMediaFlyoutGeometry(rect(140,180,160,140),rect(120,200,360,220),rect(100,180,400,240),viewport);
    expect(result).toEqual({clip:{left:140,top:200,width:160,height:120},ghost:{left:0,top:-20,width:160,height:140},flight:{x:-348,y:-84,durationMs:260}});
    expect(result!.clip.left+result!.clip.width+result!.flight.x).toBeLessThan(viewport.left);
    const right=computeMediaFlyoutGeometry(rect(800,200,180,120),viewport,viewport,viewport)!;
    expect(right.clip.left+right.flight.x).toBeGreaterThan(viewport.right);
    expect(computeMediaFlyoutGeometry(rect(100,100,10,10),rect(120,200,360,220),rect(100,180,400,240),viewport)).toBeNull();
    expect(computeMediaFlyoutGeometry(rect(140,180,160,140),rect(120,200,360,220),rect(0,0,0,0),viewport)).toBeNull();
    const phone=rect(15,140,320,400);
    const partial=computeMediaFlyoutGeometry(rect(0,120,130,130),phone,phone,phone)!;
    expect(partial.clip).toEqual({left:15,top:140,width:115,height:110});
    expect(partial.ghost.left).toBe(-15);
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

  it('starts the exit only after durable save, then releases the data operation without waiting for motion', async () => {
    let commit!: () => void;
    let finish!: () => void;
    const saved = vi.fn(() => 180);
    const failed = vi.fn();
    const visual = { finish: vi.fn(() => new Promise<void>((resolve) => { finish = resolve; })), cancel: vi.fn() };
    const operation = persistNoteMediaRemoval(() => new Promise<void>((resolve) => { commit = resolve; }), visual, saved, failed);
    expect(saved).not.toHaveBeenCalled();
    expect(visual.finish).not.toHaveBeenCalled();
    commit();
    expect(await operation).toBe(true);
    expect(saved).toHaveBeenCalledOnce();
    expect(visual.finish).toHaveBeenCalledWith(180);
    expect(failed).not.toHaveBeenCalled();
    finish();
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
  ownerDocument!: EventTarget & { createElement: () => FakeElement; defaultView: EventTarget & { innerWidth:number; innerHeight:number }; body:FakeElement; visibilityState:string };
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
  const body=new FakeElement();
  const doc=Object.assign(new EventTarget(),{createElement:()=>new FakeElement(),defaultView:Object.assign(new EventTarget(),{innerWidth:320,innerHeight:240}),body,visibilityState:'visible'});
  host.ownerDocument = doc;
  editor.append(source);
  const disposed = vi.fn();
  const visual = captureNoteMediaVanish(host as unknown as HTMLElement, editor as unknown as HTMLElement, source as unknown as HTMLElement, kind, disposed);
  return { editor, host, source, body, doc, visual, disposed };
}

describe('transient note media visuals', () => {
  const priorMotion = { lowPowerMode: useUiStore.getState().lowPowerMode, respectSystemReducedMotion: useUiStore.getState().respectSystemReducedMotion };
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); useUiStore.setState(priorMotion); });
  for (const kind of ['image', 'file'] as const) {
    it(`uses an inert ${kind} snapshot and never changes the saved occurrence`, async () => {
      vi.useFakeTimers();
      const { editor, host, source, body, visual, disposed } = createFixture(kind);
      expect(visual).not.toBeNull();
      expect(editor.children).toEqual([source]);
      expect(host.children).toHaveLength(0);
      expect(body.children).toHaveLength(1);
      const [clip] = body.children;
      const [ghost] = clip.children;
      expect(clip.inert).toBe(true);
      expect(clip.attrs.get('aria-hidden')).toBe('true');
      expect(ghost.attrs.has(kind === 'image' ? 'data-image-id' : 'data-file-id')).toBe(false);
      expect(ghost.attrs.has('contenteditable')).toBe(false);
      expect(clip.classes.has(`apple-${kind === 'image' ? 'img' : 'file'}-vanishing`)).toBe(false);
      const finished = visual!.finish(100);
      expect(clip.classes.has(`apple-${kind === 'image' ? 'img' : 'file'}-vanishing`)).toBe(true);
      expect(clip.attrs.get('--note-media-vanish-delay')).toBe('100ms');
      expect((clip.style as any).position).toBe('fixed');
      expect(clip.attrs.get('--note-media-flyout-x')).toBe('-220px');
      expect(body.children).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(100 + motionTokens.duration.spatial + 80);
      await finished;
      expect(body.children).toHaveLength(0);
      expect(disposed).toHaveBeenCalledOnce();
      expect(editor.children).toEqual([source]);
      expect(source.attrs.get(kind === 'image' ? 'data-image-id' : 'data-file-id')).toBe('the-real-record');
    });
  }
  it('cancels on view switch or user scroll even before persistence completes', async () => {
    const { body, editor, visual } = createFixture('image');
    expect(body.children).toHaveLength(1);
    editor.dispatchEvent(new Event('wheel'));
    expect(body.children).toHaveLength(0);
    await visual?.finish();
    expect(body.children).toHaveLength(0);
  });
  it('low-power setting skips ghost creation and lets persistence proceed immediately', async () => {
    useUiStore.setState({ lowPowerMode: true });
    const { body, visual } = createFixture('file');
    expect(visual).toBeNull();
    expect(body.children).toHaveLength(0);
    expect(await persistNoteMediaRemoval(async () => {}, visual, () => {}, () => {})).toBe(true);
  });
  it('system reduction follows explicit opt-in and cancels a pending visual before deletion settles', async () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    useUiStore.setState({ lowPowerMode: false, respectSystemReducedMotion: false });
    const { body, visual } = createFixture('image');
    expect(visual).not.toBeNull();
    useUiStore.setState({ respectSystemReducedMotion: true });
    await visual!.finish();
    expect(body.children).toHaveLength(0);
  });
  it('interrupts a flying clone on new interaction or hidden tab without leaving a portal', async () => {
    const a=createFixture('image');
    const completion=a.visual!.finish();
    a.doc.dispatchEvent(new Event('pointerdown'));
    await completion;
    expect(a.body.children).toHaveLength(0);
    const b=createFixture('file');
    const second=b.visual!.finish();
    b.doc.visibilityState='hidden';
    b.doc.dispatchEvent(new Event('visibilitychange'));
    await second;
    expect(b.body.children).toHaveLength(0);
  });

});
