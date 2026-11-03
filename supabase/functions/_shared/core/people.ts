// Who owes whom, from the owner's side. One number per person in the base currency:
// positive = they owe the owner, negative = the owner owes them.
//
//   - The owner paid a split expense: each other person's share is owed to the owner.
//   - Someone else paid: the owner's share (my_share, or all of it) is owed to the payer.
//     Shares between two other people inside that expense are theirs to settle, not ours.
//   - Settlements and IOUs move by direction alone: money from the owner to a person (paying
//     them back, or lending) raises their balance; money from a person to the owner lowers it.
//     Payments between two other people (group settle-ups) don't touch the owner's balances.

import type { Minor, Settlement, Share, Transaction } from './types.ts';
import { roundMinor } from './money.ts';
import { myShareBase } from './ledger.ts';

const live = <T extends { deleted_at: string | null }>(r: T) => !r.deleted_at;

/** A share in the transaction's currency, converted at the transaction's own rate. */
function shareBase(t: Transaction, amount: Minor): Minor {
  if (t.amount === 0) return 0;
  return t.amount === t.amount_base ? amount : roundMinor((amount * t.amount_base) / t.amount);
}

export function personBalances(txns: Iterable<Transaction>, shares: Iterable<Share>, settlements: Iterable<Settlement>): Map<string, Minor> {
  const out = new Map<string, Minor>();
  const add = (person: string, v: Minor) => out.set(person, (out.get(person) ?? 0) + v);

  const byTxn = new Map<string, Share[]>();
  for (const s of shares) {
    if (!live(s) || !s.person_id) continue;
    const list = byTxn.get(s.transaction_id);
    if (list) list.push(s);
    else byTxn.set(s.transaction_id, [s]);
  }

  for (const t of txns) {
    if (!live(t) || t.kind !== 'expense') continue;
    if (t.paid_by_person_id) {
      add(t.paid_by_person_id, -myShareBase(t));
    } else {
      for (const s of byTxn.get(t.id) ?? []) add(s.person_id!, shareBase(t, s.amount));
    }
  }

  for (const s of settlements) {
    if (!live(s)) continue;
    if (s.from_person_id === null && s.to_person_id) add(s.to_person_id, s.amount);
    else if (s.to_person_id === null && s.from_person_id) add(s.from_person_id, -s.amount);
  }

  return out;
}

/** Totals across people: what the owner is owed and what the owner owes (both positive). */
export function owedTotals(balances: Map<string, Minor>): { owedToMe: Minor; iOwe: Minor } {
  let owedToMe = 0;
  let iOwe = 0;
  for (const v of balances.values()) {
    if (v > 0) owedToMe += v;
    else iOwe -= v;
  }
  return { owedToMe, iOwe };
}
