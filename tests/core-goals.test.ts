import { describe, expect, it } from 'vitest';
import type { Goal, GoalMove } from '@core/types.ts';
import { periodOf } from '@core/dates.ts';
import {
  accountRoom,
  completionPatch,
  effectiveMoves,
  crossedMilestone,
  goalPlan,
  goalProgress,
  maxFromTransaction,
  milestones,
  movesByGoal,
  plannedForPeriod,
  shouldCelebrate,
} from '@core/goals.ts';

function goal(o: Partial<Goal> = {}): Goal {
  return {
    id: 'g1',
    user_id: 'u',
    deleted_at: null,
    name: 'Goa trip',
    emoji: null,
    color: 'mint',
    target: 1_000_000,
    currency: 'INR',
    target_date: null,
    account_id: null,
    starting_amount: 0,
    completed_at: null,
    celebrated_at: null,
    archived: false,
    position: 0,
    note: null,
    created_at: '2026-10-01T04:30:00.000Z',
    ...o,
  };
}

const move = (goal_id: string, amount: number, o: Partial<GoalMove> = {}): GoalMove => ({
  id: `${goal_id}:${amount}:${Math.random()}`,
  user_id: 'u',
  deleted_at: null,
  goal_id,
  amount,
  occurred_at: '2026-11-01T10:00:00.000Z',
  transaction_id: null,
  note: null,
  ...o,
});

describe('saved', () => {
  it('adds the starting amount and live moves, out-moves included', () => {
    const g = goal({ starting_amount: 100_000 });
    const p = goalProgress([g], [move('g1', 300_000), move('g1', -50_000), move('g1', 999_999, { deleted_at: 'x' })]).get('g1')!;
    expect(p).toMatchObject({ recorded: 350_000, saved: 350_000, left: 650_000, shortfall: 0, reached: false });
    expect(p.fraction).toBeCloseTo(0.35);
    expect(movesByGoal([move('a', 5), move('b', 7), move('a', 1)])).toEqual(new Map([['a', 6], ['b', 7]]));
  });

  it("never claims more than the linked account holds, sharing it in list order", () => {
    const a = goal({ id: 'a', account_id: 'savings', starting_amount: 600_000, position: 0 });
    const b = goal({ id: 'b', account_id: 'savings', starting_amount: 600_000, position: 1 });
    const c = goal({ id: 'c', account_id: null, starting_amount: 600_000, position: 2 });
    const p = goalProgress([b, a, c], [], new Map([['savings', 1_000_000]]));
    expect(p.get('a')).toMatchObject({ saved: 600_000, shortfall: 0 });
    expect(p.get('b')).toMatchObject({ saved: 400_000, shortfall: 200_000 });
    expect(p.get('c')).toMatchObject({ saved: 600_000, shortfall: 0 });
  });

  it('treats a negative balance as nothing in the account', () => {
    const p = goalProgress([goal({ account_id: 'card', starting_amount: 50_000 })], [], new Map([['card', -20_000]])).get('g1')!;
    expect(p.saved).toBe(0);
    expect(p.shortfall).toBe(50_000);
  });

  it('caps a contribution from a transaction at my share of it', () => {
    expect(maxFromTransaction({ amount: 90_000, my_share: 30_000 })).toBe(30_000);
    expect(maxFromTransaction({ amount: 90_000, my_share: null })).toBe(90_000);
  });

  it('reaches at exactly the target and never goes past 100%', () => {
    const p = goalProgress([goal({ starting_amount: 1_200_000 })], []).get('g1')!;
    expect(p.reached).toBe(true);
    expect(p.fraction).toBe(1);
    expect(p.left).toBe(0);
  });
});

