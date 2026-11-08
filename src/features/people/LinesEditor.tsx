// One purchase across several categories (₹1,000 at the supermarket: ₹600 groceries, ₹400 household).
// The lines have to add up to the bill; one blank line takes whatever is left.

import { useMemo, useState } from 'react';
import { Plus, Trash, WarningCircle, X } from '@phosphor-icons/react';
import { parseAmount } from '@core/money.ts';
import { linesDiff, linesProblem, type LineDraft } from '@core/splits.ts';
import type { Minor } from '@core/types.ts';
import { useCategoryMap } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Collapse } from '@/ui/Motion';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { minorToText } from '../accounts/Form';
import { CategorySheet } from '../quickadd/CategoryPicker';

interface LineState {
  id: string;
  category_id: string | null;
  amountText: string;
  note: string;
}

const uid = () => crypto.randomUUID();

function initial(value: LineDraft[], total: Minor, currency: string, category: string | null): LineState[] {
  if (value.length) return value.map((l) => ({ id: uid(), category_id: l.category_id, amountText: minorToText(l.amount, currency), note: l.note }));
  return [
    { id: uid(), category_id: category, amountText: minorToText(total, currency), note: '' },
    { id: uid(), category_id: null, amountText: '', note: '' },
  ];
}

/** The amounts the typed text stands for; one blank line takes what is left. */
function amountsOf(lines: LineState[], total: Minor, currency: string): Minor[] {
  const typed = lines.map((l) => (l.amountText.trim() ? parseAmount(l.amountText, currency) : null));
  const amounts = typed.map((t) => Math.max(0, t ?? 0));
  const blanks = typed.flatMap((t, i) => (t === null ? [i] : []));
  if (blanks.length === 1) {
    const left = total - amounts.reduce((a, b) => a + b, 0);
    if (left > 0) amounts[blanks[0]] = left;
  }
  return amounts;
}

export function describeLinesProblem(problem: NonNullable<ReturnType<typeof linesProblem>>, diff: Minor, money: (n: Minor) => string): string {
  switch (problem) {
    case 'too-few':
      return 'Use at least two categories, or leave this off.';
    case 'zero':
      return 'Every line needs an amount.';
    case 'no-category':
      return 'Choose a category for every line.';
    case 'mismatch':
      return diff > 0 ? `${money(diff)} still to assign.` : `The lines are ${money(-diff)} over the bill.`;
  }
}

