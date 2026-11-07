// Budget setup wizard: suggests a monthly limit and category budgets from the last three months'
// spending. Every suggestion is shown first, can be switched off or edited, and nothing is written
// until "Add budgets" is pressed.

import { useMemo, useState, type ReactNode } from 'react';
import { exprFromMinor } from '@core/calc.ts';
import { roundToUnit } from '@core/budget.ts';
import { plural } from '@core/format.ts';
import { parseAmount } from '@core/money.ts';
import { useBack } from '@/lib/nav';
import { useCategoryMap, useMoneyFormat, usePeriod, useTable } from '@/data/hooks';
import { Screen } from '@/ui/Screen';
import { useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Switch } from '@/ui/Controls';
import { Section } from '@/ui/List';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { toast } from '@/ui/Toast';
import { haptic } from '@/lib/haptics';
import { Whole } from './parts';
import { addBudgets, type NewBudget } from './data';
import { useSuggestions } from './select';

interface Edit {
  on?: boolean;
  text?: string;
}

export function SetupWizard() {
  const fmt = useMoneyFormat();
  const money = useMoneyText();
  const goBack = useBack('/plan');
  const period = usePeriod();
  const sugg = useSuggestions();
  const budgets = useTable('budgets');
  const cats = useCategoryMap();
  const [edits, setEdits] = useState<Record<string, Edit>>({});

  const taken = useMemo(() => new Set(Object.values(budgets).filter((b) => !b.deleted_at).map((b) => b.category_id)), [budgets]);
  const hasOverall = taken.has(null);
  const lines = useMemo(() => sugg.categories.filter((c) => !taken.has(c.category_id) && cats.has(c.category_id)), [sugg, taken, cats]);

  const OVERALL = '__overall';
  const edit = (key: string, patch: Edit) => setEdits((e) => ({ ...e, [key]: { ...e[key], ...patch } }));
  const value = (key: string, suggested: number) => {
    const e = edits[key];
    const text = e?.text ?? exprFromMinor(suggested, fmt.currency);
    return { on: e?.on ?? true, text, amount: parseAmount(text, fmt.currency) };
  };

  const overall = hasOverall ? null : value(OVERALL, sugg.overall);
  const rows = lines.map((l) => ({ l, v: value(l.category_id, l.amount) }));
  const chosen: NewBudget[] = [
    ...(overall && overall.on && overall.amount && overall.amount > 0 ? [{ categoryId: null, amount: overall.amount }] : []),
    ...rows.filter((r) => r.v.on && r.v.amount && r.v.amount > 0).map((r) => ({ categoryId: r.l.category_id, amount: r.v.amount! })),
  ];
  const catTotal = rows.reduce((s, r) => (r.v.on && r.v.amount && r.v.amount > 0 ? s + r.v.amount : s), 0);

  const add = () => {
    if (!chosen.length) return;
    const { count, undo } = addBudgets(chosen, period);
    haptic('success');
    goBack();
    toast(`Added ${plural(count, 'budget')}.`, { action: { label: 'Undo', run: undo } });
  };

  return (
    <Screen title="Suggestions" large={false} back="Plan" backTo="/plan">
      {sugg.months === 0 ? (
        <div className="card px-6 py-10 text-center">
          <p className="text-headline font-semibold">Needs a month of spending first</p>
          <p className="mx-auto mt-1.5 max-w-[32ch] text-subhead text-ink-2">Log a few expenses and suggestions will appear here. You can also set a limit yourself.</p>
          <Button className="mt-5" onClick={goBack}>
            Back to Plan
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <p className="px-1 text-subhead text-ink-2">
            Based on your last {sugg.months === 1 ? 'month' : `${sugg.months} months`} of spending, rounded up. Change anything, switch off what you don't want. Nothing is saved until you add them.
          </p>

          {overall ? (
            <Section title="Monthly limit" footer={`You spent ${money(roundToUnit(sugg.overallAverage, fmt.currency))} a month on average.`}>
              <SuggestRow
                label="Monthly limit"
                on={overall.on}
                text={overall.text}
                invalid={overall.on && !(overall.amount && overall.amount > 0)}
                onToggle={(on) => edit(OVERALL, { on })}
                onText={(text) => edit(OVERALL, { text })}
              />
            </Section>
          ) : (
            <p className="px-1 text-footnote text-ink-2">You already have a monthly limit. These are for categories.</p>
          )}

          {rows.length ? (
            <Section title="Categories" footer={overall && overall.amount && catTotal > overall.amount ? `The categories add up to ${money(catTotal)}, more than the ${money(overall.amount)} limit. That is fine if you don't expect to use every one.` : undefined}>
              {rows.map(({ l, v }) => {
                const cat = cats.get(l.category_id)!;
                return (
                  <SuggestRow
                    key={l.category_id}
                    label={cat.name}
                    icon={<CategoryIcon icon={cat.icon} color={cat.color} size="sm" />}
                    detail={<>Averaged <Whole value={l.average} size="inherit" tone={false} /></>}
                    on={v.on}
                    text={v.text}
                    invalid={v.on && !(v.amount && v.amount > 0)}
                    onToggle={(on) => edit(l.category_id, { on })}
                    onText={(text) => edit(l.category_id, { text })}
                  />
                );
              })}
            </Section>
          ) : (
            <p className="px-1 text-footnote text-ink-2">Every category with regular spending already has a budget.</p>
          )}

          <Button size="lg" block disabled={!chosen.length} onClick={add}>
            {chosen.length ? `Add ${plural(chosen.length, 'budget')}` : 'Nothing to add'}
          </Button>
        </div>
      )}
    </Screen>
  );
}

function SuggestRow({
  label,
  icon,
  detail,
  on,
  text,
  invalid,
  onToggle,
  onText,
}: {
  label: string;
  icon?: ReactNode;
  detail?: ReactNode;
  on: boolean;
  text: string;
  invalid: boolean;
  onToggle: (on: boolean) => void;
  onText: (text: string) => void;
}) {
  return (
    <div className={`row flex min-h-[64px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 ${on ? '' : 'opacity-60'}`}>
      <span className="flex min-w-[8rem] flex-1 items-center gap-3">
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block break-words text-body font-medium">{label}</span>
          {detail ? <span className="block text-footnote text-ink-2">{detail}</span> : null}
        </span>
      </span>
      <span className="ml-auto flex items-center gap-3">
        <input
          aria-label={`${label} budget per month`}
          aria-invalid={invalid}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          disabled={!on}
          onChange={(e) => onText(e.target.value)}
          className={`num-money h-9 w-24 shrink-0 rounded-[10px] bg-surface-2 px-2.5 text-right text-body outline-none focus:shadow-[inset_0_0_0_1.5px_var(--color-tint)] ${invalid ? 'shadow-[inset_0_0_0_1.5px_var(--color-bad)]' : ''}`}
        />
        <Switch checked={on} onChange={onToggle} label={`Include ${label}`} />
      </span>
    </div>
  );
}
