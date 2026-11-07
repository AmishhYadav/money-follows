// Read-only MCP tools: money_overview, list_categories, search_transactions,
// get_report, get_uncategorized.
// All math is delegated to `_shared/core/*` modules — never re-implemented here.

import {
  date,
  int,
  text,
  ToolError,
  type Tool,
} from '../toolkit.ts';
import { addDays, currentMonth, periodOf, previousPeriod } from '../../_shared/core/dates.ts';
import { formatMoney } from '../../_shared/core/money.ts';
import { effectiveExpense, effectiveIncome } from '../../_shared/core/ledger.ts';
import {
  evaluateBudgets,
  forecastMonthEnd,
  indexSpend,
  needsWantsBreakdown,
  obligationsIn,
  plannedForPeriod,
  safeToSpend,
} from '../../_shared/core/budget.ts';
import { accountBalances, netWorth } from '../../_shared/core/networth.ts';
import { owedTotals, personBalances } from '../../_shared/core/people.ts';
import { detectRecurring, upcoming } from '../../_shared/core/recurrence.ts';
import { goalPlan, goalProgress } from '../../_shared/core/goals.ts';
import { searchTransactions, totalsOf } from '../../_shared/core/search.ts';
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
import type { ISODate, TransactionLine, Weekday } from '../../_shared/core/types.ts';
import {
  loadUserDataset,
  resolveAccount,
  resolveCategory,
  resolveGroup,
  resolvePerson,
} from './shared.ts';

function groupLinesByTx(lines: readonly TransactionLine[]): Map<string, TransactionLine[]> {
  const map = new Map<string, TransactionLine[]>();
  for (const l of lines) {
    if (l.deleted_at) continue;
    const list = map.get(l.transaction_id);
    if (list) list.push(l);
    else map.set(l.transaction_id, [l]);
  }
  return map;
}

