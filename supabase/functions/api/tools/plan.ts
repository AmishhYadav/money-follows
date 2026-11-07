// Planning MCP tools: set_budget, create_goal, add_recurring.
// Uses `_shared/core/budget.ts`, `_shared/core/goals.ts`, and `_shared/core/recurrence.ts`.

import {
  date,
  int,
  text,
  ToolError,
  type Tool,
} from '../toolkit.ts';
import { periodOf } from '../../_shared/core/dates.ts';
import { formatMoney } from '../../_shared/core/money.ts';
import { evaluateBudgets, pinsForChange } from '../../_shared/core/budget.ts';
import { goalPlan, goalProgress } from '../../_shared/core/goals.ts';
import {
  cadenceLabel,
  firstDueFrom,
  monthlyCost,
  yearlyCost,
} from '../../_shared/core/recurrence.ts';
import { norm } from '../../_shared/core/text.ts';
import type {
  Budget,
  BudgetOverride,
  DayRule,
  Frequency,
  Goal,
  GoalMove,
  ISODate,
  Recurring,
  RecurringKind,
} from '../../_shared/core/types.ts';
import {
  loadUserDataset,
  readMoneyInput,
  resolveAccount,
  resolveCategory,
  resolveMode,
} from './shared.ts';

const VALID_FREQS: readonly Frequency[] = [
  'daily',
  'weekly',
  'biweekly',
  'monthly',
  'quarterly',
  'half_yearly',
  'yearly',
];
const VALID_DAY_RULES: readonly DayRule[] = ['same_day', 'last_day', 'last_business_day', 'nth_weekday'];
const VALID_RECURRING_KINDS: readonly RecurringKind[] = [
  'expense',
  'income',
  'transfer',
  'subscription',
  'bill',
  'emi',
  'sip',
];

