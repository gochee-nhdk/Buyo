import { useState, useEffect, useRef, useCallback } from 'react';
import { useUiStore } from '../stores/ui-store';

/**
 * Apple macOS / iOS Liquid Glass Motion System Tokens - 120 FPS Edition
 * ─────────────────────────────────────────────────────────────────────
 * Master specification for durations, bezier curves, scales, and elevation.
 * Physics: spring stiffness/damping tuned to match Apple UISpringTimingParameters
 * on ProMotion (120Hz) displays. All keyframe animations use
 * cubic-bezier(0.16, 1, 0.3, 1) - Apple's signature "out-exponential" curve.
 *
 * Principles:
 *  - Immediate tactile response (< 16 ms visual latency)
 *  - GPU-only compositing: transform + opacity only (NO layout properties)
 *  - Continuous spring simulation with sub-stepping (8 steps/frame at 120fps)
 *  - Velocity carry-over for interruptible transitions
 *  - Liquid deformation (squash/stretch) proportional to velocity
 */
export const motionTokens = {
  duration: {
    press:      100,  // 100ms - tactile press instant feedback (Apple micro 100-150ms)
    micro:      120,  // 120ms - micro-interaction (icon swap, checkbox, badge)
    hover:      150,  // 150ms - hover state morphing
    tabContent: 140,  // 140ms - crisp directional tab content glide
    exit:       180,  // 180ms - unified ease-in exit timing (faster than enter)
    popover:    220,  // 220ms - fluid Apple popover/dropdown expand (overlay 200-300ms)
    modal:      260,  // 260ms - snappy modal/bottom sheet entrance (overlay 200-300ms)
    drawer:     280,  // 280ms - side drawer slide-in (overlay 200-300ms)
    toast:      280,  // 280ms - Dynamic Island HUD toast entrance (overlay 200-300ms)
    sidebar:    300,  // 300ms - sidebar width layout morph (layout 300-500ms)
    spatial:    320,  // 320ms - large spatial transitions (lightbox, window morph)
    themeIris:  500,  // 500ms - circular iris theme transition (Light -> Dark expand)
    themeIrisClose: 460, // 460ms - circular iris theme transition (Dark -> Light contract)
  },
  stagger: 35, // 35ms - Apple list/card stagger interval (30-50ms)
  staggerCap: 280, // Max cumulative stagger delay (ms) so long lists stay crisp
  tiers: {
    micro: { min: 100, max: 150, default: 120 },
    overlay: { min: 200, max: 300, default: 260 },
    layout: { min: 300, max: 500, default: 320 },
  },
  easing: {
    // Enter: Apple's signature out-exponential spring deceleration
    spring:      'cubic-bezier(0.16, 1, 0.3, 1)',
    // Move / Layout: Apple iOS/macOS fluid ease-in-out
    fluid:       'cubic-bezier(0.32, 0.72, 0, 1)',
    // Tactile press & snap-back
    snappy:      'cubic-bezier(0.18, 0.9, 0.22, 1)',
    // Gentle ease-out deceleration for popovers & slides
    smooth:      'cubic-bezier(0.22, 1, 0.36, 1)',
    // Exit: crisp ease-in acceleration out of viewport
    exit:        'cubic-bezier(0.32, 0, 0.67, 0)',
    // Subtle physical badge bounce (slight overshoot)
    subtleBounce:'cubic-bezier(0.34, 1.18, 0.64, 1)',
    // Theme iris clip-path curve - Apple fluid deceleration
    iris:        'cubic-bezier(0.22, 1, 0.36, 1)',
    irisClose:   'cubic-bezier(0.32, 0.72, 0, 1)',
    // Linear for shimmer/orb float
    linear:      'linear',
  },
  // Physical spring config for useAppleTabSpring - critically tuned Apple UISpring (ζ ≈ 0.94)
  spring: {
    stiffness: 520,  // Crisp immediate impulse without overdamped sluggish tail
    damping:   32,   // Critically tuned damping (ζ ≈ 0.94) for smooth, zero-jitter settle
    mass:      0.55, // Natural Apple ProMotion 120fps physical weight
  },
  scale: {
    hover:        1.012,
    press:        0.98,
    activeSubtle: 0.988,
    dragElevation:1.016,
    modalEntrance:0.965,
  },
  elevation: {
    rest:    '0 2px 12px rgba(0, 0, 0, 0.04)',
    hover:   '0 8px 28px rgba(0, 0, 0, 0.09)',
    dragging:'0 28px 70px rgba(0, 0, 0, 0.28), 0 4px 18px rgba(0, 0, 0, 0.14)',
    modal:   '0 32px 88px rgba(0, 0, 0, 0.30), inset 0 1.5px 1px rgba(255, 255, 255, 0.95)',
  }
} as const;

