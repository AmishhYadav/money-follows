import { describe, expect, it } from 'vitest';
import {
  applyRules,
  matchPayeeMemory,
  matchRule,
  previewRuleBatch,
} from '../supabase/functions/_shared/core/rules.ts';
import type { Rule, Transaction, UUID } from '../supabase/functions/_shared/core/types.ts';

const USER_ID = '00000000-0000-0000-0000-000000000001' as UUID;

function makeRule(partial: Partial<Rule> & { id: string; name: string }): Rule {
  return {
    id: partial.id as UUID,
    user_id: USER_ID,
    name: partial.name,
    match: partial.match ?? 'all',
    conditions: partial.conditions ?? [],
    actions: partial.actions ?? {},
    priority: partial.priority ?? 10,
    enabled: partial.enabled ?? true,
    applied_count: 0,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    deleted_at: partial.deleted_at ?? null,
  };
}

describe('core/rules — condition matching, priority order, and manual category protection', () => {
  it('matches all and any conditions across payee, note, amount, source, kind, account, mode', () => {
    const foodRule = makeRule({
      id: 'r-food',
      name: 'Swiggy or Zomato',
      match: 'any',
      conditions: [
        { field: 'payee', op: 'contains', value: 'swiggy' },
        { field: 'payee', op: 'contains', value: 'zomato' },
      ],
      actions: { category_id: 'cat-food' as UUID, mark_reviewed: true },
    });

    expect(
      matchRule(foodRule, { amount: 24000, payee: 'Swiggy Instamart', kind: 'expense' }),
    ).toBe(true);
    expect(
      matchRule(foodRule, { amount: 31000, payee: 'Zomato Order', kind: 'expense' }),
    ).toBe(true);
    expect(
      matchRule(foodRule, { amount: 50000, payee: 'Bigbasket', kind: 'expense' }),
    ).toBe(false);

    const smallSmsRule = makeRule({
      id: 'r-small-sms',
      name: 'Small SMS under ₹100',
      match: 'all',
      conditions: [
        { field: 'source', op: 'is', value: 'sms' },
        { field: 'amount', op: 'lt', value: 10000 },
      ],
      actions: { category_id: 'cat-chai' as UUID, tags_add: ['micro'] },
    });

    expect(
      matchRule(smallSmsRule, { amount: 4000, source: 'sms', payee: 'Tea' }),
    ).toBe(true);
    expect(
      matchRule(smallSmsRule, { amount: 15000, source: 'sms', payee: 'Tea' }),
    ).toBe(false);
    expect(
      matchRule(smallSmsRule, { amount: 4000, source: 'manual', payee: 'Tea' }),
    ).toBe(false);
  });

  it('supports between, starts_with, ends_with, and uncategorised category checks', () => {
    const midRule = makeRule({
      id: 'r-mid',
      name: 'Mid-range metro',
      match: 'all',
      conditions: [
        { field: 'amount', op: 'between', value: [2000, 10000] },
        { field: 'payee', op: 'starts_with', value: 'bengaluru' },
        { field: 'note', op: 'ends_with', value: 'pass' },
        { field: 'category', op: 'is', value: '' },
      ],
      actions: { category_id: 'cat-metro' as UUID },
    });

    expect(
      matchRule(midRule, {
        amount: 6000,
        payee: 'Bengaluru Metro',
        note: 'Daily pass',
        category_id: null,
      }),
    ).toBe(true);

    expect(
      matchRule(midRule, {
        amount: 6000,
        payee: 'Bengaluru Metro',
        note: 'Daily pass',
        category_id: 'cat-existing' as UUID,
      }),
    ).toBe(false);
  });

  it('never overwrites a category set by hand, while still applying non-category actions like tags', () => {
    const rule = makeRule({
      id: 'r-1',
      name: 'Swiggy rule',
      conditions: [{ field: 'payee', op: 'contains', value: 'swiggy' }],
      actions: {
        category_id: 'cat-food' as UUID,
        tags_add: ['delivery'],
        mark_reviewed: true,
      },
    });

    // User already picked 'cat-groceries' by hand
    const res = applyRules([rule], {
      amount: 55000,
      payee: 'Swiggy Instamart',
      category_id: 'cat-groceries' as UUID,
      tags: ['weekly'],
      needs_review: true,
    });

    expect(res.target.category_id).toBe('cat-groceries');
    expect(res.target.tags).toEqual(['weekly', 'delivery']);
    expect(res.target.needs_review).toBe(false);
  });

  it('runs rules in priority order and lets higher-priority rule win category assignment', () => {
    const lowPriorityRule = makeRule({
      id: 'r-low',
      name: 'Generic Swiggy',
      priority: 20,
      conditions: [{ field: 'payee', op: 'contains', value: 'swiggy' }],
      actions: { category_id: 'cat-food' as UUID, tags_add: ['swiggy'] },
    });
    const highPriorityRule = makeRule({
      id: 'r-high',
      name: 'Swiggy Instamart Groceries',
      priority: 5,
      conditions: [{ field: 'payee', op: 'contains', value: 'instamart' }],
      actions: { category_id: 'cat-groceries' as UUID, tags_add: ['groceries'] },
    });

    const res = applyRules([lowPriorityRule, highPriorityRule], {
      amount: 82000,
      payee: 'Swiggy Instamart',
      category_id: null,
      tags: [],
    });

    expect(res.target.category_id).toBe('cat-groceries');
    expect(res.target.tags).toEqual(['groceries', 'swiggy']);
    expect(res.matchedRuleIds).toEqual(['r-high', 'r-low']);
  });

  it('previews batch changes across transactions and skips already-categorised entries', () => {
    const rule = makeRule({
      id: 'r-food',
      name: 'Swiggy → Food',
      conditions: [{ field: 'payee', op: 'contains', value: 'swiggy' }],
      actions: { category_id: 'cat-food' as UUID },
    });

    const baseTxn: Transaction = {
      id: 'tx-1' as UUID,
      user_id: USER_ID,
      kind: 'expense',
      amount: 24000,
      currency: 'INR',
      fx_rate: 1,
      amount_base: 24000,
      account_id: 'acct-1' as UUID,
      to_account_id: null,
      to_amount: null,
      category_id: null,
      payee_id: null,
      mode_id: null,
      occurred_at: '2026-11-07T12:00:00.000Z',
      payee: 'Swiggy',
      note: '',
      tags: [],
      status: 'cleared',
      recurring_id: null,
      goal_id: null,
      group_id: null,
      paid_by_person_id: null,
      my_share: null,
      source: 'sms',
      needs_review: true,
      exclude_from_budget: false,
      dedupe_key: null,
      meta: {},
      created_at: '2026-11-07T00:00:00Z',
      updated_at: '2026-11-07T00:00:00Z',
      deleted_at: null,
    };

    const manualTxn: Transaction = {
      ...baseTxn,
      id: 'tx-2' as UUID,
      category_id: 'cat-manual' as UUID,
    };

    const preview = previewRuleBatch([rule], [baseTxn, manualTxn]);
    expect(preview).toHaveLength(1);
    expect(preview[0].transaction.id).toBe('tx-1');
    expect(preview[0].after.category_id).toBe('cat-food');
  });

  it('matches payee memory by name or alias', () => {
    const payees = [
      {
        id: 'p-1' as UUID,
        name: 'Bengaluru Metro',
        aliases: ['bmrc', 'namma metro'],
        category_id: 'cat-metro' as UUID,
        mode_id: 'mode-upi' as UUID,
        deleted_at: null,
      },
    ];
    expect(matchPayeeMemory(payees, 'BMRC UPI')?.name).toBe('Bengaluru Metro');
    expect(matchPayeeMemory(payees, 'Unknown Shop')).toBeNull();
  });

  it('a null-payee row keeps null semantics: no phantom payee null -> \'\' change', () => {
    const rule = makeRule({
      id: 'r-note',
      name: 'Note says swiggy',
      conditions: [{ field: 'note', op: 'contains', value: 'swiggy' }],
      actions: { category_id: 'cat-food' as UUID },
    });
    const txn = {
      id: 'tx-null', user_id: USER_ID, kind: 'expense', amount: 24000, currency: 'INR', fx_rate: 1, amount_base: 24000,
      account_id: null, to_account_id: null, to_amount: null, category_id: null, payee_id: null, mode_id: null,
      occurred_at: '2026-11-07T12:00:00.000Z', payee: null, note: 'swiggy order', tags: [], status: 'cleared',
      recurring_id: null, goal_id: null, group_id: null, paid_by_person_id: null, my_share: null, source: 'manual',
      needs_review: false, exclude_from_budget: false, dedupe_key: null, meta: {},
      created_at: '2026-11-07T00:00:00Z', updated_at: '2026-11-07T00:00:00Z', deleted_at: null,
    } as unknown as Transaction;
    const preview = previewRuleBatch([rule], [txn]);
    expect(preview).toHaveLength(1);
    expect(preview[0].after).toEqual({ category_id: 'cat-food' });
    expect('payee' in preview[0].after).toBe(false);
    expect('payee' in preview[0].before).toBe(false);

    // A rule that really sets the payee reports the change with null as the "before".
    const setPayee = makeRule({
      id: 'r-set',
      name: 'Set payee',
      conditions: [{ field: 'note', op: 'contains', value: 'swiggy' }],
      actions: { payee: 'Swiggy' },
    });
    const p2 = previewRuleBatch([setPayee], [txn]);
    expect(p2[0].before.payee).toBeNull();
    expect(p2[0].after.payee).toBe('Swiggy');
  });

  it('payee memory needs whole words and 3+ characters: "Ola" is not inside "Coca Cola Zero"', () => {
    const mk = (name: string, aliases: string[] = []) => ({
      id: `p-${name}` as UUID, name, aliases, category_id: null, mode_id: null, deleted_at: null,
    });
    const ola = mk('Ola');
    expect(matchPayeeMemory([ola], 'Coca Cola Zero')).toBeNull();
    expect(matchPayeeMemory([ola], 'OLA cabs ride')?.name).toBe('Ola');
    expect(matchPayeeMemory([ola], 'ola')?.name).toBe('Ola');
    // Too short to match inside a longer phrase, name or alias.
    expect(matchPayeeMemory([mk('OK')], 'Book my show')).toBeNull();
    expect(matchPayeeMemory([mk('Metro', ['bm'])], 'bm cab')).toBeNull();
    // Whole word survives punctuation.
    expect(matchPayeeMemory([mk('Swiggy')], 'UPI-SWIGGY-123456')?.name).toBe('Swiggy');
  });
});
