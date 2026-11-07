// Small pieces the People, Group and Settle screens share.

import type { ReactNode } from 'react';
import type { Minor } from '@core/types.ts';
import { Amount } from '@/ui/Amount';

/** "owes you", "you owe", "settled": status is always words, never colour alone. */
export function balanceWord(balance: Minor): string {
  return balance > 0 ? 'owes you' : balance < 0 ? 'you owe' : 'settled';
}

/** A balance as magnitude plus its words. Owed-to-you amounts are green (money coming in); the rest stay ink. */
export function BalanceAmount({ balance, size = 'body', currency, roll, className = '' }: { balance: Minor; size?: 'body' | 'title' | 'large' | 'hero'; currency?: string; roll?: boolean; className?: string }) {
  return (
    <Amount
      value={Math.abs(balance)}
      currency={currency}
      kind="neutral"
      size={size}
      roll={roll}
      className={`${balance > 0 ? 'text-income' : ''} ${className}`}
      context={balance > 0 ? 'owed to you' : balance < 0 ? 'you owe' : 'settled'}
    />
  );
}

/** First name for button labels ("Rahul paid you"). */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

export function EmptyCard({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-10 text-center">
      <h2 className="type-display text-title2">{title}</h2>
      <p className="mt-1 mb-5 max-w-[32ch] text-subhead text-ink-2">{children}</p>
      {action}
    </div>
  );
}
