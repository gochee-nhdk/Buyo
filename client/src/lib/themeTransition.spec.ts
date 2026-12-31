import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Theme } from '@/stores/ui-store';

const state = vi.hoisted(() => ({
  theme: 'light' as Theme,
  reduced: false,
  watchers: new Set<() => void>(),
  writes: [] as Theme[],
}));
vi.mock('@/stores/ui-store', () => ({
  resolveTheme: (target: Theme) => target === 'dark' ? 'dark' : 'light',
  useUiStore: { getState: () => ({
    theme: state.theme,
    setTheme: (target: Theme) => { state.theme = target; state.writes.push(target); },
  }) },
}));
vi.mock('@/lib/motion', () => ({
  motionTokens: { duration: { themeIris: 340, themeIrisClose: 300, modal: 220 }, easing: { iris: 'ease', irisClose: 'ease', spring: 'ease' } },
}));
vi.mock('@/lib/reducedMotion', () => ({
  getEffectiveReducedMotion: () => state.reduced,
  subscribeEffectiveReducedMotion: (cb: () => void) => {
    state.watchers.add(cb);
    return () => { state.watchers.delete(cb); };
  },
}));

vi.mock('react-dom', () => ({ flushSync: (cb: () => void) => cb() }));

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function fixture(native = false, blocked = false) {
  const classes = new Set<string>();
  const dataset: Record<string, string> = {};
  const properties = new Map<string, string>();
  const overlays = new Set<ReturnType<typeof createElement>>();
  function createElement() {
    const attrs = new Map<string, string>();
    const element = Object.assign(new EventTarget(), {
      className: '', style: {} as Record<string, string>, attrs,
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      remove: () => overlays.delete(element),
    });
    return element;
  }
  const button = {
    isConnected: true,
    getBoundingClientRect: () => ({ left: 1120, top: 20, width: 40, height: 40 }),
    contains: (el: unknown) => el === button,
  };
  const transitions: ReturnType<typeof startViewTransition>[] = [];
  function startViewTransition(update: () => void) {
    const ready = deferred();
    const finished = deferred();
    const callback = deferred();
    const transition = {
      ready: ready.promise, finished: finished.promise, updateCallbackDone: callback.promise,
      skipTransition: vi.fn(() => { ready.reject(Error('skipped')); finished.resolve(); }),
      capture: () => { update(); callback.resolve(); ready.resolve(); },
      finish: finished.resolve,
    };
    transitions.push(transition);
    return transition;
  }
  const doc = Object.assign(new EventTarget(), {
    documentElement: {
      classList: { remove: (key: string) => classes.delete(key), toggle: (key: string, enabled: boolean) => enabled ? classes.add(key) : classes.delete(key) },
      dataset,
      style: { setProperty: (key: string, value: string) => properties.set(key, value), removeProperty: (key: string) => properties.delete(key) },
    },
    querySelector: () => button,
    elementFromPoint: () => blocked ? null : button,
    createElement,
    body: { appendChild: (element: ReturnType<typeof createElement>) => overlays.add(element) },
    startViewTransition: native ? startViewTransition : undefined,
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('CSS', { supports: () => true });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1200, innerHeight: 800 }));
  return { doc, classes, dataset, properties, overlays, transitions };
}

