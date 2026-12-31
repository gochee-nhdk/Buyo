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
  motionTokens: { duration: { themeIris: 500, themeIrisClose: 460 }, easing: { iris: 'ease', irisClose: 'ease', spring: 'ease' } },
}));
vi.mock('@/lib/reducedMotion', () => ({
  getEffectiveReducedMotion: () => state.reduced,
  subscribeEffectiveReducedMotion: (cb: () => void) => {
    state.watchers.add(cb);
    return () => { state.watchers.delete(cb); };
  },
}));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
function fixture(native = true) {
  const classes = new Set<string>();
  const style = new Map<string, string>();
  const dataset: Record<string, string> = {};
  const snapshots: {
    update: () => void; ready: ReturnType<typeof deferred>; finished: ReturnType<typeof deferred>; skip: ReturnType<typeof vi.fn>;
  }[] = [];
  const overlays = new Set<object>();
  const doc = Object.assign(new EventTarget(), {
    documentElement: {
      classList: { remove: (key: string) => classes.delete(key), toggle: (key: string, enabled: boolean) => enabled ? classes.add(key) : classes.delete(key) },
      style: { setProperty: (key: string, val: string) => style.set(key, val), removeProperty: (key: string) => style.delete(key) },
      dataset,
    },
    querySelector: () => null,
    createElement: () => {
      const animation = { onfinish: null as (() => void) | null, oncancel: null as (() => void) | null, cancel: vi.fn() };
      const element = { id: '', style: {}, animate: vi.fn(() => animation), remove: () => overlays.delete(element) };
      return element;
    },
    body: { appendChild: (element: object) => overlays.add(element) },
    startViewTransition: native ? (update: () => void) => {
      const ready = deferred();
      const finished = deferred();
      // The browser may still run update after skipTransition; test that race explicitly.
      const skip = vi.fn();
      snapshots.push({ update, ready, finished, skip });
      return { ready: ready.promise, finished: finished.promise, skipTransition: skip };
    } : undefined,
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { innerWidth: 1200, innerHeight: 800 });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  return { doc, classes, dataset, style, snapshots, overlays };
}

describe('Interruptible theme transitions', () => {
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

  it('honors a rapid second toggle even before the first native update; stale callbacks cannot repaint dark', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris();
    expect(f.snapshots).toHaveLength(1);
    expect(state.theme).toBe('light');
    toggleThemeWithIris();
    expect(f.snapshots[0].skip).toHaveBeenCalledOnce();
    expect(state.theme).toBe('light');
    f.snapshots[0].update();
    f.snapshots[0].finished.resolve();
    await Promise.resolve();
    expect(state.theme).toBe('light');
    expect(state.writes).toEqual([]);
    expect(f.dataset).toEqual({});
    expect(f.style.size).toBe(0);
    expect(state.watchers.size).toBe(0);
  });

  it('keeps the normal iris, releases capture-only motion suppression when ready, and lets the next pointer action settle it', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris('dark');
    expect(f.dataset.themeCapturing).toBe('true');
    f.snapshots[0].update();
    expect(state.theme).toBe('dark');
    f.snapshots[0].ready.resolve();
    await Promise.resolve();
    expect(f.dataset.themeCapturing).toBeUndefined();
    expect(f.dataset.themeTransition).toBe('to-dark');
    const nextAction = new Event('pointerdown', { cancelable: true });
    expect(f.doc.dispatchEvent(nextAction)).toBe(true);
    expect(nextAction.defaultPrevented).toBe(false);
    expect(f.snapshots[0].skip).toHaveBeenCalledOnce();
    expect(f.dataset).toEqual({});
    expect(f.classes.has('dark')).toBe(true);
    toggleThemeWithIris();
    expect(f.snapshots).toHaveLength(2);
    f.snapshots[1].update();
    f.snapshots[0].finished.resolve(); // old completion must not clean the new transition
    await Promise.resolve();
    await Promise.resolve();
    expect(f.dataset.themeTransition).toBe('to-light');
    expect(state.theme).toBe('light');
    f.doc.dispatchEvent(new Event('keydown'));
    expect(f.dataset).toEqual({});
    expect(state.watchers.size).toBe(0);
  });

  it('commits the requested fallback theme on interaction and cleans every overlay on reversal', async () => {
    const f = fixture(false);
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris();
    expect(f.overlays.size).toBe(1);
    f.doc.dispatchEvent(new Event('pointerdown'));
    expect(state.theme).toBe('dark');
    expect(f.overlays.size).toBe(0);
    toggleThemeWithIris();
    expect(state.theme).toBe('light');
    expect(f.overlays.size).toBe(1);
    toggleThemeWithIris(); // latest toggle reverses while the fallback is still playing
    expect(state.theme).toBe('dark');
    expect(f.overlays.size).toBe(0);
    vi.runAllTimers();
    expect(state.theme).toBe('dark');
    expect(state.watchers.size).toBe(0);
  });

  it('applies effective reduction immediately and ensures no late update can override the next theme', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris('dark');
    state.reduced = true;
    [...state.watchers].forEach(cb => cb());
    expect(state.theme).toBe('dark');
    expect(f.dataset).toEqual({});
    toggleThemeWithIris('light');
    f.snapshots[0].update();
    expect(state.theme).toBe('light');
    expect(f.snapshots).toHaveLength(1);
    expect(state.watchers.size).toBe(0);
  });
});
