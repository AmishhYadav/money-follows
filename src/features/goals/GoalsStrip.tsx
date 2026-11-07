// Home's goals: up to three jars side by side (closest to done first among the dated ones), each
// with its name and percent, and the most useful plan line underneath. Nothing without goals.

import { Link } from 'react-router';
import { CardTitle } from '@/features/home/fallbacks';
import { LiquidFill } from '@/ui/fx/LiquidFill';
import { useGoalsView } from './data';
import { GoalStatus, PlanSentence, usePlanOf } from './parts';

const SHOW = 3;

export function GoalsStrip() {
  const { active } = useGoalsView();
  const planOf = usePlanOf();
  if (!active.length) return null;
  // Unreached goals first (in your order), reached ones after.
  const list = [...active].sort((a, b) => Number(a.reached) - Number(b.reached)).slice(0, SHOW);
  const focus = list.find((p) => !p.reached);
  const focusPlan = focus ? planOf(focus) : null;

  return (
    <section className="card pb-3" aria-label="Goals">
      <CardTitle to="/plan?tab=goals" more="Goals">
        Goals
      </CardTitle>
      <div className={`grid gap-2 px-3 pt-1 ${list.length === 1 ? 'grid-cols-1' : list.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
        {list.map((p) => {
          const pct = Math.floor(p.fraction * 100);
          return (
            <Link key={p.goal.id} to={`/goals/${p.goal.id}`} className="pressable flex min-w-0 flex-col items-center gap-1.5 rounded-[18px] px-1 py-2 active:bg-press" aria-label={`${p.goal.name}, ${pct}% saved`}>
              <LiquidFill value={p.fraction} color={p.goal.color} size={60}>
                {p.goal.emoji ? (
                  <span className="text-[24px] leading-none" aria-hidden>
                    {p.goal.emoji}
                  </span>
                ) : null}
              </LiquidFill>
              <span className="w-full truncate text-center text-subhead font-medium" aria-hidden>
                {p.goal.name}
              </span>
              <span className="num -mt-1 text-footnote text-ink-2" aria-hidden>
                {pct}%
              </span>
            </Link>
          );
        })}
      </div>
      {focus && focusPlan && focusPlan.status !== 'noDate' ? (
        <p className="flex flex-wrap items-center gap-x-1.5 px-4 pt-2 text-footnote text-ink-2">
          <GoalStatus plan={focusPlan} />
          <span>
            {focus.goal.name}: <PlanSentence p={focus} plan={focusPlan} short />
          </span>
        </p>
      ) : null}
    </section>
  );
}
