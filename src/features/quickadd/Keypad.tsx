// The Quick Add keypad: digits, a point, + − × ÷ and delete. Keys are static glass (no blur) and
// press with the iOS "lift". Hold delete to clear. Evaluation lives in core/calc.ts.

import { Backspace } from '@phosphor-icons/react';
import type { Key } from '@core/calc.ts';
import { haptic } from '@/lib/haptics';

const KEYS: Key[] = ['1', '2', '3', '+', '4', '5', '6', '−', '7', '8', '9', '×', '.', '0', 'back', '÷'];
const isOp = (k: Key) => k === '+' || k === '−' || k === '×' || k === '÷';
const LABEL: Partial<Record<Key, string>> = { back: 'Delete', '−': 'minus', '×': 'times', '÷': 'divided by', '.': 'point' };

export function Keypad({ onKey }: { onKey: (k: Key) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2" role="group" aria-label="Keypad">
      {KEYS.map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => onKey(k)}
          onContextMenu={(e) => e.preventDefault()}
          aria-label={LABEL[k] ?? k}
          className={`glass-static glass-press grid h-[52px] place-items-center rounded-[16px] text-[1.45rem] select-none ${isOp(k) ? 'font-medium text-tint' : 'num-money font-medium'}`}
          onPointerDown={
            k === 'back'
              ? (e) => {
                  // Hold delete to clear everything.
                  const el = e.currentTarget;
                  const t = window.setTimeout(() => {
                    haptic('warning');
                    onKey('clear');
                  }, 550);
                  const up = () => window.clearTimeout(t);
                  el.addEventListener('pointerup', up, { once: true });
                  el.addEventListener('pointerleave', up, { once: true });
                }
              : undefined
          }
        >
          {k === 'back' ? <Backspace size={24} aria-hidden /> : k}
        </button>
      ))}
    </div>
  );
}