describe('effective contributions', () => {
  const txns = new Map([
    ['t-live', { amount: 90_000, my_share: 30_000, deleted_at: null }],
    ['t-gone', { amount: 50_000, my_share: null, deleted_at: '2026-11-02T00:00:00Z' }],
  ]);

  it('drops moves whose transaction was deleted and caps the rest at the transaction', () => {
    const ms = effectiveMoves(
      [move('g1', 40_000, { transaction_id: 't-live' }), move('g1', 50_000, { transaction_id: 't-gone' }), move('g1', 7_000), move('g1', 1, { deleted_at: 'x' })],
      txns,
    );
    expect(ms.map((m) => m.amount)).toEqual([30_000, 7_000]);
  });

  it('keeps a move whose transaction has not synced yet, and caps withdrawals the same way', () => {
    const ms = effectiveMoves([move('g1', 12_000, { transaction_id: 't-unknown' }), move('g1', -80_000, { transaction_id: 't-live' })], txns);
    expect(ms.map((m) => m.amount)).toEqual([12_000, -30_000]);
  });

  it('converts the cap into the goal currency', () => {
    const ms = effectiveMoves([move('g1', 1_000_000, { transaction_id: 't-live' })], txns, (_g, _t, a) => a * 80);
    expect(ms[0].amount).toBe(1_000_000);
    expect(effectiveMoves([move('g1', 3_000_000, { transaction_id: 't-live' })], txns, (_g, _t, a) => a * 80)[0].amount).toBe(2_400_000);
  });
});

describe('accountRoom', () => {
  it('is the balance less what every goal on the account recorded, never negative', () => {
    const a = goal({ id: 'a', account_id: 'savings', starting_amount: 300_000 });
    const b = goal({ id: 'b', account_id: 'savings', starting_amount: 200_000, position: 1 });
    const c = goal({ id: 'c' });
    const balances = new Map([['savings', 1_000_000]]);
    const p = goalProgress([a, b, c], [move('a', 100_000)], balances);
    expect(accountRoom('a', p, balances)).toBe(400_000);
    expect(accountRoom('b', p, balances)).toBe(400_000);
    expect(accountRoom('c', p, balances)).toBeNull();
    expect(accountRoom('a', p, new Map([['savings', 200_000]]))).toBe(0);
    expect(accountRoom('missing', p, balances)).toBeNull();
  });
});

describe('goalPlan', () => {
  it('says how much a week and a month reaches it on time', () => {
    // ₹6,500 left, 70 days counting today: 10 weeks of ₹650.
    const p = goalPlan({ target: 1_000_000, saved: 350_000, targetDate: '2026-12-20', today: '2026-10-12' });
    expect(p.daysLeft).toBe(69);
    expect(p.perWeek).toBe(65_000);
    expect(p.perMonth).toBe(216_667); // 3 months, rounded up so following it gets there
    expect(p.left).toBe(650_000);
  });

  it('is on track at or above the straight line from the start, behind below it', () => {
    const base = { target: 1_000_000, targetDate: '2026-12-31', today: '2026-11-30', start: '2026-10-01' };
    // 60 of 91 days gone: expected ≈ ₹6,593
    expect(goalPlan({ ...base, saved: 700_000 }).status).toBe('onTrack');
    const behind = goalPlan({ ...base, saved: 400_000 });
    expect(behind.status).toBe('behind');
    expect(behind.expected).toBe(659_341);
    expect(behind.behindBy).toBe(259_341);
  });

  it('without a start date a dated goal is not called behind (no line to measure against)', () => {
    const p = goalPlan({ target: 1_000_000, saved: 0, targetDate: '2026-12-31', today: '2026-11-30' });
    expect(p.status).toBe('onTrack');
    expect(p.expected).toBeNull();
    expect(p.behindBy).toBe(0);
    expect(p.perWeek).toBeGreaterThan(0);
    // A start on or after the target date is no line either.
    expect(goalPlan({ target: 1_000_000, saved: 0, targetDate: '2026-12-31', today: '2026-11-30', start: '2026-12-31' }).status).toBe('onTrack');
  });

  it('counts the starting amount as already on the line', () => {
    const p = goalPlan({ target: 1_000_000, saved: 500_000, startSaved: 500_000, targetDate: '2026-12-31', today: '2026-10-01', start: '2026-10-01' });
    expect(p.status).toBe('onTrack');
    expect(p.expected).toBe(500_000);
  });

  it('handles reached, no date, the last day and a passed date', () => {
    expect(goalPlan({ target: 100, saved: 100, targetDate: null, today: '2026-11-07' }).status).toBe('reached');
    expect(goalPlan({ target: 100, saved: 10, targetDate: null, today: '2026-11-07' })).toMatchObject({ status: 'noDate', perWeek: 0 });
    expect(goalPlan({ target: 1_000, saved: 0, targetDate: '2026-11-07', today: '2026-11-07' })).toMatchObject({ daysLeft: 0, perWeek: 1_000, perMonth: 1_000 });
    expect(goalPlan({ target: 1_000, saved: 0, targetDate: '2026-11-06', today: '2026-11-07' })).toMatchObject({ status: 'overdue', behindBy: 1_000 });
  });
});

