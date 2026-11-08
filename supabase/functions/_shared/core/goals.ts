// Goals: what is saved, whether it's on track, what to put aside per week or month, milestones,
// what the goals plan to take out of this budget period, and when to celebrate. Pure; money is
// integer minor units and `today` is passed in.
//
// Honest numbers
// - Saved = starting amount + every live contribution (goal_moves: positive in, negative out).
// - A goal linked to an account can't claim more than that account holds. Goals sharing an
//   account are filled in their list order; what doesn't fit shows as "not in the account".
// - A contribution linked to a transaction can never be more than that transaction.
// - The celebration plays once (celebrated_at), when a contribution you just made reaches the
//   target, or the first time you open a goal that was reached since you last looked. A goal that
//   was already complete when it was created never celebrates.

import type { Goal, GoalMove, LocalDate, Minor } from './types.ts';
import type { Period } from './dates.ts';
import { diffDays } from './dates.ts';
import { roundMinor } from './money.ts';

type Live = { deleted_at: string | null };
const live = (r: Live) => !r.deleted_at;

// ─── saved ──────────────────────────────────────────────────────────────────

/** Contributions per goal (live moves only). */
export function movesByGoal(moves: Iterable<GoalMove>): Map<string, Minor> {
  const out = new Map<string, Minor>();
  for (const m of moves) if (live(m)) out.set(m.goal_id, (out.get(m.goal_id) ?? 0) + m.amount);
  return out;
}

export interface GoalProgress {
  goal: Goal;
  /** Starting amount + contributions, as recorded. */
  recorded: Minor;
  /** What counts: `recorded`, limited by the linked account's balance. Never negative. */
  saved: Minor;
  /** Recorded money the linked account doesn't hold (0 when it does, or with no account). */
  shortfall: Minor;
  left: Minor;
  /** 0–1 (1 once reached). */
  fraction: number;
  reached: boolean;
}

/**
 * Progress of every goal. `balances` (account id → balance) caps account-linked goals; goals that
 * share an account take from it in `position` order.
 */
export function goalProgress(goals: Goal[], moves: Iterable<GoalMove>, balances?: ReadonlyMap<string, Minor>): Map<string, GoalProgress> {
  const added = movesByGoal(moves);
  const room = new Map<string, Minor>();
  if (balances) for (const [id, b] of balances) room.set(id, Math.max(0, b));
  const out = new Map<string, GoalProgress>();
  const ordered = goals.filter(live).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  for (const g of ordered) {
    const recorded = g.starting_amount + (added.get(g.id) ?? 0);
    let saved = Math.max(0, recorded);
    if (g.account_id && balances && room.has(g.account_id)) {
      const available = room.get(g.account_id)!;
      saved = Math.min(saved, available);
      room.set(g.account_id, available - saved);
    }
    const left = Math.max(0, g.target - saved);
    out.set(g.id, {
      goal: g,
      recorded,
      saved,
      shortfall: Math.max(0, recorded - saved),
      left,
      fraction: g.target > 0 ? Math.min(1, saved / g.target) : 0,
      reached: g.target > 0 && saved >= g.target,
    });
  }
  return out;
}

/** The most a contribution linked to a transaction may be: the transaction itself (my share). */
export function maxFromTransaction(t: { amount: Minor; my_share: Minor | null }): Minor {
  return t.my_share ?? t.amount;
}

/**
 * The contributions that count. A move linked to a transaction counts only while that transaction
 * is live, and never for more than it holds (its my-share, converted with `toGoal` when the goal is
 * in another currency). Manual moves count as recorded. `txns` holds live and deleted rows alike;
 * a linked transaction that isn't there at all (not synced yet) leaves the move as recorded.
 */
