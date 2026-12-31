import { motionTokens } from '@/lib/motion';
import { zIndexTokens } from '@/lib/designTokens';
import { shouldReduceMotion } from '@/services/motionGuardian';

export type MediaVanishKind = 'image' | 'file';
export interface MediaVanish {
  /** Only call after IndexedDB confirms the mutation. */
  finish: (delayMs?: number) => Promise<void>;
  cancel: () => void;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Capture only the visible portion of the selected occurrence. The clipped
 * snapshot moves as one compositor layer in viewport coordinates, so it can
 * travel beyond the Note's editor without exposing previously hidden pixels. */
export function computeMediaFlyoutGeometry(source: Rect, editor: Rect, host: Rect, viewport: Rect) {
  const left = Math.max(source.left, editor.left, host.left, viewport.left);
  const top = Math.max(source.top, editor.top, host.top, viewport.top);
  const right = Math.min(source.right, editor.right, host.right, viewport.right);
  const bottom = Math.min(source.bottom, editor.bottom, host.bottom, viewport.bottom);
  if (![left, top, right, bottom, viewport.left, viewport.top, viewport.right, viewport.bottom].every(Number.isFinite) ||
      right <= left || bottom <= top || viewport.right <= viewport.left || viewport.bottom <= viewport.top) return null;
  const center = (left + right) / 2;
  const flyRight = center >= (viewport.left + viewport.right) / 2;
  const clearance = 48;
  // Even without scaling/fading, the entire clipped rectangle clears its
  // nearest horizontal edge. The gentle vertical offset adds a natural arc.
  const x = flyRight ? viewport.right - left + clearance : viewport.left - right - clearance;
  const y = -Math.min(170, Math.max(38, (viewport.bottom - viewport.top) * 0.12));
  return {
    clip: { left, top, width: right - left, height: bottom - top },
    ghost: { left: source.left - left, top: source.top - top, width: source.right - source.left, height: source.bottom - source.top },
    flight: { x, y, durationMs: Math.abs(x) > 900 ? motionTokens.duration.themeIris : motionTokens.duration.spatial },
  };
}

/** Serializes media deletion per note, so a second click can't race an earlier
 * save/rollback. Different notes don't have to wait on each other's writes. */
export function createMediaDeletionGate() {
  const pending = new Set<string>();
  return {
    enter(noteId: string): (() => void) | null {
      if (pending.has(noteId)) return null;
      pending.add(noteId);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        pending.delete(noteId);
      };
    },
  };
}

/** A purely visual clone that lives OUTSIDE the editable/persisted DOM. Never
 * delays a write, adds animation markup to saved HTML, or retains attachment
 * identity. A failed write drops the clone and restores the real content. */
