import { describe, expect, it } from 'vitest';
import { ME, draftFromSaved, draftShares, equalDraft, linesDiff, linesProblem, myShareOf, percentLeft, shareRows, splitAmount, splitMeta, type SplitDraft } from '@core/splits.ts';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const A = 'asha';
const B = 'rahul';

describe('splitAmount', () => {
  it('equal: ₹900 for three is ₹300 each', () => {
    expect(splitAmount({ method: 'equal', total: 90000, people: [ME, A, B] })).toEqual({ shares: [30000, 30000, 30000], diff: 0, problem: null });
  });

  it('equal: leftover paise go out one each, in the order given, and always add up', () => {
    const r = splitAmount({ method: 'equal', total: 100001, people: [ME, A, B] });
    expect(r.shares).toEqual([33334, 33334, 33333]);
    expect(splitAmount({ method: 'equal', total: 100001, people: [A, B, ME] }).shares).toEqual([33334, 33334, 33333]);
    for (const total of [1, 2, 7, 99, 100, 100001, 123457]) {
      for (const n of [1, 2, 3, 4, 7]) {
        const people = Array.from({ length: n }, (_, i) => `p${i}`);
        const shares = splitAmount({ method: 'equal', total, people }).shares;
        expect(sum(shares)).toBe(total);
        expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('1 paisa between three: the first person gets it, nobody gets a negative', () => {
    expect(splitAmount({ method: 'equal', total: 1, people: [ME, A, B] }).shares).toEqual([1, 0, 0]);
  });

  it('exact: accepts amounts that add up, reports the gap when they do not', () => {
    const ok = splitAmount({ method: 'exact', total: 90000, people: [ME, A], values: { [ME]: 50000, [A]: 40000 } });
    expect(ok).toEqual({ shares: [50000, 40000], diff: 0, problem: null });
    const short = splitAmount({ method: 'exact', total: 90000, people: [ME, A], values: { [ME]: 50000, [A]: 30000 } });
    expect(short).toMatchObject({ shares: [50000, 30000], diff: 10000, problem: 'exact-mismatch' });
    const over = splitAmount({ method: 'exact', total: 90000, people: [ME, A], values: { [ME]: 60000, [A]: 40000 } });
    expect(over).toMatchObject({ diff: -10000, problem: 'exact-mismatch' });
  });

  it('exact: a missing value counts as zero and a fractional or negative one is cleaned up', () => {
    const r = splitAmount({ method: 'exact', total: 1000, people: [ME, A], values: { [ME]: 1000.4, [A]: -50 } });
    expect(r.shares).toEqual([1000, 0]);
    expect(r.problem).toBeNull();
  });

  it('percent: shares follow the percentages; leftover paise are spread; must reach 100%', () => {
    const r = splitAmount({ method: 'percent', total: 100001, people: [ME, A, B], values: { [ME]: 5000, [A]: 3000, [B]: 2000 } });
    expect(sum(r.shares)).toBe(100001);
    expect(r.shares).toEqual([50001, 30000, 20000]);
    expect(r.problem).toBeNull();
    const third = splitAmount({ method: 'percent', total: 100000, people: [ME, A, B], values: { [ME]: 3333, [A]: 3333, [B]: 3334 } });
    expect(third.shares).toEqual([33330, 33330, 33340]);
    expect(sum(third.shares)).toBe(100000);
  });

  it('percent: under or over 100% blocks, but still previews', () => {
    const under = splitAmount({ method: 'percent', total: 10000, people: [ME, A], values: { [ME]: 5000, [A]: 2500 } });
    expect(under.problem).toBe('percent-mismatch');
    expect(sum(under.shares)).toBe(10000);
    expect(percentLeft([ME, A], { [ME]: 5000, [A]: 2500 })).toBe(2500);
    expect(percentLeft([ME, A], { [ME]: 6000, [A]: 5000 })).toBe(-1000);
    expect(splitAmount({ method: 'percent', total: 10000, people: [ME, A], values: {} }).problem).toBe('no-weights');
  });

  it('shares: 2 : 1 : 1 weights, decimals allowed, zero weight pays nothing', () => {
    expect(splitAmount({ method: 'shares', total: 80000, people: [ME, A, B], values: { [ME]: 2, [A]: 1, [B]: 1 } }).shares).toEqual([40000, 20000, 20000]);
    expect(splitAmount({ method: 'shares', total: 30000, people: [ME, A], values: { [ME]: 1.5, [A]: 0.5 } }).shares).toEqual([22500, 7500]);
    expect(splitAmount({ method: 'shares', total: 30000, people: [ME, A], values: { [ME]: 1, [A]: 0 } }).shares).toEqual([30000, 0]);
    expect(splitAmount({ method: 'shares', total: 30000, people: [ME, A], values: { [ME]: 0, [A]: 0 } }).problem).toBe('no-weights');
  });

  it('items: each person pays for their items, tax and tip are shared in proportion', () => {
    const items = [
      { id: '1', name: 'Pizza', amount: 40000, people: [ME, A] },
      { id: '2', name: 'Pasta', amount: 30000, people: [B] },
      { id: '3', name: 'Cola', amount: 10000, people: [ME, A, B] },
    ];
    // Items come to 800; the bill is 880, so 80 of tax and service.
    const r = splitAmount({ method: 'items', total: 88000, people: [ME, A, B], items });
    // Subtotals: me 200+33.33, asha the same, rahul 300+33.34 → 233.34 / 233.33 / 333.33 before tax.
    expect(sum(r.shares)).toBe(88000);
    expect(r.problem).toBeNull();
    const plain = splitAmount({ method: 'items', total: 80000, people: [ME, A, B], items });
    expect(plain.shares).toEqual([23334, 23333, 33333]);
    expect(sum(plain.shares)).toBe(80000);
    // Tax of 8000 is shared 23334 : 23333 : 33333.
    expect(r.shares[2] - plain.shares[2]).toBeGreaterThan(r.shares[0] - plain.shares[0]);
  });

  it('items: problems are named', () => {
    const people = [ME, A];
    expect(splitAmount({ method: 'items', total: 1000, people, items: [] }).problem).toBe('no-items');
    expect(splitAmount({ method: 'items', total: 1000, people, items: [{ id: '1', name: 'x', amount: 2000, people: [ME] }] }).problem).toBe('items-over');
    expect(splitAmount({ method: 'items', total: 1000, people, items: [{ id: '1', name: 'x', amount: 500, people: [] }] }).problem).toBe('item-unshared');
    expect(splitAmount({ method: 'items', total: 1000, people, items: [{ id: '1', name: 'x', amount: 500, people: ['ghost'] }] }).problem).toBe('item-unshared');
  });

  it('refuses nobody, duplicates and a missing total', () => {
    expect(splitAmount({ method: 'equal', total: 1000, people: [] }).problem).toBe('no-people');
    expect(splitAmount({ method: 'equal', total: 1000, people: [ME, ME] }).problem).toBe('duplicate');
    expect(splitAmount({ method: 'equal', total: 0, people: [ME, A] }).problem).toBe('no-total');
  });
});

describe('drafts', () => {
  const draft: SplitDraft = { ...equalDraft([A, B]), values: {} };

  it('equalDraft puts the owner first', () => {
    expect(draft.people).toEqual([ME, A, B]);
    expect(equalDraft([ME, A]).people).toEqual([ME, A]);
  });

  it('my share and the rows: the owner is person_id null, zero shares are left out', () => {
    expect(myShareOf(draft, 90000)).toBe(30000);
    expect(shareRows(draft, 90000)).toEqual([
      { person_id: null, amount: 30000 },
      { person_id: A, amount: 30000 },
      { person_id: B, amount: 30000 },
    ]);
    const treat: SplitDraft = { ...draft, method: 'exact', values: { [ME]: 0, [A]: 45000, [B]: 45000 } };
    expect(myShareOf(treat, 90000)).toBe(0);
    expect(shareRows(treat, 90000).map((r) => r.person_id)).toEqual([A, B]);
    expect(myShareOf({ ...draft, people: [A, B] }, 90000)).toBe(0);
  });

  it('reopens a saved split the way it was entered, and works the method out when it was not', () => {
    const exact: SplitDraft = { ...draft, method: 'exact', values: { [ME]: 50000, [A]: 25000, [B]: 15000 } };
    const rows = shareRows(exact, 90000);
    const meta = { split: splitMeta(exact) };
    const back = draftFromSaved({ amount: 90000, my_share: 50000, paid_by_person_id: null, group_id: null, meta }, rows);
    expect(back).toMatchObject({ method: 'exact', paidBy: ME, people: [ME, A, B], values: exact.values });

    // No meta: an even split comes back as Equal, anything else as Exact.
    expect(draftFromSaved({ amount: 90000, my_share: 30000, paid_by_person_id: A, group_id: 'g', meta: {} }, shareRows(draft, 90000))).toMatchObject({ method: 'equal', paidBy: A, group_id: 'g' });
    expect(draftFromSaved({ amount: 90000, my_share: 50000, paid_by_person_id: null, group_id: null, meta: {} }, rows)).toMatchObject({ method: 'exact', values: exact.values });

    // Meta that no longer matches the shares on file is ignored.
    const stale = draftFromSaved({ amount: 90000, my_share: 50000, paid_by_person_id: null, group_id: null, meta }, [{ person_id: null, amount: 60000 }, { person_id: A, amount: 30000 }]);
    expect(stale).toMatchObject({ method: 'exact', people: [ME, A] });
    expect(draftFromSaved({ amount: 100, my_share: null, paid_by_person_id: null, group_id: null, meta: {} }, [])).toBeNull();
  });

  it('draftShares lines each share up with its person', () => {
    expect(draftShares(draft, 100000).entries.map((e) => e.who)).toEqual([ME, A, B]);
  });
});

describe('lines', () => {
  const l = (category_id: string | null, amount: number) => ({ category_id, amount, note: '' });
  it('adds up, or says how far off', () => {
    expect(linesDiff([l('a', 600), l('b', 400)], 1000)).toBe(0);
    expect(linesDiff([l('a', 600), l('b', 300)], 1000)).toBe(100);
    expect(linesProblem([l('a', 600), l('b', 400)], 1000)).toBeNull();
    expect(linesProblem([l('a', 600)], 600)).toBe('too-few');
    expect(linesProblem([l('a', 600), l('b', 300)], 1000)).toBe('mismatch');
    expect(linesProblem([l('a', 600), l(null, 400)], 1000)).toBe('no-category');
    expect(linesProblem([l('a', 1000), l('b', 0)], 1000)).toBe('zero');
  });
});

describe('splitAmount with an unusable total', () => {
  it('flags NaN and Infinity instead of returning silent zero shares', () => {
    for (const total of [NaN, Infinity, -Infinity, 0, -500]) {
      for (const method of ['equal', 'shares', 'percent', 'exact'] as const) {
        const r = splitAmount({ method, total, people: [ME, A], values: { [ME]: 5000, [A]: 5000 } });
        expect(r.problem, `${method} ${total}`).toBe('no-total');
        expect(r.shares).toEqual([0, 0]);
      }
    }
  });
});
