// One goal: the jar, saved of target, on track or behind with the weekly amount, milestones, Add
// money / Take out, details, every contribution, archive and delete. `/goals/:id`. "Goal reached"
// plays once: right after a contribution reaches the target, or the first time the goal is opened
// after something else reached it.

import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ArrowSquareOut, Check, PencilSimple, Plus } from '@phosphor-icons/react';
import { MILESTONES, shouldCelebrate, type Milestone } from '@core/goals.ts';
import { fmtDateShort, fmtCountdown } from '@core/format.ts';
import { localDateOf } from '@core/dates.ts';
import type { GoalMove } from '@core/types.ts';
import { useAccounts, useLedger, useTable, useTimeZone, useToday } from '@/data/hooks';
import { useDB } from '@/data/store';
import { useBack } from '@/lib/nav';
import { haptic } from '@/lib/haptics';
import { Screen } from '@/ui/Screen';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Row, Section } from '@/ui/List';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { LiquidFill } from '@/ui/fx/LiquidFill';
import { Celebration } from './Celebration';
import { deleteGoal, deleteMove, markCelebrated, setArchived, useGoalsView, type MoveResult } from './data';
import { GoalSheet, MoveSheet } from './GoalSheet';
import { GoalStatus, PlanSentence, useCompletionSync, usePlanOf } from './parts';

