// Pieces the bills screens share: a rule's plate, the "when" line (with status as icon + word),
// one upcoming payment as a row, and the Mark paid button with its toast and Undo.

import { Link } from 'react-router';
import { ArrowsClockwise, Check, Hourglass, Warning } from '@phosphor-icons/react';
import type { UpcomingItem } from '@core/recurrence.ts';
import { fmtCountdown, fmtRelativeDay } from '@core/format.ts';
import type { Category, ColorName, LocalDate, Recurring, RecurringKind } from '@core/types.ts';
import { haptic } from '@/lib/haptics';
import { Amount, useMoneyText } from '@/ui/Amount';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { toast } from '@/ui/Toast';
import { markPaid, MissingFxRateError } from './data';

const KIND_PLATE: Record<RecurringKind, { icon: string; color: ColorName }> = {
  bill: { icon: 'receipt', color: 'orange' },
  subscription: { icon: 'repeat', color: 'purple' },
  income: { icon: 'coins', color: 'green' },
  emi: { icon: 'hand-coins', color: 'red' },
  sip: { icon: 'chart-line-up', color: 'teal' },
  transfer: { icon: 'arrows-left-right', color: 'blue' },
};

/** The plate a rule shows: its category's, else one for its kind. */
export function plateOf(rule: Pick<Recurring, 'kind' | 'category_id'>, cats: ReadonlyMap<string, Category>): { icon: string; color: ColorName } {
  const c = rule.category_id ? cats.get(rule.category_id) : undefined;
  return c ? { icon: c.icon, color: c.color } : KIND_PLATE[rule.kind];
}

/** "Today", "Tomorrow", "Thursday", "Mon 24 Nov" with "Trial ends" / "Overdue" in front when it applies. */
export function whenText(item: Pick<UpcomingItem, 'date' | 'type' | 'inDays'>, today: LocalDate): string {
  const day = fmtRelativeDay(item.date, today);
  if (item.type === 'trial') return `Trial ends ${day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : day}`;
  if (item.inDays < 0) return `Overdue · ${fmtCountdown(item.date, today)}`;
  return day;
}

/** The second line of a bill row: status as icon + word, never colour alone. */
export function WhenLine({ item, today, auto }: { item: Pick<UpcomingItem, 'date' | 'type' | 'inDays'>; today: LocalDate; auto?: boolean }) {
  const overdue = item.type === 'due' && item.inDays < 0;
  return (
    <span className={`flex flex-wrap items-center gap-x-1 text-footnote ${overdue ? 'font-medium text-bad' : 'text-ink-2'}`}>
      {overdue ? <Warning size={13} weight="fill" aria-hidden /> : item.type === 'trial' ? <Hourglass size={13} weight="fill" aria-hidden /> : null}
      <span>{whenText(item, today)}</span>
      {auto && item.type === 'due' && !overdue ? (
        <span className="flex items-center gap-1 text-ink-3">
          · <ArrowsClockwise size={12} weight="bold" aria-hidden /> Automatic
        </span>
      ) : null}
    </span>
  );
}

/** Mark one occurrence paid; the toast carries Undo. */
export function usePayNow() {
  const money = useMoneyText();
  return (rule: Recurring, due: LocalDate) => {
    let res: ReturnType<typeof markPaid>;
    try {
      res = markPaid(rule, due);
    } catch (err) {
      // A foreign-currency bill with no exchange rate yet: nothing was written; say why.
      if (err instanceof MissingFxRateError) {
        haptic('warning');
        toast(err.message, { tone: 'error' });
        return;
      }
      throw err;
    }
    haptic('success');
    const amount = money(rule.amount, { currency: rule.currency });
    toast(res.created ? `${rule.name} paid. ${amount} recorded.` : `${rule.name} was already recorded. Moved to the next date.`, { action: { label: 'Undo', run: res.undo } });
  };
}

export function MarkPaidButton({ rule, due, label = 'Mark paid', compact = false }: { rule: Recurring; due: LocalDate; label?: string; compact?: boolean }) {
  const pay = usePayNow();
  const income = rule.kind === 'income';
  const text = income ? 'Received' : label;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        pay(rule, due);
      }}
      aria-label={`${text}: ${rule.name}`}
      className={`pressable relative inline-flex shrink-0 items-center gap-1 rounded-full bg-tint-soft font-medium text-tint before:absolute before:-inset-x-1 before:-inset-y-2 ${compact ? 'h-8 px-3 text-subhead' : 'h-9 px-3.5 text-callout'}`}
    >
      <Check size={15} weight="bold" aria-hidden />
      {text}
    </button>
  );
}

/** One upcoming payment: plate, name, when, amount, and an optional action. Links to the rule. */
export function BillRow({
  item,
  today,
  cats,
  action,
  dense = false,
}: {
  item: UpcomingItem;
  today: LocalDate;
  cats: ReadonlyMap<string, Category>;
  action?: 'pay' | null;
  dense?: boolean;
}) {
  const r = item.recurring;
  const plate = plateOf(r, cats);
  const income = r.kind === 'income';
  const canPay = action === 'pay' && item.type === 'due' && !r.auto_post && item.inDays <= 3;
  return (
    <div className={`row group relative flex items-center gap-3 pl-4 transition-colors hover:bg-press/60 active:bg-press ${dense ? 'min-h-[52px]' : 'min-h-[60px]'}`}>
      <Link
        to={`/recurring/${r.id}`}
        className="absolute inset-0 rounded-[inherit]"
        aria-label={`${r.name}, ${whenText(item, today)}`}
        onClick={() => (document.documentElement.dataset.nav = 'push')}
      />
      <CategoryIcon icon={plate.icon} color={plate.color} size="sm" />
      <span className={`flex min-w-0 flex-1 items-center gap-3 self-stretch pr-4 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)] ${dense ? 'py-1' : 'py-1.5'}`}>
        <span className="pointer-events-none min-w-0 flex-1">
          <span className="block truncate text-body">{r.name}</span>
          <WhenLine item={item} today={today} auto={r.auto_post} />
        </span>
        <span className="pointer-events-none flex flex-col items-end">
          <Amount value={r.amount} currency={r.currency} kind={income ? 'income' : r.kind === 'transfer' || r.kind === 'sip' ? 'transfer' : 'expense'} />
          {item.type === 'trial' ? <span className="text-caption text-ink-3">after trial</span> : null}
        </span>
        {canPay ? (
          <span className="relative">
            <MarkPaidButton rule={r} due={item.date} compact />
          </span>
        ) : null}
      </span>
    </div>
  );
}
