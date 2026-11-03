// A sliding highlight: one element that glides between the items of a group (the Segmented
// thumb, the selected day in the calendar, the chosen grade). It replaces `layoutId`, which
// measured and animated in JavaScript on the main thread. Here the geometry is measured once per
// change and the slide is a CSS transition on transform, so it runs on the compositor.
//
//   <div className="relative isolate …">          // the group: positioned, so the lens is placed inside it
//     <Lens active={value} className="rounded-full bg-thumb" />   // first child, so items paint over it
//     <button {...lensItem('week')}>Week</button>                   // each item names itself
//   </div>
//
// Items sit above the lens (they're later in the tree); give them `relative` content, and draw an
// inactive item's own background on a `-z-10` child so the lens slides over it, not under it.

import { useLayoutEffect, useRef } from 'react';

/** Spread onto each item of the group; `key` is what `active` refers to. */
export const lensItem = (key: string) => ({ 'data-lens-item': key });

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function itemOf(group: HTMLElement, key: string): HTMLElement | null {
  for (const el of group.querySelectorAll<HTMLElement>('[data-lens-item]')) if (el.dataset.lensItem === key) return el;
  return null;
}

/**
 * Where `item` sits inside `group`, in layout pixels. Offsets ignore transforms, so a button still
 * easing back from its press scale, or a sheet scaling in on the Mac, can't leave the lens a size
 * too small. (The group is positioned, so the walk up the offset parents reaches it.)
 */
function boxOf(group: HTMLElement, item: HTMLElement): Box {
  let x = 0;
  let y = 0;
  let el: HTMLElement | null = item;
  while (el && el !== group) {
    x += el.offsetLeft;
    y += el.offsetTop;
    const parent = el.offsetParent as HTMLElement | null;
    // offsetLeft counts from the parent's padding edge; stepping past the parent adds its border.
    if (parent && parent !== group) {
      x += parent.clientLeft;
      y += parent.clientTop;
    }
    el = parent;
  }
  if (el !== group) {
    // The group isn't an offset parent of the item (not positioned): fall back to screen boxes.
    const g = group.getBoundingClientRect();
    const r = item.getBoundingClientRect();
    return { x: r.left - g.left - group.clientLeft, y: r.top - g.top - group.clientTop, w: r.width, h: r.height };
  }
  return { x, y, w: item.offsetWidth, h: item.offsetHeight };
}

function write(el: HTMLElement, b: Box) {
  el.style.width = `${b.w}px`;
  el.style.height = `${b.h}px`;
  el.style.transform = `translate(${b.x}px, ${b.y}px)`;
}

/** Jump to a box without a transition (first placement, a resize, coming back from hidden). */
function snap(el: HTMLElement, b: Box) {
  el.style.transition = 'none';
  write(el, b);
  void el.offsetWidth; // commit the jump before transitions are switched back on
  el.style.transition = '';
}

export function Lens({ active, className = '' }: { active: string | null | undefined; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const group = el?.parentElement;
    if (!el || !group) return;

    const item = active ? itemOf(group, active) : null;
    if (!item) {
      // Nothing chosen: fade out where it is.
      el.dataset.on = '0';
      return;
    }

    let last = boxOf(group, item);
    if (el.dataset.on === '1') write(el, last);
    else {
      // First placement, or back after being hidden: appear in place instead of gliding in from a stale spot.
      snap(el, last);
      el.dataset.on = '1';
    }

    // Anything that moves the item without a new `active` (rotation, text size, a sheet that was
    // still hidden when this ran, a row that changes width): follow it, instantly. An observer
    // always reports once when it starts, so only a box that really moved counts, or that first
    // report would cut the slide short.
    const ro = new ResizeObserver(() => {
      const again = itemOf(group, active!);
      if (!again) return;
      const b = boxOf(group, again);
      if (Math.abs(b.x - last.x) + Math.abs(b.y - last.y) + Math.abs(b.w - last.w) + Math.abs(b.h - last.h) < 0.5) return;
      last = b;
      snap(el, b);
    });
    ro.observe(group);
    ro.observe(item);
    return () => ro.disconnect();
  }, [active]);

  return <span ref={ref} aria-hidden className={`m-lens ${className}`} />;
}