/**
 * Always-On Apple Motion Policy:
 * Ignores OS/browser `prefers-reduced-motion: reduce` so all animations run at full fidelity.
 * Only returns true if the user explicitly enabled in-app "Chế độ máy yếu" (`lowPowerMode`).
 */
export function useReducedMotion(): boolean {
  return useUiStore((s) => s.lowPowerMode);
}

/**
 * Persistent Active Tab Indicator Hook
 * Calculates pixel-perfect position (left, top, width, height) of the active tab element
 * relative to the track container.
 * - Morphing & spatial continuity: Single persistent indicator moves between tabs.
 * - Uses ResizeObserver & requestAnimationFrame to prevent layout shifts.
 */
export interface TabIndicatorRect {
  left: number;
  top: number;
  width: number;
  height: number;
  ready: boolean;
}

export function useTabIndicator(
  containerRef: React.RefObject<HTMLElement | null>,
  activeTabId: string,
  dependencies: any[] = []
): TabIndicatorRect {
  const [indicator, setIndicator] = useState<TabIndicatorRect>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    ready: false,
  });

  const rafIdRef = useRef<number | null>(null);

  const update = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`);
    if (!activeEl) return;

    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
    }
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      setIndicator({
        left: activeEl.offsetLeft,
        top: activeEl.offsetTop,
        width: activeEl.offsetWidth,
        height: activeEl.offsetHeight,
        ready: true,
      });
    });
  }, [containerRef, activeTabId]);

  useEffect(() => {
    update();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
      };
    }

    const observer = new ResizeObserver(() => { update(); });
    observer.observe(container);
    return () => {
      observer.disconnect();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [update, ...dependencies]);

  return indicator;
}

/**
 * Apple-Quality macOS / Liquid Glass Shared Navigation Pill Spring Engine - 120 FPS
 *
 * Implements an authentic continuous physical spring simulation:
 * - Spring: stiffness 480, damping 32, mass 0.65
 * - 8 sub-steps per frame for silky 120fps stability
 * - Velocity-based liquid deformation (scaleX stretch 1.000-1.040, scaleY squash 0.985-1.000)
 * - True physical continuity: Position & width morph simultaneously
 * - Fully interruptible: Rapid clicking immediately redirects momentum
 * - Settling precision: dist < 0.08px, speed < 0.8px/s
 * - GPU-only: transform3d + width (no layout triggers)
 */
export interface AppleTabSpringOptions {
  stiffness?: number;
  damping?: number;
  mass?: number;
  allowDeformation?: boolean;
  orientation?: 'horizontal' | 'vertical';
}

export function useAppleTabSpring(
  containerRef: React.RefObject<HTMLElement | null>,
  pillRef: React.RefObject<HTMLElement | null>,
  activeTabId: string,
  options: AppleTabSpringOptions = {}
) {
  const {
    stiffness = motionTokens.spring.stiffness,
    damping   = motionTokens.spring.damping,
    mass      = motionTokens.spring.mass,
    allowDeformation = true,
    orientation = 'horizontal',
  } = options;

  const isVertical = orientation === 'vertical';
  const reducedMotion = useReducedMotion();
  const stateRef = useRef({
    pos: 0, size: 0,
    vPos: 0, vSize: 0,
    targetPos: 0, targetSize: 0,
    animating: false,
    lastTime: 0,
    initialized: false,
    rafId: 0,
  });

  const snap = useCallback((pos: number, size: number) => {
    const pill = pillRef.current;
    if (!pill) return;
    pill.style.transformOrigin = '';
    if (isVertical) {
      pill.style.transform = `translate3d(0, ${pos}px, 0) scale(1, 1)`;
      pill.style.height = `${size}px`;
    } else {
      pill.style.transform = `translate3d(${pos}px, 0, 0) scale(1, 1)`;
      pill.style.width = `${size}px`;
    }
    pill.style.willChange = 'auto';
    pill.style.opacity = '1';
  }, [pillRef, isVertical]);

  useEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill) return;

    const targetEl = container.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`);
    if (!targetEl) return;

    const targetPos = isVertical ? targetEl.offsetTop : targetEl.offsetLeft;
    const targetSize = isVertical ? targetEl.offsetHeight : targetEl.offsetWidth;

    // If tab or container is currently unrendered / hidden (size 0), defer initialization until visible
    if (targetSize <= 0) {
      const raf = requestAnimationFrame(() => {
        const nextPos = isVertical ? targetEl.offsetTop : targetEl.offsetLeft;
        const nextSize = isVertical ? targetEl.offsetHeight : targetEl.offsetWidth;
        if (nextSize > 0) {
          stateRef.current.pos = nextPos;
          stateRef.current.size = nextSize;
          stateRef.current.targetPos = nextPos;
          stateRef.current.targetSize = nextSize;
          stateRef.current.initialized = true;
          snap(nextPos, nextSize);
        }
      });
      return () => cancelAnimationFrame(raf);
    }

    const state = stateRef.current;
    state.targetPos = targetPos;
    state.targetSize = targetSize;

    // First render initialization or reduced-motion preference: snap immediately without rAF loop
    if (!state.initialized || state.size <= 0 || reducedMotion) {
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
      state.animating = false;
      state.pos = targetPos;
      state.size = targetSize;
      state.vPos = 0; state.vSize = 0;
      state.initialized = true;
      snap(targetPos, targetSize);
      return;
    }

    // Cancel any running frame before starting new one
    if (state.rafId) cancelAnimationFrame(state.rafId);

    state.lastTime = performance.now();
    state.animating = true;
    let isFirstFrame = true;
    // Lock final layout size once BEFORE rAF so the spring loop is 100% GPU compositor-only (zero layout thrashing)
    if (isVertical) {
      pill.style.height = `${targetSize}px`;
      pill.style.transformOrigin = 'center top';
    } else {
      pill.style.width = `${targetSize}px`;
      pill.style.transformOrigin = 'left center';
    }
    pill.style.willChange = 'transform';

    const step = (now: number) => {
      if (!state.animating) return;

      // Pause & snap cleanly if the tab is backgrounded so we never burn idle CPU/battery
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        state.pos = state.targetPos;
        state.size = state.targetSize;
        state.vPos = 0;
        state.vSize = 0;
        state.animating = false;
        snap(state.pos, state.size);
        return;
      }

      const rawDt = (now - state.lastTime) / 1000;
      state.lastTime = now;

      // On the first rAF frame after a route switch, cap dt to 16.7ms so any commit latency
      // never causes the pill to teleport/stutter on frame 1; cap subsequent frames at 50ms.
      const maxDt = isFirstFrame ? 0.0167 : 0.050;
      isFirstFrame = false;
      const dtTotal = Math.min(Math.max(rawDt, 0.0005), maxDt);

      // 8 sub-steps per frame → silky 120fps physics stability
      const SUB = 8;
      const dt = dtTotal / SUB;

      for (let i = 0; i < SUB; i++) {
        // Position spring
        const fPos = -stiffness * (state.pos - state.targetPos) - damping * state.vPos;
        state.vPos += (fPos / mass) * dt;
        state.pos  += state.vPos * dt;

        // Size spring
        const fSize = -stiffness * (state.size - state.targetSize) - damping * state.vSize;
        state.vSize += (fSize / mass) * dt;
        state.size  += state.vSize * dt;
      }

      const dist  = Math.abs(state.pos - state.targetPos) + Math.abs(state.size - state.targetSize);
      const speed = Math.abs(state.vPos) + Math.abs(state.vSize);

      // Tight settling - eliminates micro-jitter at rest
      if (dist < 0.08 && speed < 0.8) {
        state.pos = state.targetPos;
        state.size = state.targetSize;
        state.vPos = 0; state.vSize = 0;
        state.animating = false;
        snap(state.pos, state.size);
        return;
      }

      // Authentic Apple Liquid Spring Deformation (Mercury droplet / Fluid glass dynamics)
      let scaleX = 1;
      let scaleY = 1;
      if (allowDeformation) {
        const vAbs = Math.abs(state.vPos);
        // Stretch dynamically along travel axis, compress perpendicular axis to conserve apparent volume
        const stretch  = Math.min(vAbs * 0.00007, 0.065);
        const compress = Math.min(vAbs * 0.000035, 0.032);

        if (isVertical) {
          // Vertical motion: stretch vertically, squash horizontally
          scaleY = +(1 + stretch).toFixed(4);
          scaleX = +(1 - compress).toFixed(4);
        } else {
          // Horizontal motion: stretch horizontally, squash vertically
          scaleX = +(1 + stretch).toFixed(4);
          scaleY = +(1 - compress).toFixed(4);
        }
      }

      const sizeRatio = state.targetSize > 0 ? Math.max(0.2, state.size / state.targetSize) : 1;
      if (isVertical) {
        const finalScaleY = +(sizeRatio * scaleY).toFixed(4);
        pill.style.transform = `translate3d(0, ${state.pos.toFixed(3)}px, 0) scale(${scaleX}, ${finalScaleY})`;
      } else {
        const finalScaleX = +(sizeRatio * scaleX).toFixed(4);
        pill.style.transform = `translate3d(${state.pos.toFixed(3)}px, 0, 0) scale(${finalScaleX}, ${scaleY})`;
      }

      state.rafId = requestAnimationFrame(step);
    };

    state.rafId = requestAnimationFrame(step);

    return () => {
      state.animating = false;
      if (state.rafId) cancelAnimationFrame(state.rafId);
      pill.style.transformOrigin = '';
      pill.style.willChange = 'auto';
    };
  }, [activeTabId, stiffness, damping, mass, allowDeformation, isVertical, reducedMotion, snap]);

  // Handle container resize & visibility restoration
  useEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      const targetEl = container.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`);
      if (!targetEl) return;
      const targetPos = isVertical ? targetEl.offsetTop : targetEl.offsetLeft;
      const targetSize = isVertical ? targetEl.offsetHeight : targetEl.offsetWidth;
      if (targetSize <= 0) return;

      const state = stateRef.current;
      state.targetPos = targetPos;
      state.targetSize = targetSize;
      if (!state.animating || !state.initialized || state.size <= 0) {
        state.pos = targetPos;
        state.size = targetSize;
        state.initialized = true;
        snap(targetPos, targetSize);
      }
    });

    observer.observe(container);
    const initialTarget = container.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`);
    if (initialTarget) observer.observe(initialTarget);
    return () => observer.disconnect();
  }, [activeTabId, isVertical, snap]);
}

/**
 * Directional Tab Switch Hook
 * Determines if switching forward (index increases → x: +8px) or backward.
 * Returns 'forward' | 'backward' | 'initial'
 */
export function useDirectionalTab<T extends string>(
  currentTab: T,
  tabOrder: readonly T[]
): {
  direction: 'forward' | 'backward';
  animationClass: string;
} {
  const prevTabRef = useRef<T>(currentTab);
  const directionRef = useRef<'forward' | 'backward'>('forward');

  if (prevTabRef.current !== currentTab) {
    const prevIndex = tabOrder.indexOf(prevTabRef.current);
    const currIndex = tabOrder.indexOf(currentTab);
    if (prevIndex !== -1 && currIndex !== -1 && prevIndex !== currIndex) {
      directionRef.current = currIndex > prevIndex ? 'forward' : 'backward';
    }
    prevTabRef.current = currentTab;
  }

  const direction = directionRef.current;
  return {
    direction,
    animationClass: direction === 'forward' ? 'apple-tab-content-enter' : 'apple-tab-content-enter-rev',
  };
}
