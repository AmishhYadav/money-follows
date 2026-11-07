import { beforeEach, describe, expect, it } from 'vitest';
import type { Account, Budget, Category, Payee, Profile, Transaction, TransactionLine } from '@core/types.ts';
import { accountBalances } from '@core/ledger.ts';
import { accountEntries } from '@core/networth.ts';
import { emptyRows, remove, restore, useDB } from '@/data/store';
import {
  accountUsage,
  archiveAccount,
  createAccount,
  deleteAccount,
  reconcileAccount,
  reorderAccounts,
  saveTransfer,
  unarchiveAccount,
  updateAccount,
  type AccountInput,
} from '@/features/accounts/data';
import {
  categoryUsage,
  createCategory,
  createMode,
  deleteMode,
  deleteUnusedCategory,
  mergeBlocker,
  mergeCategory,
  modeUsage,
  planMerge,
  reorderCategories,
  setCategoryArchived,
  undoCategoryArchived,
  updateCategory,
} from '@/features/categories/data';

const TZ = 'Asia/Kolkata';
let n = 0;
const id = () => `row-${++n}`;

const profile = (settings: Profile['settings'] = {}): Profile => ({
  id: 'u', display_name: null, timezone: TZ, base_currency: 'INR', number_format: 'indian', month_start_day: 1, week_start: 1,
  upi_id: null, upi_name: null, settings, onboarded_at: null,
});

const input = (over: Partial<AccountInput> = {}): AccountInput => ({
  name: 'HDFC', type: 'bank', currency: 'INR', opening_balance: 1_000_000, opening_date: '2026-11-01', credit_limit: null,
  statement_day: null, due_day: null, institution: null, last4: null, color: 'blue', icon: 'bank', default_mode_id: null,
  include_in_net_worth: true, note: null, ...over,
});

const cat = (over: Partial<Category> & { id: string }): Category => ({
  user_id: 'u', deleted_at: null, parent_id: null, name: over.id, kind: 'expense', icon: 'tag', color: 'gray', budget_type: 'flexible',
  system_key: null, archived: false, position: 0, ...over,
});

const txn = (over: Partial<Transaction> = {}): Transaction => ({
  id: id(), user_id: 'u', deleted_at: null, kind: 'expense', amount: 10_000, currency: 'INR', fx_rate: 1, amount_base: 10_000,
  account_id: null, to_account_id: null, to_amount: null, category_id: null, payee_id: null, payee: null, mode_id: null,
  occurred_at: '2026-11-03T06:00:00Z', note: null, tags: [], status: 'cleared', needs_review: false, source: 'manual',
  recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, exclude_from_budget: false,
  dedupe_key: null, meta: {}, ...over,
});

const line = (over: Partial<TransactionLine> & { transaction_id: string }): TransactionLine => ({
  id: id(), user_id: 'u', deleted_at: null, category_id: null, amount: 100, note: null, position: 0, ...over,
});

const live = () => Object.values(useDB.getState().rows.accounts).filter((a) => !a.deleted_at);
const balanceOf = (accountId: string) => {
  const { rows } = useDB.getState();
  return accountBalances(Object.values(rows.accounts), Object.values(rows.transactions), Object.values(rows.settlements), TZ, 'INR').get(accountId);
};

beforeEach(() => {
  useDB.setState({ userId: 'u', rows: emptyRows(), outbox: [], profile: profile() });
});