export function GoalScreen() {
  const { id = '' } = useParams();
  const view = useGoalsView();
  const p = view.progress.get(id);
  const planOf = usePlanOf();
  const today = useToday();
  const tz = useTimeZone();
  const money = useMoneyText();
  const accounts = useAccounts({ archived: true });
  const txns = useTable('transactions');
  const { balances } = useLedger();
  const goBack = useBack('/plan?tab=goals');
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState<null | 'in' | 'out'>(null);
  const [confirm, setConfirm] = useState(false);
  const [moveMenu, setMoveMenu] = useState<GoalMove | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const [nudge, setNudge] = useState<{ m: Milestone; n: number } | null>(null);
  const one = useMemo(() => (p ? [p] : []), [p]);
  useCompletionSync(one);

  // Opened after something else (Quick Add, a transfer) reached it: celebrate once.
  const goal = p?.goal;
  const reached = !!p?.reached;
  useEffect(() => {
    if (goal && shouldCelebrate(goal, reached, 'opened')) setCelebrate(true);
  }, [goal, reached]);

  if (!p || !goal) {
    return (
      <Screen title="Goal" large={false} back="Plan" backTo="/plan?tab=goals">
        <Card>
          <p className="text-headline font-semibold">This goal is gone</p>
          <p className="mt-1 text-subhead text-ink-2">It was deleted. Recently deleted keeps it for 30 days.</p>
        </Card>
      </Screen>
    );
  }

  const plan = planOf(p);
  const pct = Math.floor(p.fraction * 100);
  const account = goal.account_id ? accounts.find((a) => a.id === goal.account_id) : undefined;
  const moves = view.movesOf(goal.id);
  const reachedMilestones = MILESTONES.filter((m) => p.fraction * 100 >= m);

  const onMoved = (r: MoveResult) => {
    const fresh = useDB.getState().rows.goals[goal.id] ?? goal;
    if (r.reached && shouldCelebrate(fresh, true, 'crossed')) setCelebrate(true);
    else if (r.milestone && r.milestone < 100) setNudge({ m: r.milestone, n: Date.now() });
  };

  return (
    <Screen
      title={goal.name}
      large={false}
      back="Plan"
      backTo="/plan?tab=goals"
      trailing={
        <button type="button" onClick={() => setEditing(true)} className="relative flex h-11 items-center gap-1 rounded-full px-2 text-body font-medium text-tint" aria-label={`Edit ${goal.name}`}>
          <PencilSimple size={18} weight="bold" aria-hidden />
          Edit
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        <Card hero pad="lg">
          <div className="flex items-center gap-4">
            <span key={nudge?.n ?? 0} className={nudge ? 'm-nudge' : ''}>
              <LiquidFill value={p.fraction} color={goal.color} size={104} label={`${pct}% saved`}>
                {goal.emoji ? (
                  <span className="text-[40px] leading-none" aria-hidden>
                    {goal.emoji}
                  </span>
                ) : (
                  <span className="num text-title2 font-semibold">{pct}%</span>
                )}
              </LiquidFill>
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-subhead text-ink-2">Saved</p>
              <Amount value={p.saved} currency={goal.currency} size="large" kind="neutral" fraction="never" context="saved" />
              <p className="text-subhead text-ink-2">
                of <Amount value={goal.target} currency={goal.currency} size="inherit" tone={false} fraction="never" className="font-medium text-ink" />
                {' · '}
                <span className="num">{pct}%</span>
              </p>
            </div>
          </div>
          <div className="mt-4 text-body">
            <p className="flex flex-wrap items-center gap-x-2">
              <GoalStatus plan={plan} />
              {plan.daysLeft !== null && plan.status !== 'reached' && plan.daysLeft >= 0 ? <span className="text-subhead text-ink-2">{fmtCountdown(goal.target_date!, today)}</span> : null}
            </p>
            <p className="mt-1">
              <PlanSentence p={p} plan={plan} />
            </p>
            {p.shortfall > 0 ? (
              <p className="mt-2 text-footnote text-ink-2">
                {money(p.shortfall, { currency: goal.currency })} of what you set aside isn't in {account?.name ?? 'the account'} right now, so it doesn't count yet.
              </p>
            ) : null}
          </div>
          <div className="mt-5 flex gap-2">
            <Button className="flex-1" size="lg" icon={<Plus size={18} weight="bold" aria-hidden />} onClick={() => setMoving('in')} disabled={goal.archived}>
              Add money
            </Button>
            {p.recorded > 0 ? (
              <Button variant="tinted" size="lg" onClick={() => setMoving('out')}>
                Take out
              </Button>
            ) : null}
          </div>
        </Card>

        <section aria-label="Milestones" className="card px-4 py-3">
          <ol className="grid grid-cols-4 gap-2">
            {MILESTONES.map((m) => {
              const on = reachedMilestones.includes(m);
              const glow = nudge?.m === m;
              return (
                <li key={m} className="flex flex-col items-center gap-1">
                  <span
                    key={glow ? nudge!.n : m}
                    data-c={goal.color}
                    className={`grid size-9 place-items-center rounded-full ${on ? 'bg-[var(--c)] text-[var(--c-on)]' : 'bg-surface-2 text-ink-3'} ${glow ? 'm-nudge shadow-[0_0_0_4px_var(--c-soft)]' : ''}`}
                    aria-hidden
                  >
                    {on ? <Check size={16} weight="bold" /> : <span className="num text-caption font-semibold">{m}</span>}
                  </span>
                  <span className={`num text-caption ${on ? 'font-semibold text-ink' : 'text-ink-2'}`}>
                    {m}%<span className="sr-only">{on ? ', reached' : ', not yet'}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        <Section title="Details">
          <Row title="Target" detail={money(goal.target, { currency: goal.currency })} />
          <Row title="By" detail={goal.target_date ? fmtDateShort(goal.target_date) : 'Any time'} />
          {plan.status === 'onTrack' || plan.status === 'behind' ? (
            <>
              <Row title="Per week" detail={money(plan.perWeek, { currency: goal.currency })} />
              <Row title="Per month" detail={money(plan.perMonth, { currency: goal.currency })} />
            </>
          ) : null}
          {account ? <Row title="Kept in" detail={account.name} to={`/accounts/${account.id}`} /> : <Row title="Kept in" detail="Not linked" />}
          {goal.starting_amount ? <Row title="Saved before tracking" detail={money(goal.starting_amount, { currency: goal.currency })} /> : null}
          {goal.created_at ? <Row title="Started" detail={fmtDateShort(localDateOf(goal.created_at, tz))} /> : null}
          {goal.note ? <Row title={<span className="text-ink-2">{goal.note}</span>} /> : null}
        </Section>

        <section aria-label="Contributions">
          <h3 className="eyebrow mb-2 px-4">Contributions</h3>
          <div className="card-flat overflow-hidden">
            {moves.length ? (
              moves.map((m) => {
                const t = m.transaction_id ? txns[m.transaction_id] : undefined;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMoveMenu(m)}
                    className="row flex min-h-[56px] w-full items-center gap-3 px-4 py-2 text-left active:bg-press [&:not(:last-child)]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body">{m.note || (t ? t.payee || (t.kind === 'transfer' ? 'Transfer' : 'Income') : m.amount > 0 ? 'Added' : 'Taken out')}</span>
                      <span className="block text-footnote text-ink-2">
                        {fmtDateShort(localDateOf(m.occurred_at, tz))}
                        {t ? ' · from a transaction' : ''}
                      </span>
                    </span>
                    <Amount value={m.amount} currency={goal.currency} kind={m.amount > 0 ? 'income' : 'neutral'} />
                  </button>
                );
              })
            ) : (
              <p className="px-4 py-4 text-subhead text-ink-2">Nothing added yet. Add money here, or pick this goal under More when you log a transfer or income.</p>
            )}
          </div>
        </section>

        <div className="flex flex-col items-center gap-1 pt-2">
          <Button
            variant="plain"
            onClick={() => {
              const undo = setArchived(goal, !goal.archived);
              haptic();
              toast(goal.archived ? `${goal.name} is back in your goals` : `Archived ${goal.name}`, { action: { label: 'Undo', run: undo } });
            }}
          >
            {goal.archived ? 'Unarchive' : 'Archive'}
          </Button>
          <Button variant="destructive-plain" onClick={() => setConfirm(true)}>
            Delete goal
          </Button>
        </div>
      </div>

      <GoalSheet open={editing} onClose={() => setEditing(false)} goal={goal} />
      <MoveSheet open={moving !== null} onClose={() => setMoving(null)} goal={goal} direction={moving ?? 'in'} onMoved={onMoved} />
      <ActionSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete “${goal.name}”?`}
        message="Its contributions go with it. Transactions stay in Activity. Recently deleted keeps it for 30 days."
        actions={[
          {
            label: 'Delete goal',
            tone: 'destructive',
            onSelect: () => {
              const undo = deleteGoal(goal.id);
              haptic('warning');
              goBack();
              toast(`Deleted ${goal.name}`, { action: { label: 'Undo', run: undo } });
            },
          },
        ]}
      />
      <ActionSheet
        open={moveMenu !== null}
        onClose={() => setMoveMenu(null)}
        title={moveMenu ? money(Math.abs(moveMenu.amount), { currency: goal.currency }) : ''}
        message={moveMenu?.transaction_id ? 'This came from a transaction. Deleting it here leaves the transaction as it is.' : undefined}
        actions={[
          ...(moveMenu?.transaction_id && txns[moveMenu.transaction_id]
            ? [{ label: 'Open the transaction', icon: <ArrowSquareOut size={18} aria-hidden />, onSelect: () => navigate(`/txn/${moveMenu.transaction_id}`) }]
            : []),
          {
            label: 'Delete contribution',
            tone: 'destructive' as const,
            onSelect: () => {
              if (!moveMenu) return;
              const undo = deleteMove(moveMenu, balances);
              haptic('warning');
              toast('Deleted the contribution', { action: { label: 'Undo', run: undo } });
            },
          },
        ]}
      />
      {celebrate ? <Celebration goal={goal} saved={p.saved} onDone={() => markCelebrated(goal.id)} onClose={() => setCelebrate(false)} /> : null}
    </Screen>
  );
}
