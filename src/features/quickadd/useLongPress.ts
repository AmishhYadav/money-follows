// Long press for touch (about half a second, cancelled by moving) and right-click / the context-menu
// key for Mac. After a long press fires, the click that follows is swallowed.

import { useCallback, useRef, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react';

export function useLongPress(onLong: () => void, ms = 450) {
  const timer = useRef<number>(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    start.current = null;
  }, []);

  return {
    onPointerDown: (e: ReactPointerEvent) => {
      // A mouse uses the context menu instead.
      if (e.pointerType === 'mouse') return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        fired.current = true;
        onLong();
      }, ms);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const s = start.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e: ReactMouseEvent) => {
      e.preventDefault();
      cancel();
      fired.current = true;
      onLong();
    },
    /** Put on onClickCapture: true when this click is the tail of a long press. */
    swallowClick: (e: ReactMouseEvent) => {
      if (fired.current) {
        e.preventDefault();
        e.stopPropagation();
        fired.current = false;
      }
    },
  };
}
