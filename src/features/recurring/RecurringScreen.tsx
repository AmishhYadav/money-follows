// One recurring rule: what it costs and when it's next due, Mark paid / Skip, price changes, the
// schedule ahead, its payments, and pause / cancel / delete. `/recurring/:id`.

import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { ArrowsClockwise, PencilSimple, TrendDown, TrendUp } from '@phosphor-icons/react';
import { cadenceLabel, isEnded, monthlyCost, nextDates, paidAmountDrift, priceChange, yearlyCost, KIND_LABEL, postsAs } from '@core/recurrence.ts';
import { diffDays } from '@core/dates.ts';
import { fmtDateShort, fmtDayMonth, fmtRelativeDay } from '@core/format.ts';
import { useCategoryMap, useLedger, useTable, useToday } from '@/data/hooks';
import { useBack } from '@/lib/nav';
import { haptic } from '@/lib/haptics';
import { Screen } from '@/ui/Screen';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Row, Section } from '@/ui/List';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { TransactionRow } from '@/features/activity/TransactionRow';
import { deleteRule, saveRule, setStatus, skipOccurrence, usePaid, useRulePayments } from './data';
import { plateOf, usePayNow, WhenLine } from './parts';
import { RecurringSheet } from './RecurringSheet';

export function RecurringScreen() {
  const { id = '' } = useParams();
  const rows = useTable('recurrings');
  const rule = rows[id];
  const today = useToday();
  const cats = useCategoryMap();
  const accounts = useTable('accounts');
  const money = useMoneyText();
  const goBack = useBack('/plan?tab=bills');
  const pay = usePayNow();
  const paid = usePaid();
  const payments = useRulePayments(id);
  const { dateOf } = useLedger();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const ahead = useMemo(() => (rule ? nextDates(rule, rule.next_due, 6).filter((d) => !paid.has(`recurring:${rule.id}:${d}`)) : []), [rule, paid]);

  if (!rule || rule.deleted_at) {
    return (
      <Screen title="Recurring" large={false} back="Plan" backTo="/plan?tab=bills">
        <Card>
          <p className="text-headline font-semibold">This one is gone</p>
          <p className="mt-1 text-subhead text-ink-2">It was deleted. Recently deleted keeps it for 30 days.</p>
        </Card>
      </Screen>
    );
  }

  const plate = plateOf(rule, cats);
  const live = rule.status === 'active' && !isEnded(rule);
  const income = rule.kind === 'income';
  const change = priceChange(rule);
  const drift = paidAmountDrift(rule, payments);
  const account = rule.account_id ? accounts[rule.account_id] : undefined;
  const toAccount = rule.to_account_id ? accounts[rule.to_account_id] : undefined;
  const cat = rule.category_id ? cats.get(rule.category_id) : undefined;
  const due = rule.next_due;
  const inTrial = !!rule.trial_ends_on && rule.trial_ends_on >= today;
  const statusWord = rule.status === 'paused' ? 'Paused' : isEnded(rule) ? 'Ended' : rule.status === 'cancelled' ? 'Cancelled' : null;
  const yearPaid = payments.filter((t) => (dateOf.get(t.id) ?? '').slice(0, 4) === today.slice(0, 4)).reduce((s, t) => s + t.amount, 0);

  return (
    <Screen
      title={rule.name}
      large={false}
      back="Plan"
      backTo="/plan?tab=bills"
      trailing={
        <button type="button" onClick={() => setEditing(true)} className="relative flex h-11 items-center gap-1 rounded-full px-2 text-body font-medium text-tint" aria-label={`Edit ${rule.name}`}>
          <PencilSimple size={18} weight="bold" aria-hidden />
          Edit
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        <Card hero pad="lg">
          <div className="flex items-start gap-3">
            <CategoryIcon icon={plate.icon} color={plate.color} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="text-subhead text-ink-2">
                {KIND_LABEL[rule.kind]} · {cadenceLabel(rule)}
              </p>
              <Amount value={rule.amount} currency={rule.currency} kind={income ? 'income' : 'neutral'} size="large" context={cadenceLabel(rule)} />
            </div>
          </div>
          <div className="mt-4 text-body">
            {statusWord ? (
              <p className="font-medium text-ink-2">{statusWord}. Nothing more falls due{rule.status === 'paused' ? ' until you resume it' : ''}.</p>
            ) : (
              <>
                <p className="font-medium">
                  {inTrial ? 'First charge' : income ? 'Next expected' : 'Next due'} {fmtRelativeDay(due, today).replace(/^(Today|Tomorrow)$/, (w) => w.toLowerCase())}
                  {Math.abs(diffDays(today, due)) >= 7 ? '' : `, ${fmtDateShort(due)}`}
                </p>
                <WhenLine item={{ date: due, type: 'due', inDays: diffDays(today, due) }} today={today} auto={rule.auto_post} />
                {inTrial ? <p className="mt-1 text-footnote text-ink-2">Free trial until {fmtDateShort(rule.trial_ends_on!)}. Cancel before then to skip the charge.</p> : null}
              </>
            )}
          </div>
          {live ? (
            <div className="mt-5 flex flex-col gap-2">
              <Button block size="lg" onClick={() => pay(rule, due)}>
                {income ? 'Mark received' : 'Mark paid'}
              </Button>
              <Button
                block
                variant="plain"
                onClick={() => {
                  const undo = skipOccurrence(rule, due);
                  haptic();
                  toast(`Skipped ${fmtDayMonth(due)}. Nothing was recorded.`, { tone: 'info', action: { label: 'Undo', run: undo } });
                }}
              >
                Skip {fmtDayMonth(due)}
              </Button>
            </div>
          ) : null}
        </Card>

        {change ? (
          <Card>
            <p className="flex items-center gap-2 text-body">
              {change.delta > 0 ? <TrendUp size={18} weight="bold" className="text-warn" aria-hidden /> : <TrendDown size={18} weight="bold" className="text-good" aria-hidden />}
              <span>
                {change.delta > 0 ? 'Price went up' : 'Price went down'} {money(Math.abs(change.delta), { currency: rule.currency })} ({Math.abs(change.percent)}%) since {fmtDayMonth(change.since)}
              </span>
            </p>
            <p className="mt-1 text-footnote text-ink-2">
              It was {money(change.from, { currency: rule.currency })}. That's {money(Math.abs(yearlyCost({ ...rule, amount: change.delta })), { currency: rule.currency })} a year {change.delta > 0 ? 'more' : 'less'}.
            </p>
          </Card>
        ) : null}

        {drift !== null ? (
          <Card>
            <p className="text-body">Your last two payments were {money(drift, { currency: rule.currency })}, not {money(rule.amount, { currency: rule.currency })}.</p>
            <Button
              className="mt-3"
              size="sm"
              variant="tinted"
              onClick={() => {
                const { id: _i, user_id: _u, deleted_at: _d, created_at: _c, updated_at: _up, ...fields } = rule;
                const res = saveRule({ ...fields, amount: drift }, { id: rule.id, today });
                toast(`${rule.name} is now ${money(drift, { currency: rule.currency })}`, { action: { label: 'Undo', run: res.undo } });
              }}
            >
              Update to {money(drift, { currency: rule.currency })}
            </Button>
          </Card>
        ) : null}

        <Section title="Details">
          {account ? <Row title={income ? 'Into' : 'From'} detail={account.name} to={`/accounts/${account.id}`} /> : null}
          {toAccount ? <Row title={rule.kind === 'emi' ? 'Loan account' : 'To'} detail={toAccount.name} to={`/accounts/${toAccount.id}`} /> : null}
          {cat ? <Row title="Category" detail={cat.name} /> : null}
          <Row title="Records as" detail={postsAs(rule) === 'transfer' ? 'A transfer' : income ? 'Income' : 'Spending'} />
          <Row
            title="Recording"
            detail={
              rule.auto_post ? (
                <span className="inline-flex items-center gap-1">
                  <ArrowsClockwise size={14} weight="bold" aria-hidden /> Automatic
                </span>
              ) : (
                'You mark it paid'
              )
            }
          />
          <Row title="Reminder" detail={rule.remind_days === 0 ? 'On the day' : rule.remind_days === 1 ? '1 day before' : `${rule.remind_days} days before`} />
          {rule.ends_on ? <Row title="Ends" detail={fmtDateShort(rule.ends_on)} /> : null}
          {rule.freq !== 'monthly' || rule.interval !== 1 ? <Row title="Per month" detail={money(monthlyCost(rule), { currency: rule.currency })} /> : null}
          <Row title="Per year" detail={money(yearlyCost(rule), { currency: rule.currency })} />
          {rule.note ? <Row title={<span className="text-ink-2">{rule.note}</span>} /> : null}
        </Section>

        {live && ahead.length > 1 ? (
          <Section title="Coming up">
            {ahead.slice(0, 5).map((d) => (
              <Row key={d} title={fmtDateShort(d)} detail={<Amount value={rule.amount} currency={rule.currency} kind={income ? 'income' : 'expense'} tone={false} />} />
            ))}
          </Section>
        ) : null}

        <section aria-label="Payments">
          <div className="mb-2 flex items-baseline justify-between px-4">
            <h3 className="eyebrow">Payments</h3>
            {yearPaid > 0 ? (
              <span className="text-footnote text-ink-2">
                <Amount value={yearPaid} currency={rule.currency} size="inherit" tone={false} fraction="never" /> this year
              </span>
            ) : null}
          </div>
          <div className="card-flat overflow-hidden px-1">
            {payments.length ? (
              payments.slice(0, 12).map((t) => (
                <TransactionRow key={t.id} txn={t} category={t.category_id ? cats.get(t.category_id) : undefined} account={t.account_id ? accounts[t.account_id] : undefined} meta={fmtDateShort(dateOf.get(t.id) ?? today)} />
              ))
            ) : (
              <p className="px-3 py-4 text-subhead text-ink-2">No payments recorded yet. {live ? `Mark it paid on ${fmtDayMonth(due)} and it shows here.` : ''}</p>
            )}
          </div>
        </section>

        <div className="flex flex-col items-center gap-1 pt-2">
          {rule.status === 'paused' ? (
            <Button variant="plain" onClick={() => toastUndo(setStatus(rule, 'active', today), `${rule.name} is back on`)}>
              Resume
            </Button>
          ) : live ? (
            <Button variant="plain" onClick={() => toastUndo(setStatus(rule, 'paused', today), `Paused ${rule.name}`)}>
              Pause
            </Button>
          ) : null}
          {live && rule.kind === 'subscription' ? (
            <Button variant="plain" onClick={() => toastUndo(setStatus(rule, 'cancelled', today), `Marked ${rule.name} cancelled. Its history stays.`)}>
              I cancelled this subscription
            </Button>
          ) : null}
          <Button variant="destructive-plain" onClick={() => setConfirm(true)}>
            Delete
          </Button>
        </div>
      </div>

      <RecurringSheet open={editing} onClose={() => setEditing(false)} rule={rule} />
      <ActionSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete “${rule.name}”?`}
        message="Past payments stay in Activity. It stays in Recently deleted for 30 days."
        actions={[
          {
            label: 'Delete',
            tone: 'destructive',
            onSelect: () => {
              const undo = deleteRule(rule.id);
              haptic('warning');
              goBack();
              toast(`Deleted ${rule.name}`, { action: { label: 'Undo', run: undo } });
            },
          },
        ]}
      />
    </Screen>
  );
}

function toastUndo(undo: () => void, message: string) {
  haptic();
  toast(message, { action: { label: 'Undo', run: undo } });
}
