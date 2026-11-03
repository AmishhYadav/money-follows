// Digits that roll to a new value, like an odometer. Each digit is a clipped cell holding a 0–9
// column; changing the value slides the columns (transform only, motion.css .m-roll). Cells are
// keyed from the right, so units stay units when the number gains a digit. Separators and other
// characters sit still. The first render shows the value at once; only changes roll.
// Screen readers get the plain text from the parent's aria-label (the cells are aria-hidden).

import { memo } from 'react';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

export const RollingText = memo(function RollingText({ text, className }: { text: string; className?: string }) {
  const chars = [...text];
  const n = chars.length;
  return (
    <span className={`m-roll ${className ?? ''}`} aria-hidden>
      {chars.map((ch, i) => {
        const key = n - i; // position from the right
        const d = DIGITS.indexOf(ch);
        if (d < 0) {
          return (
            <span key={`s${key}`} className="inline-block">
              {ch}
            </span>
          );
        }
        return (
          <span key={`d${key}`} className="m-roll-cell">
            <span className="m-roll-col" style={{ ['--d' as string]: d }}>
              {DIGITS.map((x) => (
                <span key={x}>{x}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
});
