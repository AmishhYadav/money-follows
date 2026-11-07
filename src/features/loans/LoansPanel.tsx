// Plan > Loans: what you still owe across loans (and what's owed to you), each loan with its
// progress, next EMI and payoff date, and closed ones at the bottom.

import { useState } from 'react';
import { Link } from 'react-router';
import { CaretRight, CheckCircle, Plus } from '@phosphor-icons/react';
import { fmtDateShort, plural } from '@core/format.ts';
import { useBaseCurrency } from '@/data/hooks';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ProgressBar } from '@/ui/Progress';
import { Whole } from '@/features/budgets/parts';
import { isPaidOff, useLoans, type LoanView } from './data';
import { LoanSheet } from './LoanSheet';

export function LoansPanel() {
  const loans = useLoans();
  const base = useBaseCurrency();
  const [adding, setAdding] = useState(false);

  if (!loans.length) {
    return (
      <>
        <Card pad="lg" className="flex flex-col items-center text-center">
          <p className="type-display text-title3">No loans</p>
          <p className="mt-1 max-w-xs text-subhead text-ink-2">Add an education loan or a phone on EMI to see what’s left, the payoff date, and what a prepayment would save.</p>
          <Button className="mt-5" icon={<Plus size={17} weight="bold" aria-hidden />} onClick={() => setAdding(true)}>
            Add a loan
          </Button>
        </Card>
        <LoanSheet open={adding} onClose={() => setAdding(false)} />
      </>
    );
  }

  const open = loans.filter((v) => !v.loan.closed && !isPaidOff(v));
  const closed = loans.filter((v) => v.loan.closed || isPaidOff(v));
  const owe = open.filter((v) => v.loan.direction === 'borrowed' && v.loan.currency === base).reduce((s, v) => s + v.progress.outstanding, 0);
  const owed = open.filter((v) => v.loan.direction === 'lent' && v.loan.currency === base).reduce((s, v) => s + v.progress.outstanding, 0);
  const monthly = open.filter((v) => v.loan.direction === 'borrowed' && v.loan.currency === base && v.progress.next).reduce((s, v) => s + v.progress.next!.payment, 0);

  return (
    <div className="flex flex-col gap-4">
      {open.length ? (
        <Card>
          <p className="text-subhead text-ink-2">{owe || !owed ? 'Still to repay' : 'Owed to you'}</p>
          <Whole value={owe || owed} size="large" kind="neutral" context={owe || !owed ? 'still to repay' : 'owed to you'} />
          <p className="mt-1 text-subhead text-ink-2">
            {monthly ? (
              <>
                <Whole value={monthly} size="inherit" tone={false} className="font-medium text-ink" /> a month in EMIs ·{' '}
              </>
            ) : null}
            {plural(open.length, 'loan')}
            {owe && owed ? (
              <>
                {' '}· <Whole value={owed} size="inherit" tone={false} /> owed to you
              </>
            ) : null}
          </p>
        </Card>
      ) : null}

      <div className="flex gap-2 px-1">
        <Button variant="tinted" icon={<Plus size={17} weight="bold" aria-hidden />} onClick={() => setAdding(true)}>
          Add loan
        </Button>
      </div>

      {open.length ? (
        <section aria-label="Loans">
          <div className="card-flat overflow-hidden">
            {open.map((v) => (
              <LoanRow key={v.loan.id} v={v} />
            ))}
          </div>
        </section>
      ) : null}

      {closed.length ? (
        <section aria-label="Paid off or closed">
          <h3 className="eyebrow mb-2 px-4">Paid off or closed</h3>
          <div className="card-flat overflow-hidden">
            {closed.map((v) => (
              <Link key={v.loan.id} to={`/loans/${v.loan.id}`} className="row flex min-h-11 items-center gap-3 px-4 py-2.5 text-ink-2 active:bg-press">
                <CheckCircle size={16} weight="fill" className="text-good" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-body">{v.loan.name}</span>
                <span className="text-footnote">{v.loan.closed ? 'Closed' : 'Paid off'}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <LoanSheet open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function LoanRow({ v }: { v: LoanView }) {
  const { loan, progress: pr } = v;
  return (
    <Link to={`/loans/${loan.id}`} className="row group flex min-h-[84px] items-center gap-3 pl-4 transition-colors hover:bg-press/60 active:bg-press">
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-3 pr-4 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-body font-medium">{loan.name}</span>
            <Amount value={pr.outstanding} currency={loan.currency} fraction="never" context="left" />
          </span>
          <ProgressBar className="mt-2" value={pr.fraction} tone="good" height={6} label={`${loan.name}, ${Math.floor(pr.fraction * 100)}% repaid`} />
          <span className="mt-1.5 block text-footnote text-ink-2">
            {loan.direction === 'lent' ? 'Lent · ' : ''}
            {pr.next ? (
              <>
                Next <Amount value={pr.next.payment} currency={loan.currency} size="inherit" tone={false} /> on {pr.next.date ? fmtDateShort(pr.next.date) : '—'}
                {pr.payoff ? ` · done by ${fmtDateShort(pr.payoff)}` : ''}
              </>
            ) : (
              'All instalments done'
            )}
          </span>
        </span>
        <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
      </span>
    </Link>
  );
}
