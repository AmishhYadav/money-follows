import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Profile, Share, Transaction } from '@core/types.ts';
import { emptyRows, markSending, useDB } from '@/data/store';
import { draftFromPrefill, saveDraft, slotProblem, undoSaved, type Draft, type DraftEnv } from '@/features/quickadd/data';
import { quickAddSlots } from '@/features/quickadd/slots';
import { prefillFromTemplate, saveTemplate, templateName } from '@/features/quickadd/templates';
import { MAX_RECEIPT_BYTES, receiptAttempts } from '@/features/quickadd/receipts';

const TZ = 'Asia/Kolkata';
const TODAY = '2026-11-05';
const NOW = new Date('2026-11-05T08:00:00Z'); // 13:30 IST

const profile: Profile = {
  id: 'u', display_name: null, timezone: TZ, base_currency: 'INR', number_format: 'indian', month_start_day: 1, week_start: 1,
  upi_id: null, upi_name: null, settings: {}, onboarded_at: '2026-01-01T00:00:00Z',
};

const draft = (over: Partial<Draft> = {}): Draft => ({
  kind: 'expense', amount: 24000, currency: 'INR', category_id: 'food', account_id: 'hdfc', to_account_id: null, mode_id: 'upi',
  payee: 'Swiggy', note: '', date: TODAY, exclude_from_budget: false, ...over,
});

const opts = { today: TODAY, timeZone: TZ, now: NOW };
const state = () => useDB.getState();

beforeEach(() => {
  markSending(null);
  useDB.setState({ userId: 'u', profile, rows: emptyRows(), outbox: [] });
});
afterEach(() => {
  for (const k of Object.keys(quickAddSlots)) delete quickAddSlots[k as keyof typeof quickAddSlots];
});