export function effectiveMoves(
  moves: Iterable<GoalMove>,
  txns: ReadonlyMap<string, { amount: Minor; my_share: Minor | null; deleted_at: string | null }>,
  toGoal: (goalId: string, txnId: string, amount: Minor) => Minor = (_g, _t, a) => a,
): GoalMove[] {
  const out: GoalMove[] = [];
  for (const m of moves) {
    if (!live(m)) continue;
    if (!m.transaction_id) {
      out.push(m);
      continue;
    }
    const t = txns.get(m.transaction_id);
    if (!t) {
      out.push(m);
      continue;
    }
    if (t.deleted_at) continue;
    const cap = Math.max(0, toGoal(m.goal_id, m.transaction_id, maxFromTransaction(t)));
    const amount = Math.sign(m.amount) * Math.min(Math.abs(m.amount), cap);
    out.push(amount === m.amount ? m : { ...m, amount });
  }
  return out;
}

/**
 * How much more `goalId` may take from its linked account: the balance less what every goal on that
 * account has already recorded. Null when the goal has no account (or the balance isn't known):
 * nothing to check against.
 */
export function accountRoom(goalId: string, progress: ReadonlyMap<string, GoalProgress>, balances: ReadonlyMap<string, Minor>): Minor | null {
  const g = progress.get(goalId)?.goal;
  if (!g?.account_id || !balances.has(g.account_id)) return null;
  let claimed = 0;
  for (const p of progress.values()) if (p.goal.account_id === g.account_id) claimed += Math.max(0, p.recorded);
  return Math.max(0, balances.get(g.account_id)! - claimed);
}

// ─── plan ───────────────────────────────────────────────────────────────────

export type PlanStatus = 'reached' | 'onTrack' | 'behind' | 'overdue' | 'noDate';

export interface GoalPlan {
  status: PlanStatus;
  left: Minor;
  /** Days until the target date (0 = today; negative once it has passed); null without a date. */
  daysLeft: number | null;
  /** To put aside per week / per month from today to reach it on time; 0 without a date or when reached. */
  perWeek: Minor;
  perMonth: Minor;
  /** Where the savings should be by today on a straight line from the start; null without a date. */
  expected: Minor | null;
  /** How far below that line (0 when on or above it). */
  behindBy: Minor;
}

/**
 * The plan to reach `target` by `targetDate`. Without a `start` there is no straight line to measure
 * against: the status is `onTrack` with `expected: null` and `behindBy: 0` rather than a guess.
 * On track means saved is at least where a straight line
 * from `start` (the goal's creation, with `startSaved` already in it) to the target date says it
 * should be today. Per-week and per-month amounts are rounded up to the paisa so following them
 * reaches the target.
 */
export function goalPlan(i: { target: Minor; saved: Minor; targetDate: LocalDate | null; today: LocalDate; start?: LocalDate; startSaved?: Minor }): GoalPlan {
  const left = Math.max(0, i.target - i.saved);
  if (left === 0) return { status: 'reached', left: 0, daysLeft: i.targetDate ? diffDays(i.today, i.targetDate) : null, perWeek: 0, perMonth: 0, expected: null, behindBy: 0 };
  if (!i.targetDate) return { status: 'noDate', left, daysLeft: null, perWeek: 0, perMonth: 0, expected: null, behindBy: 0 };
  const daysLeft = diffDays(i.today, i.targetDate);
  if (daysLeft < 0) return { status: 'overdue', left, daysLeft, perWeek: 0, perMonth: 0, expected: i.target, behindBy: left };
  // Today counts as a day you can still save on.
  const days = daysLeft + 1;
  const weeks = Math.max(1, Math.ceil(days / 7));
  const months = Math.max(1, Math.ceil(days / 30.44));
  const perWeek = Math.ceil(left / weeks);
  const perMonth = Math.ceil(left / months);

  // Without a start date (or one not before the target date) there is no line to be behind, so
  // don't claim the goal is behind: it has `perWeek` / `perMonth` to follow and nothing else to judge.
  const start = i.start && i.start < i.targetDate ? i.start : null;
  if (!start) return { status: 'onTrack', left, daysLeft, perWeek, perMonth, expected: null, behindBy: 0 };
  const total = diffDays(start, i.targetDate);
  const gone = Math.min(total, Math.max(0, diffDays(start, i.today)));
  const base = Math.min(i.target, Math.max(0, i.startSaved ?? 0));
  const expected: Minor = base + roundMinor(((i.target - base) * gone) / total);
  // A little grace (one day's worth) so a goal isn't "behind" by a few paise.
  const grace = Math.ceil((i.target - base) / Math.max(1, total));
  const behindBy = Math.max(0, expected - i.saved);
  return { status: behindBy > grace ? 'behind' : 'onTrack', left, daysLeft, perWeek, perMonth, expected, behindBy };
}

