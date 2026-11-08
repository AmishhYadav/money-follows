// Planning MCP tools: set_budget, create_goal, add_recurring.
// Uses `_shared/core/budget.ts`, `_shared/core/goals.ts`, and `_shared/core/recurrence.ts`.

import {
  int,
  text,
  ToolError,
  uuid,
  type Tool,
} from '../toolkit.ts';
import { addDays, localDateOf, periodOf } from '../../_shared/core/dates.ts';
import { linesByTxn } from '../../_shared/core/ledger.ts';
import {
  evaluateBudgets,
  indexSpend,
  pinsForChange,
} from '../../_shared/core/budget.ts';
import { goalPlan, goalProgress } from '../../_shared/core/goals.ts';
import {
  cadenceLabel,
  firstDueFrom,
  monthlyCost,
  yearlyCost,
} from '../../_shared/core/recurrence.ts';
import { COLORS, type Budget, type BudgetOverride, type ColorName, type Freq, type Goal, type LocalDate, type Recurring, type RecurringKind } from '../../_shared/core/types.ts';
import {
  fmtMoney,
  fold,
  loadUserDataset,
  optDate,
  readMoneyInput,
  resolveAccount,
  resolveCategory,
  resolveMode,
  requireAccountCurrency,
} from './shared.ts';

const VALID_FREQS: readonly Freq[] = ['daily', 'weekly', 'monthly', 'yearly'];
const VALID_RECURRING_KINDS: readonly RecurringKind[] = [
  'bill',
  'subscription',
  'income',
  'emi',
  'sip',
  'transfer',
];

