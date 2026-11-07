import { describe, expect, it } from 'vitest';
import { suggestCategories, type HistoryItem } from '@core/predict.ts';

const pool = ['food', 'transport', 'shopping', 'bills', 'fun', 'health', 'edu', 'misc', 'extra'];
const h = (category_id: string, hour: number, weekday: HistoryItem['weekday'] = 1): HistoryItem => ({ category_id, hour, weekday });
const base = { payeeKey: '', hour: 13, weekday: 2 as const, history: [], payees: [], pool };

describe('suggestCategories', () => {
  it('cold start returns the pool in its own order, capped at 8', () => {
    expect(suggestCategories(base)).toEqual(pool.slice(0, 8));
    expect(suggestCategories({ ...base, limit: 3 })).toEqual(['food', 'transport', 'shopping']);
  });

  it('payee memory comes first, exact before prefix', () => {
    const payees = [
      { match_key: 'swiggy', category_id: 'food', use_count: 3 },
      { match_key: 'swiggy instamart', category_id: 'shopping', use_count: 40 },
    ];
    const history = [h('transport', 13), h('transport', 13), h('transport', 13)];
    expect(suggestCategories({ ...base, payees, history, payeeKey: 'swiggy' })[0]).toBe('food');
    // A prefix still helps while typing.
    expect(suggestCategories({ ...base, payees, history, payeeKey: 'swig' })[0]).toBe('shopping');
    // Nothing typed: memory is ignored.
    expect(suggestCategories({ ...base, payees, history, payeeKey: '' })[0]).toBe('transport');
  });

  it('ignores payee memory for a category outside the pool (another kind)', () => {
    const payees = [{ match_key: 'salary', category_id: 'income-cat', use_count: 9 }];
    expect(suggestCategories({ ...base, payees, payeeKey: 'salary' })).toEqual(pool.slice(0, 8));
  });

  it('time of day and weekday beat plain frequency', () => {
    const history = [
      ...Array.from({ length: 10 }, () => h('shopping', 22, 6)), // lots, but at night on Saturday
      h('food', 12, 2), // once, at lunch on a Tuesday
    ];
    expect(suggestCategories({ ...base, history, hour: 13, weekday: 2 })[0]).toBe('food');
    // At night on a Saturday the usual wins.
    expect(suggestCategories({ ...base, history, hour: 22, weekday: 6 })[0]).toBe('shopping');
  });

  it('treats the clock as circular (23:00 is near 01:00)', () => {
    const history = [h('misc', 1, 3), h('bills', 9, 3)];
    expect(suggestCategories({ ...base, history, hour: 23, weekday: 4 })[0]).toBe('misc');
  });

  it('falls back to global frequency, then pool order on ties', () => {
    const history = [h('health', 4, 7), h('health', 4, 7), h('edu', 4, 7), h('fun', 4, 7)];
    const out = suggestCategories({ ...base, history, hour: 15, weekday: 3 });
    expect(out.slice(0, 3)).toEqual(['health', 'fun', 'edu']);
    // fun and edu tie on frequency: pool order puts fun before edu.
    expect(out.indexOf('fun')).toBeLessThan(out.indexOf('edu'));
  });

  it('is stable: the same input gives the same output', () => {
    const history = [h('food', 8), h('bills', 8), h('fun', 8)];
    const a = suggestCategories({ ...base, history, hour: 8 });
    const b = suggestCategories({ ...base, history, hour: 8 });
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
  });

  it('skips history without a category', () => {
    const history: HistoryItem[] = [{ category_id: null, hour: 13, weekday: 2 }, h('bills', 13, 2)];
    expect(suggestCategories({ ...base, history })[0]).toBe('bills');
  });
});
