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
import { allocate } from './money.ts';
import { myShareBase } from './ledger.ts';
import { looseIncludes, payeeKey } from './text.ts';

const live = <T extends { deleted_at: string | null }>(r: T) => !r.deleted_at;

type BaseShareRow = { person_id: string | null; amount: Minor };

/**
 * Each other person's part of an expense in the base currency. The converted total is divided with
 * `allocate` over (everyone's shares + the owner's part), exactly as `groupNets` does, so the parts
 * always add up to `amount_base` to the paisa and a person's balance agrees with the group's net.
 * Rounding every share on its own would create or lose a paisa. Returns person id → base amount
 * (a person with several rows gets their sum). The owner's part is the null-person row, else
 * `my_share`, else whatever the others leave.
 */
function baseSharesByPerson(t: Pick<Transaction, 'amount' | 'amount_base' | 'my_share'>, rows: BaseShareRow[]): Map<string, Minor> {
  const out = new Map<string, Minor>();
  if (t.amount === 0) return out;
  const others = rows.filter((r) => r.person_id);
  const ownerRows = rows.filter((r) => !r.person_id);
  const ownerPart = ownerRows.length ? ownerRows.reduce((a, r) => a + r.amount, 0) : (t.my_share ?? Math.max(0, t.amount - others.reduce((a, r) => a + r.amount, 0)));
  const parts = [...others.map((r) => r.amount), ownerPart];
  const base = t.amount === t.amount_base ? parts : allocate(t.amount_base, parts);
  others.forEach((r, i) => out.set(r.person_id!, (out.get(r.person_id!) ?? 0) + base[i]));
  return out;
}

