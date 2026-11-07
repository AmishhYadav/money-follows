import { describe, expect, it } from 'vitest';
import type { Goal, Recurring, Settlement } from '@core/types.ts';
import { zonedNow } from '@core/dates.ts';
import { formatMoney } from '@core/money.ts';
import { goalProgress } from '@core/goals.ts';
import { billNotices, goalNotices, iouCandidates, iouNotices, noticeKey, type NoticeOptions } from '@core/notifications.ts';

const money = (m: number, currency: string) => formatMoney(m, { currency });
const opts: NoticeOptions = { money };
const at = (date: string, minutes = 9 * 60 + 1) => ({ date, minutes, weekday: 1 as const });

function rule(o: Partial<Recurring> = {}): Recurring {
  return {
    id: 'rent',
    user_id: 'u',
    deleted_at: null,
    kind: 'bill',
    name: 'PG rent',
    amount: 800_000,
    currency: 'INR',
    account_id: 'acc',
    to_account_id: null,
    category_id: null,
    payee_id: null,
    mode_id: null,
    freq: 'monthly',
    interval: 1,
    anchor_date: '2026-01-09',
    day_rule: 'same',
    next_due: '2026-11-09',
    ends_on: null,
    auto_post: false,
    remind_days: 2,
    trial_ends_on: null,
    status: 'active',
    loan_id: null,
    price_history: [],
    note: null,
    ...o,
  };
}

describe('keys', () => {
  it('follow <kind>:<entity id>:<date or threshold>', () => {
    expect(noticeKey('bill', 'abc', '2026-11-09')).toBe('bill:abc:2026-11-09');
    expect(noticeKey('goal', 'g', 75)).toBe('goal:g:75');
  });
});

describe('billNotices', () => {
  it('reminds remind_days before the due date, once per due date', () => {
    expect(billNotices([rule()], at('2026-11-06'), opts)).toEqual([]);
    const [n] = billNotices([rule()], at('2026-11-07'), opts);
    expect(n).toMatchObject({ key: 'bill:rent:2026-11-09', kind: 'bill', title: 'PG rent is due in 2 days', url: '/recurring/rent', tag: 'recurring:rent' });
    expect(n.body).toContain('₹8,000');
    // Later days of the window produce the same key, so the log keeps it to one send.
    expect(billNotices([rule()], at('2026-11-09'), opts)[0].key).toBe(n.key);
    expect(billNotices([rule()], at('2026-11-09'), opts)[0].title).toBe('PG rent is due today');
  });

  it('waits for the reminder time on the owner clock', () => {
    expect(billNotices([rule()], at('2026-11-07', 8 * 60 + 59), opts)).toEqual([]);
    expect(billNotices([rule()], at('2026-11-07', 7 * 60), { ...opts, remindAt: 7 * 60 })).toHaveLength(1);
  });

  it('decides "today" in the owner timezone, not UTC', () => {
    // 2026-11-06 19:00 UTC is 7 Nov 00:30 in Kolkata: a new day there, but before 9:00.
    const kolkata = zonedNow('Asia/Kolkata', new Date('2026-11-06T19:00:00Z'));
    expect(kolkata.date).toBe('2026-11-07');
    expect(billNotices([rule()], kolkata, opts)).toEqual([]);
    const morning = zonedNow('Asia/Kolkata', new Date('2026-11-07T03:45:00Z')); // 9:15 IST
    expect(billNotices([rule()], morning, opts).map((n) => n.key)).toEqual(['bill:rent:2026-11-09']);
  });

  it('notes a manual bill the day after it was missed, never an auto-posted one', () => {
    expect(billNotices([rule({ next_due: '2026-11-06' })], at('2026-11-07'), opts)).toMatchObject([{ key: 'overdue:rent:2026-11-06', title: 'PG rent was due yesterday' }]);
    expect(billNotices([rule({ next_due: '2026-11-05' })], at('2026-11-07'), opts)).toEqual([]);
    expect(billNotices([rule({ next_due: '2026-11-06', auto_post: true })], at('2026-11-07'), opts)).toEqual([]);
  });

  it('words auto-posted rules as paid for you', () => {
    const [n] = billNotices([rule({ auto_post: true, remind_days: 1, next_due: '2026-11-08' })], at('2026-11-07'), opts);
    expect(n.title).toBe('PG rent will be paid tomorrow');
  });

  it('warns before a free trial ends, without a second bill notice for the same day', () => {
    const yt = rule({ id: 'yt', name: 'YouTube Premium', kind: 'subscription', amount: 12_900, remind_days: 3, next_due: '2026-11-10', anchor_date: '2026-11-10', trial_ends_on: '2026-11-10' });
    const list = billNotices([yt], at('2026-11-07'), opts);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: 'trial:yt:2026-11-10', kind: 'trial', title: 'YouTube Premium trial ends in 3 days' });
    expect(list[0].body).toBe('Then ₹129/mo. Cancel before Tue 10 Nov to skip the charge.');
  });

  it('skips income, paused, ended and deleted rules, and switched-off kinds', () => {
    const rules = [
      rule({ id: 'a', kind: 'income' }),
      rule({ id: 'b', status: 'paused' }),
      rule({ id: 'c', deleted_at: 'x' }),
      rule({ id: 'd', ends_on: '2026-10-09', next_due: '2026-10-10' }),
    ];
    expect(billNotices(rules, at('2026-11-07'), opts)).toEqual([]);
    expect(billNotices([rule()], at('2026-11-07'), { ...opts, enabled: { bills: false } })).toEqual([]);
  });
});

