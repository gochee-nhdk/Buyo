import { useState, useEffect } from 'react';
import { motionTokens } from '@/lib/motion';
import { shouldReduceMotion } from '@/services/motionGuardian';

export interface AnimatedPresenceState {
  shouldRender: boolean;
  isExiting: boolean;
  /**
   * True once Frame 0 has painted and two animation frames have settled so GPU-composited
   * CSS enter springs start cleanly at t=0ms without frame drops after cold-start hydration.
   */
  isEntered: boolean;
}

/**
 * useAnimatedPresence - Apple 2027 Fluid Motion Lifecycle Hook
 * Renders on Frame 0 (`isOpen || mounted`) while activating `isEntered` after a two-frame
 * rAF settle (`rAF -> rAF`) so cold-start heavy chunks never eat the CSS keyframe clock,
 * and keeps components mounted only for `durationMs` while closing (0ms in low-power mode).
 */
export function useAnimatedPresence(
  isOpen: boolean,
  durationMs: number = motionTokens.duration.exit
): AnimatedPresenceState {
  const [mounted, setMounted] = useState(isOpen);
  const [isExiting, setIsExiting] = useState(false);
  const [isEntered, setIsEntered] = useState(() =>
    isOpen && (shouldReduceMotion() || typeof requestAnimationFrame === 'undefined')
  );

  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      setIsExiting(false);

      if (shouldReduceMotion() || typeof requestAnimationFrame === 'undefined') {
        setIsEntered(true);
        return;
      }

      setIsEntered(false);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setIsEntered(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      };
    }

    if (!mounted) {
      setIsEntered(false);
      return;
    }

    const effectiveDuration = shouldReduceMotion() ? 0 : Math.max(0, durationMs);
    if (effectiveDuration === 0) {
      setMounted(false);
      setIsExiting(false);
      setIsEntered(false);
      return;
    }

    setIsExiting(true);
    const timer = setTimeout(() => {
      setMounted(false);
      setIsExiting(false);
      setIsEntered(false);
    }, effectiveDuration);
    return () => clearTimeout(timer);
  }, [isOpen, durationMs, mounted]);

  const reduce = shouldReduceMotion();
  return {
    shouldRender: isOpen || mounted,
    isExiting: !isOpen && (isExiting || (mounted && !reduce && durationMs > 0)),
    isEntered: isOpen && (isEntered || reduce || typeof requestAnimationFrame === 'undefined'),
  };
}