describe('accounts', () => {
  it('adds accounts after the last position and keeps every column', () => {
    const a = createAccount(input({ name: 'Cash', type: 'cash', last4: 'abcd', institution: '  ' }));
    const b = createAccount(input({ name: 'Card', type: 'credit_card', opening_balance: -500_000, credit_limit: 5_000_000, statement_day: 18, due_day: 5, last4: '1234' }));
    expect(a.position).toBe(0);
    expect(b.position).toBe(1);
    expect(a.last4).toBeNull(); // not four digits
    expect(a.institution).toBeNull();
    expect(b).toMatchObject({ archived: false, deleted_at: null, user_id: 'u', credit_limit: 5_000_000, statement_day: 18, due_day: 5 });
    const row = useDB.getState().rows.accounts[b.id];
    expect(Object.keys(row).sort()).toEqual(
      ['archived', 'color', 'credit_limit', 'currency', 'default_mode_id', 'deleted_at', 'due_day', 'icon', 'id', 'include_in_net_worth', 'institution', 'last4', 'name', 'note', 'opening_balance', 'opening_date', 'position', 'statement_day', 'type', 'updated_at', 'user_id'].sort(),
    );
  });

  it('card fields only stick to credit cards', () => {
    const a = createAccount(input({ type: 'bank', credit_limit: 9, statement_day: 3, due_day: 9 }));
    expect(a).toMatchObject({ credit_limit: null, statement_day: null, due_day: null });
    updateAccount(a.id, input({ type: 'credit_card', credit_limit: 100_000, statement_day: 3, due_day: 20 }));
    expect(useDB.getState().rows.accounts[a.id]).toMatchObject({ type: 'credit_card', credit_limit: 100_000, due_day: 20 });
  });

  it('balance is opening plus movements from the opening date, and the detail list agrees', () => {
    const a = createAccount(input({ opening_balance: 2_000_000, opening_date: '2026-11-01' }));
    const b = createAccount(input({ name: 'Cash', type: 'cash', opening_balance: 0 }));
    const { rows } = useDB.getState();
    const put = (t: Transaction) => (rows.transactions[t.id] = t);
    put(txn({ account_id: a.id, amount: 25_050, occurred_at: '2026-11-02T04:00:00Z' }));
    put(txn({ account_id: a.id, kind: 'income', amount: 700_000, occurred_at: '2026-11-03T04:00:00Z' }));
    put(txn({ account_id: a.id, to_account_id: b.id, kind: 'transfer', amount: 300_000, occurred_at: '2026-11-04T04:00:00Z' }));
    put(txn({ account_id: a.id, amount: 5_000, occurred_at: '2026-10-20T04:00:00Z' })); // before opening
    useDB.setState({ rows: { ...rows } });
    const want = 2_000_000 - 25_050 + 700_000 - 300_000;
    expect(balanceOf(a.id)).toBe(want);
    const entries = accountEntries(useDB.getState().rows.accounts[a.id], Object.values(useDB.getState().rows.transactions), [], TZ, 'INR');
    expect(entries[0].balanceAfter).toBe(want);
    expect(balanceOf(b.id)).toBe(300_000);
  });

  it('archiving keeps the history, forgets a default, and undoes', () => {
    const a = createAccount(input());
    useDB.setState({ profile: profile({ default_account_id: a.id, default_mode_id: 'm1' }) });
    const undo = archiveAccount(a.id);
    expect(undo.wasDefault).toBe(true);
    expect(useDB.getState().rows.accounts[a.id].archived).toBe(true);
    expect(useDB.getState().profile?.settings.default_account_id).toBeNull();
    expect(useDB.getState().profile?.settings.default_mode_id).toBe('m1');
    unarchiveAccount(a.id, undo);
    expect(useDB.getState().rows.accounts[a.id].archived).toBe(false);
    expect(useDB.getState().profile?.settings.default_account_id).toBe(a.id);
  });

  it('an account with entries cannot be deleted, only one without', () => {
    const a = createAccount(input());
    const b = createAccount(input({ name: 'Spare' }));
    useDB.getState().rows.transactions['t1'] = txn({ id: 't1', account_id: a.id });
    useDB.getState().rows.transactions['t2'] = txn({ id: 't2', kind: 'transfer', account_id: a.id, to_account_id: b.id });
    expect(accountUsage(a.id).total).toBe(2);
    expect(accountUsage(b.id).total).toBe(1); // received a transfer
    expect(deleteAccount(a.id)).toBeNull();
    useDB.getState().rows.transactions['t2'].deleted_at = '2026-11-05T00:00:00Z';
    useDB.getState().rows.transactions['t1'].deleted_at = '2026-11-05T00:00:00Z';
    const stamp = deleteAccount(b.id);
    expect(stamp).toBeTruthy();
    expect(live().map((x) => x.id)).toEqual([a.id]);
    restore('accounts', b.id);
    expect(live()).toHaveLength(2);
  });

  it('renumbers positions when reordered', () => {
    const a = createAccount(input({ name: 'A' }));
    const b = createAccount(input({ name: 'B' }));
    const c = createAccount(input({ name: 'C' }));
    reorderAccounts([c.id, a.id, b.id]);
    const pos = (x: Account) => useDB.getState().rows.accounts[x.id].position;
    expect([pos(c), pos(a), pos(b)]).toEqual([0, 1, 2]);
  });
});

