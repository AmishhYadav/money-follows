// Interactive Back, like UINavigationController's edge pan: a finger that starts at the left edge
// and moves right drags the screen off to the right, revealing the one underneath (which drifts
// in from -30% under a lifting dim). Let go past halfway, or with a flick, and it finishes and goes
// Back; otherwise it springs back. Transform and opacity only, written straight to the elements,
// so the compositor follows the finger while React does nothing until the release.

import { useEffect, useRef } from 'react';

/** Touches that start this close to the left edge can begin the swipe. */
const EDGE = 24;
/** Movement that decides between a swipe and anything else. */
const SLOP = 8;
/** Release speed (px/ms) that finishes the swipe whatever the distance (iOS is about 0.5). */
const FLICK = 0.45;
const EASE_OUT = 'cubic-bezier(0.2, 0.9, 0.25, 1)';

export interface SwipeTargets {
  /** The screen on top, in the normal flow. */
  page: HTMLElement;
  /** The screen it goes back to, pinned underneath. */
  under: HTMLElement;
  dim: HTMLElement | null;
}

export interface EdgeSwipeOptions {
  enabled: boolean;
  /** The screens to move, or null when Back isn't possible right now. Read when a touch starts. */
  targets: () => SwipeTargets | null;
  /** The swipe finished: navigate Back. RouteStack shows the result without another slide. */
  onCommit: () => void;
}

interface Gesture {
  id: number;
  x0: number;
  y0: number;
  width: number;
  state: 'maybe' | 'dragging';
  t: SwipeTargets;
  samples: { x: number; t: number }[];
  x: number;
  raf: number;
}

const at = (px: number) => `translate3d(${px}px, 0, 0)`;