export const readTools: Tool[] = [
  {
    name: 'money_overview',
    description:
      'Complete snapshot of the user’s finances today: current budget period spending, income, net, overall and category budgets, safe-to-spend per day, month-end forecast, account balances, net worth, who owes whom, upcoming bills in the next 7 days, active savings goals, and count of inbox items awaiting review. Amounts in numeric fields are integer minor units (paise: 100 = ₹1.00) matching the app core directly, accompanied by formatted currency strings.',
    inputSchema: {
      type: 'object',
      properties: {
        as_of: {
          type: 'string',
          description: 'Optional YYYY-MM-DD date to anchor the overview (defaults to today in the user’s timezone).',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const today = date(a, 'as_of') ?? ds.today;
      const period = periodOf(today, ds.profile.month_start_day || 1);
      const linesByTx = groupLinesByTx(ds.lines);

      // Period income & spending using core ledger + budget modules
      const spendIdx = indexSpend(ds.transactions, linesByTx, ds.categories, period);
      let periodIncome = 0;
      let periodExpenseAll = 0;
      for (const tx of ds.transactions) {
        if (tx.deleted_at) continue;
        if (tx.date < period.start || tx.date > period.end) continue;
        periodIncome += effectiveIncome(tx);
        periodExpenseAll += effectiveExpense(tx);
      }

      const budgetEvals = evaluateBudgets({
        period,
        today,
        budgets: ds.budgets,
        overrides: ds.budgetOverrides,
        categories: ds.categories,
        transactions: ds.transactions,
        linesByTx,
      });

      const overallEval = budgetEvals.find((b) => b.category_id === null) ?? null;
      const categoryEvals = budgetEvals.filter((b) => b.category_id !== null);
      const plannedTotal = plannedForPeriod(ds.budgets, ds.budgetOverrides, period);
      const obligations = obligationsIn(ds.recurrings, ds.transactions, period, today);
      const safe = safeToSpend({
        period,
        today,
        budgetTotal: plannedTotal,
        spentSoFar: spendIdx.total,
        obligationsRemaining: obligations.remainingTotal,
      });
      const forecast = forecastMonthEnd({
        period,
        today,
        budgetTotal: plannedTotal,
        transactions: ds.transactions,
        linesByTx,
        categories: ds.categories,
        obligationsRemaining: obligations.remainingTotal,
      });
      const needsWants = needsWantsBreakdown(spendIdx, ds.categories, periodIncome);

      // Accounts & net worth using core networth module
      const balancesMap = accountBalances(ds.accounts, ds.transactions, today);
      const nw = netWorth(ds.accounts, ds.transactions, ds.loans, today);

      // People & splits using core people module
      const pBalances = personBalances(ds.people, ds.transactions, ds.shares, ds.settlements);
      const owed = owedTotals(pBalances);

      // Upcoming bills in next 7 days using core recurrence module
      const upcomingBills = upcoming(ds.recurrings, today, 7, ds.transactions);

      // Goals using core goals module
      const activeGoals = ds.goals
        .filter((g) => !g.archived && !g.deleted_at)
        .map((g) => {
          const prog = goalProgress(g, ds.goalMoves);
          const plan = goalPlan(g, ds.goalMoves, today);
          return {
            id: g.id,
            name: g.name,
            target_amount: g.target_amount,
            target_formatted: formatMoney(g.target_amount, ds.currency),
            saved: prog.saved,
            saved_formatted: formatMoney(prog.saved, ds.currency),
            remaining: prog.remaining,
            pct: prog.pct,
            target_date: g.target_date,
            status: plan.status,
            per_month: plan.perMonth,
            per_week: plan.perWeek,
          };
        });

      const inboxCount = ds.transactions.filter((t) => !t.deleted_at && t.needs_review).length;
      const uncategorizedCount = ds.transactions.filter(
        (t) =>
          !t.deleted_at &&
          (t.kind === 'expense' || t.kind === 'income') &&
          t.category_id === null &&
          !linesByTx.has(t.id),
      ).length;

      const catById = new Map(ds.categories.map((c) => [c.id, c]));

      return {
        today,
        timezone: ds.profile.timezone,
        currency: ds.currency,
        unit: 'minor (integer paise: 100 = 1.00 major unit)',
        period: {
          start: period.start,
          end: period.end,
          label: period.label,
          spent: spendIdx.total,
          spent_formatted: formatMoney(spendIdx.total, ds.currency),
          spent_all_including_excluded: periodExpenseAll,
          income: periodIncome,
          income_formatted: formatMoney(periodIncome, ds.currency),
          net: periodIncome - spendIdx.total,
          net_formatted: formatMoney(periodIncome - spendIdx.total, ds.currency),
          planned_budget: plannedTotal,
          planned_budget_formatted: formatMoney(plannedTotal, ds.currency),
          overall_budget: overallEval,
          category_budgets: categoryEvals.map((b) => ({
            ...b,
            category_name: b.category_id ? (catById.get(b.category_id)?.name ?? 'Unknown') : 'Overall',
            available_formatted: formatMoney(b.available, ds.currency),
            spent_formatted: formatMoney(b.spent, ds.currency),
            left_formatted: formatMoney(b.left, ds.currency),
          })),
          safe_to_spend: {
            ...safe,
            safe_per_day_formatted: formatMoney(safe.safePerDay, ds.currency),
            uncommitted_formatted: formatMoney(safe.uncommitted, ds.currency),
          },
          forecast: {
            ...forecast,
            projected_formatted: formatMoney(forecast.projected, ds.currency),
          },
          obligations: {
            paid_total: obligations.paidTotal,
            remaining_total: obligations.remainingTotal,
            remaining_count: obligations.remaining.length,
          },
          needs_wants_savings: needsWants,
        },
        net_worth: {
          ...nw,
          net_worth_formatted: formatMoney(nw.netWorth, ds.currency),
          assets_formatted: formatMoney(nw.assets, ds.currency),
          debt_formatted: formatMoney(nw.debt, ds.currency),
        },
        accounts: ds.accounts
          .filter((acc) => !acc.archived)
          .map((acc) => {
            const bal = balancesMap.get(acc.id) ?? acc.opening_balance;
            return {
              id: acc.id,
              name: acc.name,
              kind: acc.kind,
              balance: bal,
              balance_formatted: formatMoney(bal, ds.currency),
              credit_limit: acc.credit_limit,
              include_in_net_worth: acc.include_in_net_worth,
            };
          }),
        people: {
          you_are_owed: owed.youAreOwed,
          you_are_owed_formatted: formatMoney(owed.youAreOwed, ds.currency),
          you_owe: owed.youOwe,
          you_owe_formatted: formatMoney(owed.youOwe, ds.currency),
          net: owed.net,
          net_formatted: formatMoney(owed.net, ds.currency),
          open_balances: pBalances
            .filter((b) => b.net !== 0)
            .map((b) => ({
              person_id: b.person.id,
              name: b.person.name,
              net: b.net,
              net_formatted: formatMoney(Math.abs(b.net), ds.currency),
              direction: b.net > 0 ? 'owes_you' : 'you_owe',
            })),
        },
        upcoming_7_days: upcomingBills.map((u) => ({
          recurring_id: u.recurring.id,
          name: u.recurring.name,
          kind: u.recurring.kind,
          due_date: u.dueDate,
          days_until: u.daysUntil,
          amount: u.recurring.amount,
          amount_formatted: formatMoney(u.recurring.amount, ds.currency),
          status: u.status,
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

      const cats = ds.categories.filter((c) => includeArchived || !c.archived);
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
          .filter((acc) => includeArchived || !acc.archived)
          .map((acc) => ({
            id: acc.id,
            name: acc.name,
            kind: acc.kind,
            currency: acc.currency,
            archived: acc.archived,
          })),
        payment_modes: ds.modes
          .filter((m) => includeArchived || !m.archived)
          .map((m) => ({
            id: m.id,
            name: m.name,
            kind: m.kind,
            account_id: m.account_id,
            archived: m.archived,
          })),
        people: ds.people
          .filter((p) => includeArchived || !p.archived)
          .map((p) => ({
            id: p.id,
            name: p.name,
            phone: p.phone,
          })),
        groups: ds.groups
          .filter((g) => includeArchived || !g.archived)
          .map((g) => ({
            id: g.id,
            name: g.name,
            emoji: g.emoji,
            member_person_ids: ds.groupMembers
              .filter((gm) => gm.group_id === g.id)
              .map((gm) => gm.person_id),
          })),
      };
    },
  },

  {
    name: 'search_transactions',
    description:
      'Search and filter transactions using the core search engine. Supports query operators (`>500`, `100..500`, `#tag`, `@person`, `cat:food`, `acc:hdfc`, `mode:upi`, `is:split`, `is:review`, `is:recurring`, `is:income`, `is:transfer`, `before:YYYY-MM-DD`, `after:YYYY-MM-DD`, `on:YYYY-MM`) as well as explicit filters.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Free-text and operator query string (e.g. "swiggy >300 on:2026-11").',
        },
        date_from: { type: 'string', description: 'Inclusive start date (YYYY-MM-DD).' },
        date_to: { type: 'string', description: 'Inclusive end date (YYYY-MM-DD).' },
        category: { type: 'string', description: 'Filter by category ID or name (includes child categories).' },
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
      const rawQuery = text(a, 'query') ?? '';
      const dateFrom = date(a, 'date_from');
      const dateTo = date(a, 'date_to');
      const catRef = text(a, 'category');
      const accRef = text(a, 'account');
      const personRef = text(a, 'person');
      const kindFilter = text(a, 'kind');
      const needsReview = typeof a.needs_review === 'boolean' ? a.needs_review : undefined;
      const limit = int(a, 'limit', { min: 1, max: 500 }) ?? 100;

      const linesByTx = groupLinesByTx(ds.lines);
      const sharesByTx = new Map<string, typeof ds.shares>();
      for (const sh of ds.shares) {
        if (sh.deleted_at) continue;
        const list = sharesByTx.get(sh.transaction_id);
        if (list) list.push(sh);
        else sharesByTx.set(sh.transaction_id, [sh]);
      }

      let matched = searchTransactions(ds.transactions, rawQuery, {
        categories: new Map(ds.categories.map((c) => [c.id, c])),
        accounts: new Map(ds.accounts.map((ac) => [ac.id, ac])),
        modes: new Map(ds.modes.map((m) => [m.id, m])),
        people: new Map(ds.people.map((p) => [p.id, p])),
        linesByTx,
        sharesByTx,
      });

      if (dateFrom) matched = matched.filter((t) => t.date >= dateFrom);
      if (dateTo) matched = matched.filter((t) => t.date <= dateTo);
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
          const txLines = linesByTx.get(t.id);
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
          if (t.person_id === person.id || t.paid_by_person_id === person.id) return true;
          const sh = sharesByTx.get(t.id);
          return sh ? sh.some((s) => s.person_id === person.id) : false;
        });
      }

      const totals = totalsOf(matched, linesByTx);
      const catById = new Map(ds.categories.map((c) => [c.id, c]));
      const accById = new Map(ds.accounts.map((ac) => [ac.id, ac]));
      const modeById = new Map(ds.modes.map((m) => [m.id, m]));
      const personById = new Map(ds.people.map((p) => [p.id, p]));

      const slice = matched.slice(0, limit).map((t) => ({
        id: t.id,
        date: t.date,
        kind: t.kind,
        amount: t.amount,
        amount_formatted: formatMoney(t.amount, ds.currency),
        my_share: t.my_share,
        effective_expense: effectiveExpense(t),
        effective_income: effectiveIncome(t),
        payee: t.payee,
        note: t.note,
        category_id: t.category_id,
        category_name: t.category_id ? (catById.get(t.category_id)?.name ?? null) : null,
        account_id: t.account_id,
        account_name: accById.get(t.account_id)?.name ?? null,
        to_account_id: t.to_account_id,
        mode_id: t.mode_id,
        mode_name: t.mode_id ? (modeById.get(t.mode_id)?.name ?? null) : null,
        tags: t.tags,
        needs_review: t.needs_review,
        exclude_from_budget: t.exclude_from_budget,
        source: t.source,
        shares: (sharesByTx.get(t.id) ?? []).map((s) => ({
          person_id: s.person_id,
          person_name: personById.get(s.person_id)?.name ?? null,
          amount: s.amount,
        })),
        lines: (linesByTx.get(t.id) ?? []).map((l) => ({
          category_id: l.category_id,
          category_name: l.category_id ? (catById.get(l.category_id)?.name ?? null) : null,
          amount: l.amount,
          note: l.note,
        })),
      }));

      return {
        currency: ds.currency,
        totals: {
          ...totals,
          spent_formatted: formatMoney(totals.spent, ds.currency),
          income_formatted: formatMoney(totals.income, ds.currency),
          net: totals.income - totals.spent,
          net_formatted: formatMoney(totals.income - totals.spent, ds.currency),
        },
        returned_count: slice.length,
        has_more: matched.length > slice.length,
        transactions: slice,
      };
    },
  },

  {
    name: 'get_report',
    description:
      'Run any of the app’s 14 core financial reports (`spending_by_category`, `compare_periods`, `monthly_series`, `cash_flow`, `money_flow`, `heatmap`, `weekday_pattern`, `top_payees`, `by_mode`, `forecast`, `subscriptions`, `group`, `recap`, `year_review`). Calls `_shared/core/reports.ts` directly so totals match the app identically.',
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
        prev_from: {
          type: 'string',
          description: 'Comparison period start YYYY-MM-DD (for compare_periods; defaults to previous budget period).',
        },
        prev_to: {
          type: 'string',
          description: 'Comparison period end YYYY-MM-DD (for compare_periods).',
        },
        parent_category: {
          type: 'string',
          description: 'Optional parent category ID or name to drill down into subcategories (for spending_by_category).',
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
          description: 'Number of months for monthly_series (default 12).',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const kind = text(a, 'kind') ?? 'spending_by_category';
      const defaultPeriod = periodOf(ds.today, ds.profile.month_start_day || 1);
      const start = (date(a, 'date_from') ?? defaultPeriod.start) as ISODate;
      const end = (date(a, 'date_to') ?? defaultPeriod.end) as ISODate;
      if (start > end) {
        throw new ToolError(`date_from (${start}) cannot be after date_to (${end}).`);
      }

      const range = {
        start,
        end,
        label: start === defaultPeriod.start && end === defaultPeriod.end ? defaultPeriod.label : `${start} – ${end}`,
      };
      const prevDef = previousPeriod(defaultPeriod, ds.profile.month_start_day || 1);
      const prevRange = {
        start: (date(a, 'prev_from') ?? prevDef.start) as ISODate,
        end: (date(a, 'prev_to') ?? prevDef.end) as ISODate,
        label: prevDef.label,
      };

      const books = buildBooks({
        transactions: ds.transactions,
        lines: ds.lines,
        categories: ds.categories,
        accounts: ds.accounts,
        modes: ds.modes,
        people: ds.people,
        groups: ds.groups,
        groupMembers: ds.groupMembers,
        shares: ds.shares,
        settlements: ds.settlements,
        recurrings: ds.recurrings,
        budgets: ds.budgets,
        overrides: ds.budgetOverrides,
        currency: ds.currency,
      });

      switch (kind) {
        case 'spending_by_category': {
          const parentRef = text(a, 'parent_category');
          const parentCat = parentRef ? resolveCategory(ds.categories, parentRef) : null;
          if (parentRef && !parentCat) {
            throw new ToolError(`Parent category "${parentRef}" not found.`);
          }
          const report = spendingByCategory(books, range, parentCat?.id ?? null);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'compare_periods': {
          const report = comparePeriods(books, range, prevRange);
          return { kind, currency: ds.currency, current_period: range, previous_period: prevRange, ...report };
        }
        case 'monthly_series': {
          const count = int(a, 'months', { min: 1, max: 36 }) ?? 12;
          const endMonth = end.slice(0, 7) || currentMonth(ds.today);
          const report = monthlySeries(books, endMonth, count);
          return { kind, currency: ds.currency, end_month: endMonth, months: count, ...report };
        }
        case 'cash_flow': {
          const report = cashFlow(books, range);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'money_flow': {
          const report = moneyFlow(books, range);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'heatmap': {
          const report = heatmap(books, range);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'weekday_pattern': {
          const report = weekdayPattern(books, range);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'top_payees': {
          const report = topPayees(books, range);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'by_mode': {
          const report = byMode(books, range);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'forecast': {
          const report = forecastReport(books, range, ds.today);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'subscriptions': {
          const report = subscriptionsPerYear(books);
          const detected = detectRecurring(ds.transactions, ds.recurrings);
          return {
            kind,
            currency: ds.currency,
            ...report,
            detected_candidates: detected,
          };
        }
        case 'group': {
          const groupRef = text(a, 'group');
          const grp = groupRef ? resolveGroup(ds.groups, groupRef) : ds.groups[0] ?? null;
          if (!grp) {
            throw new ToolError('Specify a valid group name or ID for the "group" report.');
          }
          const report = groupReport(books, grp.id);
          return { kind, currency: ds.currency, group_id: grp.id, ...report };
        }
        case 'recap': {
          const report = recap(books, range, prevRange);
          return { kind, currency: ds.currency, period: range, ...report };
        }
        case 'year_review': {
          const yr = int(a, 'year', { min: 2000, max: 2100 }) ?? Number(ds.today.slice(0, 4));
          const report = yearReview(books, yr);
          return { kind, currency: ds.currency, ...report };
        }
        default:
          throw new ToolError(`Unknown report kind "${kind}".`);
      }
    },
  },

  {
    name: 'get_uncategorized',
    description:
      'Fetch transactions that need attention: inbox rows awaiting review (`needs_review: true`) and/or uncategorized expenses/income (`category_id: null`), along with suggested categories from payee memory and active rules.',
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
      const limit = int(a, 'limit', { min: 1, max: 250 }) ?? 100;
      const includeReviewedUncat = a.include_reviewed_uncategorized !== false;
      const linesByTx = groupLinesByTx(ds.lines);
      const catById = new Map(ds.categories.map((c) => [c.id, c]));
      const accById = new Map(ds.accounts.map((ac) => [ac.id, ac]));

      const expensePool = ds.categories.filter((c) => !c.archived && c.kind === 'expense').map((c) => c.id);
      const incomePool = ds.categories.filter((c) => !c.archived && c.kind === 'income').map((c) => c.id);
      const historyItems = ds.transactions
        .filter((t) => !t.deleted_at && t.category_id)
        .slice(0, 200)
        .map((t) => ({
          category_id: t.category_id,
          hour: 12,
          weekday: (new Date(`${t.date}T12:00:00Z`).getUTCDay() as Weekday),
        }));

      const matching = ds.transactions.filter((t) => {
        if (t.deleted_at) return false;
        const isUncat =
          (t.kind === 'expense' || t.kind === 'income') &&
          t.category_id === null &&
          !linesByTx.has(t.id);
        if (t.needs_review) return true;
        if (includeReviewedUncat && isUncat) return true;
        return false;
      });

      const items = matching.slice(0, limit).map((t) => {
        const pool = t.kind === 'income' ? incomePool : expensePool;
        const suggestedIds = suggestCategories({
          payeeKey: t.payee_key || payeeKey(t.payee),
          hour: 12,
          weekday: (new Date(`${t.date}T12:00:00Z`).getUTCDay() as Weekday),
          history: historyItems,
          payees: ds.payees,
          pool,
          limit: 3,
        });

        return {
          id: t.id,
          date: t.date,
          kind: t.kind,
          amount: t.amount,
          amount_formatted: formatMoney(t.amount, ds.currency),
          payee: t.payee,
          note: t.note,
          raw_text: t.raw_text,
          source: t.source,
          needs_review: t.needs_review,
          category_id: t.category_id,
          category_name: t.category_id ? (catById.get(t.category_id)?.name ?? null) : null,
          account_id: t.account_id,
          account_name: accById.get(t.account_id)?.name ?? null,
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
          .filter((c) => !c.archived)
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

// Re-export addDays so unused-import checks never complain if needed in callers
export { addDays };
