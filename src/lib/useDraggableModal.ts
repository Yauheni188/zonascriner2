import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

interface Offset {
  x: number;
  y: number;
}

export function useDraggableModal(open: boolean) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const dragStateRef = useRef<{
    startClientX: number;
    startClientY: number;
    startOffsetX: number;
    startOffsetY: number;
    minDx: number;
    maxDx: number;
    minDy: number;
    maxDy: number;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      setOffset({ x: 0, y: 0 });
      setDragging(false);
      dragStateRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const rawDx = e.clientX - ds.startClientX;
      const rawDy = e.clientY - ds.startClientY;
      const clampedDx = Math.max(ds.minDx, Math.min(ds.maxDx, rawDx));
      const clampedDy = Math.max(ds.minDy, Math.min(ds.maxDy, rawDy));
      setOffset({
        x: ds.startOffsetX + clampedDx,
        y: ds.startOffsetY + clampedDy,
      });
    };

    const stopDrag = () => {
      if (!dragStateRef.current) return;
      dragStateRef.current = null;
      setDragging(false);
      document.body.style.userSelect = '';
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
      document.body.style.userSelect = '';
    };
  }, [open]);

  const handleHeaderPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea, label')) return;

      const el = dialogRef.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      dragStateRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startOffsetX: offset.x,
        startOffsetY: offset.y,
        minDx: 80 - rect.right,
        maxDx: vw - 80 - rect.left,
        minDy: 8 - rect.top,
        maxDy: vh - 48 - rect.top,
      };
      setDragging(true);
      document.body.style.userSelect = 'none';
    },
    [offset.x, offset.y]
  );

  return {
    dialogRef,
    offset,
    dragging,
    handleHeaderPointerDown,
    dialogStyle: {
      transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
    } as React.CSSProperties,
  };
}
