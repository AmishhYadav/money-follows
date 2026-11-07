// Home slot `accounts`: net worth and every account as a row of cards. No props; renders nothing
// until there is an account to show.

import { Link } from 'react-router';
import { CaretRight } from '@phosphor-icons/react';
import { useAccounts, useLedger } from '@/data/hooks';
import { Amount } from '@/ui/Amount';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { AccountBalance } from './AccountBalance';
import { useNetWorthNow } from './hooks';

export function AccountsStrip() {
  const accounts = useAccounts();
  const { balances } = useLedger();
  const now = useNetWorthNow();
  if (!accounts.length) return null;
  return (
    <section aria-label="Accounts">
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 className="text-headline font-semibold">Accounts</h2>
        <Link to="/accounts" className="flex h-9 items-center gap-0.5 rounded-full px-1 text-subhead font-medium text-tint">
          All
          <CaretRight size={13} weight="bold" aria-hidden />
        </Link>
      </div>
      <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 lg:mx-0 lg:grid lg:grid-cols-2 lg:overflow-visible lg:px-0">
        <Link to="/networth" data-fly="home-accounts" className="card pressable w-[44%] min-w-[10.5rem] shrink-0 snap-start p-4 lg:w-auto">
          <span className="block text-footnote font-medium text-ink-2">Net worth</span>
          <Amount value={now.net} size="title" kind="neutral" className="mt-1" />
          <span className="block text-caption text-ink-3">assets minus owed</span>
        </Link>
        {accounts.map((a) => (
          <Link key={a.id} to={`/accounts/${a.id}`} className="card pressable w-[44%] min-w-[10.5rem] shrink-0 snap-start p-4 lg:w-auto">
            <span className="flex items-center gap-2">
              <CategoryIcon icon={a.icon} color={a.color} size="xs" />
              <span className="truncate text-footnote font-medium text-ink-2">{a.name}</span>
            </span>
            <AccountBalance account={a} balance={balances.get(a.id) ?? 0} size="title" align="left" className="mt-1" />
          </Link>
        ))}
      </div>
    </section>
  );
}