describe('reconcile', () => {
  it('adds one adjustment for the difference and moves only this balance', () => {
    const a = createAccount(input({ opening_balance: 1_000_000 }));
    const before = balanceOf(a.id)!;
    const t = reconcileAccount({ account: a, current: before, target: 1_234_567, base: 'INR', note: 'Statement 5 Nov' });
    expect(t).toMatchObject({ kind: 'adjustment', amount: 234_567, amount_base: 234_567, account_id: a.id, note: 'Statement 5 Nov', category_id: null, needs_review: false });
    expect(balanceOf(a.id)).toBe(1_234_567);
    // negative difference
    const t2 = reconcileAccount({ account: a, current: 1_234_567, target: 1_200_000, base: 'INR' });
    expect(t2?.amount).toBe(-34_567);
    expect(balanceOf(a.id)).toBe(1_200_000);
    expect(t2?.note).toBeTruthy();
  });

  it('does nothing when the balance already matches, and Undo restores the old balance', () => {
    const a = createAccount(input({ opening_balance: 50_000 }));
    expect(reconcileAccount({ account: a, current: 50_000, target: 50_000, base: 'INR' })).toBeNull();
    const t = reconcileAccount({ account: a, current: 50_000, target: 80_000, base: 'INR' })!;
    expect(balanceOf(a.id)).toBe(80_000);
    remove('transactions', t.id);
    expect(balanceOf(a.id)).toBe(50_000);
  });

  it('works for money owed: the card balance is negative', () => {
    const card = createAccount(input({ type: 'credit_card', opening_balance: -1_240_000 }));
    reconcileAccount({ account: card, current: -1_240_000, target: -1_000_000, base: 'INR' });
    expect(balanceOf(card.id)).toBe(-1_000_000);
  });

  it('correctly converts foreign currency reconciliation difference into base paise', () => {
    // JPY (0 minor digits): target is 10,000 JPY, current is 8,000 JPY -> diff = 2,000 JPY.
    // Rate: 0.55 INR/JPY -> diff in base should be 2000 * 0.55 = 1100 INR = 110,000 paise.
    const jpyAccount = createAccount(input({ name: 'JPY Cash', currency: 'JPY', opening_balance: 8000 }));
    const t = reconcileAccount({
      account: jpyAccount,
      current: 8000,
      target: 10000,
      base: 'INR',
      rate: 0.55,
    });
    expect(t).not.toBeNull();
    expect(t?.amount).toBe(2000);
    expect(t?.currency).toBe('JPY');
    expect(t?.amount_base).toBe(110000); // 1100.00 INR = 110000 paise
  });
});