export function LinesEditor({
  open,
  onClose,
  total,
  currency,
  category,
  value,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  total: Minor;
  currency: string;
  /** The category already chosen in Quick Add: the first line starts with it. */
  category: string | null;
  value: LineDraft[];
  onDone: (lines: LineDraft[]) => void;
}) {
  const cats = useCategoryMap();
  const [lines, setLines] = useState<LineState[]>(() => initial(value, total, currency, category));
  const [seen, setSeen] = useState(open);
  const [picking, setPicking] = useState<string | null>(null);
  if (open !== seen) {
    setSeen(open);
    if (open) setLines(initial(value, total, currency, category));
  }

  const amounts = useMemo(() => amountsOf(lines, total, currency), [lines, total, currency]);
  const drafts: LineDraft[] = lines.map((l, i) => ({ category_id: l.category_id, amount: amounts[i], note: l.note.trim() }));
  const problem = linesProblem(drafts, total);
  const diff = linesDiff(drafts, total);
  const moneyText = useMoneyText();
  const money = (n: Minor) => moneyText(n, { currency });
  const masked = usePrefs((p) => p.hideAmounts);
  const text = problem ? describeLinesProblem(problem, diff, money) : null;
  const patch = (id: string, change: Partial<LineState>) => setLines((cur) => cur.map((l) => (l.id === id ? { ...l, ...change } : l)));

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title="Categories"
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton
            strong
            disabled={!!problem}
            onClick={() => {
              haptic('success');
              onDone(drafts);
              onClose();
            }}
          >
            Done
          </SheetButton>
        }
      >
        <div className="space-y-5 px-4 pt-2 pb-6">
          <div className="flex items-baseline justify-between px-1">
            <span className="text-subhead text-ink-2">Bill</span>
            <Amount value={total} currency={currency} size="title" kind="neutral" />
          </div>

          <div className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden">
            {lines.map((l, i) => {
              const c = l.category_id ? cats.get(l.category_id) : undefined;
              return (
                <div key={l.id} className="px-4 py-2.5">
                  <div className="flex items-center gap-3">
                    <button type="button" onClick={() => setPicking(l.id)} className="pressable flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Line ${i + 1} category: ${c?.name ?? 'not chosen'}`}>
                      {c ? <CategoryIcon icon={c.icon} color={c.color} size="sm" /> : <span className="grid size-[30px] shrink-0 place-items-center rounded-[9px] bg-surface-2 text-ink-3" aria-hidden><Plus size={15} weight="bold" /></span>}
                      <span className={`truncate text-body ${c ? '' : 'text-ink-2'}`}>{c?.name ?? 'Choose a category'}</span>
                    </button>
                    <span className="flex shrink-0 items-center gap-1">
                      <span className="text-subhead text-ink-2" aria-hidden>{currency === 'INR' ? '₹' : currency}</span>
                      <input
                        value={l.amountText}
                        onChange={(e) => patch(l.id, { amountText: e.target.value })}
                        inputMode="decimal"
                        autoComplete="off"
                        enterKeyHint="next"
                        placeholder={masked ? '••••' : amounts[i] ? minorToText(amounts[i], currency) : '0'}
                        aria-label={`Line ${i + 1} amount`}
                        className={`num-money h-9 w-24 rounded-[10px] bg-surface-2 px-2.5 text-right text-[max(16px,1rem)] outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-tint/40 ${masked ? 'mask-amount' : ''}`}
                      />
                    </span>
                    {lines.length > 2 ? (
                      <button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((cur) => cur.filter((x) => x.id !== l.id))} className="relative grid size-8 shrink-0 place-items-center rounded-full text-ink-3 before:absolute before:-inset-1.5 hover:text-ink">
                        <X size={15} weight="bold" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                  <input
                    value={l.note}
                    onChange={(e) => patch(l.id, { note: e.target.value })}
                    placeholder="Note (optional)"
                    aria-label={`Line ${i + 1} note`}
                    maxLength={200}
                    autoComplete="off"
                    enterKeyHint="done"
                    className="mt-0.5 h-9 w-full bg-transparent pl-[42px] text-[max(16px,1rem)] text-ink-2 outline-none placeholder:text-ink-3"
                  />
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => setLines((cur) => [...cur, { id: uid(), category_id: null, amountText: '', note: '' }])}
              className="flex min-h-12 w-full items-center gap-2 px-4 text-body font-medium text-tint hover:bg-press/60 active:bg-press"
            >
              <Plus size={16} weight="bold" aria-hidden />
              Add a line
            </button>
          </div>

          <div aria-live="polite" className="px-1">
            <Collapse show={!!text}>
              <p className="flex items-start gap-2 text-subhead font-medium text-warn" role="status">
                <WarningCircle size={18} weight="fill" className="mt-px shrink-0" aria-hidden />
                {text}
              </p>
            </Collapse>
            {!text ? <p className="text-subhead text-ink-2">The lines add up to the bill.</p> : null}
          </div>

          {value.length ? (
            <Button
              variant="destructive-plain"
              block
              icon={<Trash size={17} aria-hidden />}
              onClick={() => {
                haptic();
                onDone([]);
                onClose();
              }}
            >
              Use one category
            </Button>
          ) : null}
        </div>
      </Sheet>
      <CategorySheet
        open={picking !== null}
        onClose={() => setPicking(null)}
        kind="expense"
        value={lines.find((l) => l.id === picking)?.category_id ?? null}
        onPick={(id) => {
          if (picking) patch(picking, { category_id: id });
          setPicking(null);
        }}
      />
    </>
  );
}
