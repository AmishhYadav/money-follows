// One loan: what's still owed, the next instalment, payoff date and interest left; the EMI rule that
// pays it (or a button to set one up); a prepayment what-if with interest saved and the new payoff
// date; prepayments made; and the full amortisation schedule. `/loans/:id`.

import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { ArrowsClockwise, PencilSimple, Trash } from '@phosphor-icons/react';
import { loanInput, prepay } from '@core/emi.ts';
import { parseAmount } from '@core/money.ts';
import { fmtDateShort, plural } from '@core/format.ts';
import { addMonths } from '@core/dates.ts';
import { useAccounts, useToday } from '@/data/hooks';
import { useBack } from '@/lib/nav';
import { haptic } from '@/lib/haptics';
import { Screen } from '@/ui/Screen';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { InlineInput, PickerInput, Segmented } from '@/ui/Controls';
import { FieldRow, Row, Section } from '@/ui/List';
import { ProgressBar } from '@/ui/Progress';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { RecurringSheet } from '@/features/recurring/RecurringSheet';
import { addPrepayment, deleteLoan, emiOf, isPaidOff, removePrepayment, setClosed, useLoan } from './data';
import { LoanSheet } from './LoanSheet';

const FIRST_ROWS = 12;

export function LoanScreen() {
  const { id = '' } = useParams();
  const view = useLoan(id);
  const today = useToday();
  const money = useMoneyText();
  const accounts = useAccounts({ archived: true });
  const goBack = useBack('/plan?tab=loans');
  const [editing, setEditing] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [allRows, setAllRows] = useState(false);
  const [extraText, setExtraText] = useState('');
  const [extraOn, setExtraOn] = useState(today);
  const [mode, setMode] = useState<'tenure' | 'emi'>('tenure');

  const loan = view?.loan;
  const extra = parseAmount(extraText, loan?.currency ?? 'INR');
  const whatIf = useMemo(() => {
    if (!loan || !extra || extra <= 0) return null;
    return prepay({ ...loanInput(loan), mode }, { on: extraOn, amount: extra });
  }, [loan, extra, extraOn, mode]);

  if (!view || !loan) {
    return (
      <Screen title="Loan" large={false} back="Plan" backTo="/plan?tab=loans">
        <Card>
          <p className="text-headline font-semibold">This loan is gone</p>
          <p className="mt-1 text-subhead text-ink-2">It was deleted. Recently deleted keeps it for 30 days.</p>
        </Card>
      </Screen>
    );
  }

  const { progress: pr, rule } = view;
  const cur = { currency: loan.currency };
  const done = loan.closed || isPaidOff(view);
  const borrowed = loan.direction === 'borrowed';
  const account = loan.account_id ? accounts.find((a) => a.id === loan.account_id) : undefined;
  const rows = pr.schedule.rows;
  const shownRows = allRows ? rows : rows.slice(Math.max(0, pr.paidCount - 1), Math.max(0, pr.paidCount - 1) + FIRST_ROWS);
  const tooBig = extra !== null && extra > pr.outstanding;

  const record = () => {
    if (!extra || extra <= 0 || tooBig) return;
    const undo = addPrepayment(loan, { on: extraOn, amount: extra });
    haptic('success');
    setExtraText('');
    toast(`Recorded a prepayment of ${money(extra, cur)}`, { action: { label: 'Undo', run: undo } });
  };

  return (
    <Screen
      title={loan.name}
      large={false}
      back="Plan"
      backTo="/plan?tab=loans"
      trailing={
        <button type="button" onClick={() => setEditing(true)} className="relative flex h-11 items-center gap-1 rounded-full px-2 text-body font-medium text-tint" aria-label={`Edit ${loan.name}`}>
          <PencilSimple size={18} weight="bold" aria-hidden />
          Edit
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        <Card hero pad="lg">
          <p className="text-subhead text-ink-2">{done ? (borrowed ? 'Paid off' : 'Repaid') : borrowed ? 'Still to repay' : 'Still owed to you'}</p>
          <Amount value={done ? 0 : pr.outstanding} currency={loan.currency} size="large" kind="neutral" context={borrowed ? 'still to repay' : 'still owed to you'} />
          <p className="text-subhead text-ink-2">
            of <Amount value={loan.principal} currency={loan.currency} size="inherit" tone={false} className="font-medium text-ink" /> at {Number(loan.annual_rate)}%
            {loan.lender ? ` · ${loan.lender}` : ''}
          </p>
          <ProgressBar className="mt-4" value={done ? 1 : pr.fraction} tone="good" label={`${Math.floor((done ? 1 : pr.fraction) * 100)}% repaid`} />
          <p className="mt-1.5 text-footnote text-ink-2">
            {done ? 'All instalments are done.' : `${Math.floor(pr.fraction * 100)}% repaid · ${plural(pr.remainingCount, 'instalment')} left`}
          </p>
          {!done && pr.next ? (
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <p className="text-footnote text-ink-2">Next EMI</p>
                <p className="text-body font-medium">
                  <Amount value={pr.next.payment} currency={loan.currency} size="inherit" tone={false} />
                </p>
                <p className="text-footnote text-ink-2">{pr.next.date ? fmtDateShort(pr.next.date) : ''}</p>
              </div>
              <div>
                <p className="text-footnote text-ink-2">Paid off by</p>
                <p className="text-body font-medium">{pr.payoff ? fmtDateShort(pr.payoff) : '—'}</p>
                <p className="text-footnote text-ink-2">
                  <Amount value={pr.interestLeft} currency={loan.currency} size="inherit" tone={false} /> interest left
                </p>
              </div>
            </div>
          ) : null}
        </Card>

        {borrowed && !done ? (
          rule ? (
            <Section>
              <Row
                icon={<ArrowsClockwise size={18} weight="bold" className="text-ink-2" aria-hidden />}
                title={rule.name}
                subtitle={rule.status === 'active' ? `${money(rule.amount, { currency: rule.currency })} on ${fmtDateShort(rule.next_due)}${rule.auto_post ? ', recorded automatically' : ''}` : rule.status === 'paused' ? 'Paused' : 'Cancelled'}
                to={`/recurring/${rule.id}`}
              />
            </Section>
          ) : (
            <Card>
              <p className="text-body">Track each EMI as it's paid, and get a reminder before it's due.</p>
              <Button className="mt-3" size="sm" variant="tinted" icon={<ArrowsClockwise size={16} weight="bold" aria-hidden />} onClick={() => setSettingUp(true)}>
                Set up the monthly EMI
              </Button>
            </Card>
          )
        ) : null}

        {!done ? (
          <Section
            title="What if I prepay?"
            footer={
              whatIf && !tooBig ? (
                <span aria-live="polite">
                  Saves <Amount value={whatIf.interestSaved} currency={loan.currency} size="inherit" tone={false} className="font-medium text-ink" /> in interest.{' '}
                  {mode === 'tenure'
                    ? `${whatIf.monthsSaved > 0 ? `${plural(whatIf.monthsSaved, 'instalment')} fewer; paid` : 'Paid'} off by ${whatIf.newPayoff ? fmtDateShort(whatIf.newPayoff) : '—'}.`
                    : `The EMI drops to ${money(whatIf.newEmi, cur)}, same end date.`}
                </span>
              ) : tooBig ? (
                `That's more than the ${money(pr.outstanding, cur)} left.`
              ) : (
                'Enter an amount to see the interest saved and the new payoff date.'
              )
            }
          >
            <FieldRow label="Extra payment">
              <InlineInput value={extraText} inputMode="decimal" enterKeyHint="done" placeholder="0" onChange={(e) => setExtraText(e.target.value)} aria-invalid={tooBig} className="num-money" />
            </FieldRow>
            <FieldRow label="On">
              <PickerInput type="date" value={extraOn} min={loan.start_date} onChange={(e) => e.target.value && setExtraOn(e.target.value)} />
            </FieldRow>
            <div className="px-4 py-2.5">
              <Segmented<'tenure' | 'emi'>
                label="After prepaying"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'tenure', label: 'Finish sooner' },
                  { value: 'emi', label: 'Lower EMI' },
                ]}
              />
            </div>
          </Section>
        ) : null}
        {!done && whatIf && !tooBig && mode === 'tenure' ? (
          <div className="-mt-2 px-1">
            <Button size="sm" variant="plain" onClick={record}>
              I made this prepayment
            </Button>
          </div>
        ) : null}

        {loan.prepayments.length ? (
          <section aria-label="Prepayments">
            <h3 className="eyebrow mb-2 px-4">Prepayments</h3>
            <div className="card-flat overflow-hidden">
              {loan.prepayments.map((p, i) => (
                <div key={`${p.on}:${i}`} className="row flex min-h-12 items-center gap-3 pl-4 [&:not(:last-child)]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                  <span className="flex-1 text-body">{fmtDateShort(p.on)}</span>
                  <Amount value={p.amount} currency={loan.currency} />
                  <button
                    type="button"
                    onClick={() => {
                      const undo = removePrepayment(loan, i);
                      haptic('warning');
                      toast('Removed the prepayment', { action: { label: 'Undo', run: undo } });
                    }}
                    aria-label={`Remove the prepayment on ${fmtDateShort(p.on)}`}
                    className="grid size-11 place-items-center text-ink-3"
                  >
                    <Trash size={17} aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <Section title="Details">
          <Row title="EMI" detail={money(emiOf(loan), cur)} />
          <Row title="Tenure" detail={plural(loan.tenure_months, 'month')} />
          <Row title="Taken on" detail={fmtDateShort(loan.start_date)} />
          <Row title="First instalment" detail={fmtDateShort(addMonths(loan.start_date, 1))} />
          <Row title="Total interest" detail={money(pr.schedule.totalInterest, cur)} />
          <Row title="Interest paid so far" detail={money(pr.interestPaid, cur)} />
          {account ? <Row title="Loan account" detail={account.name} to={`/accounts/${account.id}`} /> : null}
          {loan.note ? <Row title={<span className="text-ink-2">{loan.note}</span>} /> : null}
        </Section>

        <section aria-label="Schedule">
          <div className="mb-2 flex items-baseline justify-between px-4">
            <h3 className="eyebrow">Schedule</h3>
            <span className="text-footnote text-ink-2">{plural(rows.length, 'instalment')}</span>
          </div>
          <div className="card-flat overflow-hidden">
            <table className="w-full border-collapse text-left">
              <caption className="sr-only">Amortisation schedule: each instalment's date, payment, interest, principal and what's left</caption>
              <thead className="sr-only">
                <tr>
                  <th scope="col">Instalment</th>
                  <th scope="col">Payment</th>
                  <th scope="col">Interest and principal</th>
                  <th scope="col">Left after</th>
                </tr>
              </thead>
              <tbody>
                {shownRows.map((r) => {
                  const paid = r.n <= pr.paidCount;
                  return (
                    <tr key={r.n} className={`align-top [&:not(:last-child)]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)] ${paid ? 'text-ink-2' : ''}`}>
                      <th scope="row" className="py-2.5 pl-4 font-normal">
                        <span className="block text-body">{r.date ? fmtDateShort(r.date) : `#${r.n}`}</span>
                        <span className="block text-caption text-ink-3">
                          #{r.n}
                          {paid ? ' · paid' : ''}
                        </span>
                      </th>
                      <td className="py-2.5 pr-4 text-right">
                        <span className="block">
                          <Amount value={r.payment + r.prepayment} currency={loan.currency} tone={false} />
                        </span>
                        <span className="block text-caption text-ink-3">
                          {money(r.interest, cur)} interest · {money(r.closing, cur)} left
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length > shownRows.length || allRows ? (
              <button type="button" onClick={() => setAllRows((v) => !v)} className="h-11 w-full text-callout font-medium text-tint">
                {allRows ? 'Show fewer' : `Show all ${rows.length}`}
              </button>
            ) : null}
          </div>
        </section>

        <div className="flex flex-col items-center gap-1 pt-2">
          <Button
            variant="plain"
            onClick={() => {
              const undo = setClosed(loan, !loan.closed);
              haptic();
              toast(loan.closed ? `Reopened ${loan.name}` : `Closed ${loan.name}`, { action: { label: 'Undo', run: undo } });
            }}
          >
            {loan.closed ? 'Reopen loan' : 'Mark as closed'}
          </Button>
          <Button variant="destructive-plain" onClick={() => setConfirm(true)}>
            Delete loan
          </Button>
        </div>
      </div>

      <LoanSheet open={editing} onClose={() => setEditing(false)} loan={loan} />
      <RecurringSheet
        open={settingUp}
        onClose={() => setSettingUp(false)}
        prefill={{
          kind: 'emi',
          name: loan.name,
          amount: pr.next?.payment ?? emiOf(loan),
          currency: loan.currency,
          to_account_id: loan.account_id,
          next_due: pr.next?.date ?? today,
          anchor_date: pr.next?.date ?? today,
          ends_on: pr.payoff,
          loan_id: loan.id,
          remind_days: 2,
        }}
      />
      <ActionSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete “${loan.name}”?`}
        message={rule ? 'Its EMI rule and past payments stay. Recently deleted keeps it for 30 days.' : 'Recently deleted keeps it for 30 days.'}
        actions={[
          {
            label: 'Delete loan',
            tone: 'destructive',
            onSelect: () => {
              const undo = deleteLoan(loan.id);
              haptic('warning');
              goBack();
              toast(`Deleted ${loan.name}`, { action: { label: 'Undo', run: undo } });
            },
          },
        ]}
      />
    </Screen>
  );
}
