// Goals in the app: progress for every goal (contributions that count, capped by the linked account),
// what the goals plan to take out of a budget period, and the writes (create, edit, add or take out
// money, archive, delete, mark celebrated). All maths is core/goals.ts.

import { useMemo } from 'react';
import type { Period } from '@core/dates.ts';
import {
  accountRoom,
  completionPatch,
  crossedMilestone,
  effectiveMoves,
  goalProgress,
  plannedForPeriod,
  type GoalProgress,
  type Milestone,
} from '@core/goals.ts';
import type { ColorName, Currency, Goal, GoalMove, LocalDate, Minor, Transaction } from '@core/types.ts';
import { useBaseCurrency, useLedger, useTable, useToday } from '@/data/hooks';
import { patch, put, putAll, remove, restore, rowBase, useDB, type Rows } from '@/data/store';
import { amountInGoalCurrency } from './conversion';

// ─── progress (pure over store rows, so writes and hooks agree) ─────────────

/** Converts a linked transaction's amount into the goal's currency through the profile base. */
function converter(goals: Record<string, Goal>, txns: Record<string, Transaction>, baseCurrency: Currency) {
  return (goalId: string, txnId: string, amount: Minor): Minor => {
    const g = goals[goalId];
    const t = txns[txnId];
    if (!g || !t) return amount;
    return amountInGoalCurrency(amount, t.currency, t.fx_rate, g.currency, baseCurrency, t.occurred_at.slice(0, 10) as LocalDate) ?? 0;
  };
}

/** Balances only cap goals in the same currency as their account. */
function sameCurrencyBalances(goals: Goal[], accounts: Rows['accounts'], balances: ReadonlyMap<string, Minor>): Map<string, Minor> {
  const out = new Map<string, Minor>();
  for (const g of goals) {
    const a = g.account_id ? accounts[g.account_id] : undefined;
    if (a && !a.deleted_at && a.currency === g.currency && balances.has(a.id)) out.set(a.id, balances.get(a.id)!);
  }
  return out;
}

export function progressOf(
  rows: Pick<Rows, 'goals' | 'goal_moves' | 'transactions' | 'accounts'>,
  balances: ReadonlyMap<string, Minor>,
  baseCurrency: Currency = 'INR',
) {
  const goals = Object.values(rows.goals).filter((g) => !g.deleted_at);
  const moves = effectiveMoves(Object.values(rows.goal_moves), new Map(Object.entries(rows.transactions)), converter(rows.goals, rows.transactions, baseCurrency));
  const capped = sameCurrencyBalances(goals, rows.accounts, balances);
  return { progress: goalProgress(goals, moves, capped), balances: capped, moves };
}

// ─── reading ────────────────────────────────────────────────────────────────

export interface GoalsView {
  /** Every goal that isn't deleted (archived included), by id. */
  progress: Map<string, GoalProgress>;
  /** Live, unarchived goals in list order. */
  active: GoalProgress[];
  archived: GoalProgress[];
  /** Account balances that cap goals (same currency only). */
  balances: Map<string, Minor>;
  /** Contributions that count, by goal, newest first. */
  movesOf: (goalId: string) => GoalMove[];
}

export function useGoalsView(): GoalsView {
  const goals = useTable('goals');
  const goalMoves = useTable('goal_moves');
  const transactions = useTable('transactions');
  const accounts = useTable('accounts');
  const baseCurrency = useBaseCurrency();
  const { balances } = useLedger();
  return useMemo(() => {
    const { progress, balances: capped, moves } = progressOf({ goals, goal_moves: goalMoves, transactions, accounts }, balances, baseCurrency);
    const list = [...progress.values()];
    const byGoal = new Map<string, GoalMove[]>();
    for (const m of moves) byGoal.set(m.goal_id, [...(byGoal.get(m.goal_id) ?? []), m]);
    for (const l of byGoal.values()) l.sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : a.occurred_at > b.occurred_at ? -1 : 0));
    return {
      progress,
      active: list.filter((p) => !p.goal.archived),
      archived: list.filter((p) => p.goal.archived),
      balances: capped,
      movesOf: (id: string) => byGoal.get(id) ?? [],
    };
  }, [goals, goalMoves, transactions, accounts, balances, baseCurrency]);
}

