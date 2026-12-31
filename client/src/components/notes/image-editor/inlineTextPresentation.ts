import { motionTokens } from '@/lib/motion';

const FRAME_INSET = 4;
const FRAME_HPAD = 23;

/** The hint is presentation-only; both visual nodes change without replacing the IME DOM. */
export function updateInlineTextEmptyChrome(
  frame: Pick<HTMLElement, 'dataset'> | null,
  input: Pick<HTMLElement, 'dataset'> | null,
  text: string
): boolean {
  const empty = text.length === 0;
  const state = String(empty);
  if (frame) frame.dataset.empty = state;
  if (input) input.dataset.empty = state;
  return empty;
}

/** Width/position are unzoomed CSS pixels. The empty hint is UI, not the annotation font. */
export function getInlineTextFrameGeometry({
  imageWidth,
  anchorX,
  textWidth,
  zoom,
  empty,
  fixedWidth,
  mobile,
}: {
  imageWidth: number;
  anchorX: number;
  textWidth: number;
  zoom: number;
  empty: boolean;
  fixedWidth: boolean;
  mobile: boolean;
}): { left: number; width: number } {
  const safeZoom = Math.max(0.5, Math.min(4, zoom || 1));
  const maxWidth = Math.max(1, imageWidth - FRAME_INSET * 2);
  const inset = Math.min(FRAME_INSET, Math.max(0, (imageWidth - maxWidth) / 2));
  const preferredUiWidth = (mobile ? 176 : 144) / safeZoom;
  const preferredWidth = empty && !fixedWidth
    ? preferredUiWidth
    : Math.max(textWidth + FRAME_HPAD, Math.min(preferredUiWidth, imageWidth));
  const width = Math.min(maxWidth, Math.max(1, Math.round(preferredWidth * 10) / 10));
  const left = Math.max(inset, Math.min(anchorX, imageWidth - width - inset));
  return { left, width };
}

export const INLINE_TEXT_TOOLBAR_SIZE = { width: 126, height: 36, gap: 8 } as const;

/** Keep controls within the actual, panned/zoomed editor stage; text coordinates remain untouched. */
export function getInlineTextToolbarGeometry({
  stageWidth,
  stageHeight,
  imageWidth,
  imageHeight,
  zoom,
  panX,
  panY,
  boxLeft,
  boxTop,
  boxHeight,
}: {
  stageWidth: number;
  stageHeight: number;
  imageWidth: number;
  imageHeight: number;
  zoom: number;
  panX: number;
  panY: number;
  boxLeft: number;
  boxTop: number;
  boxHeight: number;
}) {
  const scale = Math.max(0.5, Math.min(4, zoom || 1));
  const imageLeft = (stageWidth - imageWidth * scale) / 2 + panX;
  const imageTop = (stageHeight - imageHeight * scale) / 2 + panY;
  const screenX = imageLeft + boxLeft * scale;
  const screenY = imageTop + boxTop * scale;
  const { width, height, gap } = INLINE_TEXT_TOOLBAR_SIZE;
  const x = Math.max(4, Math.min(screenX, Math.max(4, stageWidth - width - 4)));
  const above = screenY - height - gap;
  const below = screenY + Math.max(1, boxHeight) * scale + gap;
  const y = above >= 4 && above + height <= stageHeight - 4
    ? above
    : below + height <= stageHeight - 4 && below >= 4
      ? below
      : Math.max(4, Math.min(above, Math.max(4, stageHeight - height - 4)));
  return { left: (x - screenX) / scale, top: (y - screenY) / scale, scale: 1 / scale };
}

/**
 * Exit is visual only: authoritative annotation/undo state is committed synchronously.
 * A non-interactive clone avoids keeping a second editable textbox, delaying history,
 * or allowing an obsolete timeout callback to delete a new annotation.
 */
export function animateInlineTextExit(
  original: HTMLElement | null,
  reduceMotion: boolean,
): (() => void) | null {
  if (reduceMotion || !original?.parentElement) return null;
  const ghost = original.cloneNode(true) as HTMLElement;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.removeAttribute('data-inline-text-editor');
  ghost.removeAttribute('id');
  for (const child of ghost.querySelectorAll<HTMLElement>('[id], [contenteditable], [tabindex], button, input, select, textarea, a[href]')) {
    child.removeAttribute('id');
    if (child.hasAttribute('contenteditable')) child.setAttribute('contenteditable', 'false');
    child.setAttribute('tabindex', '-1');
  }
  ghost.classList.add('apple-inline-text-exit');
  original.parentElement.appendChild(ghost);
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    clearTimeout(timer);
    ghost.removeEventListener('animationend', onEnd);
    ghost.remove();
  };
  const onEnd = (event: AnimationEvent) => {
    if (event.target === ghost && event.animationName === 'appleInlineTextExit') cleanup();
  };
  const timer = setTimeout(cleanup, motionTokens.duration.exit + 80);
  ghost.addEventListener('animationend', onEnd);
  return cleanup;
}