describe('saveDraft', () => {
  it('writes the transaction with every column and remembers the payee, account and mode', () => {
    const { txn } = saveDraft(draft({ tags: ['hostel'] }), opts);
    const row = state().rows.transactions[txn.id];
    expect(row).toMatchObject({
      kind: 'expense', amount: 24000, amount_base: 24000, fx_rate: 1, currency: 'INR', category_id: 'food', account_id: 'hdfc',
      mode_id: 'upi', payee: 'Swiggy', tags: ['hostel'], status: 'cleared', needs_review: false, source: 'manual', my_share: null,
      deleted_at: null, user_id: 'u', occurred_at: NOW.toISOString(),
    });
    const payees = Object.values(state().rows.payees);
    expect(payees).toHaveLength(1);
    expect(payees[0]).toMatchObject({ match_key: 'swiggy', category_id: 'food', use_count: 1 });
    expect(row.payee_id).toBe(payees[0].id);
    expect(state().profile?.settings).toMatchObject({ default_account_id: 'hdfc', default_mode_id: 'upi' });
  });

  it('a second save for the same payee bumps its use count instead of adding another', () => {
    saveDraft(draft(), opts);
    saveDraft(draft({ payee: 'SWIGGY Ltd.', category_id: 'groceries' }), opts);
    const payees = Object.values(state().rows.payees);
    expect(payees).toHaveLength(1);
    expect(payees[0]).toMatchObject({ use_count: 2, category_id: 'groceries' });
  });

  it('a transfer carries no category, mode or payee memory', () => {
    const { txn } = saveDraft(draft({ kind: 'transfer', to_account_id: 'cash', payee: 'ignored', category_id: 'food' }), opts);
    expect(txn).toMatchObject({ kind: 'transfer', to_account_id: 'cash', category_id: null, mode_id: null, payee_id: null });
    expect(Object.keys(state().rows.payees)).toHaveLength(0);
  });

  it('automatically calculates to_amount for cross-currency transfers', () => {
    useDB.setState((s) => ({
      rows: {
        ...s.rows,
        accounts: {
          usd_acc: {
            id: 'usd_acc', user_id: 'u', name: 'US Bank', type: 'bank', currency: 'USD',
            opening_balance: 10000, opening_date: '2026-01-01', credit_limit: null, statement_day: null,
            due_day: null, institution: null, last4: null, color: 'blue', icon: 'bank',
            default_mode_id: null, include_in_net_worth: true, archived: false, position: 0,
            note: null, deleted_at: null,
          },
          inr_acc: {
            id: 'inr_acc', user_id: 'u', name: 'HDFC', type: 'bank', currency: 'INR',
            opening_balance: 500000, opening_date: '2026-01-01', credit_limit: null, statement_day: null,
            due_day: null, institution: null, last4: null, color: 'blue', icon: 'bank',
            default_mode_id: null, include_in_net_worth: true, archived: false, position: 1,
            note: null, deleted_at: null,
          },
        },
      },
    }));

    const { txn } = saveDraft(draft({
      kind: 'transfer',
      account_id: 'usd_acc',
      to_account_id: 'inr_acc',
      currency: 'USD',
      amount: 1000,
      fx_rate: 84.1,
    }), opts);

    expect(txn.kind).toBe('transfer');
    expect(txn.account_id).toBe('usd_acc');
    expect(txn.to_account_id).toBe('inr_acc');
    expect(txn.amount).toBe(1000);
    expect(txn.to_amount).toBe(84100);
  });

  it('preserves existing custom to_amount when editing a transfer without altering accounts or amount', () => {
    const existingTxn: Transaction = {
      id: 'tx-transfer-1',
      user_id: 'u',
      deleted_at: null,
      kind: 'transfer',
      amount: 1000,
      currency: 'USD',
      fx_rate: 84.1,
      amount_base: 84100,
      account_id: 'usd_acc',
      to_account_id: 'inr_acc',
      to_amount: 85000, // Custom bank credit
      category_id: null,
      payee_id: null,
      payee: null,
      mode_id: null,
      occurred_at: '2026-11-05T08:00:00.000Z',
      note: 'Wire transfer',
      tags: [],
      status: 'cleared',
      needs_review: false,
      source: 'manual',
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      exclude_from_budget: false,
      dedupe_key: null,
      meta: {},
    };

    useDB.setState((s) => ({
      rows: {
        ...s.rows,
        accounts: {
          usd_acc: {
            id: 'usd_acc', user_id: 'u', name: 'US Bank', type: 'bank', currency: 'USD',
            opening_balance: 10000, opening_date: '2026-01-01', credit_limit: null, statement_day: null,
            due_day: null, institution: null, last4: null, color: 'blue', icon: 'bank',
            default_mode_id: null, include_in_net_worth: true, archived: false, position: 0,
            note: null, deleted_at: null,
          },
          inr_acc: {
            id: 'inr_acc', user_id: 'u', name: 'HDFC', type: 'bank', currency: 'INR',
            opening_balance: 500000, opening_date: '2026-01-01', credit_limit: null, statement_day: null,
            due_day: null, institution: null, last4: null, color: 'blue', icon: 'bank',
            default_mode_id: null, include_in_net_worth: true, archived: false, position: 1,
            note: null, deleted_at: null,
          },
        },
        transactions: {
          ...s.rows.transactions,
          [existingTxn.id]: existingTxn,
        },
      },
    }));

    const prefilled = draftFromPrefill({ editId: existingTxn.id }, {
      today: opts.today,
      timeZone: opts.timeZone,
      baseCurrency: 'INR',
      txns: { [existingTxn.id]: existingTxn },
      defaults: { accountId: 'usd_acc', toAccountId: 'inr_acc', modeId: null },
    });

    expect(prefilled.to_amount).toBe(85000);

    // Edit only the note
    const { txn } = saveDraft({ ...prefilled, note: 'Updated wire transfer' }, { ...opts, editId: existingTxn.id });
    expect(txn.to_amount).toBe(85000);
    expect(txn.note).toBe('Updated wire transfer');

    // If amount changes, the sheet drops the stale arriving amount and to_amount is recomputed
    const { txn: txnRecomputed } = saveDraft({ ...prefilled, amount: 2000, to_amount: null }, { ...opts, editId: existingTxn.id });
    expect(txnRecomputed.to_amount).toBe(168200);

    // If amount changes AND user explicitly provides a custom to_amount, the custom to_amount is preserved
    const { txn: txnCustomToAmount } = saveDraft(
      { ...prefilled, amount: 2000, to_amount: 170000 },
      { ...opts, editId: existingTxn.id },
    );
    expect(txnCustomToAmount.to_amount).toBe(170000);
  });

  it('a backdated entry keeps the current clock time on that day', () => {
    const { txn } = saveDraft(draft({ date: '2026-11-03' }), opts);
    expect(txn.occurred_at).toBe('2026-11-03T08:00:00.000Z');
  });

  it('converts a foreign amount with the rate, exactly', () => {
    const { txn } = saveDraft(draft({ currency: 'USD', amount: 1250, fx_rate: 83.2 }), opts);
    expect(txn).toMatchObject({ currency: 'USD', fx_rate: 83.2, amount: 1250, amount_base: 104000 });
  });

  it('writes the transaction and every slot row in ONE putAll', () => {
    quickAddSlots.split = {
      Field: () => null,
      patchTxn: (v) => ({ my_share: (v as { mine: number }).mine, group_id: 'goa' }),
      rows: (v, txn) =>
        (v as { shares: number[] }).shares.map((amount, i): ['shares', Share] => [
          'shares', { id: `s${i}`, user_id: 'u', deleted_at: null, transaction_id: txn.id, person_id: i ? `p${i}` : null, amount },
        ]),
    };
    const saved = saveDraft(draft({ amount: 90000, slots: { split: { mine: 30000, shares: [30000, 30000, 30000] } } }), opts);
    expect(saved.txn).toMatchObject({ my_share: 30000, group_id: 'goa' });
    expect(Object.keys(state().rows.shares).sort()).toEqual(['s0', 's1', 's2']);
    // One putAll stamps every row with the same moment.
    const stamps = new Set([state().rows.transactions[saved.txn.id].updated_at, ...Object.values(state().rows.shares).map((s) => s.updated_at)]);
    expect(stamps.size).toBe(1);
    expect(saved.entries.map(([t]) => t)).toEqual(['transactions', 'shares', 'shares', 'shares']);
  });

  it('a slot validation message blocks Save', () => {
    quickAddSlots.split = { Field: () => null, validate: (_v, d) => (d.amount < 100 ? 'Shares must add up to the total' : null) };
    expect(slotProblem(draft({ amount: 50, slots: { split: {} } }))).toBe('Shares must add up to the total');
    expect(slotProblem(draft({ amount: 500, slots: { split: {} } }))).toBeNull();
    expect(slotProblem(draft({ slots: {} }))).toBeNull(); // an empty slot is not validated
  });
});

