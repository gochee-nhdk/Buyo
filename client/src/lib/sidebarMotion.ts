import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { motionTokens } from './motion';

const ITEM = '[data-sidebar-motion-key]';
export type SidebarMotionItem = {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
  opacity?: number;
  scaleSurface?: boolean;
  enterFromLeft?: boolean;
  localScaleX?: number;
  localScaleY?: number;
};
type MotionTarget = { node: HTMLElement; geometry: SidebarMotionItem };

export function sidebarMotionFrames(before: SidebarMotionItem | undefined, after: SidebarMotionItem): Keyframe[] | null {
  if (after.width <= 0 || after.height <= 0) return null;
  if (!before && !after.enterFromLeft && after.opacity === undefined) return null;
  const dx = (before ? before.left - after.left : after.enterFromLeft ? -after.width : 0) / (after.localScaleX || 1);
  const dy = (before ? before.top - after.top : 0) / (after.localScaleY || 1);
  // Only the background/badge surface may stretch. All text and controls are translated.
  const sx = after.scaleSurface && before ? before.width / after.width : 1;
  const opacity = after.opacity === undefined ? undefined : before?.opacity ?? 0;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.005 &&
      (opacity === undefined || Math.abs(opacity - after.opacity!) < 0.005)) return null;
  return [
    { translate: `${dx}px ${dy}px`, ...(after.scaleSurface ? { scale: `${sx} 1` } : {}), ...(opacity !== undefined ? { opacity } : {}) },
    { translate: '0px 0px', ...(after.scaleSurface ? { scale: '1 1' } : {}), ...(opacity !== undefined ? { opacity: after.opacity } : {}) },
  ];
}

function readTargets(root: HTMLElement): MotionTarget[] {
  const rootRect = root.getBoundingClientRect();
  const localScaleX = root.offsetWidth > 0 ? rootRect.width / root.offsetWidth : 1;
  const localScaleY = root.offsetHeight > 0 ? rootRect.height / root.offsetHeight : 1;
  // Never walk the expensive workspace/editor DOM. Mark direct motion roots
  // and the small sidebar as the only opt-in subtree. Tables and long notes
  // do not increase the number of nodes queried during a disclosure.
  const targets: HTMLElement[] = [];
  for (const child of Array.from(root.children) as HTMLElement[]) {
    if (child.dataset?.sidebarMotionKey) targets.push(child);
    if (child.dataset?.sidebarMotionScope === 'true') targets.push(...child.querySelectorAll<HTMLElement>(ITEM));
  }
  return targets.flatMap(node => {
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || !node.dataset.sidebarMotionKey) return [];
    return [{
      node,
      geometry: {
        key: node.dataset.sidebarMotionKey,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        scaleSurface: node.dataset.sidebarMotionSurface === 'true',
        enterFromLeft: node.dataset.sidebarMotionEnter === 'left',
        localScaleX, localScaleY,
        ...(node.dataset.sidebarMotionOpacity === 'true' ? { opacity: Number(getComputedStyle(node).opacity) } : {}),
      },
    }];
  });
}

/** Per-disclosure FLIP. Capture BEFORE the state commit, cancel old WAAPI
 * effects AFTER capturing the current visual geometry, read final geometry as a
 * batch, then animate only individual translate/scale/opacity properties. No
 * width/margin updates, React renders, or layout reads inside an animation frame. */
export function createSidebarMotionController() {
  let pending: Map<string, SidebarMotionItem> | null = null;
  const animations = new Set<Animation>();
  const clearAnimations = () => {
    for (const animation of animations) {
      animation.onfinish = animation.oncancel = null;
      animation.cancel();
    }
    animations.clear();
  };
  return {
    capture(root: HTMLElement | null) {
      pending = new Map(root ? readTargets(root).map(({ geometry }) => [geometry.key, geometry]) : []);
    },
    play(root: HTMLElement | null, reduced: boolean) {
      const first = pending;
      pending = null;
      if (!root || reduced) { clearAnimations(); return; }
      if (!first) return;
      clearAnimations();
      const final = readTargets(root);
      for (const { node, geometry } of final) {
        const frames = sidebarMotionFrames(first.get(geometry.key), geometry);
        if (!frames || typeof node.animate !== 'function') continue;
        try {
          const animation = node.animate(frames, {
            duration: motionTokens.duration.sidebar,
            easing: motionTokens.easing.spring,
            fill: 'none',
          });
          animations.add(animation);
          const finish = () => { animations.delete(animation); };
          animation.onfinish = animation.oncancel = finish;
        } catch { /* Unsupported motion must never block a disclosure. */ }
      }
    },
    cancel() { pending = null; clearAnimations(); },
  };
}

export function useSidebarMotion(
  rootRef: RefObject<HTMLElement | null>,
  open: boolean,
  reduced: boolean,
  enabled = true,
) {
  const controllerRef = useRef<ReturnType<typeof createSidebarMotionController> | null>(null);
  if (!controllerRef.current) controllerRef.current = createSidebarMotionController();
  const capture = useCallback(() => {
    if (reduced || !enabled) controllerRef.current?.cancel();
    else controllerRef.current?.capture(rootRef.current);
  }, [rootRef, reduced, enabled]);
  const cancel = useCallback(() => controllerRef.current?.cancel(), []);
  useLayoutEffect(() => {
    if (!enabled || reduced) cancel();
    else controllerRef.current?.play(rootRef.current, false);
  }, [open, reduced, enabled, rootRef, cancel]);
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) cancel(); };
    window.addEventListener('resize', cancel);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancel();
      window.removeEventListener('resize', cancel);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [cancel]);
  return { capture, cancel };
}
