// Pieces the goal screens share: the plan for a goal as a sentence, its status (icon + word), a
// goal row for lists, and the effect that keeps completed_at in step with what's saved.

import { useEffect } from 'react';
import { Link } from 'react-router';
import { CalendarX, CaretRight, CheckCircle, TrendUp, WarningCircle } from '@phosphor-icons/react';
import { completionPatch, goalPlan, type GoalPlan, type GoalProgress } from '@core/goals.ts';
import { fmtDateShort } from '@core/format.ts';
import { localDateOf } from '@core/dates.ts';
import { useTimeZone, useToday } from '@/data/hooks';
import { Amount } from '@/ui/Amount';
import { LiquidFill } from '@/ui/fx/LiquidFill';
import { syncCompletion } from './data';

/** The plan for a goal today (straight line from its creation date). */
export function usePlanOf() {
  const today = useToday();
  const tz = useTimeZone();
  return (p: GoalProgress): GoalPlan =>
    goalPlan({
      target: p.goal.target,
      saved: p.saved,
      targetDate: p.goal.target_date,
      today,
      start: p.goal.created_at ? localDateOf(p.goal.created_at, tz) : undefined,
      startSaved: p.goal.starting_amount,
    });
}

const STATUS = {
  reached: { icon: CheckCircle, word: 'Reached', cls: 'text-good' },
  onTrack: { icon: TrendUp, word: 'On track', cls: 'text-good' },
  behind: { icon: WarningCircle, word: 'Behind', cls: 'text-warn' },
  overdue: { icon: CalendarX, word: 'Date passed', cls: 'text-warn' },
  noDate: null,
} as const;

export function GoalStatus({ plan, className = '' }: { plan: GoalPlan; className?: string }) {
  const s = STATUS[plan.status];
  if (!s) return null;
  const Icon = s.icon;
  return (
    <span className={`inline-flex items-center gap-1 font-medium ${s.cls} ${className}`}>
      <Icon size={14} weight="fill" aria-hidden />
      {s.word}
    </span>
  );
}

/**
 * "Save ₹650 a week to reach Goa trip by 20 Dec." Amounts are whole rupees (the plan rounds up, so
 * following it gets there).
 */
export function PlanSentence({ p, plan, short = false }: { p: GoalProgress; plan: GoalPlan; short?: boolean }) {
  const g = p.goal;
  const amt = (v: number) => <Amount value={v} currency={g.currency} size="inherit" tone={false} fraction="never" className="font-medium text-ink" />;
  switch (plan.status) {
    case 'reached':
      return short ? <>All saved</> : <>All {amt(g.target)} saved</>;
    case 'noDate':
      return <>{amt(p.left)} to go</>;
    case 'overdue':
      return (
        <>
          {amt(p.left)} to go; the date was {fmtDateShort(g.target_date!)}
        </>
      );
    default: {
      // A month or more away reads better per month.
      const monthly = (plan.daysLeft ?? 0) > 62;
      return (
        <>
          {plan.status === 'behind' && !short ? <>{amt(plan.behindBy)} behind. </> : null}
          Save {amt(monthly ? plan.perMonth : plan.perWeek)} a {monthly ? 'month' : 'week'}
          {short ? '' : ` to reach ${g.name}`} by {fmtDateShort(g.target_date!)}
        </>
      );
    }
  }
}

/** One goal in a list: its jar, name, saved of target, status and plan. */
export function GoalRow({ p, plan }: { p: GoalProgress; plan: GoalPlan }) {
  const g = p.goal;
  const pct = Math.floor(p.fraction * 100);
  return (
    <Link to={`/goals/${g.id}`} className="row group flex min-h-[76px] items-center gap-3 pl-4 transition-colors hover:bg-press/60 active:bg-press">
      <LiquidFill value={p.fraction} color={g.color} size={48} label={`${g.name}, ${pct}% saved`}>
        {g.emoji ? (
          <span className="text-[20px] leading-none" aria-hidden>
            {g.emoji}
          </span>
        ) : null}
      </LiquidFill>
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 pr-4 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-body font-medium">{g.name}</span>
            <span className="num shrink-0 text-subhead text-ink-2">{pct}%</span>
          </span>
          <span className="block text-footnote text-ink-2">
            <Amount value={p.saved} currency={g.currency} size="inherit" tone={false} fraction="never" className="text-ink" /> of{' '}
            <Amount value={g.target} currency={g.currency} size="inherit" tone={false} fraction="never" />
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-footnote text-ink-2">
            <GoalStatus plan={plan} />
            {plan.status !== 'reached' ? (
              <span>
                <PlanSentence p={p} plan={plan} short />
              </span>
            ) : null}
          </span>
        </span>
        <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
      </span>
    </Link>
  );
}

/**
 * completed_at follows what's saved, whatever changed it (a Quick Add contribution, a transaction
 * deleted elsewhere, the account balance). Writes only when it's out of step.
 */
export function useCompletionSync(list: GoalProgress[]) {
  useEffect(() => {
    for (const p of list) if (Object.keys(completionPatch(p.goal, p.saved, '')).length) syncCompletion(p);
  }, [list]);
}