describe('editing', () => {
  it('keeps occurred_at unless the date changed, and re-applies payee memory', () => {
    const first = saveDraft(draft({ date: '2026-11-03' }), opts);
    const kept = saveDraft(draft({ date: '2026-11-03', amount: 30000, category_id: 'eatout' }), { ...opts, editId: first.txn.id, now: new Date('2026-11-05T12:00:00Z') });
    expect(kept.txn.id).toBe(first.txn.id);
    expect(kept.txn.occurred_at).toBe(first.txn.occurred_at);
    expect(kept.txn.amount).toBe(30000);
    expect(Object.values(state().rows.payees)[0]).toMatchObject({ category_id: 'eatout', use_count: 2 });
    const moved = saveDraft(draft({ date: '2026-11-01' }), { ...opts, editId: first.txn.id });
    expect(moved.txn.occurred_at).toBe('2026-11-01T08:00:00.000Z');
    expect(Object.keys(state().rows.transactions)).toHaveLength(1);
  });

  it('editing a review-inbox row accepts it and keeps its source', () => {
    const first = saveDraft(draft(), opts);
    useDB.setState((s) => ({ rows: { ...s.rows, transactions: { [first.txn.id]: { ...first.txn, needs_review: true, source: 'sms' as const, meta: { via: 'sms' } } } } }));
    const edited = saveDraft(draft({ category_id: 'groceries' }), { ...opts, editId: first.txn.id });
    expect(edited.txn).toMatchObject({ needs_review: false, source: 'sms', meta: { via: 'sms' }, category_id: 'groceries' });
  });

  it('Undo of an edit puts the old values back; Undo of an add removes it and what came with it', () => {
    quickAddSlots.split = {
      Field: () => null,
      rows: (_v, txn) => [['shares', { id: 's1', user_id: 'u', deleted_at: null, transaction_id: txn.id, person_id: null, amount: 1 }]],
    };
    const added = saveDraft(draft({ slots: { split: {} } }), opts);
    const edited = saveDraft(draft({ amount: 99900 }), { ...opts, editId: added.txn.id });
    undoSaved(edited);
    expect(state().rows.transactions[added.txn.id].amount).toBe(24000);
    undoSaved(added);
    expect(state().rows.transactions[added.txn.id].deleted_at).toBeTruthy();
    expect(state().rows.shares.s1.deleted_at).toBeTruthy(); // cascaded with the transaction
  });
});

