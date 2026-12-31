import { useLayoutEffect, useRef, useCallback } from 'react';
import { useEffectiveReducedMotion } from './reducedMotion';

/**
 * Apple-inspired Liquid Glass Motion System Tokens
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
    press:      80,   // 80ms - instant ProMotion 120Hz tactile press feedback
    micro:      120,  // 120ms - micro-interaction (icon swap, checkbox, badge)
    hover:      140,  // 140ms - hover state morphing
    tabContent: 180,  // 180ms - crisp directional tab content glide
    exit:       150,  // 150ms - unified ease-in exit timing (zero drag)
    popover:    180,  // 180ms - snappy Apple popover/dropdown expand
    modal:      220,  // 220ms - silky modal/bottom sheet entrance
    drawer:     240,  // 240ms - side drawer slide-in
    toast:      220,  // 220ms - Dynamic Island HUD toast entrance
    sidebar:    220,  // 220ms - sidebar width layout morph
    spatial:    260,  // 260ms - large spatial transitions (lightbox, window morph)
    themeIris:  340,  // 340ms - circular iris theme transition (Light -> Dark expand)
    themeIrisClose: 300, // 300ms - circular iris theme transition (Dark -> Light contract)
  },
  stagger: 22, // 22ms - ProMotion 120Hz list/card stagger interval
  staggerCap: 160, // Max cumulative stagger delay (ms) so long lists stay instant
  tiers: {
    micro: { min: 80, max: 140, default: 120 },
    overlay: { min: 150, max: 240, default: 220 },
    layout: { min: 220, max: 340, default: 260 },
  },
  easing: {
    // Enter: Apple 2027 ProMotion 120Hz out-exponential deceleration
    spring:      'cubic-bezier(0.16, 1, 0.3, 1)',
    // Move / Layout: Apple iOS/macOS fluid ease-in-out
    fluid:       'cubic-bezier(0.2, 0.85, 0.25, 1)',
    // Tactile press & snap-back
    snappy:      'cubic-bezier(0.2, 0.9, 0.3, 1)',
    // Gentle ease-out deceleration for popovers & slides
    smooth:      'cubic-bezier(0.25, 1, 0.5, 1)',
    // Exit: crisp ease-in acceleration out of viewport
    exit:        'cubic-bezier(0.4, 0, 1, 1)',
    // Subtle physical badge bounce (slight overshoot)
    subtleBounce:'cubic-bezier(0.34, 1.18, 0.64, 1)',
    // Theme iris clip-path curve - Apple fluid deceleration
    iris:        'cubic-bezier(0.16, 1, 0.3, 1)',
    irisClose:   'cubic-bezier(0.2, 0.85, 0.25, 1)',
    // Linear for shimmer/orb float
    linear:      'linear',
  },
  // Physical spring config for useAppleTabSpring - ProMotion 120Hz crisp UISpring (zero overshoot jitter)
  spring: {
    stiffness: 580,  // Instant 120Hz impulse with zero perceptible lag
    damping:   38,   // Critically damped settle with crisp stop
    mass:      0.55, // Lightweight Apple ProMotion physical feel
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

/** Default full-fidelity motion, unless low-power mode or the user's
 * explicit opt-in to their system's reduced-motion preference requests less. */