describe('transfers', () => {
  it('moves the same amount out and in, and is not spending', () => {
    const a = createAccount(input({ opening_balance: 1_000_000 }));
    const b = createAccount(input({ name: 'Cash', type: 'cash', opening_balance: 0 }));
    const t = saveTransfer({ from: a, to: b, amount: 200_000, toAmount: null, date: '2026-11-07', today: '2026-11-07', timeZone: TZ, base: 'INR' });
    expect(t).toMatchObject({ kind: 'transfer', amount: 200_000, to_amount: null, category_id: null, mode_id: null, amount_base: 200_000, fx_rate: 1 });
    expect(balanceOf(a.id)).toBe(800_000);
    expect(balanceOf(b.id)).toBe(200_000);
  });

  it('between currencies stores both amounts', () => {
    const inr = createAccount(input({ opening_balance: 2_000_000 }));
    const usd = createAccount(input({ name: 'USD', currency: 'USD', opening_balance: 0 }));
    const t = saveTransfer({ from: inr, to: usd, amount: 832_000, toAmount: 10_000, date: '2026-11-07', today: '2026-11-07', timeZone: TZ, base: 'INR' });
    expect(t).toMatchObject({ amount: 832_000, currency: 'INR', to_amount: 10_000, amount_base: 832_000 });
    expect(balanceOf(inr.id)).toBe(2_000_000 - 832_000);
    expect(balanceOf(usd.id)).toBe(10_000);
    // the other way: USD out, INR in
    const back = saveTransfer({ from: usd, to: inr, amount: 4_000, toAmount: 332_000, date: '2026-11-07', today: '2026-11-07', timeZone: TZ, base: 'INR' });
    expect(back).toMatchObject({ currency: 'USD', amount: 4_000, to_amount: 332_000, amount_base: 332_000 });
    expect(back.fx_rate).toBeCloseTo(83, 6);
    expect(balanceOf(usd.id)).toBe(6_000);
  });

  it('refuses a transfer to the same account, a zero amount, or a missing foreign amount', () => {
    const a = createAccount(input());
    const usd = createAccount(input({ name: 'USD', currency: 'USD' }));
    const base = { date: '2026-11-07', today: '2026-11-07', timeZone: TZ, base: 'INR' };
    expect(() => saveTransfer({ from: a, to: a, amount: 100, toAmount: null, ...base })).toThrow();
    expect(() => saveTransfer({ from: a, to: usd, amount: 0, toAmount: null, ...base })).toThrow();
    expect(() => saveTransfer({ from: a, to: usd, amount: 100, toAmount: null, ...base })).toThrow();
  });

  it('a past date keeps that day', () => {
    const a = createAccount(input());
    const b = createAccount(input({ name: 'B' }));
    const t = saveTransfer({ from: a, to: b, amount: 100, toAmount: null, date: '2026-11-02', today: '2026-11-07', timeZone: TZ, base: 'INR' });
    expect(t.occurred_at.slice(0, 10) >= '2026-11-01' && t.occurred_at.slice(0, 10) <= '2026-11-02').toBe(true);
  });
});

