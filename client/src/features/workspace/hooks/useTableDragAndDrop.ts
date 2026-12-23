import { useState, useCallback, useRef, useLayoutEffect } from 'react';
import type { WorkspaceTabType } from './useWorkspaceData';

export function useTableDragAndDrop(
  activeTab: WorkspaceTabType,
  onReorder: (
    type: WorkspaceTabType,
    sourceId: string,
    targetId: string,
    position: 'top' | 'bottom'
  ) => void
) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'top' | 'bottom' | null>(null);

  // Refs for active pointer/touch drag sessions so window listeners always read fresh values
  const pointerActiveRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const draggedIdRef = useRef<string | null>(null);
  const dragOverIdRef = useRef<string | null>(null);
  const dropPositionRef = useRef<'top' | 'bottom' | null>(null);
  const dragGhostRef = useRef<HTMLDivElement>(null);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const pendingPointRef = useRef<{ x: number; y: number } | null>(null);
  const moveRafRef = useRef<number | null>(null);

  const positionGhost = useCallback((clientX: number, clientY: number) => {
    pointerPosRef.current = { x: clientX, y: clientY };
    const el = dragGhostRef.current;
    if (!el) return;
    const maxX = Math.max(12, window.innerWidth - 316);
    const maxY = Math.max(12, window.innerHeight - 56);
    const x = Math.min(Math.max(12, clientX + 16), maxX);
    const y = Math.min(Math.max(12, clientY - 22), maxY);
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }, []);

  const resetDragState = useCallback(() => {
    if (moveRafRef.current !== null) {
      cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    pendingPointRef.current = null;
    pointerActiveRef.current = false;
    pointerIdRef.current = null;
    draggedIdRef.current = null;
    dragOverIdRef.current = null;
    dropPositionRef.current = null;
    pointerPosRef.current = null;
    setDraggedId(null);
    setDragOverId(null);
    setDropPosition(null);
  }, []);

  // Lock grabbing cursor, prevent accidental text selection, allow Esc cancel, and snap initial ghost position
  useLayoutEffect(() => {
    if (!draggedId) return;
    if (pointerPosRef.current) {
      positionGhost(pointerPosRef.current.x, pointerPosRef.current.y);
    }
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        resetDragState();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [draggedId, positionGhost, resetDragState]);

  const updateDropTargetFromPoint = useCallback((clientX: number, clientY: number) => {
    const sourceId = draggedIdRef.current;
    if (!sourceId) return;

    const el = document.elementFromPoint(clientX, clientY);
    const row = el?.closest<HTMLElement>('tr[data-row-id]');
    const targetId = row?.getAttribute('data-row-id');
    if (!row || !targetId || targetId === sourceId) {
      if (dragOverIdRef.current !== null) {
        dragOverIdRef.current = null;
        dropPositionRef.current = null;
        setDragOverId(null);
        setDropPosition(null);
      }
      return;
    }

    const rect = row.getBoundingClientRect();
    const pos: 'top' | 'bottom' = clientY > rect.top + rect.height / 2 ? 'bottom' : 'top';
    if (dragOverIdRef.current !== targetId || dropPositionRef.current !== pos) {
      dragOverIdRef.current = targetId;
      dropPositionRef.current = pos;
      setDragOverId(targetId);
      setDropPosition(pos);
    }
  }, []);

  const commitPointerDrop = useCallback(() => {
    if (moveRafRef.current !== null) {
      cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    if (pendingPointRef.current) {
      const { x, y } = pendingPointRef.current;
      pendingPointRef.current = null;
      updateDropTargetFromPoint(x, y);
    }
    const sourceId = draggedIdRef.current;
    const targetId = dragOverIdRef.current;
    const pos = dropPositionRef.current;
    if (sourceId && targetId && sourceId !== targetId && pos) {
      onReorder(activeTab, sourceId, targetId, pos);
    }
    resetDragState();
  }, [activeTab, onReorder, resetDragState, updateDropTargetFromPoint]);

  // Attach global drag listeners ONLY while a drag session is active (zero idle non-passive listeners)
  // and coalesce move events into a single rAF performing DOM reads BEFORE DOM transform writes.
  useLayoutEffect(() => {
    if (!draggedId) return;

    const flushPointerMove = () => {
      moveRafRef.current = null;
      if (!pointerActiveRef.current || !pendingPointRef.current) return;
      const { x, y } = pendingPointRef.current;
      pendingPointRef.current = null;
      // Phase 1: DOM reads (elementFromPoint + getBoundingClientRect) BEFORE any style mutation
      updateDropTargetFromPoint(x, y);
      // Phase 2: GPU compositor transform write
      positionGhost(x, y);
    };

    const schedulePointerMove = (clientX: number, clientY: number) => {
      pendingPointRef.current = { x: clientX, y: clientY };
      if (moveRafRef.current === null) {
        moveRafRef.current = requestAnimationFrame(flushPointerMove);
      }
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      if (!pointerActiveRef.current) return;
      if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return;
      if (e.cancelable) e.preventDefault();
      schedulePointerMove(e.clientX, e.clientY);
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      if (!pointerActiveRef.current) return;
      if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return;
      commitPointerDrop();
    };

    const onWindowPointerCancel = () => {
      if (!pointerActiveRef.current) return;
      resetDragState();
    };

    const onWindowTouchMove = (e: TouchEvent) => {
      if (!pointerActiveRef.current) return;
      const touch = e.touches[0];
      if (!touch) return;
      if (e.cancelable) e.preventDefault();
      schedulePointerMove(touch.clientX, touch.clientY);
    };

    const onWindowTouchEnd = () => {
      if (!pointerActiveRef.current) return;
      commitPointerDrop();
    };

    const onWindowTouchCancel = () => {
      if (!pointerActiveRef.current) return;
      resetDragState();
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('blur', onWindowPointerCancel);
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowTouchEnd);
    window.addEventListener('touchcancel', onWindowTouchCancel);

    return () => {
      if (moveRafRef.current !== null) {
        cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
      pendingPointRef.current = null;
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
      window.removeEventListener('blur', onWindowPointerCancel);
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('touchend', onWindowTouchEnd);
      window.removeEventListener('touchcancel', onWindowTouchCancel);
    };
  }, [draggedId, commitPointerDrop, positionGhost, resetDragState, updateDropTargetFromPoint]);

  const handleDragStart = useCallback((id: string, e: React.DragEvent) => {
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
    draggedIdRef.current = id;
    setDraggedId(id);
  }, []);

  const handleDragOver = useCallback(
    (id: string, e: React.DragEvent) => {
      e.preventDefault();
      const sourceId = draggedIdRef.current || draggedId;
      if (!sourceId || sourceId === id) return;
      e.dataTransfer.dropEffect = 'move';
      const rect = e.currentTarget.getBoundingClientRect();
      const isBottom = e.clientY > rect.top + rect.height / 2;
      const pos = isBottom ? 'bottom' : 'top';
      if (dragOverIdRef.current !== id || dropPositionRef.current !== pos) {
        dragOverIdRef.current = id;
        dropPositionRef.current = pos;
        setDragOverId(id);
        setDropPosition(pos);
      }
    },
    [draggedId]
  );

  const handleDragLeave = useCallback(
    (id: string, e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
      if (dragOverIdRef.current === id) {
        dragOverIdRef.current = null;
        dropPositionRef.current = null;
        setDragOverId(null);
        setDropPosition(null);
      }
    },
    []
  );

  const handleDrop = useCallback(
    (id: string, e: React.DragEvent) => {
      e.preventDefault();
      const sourceId = draggedIdRef.current || draggedId || e.dataTransfer.getData('text/plain');
      const pos = dropPositionRef.current || dropPosition || 'bottom';
      if (sourceId && sourceId !== id) {
        onReorder(activeTab, sourceId, id, pos);
      }
      resetDragState();
    },
    [activeTab, draggedId, dropPosition, onReorder, resetDragState]
  );

  const handleDragEnd = useCallback(() => {
    resetDragState();
  }, [resetDragState]);

  const handlePointerDown = useCallback((id: string, e: React.PointerEvent) => {
    // Engage unified pointer drag for primary mouse button, touch, and pen
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    pointerActiveRef.current = true;
    pointerIdRef.current = e.pointerId;
    draggedIdRef.current = id;
    pointerPosRef.current = { x: e.clientX, y: e.clientY };
    setDraggedId(id);
  }, []);

  const handleTouchStart = useCallback((id: string, e: React.TouchEvent) => {
    if (pointerActiveRef.current) return;
    pointerActiveRef.current = true;
    pointerIdRef.current = null;
    draggedIdRef.current = id;
    const touch = e.touches[0];
    if (touch) { pointerPosRef.current = { x: touch.clientX, y: touch.clientY }; }
    setDraggedId(id);
  }, []);

  const handleKeyboardReorder = useCallback(
    (id: string, direction: 'up' | 'down', orderedIds: string[]) => {
      const idx = orderedIds.indexOf(id);
      if (idx === -1) return;
      if (direction === 'up' && idx > 0) {
        onReorder(activeTab, id, orderedIds[idx - 1], 'top');
      } else if (direction === 'down' && idx < orderedIds.length - 1) {
        onReorder(activeTab, id, orderedIds[idx + 1], 'bottom');
      }
    },
    [activeTab, onReorder]
  );

  return {
    draggedId,
    dragOverId,
    dropPosition,
    dragGhostRef,
    handleDragStart,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleDragEnd,
    handlePointerDown,
    handleTouchStart,
    handleKeyboardReorder,
  };
}
