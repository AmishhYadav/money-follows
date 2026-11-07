import { describe, expect, it } from 'vitest';
import {
  pressKey,
  hasOperator,
  evaluate,
  exprFromMinor,
  displayExpr,
  isOperator,
} from '../supabase/functions/_shared/core/calc.ts';

describe('core/calc: QuickAdd keypad & expression evaluation', () => {
  describe('pressKey', () => {
    it('appends digits and handles clear and backspace', () => {
      let expr = '';
      expr = pressKey(expr, '1');
      expr = pressKey(expr, '2');
      expr = pressKey(expr, '0');
      expect(expr).toBe('120');

      expr = pressKey(expr, 'back');
      expect(expr).toBe('12');

      expr = pressKey(expr, 'clear');
      expect(expr).toBe('');
    });

    it('handles decimal points according to currency minor digits', () => {
      // INR (2 decimals)
      let expr = '';
      expr = pressKey(expr, '.');
      expect(expr).toBe('0.');

      expr = pressKey(expr, '5');
      expr = pressKey(expr, '5');
      expect(expr).toBe('0.55');

      // Room exhausted: cannot add 3rd decimal digit for 2-decimal currency
      expr = pressKey(expr, '5');
      expect(expr).toBe('0.55');

      // JPY (0 decimals): decimal point ignored
      const jpyExpr = pressKey('100', '.', 'JPY');
      expect(jpyExpr).toBe('100');
    });

    it('swaps trailing operators and rejects multiple consecutive operators', () => {
      let expr = '100';
      expr = pressKey(expr, '+');
      expect(expr).toBe('100+');

      // Swap to minus
      expr = pressKey(expr, '−');
      expect(expr).toBe('100−');

      // Add number
      expr = pressKey(expr, '5');
      expr = pressKey(expr, '0');
      expect(expr).toBe('100−50');
    });

    it('handles 0 and 00 key rules without leading zeroes', () => {
      let expr = pressKey('', '0');
      expect(expr).toBe('0');

      // Typing another digit replaces single leading 0
      expr = pressKey(expr, '5');
      expect(expr).toBe('5');

      // Pressing 00 on empty starts with 0
      expect(pressKey('', '00')).toBe('0');
    });
  });

  describe('hasOperator & isOperator', () => {
    it('detects operator presence correctly', () => {
      expect(isOperator('+')).toBe(true);
      expect(isOperator('−')).toBe(true);
      expect(isOperator('×')).toBe(true);
      expect(isOperator('÷')).toBe(true);
      expect(isOperator('.')).toBe(false);
      expect(isOperator('5')).toBe(false);

      expect(hasOperator('120')).toBe(false);
      expect(hasOperator('120+5')).toBe(true);
      expect(hasOperator('100×2')).toBe(true);
    });
  });

  describe('evaluate', () => {
    it('respects operator precedence: × and ÷ before + and −', () => {
      // 10 + 2 × 5 = 20, not 60
      expect(evaluate('10+2×5')).toBe(2000); // 20.00 INR = 2000 paise

      // 100 − 50 ÷ 2 = 75
      expect(evaluate('100−50÷2')).toBe(7500); // 75.00 INR = 7500 paise
    });

    it('handles division by zero gracefully by returning null', () => {
      expect(evaluate('100÷0')).toBeNull();
      expect(evaluate('100+50÷0')).toBeNull();
    });

    it('handles trailing operator or period while typing', () => {
      // Evaluates valid prefix
      expect(evaluate('50+')).toBe(5000);
      expect(evaluate('50.')).toBe(5000);
      expect(evaluate('50+20+')).toBe(7000);
    });

    it('rejects zero or negative results', () => {
      expect(evaluate('50−50')).toBeNull(); // 0 is not positive
      expect(evaluate('50−100')).toBeNull(); // negative
    });

    it('evaluates with different currency minor digits', () => {
      // JPY (0 decimals)
      expect(evaluate('500+250', 'JPY')).toBe(750);
      // KWD (3 decimals)
      expect(evaluate('1.250+0.500', 'KWD')).toBe(1750);
    });
  });

  describe('exprFromMinor', () => {
    it('converts minor units back into minimal expression strings', () => {
      expect(exprFromMinor(24050, 'INR')).toBe('240.5');
      expect(exprFromMinor(10000, 'INR')).toBe('100');
      expect(exprFromMinor(10025, 'INR')).toBe('100.25');
      expect(exprFromMinor(1500, 'JPY')).toBe('1500');
      expect(exprFromMinor(0, 'INR')).toBe('');
      expect(exprFromMinor(-500, 'INR')).toBe('');
    });
  });

  describe('displayExpr', () => {
    it('formats numbers with proper grouping and spaced operators', () => {
      expect(displayExpr('120000+45', 'indian')).toBe('1,20,000 + 45');
      expect(displayExpr('120000+45', 'international')).toBe('120,000 + 45');
      expect(displayExpr('5000.50×2', 'indian')).toBe('5,000.50 × 2');
    });
  });
});
