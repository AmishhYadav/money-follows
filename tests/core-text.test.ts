import { describe, expect, it } from 'vitest';
import {
  fold,
  cleanPayee,
  payeeKey,
  looseIncludes,
  titleCase,
} from '../supabase/functions/_shared/core/text.ts';

describe('core/text: text normalisation, payee cleaning and match keys', () => {
  describe('fold', () => {
    it('normalises case, diacritics and whitespace', () => {
      expect(fold('  Café Münch  ')).toBe('cafe munch');
      expect(fold(null)).toBe('');
      expect(fold(undefined)).toBe('');
      expect(fold('HDFC BANK')).toBe('hdfc bank');
    });
  });

  describe('cleanPayee', () => {
    it('converts ALL-CAPS names to title case for display while preserving mixed case', () => {
      expect(cleanPayee('SWIGGY BANGALORE')).toBe('Swiggy Bangalore');
      expect(cleanPayee('McDonald’s')).toBe('McDonald’s');
      expect(cleanPayee('  *AMAZON PAY*  ')).toBe('Amazon Pay');
      expect(cleanPayee(null)).toBe('');
      expect(cleanPayee('   ')).toBe('');
    });

    it('strips non-printable control characters and boundary punctuation', () => {
      expect(cleanPayee('\u0000Zomato:\u0007')).toBe('Zomato');
      expect(cleanPayee('...Uber India...')).toBe('Uber India');
    });
  });

  describe('payeeKey', () => {
    it('strips legal entity suffixes and numeric order references for stable matching', () => {
      expect(payeeKey('Swiggy Pvt Ltd')).toBe('swiggy');
      expect(payeeKey('SWIGGY*Order 123456')).toBe('swiggy order');
      expect(payeeKey('Zomato Limited')).toBe('zomato');
      expect(payeeKey('Google India Technologies LLP')).toBe('google');
      expect(payeeKey('Razorpay Payments')).toBe('razorpay');
    });
  });

  describe('looseIncludes', () => {
    it('matches substrings ignoring case and accents', () => {
      expect(looseIncludes('Café de Flore', 'cafe')).toBe(true);
      expect(looseIncludes('Zomato Delivery', 'ZOMATO')).toBe(true);
      expect(looseIncludes('Uber', 'Swiggy')).toBe(false);
      expect(looseIncludes(null, 'test')).toBe(false);
    });
  });

  describe('titleCase', () => {
    it('capitalises first letter of words', () => {
      expect(titleCase('swiggy order')).toBe('Swiggy Order');
      expect(titleCase('hello world')).toBe('Hello World');
    });
  });
});

