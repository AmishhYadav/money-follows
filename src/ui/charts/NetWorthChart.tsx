// Net worth over time: drop it into the net worth screen. Takes `useNetWorthHistory().series`
// (oldest first, today's live number last).

import type { LocalDate, Minor } from '@core/types.ts';
import { TimeChart } from './TimeChart';

export function NetWorthChart({
  points,
  today,
  height,
}: {
  points: Array<{ day: LocalDate; net: Minor }>;
  today: LocalDate;
  height?: number;
}) {
  return <TimeChart points={points.map((p) => ({ date: p.day, value: p.net }))} name="Net worth" today={today} height={height} />;
}
