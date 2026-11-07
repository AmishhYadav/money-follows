// Create or change a budget in a sheet: an amount, how it behaves (flexible, fixed or
// non-monthly), whether leftovers carry over, and, when an existing amount changes, whether the
// change is for this month only or from now on (closed months never change either way).

import { useMemo, useRef, useState } from 'react';
import { exprFromMinor } from '@core/calc.ts';
import { roundToUnit } from '@core/budget.ts';
import { parseAmount } from '@core/money.ts';
import type { BudgetType } from '@core/types.ts';
import { useCategories, useMonthStart, useMoneyFormat, usePeriod, useTable } from '@/data/hooks';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { Segmented, Switch, TextField } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { toast } from '@/ui/Toast';
import { useMoneyText } from '@/ui/Amount';
import { haptic } from '@/lib/haptics';
import { saveBudget, type ChangeScope } from './data';
import { useUsualSpend } from './select';

export type BudgetTarget = { kind: 'overall' } | { kind: 'category'; categoryId?: string };

const TYPE_HINT: Record<BudgetType, string> = {
  flexible: "Spend it on any day. You'll see whether you're ahead of pace.",
  fixed: "The same bill every month, like rent. It isn't paced through the month.",
  non_monthly: "For things that come now and then. Whatever you don't spend carries over.",
};

export function BudgetSheet({ open, onClose, target }: { open: boolean; onClose: () => void; target: BudgetTarget }) {
  // A fresh form each time the sheet opens, so nothing from the last edit lingers.
  const session = useRef(0);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) session.current++;
  wasOpen.current = open;
  return <BudgetForm key={session.current} open={open} onClose={onClose} target={target} />;
}

function BudgetForm({ open, onClose, target }: { open: boolean; onClose: () => void; target: BudgetTarget }) {
  const fmt = useMoneyFormat();
  const money = useMoneyText();
  const period = usePeriod();
  const startDay = useMonthStart();
  const categories = useCategories();
  const budgets = useTable('budgets');

  const [picked, setPicked] = useState<string | null>(target.kind === 'category' ? (target.categoryId ?? null) : null);
  const categoryId = target.kind === 'overall' ? null : picked;
  const choosing = target.kind === 'category' && !picked;
  const cat = categoryId ? categories.find((c) => c.id === categoryId) : undefined;
  const existing = Object.values(budgets).find((b) => !b.deleted_at && b.category_id === categoryId && (target.kind === 'overall' || categoryId !== null));

  const [text, setText] = useState(existing ? exprFromMinor(existing.amount, fmt.currency) : '');
  const [type, setType] = useState<BudgetType>(cat?.budget_type ?? 'flexible');
  const [rollover, setRollover] = useState(existing?.rollover ?? false);
  const [scope, setScope] = useState<ChangeScope>('from-now');
  const usual = useUsualSpend(categoryId);

  const amount = parseAmount(text, fmt.currency);
  const valid = amount !== null && amount > 0;
  const changing = !!existing && valid && amount !== existing.amount;
  const label = target.kind === 'overall' ? 'Monthly budget' : `${cat?.name ?? 'Category'} budget`;

  // Categories that can still get a budget: top-level ones (a budget covers its sub-categories).
  const choices = useMemo(() => {
    const taken = new Set(Object.values(budgets).filter((b) => !b.deleted_at).map((b) => b.category_id));
    return categories.filter((c) => c.kind === 'expense' && !c.parent_id && !taken.has(c.id));
  }, [categories, budgets]);

  const save = () => {
    if (!valid) return;
    const saved = saveBudget({ categoryId, amount, rollover, type: categoryId ? type : undefined, period, startDay, scope });
    haptic('success');
    onClose();
    toast(changing && scope === 'this-period' ? `${label} is ${money(amount)} for this month.` : `${label} set to ${money(amount)}.`, {
      action: { label: 'Undo', run: saved.undo },
    });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={choosing ? 'New category budget' : label}
      leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
      trailing={choosing ? undefined : <SheetButton strong disabled={!valid} onClick={save}>Save</SheetButton>}
    >
      {choosing ? (
        <div className="px-4 pt-2 pb-4">
          {choices.length === 0 ? (
            <p className="px-2 py-6 text-center text-subhead text-ink-2">Every category already has a budget.</p>
          ) : (
            <Section title="Pick a category" footer="A category budget also counts its sub-categories.">
              {choices.map((c) => (
                <Row
                  key={c.id}
                  title={c.name}
                  icon={<CategoryIcon icon={c.icon} color={c.color} size="sm" />}
                  chevron
                  onClick={() => {
                    haptic();
                    setPicked(c.id);
                    setType(c.budget_type);
                    setRollover(c.budget_type === 'non_monthly');
                  }}
                />
              ))}
            </Section>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-5 px-4 pt-2 pb-4">
          {cat ? (
            <p className="flex items-center gap-3" data-c={cat.color}>
              <CategoryIcon icon={cat.icon} color={cat.color} size="md" />
              <span className="text-headline font-semibold">{cat.name}</span>
            </p>
          ) : null}
          <TextField
            label="Amount per month"
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            placeholder={usual ? exprFromMinor(roundToUnit(usual, fmt.currency), fmt.currency) : '0'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
            }}
            autoFocus={!existing}
            error={text && !valid ? 'Enter an amount above zero.' : null}
            hint={usual ? <>You usually spend {money(roundToUnit(usual, fmt.currency))} a month{cat ? ` on ${cat.name}` : ''}.</> : undefined}
          />
          {categoryId ? (
            <div>
              <Segmented
                label="How it works"
                value={type}
                onChange={(t) => {
                  setType(t);
                  if (t === 'non_monthly') setRollover(true);
                }}
                options={[
                  { value: 'flexible', label: 'Flexible' },
                  { value: 'fixed', label: 'Fixed' },
                  { value: 'non_monthly', label: 'Non-monthly' },
                ]}
              />
              <p className="mt-2 px-2 text-footnote text-ink-2">{TYPE_HINT[type]}</p>
            </div>
          ) : null}
          <Section className="!mt-0" footer="Unspent money adds to next month, and overspending comes off it.">
            <Row title="Carry over what's left" accessory={<Switch checked={rollover} onChange={setRollover} label="Carry over what's left" />} />
          </Section>
          {changing ? (
            <div>
              <Segmented
                label="Apply the new amount"
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'from-now', label: 'From now on' },
                  { value: 'this-period', label: 'This month only' },
                ]}
              />
              <p className="mt-2 px-2 text-footnote text-ink-2">Closed months keep the budget they had.</p>
            </div>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}
