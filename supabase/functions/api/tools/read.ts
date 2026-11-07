// Read-only MCP tools: money_overview, list_categories, search_transactions,
// get_report, get_uncategorized.
// All math is delegated to `_shared/core/*` modules — never re-implemented here.

import {
  int,
  text,
  ToolError,
  type Tool,
} from '../toolkit.ts';
import {
  addDays,
  daysLeftIn,
  localDateOf,
  localMinutesOf,
  periodOf,
  weekdayOf,
} from '../../_shared/core/dates.ts';
import {
  accountBalances,
  incomeOf,
  linesByTxn,
  spendParts,
} from '../../_shared/core/ledger.ts';
import {
  evaluateBudgets,
  forecastMonthEnd,
  indexSpend,
  safeToSpend,
} from '../../_shared/core/budget.ts';
import { netWorth, ratesFromTransactions } from '../../_shared/core/networth.ts';
import { owedTotals, personBalances } from '../../_shared/core/people.ts';
import {
  detectRecurring,
  obligationsIn,
  paidOccurrences,
  upcoming,
  type DetectInput,
} from '../../_shared/core/recurrence.ts';
import { goalPlan, goalProgress, plannedForPeriod } from '../../_shared/core/goals.ts';
import { groupByDay, searchTransactions, totalsOf } from '../../_shared/core/search.ts';
import { suggestCategories } from '../../_shared/core/predict.ts';
import { payeeKey } from '../../_shared/core/text.ts';
import {
  buildBooks,
  byMode,
  cashFlow,
  comparePeriods,
  forecastReport,
  groupReport,
  heatmap,
  moneyFlow,
  monthlySeries,
  recap,
  spendingByCategory,
  subscriptionsPerYear,
  topPayees,
  weekdayPattern,
  yearReview,
} from '../../_shared/core/reports.ts';
import type { LocalDate, Transaction } from '../../_shared/core/types.ts';
import {
  fmtMoney,
  loadUserDataset,
  optDate,
  resolveAccount,
  resolveCategory,
  resolveGroup,
  resolvePerson,
} from './shared.ts';

