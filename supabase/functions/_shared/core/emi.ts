// Loans and EMIs: the instalment, the amortisation table, interest left, prepayment what-ifs and
// the payoff date. Pure; money is integer minor units, rates are annual percentages (10.5 = 10.5%).
//
// Conventions (the usual Indian reducing-balance loan)
// - Interest for a month is the opening balance × annual rate ÷ 12, rounded to the paisa.
// - The EMI is P·r·(1+r)^n ÷ ((1+r)^n − 1), rounded to the paisa; at 0% it is P ÷ n.
// - Instalment k (1-based) falls k months after the start date.
// - The last instalment absorbs every rounding difference, so the principal repaid adds up to the
//   loan to the paisa.
// - A prepayment goes straight to principal after the instalment on or before its date, and by
//   default keeps the EMI and shortens the loan (what banks do unless asked otherwise).

import type { LocalDate, Loan, Minor } from './types.ts';
import { addMonths } from './dates.ts';
import { roundMinor } from './money.ts';

export interface Prepayment {
  on: LocalDate;
  amount: Minor;
}

/** The monthly instalment for a loan of `principal` at `annualRate`% over `months`. */
export function emiAmount(principal: Minor, annualRate: number, months: number): Minor {
  if (principal <= 0 || months <= 0) return 0;
  const r = annualRate / 1200;
  if (r <= 0) return roundMinor(principal / months);
  const f = (1 + r) ** months;
  return roundMinor((principal * r * f) / (f - 1));
}

export interface ScheduleRow {
  /** Instalment number, 1-based. */
  n: number;
  /** Due date (null when the schedule has no start date). */
  date: LocalDate | null;
  opening: Minor;
  interest: Minor;
  /** Principal repaid by the instalment itself. */
  principal: Minor;
  /** The instalment paid: interest + principal. */
  payment: Minor;
  /** Extra principal paid after this instalment. */
  prepayment: Minor;
  closing: Minor;
}

export interface Schedule {
  emi: Minor;
  rows: ScheduleRow[];
  totalInterest: Minor;
  totalPaid: Minor;
  /** Date of the last instalment (null without a start date, and null when the loan never pays off). */
  payoff: LocalDate | null;
  /** True when the instalment doesn't cover the interest, so the balance never reaches zero. */
  neverPaysOff: boolean;
}

export interface ScheduleInput {
  principal: Minor;
  annualRate: number;
  months: number;
  /** A fixed instalment (no-cost EMIs, a lender's rounded figure). Default: computed. */
  emi?: Minor | null;
  startDate?: LocalDate | null;
  prepayments?: Prepayment[];
  /** After a prepayment: keep the EMI and finish sooner ('tenure'), or keep the end date and pay less ('emi'). */
  mode?: 'tenure' | 'emi';
}

/** Hard stop: an EMI that never covers the interest would otherwise run forever. */
const MAX_ROWS = 1200;

/** The instalment on which a prepayment dated `on` lands: the last instalment due on or before it (0 = before the first). */
function prepaymentIndex(startDate: LocalDate | null | undefined, on: LocalDate, months: number): number {
  if (!startDate) return 0;
  let k = 0;
  while (k < months + MAX_ROWS && addMonths(startDate, k + 1) <= on) k++;
  return k;
}

