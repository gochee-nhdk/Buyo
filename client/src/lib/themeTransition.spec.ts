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

function fixture() {
  const classes = new Set<string>();
  const dataset: Record<string, string> = {};
  const overlays = new Set<ReturnType<typeof createElement>>();
  const attributes = new Map<string, string>();
  function createElement() {
    const element = Object.assign(new EventTarget(), {
      id: '', className: '', style: {} as Record<string, string>,
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      remove: () => overlays.delete(element),
    });
    return element;
  }
  const startViewTransition = vi.fn(() => { throw Error('Never block live document hit-testing'); });
  const doc = Object.assign(new EventTarget(), {
    documentElement: {
      classList: { remove: (key: string) => classes.delete(key), toggle: (key: string, enabled: boolean) => enabled ? classes.add(key) : classes.delete(key) },
      dataset,
    },
    querySelector: () => null,
    createElement,
    body: { appendChild: (element: ReturnType<typeof createElement>) => overlays.add(element) },
    startViewTransition,
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { innerWidth: 1200, innerHeight: 800 });
  return { doc, classes, dataset, overlays, attributes, startViewTransition };
}

describe('Live, interruptible theme feedback', () => {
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

  it('commits each toggle synchronously and preserves animation without any document snapshot', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris();
    expect(state.theme).toBe('dark');
    expect(f.classes.has('dark')).toBe(true);
    expect(f.overlays.size).toBe(1);
    const first = [...f.overlays][0];
    expect(first.style.pointerEvents).toBe('none');
    expect(first.style.animation).toContain('340ms');
    expect(f.attributes.get('aria-hidden')).toBe('true');
    toggleThemeWithIris();
    expect(state.theme).toBe('light');
    expect(f.classes.has('dark')).toBe(false);
    expect(f.overlays.size).toBe(1);
    expect([...f.overlays][0].style.animation).toContain('300ms');
    toggleThemeWithIris();
    expect(state.theme).toBe('dark');
    expect(state.writes).toEqual(['dark','light','dark']);
    expect(f.startViewTransition).not.toHaveBeenCalled();
    expect(state.watchers.size).toBe(1);
    vi.runAllTimers();
    expect(f.overlays.size).toBe(0);
    expect(f.dataset).toEqual({});
    expect(state.watchers.size).toBe(0);
  });

  it('does not swallow pointer/keyboard actions or suppress the rest of the UI', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris('dark');
    const pointer = new Event('pointerdown', { cancelable: true });
    const key = new Event('keydown', { cancelable: true });
    expect(f.doc.dispatchEvent(pointer)).toBe(true);
    expect(f.doc.dispatchEvent(key)).toBe(true);
    expect(pointer.defaultPrevented).toBe(false);
    expect(key.defaultPrevented).toBe(false);
    expect(f.dataset.themeTransition).toBe('interactive');
    expect(f.dataset.themeCapturing).toBeUndefined();
    expect(f.startViewTransition).not.toHaveBeenCalled();
    [...f.overlays][0].dispatchEvent(new Event('animationend'));
    expect(f.overlays.size).toBe(0);
    expect(f.dataset).toEqual({});
  });

  it('a late end/cancel from an old feedback layer cannot clear the latest one', async () => {
    const f = fixture();
    const { toggleThemeWithIris } = await import('./themeTransition');
    toggleThemeWithIris();
    const old = [...f.overlays][0];
    toggleThemeWithIris();
    old.dispatchEvent(new Event('animationend'));
    old.dispatchEvent(new Event('animationcancel'));
    expect(f.overlays.size).toBe(1);
    expect(f.dataset.themeTransition).toBe('interactive');
    expect(state.theme).toBe('light');
    vi.runAllTimers();
    expect(f.dataset).toEqual({});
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
