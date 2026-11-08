import { describe, expect, it } from 'vitest';
import type { Settlement, Share, Transaction } from '@core/types.ts';
import { groupNets } from '@core/simplify.ts';
import { matchPeople, openItems, owedTotals, parseMention, personBalances, personLedger, txnIdsInvolving } from '@core/people.ts';

let n = 0;
const id = () => `id-${++n}`;

function txn(over: Partial<Transaction>): Transaction {
  const amount = over.amount ?? 90000;
  return {
    id: id(), user_id: 'u', deleted_at: null, kind: 'expense', amount, currency: 'INR', fx_rate: 1, amount_base: amount,
    account_id: null, to_account_id: null, to_amount: null, category_id: 'food', payee_id: null, payee: null, mode_id: null,
    occurred_at: '2026-11-03T06:00:00Z', note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
    recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
    dedupe_key: null, meta: {}, ...over,
  };
}
const share = (t: Transaction, person_id: string | null, amount: number): Share => ({ id: id(), user_id: 'u', deleted_at: null, transaction_id: t.id, person_id, amount });
const settle = (from: string | null, to: string | null, amount: number, kind: Settlement['kind'] = 'settle'): Settlement => ({
  id: id(), user_id: 'u', deleted_at: null, kind, from_person_id: from, to_person_id: to, amount, currency: 'INR', account_id: null,
  mode_id: null, group_id: null, occurred_at: '2026-11-03T06:00:00Z', due_on: null, note: null,
});

describe('person balances', () => {
  it('splits I paid are owed to me; splits a friend paid I owe', () => {
    const dinner = txn({ amount: 90000, my_share: 30000 });
    const cab = txn({ amount: 60000, my_share: 20000, paid_by_person_id: 'asha' });
    const shares = [share(dinner, null, 30000), share(dinner, 'rahul', 30000), share(dinner, 'asha', 30000), share(cab, 'rahul', 20000)];
    const b = personBalances([dinner, cab], shares, []);
    expect(b.get('rahul')).toBe(30000); // the cab share is between Rahul and Asha
    expect(b.get('asha')).toBe(30000 - 20000);
    expect(owedTotals(b)).toEqual({ owedToMe: 40000, iOwe: 0 });
  });

  it('settlements and IOUs move by direction', () => {
    const b = personBalances([], [], [settle('rahul', null, 30000), settle(null, 'dev', 5000, 'lend'), settle('meera', null, 2000, 'borrow'), settle('rahul', 'asha', 999)]);
    expect(b.get('rahul')).toBe(-30000);
    expect(b.get('dev')).toBe(5000);
    expect(b.get('meera')).toBe(-2000);
    expect(b.has('asha')).toBe(false);
  });

  it('ignores deleted rows and converts foreign shares at the transaction rate', () => {
    const t = txn({ currency: 'USD', amount: 3000, fx_rate: 83, amount_base: 249000 });
    const gone = txn({ deleted_at: '2026-11-03T07:00:00Z' });
    const b = personBalances([t, gone], [share(t, 'kabir', 1000), share(gone, 'kabir', 30000)], []);
    expect(b.get('kabir')).toBe(83000);
  });
});

describe('settlements in both directions', () => {
  it('paying someone back and being paid back cancel; lending then being repaid ends at zero', () => {
    const dinner = txn({ amount: 90000, my_share: 30000 });
    const owed = personBalances([dinner], [share(dinner, null, 30000), share(dinner, 'rahul', 30000)], []);
    expect(owed.get('rahul')).toBe(30000);
    const repaid = personBalances([dinner], [share(dinner, null, 30000), share(dinner, 'rahul', 30000)], [settle('rahul', null, 30000)]);
    expect(repaid.get('rahul')).toBe(0);
    const lent = personBalances([], [], [settle(null, 'kabir', 30000, 'lend'), settle('kabir', null, 30000)]);
    expect(lent.get('kabir')).toBe(0);
  });

  it('I owe a friend who paid; paying them back clears it', () => {
    const cab = txn({ amount: 60000, my_share: 20000, paid_by_person_id: 'asha' });
    expect(personBalances([cab], [], []).get('asha')).toBe(-20000);
    expect(personBalances([cab], [], [settle(null, 'asha', 20000)]).get('asha')).toBe(0);
  });

  it('a group settle-up between two other people never touches my balances', () => {
    const b = personBalances([], [], [{ ...settle('rahul', 'asha', 50000), group_id: 'goa' }]);
    expect(b.size).toBe(0);
  });
});

