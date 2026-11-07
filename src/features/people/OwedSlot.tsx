// Home slot `owed`: who owes you and who you owe, with the biggest balances listed. Renders nothing
// when everyone is square. Takes no props; Home places it.

import { useMemo } from 'react';
import { Link } from 'react-router';
import { CaretRight } from '@phosphor-icons/react';
import { owedTotals } from '@core/people.ts';
import type { Person } from '@core/types.ts';
import { spokenAmountText } from '@/features/settings/privacy';
import { useBaseCurrency } from '@/data/hooks';
import { usePrefs } from '@/lib/prefs';
import { Amount } from '@/ui/Amount';
import { PersonAvatar } from './PersonAvatar';
import { balanceWord, BalanceAmount } from './parts';
import { useAllPeople, usePersonBalances } from './data';

export function OwedCard() {
  const people = useAllPeople();
  const balances = usePersonBalances();
  const currency = useBaseCurrency();
  const hideAmounts = usePrefs((s) => s.hideAmounts);
  const { rows, totals } = useMemo(() => {
    const open = people.map((p) => ({ person: p, balance: balances.get(p.id) ?? 0 })).filter((r) => r.balance !== 0);
    return {
      rows: open.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance)).slice(0, 3),
      totals: owedTotals(new Map(open.map((r) => [r.person.id, r.balance]))),
    };
  }, [people, balances]);
  if (!rows.length) return null;

  return (
    <section className="card pb-2" aria-label="People">
      <div className="mb-1 flex items-center justify-between px-4 pt-4">
        <h2 className="text-headline font-semibold">People</h2>
        <Link to="/people" className="-mr-2 flex h-9 items-center gap-0.5 rounded-full px-2 text-subhead font-medium text-tint">
          See all
          <CaretRight size={13} weight="bold" aria-hidden />
        </Link>
      </div>
      <div className="grid grid-cols-2 divide-x-[0.5px] divide-hairline px-1 pb-2">
        <Link to="/people" className="px-3" aria-label={`You are owed ${spokenAmountText(totals.owedToMe, currency, hideAmounts)}`}>
          <span className="block text-footnote text-ink-2">You are owed</span>
          <Amount value={totals.owedToMe} size="title" kind="neutral" className={totals.owedToMe > 0 ? 'text-income' : ''} />
        </Link>
        <Link to="/people" className="px-3" aria-label={`You owe ${spokenAmountText(totals.iOwe, currency, hideAmounts)}`}>
          <span className="block text-footnote text-ink-2">You owe</span>
          <Amount value={totals.iOwe} size="title" kind="neutral" />
        </Link>
      </div>
      <ul>
        {rows.map(({ person, balance }) => (
          <li key={person.id}>
            <OwedPersonLink person={person} balance={balance} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function OwedPersonLink({ person, balance }: { person: Person; balance: number }) {
  const currency = useBaseCurrency();
  const hideAmounts = usePrefs((s) => s.hideAmounts);
  return (
            <Link
              to={`/people/${person.id}`}
              aria-label={`${person.name}, ${balanceWord(balance)} ${spokenAmountText(Math.abs(balance), currency, hideAmounts)}`}
              className="flex min-h-[56px] items-center gap-3 px-4 py-1.5 transition-colors duration-150 active:bg-press"
            >
              <PersonAvatar person={person} size={34} />
              <span className="min-w-0 flex-1 truncate text-body">{person.name}</span>
              <span className="shrink-0 text-right" aria-hidden>
                <BalanceAmount balance={balance} size="body" />
                <span className="block text-footnote text-ink-2">{balanceWord(balance)}</span>
              </span>
            </Link>
  );
}
