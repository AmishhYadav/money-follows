import { describe, expect, it } from 'vitest';
import { allocate, convert, formatCompact, formatMoney, moneyParts, parseAmount, roundMinor, splitEven, spokenMoney } from '@core/money.ts';
import { displayExpr, evaluate, exprFromMinor, pressKey, type Key } from '@core/calc.ts';
import { daysLeftIn, localDateOf, periodOf, shiftPeriod } from '@core/dates.ts';
import { payeeKey } from '@core/text.ts';

const type = (keys: Key[], start = '') => keys.reduce((e, k) => pressKey(e, k), start);

describe('money', () => {
  it('parses amounts exactly, without floats', () => {
    expect(parseAmount('1,245.50')).toBe(124550);
    expect(parseAmount('₹ 2,000')).toBe(200000);
    expect(parseAmount('Rs.240')).toBe(24000);
    expect(parseAmount('0.1')).toBe(10);
    expect(parseAmount('.5')).toBe(50);
    expect(parseAmount('-80')).toBe(-8000);
    expect(parseAmount('12.500')).toBe(1250);
    expect(parseAmount('12.505')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });

  it('formats with Indian grouping and hides zero paise', () => {
    expect(formatMoney(12000000)).toBe('₹1,20,000');
    expect(formatMoney(24050)).toBe('₹240.50');
    expect(formatMoney(-24000)).toBe('−₹240');
    expect(formatMoney(500000, { sign: 'always' })).toBe('+₹5,000');
    expect(formatMoney(12000000, { format: 'international' })).toBe('₹120,000');
    expect(formatMoney(24000, { fraction: 'always' })).toBe('₹240.00');
  });

  it('splits money into display parts', () => {
    expect(moneyParts(123456789)).toEqual({ sign: '', symbol: '₹', whole: '12,34,567', fraction: '89', decimal: '.' });
  });

  it('compacts to K, L and Cr', () => {
    expect(formatCompact(95000)).toBe('₹950');
    expect(formatCompact(1250000)).toBe('₹12.5K');
    expect(formatCompact(12000000)).toBe('₹1.2L');
    expect(formatCompact(3_40_00_000_00)).toBe('₹3.4Cr');
    expect(formatCompact(120000000, { format: 'international' })).toBe('₹1.2M');
  });

  it('rounds minor units safely and rejects non-finite values', () => {
    expect(roundMinor(24.5)).toBe(25);
    expect(roundMinor(-24.5)).toBe(-25);
    expect(roundMinor(NaN)).toBe(0);
    expect(roundMinor(Infinity)).toBe(0);
    expect(roundMinor(-Infinity)).toBe(0);
  });

  it('allocates with exact totals and a stable remainder', () => {
    expect(splitEven(1000, 3)).toEqual([334, 333, 333]);
    expect(allocate(1000, [1, 1, 1]).reduce((a, b) => a + b)).toBe(1000);
    expect(allocate(100, [50, 25, 25])).toEqual([50, 25, 25]);
    expect(allocate(-1000, [1, 1, 1])).toEqual([-334, -333, -333]);
    expect(allocate(7, [0, 0])).toEqual([7, 0]);
    expect(allocate(1000, [NaN, 1])).toEqual([0, 1000]);
    expect(allocate(NaN, [1, 1])).toEqual([0, 0]);
  });

  it('converts between currencies with different minor digits', () => {
    expect(convert(1000, 83.25, 'USD', 'INR')).toBe(83250); // $10 → ₹832.50
    expect(convert(100000, 1.78, 'INR', 'JPY')).toBe(1780); // ₹1000 → ¥1780
  });

  it('speaks amounts', () => {
    expect(spokenMoney(-24050)).toBe('minus 240 rupees 50 paise');
    expect(spokenMoney(100)).toBe('1 rupee');
  });
});

describe('keypad calculator', () => {
  it('types amounts and keeps them well formed', () => {
    expect(type(['0', '0', '5'])).toBe('5');
    expect(type(['.', '5'])).toBe('0.5');
    expect(type(['1', '.', '2', '3', '4'])).toBe('1.23');
    expect(type(['1', '.', '.', '5'])).toBe('1.5');
    expect(type(['+'])).toBe('');
    expect(type(['5', '+', '×'])).toBe('5×');
    expect(type(['5', '.', '+'])).toBe('5+');
    expect(type(['00'])).toBe('0');
  });

  it('evaluates with precedence, in paise', () => {
    expect(evaluate('120+45')).toBe(16500);
    expect(evaluate('120+45×2')).toBe(21000);
    expect(evaluate('100÷3')).toBe(3333);
    expect(evaluate('100÷3×3')).toBe(10000);
    expect(evaluate('0.1+0.2')).toBe(30);
    expect(evaluate('50−80')).toBeNull(); // not a positive amount
    expect(evaluate('5÷0')).toBeNull();
    expect(evaluate('240+')).toBe(24000); // trailing operator ignored
    expect(evaluate('')).toBeNull();
  });

  it('round-trips an amount and groups for display', () => {
    expect(exprFromMinor(24050)).toBe('240.5');
    expect(exprFromMinor(24000)).toBe('240');
    expect(displayExpr('120000+45.5')).toBe('1,20,000 + 45.5');
  });
});

describe('periods', () => {
  it('uses calendar months by default', () => {
    expect(periodOf('2026-11-03')).toEqual({ start: '2026-11-01', end: '2026-11-30', month: '2026-11' });
  });

  it('starts months on a payday and labels by the month with most days', () => {
    expect(periodOf('2026-11-03', 25)).toEqual({ start: '2026-10-25', end: '2026-11-24', month: '2026-11' });
    expect(periodOf('2026-11-26', 25)).toEqual({ start: '2026-11-25', end: '2026-12-24', month: '2026-12' });
    expect(periodOf('2026-11-10', 5)).toEqual({ start: '2026-11-05', end: '2026-12-04', month: '2026-11' });
  });

  it('crosses years and February', () => {
    expect(periodOf('2027-01-10', 28)).toEqual({ start: '2026-12-28', end: '2027-01-27', month: '2027-01' });
    const feb = periodOf('2028-02-15');
    expect(feb.end).toBe('2028-02-29');
    expect(shiftPeriod(periodOf('2026-11-03', 25), 1).start).toBe('2026-11-25');
    expect(shiftPeriod(periodOf('2026-11-03', 25), 1, 25).start).toBe('2026-11-25');
    expect(shiftPeriod(periodOf('2026-11-03'), -11).start).toBe('2025-12-01');
  });

  it('counts days left including today', () => {
    const p = periodOf('2026-11-03');
    expect(daysLeftIn(p, '2026-11-30')).toBe(1);
    expect(daysLeftIn(p, '2026-11-01')).toBe(30);
    expect(daysLeftIn(p, '2026-12-01')).toBe(0);
  });

  it('maps instants to the owner’s local date', () => {
    expect(localDateOf('2026-11-03T19:00:00Z', 'Asia/Kolkata')).toBe('2026-11-04'); // 00:30 IST
    expect(localDateOf('2026-11-03T18:00:00Z', 'Asia/Kolkata')).toBe('2026-11-03'); // 23:30 IST
  });
});

describe('payee keys', () => {
  it('normalises merchant names', () => {
    expect(payeeKey('SWIGGY*Order 4471923')).toBe('swiggy order');
    expect(payeeKey('Zomato Ltd.')).toBe('zomato');
    expect(payeeKey('Café Coffee Day')).toBe('cafe coffee day');
  });
});

describe('convert with a bad rate', () => {
  it('throws instead of silently booking zero', () => {
    for (const bad of [NaN, Infinity, 0, -83, undefined as unknown as number]) {
      expect(() => convert(1000, bad, 'USD', 'INR'), String(bad)).toThrow(RangeError);
    }
  });

  it('same currency needs no rate, and a good rate still converts', () => {
    expect(convert(1000, NaN, 'INR', 'INR')).toBe(1000);
    expect(convert(1000, 84.1, 'USD', 'INR')).toBe(84100);
  });
});
