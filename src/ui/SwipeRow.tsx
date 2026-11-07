// Mail-style swipe actions: right = present, left = absent (configurable).

import { useRef, useState, type ReactNode } from 'react';
import { motion, useMotionValue, useMotionValueEvent, useTransform, type PanInfo } from 'motion/react';
import { haptic } from '@/lib/haptics';

interface SwipeAction {
  label: string;
  icon: ReactNode;
  className: string;
  run: () => void;
}

export function SwipeRow({
  children,
  right,
  left,
  disabled,
}: {
  children: ReactNode;
  /** Revealed when swiping to the right. */
  right?: SwipeAction;
  /** Revealed when swiping to the left. */
  left?: SwipeAction;
  disabled?: boolean;
}) {
  const x = useMotionValue(0);
  const threshold = 76;
  const armedRef = useRef<'left' | 'right' | null>(null);
  // A mouse drag ends in a click on whatever is under the pointer; a finger's pan doesn't.
  const dragged = useRef(false);
  const [armed, setArmed] = useState<'left' | 'right' | null>(null);
  const rightOpacity = useTransform(x, [0, 24, threshold], [0, 0.6, 1]);
  const leftOpacity = useTransform(x, [-threshold, -24, 0], [1, 0.6, 0]);

  useMotionValueEvent(x, 'change', (v) => {
    const next = v > threshold && right ? 'right' : v < -threshold && left ? 'left' : null;
    if (next !== armedRef.current) {
      armedRef.current = next;
      setArmed(next);
      if (next) haptic();
    }
  });

  const onDragEnd = (_: unknown, info: PanInfo) => {
    setTimeout(() => (dragged.current = false), 0);
    if (info.offset.x > threshold && right) right.run();
    else if (info.offset.x < -threshold && left) left.run();
  };

  if (disabled || (!right && !left)) return <>{children}</>;

  return (
    <div className="relative overflow-hidden">
      {right ? (
        <motion.div style={{ opacity: rightOpacity }} className={`absolute inset-0 flex items-center pl-5 ${right.className}`} aria-hidden>
          <span className={`flex items-center gap-1.5 text-subhead font-semibold transition-transform duration-150 ${armed === 'right' ? 'scale-110' : ''}`}>
            {right.icon}
            {right.label}
          </span>
        </motion.div>
      ) : null}
      {left ? (
        <motion.div style={{ opacity: leftOpacity }} className={`absolute inset-0 flex items-center justify-end pr-5 ${left.className}`} aria-hidden>
          <span className={`flex items-center gap-1.5 text-subhead font-semibold transition-transform duration-150 ${armed === 'left' ? 'scale-110' : ''}`}>
            {left.label}
            {left.icon}
          </span>
        </motion.div>
      ) : null}
      {right ? (
        <button
          type="button"
          onClick={right.run}
          className={`sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-1/2 focus:z-20 focus:-translate-y-1/2 focus:flex focus:min-h-11 focus:items-center focus:gap-2 focus:rounded-full focus:px-4 focus:font-semibold ${right.className}`}
        >
          {right.icon}
          {right.label}
        </button>
      ) : null}
      {left ? (
        <button
          type="button"
          onClick={left.run}
          className={`sr-only focus:not-sr-only focus:absolute focus:right-2 focus:top-1/2 focus:z-20 focus:-translate-y-1/2 focus:flex focus:min-h-11 focus:items-center focus:gap-2 focus:rounded-full focus:px-4 focus:font-semibold ${left.className}`}
        >
          {left.icon}
          {left.label}
        </button>
      ) : null}
      <motion.div
        style={{ x }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: left ? 0.55 : 0.05, right: right ? 0.55 : 0.05 }}
        dragSnapToOrigin
        onDragStart={() => (dragged.current = true)}
        onDragEnd={onDragEnd}
        onClickCapture={(e) => {
          if (dragged.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
        className="relative bg-surface"
      >
        {children}
      </motion.div>
    </div>
  );
}
