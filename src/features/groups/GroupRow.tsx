// A group as a list row: emoji plate, name, who is in it and where it stands for the owner.

import { Link } from 'react-router';
import { CaretRight } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import type { Group } from '@core/types.ts';
import { spokenAmountText } from '@/features/settings/privacy';
import { useBaseCurrency } from '@/data/hooks';
import { usePrefs } from '@/lib/prefs';
import { BalanceAmount, balanceWord } from '../people/parts';
import { myNetIn, useGroupSummary } from './data';

export function GroupPlate({ group, size = 36 }: { group: Pick<Group, 'emoji' | 'color'>; size?: number }) {
  return (
    <span data-c={group.color} className="cat-plate-soft rounded-full" style={{ width: size, height: size, fontSize: Math.round(size * 0.52), lineHeight: 1 }} aria-hidden>
      {group.emoji ?? '👥'}
    </span>
  );
}

export function GroupRow({ group, members }: { group: Group; members: number }) {
  const summary = useGroupSummary(group.id);
  const currency = useBaseCurrency();
  const hideAmounts = usePrefs((s) => s.hideAmounts);
  const net = myNetIn(summary);
  const word = net === 0 ? (summary.txns.length ? 'settled' : 'no expenses yet') : balanceWord(net) === 'owes you' ? 'you are owed' : 'you owe';
  return (
    <Link
      to={`/groups/${group.id}`}
      aria-label={`${group.name}, ${plural(members + 1, 'person', 'people')}, ${net === 0 ? word : `${word} ${spokenAmountText(Math.abs(net), currency, hideAmounts)}`}`}
      className="row flex min-h-[60px] items-center gap-3 pr-4 pl-4 text-left transition-colors duration-150 hover:bg-press/60 active:bg-press"
      onClick={() => (document.documentElement.dataset.nav = 'push')}
    >
      <GroupPlate group={group} size={40} />
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body">{group.name}</span>
          <span className="block truncate text-footnote text-ink-2">{plural(members + 1, 'person', 'people')}</span>
        </span>
        <span className="shrink-0 text-right" aria-hidden>
          {net === 0 ? (
            <span className="text-subhead text-ink-2">{word === 'settled' ? 'Settled' : 'No expenses'}</span>
          ) : (
            <>
              <BalanceAmount balance={net} size="body" />
              <span className="block text-footnote text-ink-2">{word}</span>
            </>
          )}
        </span>
        <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
      </span>
    </Link>
  );
}
