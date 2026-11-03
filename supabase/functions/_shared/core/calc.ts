// The Quick Add keypad: a tiny calculator. The expression is a string of numbers and
// operators ("120+45×2"); `pressKey` keeps it well-formed as keys arrive and `evaluate`
// returns the result in minor units (× and ÷ before + and −).

import type { Currency, Minor } from './types.ts';
import { minorDigits, roundMinor } from './money.ts';

export type Operator = '+' | '−' | '×' | '÷';
export type Key = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '00' | '.' | Operator | 'back' | 'clear';

const OPS = new Set<string>(['+', '−', '×', '÷']);
const MAX_WHOLE_DIGITS = 10; // ₹99,99,99,99,999 is plenty
const MAX_TERMS = 12;

export const isOperator = (c: string): c is Operator => OPS.has(c);

/** The number currently being typed (after the last operator). */
function lastTerm(expr: string): string {
  let i = expr.length - 1;
  while (i >= 0 && !OPS.has(expr[i])) i--;
  return expr.slice(i + 1);
}

/** Apply one key press. Always returns a valid (possibly incomplete) expression. */
export function pressKey(expr: string, key: Key, currency: Currency = 'INR'): string {
  const digits = minorDigits(currency);
  if (key === 'clear') return '';
  if (key === 'back') return expr.slice(0, -1);

  const term = lastTerm(expr);
  const endsWithOp = expr.length > 0 && OPS.has(expr[expr.length - 1]);

  if (isOperator(key)) {
    if (!expr) return ''; // amounts are positive; no leading operator
    if (endsWithOp) return expr.slice(0, -1) + key; // swap the operator
    if (term === '.') return expr; // "5+." isn't a number yet
    const terms = expr.split(/[+−×÷]/).length;
    if (terms >= MAX_TERMS) return expr;
    return (term.endsWith('.') ? expr.slice(0, -1) : expr) + key;
  }

  if (key === '.') {
    if (digits === 0 || term.includes('.')) return expr;
    return expr + (term === '' ? '0.' : '.');
  }

  // digits ('00' counts as two zeros)
  const [whole, frac] = term.split('.');
  if (frac !== undefined) {
    const room = digits - frac.length;
    if (room <= 0) return expr;
    return expr + key.slice(0, room);
  }
  if (whole === '0') {
    // No leading zeros: "0" then "5" → "5"; "0" then "00" stays "0".
    if (key === '0' || key === '00') return expr;
    return expr.slice(0, -1) + key;
  }
  if (whole === '' && key === '00') return expr + '0';
  if (whole.length + key.length > MAX_WHOLE_DIGITS) return expr;
  return expr + key;
}

/** True when the expression has an operator, i.e. the keypad should show "= result". */
export function hasOperator(expr: string): boolean {
  return [...expr].some((c) => OPS.has(c));
}

/**
 * Result in minor units, or null when empty / not finished / not a positive amount.
 * Division by zero gives null.
 */
export function evaluate(expr: string, currency: Currency = 'INR'): Minor | null {
  const digits = minorDigits(currency);
  let s = expr;
  while (s && (OPS.has(s[s.length - 1]) || s.endsWith('.'))) s = s.slice(0, -1);
  if (!s) return null;
  const tokens = s.match(/\d+(?:\.\d*)?|\.\d+|[+−×÷]/g);
  if (!tokens || tokens.join('') !== s) return null;

  // First pass: × and ÷ on major-unit values; second pass: + and −.
  const values: number[] = [Number(tokens[0])];
  const adds: Array<'+' | '−'> = [];
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i] as Operator;
    const v = Number(tokens[i + 1]);
    if (op === '×') values[values.length - 1] *= v;
    else if (op === '÷') {
      if (v === 0) return null;
      values[values.length - 1] /= v;
    } else {
      adds.push(op);
      values.push(v);
    }
  }
  const factor = 10 ** digits;
  let total = roundMinor(values[0] * factor);
  for (let i = 0; i < adds.length; i++) {
    const v = roundMinor(values[i + 1] * factor);
    total = adds[i] === '+' ? total + v : total - v;
  }
  if (!Number.isFinite(total) || total <= 0 || !Number.isSafeInteger(total)) return null;
  return total;
}

/** Seed the keypad from an existing amount (editing): 24050 → "240.5". */
export function exprFromMinor(minor: Minor, currency: Currency = 'INR'): string {
  const digits = minorDigits(currency);
  if (minor <= 0) return '';
  const factor = 10 ** digits;
  const whole = Math.floor(minor / factor);
  const frac = minor - whole * factor;
  if (!frac) return String(whole);
  return `${whole}.${String(frac).padStart(digits, '0').replace(/0+$/, '')}`;
}

/** Group the numbers in an expression for display: "120000+45" → "1,20,000 + 45". */
export function displayExpr(expr: string, format: 'indian' | 'international' = 'indian'): string {
  const locale = format === 'indian' ? 'en-IN' : 'en-US';
  const group = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  return expr
    .split(/([+−×÷])/)
    .map((part) => {
      if (OPS.has(part)) return ` ${part} `;
      if (!part) return '';
      const [whole, frac] = part.split('.');
      const w = whole ? group.format(Number(whole)) : '0';
      return frac !== undefined ? `${w}.${frac}` : w;
    })
    .join('');
}