/** What the goals (in the base currency) still plan to set aside in `period`: C's `usePlannedGoals`. */
export function usePlannedGoalsFor(period: Period): number {
  const { active } = useGoalsView();
  const today = useToday();
  const base = useBaseCurrency();
  return useMemo(() => plannedForPeriod(active.filter((p) => p.goal.currency === base), period, today), [active, period, today, base]);
}

// ─── writing ────────────────────────────────────────────────────────────────

export interface GoalFields {
  name: string;
  emoji: string | null;
  color: ColorName;
  target: Minor;
  currency: string;
  target_date: LocalDate | null;
  account_id: string | null;
  starting_amount: Minor;
  note: string | null;
}

export const GOAL_COLORS: readonly ColorName[] = ['mint', 'blue', 'purple', 'orange', 'pink', 'teal', 'yellow', 'indigo', 'green', 'red', 'cyan', 'brown'];

export function blankGoal(currency: string, count: number): GoalFields {
  return { name: '', emoji: null, color: GOAL_COLORS[count % GOAL_COLORS.length], target: 0, currency, target_date: null, account_id: null, starting_amount: 0, note: null };
}

/** Account balances come from the ledger (derived in React); screens pass `useLedger().balances`. */
type Balances = ReadonlyMap<string, Minor>;

function savedAfter(rows: Rows, goalId: string, balances: Balances, baseCurrency: Currency = 'INR'): GoalProgress | undefined {
  return progressOf(rows, balances, baseCurrency).progress.get(goalId);
}

/** Create or edit a goal. Returns the row and Undo. */
export function saveGoal(fields: GoalFields, balances: Balances, opts: { id?: string; now?: Date } = {}): { goal: Goal; undo: () => void } {
  const state = useDB.getState();
  const nowIso = (opts.now ?? new Date()).toISOString();
  const before = opts.id ? state.rows.goals[opts.id] : undefined;
  const position = before ? before.position : Math.max(-1, ...Object.values(state.rows.goals).filter((g) => !g.deleted_at).map((g) => g.position)) + 1;
  const draft: Goal = before
    ? { ...before, ...fields }
    : { ...rowBase(), ...fields, completed_at: null, celebrated_at: null, archived: false, position, created_at: nowIso };
  // Completion follows the target (a lowered target can complete it; a raised one reopens it).
  const rows = { ...state.rows, goals: { ...state.rows.goals, [draft.id]: draft } };
  const p = savedAfter(rows, draft.id, balances, state.profile?.base_currency ?? 'INR');
  const goal = { ...draft, ...completionPatch(draft, p?.saved ?? draft.starting_amount, nowIso) };
  put('goals', goal);
  return { goal, undo: () => (before ? put('goals', before) : remove('goals', goal.id)) };
}

export interface MoveResult {
  move: GoalMove;
  /** The target was reached by this move. */
  reached: boolean;
  /** 25, 50, 75 or 100 crossed by this move. */
  milestone: Milestone | null;
  undo: () => void;
}

