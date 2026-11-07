// Quick Add's "Goal" slot: money that came in or moved to savings counts toward a goal. The
// transaction carries goal_id and one goal move (linked by transaction_id) holds the contribution,
// always the transaction's own amount (my share), so a contribution can never be more than the
// money behind it. Editing keeps the same move; choosing "None" on an edit removes it.

import { maxFromTransaction } from '@core/goals.ts';
import type { Currency, GoalMove, LocalDate, Transaction } from '@core/types.ts';
import { newId, rowBase, useDB } from '@/data/store';
import { useGoals } from '@/data/hooks';
import { NativeSelect } from '@/features/accounts/Form';
import type { Draft } from '@/features/quickadd/data';
import type { QuickAddSlot } from '@/features/quickadd/slots';
import { amountInGoalCurrency } from './conversion';

export interface GoalValue {
  /** null = take the transaction out of the goal it was in (editing). */
  goalId: string | null;
  /** The contribution's id: kept across edits so the same row is updated. */
  moveId: string;
}

/** Contributions come from income and transfers (money put aside), not from spending. */
const counts = (kind: Transaction['kind'] | Draft['kind']) => kind === 'income' || kind === 'transfer';

function GoalField({ draft, value, onChange }: { draft: Draft; value: GoalValue | null; onChange: (v: GoalValue | null) => void }) {
  const goals = useGoals();
  if (!counts(draft.kind) || (!goals.length && !value?.goalId)) return null;
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 px-4">
      <span className="text-body">Toward a goal</span>
      <NativeSelect
        aria-label="Toward a goal"
        value={value?.goalId ?? ''}
        onChange={(e) => {
          const id = e.target.value || null;
          const moveId = value?.moveId ?? newId();
          // Keep a value when clearing a goal the transaction already had, so the save removes it.
          if (!id) onChange(value?.goalId || draft.goal_id ? { goalId: null, moveId } : null);
          else onChange({ goalId: id, moveId });
        }}
      >
        <option value="">None</option>
        {goals.map((g) => (
          <option key={g.id} value={g.id}>
            {g.emoji ? `${g.emoji} ` : ''}
            {g.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** The contribution in the goal's currency, converted through the transaction's base currency. */
function contribution(txn: Transaction, goalCurrency: Currency): number | null {
  const own = maxFromTransaction(txn);
  return amountInGoalCurrency(
    own,
    txn.currency,
    txn.fx_rate,
    goalCurrency,
    useDB.getState().profile?.base_currency ?? 'INR',
    txn.occurred_at.slice(0, 10) as LocalDate,
  );
}

export const goalSlot: QuickAddSlot<GoalValue> = {
  Field: ({ draft, value, onChange }) => <GoalField draft={draft} value={value} onChange={onChange} />,

  validate(value, draft) {
    if (!value?.goalId || !counts(draft.kind)) return null;
    const goal = useDB.getState().rows.goals[value.goalId];
    if (!goal || goal.deleted_at) return 'That goal is no longer available. Choose another goal.';
    const base = useDB.getState().profile?.base_currency ?? 'INR';
    const amount = amountInGoalCurrency(draft.amount, draft.currency, draft.fx_rate ?? 1, goal.currency, base, draft.date as LocalDate);
    return amount === null ? 'No exchange rate is available for this goal currency. Choose another goal.' : null;
  },

  patchTxn: (v, txn) => ({ goal_id: v.goalId && counts(txn.kind) ? v.goalId : null }),

  rows: (v, txn) => {
    const rows = useDB.getState().rows;
    const existing = rows.goal_moves[v.moveId] as GoalMove | undefined;
    const goal = v.goalId ? rows.goals[v.goalId] : undefined;
    if (!v.goalId || !goal || goal.deleted_at || !counts(txn.kind)) {
      // Cleared (or no longer a kind that counts): drop the old contribution, if there was one.
      return existing && !existing.deleted_at ? [['goal_moves', { ...existing, deleted_at: new Date().toISOString() }]] : [];
    }
    const move: GoalMove = {
      ...(existing ?? { ...rowBase(), note: null }),
      id: v.moveId,
      deleted_at: null,
      goal_id: goal.id,
      amount: contribution(txn, goal.currency) ?? 0,
      occurred_at: txn.occurred_at,
      transaction_id: txn.id,
    };
    return [['goal_moves', move]];
  },

  initial: (source, prefill) => {
    const rows = useDB.getState().rows;
    if (source && prefill?.editId) {
      // Editing: the contribution this transaction made, if any.
      const move = Object.values(rows.goal_moves).find((m) => !m.deleted_at && m.transaction_id === source.id);
      if (move) return { goalId: move.goal_id, moveId: move.id };
      return source.goal_id ? { goalId: source.goal_id, moveId: newId() } : null;
    }
    // Duplicating, or opened from a goal's "Add money": a new contribution.
    const goalId = prefill?.goal_id ?? source?.goal_id ?? null;
    const goal = goalId ? rows.goals[goalId] : undefined;
    return goal && !goal.deleted_at && !goal.archived ? { goalId: goal.id, moveId: newId() } : null;
  },
};