// ─── milestones ─────────────────────────────────────────────────────────────

export const MILESTONES = [25, 50, 75, 100] as const;
export type Milestone = (typeof MILESTONES)[number];

/** Milestones reached at `fraction` (0–1). */
export function milestones(fraction: number): Milestone[] {
  return MILESTONES.filter((m) => fraction * 100 >= m - 1e-9);
}

/** The highest milestone crossed going from `before` to `after` (fractions), or null. */
export function crossedMilestone(before: number, after: number): Milestone | null {
  let hit: Milestone | null = null;
  for (const m of MILESTONES) if (before * 100 < m - 1e-9 && after * 100 >= m - 1e-9) hit = m;
  return hit;
}

// ─── the budget's share ─────────────────────────────────────────────────────

/**
 * What the goals still plan to set aside in `period` from `today` (the `plannedGoals` input of
 * safeToSpend). Each dated, unreached goal spreads what's left evenly over the days to its target;
 * the period takes the days from today (or its start, for a future period) to its end or the
 * target, whichever comes first. A closed period plans nothing. Goals without a date plan nothing.
 */
export function plannedForPeriod(progress: Iterable<GoalProgress>, period: Period, today: LocalDate): Minor {
  if (today > period.end) return 0;
  const from = today > period.start ? today : period.start;
  let total = 0;
  for (const p of progress) {
    const g = p.goal;
    if (!g.target_date || g.archived || p.reached || p.left <= 0) continue;
    if (g.target_date < from) continue;
    const daysToTarget = diffDays(today, g.target_date) + 1;
    const until = g.target_date < period.end ? g.target_date : period.end;
    const daysHere = diffDays(from, until) + 1;
    if (daysHere <= 0) continue;
    total += Math.min(p.left, Math.ceil((p.left * daysHere) / Math.max(1, daysToTarget)));
  }
  return total;
}

// ─── completion and the celebration ─────────────────────────────────────────

/** The columns to write after saved changes: completed_at follows the target. celebrated_at is never cleared. */
export function completionPatch(goal: Pick<Goal, 'target' | 'completed_at'>, saved: Minor, nowIso: string): Partial<Pick<Goal, 'completed_at'>> {
  const reached = saved >= goal.target;
  if (reached && !goal.completed_at) return { completed_at: nowIso };
  if (!reached && goal.completed_at) return { completed_at: null };
  return {};
}

/**
 * Whether to play "Goal reached". `crossed`: a contribution made right now reached the target.
 * `opened`: the goal's screen was opened; plays only for a goal reached after it was created
 * (completed_at later than created_at) that hasn't been celebrated. Never twice.
 */
export function shouldCelebrate(goal: Pick<Goal, 'completed_at' | 'celebrated_at' | 'created_at'>, reached: boolean, trigger: 'crossed' | 'opened'): boolean {
  if (!reached || goal.celebrated_at) return false;
  if (trigger === 'crossed') return true;
  if (!goal.completed_at) return false;
  if (!goal.created_at) return true;
  // Reached at creation (or within a minute of it, the same save): nothing to celebrate later.
  return Date.parse(goal.completed_at) - Date.parse(goal.created_at) > 60_000;
}
