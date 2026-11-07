// The touch layer over a plot: drag along the x-axis to move through the points (a haptic tick on
// each new one), tap to pick one, hover on a Mac. `touch-action: pan-y` leaves vertical scrolling
// to the browser; if it takes over the gesture the readout resets. For keyboards and VoiceOver it is
// a slider whose value text is the point's own readout, so every chart can be read without a pointer.

import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { haptic } from '@/lib/haptics';

export function Scrub({
  label,
  count,
  value,
  onChange,
  locate,
  valueText,
  startAt = 'last',
  passive = false,
}: {
  /** Names the slider for VoiceOver ("Spending by month"). */
  label: string;
  count: number;
  /** The scrubbed point, or null for none. */
  value: number | null;
  onChange: (index: number | null) => void;
  /** Index for a pointer `x` pixels from the plot's left edge, `width` wide. */
  locate: (x: number, width: number) => number;
  /** Spoken value of a point. */
  valueText: (index: number) => string;
  /** Where the first arrow key lands. */
  startAt?: 'first' | 'last';
  /** Keyboard and screen reader only: the plot handles its own pointer (a calendar, where position is two-dimensional). */
  passive?: boolean;
}) {
  const down = useRef<{ id: number; before: number | null; moved: boolean } | null>(null);
  if (count < 1) return null;

  const pick = (i: number) => {
    if (i !== value) {
      haptic('tick');
      onChange(i);
    }
  };
  const indexOf = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return locate(e.clientX - r.left, r.width);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    down.current = { id: e.pointerId, before: value, moved: false };
    if (e.pointerType !== 'mouse') e.currentTarget.setPointerCapture(e.pointerId);
    pick(indexOf(e));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    // A mouse scrubs on hover; touch and pen only while down.
    if (e.pointerType !== 'mouse' && down.current?.id !== e.pointerId) return;
    if (down.current) down.current.moved = true;
    pick(indexOf(e));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = down.current;
    down.current = null;
    // A plain tap on the point that was already picked puts it down again.
    if (d && !d.moved && e.pointerType !== 'mouse' && d.before !== null && d.before === indexOf(e)) onChange(null);
  };
  const onPointerCancel = () => {
    down.current = null;
    onChange(null);
  };
  const onPointerLeave = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') onChange(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = value ?? (startAt === 'last' ? count : -1);
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(count - 1, from + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(0, (value ?? count) - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = count - 1;
    else if (e.key === 'Escape' && value !== null) {
      e.preventDefault();
      onChange(null);
      return;
    }
    if (next === null) return;
    e.preventDefault();
    pick(next);
  };

  const shown = value ?? (startAt === 'last' ? count - 1 : 0);
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={count - 1}
      aria-valuenow={shown}
      aria-valuetext={valueText(shown)}
      className={`absolute inset-0 rounded-[10px] outline-offset-2 ${passive ? 'pointer-events-none' : 'touch-pan-y'}`}
      onPointerDown={passive ? undefined : onPointerDown}
      onPointerMove={passive ? undefined : onPointerMove}
      onPointerUp={passive ? undefined : onPointerUp}
      onPointerCancel={passive ? undefined : onPointerCancel}
      onPointerLeave={passive ? undefined : onPointerLeave}
      onKeyDown={onKeyDown}
      onBlur={() => onChange(null)}
    />
  );
}
