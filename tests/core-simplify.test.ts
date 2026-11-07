import { describe, expect, it } from 'vitest';
import { EXACT_LIMIT, GROUP_ME, groupNets, simplifyDebts, type Transfer } from '@core/simplify.ts';

// A small seeded generator so "random" nets are the same on every run.
function prng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random nets that add up to zero: n-1 random values and the last takes the rest. */
function randomNets(rand: () => number, n: number, zeroSumClubs = 0): Map<string, number> {
  const nets = new Map<string, number>();
  const ids = Array.from({ length: n }, (_, i) => `p${String(i).padStart(2, '0')}`);
  let rest = 0;
  ids.slice(0, -1).forEach((id) => {
    const v = Math.round((rand() - 0.5) * 20000);
    nets.set(id, v);
    rest += v;
  });
  nets.set(ids[n - 1], -rest);
  // Force some independent clubs by cancelling a pair out exactly.
  for (let k = 0; k < zeroSumClubs && k * 2 + 1 < n - 1; k++) {
    const a = ids[k * 2];
    const b = ids[k * 2 + 1];
    const total = nets.get(a)! + nets.get(b)!;
    nets.set(a, nets.get(a)! - total);
    nets.set(ids[n - 1], nets.get(ids[n - 1])! + total);
  }
  return nets;
}

/** The classic backtracking answer: the smallest number of payments, by trying every pairing. Slow, so only for small n. */
function oracle(values: number[]): number {
  const v = values.filter((x) => x !== 0);
  const go = (i: number): number => {
    while (i < v.length && v[i] === 0) i++;
    if (i === v.length) return 0;
    let best = Infinity;
    for (let j = i + 1; j < v.length; j++) {
      if (v[i] * v[j] < 0) {
        v[j] += v[i];
        best = Math.min(best, 1 + go(i + 1));
        v[j] -= v[i];
      }
    }
    return best;
  };
  return go(0);
}

function settled(nets: Map<string, number>, plan: Transfer[]) {
  const left = new Map(nets);
  for (const t of plan) {
    left.set(t.from, (left.get(t.from) ?? 0) + t.amount);
    left.set(t.to, (left.get(t.to) ?? 0) - t.amount);
  }
  return [...left.values()].every((v) => v === 0);
}

describe('simplifyDebts', () => {
  it('one debtor, one creditor: a single payment', () => {
    expect(simplifyDebts({ me: 50000, asha: -50000 })).toEqual([{ from: 'asha', to: 'me', amount: 50000 }]);
  });

  it('a chain collapses: A owes B, B owes C becomes A pays C', () => {
    expect(simplifyDebts({ a: -100, b: 0, c: 100 })).toEqual([{ from: 'a', to: 'c', amount: 100 }]);
  });

  it('two separate clubs settle separately', () => {
    const plan = simplifyDebts({ a: -100, b: 100, c: -250, d: 250 });
    expect(plan).toHaveLength(2);
    expect(plan).toContainEqual({ from: 'c', to: 'd', amount: 250 });
    expect(plan).toContainEqual({ from: 'a', to: 'b', amount: 100 });
  });

  it('is the fewest payments: matches a brute-force search on random nets', () => {
    const rand = prng(7);
    for (let round = 0; round < 120; round++) {
      const n = 2 + Math.floor(rand() * 7); // 2 to 8 people
      const nets = randomNets(rand, n, Math.floor(rand() * 3));
      const plan = simplifyDebts(nets);
      expect(settled(nets, plan)).toBe(true);
      expect(plan.length).toBe(oracle([...nets.values()]));
      for (const t of plan) {
        expect(t.amount).toBeGreaterThan(0);
        expect(t.from).not.toBe(t.to);
      }
    }
  });

  it('never needs more than people − 1 payments, even beyond the exact limit', () => {
    const rand = prng(99);
    const n = EXACT_LIMIT + 6;
    const nets = randomNets(rand, n);
    const plan = simplifyDebts(nets);
    expect(settled(nets, plan)).toBe(true);
    expect(plan.length).toBeLessThanOrEqual(n - 1);
  });

  it('gives the same plan however the input is ordered', () => {
    const rand = prng(3);
    const nets = randomNets(rand, 7);
    const entries = [...nets.entries()];
    const shuffled = new Map([...entries].reverse());
    expect(simplifyDebts(shuffled)).toEqual(simplifyDebts(nets));
    // And ties (equal amounts) resolve by id, not by chance.
    expect(simplifyDebts({ z: -100, y: -100, a: 100, b: 100 })).toEqual(simplifyDebts({ b: 100, a: 100, y: -100, z: -100 }));
  });

  it('ignores people who are square and a rounding crumb that has no counterpart', () => {
    expect(simplifyDebts({ a: 0, b: 0 })).toEqual([]);
    expect(simplifyDebts(new Map())).toEqual([]);
    const crumb = simplifyDebts({ a: -100, b: 99 });
    expect(crumb).toEqual([{ from: 'a', to: 'b', amount: 99 }]);
  });

  it('handles amounts beyond 32 bits', () => {
    const big = 3_000_000_000; // ₹3 crore in paise
    expect(simplifyDebts({ a: -big, b: big / 2, c: big / 2 })).toHaveLength(2);
  });
});

