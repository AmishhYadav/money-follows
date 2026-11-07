// Which categories Quick Add offers first. Pure: the caller passes the clock (hour, weekday) and
// the history, so a result never depends on when the function runs.
//
// Ranking, strongest first:
//   1. Payee memory: what this payee (or a payee starting with what was typed) was last filed under.
//   2. Time of day and weekday: what usually gets logged around now (within 2 hours, same weekday).
//   3. Global frequency: what is logged most.
// Ties keep the order of `pool` (the categories' own order), so the result is stable and a new
// account with no history shows the default list.

import type { Payee, Weekday } from './types.ts';

export interface HistoryItem {
  category_id: string | null;
  /** Local hour of the day, 0 to 23. */
  hour: number;
  weekday: Weekday;
}

export interface SuggestInput {
  /** `payeeKey()` of what is typed so far, or '' when nothing is. */
  payeeKey: string;
  /** Local hour now, 0 to 23. */
  hour: number;
  weekday: Weekday;
  /** Recent transactions of the same kind (expense or income) as the one being added. */
  history: readonly HistoryItem[];
  payees: readonly Pick<Payee, 'match_key' | 'category_id' | 'use_count'>[];
  /** Candidate category ids in their natural order; only these are ever returned. */
  pool: readonly string[];
  /** Default 8. */
  limit?: number;
}

/** Hours apart on a 24-hour clock (23 and 1 are 2 apart). */
const hourGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
};

export function suggestCategories(input: SuggestInput): string[] {
  const { payeeKey, hour, weekday, history, payees, pool } = input;
  const limit = input.limit ?? 8;
  const inPool = new Set(pool);

  // 1. Payee memory. An exact match beats a prefix match; both lean on how often the payee was used.
  const memory = new Map<string, number>();
  if (payeeKey) {
    for (const p of payees) {
      if (!p.category_id || !inPool.has(p.category_id)) continue;
      const exact = p.match_key === payeeKey;
      if (!exact && !(payeeKey.length >= 2 && p.match_key.startsWith(payeeKey))) continue;
      const score = (exact ? 1_000_000 : 1000) + p.use_count;
      memory.set(p.category_id, Math.max(memory.get(p.category_id) ?? 0, score));
    }
  }

  // 2 and 3. Context and frequency.
  const context = new Map<string, number>();
  const freq = new Map<string, number>();
  for (const h of history) {
    if (!h.category_id || !inPool.has(h.category_id)) continue;
    freq.set(h.category_id, (freq.get(h.category_id) ?? 0) + 1);
    const near = hourGap(h.hour, hour) <= 2 ? 2 : 0;
    const day = h.weekday === weekday ? 1 : 0;
    if (near + day) context.set(h.category_id, (context.get(h.category_id) ?? 0) + near + day);
  }

  const order = new Map(pool.map((id, i) => [id, i]));
  return [...pool]
    .sort(
      (a, b) =>
        (memory.get(b) ?? 0) - (memory.get(a) ?? 0) ||
        (context.get(b) ?? 0) - (context.get(a) ?? 0) ||
        (freq.get(b) ?? 0) - (freq.get(a) ?? 0) ||
        order.get(a)! - order.get(b)!,
    )
    .slice(0, limit);
}