describe('milestones', () => {
  it('lists reached milestones and the highest one crossed', () => {
    expect(milestones(0.24)).toEqual([]);
    expect(milestones(0.5)).toEqual([25, 50]);
    expect(milestones(1)).toEqual([25, 50, 75, 100]);
    expect(crossedMilestone(0.2, 0.3)).toBe(25);
    expect(crossedMilestone(0.2, 0.8)).toBe(75);
    expect(crossedMilestone(0.5, 0.6)).toBeNull();
    expect(crossedMilestone(0.99, 1)).toBe(100);
    expect(crossedMilestone(1, 1)).toBeNull();
  });
});

describe('plannedForPeriod', () => {
  const nov = periodOf('2026-11-10', 1);

  it('spreads what is left evenly to the target date, from today to the period end', () => {
    // ₹3,000 left, 51 days to 30 Dec counting today; 21 of them in November (10–30).
    const g = goal({ target: 1_000_000, starting_amount: 700_000, target_date: '2026-12-30' });
    const p = goalProgress([g], []);
    expect(plannedForPeriod(p.values(), nov, '2026-11-10')).toBe(Math.ceil((300_000 * 21) / 51));
  });

  it('takes everything left when the target date is inside the period', () => {
    const g = goal({ target: 1_000_000, starting_amount: 700_000, target_date: '2026-11-20' });
    expect(plannedForPeriod(goalProgress([g], []).values(), nov, '2026-11-10')).toBe(300_000);
  });

  it('plans nothing for reached, undated, archived or past-date goals, or a closed period', () => {
    const goals = [
      goal({ id: 'a', starting_amount: 1_000_000, target_date: '2026-12-30' }),
      goal({ id: 'b', target_date: null }),
      goal({ id: 'c', archived: true, target_date: '2026-12-30' }),
      goal({ id: 'd', target_date: '2026-11-01' }),
    ];
    expect(plannedForPeriod(goalProgress(goals, []).values(), nov, '2026-11-10')).toBe(0);
    const live = goalProgress([goal({ target_date: '2026-12-30' })], []);
    expect(plannedForPeriod(live.values(), periodOf('2026-10-10', 1), '2026-11-10')).toBe(0);
  });

  it('plans a future period from its first day', () => {
    const g = goal({ target: 3_100_000, target_date: '2026-12-31' });
    // 52 days from 10 Nov to 31 Dec; December has 31 of them.
    expect(plannedForPeriod(goalProgress([g], []).values(), periodOf('2026-12-10', 1), '2026-11-10')).toBe(Math.ceil((3_100_000 * 31) / 52));
  });
});

describe('completion and celebration', () => {
  it('sets and clears completed_at with the target', () => {
    expect(completionPatch(goal(), 1_000_000, 'now')).toEqual({ completed_at: 'now' });
    expect(completionPatch(goal({ completed_at: 'then' }), 1_000_000, 'now')).toEqual({});
    expect(completionPatch(goal({ completed_at: 'then' }), 999_999, 'now')).toEqual({ completed_at: null });
    expect(completionPatch(goal(), 10, 'now')).toEqual({});
  });

  it('celebrates once, when a contribution reaches it', () => {
    expect(shouldCelebrate(goal(), true, 'crossed')).toBe(true);
    expect(shouldCelebrate(goal({ celebrated_at: 'x' }), true, 'crossed')).toBe(false);
    expect(shouldCelebrate(goal(), false, 'crossed')).toBe(false);
  });

  it('celebrates on opening only a goal reached after it was created', () => {
    const later = goal({ created_at: '2026-10-01T04:30:00.000Z', completed_at: '2026-11-05T12:30:00.000Z' });
    expect(shouldCelebrate(later, true, 'opened')).toBe(true);
    const atCreation = goal({ created_at: '2026-10-01T04:30:00.000Z', completed_at: '2026-10-01T04:30:01.000Z' });
    expect(shouldCelebrate(atCreation, true, 'opened')).toBe(false);
    expect(shouldCelebrate(goal({ completed_at: null }), true, 'opened')).toBe(false);
  });
});
