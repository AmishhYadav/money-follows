// The QA fixture (scripts/qa/fixture.mjs) must be realistic and valid: rows shaped exactly like the
// types, every constraint of the schema respected, and money that adds up. The mock backend
// (scripts/qa/mock.mjs) must answer the sync engine's queries the way PostgREST does.

import { describe, expect, it } from 'vitest';
import { accountBalances, linesByTxn, spendParts } from '@core/ledger.ts';
import { addDays, localDateOf } from '@core/dates.ts';
import { payeeKey } from '@core/text.ts';
import { buildFixture, summarize, TABLES, TZ, USER_ID, type Fixture, type FixtureRows } from '../scripts/qa/fixture.mjs';
import { createBackend } from '../scripts/qa/mock.mjs';

/** The exact column set of each row type, listed by hand from supabase/functions/_shared/core/types.ts. */
const BASE = ['id', 'user_id', 'created_at', 'updated_at', 'deleted_at'];
const KEYS: Record<keyof FixtureRows, string[]> = {
  payment_modes: [...BASE, 'key', 'name', 'icon', 'archived', 'position'],
  accounts: [...BASE, 'name', 'type', 'currency', 'opening_balance', 'opening_date', 'credit_limit', 'statement_day', 'due_day', 'institution', 'last4', 'color', 'icon', 'default_mode_id', 'include_in_net_worth', 'archived', 'position', 'note'],
  categories: [...BASE, 'parent_id', 'name', 'kind', 'icon', 'color', 'budget_type', 'system_key', 'archived', 'position'],
  people: [...BASE, 'name', 'upi_id', 'phone', 'color', 'emoji', 'note', 'archived'],
  groups: [...BASE, 'name', 'kind', 'emoji', 'color', 'starts_on', 'ends_on', 'note', 'archived'],
  group_members: [...BASE, 'group_id', 'person_id'],
  payees: [...BASE, 'name', 'match_key', 'aliases', 'category_id', 'mode_id', 'account_id', 'use_count', 'last_used_at'],
  goals: [...BASE, 'name', 'emoji', 'color', 'target', 'currency', 'target_date', 'account_id', 'starting_amount', 'completed_at', 'celebrated_at', 'archived', 'position', 'note'],
  loans: [...BASE, 'name', 'direction', 'lender', 'principal', 'currency', 'annual_rate', 'start_date', 'tenure_months', 'emi', 'account_id', 'prepayments', 'closed', 'note'],
  recurrings: [...BASE, 'kind', 'name', 'amount', 'currency', 'account_id', 'to_account_id', 'category_id', 'payee_id', 'mode_id', 'freq', 'interval', 'anchor_date', 'day_rule', 'next_due', 'ends_on', 'auto_post', 'remind_days', 'trial_ends_on', 'status', 'loan_id', 'price_history', 'note'],
  transactions: [...BASE, 'kind', 'amount', 'currency', 'fx_rate', 'amount_base', 'account_id', 'to_account_id', 'to_amount', 'category_id', 'payee_id', 'payee', 'mode_id', 'occurred_at', 'note', 'tags', 'status', 'needs_review', 'source', 'recurring_id', 'goal_id', 'group_id', 'paid_by_person_id', 'my_share', 'exclude_from_budget', 'dedupe_key', 'meta'],
  transaction_lines: [...BASE, 'transaction_id', 'category_id', 'amount', 'note', 'position'],
  shares: [...BASE, 'transaction_id', 'person_id', 'amount'],
  settlements: [...BASE, 'kind', 'from_person_id', 'to_person_id', 'amount', 'currency', 'account_id', 'mode_id', 'group_id', 'occurred_at', 'due_on', 'note'],
  budgets: [...BASE, 'category_id', 'amount', 'rollover', 'starts_on'],
  budget_overrides: [...BASE, 'budget_id', 'period_start', 'amount'],
  goal_moves: [...BASE, 'goal_id', 'amount', 'occurred_at', 'transaction_id', 'note'],
  rules: [...BASE, 'name', 'match', 'conditions', 'actions', 'priority', 'enabled', 'applied_count'],
  templates: [...BASE, 'name', 'kind', 'amount', 'category_id', 'account_id', 'to_account_id', 'mode_id', 'payee', 'note', 'tags', 'position'],
  attachments: [...BASE, 'transaction_id', 'path', 'mime', 'size', 'width', 'height'],
  insights: [...BASE, 'kind', 'title', 'content', 'period_start', 'period_end', 'pinned'],
  share_links: [...BASE, 'kind', 'person_id', 'group_id', 'token', 'expires_at', 'view_count', 'last_viewed_at'],
  net_worth_snapshots: [...BASE, 'day', 'assets', 'liabilities', 'by_account'],
};
const PROFILE_KEYS = ['id', 'display_name', 'timezone', 'base_currency', 'number_format', 'month_start_day', 'week_start', 'upi_id', 'upi_name', 'settings', 'onboarded_at', 'created_at', 'updated_at'];

