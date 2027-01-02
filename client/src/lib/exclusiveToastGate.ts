// Exclusive fullscreen work (e.g. live camera) owns the visible viewport.
// A reference-counted gate keeps nested/exiting owners from prematurely
// exposing global actionable notifications.
const owners = new Set<symbol>();
const listeners = new Set<() => void>();
function publish() { for (const listener of listeners) listener(); }
export function holdExclusiveToastGate(): () => void {
  const owner = Symbol();
  const wasOpen = owners.size === 0;
  owners.add(owner);
  if (wasOpen) publish();
  return () => { if (owners.delete(owner) && owners.size === 0) publish(); };
}
export const isExclusiveToastGateHeld = () => owners.size > 0;
export function subscribeExclusiveToastGate(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
