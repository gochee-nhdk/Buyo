import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Minimal single-hook lifecycle harness: executes the actual production layout
// effects and rAF callback against deterministic geometry and a virtual clock.
// No browser paint/FPS claims are inferred from these simulation tests.
const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as Array<{ value?: any; deps?: readonly unknown[]; cleanup?: () => void }>,
  effects: [] as Array<() => void>,
  changed: [] as Array<() => void>,
  reduced: false,
}));
const equal = (a: readonly unknown[] | undefined, b: readonly unknown[]) =>
  !!a && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

vi.mock('react', () => ({
  useRef: (value: unknown) => {
    const slot = h.slots[h.cursor++] ??= { value: { current: value } };
    return slot.value;
  },
  useCallback: (fn: unknown, deps: readonly unknown[]) => {
    const slot = h.slots[h.cursor++] ??= {};
    if (!equal(slot.deps, deps)) Object.assign(slot, { value: fn, deps });
    return slot.value;
  },
  useLayoutEffect: (fn: () => (() => void) | void, deps: readonly unknown[]) => {
    const slot = h.slots[h.cursor++] ??= {};
    if (equal(slot.deps, deps)) return;
    if (slot.cleanup) h.changed.push(slot.cleanup);
    h.effects.push(() => {
      slot.deps = deps;
      slot.cleanup = fn() || undefined;
    });
  },
}));
vi.mock('./reducedMotion', () => ({ useEffectiveReducedMotion: () => h.reduced }));

import { useAppleTabSpring } from './motion';

let now = 0;
let id = 0;
let frames = new Map<number, FrameRequestCallback>();
const observerCallbacks = new Set<() => void>();
const style: Record<string, string> = {};
const sizes = { a: { offsetLeft: 4, offsetWidth: 80 }, b: { offsetLeft: 88, offsetWidth: 160 }, c: { offsetLeft: 252, offsetWidth: 100 } };
const container = { querySelector: (selector: string) => sizes[selector.match(/"([^"]+)"/)?.[1] as keyof typeof sizes] };
const containerRef = { current: container as unknown as HTMLElement };
const pillRef = { current: { style } as unknown as HTMLElement };

function render(active: string) {
  h.cursor = 0;
  useAppleTabSpring(containerRef, pillRef, active);
  h.changed.splice(0).forEach(fn => fn());
  h.effects.splice(0).forEach(fn => fn());
}
function tick(ms = 16.667) {
  now += ms;
  const batch = [...frames.values()];
  frames.clear();
  batch.forEach(fn => fn(now));
}
function visibleWidth() {
  const match = /scale\(([^,]+),/.exec(style.transform);
  return Number.parseFloat(style.width) * Number(match?.[1]);
}
function runToIdle() {
  for (let i = 0; i < 60 && frames.size; i++) tick();
  expect(frames.size).toBe(0);
}

beforeEach(() => {
  h.cursor = 0; h.slots = []; h.changed = []; h.effects = []; h.reduced = false;
  now = 0; id = 0; frames = new Map(); observerCallbacks.clear();
  Object.keys(style).forEach(k => delete style[k]);
  sizes.b.offsetWidth = 160;
  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frames.set(++id, fn); return id; });
  vi.stubGlobal('cancelAnimationFrame', (frameId: number) => frames.delete(frameId));
  vi.stubGlobal('document', { visibilityState: 'visible' });
  vi.stubGlobal('ResizeObserver', class {
    constructor(private fn: () => void) { observerCallbacks.add(fn); }
    observe() {}
    disconnect() { observerCallbacks.delete(this.fn); }
  });
});
afterEach(() => {
  h.slots.forEach(s => s.cleanup?.());
  vi.unstubAllGlobals();
});

describe('shared spring production hook lifecycle', () => {
  it('rebases unequal widths before paint and preserves rapid retarget continuity', () => {
    render('a');
    expect(visibleWidth()).toBe(80);
    render('b');
    expect(visibleWidth()).toBe(80); // No initial 160px flash.
    tick(); tick();
    const moving = visibleWidth();
    render('c');
    expect(Math.abs(visibleWidth() - moving)).toBeLessThan(0.02);
    runToIdle();
    expect(visibleWidth()).toBe(100);
    expect(style.transform).toContain('252px');
    expect(style.willChange).toBe('auto');
  });

  it('keeps animation geometry correct on resize and removes the frame loop at settlement', () => {
    render('a'); render('b'); tick();
    sizes.b.offsetWidth = 220;
    observerCallbacks.forEach(fn => fn());
    tick();
    expect(Number.parseFloat(style.width)).toBe(160); // locked layout size during the animation
    runToIdle();
    expect(visibleWidth()).toBe(220);
    expect(style.width).toBe('220px');
  });

  it('snaps promptly after a long suspended frame and when reduced motion is enabled', () => {
    render('a'); render('b'); tick(1000);
    expect(visibleWidth()).toBe(160);
    expect(frames.size).toBe(0);
    render('c'); tick();
    h.reduced = true; render('c');
    expect(visibleWidth()).toBe(100);
    expect(frames.size).toBe(0);
  });
});
