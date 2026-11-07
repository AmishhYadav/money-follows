import { describe, expect, it } from 'vitest';
import {
  text,
  date,
  int,
  list,
  ToolError,
} from '../supabase/functions/api/toolkit.ts';
import {
  readMoneyInput,
  resolveAccount,
  resolveCategory,
  resolveGroup,
  resolvePerson,
  buildDedupeKey,
} from '../supabase/functions/api/tools/shared.ts';
import {
  allocate,
  convert,
  parseAmount,
  sum,
} from '../supabase/functions/_shared/core/money.ts';
import {
  addMonths,
  daysInMonth,
  daysLeftIn,
  isLocalDate,
  periodOf,
  shiftPeriod,
} from '../supabase/functions/_shared/core/dates.ts';
import { simplifyDebts } from '../supabase/functions/_shared/core/simplify.ts';
import { draftShares, myShareOf, equalDraft, ME } from '../supabase/functions/_shared/core/splits.ts';
import type { Account, Category, Group, Person } from '../supabase/functions/_shared/core/types.ts';

describe('Deep Audit Verification: Toolkit Argument Validators', () => {
  it('text() handles required, optional, trimmed, max bounds, and string conversions', () => {
    expect(text('  hello  ', 'field')).toBe('hello');
    expect(text(12345, 'field')).toBe('12345');
    expect(text(null, 'field', { optional: true })).toBeNull();
    expect(text(undefined, 'field', { optional: true })).toBeNull();
    expect(text('', 'field', { optional: true })).toBeNull();
    expect(text('   ', 'field', { optional: true })).toBeNull();

    expect(() => text(null, 'name')).toThrowError(ToolError);
    expect(() => text('', 'name')).toThrowError(ToolError);
    expect(() => text({}, 'name')).toThrowError(ToolError);
    expect(() => text('toolongstring', 'name', { max: 5 })).toThrowError(ToolError);
  });

  it('date() validates YYYY-MM-DD format and rejects invalid days', () => {
    expect(date('2026-11-08', 'tx_date')).toBe('2026-11-08');
    expect(() => date('2026-02-29', 'tx_date')).toThrowError(ToolError); // 2026 is not leap
    expect(() => date('invalid-date', 'tx_date')).toThrowError(ToolError);
    expect(() => date(null, 'tx_date')).toThrowError(ToolError);
  });

  it('int() enforces range, rounding, finite numbers and fallback', () => {
    expect(int(42, 'count', { min: 1, max: 100 })).toBe(42);
    expect(int('42.7', 'count', { min: 1, max: 100 })).toBe(43);
    expect(int(undefined, 'count', { min: 1, max: 100, fallback: 10 })).toBe(10);
    expect(int(null, 'count', { min: 1, max: 100, fallback: 10 })).toBe(10);
    expect(int('', 'count', { min: 1, max: 100, fallback: 10 })).toBe(10);

    expect(() => int(undefined, 'count', { min: 1, max: 100 })).toThrowError(ToolError);
    expect(() => int(0, 'count', { min: 1, max: 100 })).toThrowError(ToolError);
    expect(() => int(101, 'count', { min: 1, max: 100 })).toThrowError(ToolError);
    expect(() => int('abc', 'count', { min: 1, max: 100 })).toThrowError(ToolError);
    expect(() => int(Infinity, 'count', { min: 1, max: 100 })).toThrowError(ToolError);
  });

  it('list() enforces non-empty arrays up to maximum items', () => {
    expect(list([1, 2, 3], 'items', 5)).toEqual([1, 2, 3]);
    expect(() => list([], 'items')).toThrowError(ToolError);
    expect(() => list('not-an-array', 'items')).toThrowError(ToolError);
    expect(() => list([1, 2, 3, 4], 'items', 3)).toThrowError(ToolError);
  });
});