export const planTools: Tool[] = [
  {
    name: 'set_budget',
    title: 'Set monthly budget',
    annotations: { destructiveHint: false, idempotentHint: true },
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
          description:
            'If true, only override the current (or `period_start`) month without changing future standing months.',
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
        currency: ds.currency,
        label: 'amount',
      })!;

      const catRef = text(a.category, 'category', { optional: true });
      let categoryId: string | null = null;
      let categoryName = 'Overall';

      if (catRef && fold(catRef) !== 'overall' && fold(catRef) !== 'total' && fold(catRef) !== 'all') {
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
      const anchorDate = optDate(a.period_start, 'period_start') ?? ds.today;
      const currentPeriod = periodOf(anchorDate, monthStartDay);
      const thisPeriodOnly = a.this_period_only === true;
      const nowIso = new Date().toISOString();

      let existingBudget =
        ds.budgets.find((b) => !b.deleted_at && b.category_id === categoryId) ?? null;
      const overridesPool: BudgetOverride[] = [...ds.budgetOverrides];

      if (!existingBudget) {
        const newBudget: Budget = {
          id: uuid(),
          user_id: ctx.userId,
          category_id: categoryId,
          amount,
          rollover: a.rollover === true,
          starts_on: currentPeriod.start,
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
        const existingOv = overridesPool.find(
          (o) =>
            !o.deleted_at &&
            o.budget_id === existingBudget!.id &&
            o.period_start === currentPeriod.start,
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
            id: uuid(),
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
        const pins = pinsForChange({
          budget: existingBudget,
          overrides: overridesPool,
          newAmount: amount,
          current: currentPeriod,
          startDay: monthStartDay,
        });
        if (pins.length > 0) {
          const pinRows: BudgetOverride[] = pins.map((p) => ({
            id: uuid(),
            user_id: ctx.userId,
            budget_id: existingBudget!.id,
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
      const linesMap = linesByTxn(ds.lines);
      const expenseCatIds = new Set(
        ds.categories.filter((c) => !c.deleted_at && c.kind === 'expense').map((c) => c.id),
      );
      const dateMap = new Map<string, LocalDate>();
      for (const t of ds.transactions) {
        if (!t.deleted_at) dateMap.set(t.id, localDateOf(t.occurred_at, ds.timeZone));
      }
      const spendIdx = indexSpend(
        ds.transactions,
        dateMap,
        linesMap,
        (id) => !!id && expenseCatIds.has(id),
        monthStartDay,
      );

      const evalSet = evaluateBudgets({
        budgets: budgetsList,
        overrides: overridesPool,
        categories: ds.categories,
        index: spendIdx,
        period: currentPeriod,
        today: ds.today,
        startDay: monthStartDay,
      });

      const currentEval =
        categoryId === null
          ? evalSet.overall
          : (evalSet.categories.find((e) => e.budget.id === existingBudget!.id) ?? null);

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
              available_formatted: fmtMoney(currentEval.available, ds.currency),
              spent_formatted: fmtMoney(currentEval.spent, ds.currency),
              left_formatted: fmtMoney(currentEval.left, ds.currency),
            }
          : null,
      };
    },
  },

  {
    name: 'create_goal',
    title: 'Create savings goal',
    annotations: { destructiveHint: false },
    description:
      'Create a savings goal (e.g. "Emergency Fund", "Japan Trip") with a target amount and optional deadline or initial deposit, returning the required weekly/monthly savings pace from `_shared/core/goals.ts`.',
    inputSchema: {
      type: 'object',
      required: ['name', 'target'],
      properties: {
        name: {
          type: 'string',
          description: 'Goal name (1..60 chars).',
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
          description: 'Optional emoji or icon name.',
        },
        color: {
          type: 'string',
          enum: [...COLORS],
          description: 'Optional color name (default "blue").',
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
      const name = text(a.name, 'name', { max: 60 })!;
      const targetAmount = readMoneyInput(a, 'target', 'target_minor', {
        required: true,
        allowZero: false,
        allowNegative: false,
        currency: ds.currency,
        label: 'target',
      })!;
      const startingAmount =
        readMoneyInput(a, 'starting_amount', 'starting_amount_minor', {
          required: false,
          allowZero: true,
          allowNegative: false,
          currency: ds.currency,
          label: 'starting_amount',
        }) ?? 0;

      const targetDate = optDate(a.target_date, 'target_date');
      const accRef = text(a.account, 'account', { optional: true });
      const account = accRef ? resolveAccount(ds.accounts, accRef) : null;
      if (account) requireAccountCurrency(account, ds.currency, 'account');
      const emoji = text(a.emoji, 'emoji', { max: 8, optional: true });
      const rawColor = text(a.color, 'color', { max: 20, optional: true });
      const color: ColorName =
        rawColor && (COLORS as readonly string[]).includes(rawColor)
          ? (rawColor as ColorName)
          : 'blue';
      const note = text(a.note, 'note', { max: 500, optional: true });

      const nowIso = new Date().toISOString();
      const reachedAtStart = startingAmount >= targetAmount;
      const goalRow: Goal = {
        id: uuid(),
        user_id: ctx.userId,
        name,
        emoji,
        color,
        target: targetAmount,
        currency: account?.currency || ds.currency,
        target_date: targetDate,
        account_id: account?.id ?? null,
        starting_amount: startingAmount,
        completed_at: reachedAtStart ? nowIso : null,
        celebrated_at: reachedAtStart ? nowIso : null,
        archived: false,
        position: ds.goals.length + 1,
        note,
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

      const progMap = goalProgress([createdGoal], ds.goalMoves);
      const progress = progMap.get(createdGoal.id)!;
      const plan = goalPlan({
        target: createdGoal.target,
        saved: progress.saved,
        targetDate: createdGoal.target_date,
        today: ds.today,
        start: ds.today,
        startSaved: createdGoal.starting_amount,
      });

      return {
        currency: createdGoal.currency,
        goal: createdGoal,
        progress: {
          ...progress,
          saved_formatted: fmtMoney(progress.saved, createdGoal.currency),
          left_formatted: fmtMoney(progress.left, createdGoal.currency),
          target_formatted: fmtMoney(createdGoal.target, createdGoal.currency),
        },
        plan: {
          ...plan,
          per_week_formatted: fmtMoney(plan.perWeek, createdGoal.currency),
          per_month_formatted: fmtMoney(plan.perMonth, createdGoal.currency),
        },
      };
    },
  },

  {
    name: 'add_recurring',
    title: 'Add recurring bill or subscription',
    annotations: { destructiveHint: false },
    description:
      'Add a recurring bill, subscription, income, EMI, SIP, or transfer. Uses `_shared/core/recurrence.ts` (`firstDueFrom`, `cadenceLabel`, `monthlyCost`, `yearlyCost`) to compute exact due dates and annualized cost.',
    inputSchema: {
      type: 'object',
      required: ['name', 'amount'],
      properties: {
        name: {
          type: 'string',
          description:
            'Recurring bill or subscription name (1..60 chars, e.g. "Netflix", "House Rent").',
        },
        kind: {
          type: 'string',
          enum: ['bill', 'subscription', 'income', 'emi', 'sip', 'transfer', 'expense'],
          description: 'Recurring kind (default "subscription"; "expense" maps to "bill").',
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
          enum: ['daily', 'weekly', 'monthly', 'yearly'],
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
          enum: ['same', 'last', 'same_day', 'last_day'],
          description:
            'Day-of-month rule for monthly/yearly recurrences ("same" or "last", default "same").',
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
          description:
            'Ignored. Rules created through the connector are remind-only (auto_post is always false); the user can switch on auto-posting in the app after reviewing the rule.',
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
      const name = text(a.name, 'name', { max: 60 })!;
      const rawKind = text(a.kind, 'kind', { optional: true }) ?? 'subscription';
      const kind: RecurringKind =
        rawKind === 'expense' ? 'bill' : (rawKind as RecurringKind);
      if (!VALID_RECURRING_KINDS.includes(kind)) {
        throw new ToolError(`kind must be one of: ${VALID_RECURRING_KINDS.join(', ')}.`);
      }

      const amount = readMoneyInput(a, 'amount', 'amount_minor', {
        required: true,
        allowZero: false,
        allowNegative: false,
        currency: ds.currency,
        label: 'amount',
      })!;

      const freq = (text(a.freq, 'freq', { optional: true }) ?? 'monthly') as Freq;
      if (!VALID_FREQS.includes(freq)) {
        throw new ToolError(`freq must be one of: ${VALID_FREQS.join(', ')}.`);
      }

      const interval = int(a.interval, 'interval', { min: 1, max: 60, fallback: 1 });
      const anchorDate = optDate(a.anchor_date, 'anchor_date') ?? ds.today;
      const rawDayRule = text(a.day_rule, 'day_rule', { optional: true }) ?? 'same';
      const dayRule: 'same' | 'last' =
        rawDayRule === 'last' || rawDayRule === 'last_day' ? 'last' : 'same';

      const account = resolveAccount(
        ds.accounts,
        text(a.account, 'account', { optional: true }),
        ds.profile.settings?.default_account_id ?? null,
      );
      if (!account) {
        throw new ToolError('No account available for recurring rule.');
      }
      requireAccountCurrency(account, ds.currency, 'account');

      let toAccountId: string | null = null;
      if (kind === 'transfer') {
        const toAccRef = text(a.to_account, 'to_account', { optional: true });
        if (!toAccRef) throw new ToolError('to_account is required when kind is "transfer".');
        const toAcc = resolveAccount(ds.accounts, toAccRef);
        if (!toAcc) throw new ToolError(`to_account "${toAccRef}" not found.`);
        requireAccountCurrency(toAcc, ds.currency, 'to_account');
        toAccountId = toAcc.id;
      }

      const catRef = text(a.category, 'category', { optional: true });
      const preferredCatKind = kind === 'income' ? 'income' : 'expense';
      const category = catRef ? resolveCategory(ds.categories, catRef, preferredCatKind) : null;
      if (catRef && !category) {
        throw new ToolError(`Category "${catRef}" not found.`);
      }

      const mode = resolveMode(
        ds.modes,
        text(a.mode, 'mode', { optional: true }),
        ds.profile.settings?.default_mode_id ?? null,
      );
      const remindDays = int(a.remind_days, 'remind_days', { min: 0, max: 30, fallback: 2 });
      const trialEndsOn = optDate(a.trial_ends_on, 'trial_ends_on');
      const endsOn = optDate(a.ends_on, 'ends_on');
      const note = text(a.note, 'note', { max: 500, optional: true });

      const nextDue =
        firstDueFrom(
          {
            freq,
            interval,
            anchor_date: anchorDate,
            day_rule: dayRule,
            ends_on: endsOn,
          },
          ds.today,
        ) ?? (endsOn ? addDays(endsOn, 1) : anchorDate);

      const nowIso = new Date().toISOString();
      const row: Recurring = {
        id: uuid(),
        user_id: ctx.userId,
        kind,
        name,
        amount,
        currency: account.currency || ds.currency,
        account_id: account.id,
        to_account_id: toAccountId,
        category_id: category?.id ?? null,
        payee_id: null,
        mode_id: mode?.id ?? null,
        freq,
        interval,
        anchor_date: anchorDate,
        day_rule: dayRule,
        next_due: nextDue,
        ends_on: endsOn,
        auto_post: false, // connector-created rules only remind; the owner opts in to auto-posting in the app
        remind_days: remindDays,
        trial_ends_on: trialEndsOn,
        status: 'active',
        loan_id: null,
        price_history: [{ on: anchorDate, amount }],
        note,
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
        currency: created.currency,
        recurring: created,
        cadence_label: cadenceLabel(created),
        next_due: created.next_due,
        monthly_equivalent: monthly,
        monthly_equivalent_formatted: fmtMoney(monthly, created.currency),
        yearly_equivalent: yearly,
        yearly_equivalent_formatted: fmtMoney(yearly, created.currency),
        auto_post: false,
        notice:
          a.auto_post === true
            ? 'Saved as remind-only: auto_post was ignored. Connector-created rules never post transactions on their own; the user can turn on auto-posting in the app.'
            : 'Saved as remind-only: the user gets a reminder when it is due and can turn on auto-posting in the app.',
      };
    },
  },
];
