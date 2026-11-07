import { describe, expect, it } from 'vitest';
import { parseQuickText } from '../supabase/functions/_shared/core/quicktext.ts';
import { applyRules, type RuleTarget } from '../supabase/functions/_shared/core/rules.ts';
import { spendParts, incomeOf } from '../supabase/functions/_shared/core/ledger.ts';
import { splitAmount, myShareOf, equalDraft, shareRows, ME } from '../supabase/functions/_shared/core/splits.ts';
import { personBalances } from '../supabase/functions/_shared/core/people.ts';
import { simplifyDebts } from '../supabase/functions/_shared/core/simplify.ts';
import { upiLink } from '../supabase/functions/_shared/core/upi.ts';
import { parseSms } from '../supabase/functions/_shared/core/sms.ts';
import { dedupeKey, smsHash } from '../supabase/functions/_shared/core/dedupe.ts';
import { goalProgress, shouldCelebrate } from '../supabase/functions/_shared/core/goals.ts';
import { hashPasscode, verifyPasscode, isValidPin } from '../src/features/lock/passcode';
import { privateMoneyText } from '../src/features/settings/privacy';
import type { Goal, GoalMove, Rule, Share, Transaction } from '../supabase/functions/_shared/core/types.ts';

describe('Wave 4 End-to-End Scenarios (FEATURES_PLAN.md Acceptance)', () => {
  // Scenario 1: Quick Add UPI Expense logging (₹240 Swiggy by UPI)
  it('Scenario 1: logs ₹240 Swiggy by UPI with auto-rule application and correct spend attribution', () => {
    const parsed = parseQuickText('240 swiggy upi', {
      today: '2026-11-07',
      categories: [{ id: 'cat-food', name: 'Food & Dining', kind: 'expense', parent_id: null, archived: false, system_key: null }],
      accounts: [{ id: 'acc-hdfc', name: 'HDFC Bank', default_mode_id: null, type: 'bank', institution: 'hdfc', last4: '4821', archived: false }],
      modes: [{ id: 'mode-upi', name: 'UPI', archived: false, key: 'upi' }],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.amount).toBe(24000);
    expect(parsed?.payee).toBe('Swiggy');
    expect(parsed?.modeSlug).toBe('upi');

    const rules: Rule[] = [
      {
        id: 'rule-1',
        user_id: 'user-1',
        name: 'Swiggy -> Food',
        match: 'all',
        conditions: [{ field: 'payee', op: 'contains', value: 'Swiggy' }],
        actions: { category_id: 'cat-food', tags_add: ['takeout'] },
        priority: 1,
        enabled: true,
        applied_count: 0,
        deleted_at: null,
      },
    ];

    const target: RuleTarget = {
      kind: 'expense',
      amount: parsed!.amount,
      payee: parsed!.payee,
      mode_id: parsed!.modeId ?? undefined,
      category_id: null,
      tags: [],
    };

    const ruleResult = applyRules(rules, target);

    expect(ruleResult).not.toBeNull();
    expect(ruleResult?.target.category_id).toBe('cat-food');
    expect(ruleResult?.target.tags).toContain('takeout');

    // Ledger verification: my share of an unshared ₹240 expense is exactly ₹240
    const txn: Transaction = {
      id: 'txn-swiggy-1',
      user_id: 'user-1',
      kind: 'expense',
      amount: 24000,
      amount_base: 24000,
      currency: 'INR',
      fx_rate: 1,
      account_id: 'acc-hdfc',
      to_account_id: null,
      to_amount: null,
      category_id: ruleResult!.target.category_id!,
      mode_id: 'mode-upi',
      occurred_at: '2026-11-07T14:30:00Z',
      payee_id: null,
      payee: 'Swiggy',
      note: null,
      tags: ruleResult!.target.tags ?? [],
      needs_review: false,
      source: 'manual',
      status: 'cleared',
      exclude_from_budget: false,
      goal_id: null,
      group_id: null,
      recurring_id: null,
      paid_by_person_id: null,
      my_share: null,
      dedupe_key: null,
      meta: {},
      deleted_at: null,
    };

    const spent = spendParts(txn, undefined, (id) => id === 'cat-food');
    expect(spent).toEqual([{ category_id: 'cat-food', amount: 24000 }]);
    expect(incomeOf(txn, (id) => id === 'cat-food')).toBe(0);
  });

  // Scenario 2: Split a ₹900 dinner between 3 people (equal split ₹300 each)
  it('Scenario 2: splits a ₹900 dinner across 3 people with equal shares and accurate ledger spending', () => {
    const totalAmount = 90000; // ₹900 in paise
    const peopleIds = [ME, 'person-rahul', 'person-priya'];
    const splitDraft = equalDraft(peopleIds);

    const splitRes = splitAmount({ method: 'equal', total: totalAmount, people: peopleIds });
    expect(splitRes.shares).toEqual([30000, 30000, 30000]);

    const myShare = myShareOf(splitDraft, totalAmount);
    expect(myShare).toBe(30000); // My share is ₹300

    const rows = shareRows(splitDraft, totalAmount);
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.person_id === 'person-rahul')?.amount).toBe(30000);
    expect(rows.find((r) => r.person_id === 'person-priya')?.amount).toBe(30000);

    const dinnerTxn: Transaction = {
      id: 'txn-dinner-1',
      user_id: 'user-1',
      kind: 'expense',
      amount: 90000,
      amount_base: 90000,
      currency: 'INR',
      fx_rate: 1,
      account_id: 'acc-hdfc',
      to_account_id: null,
      to_amount: null,
      category_id: 'cat-dining',
      mode_id: 'mode-card',
      occurred_at: '2026-11-07T20:00:00Z',
      payee_id: null,
      payee: 'Toit',
      note: 'Dinner with friends',
      tags: ['friends'],
      needs_review: false,
      source: 'manual',
      status: 'cleared',
      exclude_from_budget: false,
      goal_id: null,
      group_id: null,
      recurring_id: null,
      paid_by_person_id: null,
      my_share: 30000,
      dedupe_key: null,
      meta: {},
      deleted_at: null,
    };

    // My spending in the ledger is only my share (₹300), NOT the whole ₹900!
    const spending = spendParts(dinnerTxn, undefined, () => true);
    expect(spending).toEqual([{ category_id: 'cat-dining', amount: 30000 }]);

    // People ledger balances: Rahul owes me ₹300, Priya owes me ₹300
    const shares: Share[] = [
      { id: 's-1', user_id: 'user-1', transaction_id: 'txn-dinner-1', person_id: 'person-rahul', amount: 30000, deleted_at: null },
      { id: 's-2', user_id: 'user-1', transaction_id: 'txn-dinner-1', person_id: 'person-priya', amount: 30000, deleted_at: null },
    ];

    const balances = personBalances([dinnerTxn], shares, []);
    expect(balances.get('person-rahul')).toBe(30000); // They owe me ₹300
    expect(balances.get('person-priya')).toBe(30000);
  });

  // Scenario 3: Goa trip settle plan with debt simplification and UPI links
  it('Scenario 3: simplifies Goa trip group debts and generates valid UPI settlement links', () => {
    // 3 travelers: Alice (A), Bob (B), Charlie (C).
    // Net balances: A is owed ₹200, B owes ₹100, C owes ₹100.
    const balances = {
      'p-alice': 20000,
      'p-bob': -10000,
      'p-charlie': -10000,
    };

    const plan = simplifyDebts(balances);
    expect(plan).toHaveLength(2);
    // Bob pays Alice ₹100, Charlie pays Alice ₹100
    expect(plan).toContainEqual({ from: 'p-bob', to: 'p-alice', amount: 10000 });
    expect(plan).toContainEqual({ from: 'p-charlie', to: 'p-alice', amount: 10000 });

    // Generate UPI settlement link for Alice (₹100)
    const link = upiLink({
      vpa: 'alice@okhdfcbank',
      name: 'Alice',
      amount: 10000, // ₹100 in paise
      note: 'Goa settlement',
    });

    expect(link).toContain('upi://pay');
    expect(link).toContain('pa=alice@okhdfcbank');
    expect(link).toContain('am=100.00');
    expect(link).toContain('cu=INR');
  });

  // Scenario 4: Real bank SMS via Shortcut with dedupe idempotency
  it('Scenario 4: parses synthetic Indian bank SMS with accurate dedupe hashing', () => {
    const sms = 'Sent Rs.550.00 from HDFC Bank A/C **4821 via UPI to Zomato on 07-11-2026 Ref 431211223344.';
    const parsed = parseSms(sms);

    expect(parsed).not.toBeNull();
    expect(parsed?.amount).toBe(55000);
    expect(parsed?.direction).toBe('debit');
    expect(parsed?.last4).toBe('4821');
    expect(parsed?.merchant).toBe('Zomato');
    expect(parsed?.ref).toBe('431211223344');

    // Dedupe key stability (bank reference dedupe)
    const key1 = dedupeKey({ bankRef: parsed!.ref, amount: parsed!.amount, direction: parsed!.direction, date: '2026-11-07' });
    const key2 = dedupeKey({ bankRef: parsed!.ref, amount: parsed!.amount, direction: parsed!.direction, date: '2026-11-07' });
    expect(key1).toBe('ref:431211223344');
    expect(key1).toBe(key2);

    // SMS hash without reference
    const hash = smsHash(sms);
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  // Scenario 5: Goal progress and milestone celebrations
  it('Scenario 5: tracks goal progress accurately and triggers celebration on reaching 100%', () => {
    const goal: Goal = {
      id: 'g-macbook',
      user_id: 'user-1',
      name: 'MacBook Pro',
      emoji: '💻',
      color: 'mint',
      target: 15000000, // ₹1,50,000
      currency: 'INR',
      target_date: '2026-12-31',
      account_id: null,
      starting_amount: 10000000, // ₹1,00,000 starting amount
      completed_at: null,
      celebrated_at: null,
      archived: false,
      position: 0,
      note: null,
      deleted_at: null,
    };

    // Before reaching goal (starting amount ₹1,00,000)
    const progressMapBefore = goalProgress([goal], []);
    const progressBefore = progressMapBefore.get('g-macbook')!;
    expect(progressBefore.fraction).toBeCloseTo(0.6667, 2);
    expect(progressBefore.reached).toBe(false);
    expect(shouldCelebrate(goal, progressBefore.reached, 'crossed')).toBe(false);

    // Additional move brings goal to 100% (₹50,000 added)
    const move: GoalMove = {
      id: 'm-1',
      user_id: 'user-1',
      goal_id: 'g-macbook',
      amount: 5000000,
      occurred_at: '2026-11-07T12:00:00Z',
      transaction_id: null,
      note: null,
      deleted_at: null,
    };
    const progressMapComplete = goalProgress([goal], [move]);
    const progressComplete = progressMapComplete.get('g-macbook')!;
    expect(progressComplete.fraction).toBe(1);
    expect(progressComplete.reached).toBe(true);
    expect(shouldCelebrate(goal, progressComplete.reached, 'crossed')).toBe(true);
  });

  // Scenario 6: App Lock and WebAuthn/Passcode Cryptographic Protection
  it('Scenario 6: hashes passcode with PBKDF2 salt and correctly validates PIN entry', async () => {
    expect(isValidPin('1234')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('abcd')).toBe(false);

    const pin = '4821';
    const digest = await hashPasscode(pin);

    expect(digest.salt).toHaveLength(32); // 16 bytes in hex
    expect(digest.hash).toHaveLength(64); // 32 bytes in hex

    const isMatch = await verifyPasscode(pin, digest);
    expect(isMatch).toBe(true);

    const wrongMatch = await verifyPasscode('9999', digest);
    expect(wrongMatch).toBe(false);
  });

  // Scenario 7: Amount Privacy and Screen Masking
  it('Scenario 7: masks sensitive amounts across displays when privacy mode is active', () => {
    const amount = 425000; // ₹4,250
    const visibleText = privateMoneyText(amount, 'INR', 'indian', false);
    expect(visibleText).toContain('4,250');

    const hiddenText = privateMoneyText(amount, 'INR', 'indian', true);
    expect(hiddenText).toBe('₹••••');
    expect(hiddenText).not.toContain('4,250');
  });

  // Scenario 8: Soft Delete and Non-Destructive Tombstones
  it('Scenario 8: preserves soft delete audit trail with recoverable tombstones', () => {
    const activeTxn: Transaction = {
      id: 'txn-undo-1',
      user_id: 'user-1',
      kind: 'expense',
      amount: 15000,
      amount_base: 15000,
      currency: 'INR',
      fx_rate: 1,
      account_id: 'acc-cash',
      to_account_id: null,
      to_amount: null,
      category_id: 'cat-coffee',
      mode_id: 'mode-cash',
      occurred_at: '2026-11-07T09:00:00Z',
      payee_id: null,
      payee: 'Blue Tokai',
      note: null,
      tags: [],
      needs_review: false,
      source: 'manual',
      status: 'cleared',
      exclude_from_budget: false,
      goal_id: null,
      group_id: null,
      recurring_id: null,
      paid_by_person_id: null,
      my_share: null,
      dedupe_key: null,
      meta: {},
      deleted_at: null,
    };

    // Active transaction counts in spending
    expect(spendParts(activeTxn, undefined, () => true)).toEqual([{ category_id: 'cat-coffee', amount: 15000 }]);

    // Soft-deleted transaction has tombstone timestamp and returns empty spend
    const deletedTxn: Transaction = {
      ...activeTxn,
      deleted_at: '2026-11-07T12:00:00Z',
    };
    expect(spendParts(deletedTxn, undefined, () => true)).toEqual([]);

    // Restoring transaction clears deleted_at
    const restoredTxn: Transaction = {
      ...deletedTxn,
      deleted_at: null,
    };
    expect(spendParts(restoredTxn, undefined, () => true)).toEqual([{ category_id: 'cat-coffee', amount: 15000 }]);
  });
});
