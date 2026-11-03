// Quick Add is one sheet for the whole app: the + button, ⌘N, a template, "Duplicate" on a row
// and "Edit" on a transaction all open it with an optional prefill. It lives in the shell, so it
// opens over any screen without a route change (and the screen underneath keeps its scroll).

import { create } from 'zustand';
import type { TxnKind } from '@core/types.ts';

export interface QuickAddPrefill {
  kind?: TxnKind;
  /** Minor units. */
  amount?: number;
  currency?: string;
  category_id?: string | null;
  account_id?: string | null;
  to_account_id?: string | null;
  mode_id?: string | null;
  payee?: string | null;
  note?: string | null;
  /** ISO instant. */
  occurred_at?: string;
  goal_id?: string | null;
  group_id?: string | null;
  /** Edit this transaction instead of adding a new one. */
  editId?: string;
}

interface QuickAddState {
  open: boolean;
  /** Bumped on every open so the sheet resets its form even when reopened with the same prefill. */
  session: number;
  prefill: QuickAddPrefill | null;
}

export const useQuickAdd = create<QuickAddState>(() => ({ open: false, session: 0, prefill: null }));

export function openQuickAdd(prefill: QuickAddPrefill | null = null) {
  useQuickAdd.setState((s) => ({ open: true, session: s.session + 1, prefill }));
}

export function closeQuickAdd() {
  useQuickAdd.setState({ open: false });
}
