// An account's balance in words that fit what it is. Money you have is a plain amount; money you
// owe on a card or loan is the amount plus "due" or "owed", never a bare negative.

import { isLiabilityType } from '@core/networth.ts';
import type { Account, Minor } from '@core/types.ts';
import { Amount, type AmountSize } from '@/ui/Amount';

/** The word after the amount, or null for an ordinary positive balance. */
export function balanceWord(account: Pick<Account, 'type'>, balance: Minor): string | null {
  if (balance < 0) {
    if (isLiabilityType(account.type)) return 'owed';
    return 'overdrawn';
  }
  if (balance === 0 && isLiabilityType(account.type)) return 'nothing owed';
  if (balance > 0 && isLiabilityType(account.type)) return 'in credit';
  return null;
}

/** Spoken or plain-text balance for aria-labels and toasts: "₹12,400 due". */
export function balanceText(account: Pick<Account, 'type' | 'currency'>, balance: Minor, money: (m: Minor, o?: { currency?: string }) => string): string {
  const word = balanceWord(account, balance);
  const text = money(Math.abs(balance), { currency: account.currency });
  if (!word) return money(balance, { currency: account.currency });
  return balance === 0 ? word : `${text} ${word}`;
}

export function AccountBalance({
  account,
  balance,
  size = 'body',
  align = 'right',
  fraction = 'auto',
  className = '',
}: {
  account: Pick<Account, 'type' | 'currency'>;
  balance: Minor;
  size?: AmountSize;
  align?: 'left' | 'right';
  fraction?: 'auto' | 'always' | 'never';
  className?: string;
}) {
  const word = balanceWord(account, balance);
  const owes = balance < 0;
  const aligned = align === 'right' ? 'items-end text-right' : 'items-start text-left';
  if (balance === 0 && word) {
    return (
      <span className={`flex flex-col ${aligned} ${className}`}>
        <Amount value={0} currency={account.currency} size={size} fraction={fraction} />
        <span className="text-caption text-ink-2">{word}</span>
      </span>
    );
  }
  return (
    <span className={`flex flex-col ${aligned} ${className}`}>
      <Amount value={owes ? -balance : balance} currency={account.currency} size={size} fraction={fraction} kind="neutral" />
      {word ? <span className="text-caption text-ink-2">{word}</span> : null}
    </span>
  );
}