describe('goalNotices', () => {
  const g = (o: Partial<Goal>): Goal => ({
    id: 'g', user_id: 'u', deleted_at: null, name: 'Goa trip', emoji: null, color: 'mint', target: 1_000_000, currency: 'INR', target_date: '2026-11-14',
    account_id: null, starting_amount: 660_000, completed_at: null, celebrated_at: null, archived: false, position: 0, note: null, ...o,
  });

  it('reminds a week before the date while not reached', () => {
    const [n] = goalNotices(goalProgress([g({})], []).values(), at('2026-11-07'), opts);
    expect(n).toMatchObject({ key: 'goal:g:2026-11-14', title: 'Goa trip: ₹3,400 to go', url: '/goals/g' });
    expect(goalNotices(goalProgress([g({})], []).values(), at('2026-11-06'), opts)).toEqual([]);
    expect(goalNotices(goalProgress([g({ starting_amount: 1_000_000 })], []).values(), at('2026-11-07'), opts)).toEqual([]);
    expect(goalNotices(goalProgress([g({ target_date: null })], []).values(), at('2026-11-07'), opts)).toEqual([]);
  });
});

describe('iouNotices', () => {
  const s = (o: Partial<Settlement>): Settlement => ({
    id: 's', user_id: 'u', deleted_at: null, kind: 'lend', from_person_id: null, to_person_id: 'rahul', amount: 50_000, currency: 'INR',
    account_id: null, mode_id: null, group_id: null, occurred_at: '2026-11-01T10:00:00Z', due_on: '2026-11-07', note: null, ...o,
  });
  const people = new Map([['rahul', { id: 'rahul', name: 'Rahul' }]]);

  it('reminds on the due day while the person still owes', () => {
    const list = iouNotices([s({})], people, new Map([['rahul', 45_000]]), at('2026-11-07'), opts);
    expect(list).toMatchObject([{ key: 'iou:s:2026-11-07', title: "Rahul said they'd pay you back today", body: 'Rahul owes you ₹450.' }]);
    expect(iouNotices([s({})], people, new Map([['rahul', 0]]), at('2026-11-07'), opts)).toEqual([]);
    expect(iouNotices([s({})], people, new Map([['rahul', 45_000]]), at('2026-11-08'), opts)).toEqual([]);
  });

  it('reminds the owner of their own borrowing', () => {
    const b = s({ kind: 'borrow', from_person_id: 'rahul', to_person_id: null });
    expect(iouNotices([b], people, new Map([['rahul', -50_000]]), at('2026-11-07'), opts)[0].title).toBe("You said you'd pay Rahul back today");
    expect(iouCandidates([b, s({ due_on: null }), s({ kind: 'settle' })], '2026-11-07')).toEqual([b]);
  });
});