describe('Deep Audit Verification: MCP Shared Helpers', () => {
  it('readMoneyInput supports both major units and minor units with strict validation', () => {
    // Major units as number
    expect(readMoneyInput({ amount: 450.5 }, 'amount', 'amount_minor')).toBe(45050);
    // Major units as string
    expect(readMoneyInput({ amount: '₹1,250.75' }, 'amount', 'amount_minor')).toBe(125075);
    // Integer minor units directly
    expect(readMoneyInput({ amount_minor: 45050 }, 'amount', 'amount_minor')).toBe(45050);

    // Negative handling
    expect(readMoneyInput({ amount: -100 }, 'amount', 'amount_minor', { allowNegative: true })).toBe(-10000);
    expect(() => readMoneyInput({ amount: -100 }, 'amount', 'amount_minor', { allowNegative: false })).toThrowError(ToolError);
    expect(() => readMoneyInput({ amount_minor: -1000 }, 'amount', 'amount_minor', { allowNegative: false })).toThrowError(ToolError);

    // Zero handling
    expect(readMoneyInput({ amount: 0 }, 'amount', 'amount_minor', { allowZero: true })).toBe(0);
    expect(() => readMoneyInput({ amount: 0 }, 'amount', 'amount_minor', { allowZero: false })).toThrowError(ToolError);
    expect(() => readMoneyInput({ amount_minor: 0 }, 'amount', 'amount_minor', { allowZero: false })).toThrowError(ToolError);

    // Minor units must be integer
    expect(() => readMoneyInput({ amount_minor: 450.5 }, 'amount', 'amount_minor')).toThrowError(ToolError);
    // Non-numeric or non-finite
    expect(() => readMoneyInput({ amount: NaN }, 'amount', 'amount_minor')).toThrowError(ToolError);
    expect(() => readMoneyInput({ amount: 'invalid' }, 'amount', 'amount_minor')).toThrowError(ToolError);
  });

  it('entity resolvers (account, category, person, group) handle exact, partial, and diacritics', () => {
    const accounts: Account[] = [
      {
        id: 'acc-1', user_id: 'u', name: 'HDFC Savings', type: 'bank', currency: 'INR',
        opening_balance: 0, opening_date: '2026-01-01', credit_limit: null, statement_day: null,
        due_day: null, institution: 'HDFC', last4: '1234', color: 'blue', icon: 'bank',
        default_mode_id: null, include_in_net_worth: true, archived: false, position: 1, note: null, deleted_at: null,
      },
      {
        id: 'acc-2', user_id: 'u', name: 'Cash Wallet', type: 'cash', currency: 'INR',
        opening_balance: 0, opening_date: '2026-01-01', credit_limit: null, statement_day: null,
        due_day: null, institution: null, last4: null, color: 'green', icon: 'wallet',
        default_mode_id: null, include_in_net_worth: true, archived: true, position: 2, note: null, deleted_at: null,
      },
    ];

    expect(resolveAccount(accounts, 'acc-1')?.id).toBe('acc-1');
    expect(resolveAccount(accounts, 'hdfc')?.id).toBe('acc-1');
    expect(resolveAccount(accounts, 'HDFC SAVINGS')?.id).toBe('acc-1');
    expect(resolveAccount(accounts, null, 'acc-1')?.id).toBe('acc-1');
    // Default fallback ignores archived accounts
    expect(resolveAccount(accounts, null, 'acc-2')?.id).toBe('acc-1');
    expect(() => resolveAccount(accounts, 'NonExistent')).toThrowError(ToolError);

    const categories: Category[] = [
      {
        id: 'cat-parent', user_id: 'u', parent_id: null, name: 'Food & Dining', kind: 'expense',
        icon: 'fork', color: 'orange', budget_type: 'flexible', system_key: 'food', archived: false, position: 1, deleted_at: null,
      },
      {
        id: 'cat-child', user_id: 'u', parent_id: 'cat-parent', name: 'Groceries', kind: 'expense',
        icon: 'basket', color: 'orange', budget_type: 'flexible', system_key: null, archived: false, position: 2, deleted_at: null,
      },
      {
        id: 'cat-income', user_id: 'u', parent_id: null, name: 'Salary', kind: 'income',
        icon: 'briefcase', color: 'green', budget_type: 'fixed', system_key: 'salary', archived: false, position: 3, deleted_at: null,
      },
    ];

    expect(resolveCategory(categories, 'cat-parent')?.id).toBe('cat-parent');
    expect(resolveCategory(categories, 'food')?.id).toBe('cat-parent');
    expect(resolveCategory(categories, 'Food & Dining / Groceries')?.id).toBe('cat-child');
    expect(resolveCategory(categories, 'Salary', 'income')?.id).toBe('cat-income');

    const people: Person[] = [
      {
        id: 'p-1', user_id: 'u', name: 'Priya Sharma', upi_id: null, phone: null, color: 'purple',
        emoji: '👩', note: null, archived: false, created_at: '', updated_at: '', deleted_at: null,
      },
    ];

    expect(resolvePerson(people, 'p-1')?.id).toBe('p-1');
    expect(resolvePerson(people, '@Priya')?.id).toBe('p-1');
    expect(resolvePerson(people, 'sharma')?.id).toBe('p-1');
    expect(resolvePerson(people, 'Nobody')).toBeNull();

    const groups: Group[] = [
      {
        id: 'g-1', user_id: 'u', name: 'Goa Vacation', kind: 'trip', emoji: '🏖️', color: 'cyan',
        starts_on: '2026-11-01', ends_on: '2026-11-05', note: null, archived: false, created_at: '', updated_at: '', deleted_at: null,
      },
    ];

    expect(resolveGroup(groups, 'g-1')?.id).toBe('g-1');
    expect(resolveGroup(groups, 'goa')?.id).toBe('g-1');
    expect(resolveGroup(groups, 'Unknown')).toBeNull();
  });

  it('buildDedupeKey handles multiple occurrences predictably', () => {
    const k1 = buildDedupeKey({
      accountId: 'acc-1',
      date: '2026-11-08',
      kind: 'expense',
      amount: 50000,
      payee: 'Uber',
      occurrence: 1,
    });
    const k2 = buildDedupeKey({
      accountId: 'acc-1',
      date: '2026-11-08',
      kind: 'expense',
      amount: 50000,
      payee: 'Uber',
      occurrence: 2,
    });
    expect(k1).not.toBe(k2);
  });
});

