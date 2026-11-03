// Motion shared across screens: numbers that roll to their new value, a soft ring that
// confirms an action, a checkmark that draws itself, and a collapse for rows that leave.
// Everything is quick (under 700ms), eases out, and stands still under Reduce Motion.
//
// Apart from AnimatedNumber (text has to change) all of it is CSS keyframes in styles/motion.css,
// so a tap's animation runs on the compositor while React renders the result of that same tap.

import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { PresenceContext, animate, motion, useMotionValue, usePresence, useReducedMotion, useTransform } from 'motion/react';

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;
export const SPRING_SOFT = { type: 'spring' as const, stiffness: 380, damping: 32, mass: 0.9 };

// ─── easing tokens for the Web Animations API ───────────────────────────────

// element.animate() can't resolve var(), so read the tokens from index.css once. The fallbacks
// are the same curves, for a build that tree-shook an unused token.
const EASE_FALLBACK: Record<string, string> = {
  '--ease-out': 'cubic-bezier(0.22, 1, 0.36, 1)',
  '--ease-out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
  '--ease-ios': 'cubic-bezier(0.32, 0.72, 0, 1)',
  '--ease-ios-in': 'cubic-bezier(0.32, 0, 0.67, 0)',
  '--ease-spring-snappy': 'cubic-bezier(0.2, 0.8, 0.25, 1)',
};
const easeCache = new Map<string, string>();

/** A design token from index.css (`--ease-ios`, `--ease-spring-snappy`, …) as a string element.animate() accepts. */
export function cssEase(token: string): string {
  const hit = easeCache.get(token);
  if (hit) return hit;
  let value = '';
  try {
    value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    // linear() is Safari 17.2+; anything the browser can't parse would make animate() throw.
    if (value && !CSS.supports('animation-timing-function', value)) value = '';
  } catch {
    value = '';
  }
  const ease = value || EASE_FALLBACK[token] || 'ease-out';
  easeCache.set(token, ease);
  return ease;
}

// ─── numbers ────────────────────────────────────────────────────────────────

/**
 * A number that rolls to its new value. `format` turns the in-between value into text (floor
 * percentages there, like the rest of the app). `from` sets where the first render starts; by
 * default it starts on `value`, so only changes animate.
 */
export function AnimatedNumber({
  value,
  format = (v) => String(Math.round(v)),
  from,
  duration = 0.7,
  className,
}: {
  value: number;
  format?: (v: number) => string;
  from?: number;
  duration?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(from ?? value);
  const formatRef = useRef(format);
  formatRef.current = format;
  const text = useTransform(mv, (v) => formatRef.current(v));

  useEffect(() => {
    if (reduce) {
      mv.set(value);
      return;
    }
    // Already there (a re-render, a remount with the same value): no frames to spend.
    if (mv.get() === value) return;
    const controls = animate(mv, value, { duration, ease: EASE_OUT_EXPO });
    return () => controls.stop();
  }, [value, duration, reduce, mv]);

  // Under Reduce Motion, plain text. A value set outside an animation frame reaches `text` a frame
  // later, and a re-render in between drops it, which left the number stuck on `from`.
  if (reduce) return <span className={className}>{format(value)}</span>;
  return <motion.span className={className}>{text}</motion.span>;
}

// ─── confirmations ──────────────────────────────────────────────────────────

/**
 * A ring that grows out of its parent and fades: the "done" beat for a mark, a tick, an upload.
 * The parent must be `relative`. A new `trigger` value plays it once more; null or 0 stays quiet.
 */
export function Burst({ trigger, className = 'text-ink', shape = 'rounded-full' }: { trigger: number | string | null; className?: string; shape?: string }) {
  const reduce = useReducedMotion();
  if (!trigger || reduce) return null;
  // The key replays the keyframes; the ring is invisible again once they end.
  return <span key={trigger} aria-hidden className={`m-burst pointer-events-none absolute inset-0 ${shape} border-[1.5px] border-current ${className}`} />;
}

/** A checkmark that draws itself in. Inherits `currentColor`. */
export function DrawCheck({ className = 'size-4', delay = 0.05, strokeWidth = 2.6 }: { className?: string; delay?: number; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        pathLength={1}
        className="m-draw"
        style={{ animationDelay: `${delay}s` }}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Swaps its child with a soft scale-in whenever `id` changes (a status that flips, an icon
 * that becomes a check). The first render shows the child as-is, and the old child leaves at once.
 */
export function Swap({ id, children, className }: { id: string | number; children: ReactNode; className?: string }) {
  // `animate` belongs to the element for the current id: set when the id changes, never on the
  // first render, and it stays put so a re-render doesn't restart the keyframes.
  const [shown, setShown] = useState({ id, animate: false });
  if (shown.id !== id) setShown({ id, animate: true });
  return (
    <span key={id} className={`inline-block ${shown.animate ? 'm-swap' : ''} ${className ?? ''}`}>
      {children}
    </span>
  );
}

// ─── collapsing ─────────────────────────────────────────────────────────────

/**
 * For a child of AnimatePresence that animates with CSS instead of `motion`: `enter` is false for
 * children already there when an `initial={false}` AnimatePresence first rendered, `leaving` is
 * true once the parent dropped it, and `done()` lets AnimatePresence unmount it (call it when the
 * exit animation ends; a timeout covers an animation that never runs).
 */
export function usePresenceCss() {
  const [isPresent, safeToRemove] = usePresence();
  const enter = useRef(useContext(PresenceContext)?.initial !== false).current;
  useEffect(() => {
    if (isPresent || !safeToRemove) return;
    const t = setTimeout(safeToRemove, 700);
    return () => clearTimeout(t);
  }, [isPresent, safeToRemove]);
  return { enter, leaving: !isPresent, done: safeToRemove ?? noop };
}
const noop = () => {};

/** The wrapper pair for rows that open and close: grid rows 0fr ↔ 1fr around a clipping box. */
export function CollapseBox({
  phase,
  className,
  onEnd,
  children,
}: {
  phase: 'in' | 'out' | 'open';
  className?: string;
  /** The close animation ended. */
  onEnd?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`m-collapse ${phase === 'in' ? 'm-collapse-in' : phase === 'out' ? 'm-collapse-out' : ''} ${className ?? ''}`}
      // Animations inside the rows bubble their end events up here; only the row's own counts.
      onAnimationEnd={(e) => {
        if (phase === 'out' && e.target === e.currentTarget && e.animationName === 'm-rows-out') onEnd?.();
      }}
    >
      <div className="m-collapse-box" inert={phase === 'out'}>
        {children}
      </div>
    </div>
  );
}

/**
 * Children that open and close by height (rows that appear, groups that fold away). Closed
 * children leave the tree once the close animation ends. The first render never animates.
 */
export function Collapse({ show, children, className }: { show: boolean; children: ReactNode; className?: string }) {
  const [state, setState] = useState<{ show: boolean; phase: 'open' | 'in' | 'out' | 'closed' }>({ show, phase: show ? 'open' : 'closed' });
  if (state.show !== show) setState({ show, phase: show ? 'in' : 'out' });
  const phase = state.phase;

  const close = () => setState((s) => (s.phase === 'out' ? { ...s, phase: 'closed' } : s));
  useEffect(() => {
    if (phase !== 'out') return;
    const t = setTimeout(close, 700);
    return () => clearTimeout(t);
  }, [phase]);

  if (phase === 'closed') return null;
  return (
    <CollapseBox phase={phase} className={className} onEnd={close}>
      {children}
    </CollapseBox>
  );
}