// ─── the Goa trip ───────────────────────────────────────────────────────────

const t = (id: string, amount: number, paid_by_person_id: string | null, my_share: number | null) => ({
  id, kind: 'expense' as const, amount, amount_base: amount, my_share, paid_by_person_id, group_id: 'goa', deleted_at: null,
});
const sh = (transaction_id: string, person_id: string | null, amount: number) => ({ transaction_id, person_id, amount, deleted_at: null });

describe('groupNets', () => {
  // Six expenses, mixed payers, one skipped by Meera (like the fixture's Goa trip).
  const txns = [
    t('stay', 960000, null, 192000),
    t('taxi', 180000, null, 36000),
    t('scooter', 300000, 'rahul', 60000),
    t('dinner', 425000, 'asha', 85000),
    t('sports', 550000, 'kabir', 137500),
    t('brunch', 142000, null, 28400),
  ];
  const everyone = ['rahul', 'asha', 'kabir', 'meera'];
  const split = (id: string, amount: number, among: Array<string | null>) =>
    among.map((p, i) => sh(id, p, Math.floor(amount / among.length) + (i < amount % among.length ? 1 : 0)));
  const shares = [
    ...split('stay', 960000, [null, ...everyone]),
    ...split('taxi', 180000, [null, ...everyone]),
    ...split('scooter', 300000, [null, ...everyone]),
    ...split('dinner', 425000, [null, ...everyone]),
    ...split('sports', 550000, [null, 'rahul', 'asha', 'kabir']),
    ...split('brunch', 142000, [null, ...everyone]),
  ];

  it('nets add up to zero and the plan settles everyone to zero', () => {
    const nets = groupNets('goa', txns, shares, []);
    expect([...nets.values()].reduce((a, b) => a + b, 0)).toBe(0);
    const plan = simplifyDebts(nets);
    expect(plan.length).toBeLessThanOrEqual(4); // five people: at most four payments
    expect(settled(nets, plan)).toBe(true);
  });

  it('recording each transfer as a group settlement takes every net to zero', () => {
    const nets = groupNets('goa', txns, shares, []);
    const recorded = simplifyDebts(nets).map((p) => ({
      from_person_id: p.from === GROUP_ME ? null : p.from,
      to_person_id: p.to === GROUP_ME ? null : p.to,
      amount: p.amount,
      group_id: 'goa',
      deleted_at: null,
    }));
    const after = groupNets('goa', txns, shares, recorded);
    expect([...after.values()].every((v) => v === 0)).toBe(true);
    expect(simplifyDebts(after)).toEqual([]);
  });

  it('paying for others lifts your net by the others\' shares', () => {
    const nets = groupNets('goa', [t('x', 90000, null, 30000)], [sh('x', null, 30000), sh('x', 'a', 30000), sh('x', 'b', 30000)], []);
    expect(nets.get(GROUP_ME)).toBe(60000);
    expect(nets.get('a')).toBe(-30000);
    expect(nets.get('b')).toBe(-30000);
  });

  it('a friend paying lowers yours by your share only', () => {
    const nets = groupNets('goa', [t('x', 90000, 'a', 30000)], [sh('x', null, 30000), sh('x', 'a', 30000), sh('x', 'b', 30000)], []);
    expect(nets.get(GROUP_ME)).toBe(-30000);
    expect(nets.get('a')).toBe(60000);
    expect(nets.get('b')).toBe(-30000);
  });

  it('ignores other groups, deleted rows and expenses with no shares; the owner part can come from my_share', () => {
    const nets = groupNets(
      'goa',
      [{ ...t('x', 9000, null, 3000), group_id: 'other' }, { ...t('y', 9000, null, 3000), deleted_at: 'z' }, t('z', 9000, null, 3000), t('w', 6000, null, 2000)],
      [sh('z', 'a', 3000), sh('z', 'b', 3000)],
      [],
    );
    expect(nets.get('a')).toBe(-3000);
    expect(nets.get('b')).toBe(-3000);
    expect(nets.get(GROUP_ME)).toBe(6000);
  });
});