export const readTools: Tool[] = [
  {
    name: 'money_overview',
    title: 'Money overview',
    annotations: { readOnlyHint: true },
    description:
      'Complete snapshot of the user’s finances today: current budget period spending, income, net, overall and category budgets, safe-to-spend per day, month-end forecast, account balances, net worth, who owes whom, upcoming bills in the next 7 days, active savings goals, and count of inbox items awaiting review. Numeric amounts are integer minor units (paise: 100 = ₹1.00) matching the app core directly, accompanied by formatted currency strings.',
    inputSchema: {
      type: 'object',
      properties: {
        as_of: {
          type: 'string',
          description:
            'Optional YYYY-MM-DD date to anchor the overview (defaults to today in the user’s timezone).',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const today = optDate(a.as_of, 'as_of') ?? ds.today;
      const startDay = ds.profile.month_start_day || 1;
      const period = periodOf(today, startDay);
      const linesMap = linesByTxn(ds.lines);
      const expenseCatIds = new Set(
        ds.categories.filter((c) => !c.deleted_at && c.kind === 'expense').map((c) => c.id),
      );
      const isExpenseCategory = (id: string | null) => !!id && expenseCatIds.has(id);

      const dateMap = new Map<string, LocalDate>();
      for (const t of ds.transactions) {
        if (!t.deleted_at) dateMap.set(t.id, localDateOf(t.occurred_at, ds.timeZone));
      }

      const spendIdx = indexSpend(
        ds.transactions,
        dateMap,
        linesMap,
        isExpenseCategory,
        startDay,
      );
      const periodSpend = spendIdx.get(period.start) ?? {
        total: 0,
        byCategory: new Map(),
        fixed: 0,
      };

      let periodIncome = 0;
      let periodExpenseAll = 0;
      for (const t of ds.transactions) {
        if (t.deleted_at) continue;
        const d = dateMap.get(t.id)!;
        if (d < period.start || d > period.end) continue;
        periodIncome += incomeOf(t, isExpenseCategory);
        for (const p of spendParts(t, linesMap.get(t.id), isExpenseCategory)) {
          periodExpenseAll += p.amount;
        }
      }

      const budgetSet = evaluateBudgets({
        budgets: ds.budgets,
        overrides: ds.budgetOverrides,
        categories: ds.categories,
        index: spendIdx,
        period,
        today,
        startDay,
      });

      const balances = accountBalances(
        ds.accounts,
        ds.transactions,
        ds.settlements,
        ds.timeZone,
        ds.currency,
      );
      const rates = ratesFromTransactions(ds.transactions, ds.currency);
      const nw = netWorth(ds.accounts, balances, rates, ds.currency);

      const rulesById = new Map(ds.recurrings.map((r) => [r.id, r]));
      const paidSet = paidOccurrences(ds.transactions, (id) => dateMap.get(id), rulesById);
      const reservedBills = obligationsIn(ds.recurrings, period, today, {
        paid: paidSet,
        currency: ds.currency,
      });

      const goalProgMap = goalProgress(ds.goals, ds.goalMoves, balances);
      const plannedGoals = plannedForPeriod(goalProgMap.values(), period, today);
      const daysLeft = daysLeftIn(period, today);
      const overallLimit = budgetSet.overall?.available ?? 0;

      const safePerDay = safeToSpend({
        limit: overallLimit,
        spent: periodSpend.total,
        reserved: reservedBills,
        plannedGoals,
        daysLeft,
      });

      const forecast = forecastMonthEnd({
        spent: periodSpend.total,
        fixedSpent: periodSpend.fixed,
        reserved: reservedBills,
        limit: budgetSet.overall ? budgetSet.overall.available : null,
        period,
        today,
      });

      const pBalances = personBalances(ds.transactions, ds.shares, ds.settlements);
      const owed = owedTotals(pBalances);
      const upcomingItems = upcoming(ds.recurrings, today, addDays(today, 7), today, {
        paid: paidSet,
      });

      const catById = new Map(ds.categories.map((c) => [c.id, c]));
      const personById = new Map(ds.people.map((p) => [p.id, p]));

      const activeGoals = ds.goals
        .filter((g) => !g.archived && !g.deleted_at)
        .map((g) => {
          const prog = goalProgMap.get(g.id)!;
          const plan = goalPlan({
            target: g.target,
            saved: prog.saved,
            targetDate: g.target_date,
            today,
            start: g.created_at ? localDateOf(g.created_at, ds.timeZone) : undefined,
            startSaved: g.starting_amount,
          });
          return {
            id: g.id,
            name: g.name,
            target: g.target,
            target_formatted: fmtMoney(g.target, ds.currency),
            saved: prog.saved,
            saved_formatted: fmtMoney(prog.saved, ds.currency),
            left: prog.left,
            fraction: prog.fraction,
            reached: prog.reached,
            target_date: g.target_date,
            status: plan.status,
            per_week: plan.perWeek,
            per_month: plan.perMonth,
          };
        });

      const inboxCount = ds.transactions.filter((t) => !t.deleted_at && t.needs_review).length;
      const uncategorizedCount = ds.transactions.filter(
        (t) =>
          !t.deleted_at &&
          (t.kind === 'expense' || t.kind === 'income') &&
          t.category_id === null &&
          !linesMap.has(t.id),
      ).length;

      return {
        today,
        timezone: ds.timeZone,
        currency: ds.currency,
        unit: 'minor (integer paise: 100 = 1.00 major unit)',
        period: {
          start: period.start,
          end: period.end,
          month: period.month,
          spent: periodSpend.total,
          spent_formatted: fmtMoney(periodSpend.total, ds.currency),
          spent_fixed: periodSpend.fixed,
          spent_all_including_excluded: periodExpenseAll,
          income: periodIncome,
          income_formatted: fmtMoney(periodIncome, ds.currency),
          net: periodIncome - periodSpend.total,
          net_formatted: fmtMoney(periodIncome - periodSpend.total, ds.currency),
          overall_budget: budgetSet.overall
            ? {
                ...budgetSet.overall,
                available_formatted: fmtMoney(budgetSet.overall.available, ds.currency),
                spent_formatted: fmtMoney(budgetSet.overall.spent, ds.currency),
                left_formatted: fmtMoney(budgetSet.overall.left, ds.currency),
              }
            : null,
          category_budgets: budgetSet.categories.map((b) => ({
            ...b,
            category_name: b.categoryId ? (catById.get(b.categoryId)?.name ?? 'Unknown') : 'Overall',
            available_formatted: fmtMoney(b.available, ds.currency),
            spent_formatted: fmtMoney(b.spent, ds.currency),
            left_formatted: fmtMoney(b.left, ds.currency),
          })),
          safe_to_spend_per_day: safePerDay,
          safe_to_spend_per_day_formatted: fmtMoney(safePerDay, ds.currency),
          days_left: daysLeft,
          reserved_bills: reservedBills,
          planned_goals: plannedGoals,
          forecast: {
            ...forecast,
            projected_formatted: fmtMoney(forecast.projected, ds.currency),
          },
        },
        net_worth: {
          assets: nw.assets,
          assets_formatted: fmtMoney(nw.assets, ds.currency),
          liabilities: nw.liabilities,
          liabilities_formatted: fmtMoney(nw.liabilities, ds.currency),
          net: nw.net,
          net_formatted: fmtMoney(nw.net, ds.currency),
          by_type: nw.byType,
        },
        accounts: ds.accounts
          .filter((acc) => !acc.archived && !acc.deleted_at)
          .map((acc) => {
            const bal = balances.get(acc.id) ?? acc.opening_balance;
            return {
              id: acc.id,
              name: acc.name,
              type: acc.type,
              currency: acc.currency,
              balance: bal,
              balance_formatted: fmtMoney(bal, acc.currency),
              credit_limit: acc.credit_limit,
              include_in_net_worth: acc.include_in_net_worth,
            };
          }),
        people: {
          owed_to_me: owed.owedToMe,
          owed_to_me_formatted: fmtMoney(owed.owedToMe, ds.currency),
          i_owe: owed.iOwe,
          i_owe_formatted: fmtMoney(owed.iOwe, ds.currency),
          net: owed.owedToMe - owed.iOwe,
          net_formatted: fmtMoney(owed.owedToMe - owed.iOwe, ds.currency),
          open_balances: [...pBalances.entries()]
            .filter(([, bal]) => bal !== 0)
            .map(([personId, bal]) => ({
              person_id: personId,
              name: personById.get(personId)?.name ?? personId,
              balance: bal,
              balance_formatted: fmtMoney(Math.abs(bal), ds.currency),
              direction: bal > 0 ? 'owes_you' : 'you_owe',
            })),
        },
        upcoming_7_days: upcomingItems.map((u) => ({
          recurring_id: u.recurring.id,
          name: u.recurring.name,
          kind: u.recurring.kind,
          date: u.date,
          type: u.type,
          in_days: u.inDays,
          amount: u.recurring.amount,
          amount_formatted: fmtMoney(u.recurring.amount, u.recurring.currency),
        })),
        goals: activeGoals,
        inbox: {
          needs_review_count: inboxCount,
          uncategorized_count: uncategorizedCount,
        },
        recent_insights: ds.insights.slice(0, 5).map((ins) => ({
          id: ins.id,
          kind: ins.kind,
          title: ins.title,
          period_start: ins.period_start,
          period_end: ins.period_end,
          pinned: ins.pinned,
          created_at: ins.created_at,
        })),
      };
    },
  },

  {
    name: 'list_categories',
    title: 'List categories & entities',
    annotations: { readOnlyHint: true },
    description:
      'List the user’s two-level category tree (expense and income), payment modes, accounts, people, and groups with their IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        include_archived: {
          type: 'boolean',
          description: 'Include archived categories, accounts, and modes (default false).',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const includeArchived = a.include_archived === true;

      const cats = ds.categories.filter((c) => !c.deleted_at && (includeArchived || !c.archived));
      const roots = cats.filter((c) => c.parent_id === null);
      const childrenByParent = new Map<string, typeof cats>();
      for (const c of cats) {
        if (!c.parent_id) continue;
        const list = childrenByParent.get(c.parent_id);
        if (list) list.push(c);
        else childrenByParent.set(c.parent_id, [c]);
      }

      const formatTree = (kind: 'expense' | 'income') =>
        roots
          .filter((r) => r.kind === kind)
          .map((r) => ({
            id: r.id,
            name: r.name,
            kind: r.kind,
            icon: r.icon,
            color: r.color,
            budget_type: r.budget_type,
            archived: r.archived,
            children: (childrenByParent.get(r.id) ?? []).map((ch) => ({
              id: ch.id,
              name: ch.name,
              parent_id: ch.parent_id,
              icon: ch.icon,
              color: ch.color,
              budget_type: ch.budget_type,
              archived: ch.archived,
            })),
          }));

      return {
        currency: ds.currency,
        expense_categories: formatTree('expense'),
        income_categories: formatTree('income'),
        flat_categories: cats.map((c) => ({
          id: c.id,
          name: c.name,
          parent_id: c.parent_id,
          kind: c.kind,
          budget_type: c.budget_type,
        })),
        accounts: ds.accounts
          .filter((acc) => !acc.deleted_at && (includeArchived || !acc.archived))
          .map((acc) => ({
            id: acc.id,
            name: acc.name,
            type: acc.type,
            currency: acc.currency,
            archived: acc.archived,
          })),
        payment_modes: ds.modes
          .filter((m) => !m.deleted_at && (includeArchived || !m.archived))
          .map((m) => ({
            id: m.id,
            key: m.key,
            name: m.name,
            icon: m.icon,
            archived: m.archived,
          })),
        people: ds.people
          .filter((p) => !p.deleted_at && (includeArchived || !p.archived))
          .map((p) => ({
            id: p.id,
            name: p.name,
            phone: p.phone,
            upi_id: p.upi_id,
          })),
        groups: ds.groups
          .filter((g) => !g.deleted_at && (includeArchived || !g.archived))
          .map((g) => ({
            id: g.id,
            name: g.name,
            kind: g.kind,
            emoji: g.emoji,
            member_person_ids: ds.groupMembers
              .filter((gm) => !gm.deleted_at && gm.group_id === g.id)
              .map((gm) => gm.person_id),
          })),
      };
    },
  },

  {
    name: 'search_transactions',
    title: 'Search transactions',
    annotations: { readOnlyHint: true },
    description:
      'Search and filter transactions using the core search engine. Supports query operators (`>500`, `500-1000`, `#tag`, `@person`, `cat:food`, `acct:hdfc`, `mode:upi`, `is:split`, `is:review`, `is:income`, `is:transfer`, `before:YYYY-MM-DD`, `after:YYYY-MM-DD`, `date:YYYY-MM`) as well as explicit filters.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Free-text and operator query string (e.g. "swiggy >300 date:2026-11").',
        },
        date_from: { type: 'string', description: 'Inclusive start date (YYYY-MM-DD).' },
        date_to: { type: 'string', description: 'Inclusive end date (YYYY-MM-DD).' },
        category: {
          type: 'string',
          description: 'Filter by category ID or name (includes child categories).',
        },
        account: { type: 'string', description: 'Filter by account ID or name.' },
        person: { type: 'string', description: 'Filter by person ID or name.' },
        kind: {
          type: 'string',
          enum: ['expense', 'income', 'transfer', 'adjustment'],
          description: 'Filter by transaction kind.',
        },
        needs_review: {
          type: 'boolean',
          description: 'When true, only return inbox transactions needing review.',
        },
        limit: {
          type: 'integer',
          description: 'Maximum rows to return (1..500, default 100).',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const rawQuery = text(a.query, 'query', { optional: true }) ?? '';
      const dateFrom = optDate(a.date_from, 'date_from');
      const dateTo = optDate(a.date_to, 'date_to');
      const catRef = text(a.category, 'category', { optional: true });
      const accRef = text(a.account, 'account', { optional: true });
      const personRef = text(a.person, 'person', { optional: true });
      const kindFilter = text(a.kind, 'kind', { optional: true });
      const needsReview = typeof a.needs_review === 'boolean' ? a.needs_review : undefined;
      const limit = int(a.limit, 'limit', { min: 1, max: 500, fallback: 100 });

      const linesMap = linesByTxn(ds.lines);
      const sharesByTx = new Map<string, typeof ds.shares>();
      const sharePeople = new Map<string, string[]>();
      for (const sh of ds.shares) {
        if (sh.deleted_at) continue;
        const arr = sharesByTx.get(sh.transaction_id);
        if (arr) arr.push(sh);
        else sharesByTx.set(sh.transaction_id, [sh]);
        if (sh.person_id) {
          const pArr = sharePeople.get(sh.transaction_id);
          if (pArr) pArr.push(sh.person_id);
          else sharePeople.set(sh.transaction_id, [sh.person_id]);
        }
      }

      const dateMap = new Map<string, LocalDate>();
      for (const t of ds.transactions) {
        if (!t.deleted_at) dateMap.set(t.id, localDateOf(t.occurred_at, ds.timeZone));
      }

      let matched = searchTransactions(
        ds.transactions.filter((t) => !t.deleted_at),
        rawQuery,
        {
          timeZone: ds.timeZone,
          currency: ds.currency,
          categories: new Map(ds.categories.map((c) => [c.id, c])),
          accounts: new Map(ds.accounts.map((ac) => [ac.id, ac])),
          modes: new Map(ds.modes.map((m) => [m.id, m])),
          people: new Map(ds.people.map((p) => [p.id, p])),
          sharePeople,
          dateOf: dateMap,
        },
        ds.today,
      );

      if (dateFrom) matched = matched.filter((t) => (dateMap.get(t.id) ?? '') >= dateFrom);
      if (dateTo) matched = matched.filter((t) => (dateMap.get(t.id) ?? '') <= dateTo);
      if (kindFilter) matched = matched.filter((t) => t.kind === kindFilter);
      if (needsReview !== undefined) matched = matched.filter((t) => t.needs_review === needsReview);

      if (catRef) {
        const cat = resolveCategory(ds.categories, catRef);
        if (!cat) {
          throw new ToolError(`Category "${catRef}" not found.`);
        }
        const validCatIds = new Set<string>([
          cat.id,
          ...ds.categories.filter((c) => c.parent_id === cat.id).map((c) => c.id),
        ]);
        matched = matched.filter((t) => {
          if (t.category_id && validCatIds.has(t.category_id)) return true;
          const txLines = linesMap.get(t.id);
          return txLines ? txLines.some((l) => l.category_id && validCatIds.has(l.category_id)) : false;
        });
      }

      if (accRef) {
        const acc = resolveAccount(ds.accounts, accRef);
        if (acc) {
          matched = matched.filter((t) => t.account_id === acc.id || t.to_account_id === acc.id);
        }
      }

      if (personRef) {
        const person = resolvePerson(ds.people, personRef);
        if (!person) throw new ToolError(`Person "${personRef}" not found.`);
        matched = matched.filter((t) => {
          if (t.paid_by_person_id === person.id) return true;
          const sh = sharesByTx.get(t.id);
          return sh ? sh.some((s) => s.person_id === person.id) : false;
        });
      }

      const expenseCatIds = new Set(
        ds.categories.filter((c) => !c.deleted_at && c.kind === 'expense').map((c) => c.id),
      );
      const isExpenseCategory = (id: string | null) => !!id && expenseCatIds.has(id);

      const groups = groupByDay(
        matched,
        (t: Transaction) => dateMap.get(t.id) ?? localDateOf(t.occurred_at, ds.timeZone),
        linesMap,
        isExpenseCategory,
      );
      const totals = totalsOf(groups);

      const catById = new Map(ds.categories.map((c) => [c.id, c]));
      const accById = new Map(ds.accounts.map((ac) => [ac.id, ac]));
      const modeById = new Map(ds.modes.map((m) => [m.id, m]));
      const personById = new Map(ds.people.map((p) => [p.id, p]));

      const slice = matched.slice(0, limit).map((t) => {
        const d = dateMap.get(t.id) ?? localDateOf(t.occurred_at, ds.timeZone);
        const spent = spendParts(t, linesMap.get(t.id), isExpenseCategory).reduce(
          (s, p) => s + p.amount,
          0,
        );
        const inc = incomeOf(t, isExpenseCategory);
        return {
          id: t.id,
          date: d,
          occurred_at: t.occurred_at,
          kind: t.kind,
          amount: t.amount,
          amount_formatted: fmtMoney(t.amount, t.currency),
          amount_base: t.amount_base,
          my_share: t.my_share,
          effective_expense: spent,
          effective_income: inc,
          payee: t.payee,
          note: t.note,
          category_id: t.category_id,
          category_name: t.category_id ? (catById.get(t.category_id)?.name ?? null) : null,
          account_id: t.account_id,
          account_name: t.account_id ? (accById.get(t.account_id)?.name ?? null) : null,
          to_account_id: t.to_account_id,
          mode_id: t.mode_id,
          mode_name: t.mode_id ? (modeById.get(t.mode_id)?.name ?? null) : null,
          tags: t.tags,
          needs_review: t.needs_review,
          exclude_from_budget: t.exclude_from_budget,
          source: t.source,
          shares: (sharesByTx.get(t.id) ?? []).map((s) => ({
            person_id: s.person_id,
            person_name: s.person_id ? (personById.get(s.person_id)?.name ?? null) : 'You',
            amount: s.amount,
          })),
          lines: (linesMap.get(t.id) ?? []).map((l) => ({
            category_id: l.category_id,
            category_name: l.category_id ? (catById.get(l.category_id)?.name ?? null) : null,
            amount: l.amount,
            note: l.note,
          })),
        };
      });

      return {
        currency: ds.currency,
        totals: {
          ...totals,
          spent_formatted: fmtMoney(totals.spent, ds.currency),
          income_formatted: fmtMoney(totals.income, ds.currency),
          net: totals.income - totals.spent,
          net_formatted: fmtMoney(totals.income - totals.spent, ds.currency),
        },
        total_matched: matched.length,
        returned_count: slice.length,
        has_more: matched.length > slice.length,
        transactions: slice,
      };
    },
  },

  {
    name: 'get_report',
    title: 'Get financial report',
    annotations: { readOnlyHint: true },
    description:
      'Run any of the app’s 14 core financial reports (`spending_by_category`, `compare_periods`, `monthly_series`, `cash_flow`, `money_flow`, `heatmap`, `weekday_pattern`, `top_payees`, `by_mode`, `forecast`, `subscriptions`, `group`, `recap`, `year_review`). Calls `_shared/core/reports.ts` directly so every total and summary sentence matches the app identically.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: [
            'spending_by_category',
            'compare_periods',
            'monthly_series',
            'cash_flow',
            'money_flow',
            'heatmap',
            'weekday_pattern',
            'top_payees',
            'by_mode',
            'forecast',
            'subscriptions',
            'group',
            'recap',
            'year_review',
          ],
          description: 'Report type to generate (default "spending_by_category").',
        },
        date_from: {
          type: 'string',
          description: 'Period start YYYY-MM-DD (defaults to current budget period start).',
        },
        date_to: {
          type: 'string',
          description: 'Period end YYYY-MM-DD (defaults to current budget period end).',
        },
        parent_category: {
          type: 'string',
          description:
            'Optional parent category ID or name to drill down into subcategories (for spending_by_category).',
        },
        group: {
          type: 'string',
          description: 'Group ID or name (required when kind is "group").',
        },
        year: {
          type: 'integer',
          description: 'Calendar year (e.g. 2026) for year_review.',
        },
        months: {
          type: 'integer',
          description: 'Number of months for monthly_series (default 6).',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const kind = text(a.kind, 'kind', { optional: true }) ?? 'spending_by_category';
      const startDay = ds.profile.month_start_day || 1;
      const defaultPeriod = periodOf(ds.today, startDay);
      const from = optDate(a.date_from, 'date_from') ?? defaultPeriod.start;
      const to = optDate(a.date_to, 'date_to') ?? defaultPeriod.end;
      if (from > to) {
        throw new ToolError(`date_from (${from}) cannot be after date_to (${to}).`);
      }

      const targetPeriod =
        from === defaultPeriod.start && to === defaultPeriod.end
          ? defaultPeriod
          : periodOf(from, startDay);

      const linesMap = linesByTxn(ds.lines);
      const dateMap = new Map<string, LocalDate>();
      for (const t of ds.transactions) {
        if (!t.deleted_at) dateMap.set(t.id, localDateOf(t.occurred_at, ds.timeZone));
      }

      const books = buildBooks({
        txns: ds.transactions,
        lines: linesMap,
        categories: ds.categories,
        modes: ds.modes,
        timeZone: ds.timeZone,
        dateOf: dateMap,
        fmt: { currency: ds.currency, format: ds.profile.number_format },
      });

      switch (kind) {
        case 'spending_by_category': {
          const parentRef = text(a.parent_category, 'parent_category', { optional: true });
          const parentCat = parentRef ? resolveCategory(ds.categories, parentRef) : null;
          if (parentRef && !parentCat) {
            throw new ToolError(`Parent category "${parentRef}" not found.`);
          }
          const report = spendingByCategory(books, from, to, parentCat?.id);
          return { kind, currency: ds.currency, ...report };
        }
        case 'compare_periods': {
          const report = comparePeriods(books, targetPeriod, ds.today, startDay);
          return { kind, currency: ds.currency, ...report };
        }
        case 'monthly_series': {
          const count = int(a.months, 'months', { min: 1, max: 36, fallback: 6 });
          const report = monthlySeries(books, ds.today, startDay, count);
          return { kind, currency: ds.currency, months: count, ...report };
        }
        case 'cash_flow': {
          const report = cashFlow(books, from, to);
          return { kind, currency: ds.currency, from, to, ...report };
        }
        case 'money_flow': {
          const report = moneyFlow(books, from, to);
          return { kind, currency: ds.currency, from, to, ...report };
        }
        case 'heatmap': {
          const report = heatmap(books, from, to);
          return { kind, currency: ds.currency, ...report };
        }
        case 'weekday_pattern': {
          const report = weekdayPattern(books, from, to);
          return { kind, currency: ds.currency, from, to, ...report };
        }
        case 'top_payees': {
          const report = topPayees(books, from, to);
          return { kind, currency: ds.currency, from, to, ...report };
        }
        case 'by_mode': {
          const report = byMode(books, from, to);
          return { kind, currency: ds.currency, from, to, ...report };
        }
        case 'forecast': {
          const expenseCatIds = new Set(
            ds.categories.filter((c) => !c.deleted_at && c.kind === 'expense').map((c) => c.id),
          );
          const spendIdx = indexSpend(
            ds.transactions,
            dateMap,
            linesMap,
            (id) => !!id && expenseCatIds.has(id),
            startDay,
          );
          const budgetSet = evaluateBudgets({
            budgets: ds.budgets,
            overrides: ds.budgetOverrides,
            categories: ds.categories,
            index: spendIdx,
            period: targetPeriod,
            today: ds.today,
            startDay,
          });
          const rulesById = new Map(ds.recurrings.map((r) => [r.id, r]));
          const paidSet = paidOccurrences(ds.transactions, (id) => dateMap.get(id), rulesById);
          const reserved = obligationsIn(ds.recurrings, targetPeriod, ds.today, {
            paid: paidSet,
            currency: ds.currency,
          });
          const report = forecastReport(books, targetPeriod, ds.today, {
            limit: budgetSet.overall ? budgetSet.overall.available : null,
            reserved,
          });
          return { kind, currency: ds.currency, ...report };
        }
        case 'subscriptions': {
          const report = subscriptionsPerYear(ds.recurrings, books.say);
          const detectInputs: DetectInput[] = ds.transactions
            .filter((t) => !t.deleted_at)
            .map((t) => ({
              id: t.id,
              date: dateMap.get(t.id) ?? localDateOf(t.occurred_at, ds.timeZone),
              amount: t.amount_base,
              payee: t.payee,
              payee_id: t.payee_id,
              kind: t.kind,
              category_id: t.category_id,
              account_id: t.account_id,
              mode_id: t.mode_id,
              recurring_id: t.recurring_id,
            }));
          const detected = detectRecurring(detectInputs, {
            today: ds.today,
            existing: ds.recurrings,
          });
          return {
            kind,
            currency: ds.currency,
            ...report,
            detected_candidates: detected,
          };
        }
        case 'group': {
          const groupRef = text(a.group, 'group', { optional: true });
          const grp = groupRef ? resolveGroup(ds.groups, groupRef) : (ds.groups[0] ?? null);
          if (!grp) {
            throw new ToolError('Specify a valid group name or ID for the "group" report.');
          }
          const report = groupReport(books, grp.id, grp.name);
          return { kind, currency: ds.currency, ...report };
        }
        case 'recap': {
          const report = recap(books, targetPeriod, ds.today, startDay);
          return { kind, currency: ds.currency, ...report };
        }
        case 'year_review': {
          const yr = int(a.year, 'year', {
            min: 2000,
            max: 2100,
            fallback: Number(ds.today.slice(0, 4)),
          });
          const report = yearReview(books, yr, ds.today);
          return { kind, currency: ds.currency, ...report };
        }
        default:
          throw new ToolError(`Unknown report kind "${kind}".`);
      }
    },
  },

  {
    name: 'get_uncategorized',
    title: 'Get inbox & uncategorized transactions',
    annotations: { readOnlyHint: true },
    description:
      'Fetch transactions that need attention: inbox rows awaiting review (`needs_review: true`) and/or uncategorized expenses/income (`category_id: null`), along with suggested categories from payee memory (`suggestCategories`) and active rules.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: 'Maximum rows to return (1..250, default 100).',
        },
        include_reviewed_uncategorized: {
          type: 'boolean',
          description: 'Include already-reviewed rows that still lack a category (default true).',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const limit = int(a.limit, 'limit', { min: 1, max: 250, fallback: 100 });
      const includeReviewedUncat = a.include_reviewed_uncategorized !== false;
      const linesMap = linesByTxn(ds.lines);
      const catById = new Map(ds.categories.map((c) => [c.id, c]));
      const accById = new Map(ds.accounts.map((ac) => [ac.id, ac]));

      const expensePool = ds.categories
        .filter((c) => !c.archived && !c.deleted_at && c.kind === 'expense')
        .map((c) => c.id);
      const incomePool = ds.categories
        .filter((c) => !c.archived && !c.deleted_at && c.kind === 'income')
        .map((c) => c.id);

      const historyItems = ds.transactions
        .filter((t) => !t.deleted_at && t.category_id)
        .slice(0, 200)
        .map((t) => {
          const d = localDateOf(t.occurred_at, ds.timeZone);
          return {
            category_id: t.category_id,
            hour: Math.floor(localMinutesOf(t.occurred_at, ds.timeZone) / 60),
            weekday: weekdayOf(d),
          };
        });

      const matching = ds.transactions.filter((t) => {
        if (t.deleted_at) return false;
        const isUncat =
          (t.kind === 'expense' || t.kind === 'income') &&
          t.category_id === null &&
          !linesMap.has(t.id);
        if (t.needs_review) return true;
        if (includeReviewedUncat && isUncat) return true;
        return false;
      });

      const items = matching.slice(0, limit).map((t) => {
        const d = localDateOf(t.occurred_at, ds.timeZone);
        const pool = t.kind === 'income' ? incomePool : expensePool;
        const suggestedIds = suggestCategories({
          payeeKey: payeeKey(t.payee ?? ''),
          hour: Math.floor(localMinutesOf(t.occurred_at, ds.timeZone) / 60),
          weekday: weekdayOf(d),
          history: historyItems,
          payees: ds.payees,
          pool,
          limit: 3,
        });

        return {
          id: t.id,
          date: d,
          occurred_at: t.occurred_at,
          kind: t.kind,
          amount: t.amount,
          amount_formatted: fmtMoney(t.amount, t.currency),
          payee: t.payee,
          note: t.note,
          source: t.source,
          needs_review: t.needs_review,
          category_id: t.category_id,
          category_name: t.category_id ? (catById.get(t.category_id)?.name ?? null) : null,
          account_id: t.account_id,
          account_name: t.account_id ? (accById.get(t.account_id)?.name ?? null) : null,
          tags: t.tags,
          suggested_categories: suggestedIds.map((cid) => ({
            id: cid,
            name: catById.get(cid)?.name ?? '',
          })),
        };
      });

      return {
        currency: ds.currency,
        total_needing_attention: matching.length,
        needs_review_count: matching.filter((t) => t.needs_review).length,
        uncategorized_count: matching.filter((t) => t.category_id === null).length,
        returned_count: items.length,
        items,
        existing_rules: ds.rules.map((r) => ({
          id: r.id,
          name: r.name,
          match: r.match,
          conditions: r.conditions,
          actions: r.actions,
          priority: r.priority,
          enabled: r.enabled,
        })),
        categories: ds.categories
          .filter((c) => !c.archived && !c.deleted_at)
          .map((c) => ({
            id: c.id,
            name: c.name,
            kind: c.kind,
            parent_id: c.parent_id,
          })),
      };
    },
  },
];
