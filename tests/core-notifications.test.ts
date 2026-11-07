import { describe, expect, it } from 'vitest';
import type { Account, Budget, Goal, Recurring, Settlement, Transaction } from '@core/types.ts';
import { periodOf, zonedNow } from '@core/dates.ts';
import { formatMoney } from '@core/money.ts';
import { goalProgress } from '@core/goals.ts';
import { evaluateBudget } from '@core/budget.ts';
import { cardCycle } from '@core/creditcard.ts';
import {
  billNotices,
  budgetNotices,
  captureNotice,
  captureNotices,
  cardDueNotices,
  dailyNudgeNotice,
  goalNotices,
  inQuietHours,
  iouCandidates,
  iouNotices,
  lowBalanceNotices,
  monthlyRecapNotice,
  noticeKey,
  quietHoursOf,
  weeklyDigestNotice,
  type NoticeOptions,
} from '@core/notifications.ts';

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
    expect(
      goalNotices(goalProgress([g({})], []).values(), at('2026-11-07'), {
        ...opts,
        enabled: { goals: false },
      }),
    ).toEqual([]);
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

describe('quietHours', () => {
  it('handles overnight and daytime spans and suppresses notices inside quiet hours', () => {
    const overnight = quietHoursOf({ quiet_hours: true, quiet_start: '22:00', quiet_end: '08:00' });
    expect(overnight).toEqual({ start: 22 * 60, end: 8 * 60 });
    expect(inQuietHours(23 * 60, overnight)).toBe(true);
    expect(inQuietHours(7 * 60 + 59, overnight)).toBe(true);
    expect(inQuietHours(8 * 60, overnight)).toBe(false);
    expect(inQuietHours(14 * 60, overnight)).toBe(false);

    const daytime = quietHoursOf({ quiet_hours: { enabled: true, start: '13:00', end: '15:00' } });
    expect(inQuietHours(14 * 60, daytime)).toBe(true);
    expect(inQuietHours(15 * 60, daytime)).toBe(false);
    expect(quietHoursOf({ quiet_hours: false })).toBeNull();

    // Even after reminderAt (09:00), a notice in a daytime quiet window is suppressed.
    expect(billNotices([rule()], at('2026-11-07', 14 * 60), { ...opts, quietHours: daytime })).toEqual([]);
  });
});

describe('budgetNotices', () => {
  const period = periodOf('2026-11-22', 1);
  const foodBudget: Budget = {
    id: 'b-food',
    user_id: 'u',
    deleted_at: null,
    category_id: 'food',
    amount: 1_500_000, // ₹15,000
    rollover: false,
    starts_on: '2026-01-01',
  };
  const cats = new Map([['food', 'Food & Dining']]);
  const evalAt = (spent: number) =>
    evaluateBudget({
      budget: foodBudget,
      overrides: [],
      type: 'flexible',
      spentIn: () => spent,
      period,
      today: '2026-11-22',
      startDay: 1,
    });

  it('alerts at 80% and then 100%, once per period', () => {
    expect(budgetNotices([evalAt(1_100_000)], cats, period, 'INR', at('2026-11-22'), opts)).toEqual([]);

    const [at80] = budgetNotices([evalAt(1_240_000)], cats, period, 'INR', at('2026-11-22'), opts);
    expect(at80).toMatchObject({
      key: 'budget:b-food:2026-11-01:80',
      kind: 'budget',
      title: 'Food & Dining is at 80%',
      body: 'Food & Dining is at ₹12,400 of ₹15,000, with 9 days left.',
      url: '/budgets',
    });

    // Once 80 is in sent, another tick at 85% sends nothing.
    expect(
      budgetNotices([evalAt(1_275_000)], cats, period, 'INR', at('2026-11-22'), {
        ...opts,
        sent: new Set([at80.key]),
      }),
    ).toEqual([]);

    // Crossing 100% after 80% sends the 100% alert.
    const [at100] = budgetNotices([evalAt(1_550_000)], cats, period, 'INR', at('2026-11-22'), {
      ...opts,
      sent: new Set([at80.key]),
    });
    expect(at100).toMatchObject({
      key: 'budget:b-food:2026-11-01:100',
      title: 'Food & Dining is over by ₹500',
    });

    // Jumping straight from 0 to 100% sends only the 100% alert.
    const [jump100] = budgetNotices([evalAt(1_500_000)], cats, period, 'INR', at('2026-11-22'), opts);
    expect(jump100.key).toBe('budget:b-food:2026-11-01:100');
    expect(jump100.title).toBe('Food & Dining is at its limit');
  });
});