describe('draftFromPrefill', () => {
  const sample: Transaction = {
    id: 'a', user_id: 'u', deleted_at: null, kind: 'expense', amount: 5000, currency: 'INR', fx_rate: 1, amount_base: 5000, account_id: 'cash',
    to_account_id: null, to_amount: null, category_id: 'tea', payee_id: null, payee: 'Tea stall', mode_id: 'cashm', occurred_at: '2026-10-30T10:00:00Z',
    note: 'With friends', tags: ['chai'], status: 'pending', needs_review: false, source: 'manual', recurring_id: null, goal_id: null, group_id: null,
    paid_by_person_id: null, my_share: null, exclude_from_budget: true, dedupe_key: null, meta: {},
  };
  const env: DraftEnv = { today: TODAY, timeZone: TZ, baseCurrency: 'INR', txns: { a: sample }, defaults: { accountId: 'hdfc', toAccountId: 'cash', modeId: 'upi' } };

  it('starts from the remembered defaults', () => {
    expect(draftFromPrefill(null, env)).toMatchObject({ kind: 'expense', amount: 0, account_id: 'hdfc', mode_id: 'upi', date: TODAY, tags: [], status: 'cleared' });
  });
  it('an edit shows the saved values and their date', () => {
    expect(draftFromPrefill({ editId: 'a' }, env)).toMatchObject({
      amount: 5000, category_id: 'tea', account_id: 'cash', mode_id: 'cashm', payee: 'Tea stall', note: 'With friends', tags: ['chai'],
      status: 'pending', exclude_from_budget: true, date: '2026-10-30',
    });
  });
  it('a duplicate is dated today', () => {
    expect(draftFromPrefill({ duplicateOf: 'a' }, env)).toMatchObject({ amount: 5000, payee: 'Tea stall', date: TODAY });
  });
  it('the prefill wins over the source, and an account of null stays null', () => {
    expect(draftFromPrefill({ editId: 'a', amount: 9900, account_id: null }, env)).toMatchObject({ amount: 9900, account_id: null, payee: 'Tea stall' });
  });
  it('a transfer has no category and no mode', () => {
    expect(draftFromPrefill({ kind: 'transfer', category_id: 'x', mode_id: 'y' }, env)).toMatchObject({ category_id: null, mode_id: null, to_account_id: 'cash' });
  });
});

describe('favourites', () => {
  it('saves a template from a draft and turns it back into a prefill', () => {
    const t = saveTemplate(draft({ payee: 'Chai', amount: 2000, tags: ['x'] }), templateName({ payee: 'Chai', note: '' }, 'Food'), 0);
    expect(state().rows.templates[t.id]).toMatchObject({ name: 'Chai', kind: 'expense', amount: 2000, category_id: 'food', payee: 'Chai', tags: ['x'] });
    expect(prefillFromTemplate(t)).toMatchObject({ kind: 'expense', amount: 2000, category_id: 'food', payee: 'Chai', mode_id: 'upi' });
  });
});

describe('receipt compression plan', () => {
  it('starts within 1600px and only shrinks', () => {
    const a = receiptAttempts(4032, 3024);
    expect(Math.max(a[0].width, a[0].height)).toBe(1600);
    expect(a[0].width / a[0].height).toBeCloseTo(4032 / 3024, 2);
    for (let i = 1; i < a.length; i++) expect(a[i].width * a[i].height).toBeLessThanOrEqual(a[i - 1].width * a[i - 1].height);
    expect(MAX_RECEIPT_BYTES).toBe(300 * 1024);
  });
  it('never upscales a small photo', () => {
    expect(receiptAttempts(800, 600)[0]).toMatchObject({ width: 800, height: 600 });
  });
});
