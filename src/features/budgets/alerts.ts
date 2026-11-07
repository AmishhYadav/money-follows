// In-app budget alerts: a budget crossing 80% gets one soft pulse and a toast, reaching 100% gets
// a warning haptic and a toast. Each level fires once per budget per period (core `alertLevel`);
// what has already been said is remembered on this device. The first time a period is seen its
// current level is only recorded, so opening the app never replays old news.

import { useEffect, useRef, useState } from 'react';
import { alertLevel, levelOf, roundToUnit, type AlertLevel, type BudgetEval, type BudgetSet } from '@core/budget.ts';
import { daysLeftIn, type Period } from '@core/dates.ts';
import { plural } from '@core/format.ts';
import { useBaseCurrency, useCategoryMap, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { toast } from '@/ui/Toast';
import { useMoneyText } from '@/ui/Amount';

const KEY = 'mf:budget-alerts';
type Seen = Record<string, AlertLevel>;

function read(): Seen {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Seen;
  } catch {
    return {};
  }
}

function write(seen: Seen) {
  try {
    // Keep it small: only recent periods matter.
    const keys = Object.keys(seen);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete seen[k];
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    /* private mode: alerts may repeat next session, which is harmless */
  }
}

/** Ids of the budgets that just crossed a level, for about a second (drives the `m-nudge` pulse). */
export function useBudgetAlerts(set: BudgetSet, period: Period): ReadonlySet<string> {
  const today = useToday();
  const cats = useCategoryMap();
  const money = useMoneyText();
  const currency = useBaseCurrency();
  const [nudged, setNudged] = useState<ReadonlySet<string>>(new Set());
  // Read through refs so a new formatter function never re-runs the check (which would cancel the pulse's timer).
  const catsRef = useRef(cats);
  catsRef.current = cats;
  const moneyRef = useRef(money);
  moneyRef.current = money;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (today < period.start || today > period.end) return;
    const seen = read();
    const fresh: string[] = [];
    let changed = false;
    const daysLeft = Math.max(1, daysLeftIn(period, today));
    const whole = (v: number) => moneyRef.current(roundToUnit(v, currency));
    const evals: BudgetEval[] = [...(set.overall ? [set.overall] : []), ...set.categories];
    for (const ev of evals) {
      const key = `${ev.budget.id}:${period.start}`;
      const level = levelOf(ev.spent, ev.available);
      const previous = seen[key];
      if (previous === undefined) {
        seen[key] = level;
        changed = true;
        continue;
      }
      const fire = alertLevel(ev.spent, ev.available, previous);
      if (!fire) continue;
      seen[key] = fire;
      changed = true;
      const name = ev.categoryId ? (catsRef.current.get(ev.categoryId)?.name ?? 'This budget') : 'Your monthly budget';
      if (fire === 80) {
        fresh.push(ev.budget.id);
        toast(`${name} is at 80%: ${whole(ev.spent)} of ${whole(ev.available)}, with ${plural(daysLeft, 'day')} left.`, { tone: 'info' });
      } else {
        haptic('warning');
        toast(
          ev.available < 0
            ? `${name} is over by ${whole(ev.spent - ev.available)}, with ${plural(daysLeft, 'day')} left.`
            : `${name} has reached its ${whole(ev.available)} limit, with ${plural(daysLeft, 'day')} left.`,
          { tone: 'info' },
        );
      }
    }
    if (changed) write(seen);
    if (!fresh.length) return;
    setNudged(new Set(fresh));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNudged(new Set()), 900);
  }, [set, period, today]);

  return nudged;
}
