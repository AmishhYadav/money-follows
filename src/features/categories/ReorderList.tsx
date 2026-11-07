// Drag to reorder, with a keyboard alternative. Grab the handle and drag (the rows follow with a
// transform only), or focus the handle and press the arrow keys. The change is announced.
// Rows keep their own markup: `renderItem` receives the handle to place where it likes.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { DotsSixVertical } from '@phosphor-icons/react';
import { haptic } from '@/lib/haptics';
import { prefersReducedMotion } from '@/lib/platform';

interface Props<T extends { id: string }> {
  items: T[];
  onReorder: (ids: string[]) => void;
  /** Spoken name of a row: "Food delivery". */
  nameOf: (item: T) => string;
  renderItem: (item: T, handle: ReactNode) => ReactNode;
  className?: string;
}

interface Drag {
  id: string;
  index: number;
  to: number;
  startPageY: number;
  pageY: number;
  rects: Array<{ top: number; height: number }>;
  raf: number;
  lastClientY: number;
  pointer: number;
}

export function ReorderList<T extends { id: string }>({ items, onReorder, nameOf, renderItem, className = '' }: Props<T>) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const refocus = useRef<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  // After a keyboard move the row is a different DOM node position; give focus back to its handle.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    const h = nodes.current.get(refocus.current)?.querySelector<HTMLElement>('[data-reorder-handle]');
    refocus.current = null;
    h?.focus({ preventScroll: true });
  });

  const clear = () => {
    for (const el of nodes.current.values()) {
      el.style.transition = 'none';
      el.style.transform = '';
      el.style.zIndex = '';
    }
    requestAnimationFrame(() => {
      for (const el of nodes.current.values()) el.style.transition = '';
    });
  };

  const place = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    const list = itemsRef.current;
    const me = d.rects[d.index];
    const dy = d.pageY - d.startPageY;
    // Where the dragged row's centre sits among the others' original centres.
    const centre = me.top + dy + me.height / 2;
    let to = d.index;
    d.rects.forEach((r, i) => {
      if (i === d.index) return;
      const c = r.top + r.height / 2;
      if (i < d.index && centre < c) to = Math.min(to, i);
      if (i > d.index && centre > c) to = Math.max(to, i);
    });
    if (to !== d.to) {
      d.to = to;
      haptic();
    }
    const reduce = prefersReducedMotion();
    list.forEach((it, i) => {
      const el = nodes.current.get(it.id);
      if (!el) return;
      if (i === d.index) {
        el.style.transition = 'none';
        el.style.transform = `translateY(${dy}px)`;
        return;
      }
      let shift = 0;
      if (d.index < d.to && i > d.index && i <= d.to) shift = -me.height;
      if (d.index > d.to && i < d.index && i >= d.to) shift = me.height;
      el.style.transition = reduce ? 'none' : 'transform 220ms var(--ease-out)';
      el.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }, []);

  // Window listeners are registered once per drag; they call whatever the latest render defined.
  const latest = useRef({ move: (_e: PointerEvent) => {}, up: (_e: PointerEvent) => {}, cancel: (_e: PointerEvent) => {} });
  const listeners = useRef({
    move: (e: PointerEvent) => latest.current.move(e),
    up: (e: PointerEvent) => latest.current.up(e),
    cancel: (e: PointerEvent) => latest.current.cancel(e),
  }).current;

  const detach = () => {
    window.removeEventListener('pointermove', listeners.move);
    window.removeEventListener('pointerup', listeners.up);
    window.removeEventListener('pointercancel', listeners.cancel);
  };

  const loop = () => {
    const d = drag.current;
    if (!d) return;
    // Near the top or bottom of the window, scroll so the row can travel further.
    const edge = 72;
    const step = d.lastClientY < edge ? -14 : d.lastClientY > window.innerHeight - edge ? 14 : 0;
    if (step) {
      window.scrollBy(0, step);
      d.pageY = d.lastClientY + window.scrollY;
      place();
    }
    d.raf = requestAnimationFrame(loop);
  };

  const end = (commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.raf);
    detach();
    drag.current = null;
    setDragging(null);
    const list = itemsRef.current;
    const ids = list.map((i) => i.id);
    clear();
    if (commit && d.to !== d.index) {
      const [moved] = ids.splice(d.index, 1);
      ids.splice(d.to, 0, moved);
      onReorderRef.current(ids);
      setSaid(`${nameOf(list[d.index])} moved to position ${d.to + 1} of ${list.length}`);
      haptic();
    }
  };

  latest.current = {
    move: (e) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointer) return;
      d.lastClientY = e.clientY;
      d.pageY = e.clientY + window.scrollY;
      place();
    },
    up: (e) => {
      if (drag.current && e.pointerId === drag.current.pointer) end(true);
    },
    cancel: (e) => {
      if (drag.current && e.pointerId === drag.current.pointer) end(false);
    },
  };

  useEffect(
    () => () => {
      if (drag.current) cancelAnimationFrame(drag.current.raf);
      detach();
    },
    [],
  );

  const start = (e: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const list = itemsRef.current;
    const index = list.findIndex((i) => i.id === id);
    if (index < 0) return;
    e.preventDefault();
    const rects = list.map((it) => {
      const r = nodes.current.get(it.id)!.getBoundingClientRect();
      return { top: r.top + window.scrollY, height: r.height };
    });
    const pageY = e.clientY + window.scrollY;
    drag.current = { id, index, to: index, startPageY: pageY, pageY, rects, raf: 0, lastClientY: e.clientY, pointer: e.pointerId };
    const el = nodes.current.get(id)!;
    el.style.zIndex = '5';
    setDragging(id);
    haptic();
    window.addEventListener('pointermove', listeners.move);
    window.addEventListener('pointerup', listeners.up);
    window.addEventListener('pointercancel', listeners.cancel);
    drag.current.raf = requestAnimationFrame(loop);
  };

  const key = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const list = itemsRef.current;
    const i = list.findIndex((x) => x.id === id);
    const j = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : i;
    if (j === i || j < 0 || j >= list.length) return;
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const ids = list.map((x) => x.id);
    const [moved] = ids.splice(i, 1);
    ids.splice(j, 0, moved);
    refocus.current = id;
    onReorder(ids);
    setSaid(`${nameOf(list[i])} moved to position ${j + 1} of ${list.length}`);
    haptic();
  };

  return (
    <div className={className}>
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
      {items.map((item, index) => {
        const handle = (
          <button
            type="button"
            data-reorder-handle
            aria-label={`Reorder ${nameOf(item)}. Press the up or down arrow to move it.`}
            onPointerDown={(e) => start(e, item.id)}
            onKeyDown={(e) => key(e, item.id)}
            className="relative grid h-11 w-9 shrink-0 cursor-grab touch-none place-items-center rounded-[10px] text-ink-3 hover:bg-press focus-visible:text-ink active:cursor-grabbing"
          >
            <DotsSixVertical size={20} weight="bold" aria-hidden />
          </button>
        );
        return (
          <div
            key={item.id}
            ref={(el) => {
              if (el) nodes.current.set(item.id, el);
              else nodes.current.delete(item.id);
            }}
            className={`relative bg-surface ${index ? 'border-t-[0.5px] border-hairline' : ''} ${dragging === item.id ? 'shadow-[0_6px_18px_-8px_rgb(0_0_0/0.35)]' : ''}`}
          >
            {renderItem(item, handle)}
          </div>
        );
      })}
    </div>
  );
}
