import type { WorkspaceTabType } from '../hooks/useWorkspaceData';

export interface BatchDeleteSnapshot {
  tab: WorkspaceTabType;
  ids: readonly string[];
}

export function pickVisibleSelection(selected: ReadonlySet<string>, rows: readonly { id: string }[]): Set<string> {
  return new Set(rows.filter((row) => selected.has(row.id)).map((row) => row.id));
}

export function snapshotBatchDelete(tab: WorkspaceTabType, visibleSelection: ReadonlySet<string>): BatchDeleteSnapshot | null {
  return visibleSelection.size ? { tab, ids: [...visibleSelection] } : null;
}

/** Fail closed if the active tab, route, filters, or exact selected rows changed. */
export function isCurrentBatchDelete(snapshot: BatchDeleteSnapshot | null, tab: WorkspaceTabType, visibleSelection: ReadonlySet<string>, isActive: boolean): snapshot is BatchDeleteSnapshot {
  return Boolean(isActive && snapshot && snapshot.tab === tab && snapshot.ids.length > 0 &&
    snapshot.ids.length === visibleSelection.size && snapshot.ids.every((id) => visibleSelection.has(id)));
}

export interface BatchToolbarViewport {
  offsetLeft: number;
  offsetTop: number;
  width: number;
  height: number;
}

/** Anchor to visible workspace bounds even under sidebar, zoom or keyboard. */
export function computeBatchToolbarRegion(layoutWidth: number, layoutHeight: number, main: { left: number; right: number } | null, visual: BatchToolbarViewport | null) {
  const width = Math.max(0, layoutWidth);
  const height = Math.max(0, layoutHeight);
  const viewportLeft = Math.min(width, Math.max(0, visual?.offsetLeft ?? 0));
  const viewportRight = Math.max(viewportLeft, Math.min(width, viewportLeft + Math.max(0, visual?.width ?? width)));
  const mainLeft = main && main.right > main.left ? Math.max(viewportLeft, main.left) : viewportLeft;
  const mainRight = main && main.right > main.left ? Math.min(viewportRight, main.right) : viewportRight;
  const hasMain = mainRight > mainLeft;
  const left = Math.round(hasMain ? mainLeft : viewportLeft);
  const right = Math.round(width - (hasMain ? mainRight : viewportRight));
  const bottom = Math.max(0, Math.round(height - ((visual?.offsetTop ?? 0) + (visual?.height ?? height))));
  return { left, right, bottom, width: Math.max(0, width - left - right) };
}

/** Reserve a consistent width for selection labels; retain exact accessible counts. */
export function formatBatchCount(count: number): string {
  return count > 9999 ? '9999+' : String(Math.max(0, Math.trunc(count)));
}