export function captureNoteMediaVanish(
  host: HTMLElement | null,
  editor: HTMLElement | null,
  source: HTMLElement | null,
  kind: MediaVanishKind,
  onDisposed?: () => void,
): MediaVanish | null {
  if (shouldReduceMotion() || !host || !editor || !source || !editor.contains(source) || !host.isConnected) return null;
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  if (!win || !doc.body) return null;
  const vv = win.visualViewport;
  const viewport = vv && vv.width > 0 && vv.height > 0
    ? { left: vv.offsetLeft, top: vv.offsetTop, right: vv.offsetLeft + vv.width, bottom: vv.offsetTop + vv.height }
    : { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight };
  const hostRect = host.getBoundingClientRect();
  const sourceRect = source.getBoundingClientRect();
  const geometry = computeMediaFlyoutGeometry(sourceRect, editor.getBoundingClientRect(), hostRect, viewport);
  if (!geometry) return null;
  const clip = doc.createElement('div');
  const ghost = source.cloneNode(true) as HTMLElement;
  // The source may be inside a scaled Note. Freeze its original layout and
  // scale the clone once, so text and images do not jump when portaled.
  const layoutWidth = source.offsetWidth || geometry.ghost.width;
  const layoutHeight = source.offsetHeight || geometry.ghost.height;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let completion: Promise<void> | null = null;
  let resolveCompletion: (() => void) | undefined;
  const cancel = () => {
    if (disposed) return;
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    editor.removeEventListener('wheel', cancel);
    editor.removeEventListener('touchmove', cancel);
    editor.removeEventListener('keydown', cancel);
    doc.removeEventListener('pointerdown', cancel, true);
    doc.removeEventListener('visibilitychange', cancelWhenHidden);
    win.removeEventListener('resize', cancel);
    win.removeEventListener('blur', cancel);
    win.visualViewport?.removeEventListener('resize', cancel);
    win.visualViewport?.removeEventListener('scroll', cancel);
    observer?.disconnect();
    clip.removeEventListener('animationend', onEnd);
    clip.removeEventListener('animationcancel', onEnd);
    clip.remove();
    resolveCompletion?.();
    onDisposed?.();
  };
  const onEnd = (event: Event) => { if (event.target === clip) cancel(); };
  const cancelWhenHidden = () => { if (doc.visibilityState === 'hidden') cancel(); };
  // Catch changes to a clipped canvas (window resizing, Note sidebar/mode or
  // mobile keyboard geometry). The ghost must never float into another view.
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
    for (const entry of entries) {
      const rect = entry.target.getBoundingClientRect();
      if (entry.target === host && (Math.abs(rect.width - hostRect.width) > 0.5 || Math.abs(rect.height - hostRect.height) > 0.5)) cancel();
    }
  });
  try {
    clip.setAttribute('aria-hidden', 'true');
    clip.inert = true;
    clip.classList.add('apple-note-media-flyout');
    Object.assign(clip.style, {
      position: 'fixed', overflow: 'hidden', pointerEvents: 'none', zIndex: String(zIndexTokens.quickNoteSubmodal),
      left: `${geometry.clip.left}px`, top: `${geometry.clip.top}px`,
      width: `${geometry.clip.width}px`, height: `${geometry.clip.height}px`,
    });
    clip.style.setProperty('--note-media-flyout-x', `${geometry.flight.x}px`);
    clip.style.setProperty('--note-media-flyout-y', `${geometry.flight.y}px`);
    clip.style.setProperty('--note-media-flyout-duration', `${geometry.flight.durationMs}ms`);
    for (const el of [ghost, ...ghost.querySelectorAll('*')]) {
      for (const attr of ['id', 'data-image-id', 'data-file-id', 'data-file-url', 'data-media-type', 'contenteditable', 'autofocus']) el.removeAttribute(attr);
      if (el.matches('a,button,[tabindex]')) el.setAttribute('tabindex', '-1');
    }
    // Drop inherited entrance animations so the clone stays still while saving.
    ghost.classList.remove('apple-attachment-entering', 'apple-img-vanishing', 'apple-file-vanishing');
    ghost.classList.add('apple-note-media-vanish-ghost');
    Object.assign(ghost.style, { position: 'absolute', margin: '0', maxWidth: 'none', maxHeight: 'none', minWidth: '0', minHeight: '0', boxSizing: 'border-box', pointerEvents: 'none', left: `${geometry.ghost.left}px`, top: `${geometry.ghost.top}px`, width: `${layoutWidth}px`, height: `${layoutHeight}px`,
      transformOrigin: '0 0', transform: `scale3d(${geometry.ghost.width / layoutWidth}, ${geometry.ghost.height / layoutHeight}, 1)`,
    });
    clip.append(ghost);
    doc.body.append(clip);
    // Native scroll anchoring may fire when a line is removed. Cancel only on
    // an explicit new scroll/edit gesture, not our own reflow.
    editor.addEventListener('wheel', cancel, { passive: true });
    editor.addEventListener('touchmove', cancel, { passive: true });
    editor.addEventListener('keydown', cancel);
    // New user interactions interrupt an optional visual without interrupting
    // durable writes. Avoid any full-screen hit target or stale protected pixels.
    doc.addEventListener('pointerdown', cancel, { capture: true, passive: true });
    doc.addEventListener('visibilitychange', cancelWhenHidden);
    win.addEventListener('resize', cancel, { passive: true });
    win.addEventListener('blur', cancel, { passive: true });
    win.visualViewport?.addEventListener('resize', cancel, { passive: true });
    win.visualViewport?.addEventListener('scroll', cancel, { passive: true });
    observer?.observe(host);
    return {
      finish(delayMs = 0) {
        if (completion) return completion;
        if (disposed) return Promise.resolve();
        if (shouldReduceMotion() || !host.isConnected || !clip.isConnected) { cancel(); return Promise.resolve(); }
        completion = new Promise<void>((resolve) => { resolveCompletion = resolve; });
        const delay = Math.max(0, delayMs);
        clip.style.setProperty('--note-media-vanish-delay', `${delay}ms`);
        clip.addEventListener('animationend', onEnd);
        clip.addEventListener('animationcancel', onEnd);
        clip.classList.add(kind === 'image' ? 'apple-img-vanishing' : 'apple-file-vanishing');
        timer = setTimeout(cancel, delay + geometry.flight.durationMs + 80);
        return completion;
      },
      cancel,
    };
  } catch {
    cancel();
    return null;
  }
}

/** Keep the visual snapshot until persistence succeeds. Rollback and cleanup
 * are guaranteed on failure; canceled visuals never prevent data persistence. */
export async function persistNoteMediaRemoval(
  save: () => Promise<unknown>,
  visual: MediaVanish | null,
  onSaved: () => number | void,
  onFailed: () => void,
): Promise<boolean> {
  try {
    await save();
  } catch {
    visual?.cancel();
    onFailed();
    return false;
  }
  try {
    const delay = onSaved();
    // The mutation gate only protects persistence, not an optional visual tail.
    // A second removal may proceed immediately after the first durable save.
    void visual?.finish(typeof delay === 'number' ? delay : 0).catch(() => visual.cancel());
  } catch {
    visual?.cancel();
  }
  return true;
}
