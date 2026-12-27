import { motionTokens } from '../lib/motion';
import { logRecoveredError } from '@/lib/logger';

/**
 * ==============================================================================
 * BUYO - ALWAYS-ON APPLE MOTION HELPER
 * ==============================================================================
 * Animations and spring transitions ALWAYS run at full fidelity regardless of
 * OS/browser `prefers-reduced-motion: reduce` settings. Only an explicit
 * in-app Low-Power Mode (`data-low-power="true"`) reduces effects.
 * ==============================================================================
 */

export function shouldReduceMotion(): boolean {
  if (typeof document !== 'undefined') {
    return document.documentElement?.dataset?.lowPower === 'true';
  }
  return false;
}

class MotionGuardianAgent {
  /**
   * Retained for backward compatibility. Always-on motion is enforced natively
   * by omitting all `prefers-reduced-motion` media queries and JS checks.
   */
  public enforceMotion(): void {
    // Always-on motion: OS prefers-reduced-motion is intentionally ignored.
  }

  public shouldReduceMotion(): boolean {
    return shouldReduceMotion();
  }
}

export function triggerLiquidSpringClick(target: HTMLElement | null): void {
  if (!target || shouldReduceMotion()) return;
  try {
    target.animate(
      [
        { transform: 'scale3d(1, 1, 1)' },
        { transform: 'scale3d(0.952, 0.952, 1)' },
        { transform: 'scale3d(1.028, 1.028, 1)' },
        { transform: 'scale3d(1, 1, 1)' },
      ],
      {
        duration: motionTokens.duration.modal,
        easing: motionTokens.easing.spring,
        fill: 'none',
      }
    );
  } catch (err) { logRecoveredError('motionGuardian', err); }
}

export const motionGuardian = new MotionGuardianAgent();
