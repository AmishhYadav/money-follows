// Net worth over time. The history comes from the nightly snapshots plus today's live number
// (B's `useNetWorthHistory`); the accounts behind it are on the Net worth screen.

import { Link } from 'react-router';
import { CaretRight } from '@phosphor-icons/react';
import { useToday } from '@/data/hooks';
import { useNetWorthHistory, useNetWorthNow } from '@/features/accounts/hooks';
import { Whole } from '@/features/budgets/parts';
import { NetWorthChart } from '@/ui/charts';
import { Fact } from '../parts';

export function NetWorthReport() {
  const { series } = useNetWorthHistory();
  const now = useNetWorthNow();
  const today = useToday();
  return (
    <>
      <section className="hero p-5" aria-label="Net worth">
        <NetWorthChart points={series} today={today} />
        <div className="mt-5 grid grid-cols-2 gap-3 border-t-[0.5px] border-hairline pt-4">
          <Fact label="You have">
            <Whole value={now.assets} size="title" />
          </Fact>
          <Fact label="You owe">
            <Whole value={now.liabilities} size="title" />
          </Fact>
        </div>
      </section>
      <Link to="/networth" className="card pressable mt-4 flex min-h-[56px] items-center justify-between px-4 text-body">
        Accounts behind it
        <CaretRight size={14} weight="bold" className="text-ink-3" aria-hidden />
      </Link>
    </>
  );
}
