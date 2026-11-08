// Quick Add slots: fields other areas contribute to the sheet (split and lines from People, repeat
// and goal from Recurring and Goals). A slot with no entry is simply not rendered.
//
// The lead fills `quickAddSlots` (one import per provider); this file only owns the shape.
// How a slot takes part in a save (see saveDraft in data.ts):
//   1. `validate(value, draft)` runs first and blocks Save with its message.
//   2. `patchTxn(value, txn)` changes columns of the transaction (my_share, paid_by_person_id, group_id, goal_id).
//   3. `rows(value, txn)` adds rows that belong with it (shares, transaction_lines, a recurring row, a goal move).
//      The transaction and every slot's rows go to the store in ONE putAll. On an edit, rows with an
//      existing id replace it; to drop an old row return it again with `deleted_at` set.
// Undo of a fresh add soft-deletes the transaction (children in CASCADE follow) and every other row a slot added.

import type { ComponentType } from 'react';
import type { Minor, Transaction } from '@core/types.ts';
import type { TableName, TableRow } from '@/data/store';
import { goalSlot } from '@/features/goals/quickadd';
import { linesSlot, splitSlot } from '@/features/people/quickadd';
import { repeatSlot } from '@/features/recurring/quickadd';
import type { Draft } from './data';
import type { QuickAddPrefill } from './store';

export type Entries = Array<{ [K in TableName]: [K, TableRow[K]] }[TableName]>;

export type SlotKey = 'split' | 'lines' | 'repeat' | 'goal';
export const SLOT_KEYS: readonly SlotKey[] = ['split', 'lines', 'repeat', 'goal'];

export interface QuickAddSlot<V> {
  /** The control, rendered under More (the split slot also shows inline once it has a value). */
  Field: ComponentType<{ draft: Draft; amount: Minor; value: V | null; onChange: (v: V | null) => void }>;
  patchTxn?: (value: V, txn: Transaction) => Partial<Transaction>;
  rows?: (value: V, txn: Transaction) => Entries;
  /** A message blocks Save. */
  validate?: (value: V, draft: Draft) => string | null;
  /**
   * The value to start with: when editing (`source` is the saved transaction) or duplicating (`source`
   * is the original), or from the prefill (a template, a goal or group screen). Optional.
   */
  initial?: (source: Transaction | undefined, prefill: QuickAddPrefill | null) => V | null;
}

export type SlotValues = Partial<Record<SlotKey, unknown>>;

/** Filled in by the lead as providers land. Plain object on purpose: tests register fakes on it. */
// Each provider knows its own value type; the host only passes values back to the slot that made them.
const slot = <V,>(s: QuickAddSlot<V>) => s as unknown as QuickAddSlot<unknown>;
export const quickAddSlots: Partial<Record<SlotKey, QuickAddSlot<unknown>>> = {
  split: slot(splitSlot),
  lines: slot(linesSlot),
  repeat: slot(repeatSlot),
  goal: slot(goalSlot),
};
