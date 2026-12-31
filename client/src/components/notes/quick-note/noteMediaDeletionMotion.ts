import { motionTokens } from '@/lib/motion';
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

/** An inert image/card snapshot clipped to the visible scrolling editor, in
 * its canvas' local coordinates (including a temporarily scaled note window). */
export function computeMediaVanishGeometry(source: Rect, editor: Rect, host: Rect, hostWidth: number, hostHeight: number) {
  const left = Math.max(editor.left, host.left);
  const top = Math.max(editor.top, host.top);
  const right = Math.min(editor.right, host.right);
  const bottom = Math.min(editor.bottom, host.bottom);
  const sx = hostWidth / (host.right - host.left);
  const sy = hostHeight / (host.bottom - host.top);
  if (![sx, sy, left, top, right, bottom, source.left, source.top, source.right, source.bottom].every(Number.isFinite) ||
      sx <= 0 || sy <= 0 || right <= left || bottom <= top || source.right <= source.left || source.bottom <= source.top ||
      Math.min(source.right, right) <= Math.max(source.left, left) || Math.min(source.bottom, bottom) <= Math.max(source.top, top)) return null;
  return {
    clip: { left: (left - host.left) * sx, top: (top - host.top) * sy, width: (right - left) * sx, height: (bottom - top) * sy },
    ghost: { left: (source.left - left) * sx, top: (source.top - top) * sy, width: (source.right - source.left) * sx, height: (source.bottom - source.top) * sy },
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
  const geometry = computeMediaVanishGeometry(source.getBoundingClientRect(), editor.getBoundingClientRect(), host.getBoundingClientRect(), host.clientWidth, host.clientHeight);
  if (!geometry) return null;
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  if (!win) return null;
  const clip = doc.createElement('div');
  const ghost = source.cloneNode(true) as HTMLElement;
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
    win.removeEventListener('resize', cancel);
    win.visualViewport?.removeEventListener('resize', cancel);
    win.visualViewport?.removeEventListener('scroll', cancel);
    observer?.disconnect();
    ghost.removeEventListener('animationend', onEnd);
    ghost.removeEventListener('animationcancel', onEnd);
    clip.remove();
    resolveCompletion?.();
    onDisposed?.();
  };
  const onEnd = (event: Event) => { if (event.target === ghost) cancel(); };
  // Catch changes to a clipped canvas (window resizing, Note sidebar/mode or
  // mobile keyboard geometry). The ghost must never float into another view.
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
    for (const entry of entries) {
      const rect = entry.target.getBoundingClientRect();
      if (entry.target === host && (Math.abs(rect.width - hostRect.width) > 0.5 || Math.abs(rect.height - hostRect.height) > 0.5)) cancel();
    }
  });
  const hostRect = host.getBoundingClientRect();
  try {
    clip.setAttribute('aria-hidden', 'true');
    clip.inert = true;
    Object.assign(clip.style, { position: 'absolute', overflow: 'hidden', pointerEvents: 'none', left: `${geometry.clip.left}px`, top: `${geometry.clip.top}px`, width: `${geometry.clip.width}px`, height: `${geometry.clip.height}px` });
    for (const el of [ghost, ...ghost.querySelectorAll('*')]) {
      for (const attr of ['id', 'data-image-id', 'data-file-id', 'data-file-url', 'data-media-type', 'contenteditable', 'autofocus']) el.removeAttribute(attr);
      if (el.matches('a,button,[tabindex]')) el.setAttribute('tabindex', '-1');
    }
    // Drop inherited entrance animations so the clone stays still while saving.
    ghost.classList.remove('apple-attachment-entering', 'apple-img-vanishing', 'apple-file-vanishing');
    ghost.classList.add('apple-note-media-vanish-ghost');
    Object.assign(ghost.style, { position: 'absolute', margin: '0', maxWidth: 'none', maxHeight: 'none', minWidth: '0', minHeight: '0', boxSizing: 'border-box', pointerEvents: 'none', left: `${geometry.ghost.left}px`, top: `${geometry.ghost.top}px`, width: `${geometry.ghost.width}px`, height: `${geometry.ghost.height}px` });
    clip.append(ghost);
    host.append(clip);
    // Native scroll anchoring may fire when a line is removed. Cancel only on
    // an explicit new scroll/edit gesture, not our own reflow.
    editor.addEventListener('wheel', cancel, { passive: true });
    editor.addEventListener('touchmove', cancel, { passive: true });
    editor.addEventListener('keydown', cancel);
    win.addEventListener('resize', cancel, { passive: true });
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
        ghost.style.setProperty('--note-media-vanish-delay', `${delay}ms`);
        ghost.addEventListener('animationend', onEnd);
        ghost.addEventListener('animationcancel', onEnd);
        ghost.classList.add(kind === 'image' ? 'apple-img-vanishing' : 'apple-file-vanishing');
        timer = setTimeout(cancel, delay + motionTokens.duration.spatial + 80);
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
    await visual?.finish(typeof delay === 'number' ? delay : 0);
  } catch {
    visual?.cancel();
  }
  return true;
}