describe('Circular theme reveal and withdrawal', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    state.theme = 'light';
    state.reduced = false;
    state.watchers.clear();
    state.writes.length = 0;
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('uses the clicked control as the origin and covers the farthest corner', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris();
    expect(f.dataset.themeTransition).toBe('to-dark');
    expect(f.properties.get('--iris-x')).toBe('1140px');
    expect(f.properties.get('--iris-y')).toBe('40px');
    expect(parseFloat(f.properties.get('--iris-radius')!)).toBeGreaterThan(Math.hypot(1140,760));
    expect(f.properties.get('--iris-duration')).toBe('340ms');
    const wipe = [...f.overlays][0];
    expect(wipe.className).toBe('buyo-theme-iris-lens');
    expect(wipe.style.pointerEvents).toBe('none');
    expect(wipe.attrs.get('aria-hidden')).toBe('true');
    expect(state.theme).toBe('dark'); // The real new palette is immediately visible; no opaque surface.
    expect(state.writes).toEqual(['dark']);
    wipe.dispatchEvent(new Event('animationend'));
    expect(state.theme).toBe('dark');
    expect(f.classes.has('dark')).toBe(true);
    toggleThemeWithIris();
    expect(state.theme).toBe('light'); // New light UI is revealed as the dark circle withdraws.
    expect(f.dataset.themeTransition).toBe('to-light');
    expect(f.properties.get('--iris-duration')).toBe('300ms');
    vi.runAllTimers();
    expect(f.overlays.size).toBe(0);
    expect(f.dataset).toEqual({});
    expect(f.properties.size).toBe(0);
    expect(state.watchers.size).toBe(0);
  });

  it('uses the native snapshot when it preserves actual control hit-testing', async () => {
    const f = fixture(true);
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris();
    expect(f.transitions.length).toBe(1);
    f.transitions[0].capture();
    await Promise.resolve();
    expect(state.theme).toBe('dark');
    expect(f.dataset.themeCapturing).toBeUndefined();
    expect(f.dataset.themeLive).toBe('true');
    expect(f.overlays.size).toBe(0);
    f.transitions[0].finish();
    await Promise.resolve();
    expect(f.dataset).toEqual({});
    toggleThemeWithIris();
    f.transitions[1].capture();
    await Promise.resolve();
    expect(f.dataset.themeTransition).toBe('to-light');
    expect(state.theme).toBe('light');
    f.transitions[1].finish();
    await Promise.resolve();
    expect(f.properties.size).toBe(0);
  });

  it('stops a native snapshot that swallows hit-testing and uses the live fallback next time', async () => {
    const f = fixture(true, true);
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris();
    f.transitions[0].capture();
    await Promise.resolve();
    expect(f.transitions[0].skipTransition).toHaveBeenCalled();
    expect(f.overlays.size).toBe(1);
    expect(f.dataset.themeLive).toBeUndefined();
    expect(state.writes).toEqual(['dark']);
    const pointer = new Event('pointerdown', { cancelable: true });
    expect(f.doc.dispatchEvent(pointer)).toBe(true);
    expect(pointer.defaultPrevented).toBe(false);
    expect(state.theme).toBe('dark');
    expect(f.overlays.size).toBe(0);
    toggleThemeWithIris();
    expect(f.transitions.length).toBe(1);
    expect(f.overlays.size).toBe(1);
    expect(state.theme).toBe('light');
    expect(state.writes).toEqual(['dark', 'light']);
  });

  it('rapid toggles and late callbacks cannot write a stale theme or clear the current animation', async () => {
    const f = fixture(true);
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris();
    toggleThemeWithIris();
    expect(state.theme).toBe('dark');
    f.transitions[0].capture();
    f.transitions[1].capture();
    await Promise.resolve();
    expect(state.theme).toBe('light');
    expect(f.dataset.themeTransition).toBe('to-light');
    vi.runAllTimers();
    expect(f.dataset).toEqual({});
    expect(state.writes).toEqual(['dark', 'light']);
  });

  it('settles on keyboard/wheel/resize without consuming the event', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    for (const type of ['keydown','wheel']) {
      toggleThemeWithIris();
      const input = new Event(type, { cancelable: true });
      expect(f.doc.dispatchEvent(input)).toBe(true);
      expect(input.defaultPrevented).toBe(false);
      expect(f.overlays.size).toBe(0);
    }
    toggleThemeWithIris();
    window.dispatchEvent(new Event('resize'));
    expect(f.overlays.size).toBe(0);
    expect(state.theme).toBe('dark');
  });

  it('native capture removes name for the new live document and never reverts committed palette on interruption', async () => {
    const f = fixture(true);
    const { toggleThemeWithIris, irisHolePath } = await import('./themeTransition');
    expect(irisHolePath(100, 50, 300, 200, 20)).toContain('A 20 20 0 1 0 80 50');
    toggleThemeWithIris('dark');
    expect(f.dataset.themeLive).toBeUndefined();
    f.transitions[0].capture();
    await Promise.resolve();
    expect(f.dataset.themeLive).toBe('true');
    expect(state.writes).toEqual(['dark']);
    state.theme = 'light'; // system or restore changed choice externally
    f.doc.dispatchEvent(new Event('wheel'));
    expect(state.writes).toEqual(['dark']);
    expect(state.theme).toBe('light');
    expect(f.dataset).toEqual({});
  });

  it('bounds capture-time gesture recovery to the exact visible toggle', async () => {
    fixture();
    const { isThemeGestureAt } = await import('./themeTransition');
    const box = { left: 20, top: 10, right: 60, bottom: 50 };
    expect(isThemeGestureAt(box, 40, 20)).toBe(true);
    expect(isThemeGestureAt(box, 61, 20)).toBe(false);
    expect(isThemeGestureAt(box, 40, 9)).toBe(false);
    expect(isThemeGestureAt(box, NaN, 20)).toBe(false);
  });

  it('honors mid-animation motion reduction and applies future requests without animation', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris('dark');
    state.reduced = true;
    [...state.watchers].forEach(cb => cb());
    expect(state.theme).toBe('dark');
    expect(f.overlays.size).toBe(0);
    expect(f.dataset).toEqual({});
    toggleThemeWithIris('light');
    expect(state.theme).toBe('light');
    expect(f.overlays.size).toBe(0);
    expect(state.watchers.size).toBe(0);
  });
});