describe('lowBalanceNotices & cardDueNotices', () => {
  const acc = (o: Partial<Account> = {}): Account => ({
    id: 'hdfc',
    user_id: 'u',
    deleted_at: null,
    name: 'HDFC Savings',
    type: 'bank',
    currency: 'INR',
    opening_balance: 500_000,
    opening_date: '2026-01-01',
    credit_limit: null,
    statement_day: null,
    due_day: null,
    institution: null,
    last4: null,
    color: 'blue',
    icon: 'bank',
    default_mode_id: null,
    include_in_net_worth: true,
    archived: false,
    position: 0,
    note: null,
    ...o,
  });

  it('alerts when a spending account drops below the threshold', () => {
    const a = acc();
    const card = acc({ id: 'cc', type: 'credit_card', opening_balance: -200_000 });
    const list = lowBalanceNotices(
      [a, card],
      new Map([
        ['hdfc', 65_000],
        ['cc', -200_000],
      ]),
      at('2026-11-07'),
      { ...opts, threshold: 100_000 },
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      key: 'low_balance:hdfc:2026-11-07',
      title: 'HDFC Savings is down to ₹650',
      body: 'Below your ₹1,000 low-balance mark.',
    });
  });

  it('reminds before a credit-card statement due date via cardCycle', () => {
    const card = acc({
      id: 'icici-cc',
      name: 'ICICI Amazon Pay',
      type: 'credit_card',
      opening_balance: -450_000,
      opening_date: '2026-10-01',
      statement_day: 20,
      due_day: 8,
      credit_limit: 10_000_000,
    });
    const cycle = cardCycle(card, [], '2026-11-06', 'Asia/Kolkata');
    const list = cardDueNotices([card], new Map([['icici-cc', cycle]]), at('2026-11-06'), opts);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      key: 'card_due:icici-cc:2026-11-08',
      title: 'ICICI Amazon Pay bill is due in 2 days',
    });
    expect(list[0].body).toContain('₹4,500');
  });
});

describe('dailyNudgeNotice, weeklyDigestNotice, monthlyRecapNotice & captureNotice', () => {
  it('sends the daily nudge at 21:00 only when nothing was logged today', () => {
    expect(dailyNudgeNotice(true, at('2026-11-07', 21 * 60 + 5), opts)).toEqual([]);
    expect(dailyNudgeNotice(false, at('2026-11-07', 20 * 60 + 59), opts)).toEqual([]);
    const [nudge] = dailyNudgeNotice(false, at('2026-11-07', 21 * 60), opts);
    expect(nudge).toMatchObject({
      key: 'daily_nudge:self:2026-11-07',
      title: 'Anything to log today?',
      url: '/?quickadd=1',
    });
  });

  it('sends the weekly digest on Sunday only', () => {
    const summary = {
      weekStart: '2026-11-02',
      weekEnd: '2026-11-08',
      spent: 420_000,
      count: 9,
      topCategory: { name: 'Groceries', amount: 180_000 },
      currency: 'INR',
    };
    expect(weeklyDigestNotice(summary, { date: '2026-11-07', minutes: 600, weekday: 6 }, opts)).toEqual([]);
    const [digest] = weeklyDigestNotice(summary, { date: '2026-11-08', minutes: 600, weekday: 7 }, opts);
    expect(digest).toMatchObject({
      key: 'weekly_digest:self:2026-11-08',
      title: '₹4,200 spent this week',
    });
    expect(digest.body).toContain('most in Groceries (₹1,800)');
  });

  it('sends the monthly recap on the first day of the new budget period', () => {
    const prev = periodOf('2026-10-15', 1);
    const recap = { period: prev, spent: 3_200_000, income: 8_000_000, count: 42, currency: 'INR' };
    expect(monthlyRecapNotice(recap, '2026-11-01', at('2026-11-02'), opts)).toEqual([]);
    const [m] = monthlyRecapNotice(recap, '2026-11-01', at('2026-11-01'), opts);
    expect(m).toMatchObject({
      key: 'monthly_recap:self:2026-10',
      title: 'October recap: ₹32,000 spent',
    });
    expect(m.body).toContain('₹80,000 came in');
  });

  it('confirms SMS and Shortcut captures unless captures are switched off or in quiet hours', () => {
    const txn: Pick<Transaction, 'id' | 'kind' | 'amount' | 'currency' | 'payee' | 'source' | 'deleted_at' | 'category_id'> = {
      id: 't1',
      kind: 'expense',
      amount: 34_000,
      currency: 'INR',
      payee: 'Swiggy',
      source: 'shortcut',
      deleted_at: null,
      category_id: 'food',
    };
    const n = captureNotice(txn, 'Food & Dining', at('2026-11-07', 13 * 60), opts);
    expect(n).toMatchObject({
      key: 'capture:t1:created',
      title: 'Logged ₹340 at Swiggy',
      body: 'Food & Dining · Tap to check or change it.',
      url: '/activity?txn=t1',
    });
    expect(
      captureNotices([txn], new Map([['food', 'Food & Dining']]), at('2026-11-07', 13 * 60), {
        ...opts,
        enabled: { captures: false },
      }),
    ).toEqual([]);
  });
});
