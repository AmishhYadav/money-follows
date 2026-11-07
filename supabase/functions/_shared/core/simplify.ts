// Who pays whom to settle a group, with the fewest payments.
//
// Everyone has a net: positive = the group owes them, negative = they owe the group (the nets add
// up to zero). The fewest payments is (people with a non-zero net) minus (the most separate
// zero-sum clubs they can be split into), since each club of k people settles in k-1 payments.
// Finding that split is a subset problem, so up to EXACT_LIMIT people it is solved exactly; beyond
// that a greedy pass gives a good answer, not a proven minimum. Ties resolve by id, so the plan
// never reshuffles between renders.

import type { Minor, Settlement, Share, Transaction } from './types.ts';
import { allocate } from './money.ts';

export interface Transfer {
  /** The person who pays. */
  from: string;
  /** The person who receives. */
  to: string;
  amount: Minor;
}

/** Above this many people with a balance the plan is greedy rather than provably smallest. */
export const EXACT_LIMIT = 16;

type Net = [id: string, amount: Minor];

/** Pay the biggest debt to the biggest credit, again and again. Never more than (people − 1) payments. */
function greedy(nets: Net[]): Transfer[] {
  const owes = nets.filter(([, v]) => v < 0).map(([id, v]): Net => [id, -v]);
  const owed = nets.filter(([, v]) => v > 0).map(([id, v]): Net => [id, v]);
  const rank = (a: Net, b: Net) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const out: Transfer[] = [];
  for (;;) {
    owes.sort(rank);
    owed.sort(rank);
    if (!owes.length || !owed.length) break;
    const pay = Math.min(owes[0][1], owed[0][1]);
    out.push({ from: owes[0][0], to: owed[0][0], amount: pay });
    owes[0][1] -= pay;
    owed[0][1] -= pay;
    if (owes[0][1] === 0) owes.shift();
    if (owed[0][1] === 0) owed.shift();
  }
  return out;
}

/** Split people into the most zero-sum clubs, by dynamic programming over subsets. */
function bestClubs(nets: Net[]): Net[][] {
  const n = nets.length;
  const full = (1 << n) - 1;
  const sum = new Float64Array(1 << n); // paise on a big trip can pass 2^31
  for (let mask = 1; mask <= full; mask++) {
    const low = mask & -mask;
    sum[mask] = sum[mask ^ low] + nets[31 - Math.clz32(low)][1];
  }
  // clubs[mask]: the most zero-sum prefixes any ordering of `mask` can have; `last[mask]` is the member placed last.
  const clubs = new Int8Array(1 << n);
  const last = new Int8Array(1 << n);
  for (let mask = 1; mask <= full; mask++) {
    let best = -1;
    let who = 0;
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const c = clubs[mask ^ (1 << i)];
      if (c > best) {
        best = c;
        who = i;
      }
    }
    clubs[mask] = best + (sum[mask] === 0 ? 1 : 0);
    last[mask] = who;
  }
  // Walk back to an ordering, then cut it wherever the running sum is zero.
  const order: number[] = [];
  for (let mask = full; mask; mask ^= 1 << last[mask]) order.push(last[mask]);
  order.reverse();
  const groups: Net[][] = [];
  let current: Net[] = [];
  let running = 0;
  for (const i of order) {
    current.push(nets[i]);
    running += nets[i][1];
    if (running === 0) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current); // only when the nets don't add up to zero
  return groups;
}

/**
 * The fewest payments that bring every net to zero. Input: id → net (positive = is owed, negative
 * owes). Output transfers go from debtors to creditors. Nets that don't sum to zero (a rounding
 * crumb) leave the remainder unsettled rather than inventing a payer.
 */
export function simplifyDebts(balances: Map<string, Minor> | Record<string, Minor>): Transfer[] {
  const entries: Net[] = [...(balances instanceof Map ? balances.entries() : Object.entries(balances))]
    .filter(([, v]) => Number.isInteger(v) && v !== 0)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  // Two people whose nets cancel exactly settle with each other: always part of a smallest plan.
  const out: Transfer[] = [];
  const rest: Net[] = [];
  const open = new Map<number, Net[]>();
  for (const e of entries) {
    const mate = open.get(-e[1]);
    if (mate?.length) {
      const m = mate.shift()!;
      const [debtor, creditor] = e[1] < 0 ? [e, m] : [m, e];
      out.push({ from: debtor[0], to: creditor[0], amount: creditor[1] });
    } else {
      const list = open.get(e[1]) ?? [];
      list.push(e);
      open.set(e[1], list);
    }
  }
  for (const e of entries) if ([...open.values()].some((l) => l.includes(e))) rest.push(e);

  const clubs = rest.length <= EXACT_LIMIT ? bestClubs(rest) : [rest];
  for (const club of clubs) out.push(...greedy(club));
  return out.sort((a, b) => b.amount - a.amount || (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1));
}

// ─── a group's nets ─────────────────────────────────────────────────────────

/** The owner in a group's nets and plans (`ME` in splits.ts). */
export const GROUP_ME = 'me';

type GroupTxn = Pick<Transaction, 'id' | 'kind' | 'amount' | 'amount_base' | 'my_share' | 'paid_by_person_id' | 'group_id' | 'deleted_at'>;
type GroupShare = Pick<Share, 'transaction_id' | 'person_id' | 'amount' | 'deleted_at'>;
type GroupSettlement = Pick<Settlement, 'from_person_id' | 'to_person_id' | 'amount' | 'group_id' | 'deleted_at'>;

/**
 * Everyone's net inside one group, in the base currency: what they paid for the group, minus their
 * share of it, adjusted by settle-ups recorded against the group. Positive = the group owes them.
 * The owner is `GROUP_ME`. Expenses with no share rows are left out (nothing says who owes).
 */
export function groupNets(groupId: string, txns: Iterable<GroupTxn>, shares: Iterable<GroupShare>, settlements: Iterable<GroupSettlement>): Map<string, Minor> {
  const nets = new Map<string, Minor>();
  const add = (who: string, v: Minor) => nets.set(who, (nets.get(who) ?? 0) + v);

  const byTxn = new Map<string, GroupShare[]>();
  for (const s of shares) {
    if (s.deleted_at) continue;
    const list = byTxn.get(s.transaction_id);
    if (list) list.push(s);
    else byTxn.set(s.transaction_id, [s]);
  }

  for (const t of txns) {
    if (t.deleted_at || t.kind !== 'expense' || t.group_id !== groupId) continue;
    const rows = byTxn.get(t.id);
    if (!rows?.length) continue;
    // The owner's part may only be on my_share.
    const others = rows.filter((r) => r.person_id);
    const mine = rows.filter((r) => !r.person_id).reduce((a, r) => a + r.amount, 0);
    const ownerPart = rows.some((r) => !r.person_id) ? mine : (t.my_share ?? Math.max(0, t.amount - others.reduce((a, r) => a + r.amount, 0)));
    const parts = [...others.map((r) => r.amount), ownerPart];
    const base = t.amount === t.amount_base ? parts : allocate(t.amount_base, parts);
    add(t.paid_by_person_id ?? GROUP_ME, t.amount_base);
    others.forEach((r, i) => add(r.person_id!, -base[i]));
    add(GROUP_ME, -base[base.length - 1]);
  }

  for (const s of settlements) {
    if (s.deleted_at || s.group_id !== groupId) continue;
    add(s.from_person_id ?? GROUP_ME, s.amount);
    add(s.to_person_id ?? GROUP_ME, -s.amount);
  }
  return nets;
}