export function useEdgeSwipe({ enabled, targets, onCommit }: EdgeSwipeOptions) {
  const opts = useRef({ targets, onCommit });
  opts.current = { targets, onCommit };
  /** Animations holding the end of a finished swipe until the navigation lands. */
  const held = useRef<{ anims: Animation[]; t: SwipeTargets; timer: number } | null>(null);
  /** When a touch last began at the edge without becoming our swipe (a system Back gesture, maybe). */
  const lastEdgeTouch = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let g: Gesture | null = null;

    const paint = () => {
      if (!g) return;
      g.raf = 0;
      const p = Math.min(1, Math.max(0, g.x / g.width));
      g.t.page.style.transform = at(g.x);
      g.t.under.style.transform = at(-0.3 * g.width * (1 - p));
      if (g.t.dim) g.t.dim.style.opacity = String(1 - p);
    };

    const clear = (t: SwipeTargets) => {
      t.page.style.removeProperty('transform');
      t.page.removeAttribute('data-swiping');
      t.under.style.removeProperty('transform');
      t.under.removeAttribute('data-show');
      if (t.dim) {
        t.dim.style.removeProperty('opacity');
        t.dim.removeAttribute('data-show');
      }
    };

    const settle = (gesture: Gesture, finish: boolean, speed: number) => {
      const { t, width, x } = gesture;
      const p = Math.min(1, Math.max(0, x / width));
      const left = finish ? 1 - p : p;
      // Faster when flung, never slower than a short settle; shorter the less there is left to travel.
      const base = speed > FLICK ? Math.max(180, Math.min(320, (left * width) / Math.max(speed, 0.8))) : 160 + 220 * left;
      const opt: KeyframeAnimationOptions = { duration: base, easing: EASE_OUT, fill: 'forwards' };
      const end = finish ? width : 0;
      const anims = [
        t.page.animate({ transform: [at(x), at(end)] }, opt),
        t.under.animate({ transform: [at(-0.3 * width * (1 - p)), at(finish ? 0 : -0.3 * width)] }, opt),
        ...(t.dim ? [t.dim.animate({ opacity: [1 - p, finish ? 0 : 1] }, opt)] : []),
      ];
      // The inline styles from the drag sit under the animations now.
      if (finish) {
        held.current = { anims, t, timer: 0 };
        void Promise.all(anims.map((a) => a.finished))
          .then(() => {
            if (held.current?.anims !== anims) return;
            opts.current.onCommit();
            // If nothing navigated (a screen blocked leaving, like a quiz in progress), put the screen back.
            held.current.timer = window.setTimeout(() => {
              if (held.current?.anims !== anims) return;
              held.current = null;
              const back = [
                t.page.animate({ transform: [at(width), at(0)] }, { duration: 320, easing: EASE_OUT }),
                t.under.animate({ transform: [at(0), at(-0.3 * width)] }, { duration: 320, easing: EASE_OUT }),
              ];
              for (const a of anims) a.cancel();
              clear(t);
              t.under.setAttribute('data-show', '');
              void Promise.all(back.map((a) => a.finished))
                .catch(() => {})
                .finally(() => t.under.removeAttribute('data-show'));
            }, 450);
          })
          .catch(() => {});
      } else {
        void Promise.all(anims.map((a) => a.finished))
          .then(() => {
            for (const a of anims) a.cancel();
            clear(t);
          })
          .catch(() => {});
      }
    };

    const start = (e: TouchEvent) => {
      if (g || held.current || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (touch.clientX > EDGE) return;
      lastEdgeTouch.current = performance.now();
      const t = opts.current.targets();
      if (!t) return;
      // Own the edge: no text selection, no system Back gesture, no scroll starting from the bezel.
      // Taps on controls near the edge (the back button) keep their default so they still click.
      const target = e.target as Element | null;
      if (!target?.closest?.('a, button, input, textarea, select, label, [role="button"], [contenteditable]')) e.preventDefault();
      g = { id: touch.identifier, x0: touch.clientX, y0: touch.clientY, width: window.innerWidth, state: 'maybe', t, samples: [], x: 0, raf: 0 };
    };

    const move = (e: TouchEvent) => {
      if (!g) return;
      const touch = [...e.changedTouches].find((c) => c.identifier === g!.id);
      if (!touch) return;
      const dx = touch.clientX - g.x0;
      const dy = touch.clientY - g.y0;
      if (g.state === 'maybe') {
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        if (dx <= 0 || Math.abs(dy) > dx) {
          g = null;
          return;
        }
        g.state = 'dragging';
        g.t.page.setAttribute('data-swiping', '');
        g.t.under.setAttribute('data-show', '');
        g.t.dim?.setAttribute('data-show', '');
        // Text a long press started selecting would ride along with the screen.
        window.getSelection()?.removeAllRanges();
      }
      e.preventDefault();
      g.x = Math.max(0, dx);
      const now = performance.now();
      g.samples.push({ x: g.x, t: now });
      while (g.samples.length > 2 && now - g.samples[0].t > 100) g.samples.shift();
      if (!g.raf) g.raf = requestAnimationFrame(paint);
    };

    const end = (e: TouchEvent) => {
      if (!g) return;
      if (![...e.changedTouches].some((c) => c.identifier === g!.id)) return;
      const gesture = g;
      g = null;
      if (gesture.state !== 'dragging') return;
      cancelAnimationFrame(gesture.raf);
      const s = gesture.samples;
      const speed = s.length > 1 ? (s[s.length - 1].x - s[0].x) / Math.max(1, s[s.length - 1].t - s[0].t) : 0;
      const cancelled = e.type === 'touchcancel';
      const finish = !cancelled && (speed > FLICK || (gesture.x > gesture.width * 0.5 && speed > -FLICK));
      // Paint the last position before animating from it.
      gesture.t.page.style.transform = at(gesture.x);
      settle(gesture, finish, Math.abs(speed));
    };

    // The edge belongs to Back, like iOS: a row that drags sideways (SwipeRow) must not start under the same finger.
    // Clicks still happen (they don't depend on pointerdown reaching the row).
    const claimEdge = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || e.clientX > EDGE || held.current) return;
      if (opts.current.targets()) e.stopPropagation();
    };

    document.addEventListener('pointerdown', claimEdge, { capture: true });
    document.addEventListener('touchstart', start, { passive: false, capture: true });
    document.addEventListener('touchmove', move, { passive: false, capture: true });
    document.addEventListener('touchend', end, { capture: true });
    document.addEventListener('touchcancel', end, { capture: true });
    return () => {
      document.removeEventListener('pointerdown', claimEdge, { capture: true });
      document.removeEventListener('touchstart', start, { capture: true });
      document.removeEventListener('touchmove', move, { capture: true });
      document.removeEventListener('touchend', end, { capture: true });
      document.removeEventListener('touchcancel', end, { capture: true });
      if (g) {
        cancelAnimationFrame(g.raf);
        clear(g.t);
        g = null;
      }
    };
  }, [enabled]);

  return {
    /** The navigation a finished swipe asked for has landed: drop the held end state. */
    landed() {
      const h = held.current;
      if (!h) return;
      held.current = null;
      window.clearTimeout(h.timer);
      for (const a of h.anims) a.cancel();
      h.t.page.style.removeProperty('transform');
      h.t.page.removeAttribute('data-swiping');
      h.t.under.style.removeProperty('transform');
      h.t.under.removeAttribute('data-show');
      if (h.t.dim) {
        h.t.dim.style.removeProperty('opacity');
        h.t.dim.removeAttribute('data-show');
      }
    },
    /** A Back that arrives this soon after an edge touch we didn't take was the system's own swipe, already animated. */
    systemSwipeRecent: () => performance.now() - lastEdgeTouch.current < 900,
  };
}
