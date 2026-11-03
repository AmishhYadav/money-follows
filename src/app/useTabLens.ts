// The liquid-glass tab bar's lens: one element that glides between tabs, follows a finger, and
// squashes as it travels. Everything per-frame goes through refs and CSS, never React state:
//
//   .tab-lens      translateX to the target tab (CSS transition on the spring curve), or the finger while dragging
//   .tab-lens-fx   squash and stretch (Web Animations, transform only)
//   .tab-lens-body the glass pill itself; lifts (scale) while the bar is held
//
// The active route stays the source of truth: a press moves the lens at once for instant feedback,
// and whenever the route settles somewhere else (back, deep link, a cancelled press) the lens
// follows it. Layout is read once per press (the bar's rect), never while moving.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent, type PointerEvent } from 'react';

/** Geometry mirrored into CSS custom properties on the bar (see glass.css). */
export const TAB_W = 56;
export const TAB_GAP = 0;
export const TAB_PAD = 4;
const STEP = TAB_W + TAB_GAP;
/** Finger travel that turns a tap into a drag. */
const DRAG_PX = 7;
/** Releasing a tap this far above or below the bar cancels it. */
const OFF_BAR_PX = 14;
/** The first stretch of a drag eases the lens onto the finger instead of jumping to it. */
const CATCH_UP_MS = 160;
/** A press that never navigates (cancelled, released off the link) hands the lens back to the route after this. */
const RECONCILE_MS = 480;
const SQUASH_MS = 680;

const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Press {
  id: number;
  x0: number;
  /** Lens offset, in px from the first tab slot, when the press began. */
  base: number;
  idx: number;
  dragging: boolean;
  onLink: boolean;
  /** The bar's vertical extent at press time, to tell a release off the bar from a tap. */
  top: number;
  bottom: number;
}

interface LensState {
  /** Tab the lens sits on or is heading to (-2 until first placed, -1 when no tab is current). */
  idx: number;
  /** Lens offset in px from the first slot (target, or the finger while dragging). */
  x: number;
  near: number;
  press: Press | null;
  suppressClick: boolean;
  ready: boolean;
  squash: Animation | null;
  catchUp: number;
  reconcile: number;
  suppressTimer: number;
  raf: number;
}

