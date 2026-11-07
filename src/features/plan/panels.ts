// The panels behind Plan's segmented control. Plan (agent C) hosts them and provides `budgets`;
// E provides bills, goals and loans. A segment without a panel is hidden. The lead wires the rest.

import type { ComponentType } from 'react';
import { BudgetsPanel } from '@/features/budgets/BudgetsPanel';
import { GoalsPanel } from '@/features/goals/GoalsPanel';
import { LoansPanel } from '@/features/loans/LoansPanel';
import { BillsPanel } from '@/features/recurring/BillsPanel';

export type PlanPanelKey = 'budgets' | 'bills' | 'goals' | 'loans';

export const planPanels: Partial<Record<PlanPanelKey, ComponentType>> = {
  budgets: BudgetsPanel,
  bills: BillsPanel,
  goals: GoalsPanel,
  loans: LoansPanel,
};

/** Segment labels, in order. "Bills" is short for Bills & subscriptions so four segments fit a phone. */
export const PLAN_TABS: Array<{ key: PlanPanelKey; label: string; full: string }> = [
  { key: 'budgets', label: 'Budgets', full: 'Budgets' },
  { key: 'bills', label: 'Bills', full: 'Bills & subscriptions' },
  { key: 'goals', label: 'Goals', full: 'Goals' },
  { key: 'loans', label: 'Loans', full: 'Loans' },
];
