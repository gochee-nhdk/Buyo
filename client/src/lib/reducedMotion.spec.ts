import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '@/stores/ui-store';
import {
  getEffectiveReducedMotion,
  getMotionScrollBehavior,
  resolveReducedMotion,
  subscribeEffectiveReducedMotion,
} from './reducedMotion';
import { shouldReduceMotion, triggerLiquidSpringClick } from '@/services/motionGuardian';

function setupMedia(initial = false, legacy = false) {
  let matches = initial;
  const listeners = new Set<() => void>();
  const add = vi.fn((listener: () => void) => listeners.add(listener));
  const remove = vi.fn((listener: () => void) => listeners.delete(listener));
  const query = {
    get matches() { return matches; },
    ...(legacy ? {
      addListener: add, removeListener: remove,
    } : {
      addEventListener: (_type: string, listener: () => void) => add(listener),
      removeEventListener: (_type: string, listener: () => void) => remove(listener),
    }),
  };
  const matchMedia = vi.fn(() => query);
  vi.stubGlobal('window', { matchMedia });
  return {
    add, remove, matchMedia, listeners,
    set(next: boolean) {
      matches = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

const cleanups: Array<() => void> = [];
const subscribe = (callback: () => void) => {
  const cleanup = subscribeEffectiveReducedMotion(callback);
  cleanups.push(cleanup);
  return cleanup;
};

beforeEach(() => {
  useUiStore.setState({
    lowPowerMode: false,
    lowPowerModeUserSet: false,
    respectSystemReducedMotion: false,
  });
});
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
  useUiStore.setState({
    lowPowerMode: false,
    lowPowerModeUserSet: false,
    respectSystemReducedMotion: false,
  });
});

describe('HIG system accessibility default', () => {
  it('honors Reduce Motion by default without removing the explicit opt-out', () => {
    expect(useUiStore.getInitialState().respectSystemReducedMotion).toBe(true);
    expect(resolveReducedMotion({lowPowerMode:false,respectSystemReducedMotion:true},true)).toBe(true);
    expect(resolveReducedMotion({lowPowerMode:false,respectSystemReducedMotion:false},true)).toBe(false);
  });
});

describe('Effective reduced-motion policy', () => {
  it('covers all eight combinations of low-power, system opt-in, and OS preference', () => {
    for (const lowPowerMode of [false, true]) {
      for (const respectSystemReducedMotion of [false, true]) {
        for (const os of [false, true]) {
          expect(resolveReducedMotion({ lowPowerMode, respectSystemReducedMotion }, os))
            .toEqual(lowPowerMode || (respectSystemReducedMotion && os));
        }
      }
    }
  });

  it('reacts to opt-in, runtime OS changes and opt-out without mutating hardware/manual settings', () => {
    const media = setupMedia(true);
    const changes: boolean[] = [];
    subscribe(() => changes.push(getEffectiveReducedMotion()));
    expect(getEffectiveReducedMotion()).toBe(false);
    expect(shouldReduceMotion()).toBe(false);
    expect(getMotionScrollBehavior()).toBe('smooth');

    useUiStore.getState().setRespectSystemReducedMotion(true);
    expect(changes).toEqual([true]);
    expect(shouldReduceMotion()).toBe(true);
    expect(getMotionScrollBehavior()).toBe('auto');

    media.set(false);
    expect(changes).toEqual([true, false]);
    media.set(true);
    expect(changes).toEqual([true, false, true]);

    useUiStore.getState().setRespectSystemReducedMotion(false);
    expect(changes).toEqual([true, false, true, false]);
    expect(useUiStore.getState().lowPowerMode).toBe(false);
    expect(useUiStore.getState().lowPowerModeUserSet).toBe(false);
    media.set(false);
    media.set(true);
    expect(changes).toHaveLength(4);
  });

  it('manual low-power overrides the OS preference, and turning it off restores the selected system policy', () => {
    const media = setupMedia(true);
    useUiStore.getState().setRespectSystemReducedMotion(true);
    useUiStore.getState().setLowPowerMode(true);
    const changes: boolean[] = [];
    subscribe(() => changes.push(getEffectiveReducedMotion()));
    expect(getEffectiveReducedMotion()).toBe(true);
    media.set(false);
    expect(changes).toEqual([]);
    useUiStore.getState().setLowPowerMode(false);
    expect(changes).toEqual([false]);
    media.set(true);
    expect(changes).toEqual([false, true]);
    expect(useUiStore.getState().lowPowerMode).toBe(false);
    expect(useUiStore.getState().lowPowerModeUserSet).toBe(true);
  });

  it('shares one native media listener and cleans up the final consumer (modern and older Safari APIs)', () => {
    for (const legacy of [false, true]) {
      const media = setupMedia(false, legacy);
      const first = subscribe(vi.fn());
      const second = subscribe(vi.fn());
      expect(media.add).toHaveBeenCalledTimes(1);
      first();
      expect(media.remove).not.toHaveBeenCalled();
      second();
      expect(media.remove).toHaveBeenCalledTimes(1);
      expect(media.listeners.size).toBe(0);
    }
  });

  it('defaults to full motion without OS API or when its API throws; preserves explicit manual low power', () => {
    useUiStore.getState().setRespectSystemReducedMotion(true);
    for (const fakeWindow of [undefined, {}, { matchMedia: () => { throw new Error('unavailable'); } }]) {
      vi.stubGlobal('window', fakeWindow);
      expect(getEffectiveReducedMotion()).toBe(false);
      useUiStore.getState().setLowPowerMode(true);
      expect(getEffectiveReducedMotion()).toBe(true);
      useUiStore.getState().setLowPowerMode(false);
    }
  });

  it('keeps only the latest WAAPI click pulse during rapid interaction', async () => {
    setupMedia(false);
    const finishes: Array<() => void> = [];
    const cancellations: Array<ReturnType<typeof vi.fn>> = [];
    const animate = vi.fn(() => {
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => { finish = resolve; });
      const cancel = vi.fn(finish);
      finishes.push(finish);
      cancellations.push(cancel);
      return { finished, cancel };
    });
    const target = { animate } as unknown as HTMLElement;
    triggerLiquidSpringClick(target);
    triggerLiquidSpringClick(target);
    await Promise.resolve();
    expect(cancellations[0]).toHaveBeenCalledTimes(1);
    expect(cancellations[1]).not.toHaveBeenCalled();
    triggerLiquidSpringClick(target);
    expect(cancellations[1]).toHaveBeenCalledTimes(1);
    finishes[2]();
    await Promise.resolve();
  });

  it('cancels a running WAAPI click effect when the opted-in preference changes', async () => {
    const media = setupMedia(false);
    useUiStore.getState().setRespectSystemReducedMotion(true);
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const cancel = vi.fn(finish);
    const animate = vi.fn(() => ({ finished, cancel }));
    const target = { animate } as unknown as HTMLElement;
    triggerLiquidSpringClick(target);
    expect(animate).toHaveBeenCalledTimes(1);
    media.set(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    await finished;
    await Promise.resolve();
    expect(media.remove).toHaveBeenCalledTimes(1);
    triggerLiquidSpringClick(target);
    expect(animate).toHaveBeenCalledTimes(1);
  });
});

describe('Motion policy consumers', () => {
  const src = (relative: string) => fs.readFileSync(path.resolve(import.meta.dirname, '..', relative), 'utf8');
  it('keeps CSS motion and hardware low-power attributes separate and disables delays/continuous layout morphs', () => {
    const app = src('app/App.tsx');
    const css = src('index.css');
    expect(app).toContain("root.setAttribute('data-low-power', lowPowerMode ? 'true' : 'false')");
    expect(app).toContain("root.setAttribute('data-reduced-motion', reducedMotion ? 'true' : 'false')");
    expect(css).toMatch(/html\[data-reduced-motion="true"\] \*::after\s*\{[\s\S]*?animation-delay: 0ms !important;[\s\S]*?transition-delay: 0ms !important;/);
    expect(css).not.toMatch(/@media\s*\(\s*prefers-reduced-motion/i);
    expect(css).toContain('html[data-reduced-motion="true"]::view-transition-old(*)');
  });

  it('reactively bypasses presence exit timers and cancels in-flight fullscreen/sidebar/note/draft FLIP animations', () => {
    const presence = src('hooks/useAnimatedPresence.ts');
    expect(presence).toContain('const reduce = useReducedMotion()');
    expect(presence).toContain('shouldRender: isOpen || (mounted && !reduce)');
    expect(presence).toContain('const effectiveDuration = reduce ? 0 : Math.max(0, durationMs)');
    expect(presence).toContain('[isOpen, durationMs, mounted, reduce]');
    const flips: Array<[string, string]> = [
      ['components/ui/AppleLiquidDialog.tsx', 'flipAnimRef.current?.cancel()'],
      ['components/layout/AppShell.tsx', 'cancelSidebarMotion()'],
      ['components/notes/QuickNoteWindow.tsx', 'compactMorphAnimRef.current?.cancel()'],
      ['components/notes/quick-note/WritingToolDraftPanel.tsx', 'flipAnimRef.current?.cancel()'],
    ];
    for (const [file, cancel] of flips) {
      expect(src(file)).toContain('const reducedMotion = useReducedMotion()');
      expect(src(file)).toContain(cancel);
    }
    expect(src('lib/themeTransition.ts')).toContain('subscribeEffectiveReducedMotion');
    expect(src('features/workspace/components/TodayFocusStrip.tsx')).toContain('pendingCompletionRef.current.delete(key)');
  });
});