export const planTools: Tool[] = [
  {
    name: 'set_budget',
    description:
      'Set or adjust the overall monthly budget (omit `category` or pass `"overall"`) or a category budget (`category` by ID or name). Preserves closed months automatically via `pinsForChange`, or sets a one-month override when `this_period_only: true`.',
    inputSchema: {
      type: 'object',
      required: ['amount'],
      properties: {
        category: {
          type: 'string',
          description: 'Category ID or name, or "overall" / omit for the overall monthly limit.',
        },
        amount: {
          type: ['number', 'string'],
          description: 'Monthly budget amount in major currency units (e.g. 15000 for ₹15,000).',
        },
        amount_minor: {
          type: 'integer',
          description: 'Optional monthly budget amount in integer minor units (paise).',
        },
        rollover: {
          type: 'boolean',
          description: 'Carry unspent (or overspent) balance into the next month (default false).',
        },
        this_period_only: {
          type: 'boolean',
          description: 'If true, only override the current (or `period_start`) month without changing future standing months.',
        },
        period_start: {
          type: 'string',
          description: 'Optional period start date YYYY-MM-DD when setting a one-period override.',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const amount = readMoneyInput(a, 'amount', 'amount_minor', {
        required: true,
        allowZero: false,
        allowNegative: false,
        label: 'amount',
      })!;

      const catRef = text(a, 'category');
      let categoryId: string | null = null;
      let categoryName = 'Overall';

      if (catRef && norm(catRef) !== 'overall' && norm(catRef) !== 'total' && norm(catRef) !== 'all') {
        const cat = resolveCategory(ds.categories, catRef, 'expense');
        if (!cat) {
          throw new ToolError(
            `Expense category "${catRef}" not found. Call list_categories to see valid expense categories.`,
          );
        }
        categoryId = cat.id;
        categoryName = cat.name;
      }

      const monthStartDay = ds.profile.month_start_day || 1;
      const anchorDate = (date(a, 'period_start') ?? ds.today) as ISODate;
      const currentPeriod = periodOf(anchorDate, monthStartDay);
      const thisPeriodOnly = a.this_period_only === true;
      const nowIso = new Date().toISOString();

      let existingBudget =
        ds.budgets.find((b) => !b.deleted_at && b.category_id === categoryId) ?? null;
      const overridesPool: BudgetOverride[] = [...ds.budgetOverrides];

      if (!existingBudget) {
        const newBudget: Budget = {
          id: crypto.randomUUID(),
          user_id: ctx.userId,
          category_id: categoryId,
          period: 'monthly',
          amount,
          rollover: a.rollover === true,
          alert_at: [80, 100],
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null,
        };
        const { data, error } = await ctx.admin
          .from('budgets')
          .insert(newBudget)
          .select('*')
          .single();
        if (error) throw new Error(`budgets insert: ${error.message}`);
        existingBudget = data as Budget;
      } else if (thisPeriodOnly) {
        // Write or update an override for `currentPeriod.start` without altering `budgets.amount`
        const existingOv = overridesPool.find(
          (o) => !o.deleted_at && o.budget_id === existingBudget!.id && o.period_start === currentPeriod.start,
        );
        if (existingOv) {
          const { data, error } = await ctx.admin
            .from('budget_overrides')
            .update({ amount, updated_at: nowIso })
            .eq('id', existingOv.id)
            .eq('user_id', ctx.userId)
            .select('*')
            .single();
          if (error) throw new Error(`budget_overrides update: ${error.message}`);
          const idx = overridesPool.findIndex((o) => o.id === existingOv.id);
          if (idx >= 0) overridesPool[idx] = data as BudgetOverride;
        } else {
          const newOv: BudgetOverride = {
            id: crypto.randomUUID(),
            user_id: ctx.userId,
            budget_id: existingBudget.id,
            period_start: currentPeriod.start,
            amount,
            created_at: nowIso,
            updated_at: nowIso,
            deleted_at: null,
          };
          const { data, error } = await ctx.admin
            .from('budget_overrides')
            .insert(newOv)
            .select('*')
            .single();
          if (error) throw new Error(`budget_overrides insert: ${error.message}`);
          overridesPool.push(data as BudgetOverride);
        }
      } else {
        // Standing change: pin closed past periods first so closed months never rewrite
        const pins = pinsForChange(existingBudget, overridesPool, currentPeriod, monthStartDay);
        if (pins.length > 0) {
          const pinRows = pins.map((p) => ({
            id: crypto.randomUUID(),
            user_id: ctx.userId,
            budget_id: p.budget_id,
            period_start: p.period_start,
            amount: p.amount,
            created_at: nowIso,
            updated_at: nowIso,
            deleted_at: null,
          }));
          const { data: insertedPins, error: pinErr } = await ctx.admin
            .from('budget_overrides')
            .insert(pinRows)
            .select('*');
          if (pinErr) throw new Error(`budget_overrides pin insert: ${pinErr.message}`);
          overridesPool.push(...((insertedPins ?? []) as BudgetOverride[]));
        }

        const patch: Record<string, unknown> = {
          amount,
          updated_at: nowIso,
        };
        if (typeof a.rollover === 'boolean') {
          patch.rollover = a.rollover;
        }
        const { data, error } = await ctx.admin
          .from('budgets')
          .update(patch)
          .eq('id', existingBudget.id)
          .eq('user_id', ctx.userId)
          .select('*')
          .single();
        if (error) throw new Error(`budgets update: ${error.message}`);
        existingBudget = data as Budget;
      }

      const budgetsList = [
        ...ds.budgets.filter((b) => b.id !== existingBudget!.id),
        existingBudget,
      ];
      const linesByTx = new Map<string, typeof ds.lines>();
      for (const l of ds.lines) {
        if (l.deleted_at) continue;
        const arr = linesByTx.get(l.transaction_id);
        if (arr) arr.push(l);
        else linesByTx.set(l.transaction_id, [l]);
      }

      const evals = evaluateBudgets({
        period: currentPeriod,
        today: ds.today,
        budgets: budgetsList,
        overrides: overridesPool,
        categories: ds.categories,
        transactions: ds.transactions,
        linesByTx,
      });

      const currentEval = evals.find((e) => e.budget.id === existingBudget!.id) ?? null;

      return {
        currency: ds.currency,
        category_id: categoryId,
        category_name: categoryName,
        this_period_only: thisPeriodOnly,
        period: currentPeriod,
        budget: existingBudget,
        evaluation: currentEval
          ? {
              ...currentEval,
              available_formatted: formatMoney(currentEval.available, ds.currency),
              spent_formatted: formatMoney(currentEval.spent, ds.currency),
              left_formatted: formatMoney(currentEval.left, ds.currency),
            }
          : null,
      };
    },
  },

  {
    name: 'create_goal',
    description:
      'Create a savings goal (e.g. "Emergency Fund", "Japan Trip") with a target amount and optional deadline or initial deposit, returning the required weekly/monthly savings pace from `_shared/core/goals.ts`.',
    inputSchema: {
      type: 'object',
      required: ['name', 'target'],
      properties: {
        name: {
          type: 'string',
          description: 'Goal name (1..80 chars).',
        },
        target: {
          type: ['number', 'string'],
          description: 'Target amount in major currency units (e.g. 100000 for ₹1,00,000).',
        },
        target_minor: {
          type: 'integer',
          description: 'Optional target amount in integer minor units (paise).',
        },
        target_date: {
          type: 'string',
          description: 'Optional target completion date YYYY-MM-DD.',
        },
        starting_amount: {
          type: ['number', 'string'],
          description: 'Optional initial saved amount in major units.',
        },
        starting_amount_minor: {
          type: 'integer',
          description: 'Optional initial saved amount in minor units.',
        },
        account: {
          type: 'string',
          description: 'Optional linked savings account ID or name.',
        },
        emoji: {
          type: 'string',
          description: 'Optional emoji or icon name (default "target").',
        },
        color: {
          type: 'string',
          description: 'Optional hex color (default "#2563EB").',
        },
        note: {
          type: 'string',
          description: 'Optional note.',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const name = text(a, 'name', { required: true, max: 80 })!;
      const targetAmount = readMoneyInput(a, 'target', 'target_minor', {
        required: true,
        allowZero: false,
        allowNegative: false,
        label: 'target',
      })!;
      const startingAmount = readMoneyInput(a, 'starting_amount', 'starting_amount_minor', {
        required: false,
        allowZero: true,
        allowNegative: false,
        label: 'starting_amount',
      });
      const targetDate = (date(a, 'target_date') ?? null) as ISODate | null;
      const accRef = text(a, 'account');
      const account = accRef ? resolveAccount(ds.accounts, accRef) : null;
      const emoji = text(a, 'emoji', { max: 40 }) ?? 'target';
      const color = text(a, 'color', { max: 20 }) ?? '#2563EB';
      const note = text(a, 'note', { max: 500 }) ?? '';

      const nowIso = new Date().toISOString();
      const goalId = crypto.randomUUID();
      const goalRow: Goal = {
        id: goalId,
        user_id: ctx.userId,
        name,
        target_amount: targetAmount,
        target_date: targetDate,
        account_id: account?.id ?? null,
        color,
        emoji,
        note,
        archived: false,
        sort_order: ds.goals.length + 1,
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
      };

      const { data, error } = await ctx.admin
        .from('goals')
        .insert(goalRow)
        .select('*')
        .single();
      if (error) throw new Error(`goals insert: ${error.message}`);
      const createdGoal = data as Goal;

      const moves: GoalMove[] = [...ds.goalMoves];
      if (startingAmount && startingAmount > 0) {
        const moveRow: GoalMove = {
          id: crypto.randomUUID(),
          user_id: ctx.userId,
          goal_id: createdGoal.id,
          transaction_id: null,
          kind: 'deposit',
          amount: startingAmount,
          date: ds.today,
          note: 'Initial balance',
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null,
        };
        const { data: moveData, error: moveErr } = await ctx.admin
          .from('goal_moves')
          .insert(moveRow)
          .select('*')
          .single();
        if (moveErr) throw new Error(`goal_moves insert: ${moveErr.message}`);
        moves.push(moveData as GoalMove);
      }

      const progress = goalProgress(createdGoal, moves);
      const plan = goalPlan(createdGoal, moves, ds.today);

      return {
        currency: ds.currency,
        goal: createdGoal,
        progress: {
          ...progress,
          saved_formatted: formatMoney(progress.saved, ds.currency),
          remaining_formatted: formatMoney(progress.remaining, ds.currency),
          target_formatted: formatMoney(createdGoal.target_amount, ds.currency),
        },
        plan: {
          ...plan,
          per_week_formatted: plan.perWeek !== null ? formatMoney(plan.perWeek, ds.currency) : null,
          per_month_formatted: plan.perMonth !== null ? formatMoney(plan.perMonth, ds.currency) : null,
        },
      };
    },
  },

  {
    name: 'add_recurring',
    description:
      'Add a recurring bill, subscription, income, EMI, SIP, or transfer. Uses `_shared/core/recurrence.ts` (`firstDueFrom`, `cadenceLabel`, `monthlyCost`, `yearlyCost`) to compute exact due dates and annualized cost.',
    inputSchema: {
      type: 'object',
      required: ['name', 'amount'],
      properties: {
        name: {
          type: 'string',
          description: 'Recurring bill or subscription name (1..120 chars, e.g. "Netflix", "House Rent").',
        },
        kind: {
          type: 'string',
          enum: ['expense', 'income', 'transfer', 'subscription', 'bill', 'emi', 'sip'],
          description: 'Recurring kind (default "subscription").',
        },
        amount: {
          type: ['number', 'string'],
          description: 'Recurring amount in major currency units (e.g. 649 for ₹649).',
        },
        amount_minor: {
          type: 'integer',
          description: 'Optional recurring amount in integer minor units (paise).',
        },
        freq: {
          type: 'string',
          enum: ['daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'half_yearly', 'yearly'],
          description: 'Recurrence frequency (default "monthly").',
        },
        interval: {
          type: 'integer',
          description: 'Every N frequency units (default 1).',
        },
        anchor_date: {
          type: 'string',
          description: 'Anchor/first due date YYYY-MM-DD (defaults to today).',
        },
        day_rule: {
          type: 'string',
          enum: ['same_day', 'last_day', 'last_business_day', 'nth_weekday'],
          description: 'Day-of-month rule for monthly/quarterly/yearly recurrences (default "same_day").',
        },
        category: {
          type: 'string',
          description: 'Category ID or name.',
        },
        account: {
          type: 'string',
          description: 'Account ID or name.',
        },
        to_account: {
          type: 'string',
          description: 'Destination account ID or name (when kind is "transfer").',
        },
        mode: {
          type: 'string',
          description: 'Payment mode ID or name.',
        },
        auto_post: {
          type: 'boolean',
          description: 'Automatically post a transaction when due (default false).',
        },
        remind_days: {
          type: 'integer',
          description: 'Days before due date to remind the user (0..30, default 2).',
        },
        trial_ends_on: {
          type: 'string',
          description: 'Optional free trial end date YYYY-MM-DD.',
        },
        ends_on: {
          type: 'string',
          description: 'Optional end date YYYY-MM-DD.',
        },
        note: {
          type: 'string',
          description: 'Optional note.',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const name = text(a, 'name', { required: true, max: 120 })!;
      const kind = (text(a, 'kind') ?? 'subscription') as RecurringKind;
      if (!VALID_RECURRING_KINDS.includes(kind)) {
        throw new ToolError(`kind must be one of: ${VALID_RECURRING_KINDS.join(', ')}.`);
      }

      const amount = readMoneyInput(a, 'amount', 'amount_minor', {
        required: true,
        allowZero: false,
        allowNegative: false,
        label: 'amount',
      })!;

      const freq = (text(a, 'freq') ?? 'monthly') as Frequency;
      if (!VALID_FREQS.includes(freq)) {
        throw new ToolError(`freq must be one of: ${VALID_FREQS.join(', ')}.`);
      }

      const interval = int(a, 'interval', { min: 1, max: 60 }) ?? 1;
      const anchorDate = (date(a, 'anchor_date') ?? ds.today) as ISODate;
      const dayRule = (text(a, 'day_rule') ?? 'same_day') as DayRule;
      if (!VALID_DAY_RULES.includes(dayRule)) {
        throw new ToolError(`day_rule must be one of: ${VALID_DAY_RULES.join(', ')}.`);
      }

      const account = resolveAccount(
        ds.accounts,
        text(a, 'account'),
        ds.profile.default_account_id,
      );
      if (!account) {
        throw new ToolError('No account available for recurring rule.');
      }

      let toAccountId: string | null = null;
      if (kind === 'transfer') {
        const toAccRef = text(a, 'to_account');
        if (!toAccRef) throw new ToolError('to_account is required when kind is "transfer".');
        const toAcc = resolveAccount(ds.accounts, toAccRef);
        if (!toAcc) throw new ToolError(`to_account "${toAccRef}" not found.`);
        toAccountId = toAcc.id;
      }

      const catRef = text(a, 'category');
      const preferredCatKind = kind === 'income' ? 'income' : 'expense';
      const category = catRef ? resolveCategory(ds.categories, catRef, preferredCatKind) : null;
      if (catRef && !category) {
        throw new ToolError(`Category "${catRef}" not found.`);
      }

      const mode = resolveMode(ds.modes, text(a, 'mode'), ds.profile.default_mode_id);
      const remindDays = int(a, 'remind_days', { min: 0, max: 30 }) ?? 2;
      const trialEndsOn = (date(a, 'trial_ends_on') ?? null) as ISODate | null;
      const endsOn = (date(a, 'ends_on') ?? null) as ISODate | null;
      const note = text(a, 'note', { max: 500 }) ?? '';

      const nextDate = firstDueFrom(
        {
          freq,
          interval,
          anchor_date: anchorDate,
          day_rule: dayRule,
          ends_on: endsOn,
        },
        ds.today,
      );

      const nowIso = new Date().toISOString();
      const row: Recurring = {
        id: crypto.randomUUID(),
        user_id: ctx.userId,
        kind,
        name,
        amount,
        currency: account.currency || ds.currency,
        account_id: account.id,
        to_account_id: toAccountId,
        category_id: category?.id ?? null,
        mode_id: mode?.id ?? null,
        payee: name,
        note,
        tags: [],
        freq,
        interval,
        day_rule: dayRule,
        anchor_date: anchorDate,
        next_date: nextDate,
        ends_on: endsOn,
        total_occurrences: null,
        posted_count: 0,
        auto_post: a.auto_post === true,
        remind_days: remindDays,
        trial_ends_on: trialEndsOn,
        price_history: [{ date: anchorDate, amount }],
        paused: false,
        loan_id: null,
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
      };

      const { data, error } = await ctx.admin
        .from('recurrings')
        .insert(row)
        .select('*')
        .single();
      if (error) throw new Error(`recurrings insert: ${error.message}`);
      const created = data as Recurring;

      const monthly = monthlyCost(created);
      const yearly = yearlyCost(created);

      return {
        currency: ds.currency,
        recurring: created,
        cadence_label: cadenceLabel(created),
        next_due_date: created.next_date,
        monthly_equivalent: monthly,
        monthly_equivalent_formatted: formatMoney(monthly, ds.currency),
        yearly_equivalent: yearly,
        yearly_equivalent_formatted: formatMoney(yearly, ds.currency),
      };
    },
  },
];
