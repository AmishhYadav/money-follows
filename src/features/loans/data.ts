// Loans in the app: the list with where each stands today, its EMI rule, and the writes (save,
// prepayments, close, delete). All maths is core/emi.ts.

import { useMemo } from 'react';
import { emiAmount, loanProgress, type LoanProgress, type Prepayment } from '@core/emi.ts';
import type { Loan, LocalDate, Minor, Recurring } from '@core/types.ts';
import { useTable, useToday } from '@/data/hooks';
import { patch, put, remove, restore, rowBase, useDB } from '@/data/store';

export interface LoanView {
  loan: Loan;
  progress: LoanProgress;
  /** The recurring EMI rule that pays it, if one is linked. */
  rule: Recurring | null;
}

export function useLoans(): LoanView[] {
  const rows = useTable('loans');
  const rules = useTable('recurrings');
  const today = useToday();
  return useMemo(() => {
    const byLoan = new Map<string, Recurring>();
    for (const r of Object.values(rules)) if (!r.deleted_at && r.loan_id && (r.status === 'active' || !byLoan.has(r.loan_id))) byLoan.set(r.loan_id, r);
    return Object.values(rows)
      .filter((l) => !l.deleted_at)
      .map((loan) => ({ loan, progress: loanProgress(loan, today), rule: byLoan.get(loan.id) ?? null }))
      .sort((a, b) => Number(a.loan.closed) - Number(b.loan.closed) || b.progress.outstanding - a.progress.outstanding || a.loan.name.localeCompare(b.loan.name));
  }, [rows, rules, today]);
}

export function useLoan(id: string): LoanView | null {
  const all = useLoans();
  return useMemo(() => all.find((v) => v.loan.id === id) ?? null, [all, id]);
}

/** A loan is paid off when its schedule has no instalment left after today. */
export const isPaidOff = (v: LoanView) => v.progress.remainingCount === 0 || v.progress.outstanding <= 0;

export type LoanFields = Omit<Loan, 'id' | 'user_id' | 'deleted_at' | 'created_at' | 'updated_at'>;

export function blankLoan(today: LocalDate, currency: string): LoanFields {
  return { name: '', direction: 'borrowed', lender: null, principal: 0, currency, annual_rate: 0, start_date: today, tenure_months: 12, emi: null, account_id: null, prepayments: [], closed: false, note: null };
}

/** The EMI the bank will charge: the fixed one entered, or computed. */
export const emiOf = (l: Pick<Loan, 'principal' | 'annual_rate' | 'tenure_months' | 'emi'>): Minor => (l.emi && l.emi > 0 ? l.emi : emiAmount(l.principal, Number(l.annual_rate) || 0, l.tenure_months));

export function saveLoan(fields: LoanFields, opts: { id?: string } = {}): { loan: Loan; undo: () => void } {
  const before = opts.id ? useDB.getState().rows.loans[opts.id] : undefined;
  const loan: Loan = before ? { ...before, ...fields } : { ...rowBase(), ...fields };
  put('loans', loan);
  return { loan, undo: () => (before ? put('loans', before) : remove('loans', loan.id)) };
}

/** Record a prepayment (kept in date order). Returns Undo. */
export function addPrepayment(loan: Loan, p: Prepayment): () => void {
  const before = useDB.getState().rows.loans[loan.id] ?? loan;
  const prepayments = [...(before.prepayments ?? []), p].sort((a, b) => a.on.localeCompare(b.on));
  patch('loans', loan.id, { prepayments });
  return () => patch('loans', loan.id, { prepayments: before.prepayments });
}

export function removePrepayment(loan: Loan, index: number): () => void {
  const before = useDB.getState().rows.loans[loan.id] ?? loan;
  patch('loans', loan.id, { prepayments: before.prepayments.filter((_, i) => i !== index) });
  return () => patch('loans', loan.id, { prepayments: before.prepayments });
}

export function setClosed(loan: Loan, closed: boolean): () => void {
  patch('loans', loan.id, { closed });
  return () => patch('loans', loan.id, { closed: loan.closed });
}

export function deleteLoan(id: string): () => void {
  remove('loans', id);
  return () => restore('loans', id);
}
