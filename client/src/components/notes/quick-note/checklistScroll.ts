/** Use the whole Note canvas only when fixed metadata/footer would leave less
 * than one useful row-sized viewport; there is never a nested vertical owner. */
export function shouldScrollChecklistCanvas(canvasHeight: number, fixedChromeHeight: number, paddingHeight: number): boolean {
  return Math.max(0, canvasHeight - fixedChromeHeight - paddingHeight) < 88;
}

export interface ChecklistScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export function clampChecklistScrollTop(metrics: ChecklistScrollMetrics, value: number): number {
  return Math.max(0, Math.min(Math.max(0, metrics.scrollHeight - metrics.clientHeight), value));
}

export function getChecklistWheelPixels(delta: number, deltaMode: number, clientHeight: number): number {
  return delta * (deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(1, clientHeight) : 1);
}

export function getChecklistKeyboardScrollTop(key: string, metrics: ChecklistScrollMetrics, shiftKey = false): number | null {
  const page = Math.max(44, metrics.clientHeight - 32);
  switch (key) {
    case 'ArrowDown': return clampChecklistScrollTop(metrics, metrics.scrollTop + 44);
    case 'ArrowUp': return clampChecklistScrollTop(metrics, metrics.scrollTop - 44);
    case 'PageDown': return clampChecklistScrollTop(metrics, metrics.scrollTop + page);
    case 'PageUp': return clampChecklistScrollTop(metrics, metrics.scrollTop - page);
    case ' ': return clampChecklistScrollTop(metrics, metrics.scrollTop + (shiftKey ? -page : page));
    case 'Home': return 0;
    case 'End': return clampChecklistScrollTop(metrics, metrics.scrollHeight);
    default: return null;
  }
}

/** Directly scroll only the known Note owner. scrollIntoView() could move the
 * main dashboard, and bounding rects may be scaled during the FLIP transition. */
export function getChecklistRevealTop(metrics: ChecklistScrollMetrics, ownerRect: { top: number; bottom: number }, targetRect: { top: number; bottom: number }, margin = 6): number {
  const visibleHeight = ownerRect.bottom - ownerRect.top;
  if (visibleHeight <= 0 || metrics.clientHeight <= 0) return metrics.scrollTop;
  const scale = visibleHeight / metrics.clientHeight;
  const safeMargin = Math.min(margin * scale, visibleHeight / 4);
  const top = ownerRect.top + safeMargin;
  const bottom = ownerRect.bottom - safeMargin;
  let delta = 0;
  if (targetRect.top < top || targetRect.bottom - targetRect.top > bottom - top) delta = targetRect.top - top;
  else if (targetRect.bottom > bottom) delta = targetRect.bottom - bottom;
  return clampChecklistScrollTop(metrics, metrics.scrollTop + delta / scale);
}

export function revealChecklistControl(owner: HTMLElement, control: HTMLElement): void {
  if (owner === control || !owner.contains(control)) return;
  const ownerRect = owner.getBoundingClientRect();
  const row = control.closest<HTMLElement>('[data-checklist-row]') || control;
  const rowRect = row.getBoundingClientRect();
  const targetRect = rowRect.height <= ownerRect.height ? rowRect : control.getBoundingClientRect();
  owner.scrollTop = getChecklistRevealTop(owner, ownerRect, targetRect);
}