describe('person ledger', () => {
  const dinner = txn({ amount: 90000, my_share: 30000, payee: 'Dinner', occurred_at: '2026-11-01T14:00:00Z' });
  const cab = txn({ amount: 60000, my_share: 20000, paid_by_person_id: 'rahul', payee: 'Cab', occurred_at: '2026-11-02T14:00:00Z' });
  const movie = txn({ amount: 84000, my_share: 28000, note: 'Movie', occurred_at: '2026-11-03T14:00:00Z' });
  const shares = [share(dinner, null, 30000), share(dinner, 'rahul', 30000), share(movie, null, 28000), share(movie, 'rahul', 28000)];
  const paid = { ...settle('rahul', null, 25000), occurred_at: '2026-11-04T10:00:00Z' };
  const lent = { ...settle(null, 'rahul', 10000, 'lend'), occurred_at: '2026-11-05T10:00:00Z', due_on: '2026-11-20' };

  it('lists entries newest first with the running balance, ending at personBalances', () => {
    const entries = personLedger('rahul', [dinner, cab, movie], shares, [paid, lent]);
    expect(entries.map((e) => e.kind)).toEqual(['lent', 'received', 'they-owe', 'i-owe', 'they-owe']);
    expect(entries.map((e) => e.amount)).toEqual([10000, -25000, 28000, -20000, 30000]);
    expect(entries.map((e) => e.after)).toEqual([23000, 13000, 38000, 10000, 30000]);
    expect(entries[0].after).toBe(personBalances([dinner, cab, movie], shares, [paid, lent]).get('rahul'));
    expect(entries[0].due_on).toBe('2026-11-20');
    expect(entries[2].label).toBe('Movie');
  });

  it('skips deleted rows and other people', () => {
    const gone = { ...dinner, deleted_at: 'x' };
    expect(personLedger('rahul', [gone], shares, [])).toEqual([]);
    expect(personLedger('asha', [dinner, cab, movie], shares, [paid, lent])).toEqual([]);
  });

  it('open items: the newest entries that add up to the balance, the oldest taken may be partial', () => {
    const entries = personLedger('rahul', [dinner, cab, movie], shares, [paid, lent]);
    // Balance 23000: the loan (10000) and the movie (28000, of which 13000 still counts).
    const items = openItems(entries, 23000);
    expect(items.map((i) => [i.entry.kind, i.open])).toEqual([['lent', 10000], ['they-owe', 13000]]);
    expect(items.reduce((a, i) => a + i.open, 0)).toBe(23000);
    expect(openItems(entries, 0)).toEqual([]);
  });

  it('open items when I owe them: only the entries that point my way', () => {
    const entries = personLedger('rahul', [cab], [], []);
    expect(openItems(entries, -20000).map((i) => i.open)).toEqual([20000]);
  });
});

describe('finding people', () => {
  const people = [{ name: 'Rahul Kumar' }, { name: 'Asha' }, { name: 'Meera Rahman' }, { name: 'Kabir' }];
  it('reads a mention', () => {
    expect(parseMention('@rah')).toBe('rah');
    expect(parseMention('  @ ')).toBe('');
    expect(parseMention('@')).toBe('');
    expect(parseMention('swiggy @rahul')).toBeNull();
    expect(parseMention('rahul')).toBeNull();
  });

  it('ranks names that start with the text, then a word that does, then a match inside', () => {
    expect(matchPeople(people, 'rah').map((p) => p.name)).toEqual(['Rahul Kumar', 'Meera Rahman']);
    expect(matchPeople(people, 'man').map((p) => p.name)).toEqual(['Meera Rahman']);
    expect(matchPeople(people, 'ASHA').map((p) => p.name)).toEqual(['Asha']);
    expect(matchPeople(people, 'zz')).toEqual([]);
    expect(matchPeople(people, '').map((p) => p.name)).toEqual(people.map((p) => p.name));
  });

  it('finds the transactions a person paid or holds a share of', () => {
    const a = txn({});
    const b = txn({ paid_by_person_id: 'rahul' });
    const c = txn({});
    const ids = txnIdsInvolving('rahul', [a, b, c], [share(a, 'rahul', 1), share(c, 'asha', 1), { ...share(c, 'rahul', 1), deleted_at: 'x' }]);
    expect([...ids].sort()).toEqual([a.id, b.id].sort());
  });
});

describe('foreign-currency shares add up to the converted total', () => {
  it('splits amount_base with allocate: no paisa created, and balances agree with groupNets', () => {
    // $10.00 split three ways, booked at 84101 paise: 28034 / 28034 / 28033, not 3 x rounded shares.
    const t = txn({ currency: 'USD', amount: 1000, fx_rate: 84.101, amount_base: 84101, my_share: 334, group_id: 'g1' });
    const shares = [share(t, null, 334), share(t, 'rahul', 333), share(t, 'asha', 333)];
    const b = personBalances([t], shares, []);
    const owed = (b.get('rahul') ?? 0) + (b.get('asha') ?? 0);
    const nets = groupNets('g1', [t], shares, []);
    // Each person's balance is exactly minus their group net ...
    expect(b.get('rahul')).toBe(-(nets.get('rahul') ?? 0));
    expect(b.get('asha')).toBe(-(nets.get('asha') ?? 0));
    // ... and what the others owe me is what the group owes me: nothing created or lost.
    expect(owed).toBe(nets.get('me'));
  });

  it('three equal $10 shares at 84101 paise never total more than the expense', () => {
    const t = txn({ currency: 'USD', amount: 3000, fx_rate: 28.0337, amount_base: 84101 });
    const shares = [share(t, 'a', 1000), share(t, 'b', 1000), share(t, 'c', 1000)];
    const b = personBalances([t], shares, []);
    const total = (b.get('a') ?? 0) + (b.get('b') ?? 0) + (b.get('c') ?? 0);
    // my_share is null -> the owner's part is whatever the others leave (0 here): the three share all of it.
    expect(total).toBe(84101);
    expect([b.get('a'), b.get('b'), b.get('c')]).toEqual([28034, 28034, 28033]);
  });

  it('the person ledger matches personBalances for the same foreign expense', () => {
    const t = txn({ currency: 'USD', amount: 3000, fx_rate: 28.0337, amount_base: 84101 });
    const shares = [share(t, 'a', 1000), share(t, 'b', 1000), share(t, 'c', 1000)];
    const b = personBalances([t], shares, []);
    for (const who of ['a', 'b', 'c']) {
      const ledger = personLedger(who, [t], shares, []);
      expect(ledger.reduce((x, e) => x + e.amount, 0)).toBe(b.get(who));
    }
  });
});