/** Why a contribution can't be made, or null. `amount` is signed (negative takes money out). */
export function moveProblem(goalId: string, amount: Minor, balances: Balances, money: (v: Minor) => string): string | null {
  if (!Number.isInteger(amount) || amount === 0) return 'Enter an amount above zero.';
  const state = useDB.getState();
  const rows = state.rows;
  const { progress, balances: capped } = progressOf(rows, balances, state.profile?.base_currency ?? 'INR');
  const p = progress.get(goalId);
  if (!p) return 'This goal is gone.';
  if (amount < 0 && -amount > Math.max(0, p.recorded)) return `There's only ${money(Math.max(0, p.recorded))} in this goal.`;
  if (amount > 0) {
    const room = accountRoom(goalId, progress, capped);
    const account = p.goal.account_id ? rows.accounts[p.goal.account_id] : undefined;
    if (room !== null && amount > room) {
      return room > 0
        ? `${account?.name ?? 'The account'} only has ${money(room)} not already set aside for goals.`
        : `Everything in ${account?.name ?? 'the account'} is already set aside for goals. Move money in first.`;
    }
  }
  return null;
}

/** Add (positive) or take out (negative) money. Writes the move and the goal's completion together. */
export function addMove(goalId: string, amount: Minor, balances: Balances, opts: { note?: string | null; occurredAt?: string; transactionId?: string | null; now?: Date } = {}): MoveResult {
  const state = useDB.getState();
  const nowIso = (opts.now ?? new Date()).toISOString();
  const goalBefore = state.rows.goals[goalId];
  const baseCurrency = state.profile?.base_currency ?? 'INR';
  const before = savedAfter(state.rows, goalId, balances, baseCurrency);
  const move: GoalMove = { ...rowBase(), goal_id: goalId, amount, occurred_at: opts.occurredAt ?? nowIso, transaction_id: opts.transactionId ?? null, note: opts.note?.trim() || null, created_at: nowIso };
  const rows = { ...state.rows, goal_moves: { ...state.rows.goal_moves, [move.id]: move } };
  const after = savedAfter(rows, goalId, balances, baseCurrency);
  const changes = completionPatch(goalBefore, after?.saved ?? 0, nowIso);
  if (Object.keys(changes).length) putAll([['goal_moves', move], ['goals', { ...goalBefore, ...changes }]]);
  else put('goal_moves', move);
  return {
    move,
    reached: !!after?.reached && !before?.reached,
    milestone: crossedMilestone(before?.fraction ?? 0, after?.fraction ?? 0),
    undo: () => {
      remove('goal_moves', move.id);
      if (Object.keys(changes).length) patch('goals', goalId, { completed_at: goalBefore.completed_at });
    },
  };
}

/** Delete one contribution (and keep completion honest). Returns Undo. */
export function deleteMove(move: GoalMove, balances: Balances, now = new Date()): () => void {
  const state = useDB.getState();
  const goalBefore = state.rows.goals[move.goal_id];
  remove('goal_moves', move.id);
  const after = savedAfter(useDB.getState().rows, move.goal_id, balances, state.profile?.base_currency ?? 'INR');
  const changes = goalBefore ? completionPatch(goalBefore, after?.saved ?? 0, now.toISOString()) : {};
  if (Object.keys(changes).length) patch('goals', move.goal_id, changes);
  return () => {
    restore('goal_moves', move.id);
    if (Object.keys(changes).length) patch('goals', move.goal_id, { completed_at: goalBefore.completed_at });
  };
}

export function setArchived(goal: Goal, archived: boolean): () => void {
  patch('goals', goal.id, { archived });
  return () => patch('goals', goal.id, { archived: goal.archived });
}

/** Soft delete (its contributions follow). Returns Undo. */
export function deleteGoal(id: string): () => void {
  remove('goals', id);
  return () => restore('goals', id);
}

/** Record that "Goal reached" played, so it never plays again. */
export function markCelebrated(goalId: string, now = new Date()) {
  const g = useDB.getState().rows.goals[goalId];
  if (g && !g.celebrated_at) patch('goals', goalId, { celebrated_at: now.toISOString() });
}

/** Keep completed_at in step after something outside a goal write changed what it holds. */
export function syncCompletion(p: GoalProgress, now = new Date()) {
  const changes = completionPatch(p.goal, p.saved, now.toISOString());
  if (Object.keys(changes).length) patch('goals', p.goal.id, changes);
}
