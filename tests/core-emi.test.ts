import { describe, expect, it } from 'vitest';
import { emiAmount, emiSchedule, loanInput, loanProgress, prepay } from '@core/emi.ts';
import type { Loan } from '@core/types.ts';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('emiAmount', () => {
  it('matches reference instalments to the paisa', () => {
    expect(emiAmount(10_000_000, 12, 12)).toBe(888_488); // ₹1,00,000 at 12% for a year: ₹8,884.88
    expect(emiAmount(500_000_000, 8.5, 240)).toBe(4_339_116); // ₹50L home loan, 8.5%, 20 years: ₹43,391.16
    expect(emiAmount(50_000_000, 10.5, 60)).toBe(1_074_695); // ₹5L, 10.5%, 5 years: ₹10,746.95
  });

  it('splits evenly at 0% and handles empty input', () => {
    expect(emiAmount(1_500_000, 0, 12)).toBe(125_000);
    expect(emiAmount(1_000_000, 0, 3)).toBe(333_333);
    expect(emiAmount(0, 10, 12)).toBe(0);
    expect(emiAmount(100, 10, 0)).toBe(0);
  });
});

describe('emiSchedule', () => {
  const base = { principal: 10_000_000, annualRate: 12, months: 12, startDate: '2026-01-15' };

  it('follows the reference amortisation table', () => {
    const s = emiSchedule(base);
    expect(s.emi).toBe(888_488);
    expect(s.rows).toHaveLength(12);
    expect(s.rows[0]).toEqual({ n: 1, date: '2026-02-15', opening: 10_000_000, interest: 100_000, principal: 788_488, payment: 888_488, prepayment: 0, closing: 9_211_512 });
    expect(s.rows[1]).toMatchObject({ interest: 92_115, principal: 796_373, closing: 8_415_139 });
    expect(s.rows[5]).toMatchObject({ date: '2026-07-15', interest: 59_779, closing: 5_149_209 });
  });

  it('lets the last instalment absorb rounding so principal adds up exactly', () => {
    const s = emiSchedule(base);
    const last = s.rows[11];
    expect(last).toMatchObject({ n: 12, date: '2027-01-15', opening: 879_688, interest: 8_797, principal: 879_688, payment: 888_485, closing: 0 });
    expect(sum(s.rows.map((r) => r.principal))).toBe(10_000_000);
    expect(s.totalInterest).toBe(661_853);
    expect(s.totalPaid).toBe(10_661_853);
    expect(s.payoff).toBe('2027-01-15');
  });

  it('keeps month-end dates sane', () => {
    const s = emiSchedule({ principal: 300_000, annualRate: 0, months: 3, startDate: '2026-01-31' });
    expect(s.rows.map((r) => r.date)).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
  });

  it('handles a zero rate with an uneven split', () => {
    const s = emiSchedule({ principal: 1_000_000, annualRate: 0, months: 3 });
    expect(s.rows.map((r) => r.payment)).toEqual([333_333, 333_333, 333_334]);
    expect(s.totalInterest).toBe(0);
    expect(s.payoff).toBeNull();
  });

  it('uses a fixed instalment (no-cost EMI) and still clears the balance', () => {
    const s = emiSchedule({ principal: 1_500_000, annualRate: 0, months: 12, emi: 125_000, startDate: '2026-04-11' });
    expect(s.rows).toHaveLength(12);
    expect(s.rows.every((r) => r.payment === 125_000)).toBe(true);
    expect(s.rows[11].closing).toBe(0);
  });

  it('stops instead of looping when the instalment does not cover the interest', () => {
    const s = emiSchedule({ principal: 10_000_000, annualRate: 24, months: 12, emi: 100_000 });
    expect(s.rows.length).toBeLessThanOrEqual(12);
  });
});