export function personBalances(txns: Iterable<Transaction>, shares: Iterable<Share>, settlements: Iterable<Settlement>): Map<string, Minor> {
  const out = new Map<string, Minor>();
  const add = (person: string, v: Minor) => out.set(person, (out.get(person) ?? 0) + v);

  const byTxn = new Map<string, Share[]>();
  for (const s of shares) {
    if (!live(s)) continue;
    const list = byTxn.get(s.transaction_id);
    if (list) list.push(s);
    else byTxn.set(s.transaction_id, [s]);
  }

  for (const t of txns) {
    if (!live(t) || t.kind !== 'expense') continue;
    if (t.paid_by_person_id) {
      add(t.paid_by_person_id, -myShareBase(t));
    } else {
      for (const [person, v] of baseSharesByPerson(t, byTxn.get(t.id) ?? [])) add(person, v);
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

// ─── one person's ledger ────────────────────────────────────────────────────

export type PersonEntryKind =
  /** I paid, they owe their share. */
  | 'they-owe'
  /** They paid, I owe my share. */
  | 'i-owe'
  /** They paid me back (or paid down what they owe). */
  | 'received'
  /** I paid them back. */
  | 'paid'
  /** I lent them money. */
  | 'lent'
  /** They lent me money. */
  | 'borrowed';

export interface PersonEntry {
  /** Transaction or settlement id. */
  id: string;
  source: 'transaction' | 'settlement';
  kind: PersonEntryKind;
  /** ISO instant. */
  at: string;
  /** Signed, base currency: positive = they owe me more, negative = I owe them more. */
  amount: Minor;
  /** Payee or note for an expense; the note for a settlement. */
  label: string | null;
  group_id: string | null;
  due_on: string | null;
  /** What the balance was right after this entry (oldest to newest running total). */
  after: Minor;
}

type LedgerTxn = Pick<Transaction, 'id' | 'kind' | 'amount' | 'amount_base' | 'my_share' | 'paid_by_person_id' | 'occurred_at' | 'payee' | 'note' | 'group_id' | 'deleted_at'>;
type LedgerShare = Pick<Share, 'transaction_id' | 'person_id' | 'amount' | 'deleted_at'>;
type LedgerSettlement = Pick<Settlement, 'id' | 'kind' | 'from_person_id' | 'to_person_id' | 'amount' | 'occurred_at' | 'note' | 'group_id' | 'due_on' | 'deleted_at'>;

/**
 * Every entry that moves one person's balance, newest first, each with the running balance after
 * it. The entries sum to what `personBalances` gives for the same person.
 */
export function personLedger(personId: string, txns: Iterable<LedgerTxn>, shares: Iterable<LedgerShare>, settlements: Iterable<LedgerSettlement>): PersonEntry[] {
  // Every live share of a transaction: a person's base part depends on the others' (see baseSharesByPerson).
  const sharesByTxn = new Map<string, LedgerShare[]>();
  for (const s of shares) {
    if (s.deleted_at) continue;
    const list = sharesByTxn.get(s.transaction_id);
    if (list) list.push(s);
    else sharesByTxn.set(s.transaction_id, [s]);
  }

  const out: Array<Omit<PersonEntry, 'after'>> = [];
  for (const t of txns) {
    if (t.deleted_at || t.kind !== 'expense') continue;
    const label = t.payee || t.note || null;
    if (t.paid_by_person_id) {
      if (t.paid_by_person_id !== personId) continue;
      const mine = myShareBase(t as Transaction);
      if (mine > 0) out.push({ id: t.id, source: 'transaction', kind: 'i-owe', at: t.occurred_at, amount: -mine, label, group_id: t.group_id, due_on: null });
    } else {
      const rows = sharesByTxn.get(t.id);
      if (!rows?.some((r) => r.person_id === personId)) continue;
      const amount = baseSharesByPerson(t, rows).get(personId) ?? 0;
      if (amount > 0) out.push({ id: t.id, source: 'transaction', kind: 'they-owe', at: t.occurred_at, amount, label, group_id: t.group_id, due_on: null });
    }
  }
  for (const s of settlements) {
    if (s.deleted_at) continue;
    const toThem = s.from_person_id === null && s.to_person_id === personId;
    const fromThem = s.to_person_id === null && s.from_person_id === personId;
    if (!toThem && !fromThem) continue;
    const kind: PersonEntryKind = toThem ? (s.kind === 'lend' ? 'lent' : 'paid') : s.kind === 'borrow' ? 'borrowed' : 'received';
    out.push({ id: s.id, source: 'settlement', kind, at: s.occurred_at, amount: toThem ? s.amount : -s.amount, label: s.note, group_id: s.group_id, due_on: s.due_on });
  }

  out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
  let running = 0;
  const withBalance = out.map((e): PersonEntry => ({ ...e, after: (running += e.amount) }));
  return withBalance.reverse();
}

export interface OpenItem {
  entry: PersonEntry;
  /** How much of this entry is still part of the balance (all of it, or the last one's remainder). */
  open: Minor;
}

/**
 * The entries that make up the balance right now: walking back from the newest, take those that
 * point the same way as the balance until they add up to it (the oldest taken may be partly
 * covered). Payments made since then have already been netted off. Empty when settled.
 */
export function openItems(entries: PersonEntry[], balance: Minor): OpenItem[] {
  if (balance === 0) return [];
  const sign = balance > 0 ? 1 : -1;
  let left = Math.abs(balance);
  const items: OpenItem[] = [];
  for (const e of entries) {
    // Only expenses and loans can be "open"; payments are what closed the older ones.
    if (e.source === 'settlement' && e.kind !== 'lent' && e.kind !== 'borrowed') continue;
    if (Math.sign(e.amount) !== sign) continue;
    const open = Math.min(left, Math.abs(e.amount));
    items.push({ entry: e, open });
    left -= open;
    if (left === 0) break;
  }
  return items;
}

// ─── finding people ─────────────────────────────────────────────────────────

/** "@rah" → "rah"; null when the text isn't a mention. A bare "@" is an empty mention. */
export function parseMention(text: string): string | null {
  const m = /^\s*@(\S*)\s*$/.exec(text);
  return m ? m[1] : null;
}

/**
 * People matching a typed name, best first: name starts with it, then a word in the name does, then
 * the name contains it. Case- and accent-insensitive; an empty query returns everyone in the order given.
 */
export function matchPeople<T extends { name: string }>(people: T[], query: string): T[] {
  const q = payeeKey(query);
  if (!q) return [...people];
  const rank = (p: T): number => {
    const name = payeeKey(p.name);
    if (name.startsWith(q)) return 0;
    if (name.split(' ').some((w) => w.startsWith(q))) return 1;
    return looseIncludes(p.name, query.trim()) ? 2 : 3;
  };
  return people
    .map((p, i) => ({ p, i, r: rank(p) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.p);
}

/** Transactions a person is part of: they paid, or they hold a share. For "@name" search and filters. */
export function txnIdsInvolving(personId: string, txns: Iterable<Pick<Transaction, 'id' | 'paid_by_person_id' | 'deleted_at'>>, shares: Iterable<Pick<Share, 'transaction_id' | 'person_id' | 'deleted_at'>>): Set<string> {
  const ids = new Set<string>();
  for (const s of shares) if (!s.deleted_at && s.person_id === personId) ids.add(s.transaction_id);
  for (const t of txns) if (!t.deleted_at && t.paid_by_person_id === personId) ids.add(t.id);
  return ids;
}