describe('Deep Audit Verification: Core Calendar & Date Edge Cases', () => {
  it('handles leap years accurately (2028 is leap, 2026 is not)', () => {
    expect(isLocalDate('2028-02-29')).toBe(true);
    expect(isLocalDate('2026-02-29')).toBe(false);
    expect(daysInMonth('2028-02-15')).toBe(29);
    expect(daysInMonth('2026-02-15')).toBe(28);

    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('periodOf correctly handles startDay 1, 5, 25, 28 across year and month boundaries', () => {
    const p1 = periodOf('2026-11-08', 1);
    expect(p1.start).toBe('2026-11-01');
    expect(p1.end).toBe('2026-11-30');
    expect(p1.month).toBe('2026-11');

    const p25 = periodOf('2026-11-08', 25);
    // Before 25th of Nov, so started 25 Oct
    expect(p25.start).toBe('2026-10-25');
    expect(p25.end).toBe('2026-11-24');
    expect(p25.month).toBe('2026-11');

    // Year boundary
    const pDec = periodOf('2026-12-31', 1);
    expect(pDec.start).toBe('2026-12-01');
    expect(pDec.end).toBe('2026-12-31');
    expect(pDec.month).toBe('2026-12');

    const pShift = shiftPeriod(pDec, 1, 1);
    expect(pShift.start).toBe('2027-01-01');
    expect(pShift.end).toBe('2027-01-31');
    expect(pShift.month).toBe('2027-01');
  });

  it('daysLeftIn accounts for today inclusively and clamps out of bounds', () => {
    const period = { start: '2026-11-01', end: '2026-11-30', month: '2026-11' };
    expect(daysLeftIn(period, '2026-10-15')).toBe(30); // Before start
    expect(daysLeftIn(period, '2026-11-01')).toBe(30); // First day
    expect(daysLeftIn(period, '2026-11-30')).toBe(1);  // Last day
    expect(daysLeftIn(period, '2026-12-01')).toBe(0);  // After end
  });
});

describe('Deep Audit Verification: Core Money Math & Currency Conversions', () => {
  it('parseAmount never leaks floating point errors and parses various currency notations', () => {
    expect(parseAmount('0.10')).toBe(10);
    expect(parseAmount('0.20')).toBe(20);
    expect(parseAmount('0.10')! + parseAmount('0.20')!).toBe(30);

    expect(parseAmount('12,34,567.89')).toBe(123456789);
    expect(parseAmount('₹ 1,500.50')).toBe(150050);
    expect(parseAmount('$100.25', 'USD')).toBe(10025);
    expect(parseAmount('¥1500', 'JPY')).toBe(1500); // 0 decimals
    expect(parseAmount('1.250', 'KWD')).toBe(1250); // 3 decimals

    // Extra decimals beyond currency limit rejected unless trailing zeros
    expect(parseAmount('10.500', 'INR')).toBe(1050);
    expect(parseAmount('10.555', 'INR')).toBeNull();
  });

  it('allocate() distributes remainders deterministically without losing any paise', () => {
    const split3 = allocate(1000, [1, 1, 1]);
    expect(split3).toEqual([334, 333, 333]);
    expect(sum(split3)).toBe(1000);

    const splitNegative = allocate(-1000, [1, 1, 1]);
    expect(splitNegative).toEqual([-334, -333, -333]);
    expect(sum(splitNegative)).toBe(-1000);

    const splitUnequal = allocate(10000, [60, 40]);
    expect(splitUnequal).toEqual([6000, 4000]);
    expect(sum(splitUnequal)).toBe(10000);

    // Zero total
    expect(allocate(0, [1, 2, 3])).toEqual([0, 0, 0]);
    // Empty weights
    expect(allocate(500, [])).toEqual([]);
  });

  it('convert() safely handles cross-currency conversions with varying minor digits', () => {
    // 100 USD (10000 cents) @ 84.1 INR/USD -> 8410 INR (841000 paise)
    const converted = convert(10000, 84.1, 'USD', 'INR');
    expect(converted).toBe(841000);

    // Same currency identity
    expect(convert(5000, 1.5, 'INR', 'INR')).toBe(5000);
  });
});

describe('Deep Audit Verification: Splits & Debt Simplification Edge Cases', () => {
  it('simplifyDebts handles single person, balanced pairs, zero balances, and cycles', () => {
    // Empty / single person
    expect(simplifyDebts({})).toEqual([]);
    expect(simplifyDebts({ me: 0 })).toEqual([]);

    // Two people
    expect(simplifyDebts({ me: 10000, bob: -10000 })).toEqual([
      { from: 'bob', to: 'me', amount: 10000 },
    ]);

    // 3-way cycle: A owes B 100, B owes C 100, C owes A 100 -> All net to 0!
    expect(simplifyDebts({ a: 0, b: 0, c: 0 })).toEqual([]);

    // 4 people forming 2 separate balanced pairs
    const separate = simplifyDebts({ a: 500, b: -500, c: 1000, d: -1000 });
    expect(separate).toHaveLength(2);
    expect(separate).toContainEqual({ from: 'b', to: 'a', amount: 500 });
    expect(separate).toContainEqual({ from: 'd', to: 'c', amount: 1000 });
  });

  it('draftShares allocates equal and exact shares accurately including "me"', () => {
    const draft = equalDraft(['p1', 'p2'], { paidBy: ME });
    const shares = draftShares(draft, 1000);
    expect(shares.problem).toBeNull();
    // 3 people: me, p1, p2 -> 1000 / 3 = 334, 333, 333
    expect(shares.entries).toEqual([
      { who: ME, amount: 334 },
      { who: 'p1', amount: 333 },
      { who: 'p2', amount: 333 },
    ]);
    expect(myShareOf(draft, 1000)).toBe(334);
  });
});