describe('prepay', () => {
  it('shows interest saved and the new payoff date when keeping the EMI', () => {
    const p = prepay({ principal: 10_000_000, annualRate: 12, months: 12, startDate: '2026-01-15' }, { on: '2026-06-20', amount: 2_000_000 });
    expect(p.monthsSaved).toBe(2);
    expect(p.newPayoff).toBe('2026-11-15');
    expect(p.interestSaved).toBe(128_324);
    expect(p.after.rows[4]).toMatchObject({ date: '2026-06-15', prepayment: 2_000_000 });
    expect(sum(p.after.rows.map((r) => r.principal + r.prepayment))).toBe(10_000_000);
    expect(p.after.rows.at(-1)!.closing).toBe(0);
  });

  it('can keep the end date and lower the EMI instead', () => {
    const p = prepay({ principal: 10_000_000, annualRate: 12, months: 12, startDate: '2026-01-15', mode: 'emi' }, { on: '2026-06-20', amount: 2_000_000 });
    expect(p.monthsSaved).toBe(0);
    expect(p.newPayoff).toBe('2027-01-15');
    expect(p.newEmi).toBeLessThan(888_488);
    expect(p.interestSaved).toBeGreaterThan(0);
    expect(p.after.rows.at(-1)!.closing).toBe(0);
  });

  it('takes a prepayment before the first instalment off the principal', () => {
    const s = emiSchedule({ principal: 10_000_000, annualRate: 12, months: 12, startDate: '2026-01-15', emi: 888_488, prepayments: [{ on: '2026-01-20', amount: 1_000_000 }] });
    expect(s.rows[0].opening).toBe(9_000_000);
    expect(s.rows.length).toBeLessThan(12);
  });

  it('caps a prepayment at what is owed', () => {
    const s = emiSchedule({ principal: 1_000_000, annualRate: 12, months: 12, startDate: '2026-01-15', prepayments: [{ on: '2026-02-16', amount: 99_000_000 }] });
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0].closing).toBe(0);
    expect(s.rows[0].principal + s.rows[0].prepayment).toBe(1_000_000);
  });
});

describe('loanProgress', () => {
  const loan: Pick<Loan, 'principal' | 'annual_rate' | 'tenure_months' | 'emi' | 'start_date' | 'prepayments'> = {
    principal: 10_000_000,
    annual_rate: 12,
    tenure_months: 12,
    emi: null,
    start_date: '2026-01-15',
    prepayments: [],
  };

  it('counts instalments due by today', () => {
    const p = loanProgress(loan, '2026-07-15');
    expect(p.paidCount).toBe(6);
    expect(p.outstanding).toBe(5_149_209);
    expect(p.principalRepaid).toBe(10_000_000 - 5_149_209);
    expect(p.interestPaid + p.interestLeft).toBe(661_853);
    expect(p.next).toMatchObject({ n: 7, date: '2026-08-15' });
    expect(p.payoff).toBe('2027-01-15');
  });

  it('is untouched before the first instalment and done after the last', () => {
    expect(loanProgress(loan, '2026-01-20')).toMatchObject({ paidCount: 0, outstanding: 10_000_000, fraction: 0 });
    expect(loanProgress(loan, '2027-02-01')).toMatchObject({ paidCount: 12, outstanding: 0, interestLeft: 0, next: null, fraction: 1 });
  });

  it('reads numeric strings for the rate (PostgREST numeric)', () => {
    expect(loanInput({ ...loan, annual_rate: '12.0000' as unknown as number }).annualRate).toBe(12);
  });
});

describe('an EMI that never pays the loan off', () => {
  // ₹1,00,000 at 12% a year costs ₹1,000 interest a month; a fixed EMI of ₹500 never touches the principal.
  const input = { principal: 10_000_000, annualRate: 12, months: 12, emi: 50_000, startDate: '2026-01-15' };

  it('has no payoff date and says so', () => {
    const s = emiSchedule(input);
    expect(s.neverPaysOff).toBe(true);
    expect(s.payoff).toBeNull();
    expect(s.rows[s.rows.length - 1].closing).toBe(10_000_000);
  });

  it('carries through loanProgress', () => {
    const p = loanProgress({ principal: 10_000_000, annual_rate: 12, tenure_months: 12, emi: 50_000, start_date: '2026-01-15', prepayments: [] }, '2026-06-01');
    expect(p.payoff).toBeNull();
    expect(p.schedule.neverPaysOff).toBe(true);
  });

  it('a normal loan still has a payoff date and no flag', () => {
    const s = emiSchedule({ principal: 10_000_000, annualRate: 12, months: 12, startDate: '2026-01-15' });
    expect(s.neverPaysOff).toBe(false);
    expect(s.payoff).toBe('2027-01-15');
  });
});
