// What a budget's status line says, as data, so the wording is decided in one place and tested
// without a screen: "Under · ₹1,200 below plan", "Close · ₹300 above plan", "Over · ₹340 over budget".

import type { BudgetEval } from '@core/budget.ts';
import type { Minor } from '@core/types.ts';

export type PaceLine =
  | { kind: 'below' | 'above' | 'over' | 'left'; amount: Minor };

/**
 * The sentence after the status word. A paced budget says how far it is from the pace line; a
 * budget that isn't paced (fixed, non-monthly) or that is close only because it is at 80% says
 * what is left; one past its limit says by how much.
 */
export function paceLine(ev: Pick<BudgetEval, 'status' | 'spent' | 'available' | 'left' | 'pace'>): PaceLine {
  if (ev.status === 'over') return { kind: 'over', amount: ev.spent - ev.available };
  if (ev.pace) {
    const vs = ev.pace.expected - ev.spent;
    if (vs >= 0 && ev.status === 'under') return { kind: 'below', amount: vs };
    if (vs < 0) return { kind: 'above', amount: -vs };
  }
  return { kind: 'left', amount: Math.max(0, ev.left) };
}
