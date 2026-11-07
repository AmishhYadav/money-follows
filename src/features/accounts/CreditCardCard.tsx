// The card bill at a glance: what is due and when, how much of the limit is in use, and this
// cycle's spend. "Pay card" opens a transfer from a bank account, prefilled with the amount due.

import { CheckCircle, WarningCircle } from '@phosphor-icons/react';
import type { CardCycle } from '@core/creditcard.ts';
import { fmtCountdown, fmtDayMonth, fmtRange } from '@core/format.ts';
import type { Account } from '@core/types.ts';
import { useToday } from '@/data/hooks';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ProgressBar } from '@/ui/Progress';

export function CreditCardCard({ account, cycle, onPay, onEdit }: { account: Account; cycle: CardCycle; onPay: () => void; onEdit: () => void }) {
  const today = useToday();
  const money = useMoneyText();
  const hasDays = account.statement_day !== null && account.due_day !== null;
  const util = cycle.utilisation;
  const pct = util === null ? null : Math.round(util * 100);
  const tone = util === null ? 'tint' : util > 1 ? 'bad' : util >= 0.75 ? 'warn' : 'tint';
  const status = util === null ? null : util > 1 ? 'Over limit' : util >= 0.75 ? 'High use' : null;
  const due = cycle.dueAmount > 0;
  const payAmount = due ? cycle.dueAmount : cycle.owed;

  return (
    <Card pad="lg" label="Card bill">
      <h2 className="text-subhead font-semibold text-ink-2">Card bill</h2>

      {due ? (
        <div className="mt-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <Amount value={cycle.dueAmount} currency={account.currency} size="large" kind="neutral" context="due on the card" />
            <span className="text-body text-ink-2">due</span>
          </div>
          {cycle.dueDate ? (
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-subhead">
              {cycle.overdue ? (
                <>
                  <WarningCircle size={18} weight="fill" className="text-bad" aria-hidden />
                  <span className="font-semibold text-bad">Overdue</span>
                  <span className="text-ink-2">· was due {fmtDayMonth(cycle.dueDate)}, {fmtCountdown(cycle.dueDate, today)}</span>
                </>
              ) : (
                <span className="text-ink-2">
                  Due {fmtDayMonth(cycle.dueDate)} · {fmtCountdown(cycle.dueDate, today)}
                </span>
              )}
            </p>
          ) : null}
          <p className="mt-1 text-footnote text-ink-2">
            From the {fmtDayMonth(cycle.statementDate)} statement of <Amount value={cycle.statementBalance} currency={account.currency} size="inherit" tone={false} />
          </p>
        </div>
      ) : (
        <div className="mt-2">
          <p className="flex items-center gap-1.5 text-body font-medium">
            <CheckCircle size={20} weight="fill" className="text-good" aria-hidden />
            Nothing due
          </p>
          <p className="mt-1 text-footnote text-ink-2">
            Next statement {fmtDayMonth(cycle.cycleEnd)}
            {cycle.dueDate ? `, due ${fmtDayMonth(cycle.dueDate)}` : ''}
          </p>
        </div>
      )}

      {cycle.utilisation !== null && account.credit_limit ? (
        <div className="mt-5">
          <div className="mb-2 flex items-baseline justify-between gap-3 text-subhead">
            <span className="text-ink-2">
              <Amount value={cycle.owed} currency={account.currency} size="inherit" tone={false} /> of{' '}
              <Amount value={account.credit_limit} currency={account.currency} size="inherit" tone={false} /> used
            </span>
            <span className="flex items-center gap-1 font-semibold">
              {status ? <WarningCircle size={16} weight="fill" className={tone === 'bad' ? 'text-bad' : 'text-warn'} aria-hidden /> : null}
              {status ? <span className={tone === 'bad' ? 'text-bad' : 'text-warn'}>{status} · </span> : null}
              <span className="num">{pct}%</span>
            </span>
          </div>
          <ProgressBar value={util ?? 0} tone={tone} label={`Credit limit used: ${pct} percent`} />
          {cycle.available !== null ? (
            <p className="mt-2 text-footnote text-ink-2">
              {cycle.available >= 0 ? (
                <>
                  <Amount value={cycle.available} currency={account.currency} size="inherit" tone={false} /> available
                </>
              ) : (
                <>{money(-cycle.available, { currency: account.currency })} over the limit</>
              )}
            </p>
          ) : null}
        </div>
      ) : null}

      {hasDays ? (
        <p className="mt-5 border-t-[0.5px] border-hairline pt-4 text-subhead text-ink-2">
          This cycle ({fmtRange(cycle.cycleStart, cycle.cycleEnd)}): <Amount value={cycle.spent} currency={account.currency} size="inherit" tone={false} /> spent
        </p>
      ) : (
        <p className="mt-5 border-t-[0.5px] border-hairline pt-4 text-subhead text-ink-2">
          Add the statement and due day to see this cycle’s spend and when the bill falls due.{' '}
          <button type="button" onClick={onEdit} className="font-semibold text-tint">
            Add them
          </button>
        </p>
      )}

      {payAmount > 0 ? (
        <Button variant="tinted" block className="mt-4" onClick={onPay}>
          Pay card
        </Button>
      ) : null}
    </Card>
  );
}
