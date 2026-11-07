// Plan > Goals: everything saved toward every goal, each goal with its jar, status and weekly
// amount, Add goal, and the archived ones tucked at the bottom.

import { useState } from 'react';
import { Link } from 'react-router';
import { Plus } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import { useBaseCurrency } from '@/data/hooks';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Collapse } from '@/ui/Motion';
import { LiquidFill } from '@/ui/fx/LiquidFill';
import { Whole } from '@/features/budgets/parts';
import { useGoalsView } from './data';
import { GoalSheet } from './GoalSheet';
import { GoalRow, useCompletionSync, usePlanOf } from './parts';

export function GoalsPanel() {
  const { active, archived, progress } = useGoalsView();
  const planOf = usePlanOf();
  const base = useBaseCurrency();
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const all = [...progress.values()];
  useCompletionSync(all);

  if (!active.length && !archived.length) {
    return (
      <>
        <Card pad="lg" className="flex flex-col items-center text-center">
          <LiquidFill value={0.35} color="mint" size={72} />
          <p className="type-display mt-4 text-title3">Save for something</p>
          <p className="mt-1 max-w-xs text-subhead text-ink-2">A trip, a laptop, an emergency fund. Set a target and a date and Plan tells you what to put aside each week.</p>
          <Button className="mt-5" icon={<Plus size={17} weight="bold" aria-hidden />} onClick={() => setAdding(true)}>
            Add a goal
          </Button>
        </Card>
        <GoalSheet open={adding} onClose={() => setAdding(false)} />
      </>
    );
  }

  const inBase = active.filter((p) => p.goal.currency === base);
  const saved = inBase.reduce((s, p) => s + p.saved, 0);
  const target = inBase.reduce((s, p) => s + p.goal.target, 0);
  const plans = active.map((p) => ({ p, plan: planOf(p) }));
  const behind = plans.filter((x) => x.plan.status === 'behind' || x.plan.status === 'overdue').length;
  const done = plans.filter((x) => x.plan.status === 'reached').length;

  return (
    <div className="flex flex-col gap-4">
      {active.length ? (
        <Card>
          <p className="text-subhead text-ink-2">Saved toward your goals</p>
          <p className="mt-0.5 flex items-baseline gap-1.5">
            <Whole value={saved} size="large" kind="neutral" context="saved toward goals" />
            {target ? (
              <span className="text-headline text-ink-2">
                of <Whole value={target} size="inherit" tone={false} />
              </span>
            ) : null}
          </p>
          <p className="mt-1 text-subhead text-ink-2">
            {plural(active.length, 'goal')}
            {done ? `, ${done} reached` : ''}
            {behind ? `, ${behind} behind` : ''}
            {inBase.length < active.length ? '. Other currencies aren’t added in.' : '.'}
          </p>
        </Card>
      ) : null}

      <div className="flex gap-2 px-1">
        <Button variant="tinted" icon={<Plus size={17} weight="bold" aria-hidden />} onClick={() => setAdding(true)}>
          Add goal
        </Button>
      </div>

      {active.length ? (
        <section aria-label="Goals">
          <div className="card-flat overflow-hidden">
            {plans.map(({ p, plan }) => (
              <GoalRow key={p.goal.id} p={p} plan={plan} />
            ))}
          </div>
        </section>
      ) : null}

      {archived.length ? (
        <section aria-label="Archived goals">
          <button type="button" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived} className="eyebrow mb-2 flex h-9 items-center px-4 text-tint">
            {showArchived ? 'Hide archived' : `Archived (${archived.length})`}
          </button>
          <Collapse show={showArchived}>
            <div className="card-flat overflow-hidden">
              {archived.map((p) => (
                <Link key={p.goal.id} to={`/goals/${p.goal.id}`} className="row flex min-h-11 items-center gap-3 px-4 py-2.5 text-ink-2 active:bg-press">
                  <span className="min-w-0 flex-1 truncate text-body">
                    {p.goal.emoji ? `${p.goal.emoji} ` : ''}
                    {p.goal.name}
                  </span>
                  <span className="num text-footnote">{Math.floor(p.fraction * 100)}%</span>
                </Link>
              ))}
            </div>
          </Collapse>
        </section>
      ) : null}

      <GoalSheet open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
