import assert from 'node:assert/strict';
import {
  attachAnchoredPopoverObservers,
  computeAnchoredPopoverPosition,
} from './useAnchoredPopover';

// 1. Opens below and locks top = rect.bottom + gap when enough space below
{
  const pos = computeAnchoredPopoverPosition({
    anchorRect: { top: 200, bottom: 232, left: 400, right: 500, width: 100, height: 32 },
    viewportW: 1280,
    viewportH: 800,
    popoverWidth: 264,
    preferredHeight: 320,
    align: 'end',
    gap: 6,
    margin: 12,
  });
  assert.equal(pos.placement, 'bottom');
  assert.equal(pos.top, 238);
  assert.equal(pos.bottom, undefined);
  assert.equal(pos.left, 236); // 500 - 264
  assert.equal(pos.originY, 'top');
  assert.equal(pos.isHidden, false);
}

// 2. Flips above and locks CSS bottom = viewportH - rect.top + gap (never floats with top math)
{
  const pos = computeAnchoredPopoverPosition({
    anchorRect: { top: 680, bottom: 712, left: 600, right: 720, width: 120, height: 32 },
    viewportW: 1000,
    viewportH: 800,
    popoverWidth: 264,
    preferredHeight: 340,
    align: 'end',
    gap: 6,
    margin: 12,
  });
  assert.equal(pos.placement, 'top');
  assert.equal(pos.top, undefined);
  assert.equal(pos.bottom, 126); // 800 - 680 + 6
  assert.equal(pos.left, 456); // 720 - 264
  assert.equal(pos.maxHeight, 800 - 126 - 12);
  assert.equal(pos.originY, 'bottom');
  assert.equal(pos.isHidden, false);
}

// 3. After layout shift pushes anchor down by 110px (e.g. active filter strip wraps), bottom updates cleanly to stay 6px above anchor
{
  const shifted = computeAnchoredPopoverPosition({
    anchorRect: { top: 750, bottom: 782, left: 600, right: 720, width: 120, height: 32 },
    viewportW: 1000,
    viewportH: 800,
    popoverWidth: 264,
    preferredHeight: 340,
    align: 'end',
    gap: 6,
    margin: 12,
  });
  assert.equal(shifted.placement, 'top');
  assert.equal(shifted.bottom, 56); // 800 - 750 + 6 -> glued 6px above anchor
}

// 4. Detects anchor scrolled completely out of viewport
{
  const hidden = computeAnchoredPopoverPosition({
    anchorRect: { top: -40, bottom: -8, left: 200, right: 320, width: 120, height: 32 },
    viewportW: 1000,
    viewportH: 800,
    popoverWidth: 264,
    preferredHeight: 300,
  });
  assert.equal(hidden.isHidden, true);
}

// 5. Event-driven observer lifecycle: ZERO infinite idle rAF loop, coalesced scroll/resize, full cleanup on dispose
{
  let nextRafId = 1;
  const scheduledRafs = new Map<number, FrameRequestCallback>();
  const cancelledRafIds: number[] = [];
  const winListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const vvListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  let roCallback: (() => void) | null = null;
  let roObserved: unknown[] = [];
  let roDisconnected = false;

  class FakeResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      roCallback = () => cb([], this as unknown as ResizeObserver);
    }
    observe(target: Element) {
      roObserved.push(target);
    }
    unobserve() {}
    disconnect() {
      roDisconnected = true;
    }
  }

  const fakeVv = {
    addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      if (!vvListeners.has(type)) vvListeners.set(type, new Set());
      vvListeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      vvListeners.get(type)?.delete(fn);
    },
  };

  const fakeWin = {
    addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      winListeners.get(type)?.delete(fn);
    },
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      scheduledRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      cancelledRafIds.push(id);
      scheduledRafs.delete(id);
    },
    visualViewport: fakeVv as unknown as VisualViewport,
  };

  const fakeRoot = {} as HTMLElement;
  const fakeParent = {} as HTMLElement;
  const fakeAnchor = { parentElement: fakeParent } as HTMLElement;
  const fakeDoc = { documentElement: fakeRoot };

  let measureCount = 0;
  const dispose = attachAnchoredPopoverObservers({
    anchorEl: fakeAnchor,
    onMeasure: () => {
      measureCount += 1;
    },
    win: fakeWin as unknown as Window,
    doc: fakeDoc,
    ResizeObserverCtor: FakeResizeObserver as unknown as typeof ResizeObserver,
  });

  // Frame-0 measure happened synchronously + 1 one-shot settle rAF scheduled
  assert.equal(measureCount, 1);
  assert.equal(scheduledRafs.size, 1);
  assert.equal(roObserved.length, 3);

  // Flush the one-shot settle rAF -> must NOT schedule another idle rAF!
  const [firstId, firstCb] = Array.from(scheduledRafs.entries())[0];
  scheduledRafs.delete(firstId);
  firstCb(16);
  assert.equal(measureCount, 2);
  assert.equal(scheduledRafs.size, 0, 'Must NOT run an infinite idle requestAnimationFrame polling loop');

  // Burst of scroll + resize + ResizeObserver triggers must coalesce into a single rAF
  const scrollFn = Array.from(winListeners.get('scroll')!)[0] as () => void;
  const resizeFn = Array.from(winListeners.get('resize')!)[0] as () => void;
  scrollFn();
  scrollFn();
  resizeFn();
  roCallback?.();
  assert.equal(scheduledRafs.size, 1, 'Rapid scroll/resize/ResizeObserver events must coalesce into 1 rAF');

  // Dispose while rAF is pending -> cancels rAF, disconnects ResizeObserver, removes all listeners
  const pendingId = Array.from(scheduledRafs.keys())[0];
  dispose();
  assert.ok(cancelledRafIds.includes(pendingId), 'Pending rAF must be cancelled on unmount/dispose');
  assert.equal(scheduledRafs.size, 0);
  assert.equal(roDisconnected, true, 'ResizeObserver must disconnect on dispose');
  assert.equal(winListeners.get('scroll')?.size, 0);
  assert.equal(winListeners.get('resize')?.size, 0);
  assert.equal(vvListeners.get('scroll')?.size, 0);
  assert.equal(vvListeners.get('resize')?.size, 0);
  assert.equal(measureCount, 2, 'Cancelled rAF must never fire measure after dispose');
}

console.log('useAnchoredPopover tests passed.');