export function useReducedMotion(): boolean {
  return useEffectiveReducedMotion();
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
 * - Transform-only frame loop; layout size changes once per target/resize
 */
export interface AppleTabSpringOptions {
  stiffness?: number;
  damping?: number;
  mass?: number;
  allowDeformation?: boolean;
  orientation?: 'horizontal' | 'vertical';
}

/** Transform geometry is relative to the currently locked layout size.
 * This stays continuous when the target changes before a spring settles. */
export function tabPillTransform(pos: number, size: number, baseSize: number, velocity: number, isVertical: boolean, allowDeformation: boolean): string {
  const speed = allowDeformation ? Math.abs(velocity) : 0;
  const stretch = Math.min(speed * 0.00007, 0.065);
  const compress = Math.min(speed * 0.000035, 0.032);
  const ratio = baseSize > 0 ? Math.max(0.001, size / baseSize) : 1;
  const axial = +(ratio * (1 + stretch)).toFixed(4);
  const cross = +(1 - compress).toFixed(4);
  return isVertical
    ? `translate3d(0, ${pos.toFixed(3)}px, 0) scale(${cross}, ${axial})`
    : `translate3d(${pos.toFixed(3)}px, 0, 0) scale(${axial}, ${cross})`;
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
    targetPos: 0, targetSize: 0, baseSize: 0,
    animating: false,
    lastTime: 0, startTime: 0,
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

  useLayoutEffect(() => {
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
          stateRef.current.baseSize = nextSize;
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
    if (!state.initialized || state.size <= 0 || reducedMotion ||
        (Math.abs(state.pos - targetPos) < 0.08 && Math.abs(state.size - targetSize) < 0.08 && Math.abs(state.vPos) + Math.abs(state.vSize) < 0.8)) {
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
      state.animating = false;
      state.pos = targetPos;
      state.size = targetSize;
      state.baseSize = targetSize;
      state.vPos = 0; state.vSize = 0;
      state.initialized = true;
      snap(targetPos, targetSize);
      return;
    }

    // Cancel any running frame before starting new one
    if (state.rafId) cancelAnimationFrame(state.rafId);

    state.lastTime = performance.now();
    state.startTime = state.lastTime;
    state.animating = true;
    let isFirstFrame = true;
    // Lock final layout size once BEFORE rAF so the spring loop is 100% GPU compositor-only (zero layout thrashing)
    state.baseSize = targetSize;
    if (isVertical) {
      pill.style.height = `${targetSize}px`;
      pill.style.transformOrigin = 'center top';
    } else {
      pill.style.width = `${targetSize}px`;
      pill.style.transformOrigin = 'left center';
    }
    pill.style.willChange = 'transform';
    // Updating layout width without an inverse transform causes a one-frame
    // size jump before the first rAF, especially on rapid tab switches.
    pill.style.transform = tabPillTransform(state.pos, state.size, state.baseSize, state.vPos, isVertical, allowDeformation);

    const step = (now: number) => {
      if (!state.animating) return;

      // Pause & snap cleanly if the tab is backgrounded so we never burn idle CPU/battery
      if ((typeof document !== 'undefined' && document.visibilityState === 'hidden') || now - state.startTime >= 700) {
        state.pos = state.targetPos;
        state.size = state.targetSize;
        state.vPos = 0;
        state.vSize = 0;
        state.animating = false;
        state.rafId = 0;
        state.baseSize = state.targetSize;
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
        state.rafId = 0;
        state.baseSize = state.targetSize;
        snap(state.pos, state.size);
        return;
      }

      // The translate3d(...) transform uses the actual locked layout size,
      // not the latest target size (which may change during a resize).
      pill.style.transform = tabPillTransform(state.pos, state.size, state.baseSize, state.vPos, isVertical, allowDeformation);

      state.rafId = requestAnimationFrame(step);
    };

    state.rafId = requestAnimationFrame(step);

    return () => {
      state.animating = false;
      if (state.rafId) cancelAnimationFrame(state.rafId);
      state.rafId = 0;
      // Keep the last transform origin until the next layout effect rebases
      // the active animation; resetting it here changes the visual position.
      pill.style.willChange = 'auto';
    };
  }, [activeTabId, stiffness, damping, mass, allowDeformation, isVertical, reducedMotion, snap]);

  // Handle container resize & visibility restoration (rAF-coalesced to prevent layout thrashing)
  useLayoutEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill || typeof ResizeObserver === 'undefined') return;

    let resizeRafId: number | null = null;
    const scheduleSnap = () => {
      if (resizeRafId !== null) return;
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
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
          state.baseSize = targetSize;
          state.vPos = 0; state.vSize = 0;
          state.initialized = true;
          snap(targetPos, targetSize);
        }
      });
    };

    const observer = new ResizeObserver(scheduleSnap);

    observer.observe(container);
    const initialTarget = container.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`);
    if (initialTarget) observer.observe(initialTarget);
    return () => {
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      observer.disconnect();
    };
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