export interface TabLensOptions {
  count: number;
  /** Index of the tab the route says is current, or -1. */
  active: number;
  /** A drag (or a press in the gaps between tabs) chose this tab: navigate there. */
  onPick: (index: number) => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function useTabLens({ count, active, onPick }: TabLensOptions) {
  const barRef = useRef<HTMLElement>(null);
  const lensRef = useRef<HTMLSpanElement>(null);
  const fxRef = useRef<HTMLSpanElement>(null);
  const st = useRef<LensState>({
    idx: -2,
    x: 0,
    near: -1,
    press: null,
    suppressClick: false,
    ready: false,
    squash: null,
    catchUp: 0,
    reconcile: 0,
    suppressTimer: 0,
    raf: 0,
  });
  const activeRef = useRef(active);
  const pickRef = useRef(onPick);
  const countRef = useRef(count);
  activeRef.current = active;
  pickRef.current = onPick;
  countRef.current = count;

  /** Light the tab under the lens (icon fills, label inks). The route re-renders the same attribute later. */
  const setHot = useCallback((i: number) => {
    const links = barRef.current?.querySelectorAll('[data-tab]');
    links?.forEach((el, k) => (k === i ? el.setAttribute('data-hot', '') : el.removeAttribute('data-hot')));
  }, []);

  /** Stretch while travelling, then settle with a hint of jelly. Transform only, off the main thread. */
  const squash = useCallback((dist: number) => {
    const node = fxRef.current;
    const s = st.current;
    if (!node || typeof node.animate !== 'function' || reduceMotion()) return;
    // A tap during a stretch continues from the current shape rather than snapping back to 1.
    let sx = 1;
    let sy = 1;
    if (s.squash && s.squash.playState === 'running') {
      const m = new DOMMatrix(getComputedStyle(node).transform);
      sx = m.a || 1;
      sy = m.d || 1;
    }
    s.squash?.cancel();
    const px = Math.min(1.18, 1.1 + 0.04 * dist);
    const py = Math.max(0.94, 0.96 - 0.01 * dist);
    s.squash = node.animate(
      [
        { transform: `scale(${sx}, ${sy})`, offset: 0, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
        { transform: `scale(${px}, ${py})`, offset: 0.14, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
        { transform: 'scale(0.985, 1.02)', offset: 0.36, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
        { transform: 'scale(1.006, 0.996)', offset: 0.6, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
        { transform: 'scale(1, 1)', offset: 1 },
      ],
      { duration: SQUASH_MS },
    );
  }, []);

  /** Send the lens to tab `i` through the CSS transition (or straight there when `animate` is false). */
  const place = useCallback(
    (i: number, animate: boolean) => {
      const bar = barRef.current;
      const lens = lensRef.current;
      if (!bar || !lens) return;
      const s = st.current;
      if (i < 0) {
        bar.setAttribute('data-none', '');
        setHot(-1);
        s.idx = -1;
        return;
      }
      bar.removeAttribute('data-none');
      const dist = Math.abs(i * STEP - s.x) / STEP;
      s.idx = i;
      s.x = i * STEP;
      lens.style.removeProperty('transform');
      lens.style.setProperty('--i', String(i));
      setHot(i);
      if (animate && dist > 0.15) squash(dist);
    },
    [setHot, squash],
  );

  // First paint puts the lens on the current tab with no animation; the route drives it afterwards.
  useLayoutEffect(() => {
    const s = st.current;
    if (s.press) return; // a finger is down: the release reconciles
    if (s.idx !== active) place(active, s.ready);
  }, [active, place]);

  useEffect(() => {
    const s = st.current;
    // Two frames later transitions switch on, so the first placement never animates.
    s.raf = requestAnimationFrame(() => {
      s.raf = requestAnimationFrame(() => {
        s.ready = true;
        barRef.current?.setAttribute('data-ready', '');
      });
    });
    return () => {
      cancelAnimationFrame(s.raf);
      clearTimeout(s.catchUp);
      clearTimeout(s.reconcile);
      clearTimeout(s.suppressTimer);
      s.squash?.cancel();
    };
  }, []);

  const scheduleReconcile = useCallback(() => {
    const s = st.current;
    clearTimeout(s.reconcile);
    s.reconcile = window.setTimeout(() => {
      if (!s.press && s.idx !== activeRef.current) place(activeRef.current, true);
    }, RECONCILE_MS);
  }, [place]);

  const release = useCallback((bar: HTMLElement) => {
    bar.removeAttribute('data-held');
    bar.removeAttribute('data-drag');
    bar.removeAttribute('data-catch');
    clearTimeout(st.current.catchUp);
  }, []);

  const handlers = useMemo(() => {
    const down = (e: PointerEvent<HTMLElement>) => {
      const s = st.current;
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const bar = e.currentTarget;
      // A press whose release never arrived must not wedge the bar.
      if (s.press) release(bar);
      // The only layout read of the gesture.
      const rect = bar.getBoundingClientRect();
      const n = countRef.current;
      const rel = e.clientX - rect.left - TAB_PAD - TAB_W / 2;
      const idx = clamp(Math.round(rel / STEP), 0, n - 1);
      const target = e.target as Element;
      const link = target.closest?.('a');
      s.press = { id: e.pointerId, x0: e.clientX, base: idx * STEP, idx, dragging: false, onLink: !!link, top: rect.top, bottom: rect.bottom };
      s.suppressClick = false;
      clearTimeout(s.reconcile);
      // Keep the stream (and the eventual click) on the pressed link, even if the pointer leaves the bar.
      try {
        (link ?? bar).setPointerCapture(e.pointerId);
      } catch {
        /* a pointer that is already gone */
      }
      bar.setAttribute('data-held', '');
      if (s.idx !== idx) place(idx, true);
    };

    const move = (e: PointerEvent<HTMLElement>) => {
      const s = st.current;
      const p = s.press;
      if (!p || e.pointerId !== p.id) return;
      const dx = e.clientX - p.x0;
      const bar = e.currentTarget;
      const lens = lensRef.current;
      if (!lens) return;
      if (!p.dragging) {
        if (Math.abs(dx) < DRAG_PX) return;
        p.dragging = true;
        bar.setAttribute('data-drag', '');
        bar.setAttribute('data-catch', '');
        s.catchUp = window.setTimeout(() => bar.removeAttribute('data-catch'), CATCH_UP_MS);
        s.near = -1;
      }
      const x = clamp(p.base + dx, 0, (countRef.current - 1) * STEP);
      s.x = x;
      lens.style.transform = `translate3d(${x}px, 0, 0)`;
      const near = Math.round(x / STEP);
      if (near !== s.near) {
        s.near = near;
        setHot(near);
      }
    };

    const up = (e: PointerEvent<HTMLElement>) => {
      const s = st.current;
      const p = s.press;
      if (!p || e.pointerId !== p.id) return;
      s.press = null;
      const bar = e.currentTarget;
      release(bar);
      if (p.dragging) {
        // The browser still fires a click on the link under the finger: swallow it, we navigate ourselves.
        s.suppressClick = true;
        clearTimeout(s.suppressTimer);
        s.suppressTimer = window.setTimeout(() => (s.suppressClick = false), 400);
        const target = clamp(Math.round(s.x / STEP), 0, countRef.current - 1);
        place(target, true);
        if (target !== activeRef.current) pickRef.current(target);
      } else if (e.clientY < p.top - OFF_BAR_PX || e.clientY > p.bottom + OFF_BAR_PX) {
        // Pressed a tab, slid away from the bar and let go: a cancelled tap, like on iOS.
        s.suppressClick = true;
        clearTimeout(s.suppressTimer);
        s.suppressTimer = window.setTimeout(() => (s.suppressClick = false), 400);
        place(activeRef.current, true);
      } else if (!p.onLink && p.idx !== activeRef.current) {
        // Pressed in the padding between tabs: no link gets a click, so choose the nearest tab.
        pickRef.current(p.idx);
      }
      // A link tap navigates through its own click; anything else that leaves the route unchanged hands the lens back.
      scheduleReconcile();
    };

    const cancel = (e: PointerEvent<HTMLElement>) => {
      const s = st.current;
      const p = s.press;
      if (!p || e.pointerId !== p.id) return;
      s.press = null;
      release(e.currentTarget);
      place(activeRef.current, true);
    };

    const clickCapture = (e: MouseEvent<HTMLElement>) => {
      const s = st.current;
      if (!s.suppressClick) return;
      s.suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
    };

    return { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: cancel, onClickCapture: clickCapture };
  }, [place, release, scheduleReconcile, setHot]);

  /** Keyboard activation and programmatic clicks: move the lens now, the route confirms it. */
  const preview = useCallback(
    (i: number) => {
      if (st.current.idx !== i && !st.current.press) place(i, true);
    },
    [place],
  );

  return { barRef, lensRef, fxRef, handlers, preview };
}