describe('categories', () => {
  function seed() {
    const { rows } = useDB.getState();
    const add = (c: Category) => (rows.categories[c.id] = c);
    add(cat({ id: 'food', name: 'Food', position: 0 }));
    add(cat({ id: 'delivery', name: 'Delivery', parent_id: 'food', position: 0 }));
    add(cat({ id: 'chai', name: 'Chai', parent_id: 'food', position: 1 }));
    add(cat({ id: 'eating', name: 'Eating out', parent_id: 'food', position: 2 }));
    add(cat({ id: 'shopping', name: 'Shopping', position: 1 }));
    add(cat({ id: 'salary', name: 'Salary', kind: 'income', position: 0 }));
    const t = (over: Partial<Transaction>) => (rows.transactions[over.id!] = txn(over));
    t({ id: 't1', category_id: 'delivery' });
    t({ id: 't2', category_id: 'delivery' });
    t({ id: 't3', category_id: 'chai' });
    t({ id: 't4', category_id: 'shopping' });
    t({ id: 't5', category_id: 'delivery', deleted_at: '2026-11-01T00:00:00Z' });
    rows.transaction_lines['l1'] = line({ id: 'l1', transaction_id: 't4', category_id: 'delivery' });
    rows.payees['p1'] = { id: 'p1', user_id: 'u', deleted_at: null, name: 'Swiggy', match_key: 'swiggy', aliases: [], category_id: 'delivery', mode_id: null, account_id: null, use_count: 3, last_used_at: null } satisfies Payee;
    rows.budgets['b1'] = { id: 'b1', user_id: 'u', deleted_at: null, category_id: 'delivery', amount: 300_000, rollover: false, starts_on: '2026-11-01' } satisfies Budget;
    rows.budgets['b2'] = { id: 'b2', user_id: 'u', deleted_at: null, category_id: 'eating', amount: 500_000, rollover: false, starts_on: '2026-11-01' } satisfies Budget;
    useDB.setState({ rows: { ...rows } });
  }

  const cid = (tid: string) => useDB.getState().rows.transactions[tid].category_id;

  it('counts live transactions and split lines, with and without subcategories', () => {
    seed();
    expect(categoryUsage('delivery')).toEqual({ transactions: 2, lines: 1, total: 3 });
    expect(categoryUsage('food')).toEqual({ transactions: 0, lines: 0, total: 0 });
    expect(categoryUsage('food', true).total).toBe(4);
  });

  it('shows the count first, then moves transactions, lines, payee memory and the budget in one undoable step', () => {
    seed();
    const plan = planMerge('delivery', 'eating')!;
    expect(plan.counts).toEqual({ transactions: 2, lines: 1, budgets: 0, others: 1, subcategories: 0 });
    const res = mergeCategory('delivery', 'eating')!;
    expect(cid('t1')).toBe('eating');
    expect(cid('t2')).toBe('eating');
    expect(cid('t3')).toBe('chai');
    expect(useDB.getState().rows.transaction_lines['l1'].category_id).toBe('eating');
    expect(useDB.getState().rows.payees['p1'].category_id).toBe('eating');
    expect(useDB.getState().rows.categories['delivery'].deleted_at).toBeTruthy();
    // the target already has a budget, so the source's goes with the category
    expect(useDB.getState().rows.budgets['b2'].category_id).toBe('eating');
    expect(useDB.getState().rows.budgets['b1'].deleted_at).toBe(useDB.getState().rows.categories['delivery'].deleted_at);
    // soft-deleted transactions are left alone
    expect(cid('t5')).toBe('delivery');

    res.undo();
    expect(cid('t1')).toBe('delivery');
    expect(cid('t2')).toBe('delivery');
    expect(useDB.getState().rows.transaction_lines['l1'].category_id).toBe('delivery');
    expect(useDB.getState().rows.payees['p1'].category_id).toBe('delivery');
    expect(useDB.getState().rows.categories['delivery'].deleted_at).toBeNull();
    expect(useDB.getState().rows.budgets['b1'].deleted_at).toBeNull();
    expect(useDB.getState().rows.budgets['b2'].deleted_at).toBeNull();
  });

  it('the source budget moves when the target has none', () => {
    seed();
    const res = mergeCategory('delivery', 'chai')!;
    expect(res.plan.counts.budgets).toBe(1);
    expect(useDB.getState().rows.budgets['b1']).toMatchObject({ category_id: 'chai', deleted_at: null });
    res.undo();
    expect(useDB.getState().rows.budgets['b1'].category_id).toBe('delivery');
  });

  it('merging a parent keeps its subcategories under the target, or absorbs them', () => {
    seed();
    const keep = mergeCategory('food', 'shopping', 'keep')!;
    expect(useDB.getState().rows.categories['chai'].parent_id).toBe('shopping');
    expect(useDB.getState().rows.categories['chai'].deleted_at).toBeNull();
    expect(cid('t3')).toBe('chai');
    keep.undo();
    expect(useDB.getState().rows.categories['chai'].parent_id).toBe('food');
    expect(useDB.getState().rows.categories['food'].deleted_at).toBeNull();

    const absorb = mergeCategory('food', 'shopping', 'absorb')!;
    expect(cid('t1')).toBe('shopping');
    expect(cid('t3')).toBe('shopping');
    expect(useDB.getState().rows.categories['chai'].deleted_at).toBeTruthy();
    expect(absorb.plan.counts.transactions).toBe(3);
    absorb.undo();
    expect(cid('t1')).toBe('delivery');
    expect(cid('t3')).toBe('chai');
    expect(useDB.getState().rows.categories['chai'].deleted_at).toBeNull();
  });

  it('into a subcategory always takes the subcategories along', () => {
    seed();
    const plan = planMerge('shopping', 'delivery', 'keep')!;
    expect(plan.children).toBe('absorb');
  });

  it('refuses nonsense merges', () => {
    seed();
    expect(mergeBlocker('food', 'food')).toMatch(/different/);
    expect(mergeBlocker('food', 'salary')).toMatch(/Expense/);
    expect(mergeBlocker('salary', 'food')).toMatch(/Income/);
    expect(mergeBlocker('food', 'delivery')).toMatch(/own subcategory/);
    expect(mergeCategory('food', 'delivery')).toBeNull();
    expect(planMerge('food', 'nope')).toBeNull();
    // a subcategory can merge up into its parent
    expect(mergeBlocker('delivery', 'food')).toBeNull();
  });

  it('only deletes a category nothing uses', () => {
    seed();
    expect(deleteUnusedCategory('delivery')).toBeNull();
    expect(deleteUnusedCategory('food')).toBeNull(); // a subcategory is in use
    expect(deleteUnusedCategory('eating')).toBeTruthy();
    expect(useDB.getState().rows.categories['eating'].deleted_at).toBeTruthy();
    restore('categories', 'eating');
    expect(useDB.getState().rows.categories['eating'].deleted_at).toBeNull();
    // a parent with nothing in it or under it goes, taking its empty subcategories along
    const parent = createCategory({ name: 'Empty', kind: 'expense', parent_id: null, icon: 'tag', color: 'gray', budget_type: 'flexible' });
    const kid = createCategory({ name: 'Empty kid', kind: 'expense', parent_id: parent.id, icon: 'tag', color: 'gray', budget_type: 'flexible' });
    expect(deleteUnusedCategory(parent.id)).toBeTruthy();
    expect(useDB.getState().rows.categories[kid.id].deleted_at).toBe(useDB.getState().rows.categories[parent.id].deleted_at);
  });

  it('archives a category with its subcategories, restores a child with its parent, and undoes', () => {
    seed();
    const ids = setCategoryArchived('food', true);
    expect(ids.sort()).toEqual(['chai', 'delivery', 'eating', 'food']);
    expect(useDB.getState().rows.categories['chai'].archived).toBe(true);
    const back = setCategoryArchived('chai', false);
    expect(back.sort()).toEqual(['chai', 'food']);
    expect(useDB.getState().rows.categories['food'].archived).toBe(false);
    undoCategoryArchived(back, false);
    expect(useDB.getState().rows.categories['food'].archived).toBe(true);
    undoCategoryArchived(ids, true);
    expect(Object.values(useDB.getState().rows.categories).some((c) => c.archived)).toBe(false);
    // transactions are untouched by archiving
    expect(cid('t1')).toBe('delivery');
  });

  it('creates at the end of its siblings, edits without changing kind or place, and reorders', () => {
    seed();
    const a = createCategory({ name: ' Gym ', kind: 'expense', parent_id: null, icon: 'barbell', color: 'red', budget_type: 'fixed' });
    expect(a.position).toBe(2);
    expect(a.name).toBe('Gym');
    const sub = createCategory({ name: 'Mess', kind: 'expense', parent_id: 'food', icon: 'bowl-food', color: 'orange', budget_type: 'flexible' });
    expect(sub.position).toBe(3);
    updateCategory(a.id, { name: 'Gym & fitness', icon: 'barbell', color: 'purple', budget_type: 'flexible' });
    expect(useDB.getState().rows.categories[a.id]).toMatchObject({ name: 'Gym & fitness', color: 'purple', kind: 'expense', parent_id: null });
    reorderCategories([a.id, 'shopping', 'food']);
    const pos = (i: string) => useDB.getState().rows.categories[i].position;
    expect([pos(a.id), pos('shopping'), pos('food')]).toEqual([0, 1, 2]);
  });
});

describe('payment modes', () => {
  it('adds custom modes, and deletes only unused custom ones', () => {
    const m = createMode(' Gift card ', 'gift');
    expect(m).toMatchObject({ key: 'custom', name: 'Gift card', position: 0 });
    expect(deleteMode(m.id)).toBeTruthy();
    const used = createMode('EMI card', 'credit-card');
    useDB.getState().rows.transactions['t'] = txn({ id: 't', mode_id: used.id });
    expect(modeUsage(used.id).total).toBe(1);
    expect(deleteMode(used.id)).toBeNull();
    const builtin = { ...createMode('UPI', 'qr-code'), key: 'upi' as const };
    useDB.getState().rows.payment_modes[builtin.id] = builtin;
    expect(deleteMode(builtin.id)).toBeNull();
  });
});
