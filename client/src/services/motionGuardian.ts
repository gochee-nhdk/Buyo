import { motionTokens } from '../lib/motion';
import { getEffectiveReducedMotion, subscribeEffectiveReducedMotion } from '@/lib/reducedMotion';
import { logRecoveredError } from '@/lib/logger';

/** The same effective policy drives CSS, shared hooks, and imperative WAAPI.
 * Keep animation enabled by default; honor explicit low-power and system opt-in. */
export function shouldReduceMotion(): boolean {
  return getEffectiveReducedMotion();
}

class MotionGuardianAgent {
  /** Compatibility shim; the shared policy is reactive and never patches browser APIs. */
  public enforceMotion(): void {}

  public shouldReduceMotion(): boolean {
    return shouldReduceMotion();
  }
}

const activeClickAnimations = new WeakMap<HTMLElement, Animation>();

export function triggerLiquidSpringClick(target: HTMLElement | null): void {
  if (!target || shouldReduceMotion()) return;
  try {
    activeClickAnimations.get(target)?.cancel();
    const animation = target.animate(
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
    // Stop an already-running click pulse when the user changes the setting
    // or the opted-in system motion preference updates.
    if (animation?.finished) {
      activeClickAnimations.set(target, animation);
      const unsubscribe = subscribeEffectiveReducedMotion(() => {
        if (shouldReduceMotion()) animation.cancel();
      });
      const cleanup = () => {
        unsubscribe();
        if (activeClickAnimations.get(target) === animation) activeClickAnimations.delete(target);
      };
      void animation.finished.then(cleanup, cleanup);
    }
  } catch (err) { logRecoveredError('motionGuardian', err); }
}

export const motionGuardian = new MotionGuardianAgent();