/** The full amortisation table. */
export function emiSchedule(input: ScheduleInput): Schedule {
  const { principal, annualRate, months } = input;
  const r = annualRate / 1200;
  let emi = input.emi && input.emi > 0 ? input.emi : emiAmount(principal, annualRate, months);
  const extra = new Map<number, Minor>();
  for (const p of input.prepayments ?? []) {
    if (!(p.amount > 0)) continue;
    const k = prepaymentIndex(input.startDate, p.on, months);
    extra.set(k, (extra.get(k) ?? 0) + p.amount);
  }

  const rows: ScheduleRow[] = [];
  let balance = principal;
  // A prepayment before the first instalment comes straight off the principal.
  const upfront = Math.min(balance, extra.get(0) ?? 0);
  balance -= upfront;
  if (upfront && input.mode === 'emi') emi = emiAmount(balance, annualRate, months);

  for (let n = 1; balance > 0 && n <= MAX_ROWS; n++) {
    const interest = roundMinor(balance * r);
    let pay = emi;
    let princ = pay - interest;
    // The last instalment of the term (or one that would overshoot) clears the balance exactly,
    // absorbing every paisa of rounding.
    if (princ >= balance || n >= months) {
      princ = balance;
      pay = balance + interest;
    }
    if (princ <= 0) {
      // The EMI doesn't cover the interest: the loan can't be paid off this way.
      rows.push({ n, date: input.startDate ? addMonths(input.startDate, n) : null, opening: balance, interest, principal: 0, payment: pay, prepayment: 0, closing: balance });
      break;
    }
    const opening = balance;
    balance -= princ;
    const pre = Math.min(balance, extra.get(n) ?? 0);
    balance -= pre;
    rows.push({ n, date: input.startDate ? addMonths(input.startDate, n) : null, opening, interest, principal: princ, payment: pay, prepayment: pre, closing: balance });
    if (pre && input.mode === 'emi' && balance > 0) emi = emiAmount(balance, annualRate, Math.max(1, months - n));
  }

  let totalInterest = 0;
  let totalPaid = upfront;
  for (const row of rows) {
    totalInterest += row.interest;
    totalPaid += row.payment + row.prepayment;
  }
  // A fixed EMI that doesn't cover the monthly interest stops the table at row 1 with the balance
  // untouched: that row's date is not a payoff date.
  const last = rows[rows.length - 1];
  const neverPaysOff = last !== undefined && last.closing > 0;
  return { emi, rows, totalInterest, totalPaid, payoff: last && !neverPaysOff ? last.date : null, neverPaysOff };
}

export interface PrepayResult {
  before: Schedule;
  after: Schedule;
  interestSaved: Minor;
  /** Instalments fewer (mode 'tenure'). */
  monthsSaved: number;
  /** The new EMI (mode 'emi'), else the same as before. */
  newEmi: Minor;
  newPayoff: LocalDate | null;
}

/** What paying `amount` extra on `on` would do: interest saved and the new payoff date or EMI. */
export function prepay(input: ScheduleInput, extra: Prepayment): PrepayResult {
  const before = emiSchedule(input);
  const after = emiSchedule({ ...input, emi: input.emi ?? before.emi, prepayments: [...(input.prepayments ?? []), extra] });
  return {
    before,
    after,
    interestSaved: before.totalInterest - after.totalInterest,
    monthsSaved: before.rows.length - after.rows.length,
    newEmi: input.mode === 'emi' ? (after.rows.find((r) => r.date && r.date > extra.on)?.payment ?? after.emi) : after.emi,
    newPayoff: after.payoff,
  };
}

/** The schedule input for a saved loan row. */
export function loanInput(loan: Pick<Loan, 'principal' | 'annual_rate' | 'tenure_months' | 'emi' | 'start_date' | 'prepayments'>): ScheduleInput {
  return {
    principal: loan.principal,
    annualRate: Number(loan.annual_rate) || 0,
    months: loan.tenure_months,
    emi: loan.emi,
    startDate: loan.start_date,
    prepayments: (loan.prepayments ?? []).filter((p) => p && p.amount > 0),
  };
}

export interface LoanProgress {
  schedule: Schedule;
  /** Instalments due on or before today. */
  paidCount: number;
  remainingCount: number;
  /** Principal still owed after today's instalments (and prepayments made so far). */
  outstanding: Minor;
  principalRepaid: Minor;
  interestPaid: Minor;
  interestLeft: Minor;
  /** The next instalment, or null when it's paid off. */
  next: ScheduleRow | null;
  payoff: LocalDate | null;
  /** 0–1 of the principal repaid. */
  fraction: number;
}

/** Where a loan stands today, by the schedule (instalments are assumed paid on their dates). */
export function loanProgress(loan: Parameters<typeof loanInput>[0], today: LocalDate): LoanProgress {
  const schedule = emiSchedule(loanInput(loan));
  let paidCount = 0;
  let interestPaid = 0;
  let outstanding = loan.principal;
  // Prepayments before the first instalment are already off the principal.
  if (schedule.rows.length) outstanding = schedule.rows[0].opening;
  for (const row of schedule.rows) {
    if (!row.date || row.date > today) break;
    paidCount++;
    interestPaid += row.interest;
    outstanding = row.closing;
  }
  const interestLeft = schedule.totalInterest - interestPaid;
  const next = schedule.rows[paidCount] ?? null;
  return {
    schedule,
    paidCount,
    remainingCount: schedule.rows.length - paidCount,
    outstanding,
    principalRepaid: loan.principal - outstanding,
    interestPaid,
    interestLeft,
    next,
    payoff: schedule.payoff,
    fraction: loan.principal > 0 ? (loan.principal - outstanding) / loan.principal : 0,
  };
}
