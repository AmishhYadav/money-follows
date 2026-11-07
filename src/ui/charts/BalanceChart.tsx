// An account's balance over time: drop it into the account screen. Takes `balanceSeries(entries)`
// from core/networth.ts (end-of-day balances for days with activity). The balance holds between
// movements, so the line steps and runs on to today.

import type { LocalDate, Minor } from '@core/types.ts';
import { TimeChart } from './TimeChart';

export function BalanceChart({
  points,
  today,
  name = 'Balance',
  height,
}: {
  points: Array<{ date: LocalDate; balance: Minor }>;
  today: LocalDate;
  /** "HDFC Savings balance". */
  name?: string;
  height?: number;
}) {
  return <TimeChart points={points.map((p) => ({ date: p.date, value: p.balance }))} name={name} today={today} step height={height} />;
}
