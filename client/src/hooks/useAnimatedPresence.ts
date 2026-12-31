import { useState, useEffect } from 'react';
import { motionTokens, useReducedMotion } from '@/lib/motion';

export interface AnimatedPresenceState {
  shouldRender: boolean;
  isExiting: boolean;
  /**
   * True immediately on Frame 0 when open so GPU-composited CSS enter springs
   * start at t=0ms (< 8.3ms click-to-motion latency at 120Hz, zero double-rAF dead delay).
   */
  isEntered: boolean;
}

/**
 * useAnimatedPresence - Apple 2027 ProMotion 120Hz Fluid Motion Lifecycle Hook
 * Renders and activates enter keyframes immediately on Frame 0 (`isOpen || mounted`)
 * with zero double-rAF dead frames, and keeps components mounted only for `durationMs`
 * while closing (0ms under the effective reduced-motion policy).
 */
export function useAnimatedPresence(
  isOpen: boolean,
  durationMs: number = motionTokens.duration.exit
): AnimatedPresenceState {
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(isOpen);
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      setIsExiting(false);
      return;
    }

    if (!mounted) {
      return;
    }

    const effectiveDuration = reduce ? 0 : Math.max(0, durationMs);
    if (effectiveDuration === 0) {
      setMounted(false);
      setIsExiting(false);
      return;
    }

    setIsExiting(true);
    const timer = setTimeout(() => {
      setMounted(false);
      setIsExiting(false);
    }, effectiveDuration);
    return () => clearTimeout(timer);
  }, [isOpen, durationMs, mounted, reduce]);

  return {
    shouldRender: isOpen || (mounted && !reduce),
    isExiting: !isOpen && !reduce && (isExiting || (mounted && durationMs > 0)),
    isEntered: isOpen,
  };
}
