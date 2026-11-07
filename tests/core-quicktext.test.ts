import { describe, expect, it } from 'vitest';
import { parseQuickText } from '../supabase/functions/_shared/core/quicktext.ts';
import type { UUID } from '../supabase/functions/_shared/core/types.ts';

const MOCK_CTX = {
  today: '2026-11-07',
  accounts: [
    {
      id: 'acct-hdfc' as UUID,
      name: 'HDFC Savings',
      type: 'bank' as const,
      institution: 'HDFC',
      last4: '1234',
      default_mode_id: 'mode-upi' as UUID,
      archived: false,
    },
    {
      id: 'acct-cash' as UUID,
      name: 'Cash Wallet',
      type: 'cash' as const,
      institution: null,
      last4: null,
      default_mode_id: 'mode-cash' as UUID,
      archived: false,
    },
    {
      id: 'acct-sbi' as UUID,
      name: 'SBI Savings',
      type: 'bank' as const,
      institution: 'SBI',
      last4: '5678',
      default_mode_id: 'mode-upi' as UUID,
      archived: false,
    },
  ],
  categories: [
    {
      id: 'cat-food' as UUID,
      name: 'Food',
      system_key: 'food',
      kind: 'expense' as const,
      parent_id: 'parent-1' as UUID,
      archived: false,
    },
    {
      id: 'cat-salary' as UUID,
      name: 'Salary',
      system_key: 'salary',
      kind: 'income' as const,
      parent_id: 'parent-2' as UUID,
      archived: false,
    },
  ],
  modes: [
    {
      id: 'mode-upi' as UUID,
      name: 'UPI',
      key: 'upi' as const,
      archived: false,
    },
    {
      id: 'mode-cash' as UUID,
      name: 'Cash',
      key: 'cash' as const,
      archived: false,
    },
    {
      id: 'mode-card' as UUID,
      name: 'Card',
      key: 'credit_card' as const,
      archived: false,
    },
  ],
  payees: [
    {
      id: 'payee-swiggy' as UUID,
      name: 'Swiggy',
      aliases: ['swiggy instamart'],
      category_id: 'cat-food' as UUID,
      mode_id: 'mode-upi' as UUID,
    },
  ],
};

describe('core/quicktext — natural shorthand parser', () => {
  it('parses "250 chai cash"', () => {
    const res = parseQuickText('250 chai cash', MOCK_CTX);
    expect(res).not.toBeNull();
    expect(res?.amount).toBe(25000);
    expect(res?.kind).toBe('expense');
    expect(res?.payee).toBe('Chai');
    expect(res?.modeSlug).toBe('cash');
    expect(res?.modeId).toBe('mode-cash');
    expect(res?.accountId).toBe('acct-cash');
    expect(res?.date).toBe('2026-11-07');
  });

  it('parses "income 15000 allowance upi yesterday"', () => {
    const res = parseQuickText('income 15000 allowance upi yesterday', MOCK_CTX);
    expect(res).not.toBeNull();
    expect(res?.amount).toBe(1500000);
    expect(res?.kind).toBe('income');
    expect(res?.payee).toBe('Allowance');
    expect(res?.modeSlug).toBe('upi');
    expect(res?.modeId).toBe('mode-upi');
    expect(res?.date).toBe('2026-11-06');
  });

  it('parses "spent 450 on swiggy hdfc #late"', () => {
    const res = parseQuickText('spent 450 on swiggy hdfc #late', MOCK_CTX);
    expect(res).not.toBeNull();
    expect(res?.amount).toBe(45000);
    expect(res?.kind).toBe('expense');
    expect(res?.payee).toBe('Swiggy');
    expect(res?.accountHint).toBe('hdfc');
    expect(res?.accountId).toBe('acct-hdfc');
    expect(res?.categoryId).toBe('cat-food');
    expect(res?.tags).toEqual(['late']);
  });

  it('parses k-shorthand, currency symbols, and explicit DD/MM dates', () => {
    const res = parseQuickText('₹1.5k dinner 05/11 card #friends #weekend', MOCK_CTX);
    expect(res).not.toBeNull();
    expect(res?.amount).toBe(150000);
    expect(res?.date).toBe('2026-11-05');
    expect(res?.modeSlug).toBe('card');
    expect(res?.tags).toEqual(['friends', 'weekend']);
  });

  it('parses transfers between accounts', () => {
    const res = parseQuickText('transfer 5000 from hdfc to sbi', MOCK_CTX);
    expect(res).not.toBeNull();
    expect(res?.kind).toBe('transfer');
    expect(res?.amount).toBe(500000);
    expect(res?.accountId).toBe('acct-hdfc');
    expect(res?.toAccountId).toBe('acct-sbi');
  });

  it('returns null when no valid positive amount is present', () => {
    expect(parseQuickText('', MOCK_CTX)).toBeNull();
    expect(parseQuickText('chai cash yesterday', MOCK_CTX)).toBeNull();
  });
});