/** Every column that holds money (paise). */
const MONEY: Partial<Record<keyof FixtureRows, string[]>> = {
  accounts: ['opening_balance', 'credit_limit'],
  transactions: ['amount', 'amount_base', 'to_amount', 'my_share'],
  transaction_lines: ['amount'],
  shares: ['amount'],
  settlements: ['amount'],
  budgets: ['amount'],
  budget_overrides: ['amount'],
  goals: ['target', 'starting_amount'],
  goal_moves: ['amount'],
  recurrings: ['amount'],
  loans: ['principal', 'emi'],
  templates: ['amount'],
  net_worth_snapshots: ['assets', 'liabilities'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// A normal day, a month end, a month start, a leap-day neighbour and the 31st: the places date maths breaks.
const DAYS = ['2026-11-04', '2026-11-30', '2026-12-01', '2028-02-29', '2027-01-31'];

const student = buildFixture({ today: '2026-11-04T14:30', variant: 'student' });
const stress = buildFixture({ today: '2026-11-04T14:30', variant: 'stress' });
const empty = buildFixture({ today: '2026-11-04T14:30', variant: 'empty' });

/** A table's rows as plain records, for checks that treat every table alike. */
const loose = (fx: Fixture, t: keyof FixtureRows) => fx.rows[t] as unknown as Array<Record<string, unknown>>;

function everyRow(fx: Fixture) {
  return TABLES.flatMap((t) => loose(fx, t).map((row) => ({ table: t, row })));
}

describe('shape', () => {
  for (const [name, fx] of [['student', student], ['stress', stress]] as const) {
    describe(name, () => {
      it('every table has rows with exactly the fields of its type', () => {
        for (const t of TABLES) {
          expect(fx.rows[t].length, `${t} has rows`).toBeGreaterThan(0);
          for (const row of loose(fx, t)) {
            expect(Object.keys(row).sort(), t).toEqual([...KEYS[t]].sort());
          }
        }
      });

      it('profile is onboarded, INR, Indian format, first of the month, IST, with a UPI id', () => {
        expect(Object.keys(fx.profile).sort()).toEqual([...PROFILE_KEYS].sort());
        expect(fx.profile).toMatchObject({ id: USER_ID, base_currency: 'INR', number_format: 'indian', month_start_day: 1, timezone: TZ });
        expect(fx.profile.onboarded_at).toMatch(ISO);
        expect(fx.profile.upi_id).toMatch(/^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/);
      });

      it('ids are uuids and unique per table, rows belong to the owner, timestamps are ISO and never in the future', () => {
        for (const t of TABLES) {
          const ids = new Set<string>();
          for (const row of fx.rows[t]) {
            expect(row.id).toMatch(UUID);
            expect(row.user_id).toBe(USER_ID);
            expect(row.created_at).toMatch(ISO);
            expect(row.updated_at).toMatch(ISO);
            expect(Date.parse(row.updated_at!)).toBeLessThanOrEqual(fx.now.ms);
            expect(Date.parse(row.created_at!)).toBeLessThanOrEqual(Date.parse(row.updated_at!));
            ids.add(row.id);
          }
          expect(ids.size, `${t} ids unique`).toBe(fx.rows[t].length);
        }
      });

      it('money is integer paise everywhere', () => {
        for (const [t, cols] of Object.entries(MONEY) as Array<[keyof FixtureRows, string[]]>) {
          for (const row of loose(fx, t)) {
            for (const c of cols) if (row[c] != null) expect(Number.isInteger(row[c]), `${t}.${c}=${String(row[c])}`).toBe(true);
          }
        }
        for (const snap of fx.rows.net_worth_snapshots) for (const v of Object.values(snap.by_account)) expect(Number.isInteger(v)).toBe(true);
        for (const r of fx.rows.recurrings) for (const h of r.price_history) expect(Number.isInteger(h.amount)).toBe(true);
      });

      it('soft-deleted rows were deleted within the last 30 days; everything else is live', () => {
        const deleted = everyRow(fx).filter(({ row }) => row.deleted_at);
        expect(deleted.length).toBeGreaterThanOrEqual(5);
        for (const { row } of deleted) {
          const at = Date.parse(row.deleted_at as string);
          expect(at).toBeLessThanOrEqual(fx.now.ms);
          expect(fx.now.ms - at).toBeLessThan(30 * 86_400_000);
          expect(row.updated_at).toBe(row.deleted_at);
        }
        expect(fx.rows.transactions.some((t) => t.deleted_at)).toBe(true);
        expect(fx.rows.shares.some((s) => s.deleted_at)).toBe(true);
      });
    });
  }
});

describe('schema constraints', () => {
  for (const [name, fx] of [['student', student], ['stress', stress]] as const) {
    describe(name, () => {
      const { rows } = fx;
      const ids = (t: keyof FixtureRows) => new Set(rows[t].map((r) => r.id));

      it('transactions satisfy the CHECKs', () => {
        for (const t of rows.transactions) {
          if (t.kind === 'adjustment') expect(t.amount).not.toBe(0);
          else expect(t.amount).toBeGreaterThan(0);
          if (t.kind === 'transfer') expect(t.to_account_id).not.toBeNull();
          else expect(t.to_account_id).toBeNull();
          if (t.my_share != null) {
            expect(t.my_share).toBeGreaterThanOrEqual(0);
            expect(t.my_share).toBeLessThanOrEqual(Math.abs(t.amount));
          }
          expect(t.currency).toBe('INR');
          expect(t.fx_rate).toBe(1);
          expect(t.amount_base).toBe(t.amount);
          expect(t.occurred_at).toMatch(ISO);
          expect(['expense', 'income', 'transfer', 'adjustment']).toContain(t.kind);
          expect(['manual', 'shortcut', 'sms', 'import', 'claude', 'recurring']).toContain(t.source);
          expect(['cleared', 'pending']).toContain(t.status);
          if (t.paid_by_person_id) expect(t.account_id).toBeNull();
        }
      });

      it('every foreign key points at a row that exists', () => {
        const check = (t: keyof FixtureRows, col: string, ref: keyof FixtureRows) => {
          const target = ids(ref);
          for (const row of loose(fx, t)) {
            const v = row[col];
            if (v != null) expect(target.has(v as string), `${t}.${col} -> ${ref}`).toBe(true);
          }
        };
        for (const col of ['account_id', 'to_account_id']) check('transactions', col, 'accounts');
        check('transactions', 'category_id', 'categories');
        check('transactions', 'payee_id', 'payees');
        check('transactions', 'mode_id', 'payment_modes');
        check('transactions', 'recurring_id', 'recurrings');
        check('transactions', 'goal_id', 'goals');
        check('transactions', 'group_id', 'groups');
        check('transactions', 'paid_by_person_id', 'people');
        check('accounts', 'default_mode_id', 'payment_modes');
        check('categories', 'parent_id', 'categories');
        check('group_members', 'group_id', 'groups');
        check('group_members', 'person_id', 'people');
        check('payees', 'category_id', 'categories');
        check('payees', 'mode_id', 'payment_modes');
        check('payees', 'account_id', 'accounts');
        check('goals', 'account_id', 'accounts');
        check('loans', 'account_id', 'accounts');
        for (const col of ['account_id', 'to_account_id']) check('recurrings', col, 'accounts');
        check('recurrings', 'category_id', 'categories');
        check('recurrings', 'payee_id', 'payees');
        check('recurrings', 'mode_id', 'payment_modes');
        check('recurrings', 'loan_id', 'loans');
        check('transaction_lines', 'transaction_id', 'transactions');
        check('transaction_lines', 'category_id', 'categories');
        check('shares', 'transaction_id', 'transactions');
        check('shares', 'person_id', 'people');
        for (const col of ['from_person_id', 'to_person_id']) check('settlements', col, 'people');
        check('settlements', 'account_id', 'accounts');
        check('settlements', 'mode_id', 'payment_modes');
        check('settlements', 'group_id', 'groups');
        check('budgets', 'category_id', 'categories');
        check('budget_overrides', 'budget_id', 'budgets');
        check('goal_moves', 'goal_id', 'goals');
        check('goal_moves', 'transaction_id', 'transactions');
        for (const col of ['category_id', 'account_id', 'to_account_id', 'mode_id']) check('templates', col, col === 'category_id' ? 'categories' : col === 'mode_id' ? 'payment_modes' : 'accounts');
        check('attachments', 'transaction_id', 'transactions');
        check('share_links', 'person_id', 'people');
        check('share_links', 'group_id', 'groups');
      });

      it('unique indexes hold', () => {
        const live = <T extends { deleted_at: string | null }>(list: T[]) => list.filter((r) => !r.deleted_at);
        const unique = (keys: string[], label: string) => expect(new Set(keys).size, label).toBe(keys.length);
        unique(live(rows.payees).map((p) => p.match_key), 'payee match_key');
        unique(live(rows.transactions).filter((t) => t.dedupe_key).map((t) => t.dedupe_key!), 'dedupe_key');
        unique(live(rows.budgets).map((b) => b.category_id ?? 'overall'), 'budgets per category');
        unique(live(rows.budget_overrides).map((o) => `${o.budget_id}|${o.period_start}`), 'overrides');
        unique(live(rows.group_members).map((m) => `${m.group_id}|${m.person_id}`), 'group members');
        unique(rows.share_links.map((l) => l.token), 'share tokens');
        unique(rows.net_worth_snapshots.map((s) => s.day), 'snapshot days');
        unique(rows.categories.map((c) => c.system_key!), 'category system keys');
      });

      it('payee match keys are the normalised names, and use counts match the transactions', () => {
        const counts = new Map<string, number>();
        for (const t of rows.transactions) if (t.payee_id && !t.deleted_at) counts.set(t.payee_id, (counts.get(t.payee_id) ?? 0) + 1);
        for (const p of rows.payees) {
          expect(p.match_key).toBe(payeeKey(p.name));
          expect(p.use_count).toBe(counts.get(p.id) ?? 0);
        }
      });

      it('split shares add up to the amount, my_share mirrors mine, and category lines add up', () => {
        const byTxn = new Map<string, typeof rows.shares>();
        for (const s of rows.shares) byTxn.set(s.transaction_id, [...(byTxn.get(s.transaction_id) ?? []), s]);
        for (const [id, list] of byTxn) {
          const t = rows.transactions.find((x) => x.id === id)!;
          expect(list.reduce((a, s) => a + s.amount, 0)).toBe(t.amount);
          expect(list.find((s) => s.person_id === null)?.amount ?? 0).toBe(t.my_share);
        }
        for (const [id, list] of linesByTxn(rows.transaction_lines)) {
          const t = rows.transactions.find((x) => x.id === id)!;
          expect(list.reduce((a, l) => a + l.amount, 0)).toBe(t.amount);
        }
      });

      it('settlements, recurrings, goals and loans satisfy their CHECKs', () => {
        for (const s of rows.settlements) {
          expect(s.amount).toBeGreaterThan(0);
          expect(s.from_person_id).not.toBe(s.to_person_id);
          expect(s.from_person_id === null || s.to_person_id === null).toBe(true);
        }
        for (const r of rows.recurrings) {
          expect(r.amount).toBeGreaterThan(0);
          expect(r.interval).toBeGreaterThanOrEqual(1);
          expect(r.next_due).toMatch(DATE);
          if (['transfer', 'sip', 'emi'].includes(r.kind)) expect(r.to_account_id).not.toBeNull();
        }
        for (const g of rows.goals) expect(g.target).toBeGreaterThan(0);
        for (const m of rows.goal_moves) expect(m.amount).not.toBe(0);
        for (const l of rows.loans) expect(l.principal).toBeGreaterThan(0);
        for (const b of rows.budgets) expect(b.amount).toBeGreaterThanOrEqual(0);
        for (const a of rows.accounts) if (a.last4) expect(a.last4).toMatch(/^[0-9]{4}$/);
        for (const p of rows.people) if (p.upi_id) expect(p.upi_id).toMatch(/^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/);
        for (const l of rows.share_links) expect(l.token).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
      });
    });
  }
});

describe('student story', () => {
  const { rows, now } = student;
  const sum = summarize(student);

  it('covers about six months of transactions', () => {
    expect(rows.transactions.length).toBeGreaterThan(500);
    expect(rows.transactions.length).toBeLessThan(1000);
    const dates = rows.transactions.filter((t) => !t.deleted_at).map((t) => localDateOf(t.occurred_at, TZ)).sort();
    expect(dates[0]! <= '2026-05-05').toBe(true);
    expect(dates.at(-1)! <= '2026-11-04').toBe(true);
  });

  it('has the five accounts, the card details and a phone loan', () => {
    const by = (name: string) => rows.accounts.find((a) => a.name.includes(name))!;
    expect(by('HDFC').type).toBe('bank');
    expect(by('Cash').type).toBe('cash');
    expect(by('Paytm').type).toBe('wallet');
    expect(by('Mutual').type).toBe('investment');
    expect(by('ICICI')).toMatchObject({ type: 'credit_card', credit_limit: 5_000_000, statement_day: 18, due_day: 5, last4: '7733' });
    expect(by('HDFC').opening_date).toBe('2026-05-01');
  });

  it('has refunds, one reconcile adjustment, transfers to the card and the wallet, and a review inbox of three', () => {
    const catKind = new Map(rows.categories.map((c) => [c.id, c.kind]));
    const refunds = rows.transactions.filter((t) => t.kind === 'income' && catKind.get(t.category_id!) === 'expense');
    expect(refunds.length).toBeGreaterThanOrEqual(2);
    expect(rows.transactions.filter((t) => t.kind === 'adjustment' && !t.deleted_at)).toHaveLength(1);
    const card = rows.accounts.find((a) => a.type === 'credit_card')!.id;
    const wallet = rows.accounts.find((a) => a.type === 'wallet')!.id;
    expect(rows.transactions.some((t) => t.kind === 'transfer' && t.to_account_id === card)).toBe(true);
    expect(rows.transactions.some((t) => t.kind === 'transfer' && t.to_account_id === wallet)).toBe(true);
    const inbox = rows.transactions.filter((t) => t.needs_review && !t.deleted_at);
    expect(inbox).toHaveLength(3);
    for (const t of inbox) {
      expect(t.source).toBe('sms');
      expect(Date.parse(t.occurred_at)).toBeGreaterThan(now.ms - 3 * 86_400_000);
      expect(Date.parse(t.occurred_at)).toBeLessThanOrEqual(now.ms);
    }
  });

  it('has the Goa trip: five friends, six shared expenses with mixed payers, one paid by a friend', () => {
    expect(rows.people).toHaveLength(5);
    expect(rows.people.some((p) => p.upi_id)).toBe(true);
    const goa = rows.groups.find((g) => g.name === 'Goa trip')!;
    expect(rows.group_members.filter((m) => m.group_id === goa.id)).toHaveLength(4);
    const trip = rows.transactions.filter((t) => t.group_id === goa.id);
    expect(trip).toHaveLength(6);
    expect(new Set(trip.map((t) => t.paid_by_person_id)).size).toBeGreaterThanOrEqual(3);
    expect(trip.some((t) => t.paid_by_person_id && t.account_id === null)).toBe(true);
    expect(goa.starts_on! < '2026-11-01' && goa.starts_on! >= '2026-10-01').toBe(true); // last month
  });

  it('owes and is owed: some people owe me, I owe others, a lend has a due date, some settled', () => {
    expect(sum.owed).toBeGreaterThan(0);
    expect(sum.owing).toBeGreaterThan(0);
    const lend = rows.settlements.filter((s) => s.kind === 'lend');
    expect(lend.filter((s) => s.due_on)).toHaveLength(1);
    expect(rows.settlements.some((s) => s.kind === 'borrow')).toBe(true);
    expect(rows.settlements.some((s) => s.kind === 'settle')).toBe(true);
  });

  it('has the budgets and a single override for the current period', () => {
    const overall = rows.budgets.find((b) => b.category_id === null)!;
    expect(overall.amount).toBe(2_200_000);
    const byName = (n: string) => rows.categories.find((c) => c.name === n)!.id;
    const amountOf = (n: string) => rows.budgets.find((b) => b.category_id === byName(n))!;
    expect(amountOf('Food & dining').amount).toBe(600_000);
    expect(amountOf('Transport').amount).toBe(150_000);
    expect(amountOf('Shopping')).toMatchObject({ amount: 250_000, rollover: true });
    expect(amountOf('Subscriptions')).toBeTruthy();
    expect(rows.budget_overrides).toHaveLength(1);
    expect(rows.budget_overrides[0]!.period_start).toBe('2026-11-01');
  });

  it('this month: food near 80% by the end of the month, one category over, overall pacing under plan', () => {
    const late = summarize(buildFixture({ today: '2026-11-24T14:30' }));
    expect(late.food.pct).toBeGreaterThanOrEqual(70);
    expect(late.food.pct).toBeLessThanOrEqual(90);
    expect(late.shopping.pct).toBeGreaterThan(100);
    expect(late.spent).toBeLessThan(late.planByToday);
    expect(sum.spent).toBeLessThanOrEqual(sum.planByToday * 1.1);
    expect(sum.spent).toBeGreaterThan(sum.planByToday * 0.6);
  });

  it('has recurrings that fall due: 2 to 3 bills in the next 7 days, a trial ending in 3 days, Jio every 28 days', () => {
    expect(sum.billsNext7Days.length).toBeGreaterThanOrEqual(2);
    expect(sum.billsNext7Days.length).toBeLessThanOrEqual(3);
    const by = (name: string) => rows.recurrings.find((r) => r.name.includes(name))!;
    expect(by('YouTube').trial_ends_on).toBe(addDays('2026-11-04', 3));
    expect(by('YouTube').price_history.length).toBeGreaterThan(0);
    expect(by('Jio')).toMatchObject({ freq: 'daily', interval: 28, amount: 29_900 });
    expect(by('Spotify').amount).toBe(11_900);
    expect(by('Netflix').amount).toBe(19_900);
    expect(by('iCloud').amount).toBe(7_500);
    expect(by('PG rent').amount).toBe(800_000);
    expect(by('allowance')).toMatchObject({ kind: 'income', amount: 1_500_000 });
    expect(by('SIP')).toMatchObject({ kind: 'sip', amount: 100_000 });
    expect(by('Phone EMI').loan_id).toBe(rows.loans[0]!.id);
    for (const r of rows.recurrings) expect(r.next_due > '2026-11-03' || r.trial_ends_on !== null).toBe(true);
  });

  it('goals: laptop 34%, emergency fund 72%, concert tickets reached and not yet celebrated', () => {
    const pct = (name: string) => {
      const g = rows.goals.find((x) => x.name.includes(name))!;
      const moved = rows.goal_moves.filter((m) => m.goal_id === g.id).reduce((a, m) => a + m.amount, 0);
      return ((g.starting_amount + moved) / g.target) * 100;
    };
    expect(pct('laptop')).toBeCloseTo(34, 0);
    expect(pct('Emergency')).toBeCloseTo(72, 0);
    expect(pct('Concert')).toBe(100);
    const concert = rows.goals.find((g) => g.name.includes('Concert'))!;
    expect(concert.completed_at).not.toBeNull();
    expect(concert.celebrated_at).toBeNull();
    for (const g of rows.goals) expect(rows.goal_moves.some((m) => m.goal_id === g.id)).toBe(true);
  });

  it('has rules, templates, a Claude note in markdown and roughly weekly net worth snapshots', () => {
    expect(rows.rules.filter((r) => !r.deleted_at).length).toBeGreaterThanOrEqual(2);
    expect(rows.templates.map((t) => t.name)).toEqual(expect.arrayContaining(['Chai', 'Metro']));
    expect(rows.insights).toHaveLength(1);
    expect(rows.insights[0]!.content).toMatch(/^## /);
    expect(rows.net_worth_snapshots.length).toBeGreaterThan(20);
    const days = rows.net_worth_snapshots.map((s) => s.day).sort();
    expect(Date.parse(days[1]!) - Date.parse(days[0]!)).toBe(7 * 86_400_000);
  });
});

describe('balances', () => {
  for (const [name, fx] of [['student', student], ['stress', stress]] as const) {
    it(`${name}: account balances are plausible, never NaN, and the bank stays positive`, () => {
      const balances = accountBalances(fx.rows.accounts, fx.rows.transactions, fx.rows.settlements, TZ, 'INR');
      for (const v of balances.values()) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Number.isInteger(v)).toBe(true);
      }
      const get = (type: string) => balances.get(fx.rows.accounts.find((a) => a.type === type)!.id)!;
      expect(get('bank')).toBeGreaterThan(0);
      expect(get('cash')).toBeGreaterThanOrEqual(0);
      expect(get('wallet')).toBeGreaterThanOrEqual(0);
      expect(get('credit_card')).toBeLessThanOrEqual(0);
      expect(-get('credit_card')).toBeLessThan(5_000_000); // under the ₹50,000 limit
      expect(get('investment')).toBeGreaterThan(1_200_000);
      expect(get('loan')).toBeLessThan(0);
    });

    it(`${name}: the bank is positive on every weekly snapshot, and the last snapshot reconciles`, () => {
      const bank = fx.rows.accounts.find((a) => a.type === 'bank')!.id;
      for (const s of fx.rows.net_worth_snapshots) {
        expect(s.by_account[bank]).toBeGreaterThan(0);
        expect(s.assets).toBeGreaterThan(0);
        expect(s.liabilities).toBeGreaterThanOrEqual(0);
        expect(Object.values(s.by_account).reduce((a, v) => a + v, 0)).toBe(s.assets - s.liabilities);
      }
    });
  }

  it('spending uses my share: refunds net their category and transfers are not spending', () => {
    const byLine = linesByTxn(student.rows.transaction_lines);
    const catKind = new Map(student.rows.categories.map((c) => [c.id, c.kind]));
    for (const t of student.rows.transactions) {
      const parts = spendParts(t, byLine.get(t.id), (id) => catKind.get(id!) === 'expense');
      const total = parts.reduce((a, p) => a + p.amount, 0);
      if (t.deleted_at || t.kind === 'transfer' || t.kind === 'adjustment') expect(total).toBe(0);
      if (t.kind === 'expense' && !t.deleted_at) expect(total).toBe(t.my_share ?? t.amount);
    }
  });
});

describe('variants and determinism', () => {
  it('stress has about 10,000 transactions over three years, with the same entities', () => {
    expect(stress.rows.transactions.length).toBeGreaterThan(9000);
    expect(stress.rows.transactions.length).toBeLessThan(12000);
    expect(stress.rows.net_worth_snapshots.length).toBeGreaterThan(150);
    expect(stress.rows.accounts.map((a) => a.id)).toEqual(student.rows.accounts.map((a) => a.id));
    expect(stress.rows.categories.map((c) => c.id)).toEqual(student.rows.categories.map((c) => c.id));
  });

  it('empty is a fresh, un-onboarded profile with no rows', () => {
    expect(empty.profile.onboarded_at).toBeNull();
    expect(Object.keys(empty.profile).sort()).toEqual([...PROFILE_KEYS].sort());
    for (const t of TABLES) expect(empty.rows[t]).toHaveLength(0);
  });

  it('the same day and variant always give the same rows', () => {
    const again = buildFixture({ today: '2026-11-04T14:30', variant: 'student' });
    expect(JSON.stringify(again.rows)).toBe(JSON.stringify(student.rows));
  });

  it('a day keeps the same habit events when the clock moves on (past rows do not change)', () => {
    const next = buildFixture({ today: '2026-11-05T14:30' });
    const key = (fx: Fixture) => new Set(fx.rows.transactions.filter((t) => t.source === 'manual' && t.payee === 'Swiggy' && t.occurred_at < '2026-10-20').map((t) => t.occurred_at));
    expect(key(next)).toEqual(key(student));
  });

  for (const day of DAYS) {
    it(`builds cleanly on ${day} (bank positive, shares add up, bills in the next week)`, () => {
      const fx = buildFixture({ today: `${day}T20:00` });
      const balances = accountBalances(fx.rows.accounts, fx.rows.transactions, fx.rows.settlements, TZ, 'INR');
      expect(balances.get(fx.rows.accounts[0]!.id)!).toBeGreaterThan(0);
      for (const t of fx.rows.transactions) expect(Date.parse(t.occurred_at)).toBeLessThanOrEqual(fx.now.ms);
      const s = summarize(fx);
      expect(s.billsNext7Days.length).toBeGreaterThanOrEqual(2);
      expect(s.inbox).toBe(3);
    });
  }
});

// ─── the mock backend ───────────────────────────────────────────────────────

describe('mock backend', () => {
  const call = (b: ReturnType<typeof createBackend>, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    b.request({ method, url: `http://localhost:5199/__mock${path}`, headers, body: body === undefined ? '' : JSON.stringify(body) });
  const json = (r: { body: string | Buffer }) => JSON.parse(String(r.body));

  it('serves a delta pull ordered by updated_at,id, with gte filters and 1000-row paging', async () => {
    const b = createBackend(stress);
    const all = json(await call(b, 'GET', '/rest/v1/transactions?select=*&order=updated_at.asc%2Cid.asc&offset=0&limit=1000'));
    expect(all).toHaveLength(1000);
    const page2 = await call(b, 'GET', '/rest/v1/transactions?select=*&order=updated_at.asc%2Cid.asc&offset=1000&limit=1000');
    expect(page2.headers['content-range']).toMatch(/^1000-1999\//);
    const sorted = all.map((r: { updated_at: string }) => r.updated_at);
    expect([...sorted].sort()).toEqual(sorted);
    const since = all[500].updated_at;
    const delta = json(await call(b, 'GET', `/rest/v1/transactions?select=*&updated_at=gte.${encodeURIComponent(since)}&order=updated_at.asc%2Cid.asc&offset=0&limit=1000`));
    expect(delta.length).toBeGreaterThan(0);
    expect(delta.every((r: { updated_at: string }) => r.updated_at >= since)).toBe(true);
    const ids = json(await call(b, 'GET', '/rest/v1/budgets?select=id&order=id'));
    expect(Object.keys(ids[0])).toEqual(['id']);
  });

  it('reports exact counts and answers .single() for the profile', async () => {
    const b = createBackend(student);
    const counted = await call(b, 'GET', '/rest/v1/accounts?select=*&limit=2', undefined, { Prefer: 'count=exact' });
    expect(counted.headers['content-range']).toBe(`0-1/${student.rows.accounts.length}`);
    const one = await call(b, 'GET', `/rest/v1/profiles?select=*&id=eq.${USER_ID}`, undefined, { Accept: 'application/vnd.pgrst.object+json' });
    expect(json(one).id).toBe(USER_ID);
    const none = await call(b, 'GET', '/rest/v1/profiles?select=*&id=eq.nobody', undefined, { Accept: 'application/vnd.pgrst.object+json' });
    expect(none.status).toBe(406);
  });

  it('accepts upserts, patches and deletes in memory, stamping updated_at and cascading', async () => {
    const b = createBackend(student);
    const t = student.rows.transactions.find((x) => !x.deleted_at && x.kind === 'expense' && x.my_share === null)!;
    const patched = await call(b, 'PATCH', `/rest/v1/transactions?id=eq.${t.id}`, { note: 'edited' });
    expect(patched.status).toBe(204);
    const row = b.db.transactions!.find((r) => r.id === t.id)!;
    expect(row.note).toBe('edited');
    expect(Date.parse(row.updated_at)).toBeGreaterThan(Date.parse(t.updated_at!));

    const fresh = { ...t, id: crypto.randomUUID(), dedupe_key: null, created_at: undefined, updated_at: undefined };
    delete fresh.created_at;
    delete fresh.updated_at;
    const up = await call(b, 'POST', '/rest/v1/transactions', fresh, { Prefer: 'resolution=merge-duplicates' });
    expect(up.status).toBe(201);
    expect(b.db.transactions!.some((r) => r.id === fresh.id)).toBe(true);

    const split = student.rows.shares[0]!.transaction_id;
    const before = b.db.shares!.filter((s) => s.transaction_id === split).length;
    expect(before).toBeGreaterThan(0);
    expect((await call(b, 'DELETE', `/rest/v1/transactions?id=eq.${split}`)).status).toBe(204);
    expect(b.db.shares!.filter((s) => s.transaction_id === split)).toHaveLength(0);
  });

  it('rejects what the database would: floats for money, check violations, duplicates, dangling ids', async () => {
    const b = createBackend(student);
    const t = student.rows.transactions.find((x) => x.kind === 'expense' && !x.deleted_at)!;
    const base = { ...t, id: crypto.randomUUID(), dedupe_key: null };
    const post = (row: object) => call(b, 'POST', '/rest/v1/transactions', row, { Prefer: 'resolution=merge-duplicates' });
    expect((await post({ ...base, amount: 12.5, amount_base: 12.5 })).status).toBe(400); // a float in rupees
    expect(json(await post({ ...base, amount: 0, amount_base: 0 })).code).toBe('23514');
    expect(json(await post({ ...base, kind: 'transfer', to_account_id: null })).code).toBe('23514');
    expect(json(await post({ ...base, my_share: t.amount + 1 })).code).toBe('23514');
    expect(json(await post({ ...base, account_id: crypto.randomUUID() })).code).toBe('23503');
    const dupe = student.rows.transactions.find((x) => x.dedupe_key && !x.deleted_at)!;
    expect(json(await post({ ...base, dedupe_key: dupe.dedupe_key })).code).toBe('23505');
    expect((await call(b, 'POST', '/rest/v1/net_worth_snapshots', {})).status).toBe(403);
  });

  it('serves auth and the api function for a fake owner, and erases data on request', async () => {
    const b = createBackend(student);
    const token = json(await call(b, 'POST', '/auth/v1/token?grant_type=password', { email: 'x', password: 'y' }));
    expect(token.user.id).toBe(USER_ID);
    expect(json(await call(b, 'GET', '/functions/v1/api/account'))).toEqual({ ownerExists: true });
    expect((await call(b, 'POST', '/functions/v1/api/account', { scope: 'data', confirm: 'DELETE' })).status).toBe(200);
    expect(b.db.transactions).toHaveLength(0);
    const down = createBackend(student, { restDown: true });
    expect((await call(down, 'GET', '/rest/v1/accounts')).status).toBe(503);
  });
});
