// Derived account numbers shared by the Accounts screens, net worth and the Home strip. The
// balances come from `useLedger()` (`accountBalances` in core), so every screen agrees to the paisa.

import { useMemo } from 'react';
import { ACCOUNT_TYPE_LABEL } from '@core/defaults.ts';
import { cardCycle, type CardCycle } from '@core/creditcard.ts';
import { changeOver, netWorth, networthSeries, ratesFromTransactions, type NetWorth, type NetWorthPoint } from '@core/networth.ts';
import type { Account, AccountType } from '@core/types.ts';
import { useAccounts, useBaseCurrency, useLedger, useTable, useTimeZone, useToday } from '@/data/hooks';

/** Net worth right now, in the base currency. */
export function useNetWorthNow(): NetWorth {
  const accounts = useAccounts({ archived: true });
  const { balances, txns } = useLedger();
  const base = useBaseCurrency();
  const rates = useMemo(() => ratesFromTransactions(txns, base), [txns, base]);
  return useMemo(() => netWorth(accounts, balances, rates, base), [accounts, balances, rates, base]);
}

export interface NetWorthHistory {
  /** Oldest first; the last point is today's live number. */
  series: NetWorthPoint[];
  /** Change over the last 30 days (or since the first snapshot when history is shorter). */
  change: { since: string; change: number } | null;
}

export function useNetWorthHistory(): NetWorthHistory {
  const now = useNetWorthNow();
  const today = useToday();
  const snapshots = useTable('net_worth_snapshots');
  return useMemo(() => {
    const series = networthSeries(Object.values(snapshots), { day: today, assets: now.assets, liabilities: now.liabilities, net: now.net });
    return { series, change: changeOver(series, 30) };
  }, [snapshots, now, today]);
}

/** How the lists group account types. */
export const ACCOUNT_GROUPS: Array<{ key: string; title: string; types: AccountType[] }> = [
  { key: 'spend', title: 'Cash and bank', types: ['cash', 'bank', 'wallet', 'upi_lite'] },
  { key: 'credit', title: 'Cards and loans', types: ['credit_card', 'loan', 'liability'] },
  { key: 'wealth', title: 'Investments and assets', types: ['investment', 'asset'] },
];

export function useAccountGroups(): { groups: Array<{ key: string; title: string; accounts: Account[] }>; archived: Account[] } {
  const all = useAccounts({ archived: true });
  return useMemo(() => {
    const live = all.filter((a) => !a.archived);
    return {
      groups: ACCOUNT_GROUPS.map((g) => ({ key: g.key, title: g.title, accounts: live.filter((a) => g.types.includes(a.type)) })).filter((g) => g.accounts.length),
      archived: all.filter((a) => a.archived),
    };
  }, [all]);
}

/** "Credit card · ••1234" or "Bank · HDFC". */
export function accountSubtitle(a: Account): string {
  const bits: string[] = [ACCOUNT_TYPE_LABEL[a.type]];
  if (a.institution) bits.push(a.institution);
  if (a.last4) bits.push(`••${a.last4}`);
  // A cash account called "Cash" doesn't need to say so twice.
  if (bits.length === 1 && bits[0] === a.name) return '';
  return bits.join(' · ');
}

/** The card cycle for one credit card (statement, due date, utilisation). Null for other accounts. */
export function useCardCycle(account: Account | null | undefined): CardCycle | null {
  const { txns } = useLedger();
  const settlements = useTable('settlements');
  const today = useToday();
  const tz = useTimeZone();
  const base = useBaseCurrency();
  return useMemo(() => {
    if (!account || account.type !== 'credit_card') return null;
    const mine = txns.filter((t) => t.account_id === account.id || t.to_account_id === account.id);
    return cardCycle(account, mine, today, tz, { base, settlements: Object.values(settlements).filter((s) => s.account_id === account.id) });
  }, [account, txns, settlements, today, tz, base]);
}
