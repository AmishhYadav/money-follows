// Row shapes shared by the app, the `api` Edge Function and the Claude connector.
// They mirror supabase/migrations exactly. Money is integer minor units (paise for INR):
// never a float, never rupees.

export type LocalDate = string; // YYYY-MM-DD in the owner's timezone
/** Compatibility name used by capture/import formats for an owner-local calendar date. */
export type ISODate = LocalDate;
/** Database and client IDs are UUID strings; kept as an alias for parsing boundaries. */
export type UUID = string;
export type LocalTime = string; // HH:MM, 24-hour
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7; // Monday = 1
export type Minor = number; // integer minor units (paise)
export type Currency = string; // ISO 4217, e.g. 'INR'

export const COLORS = [
  'red', 'orange', 'yellow', 'green', 'mint', 'teal', 'cyan', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray',
] as const;
export type ColorName = (typeof COLORS)[number];

/** Columns every synced row has. `deleted_at` set = in Recently deleted (purged after 30 days). */
export interface RowBase {
  id: string;
  user_id: string;
  created_at?: string;
  updated_at?: string;
  deleted_at: string | null;
}

// ─── profile ────────────────────────────────────────────────────────────────

export type NumberFormat = 'indian' | 'international';

/** Free-form preferences kept on the profile (synced between devices). */
export interface ProfileSettings {
  /** Default account and payment mode for Quick Add when nothing better is known. */
  default_account_id?: string | null;
  default_mode_id?: string | null;
  /** Travel mode: Quick Add starts in this currency until turned off. */
  travel_currency?: string | null;
  haptics?: boolean;
  notify?: Partial<Record<NotifyKind, boolean>>;
  daily_nudge_time?: LocalTime;
  /** Saved Activity filters. */
  saved_filters?: Array<{ id: string; name: string; query: string }>;
  [key: string]: unknown;
}

export type NotifyKind =
  | 'bills'
  | 'trials'
  | 'goals'
  | 'budgets'
  | 'low_balance'
  | 'card_due'
  | 'iou_due'
  | 'daily_nudge'
  | 'weekly_digest'
  | 'monthly_recap'
  | 'captures';

export interface Profile {
  id: string;
  display_name: string | null;
  timezone: string;
  base_currency: Currency;
  number_format: NumberFormat;
  month_start_day: number;
  week_start: number; // 0 = Sunday … 6 = Saturday
  upi_id: string | null;
  upi_name: string | null;
  settings: ProfileSettings;
  onboarded_at: string | null;
  created_at?: string;
  updated_at?: string;
}

// ─── accounts, modes, categories ────────────────────────────────────────────

export const ACCOUNT_TYPES = ['cash', 'bank', 'credit_card', 'wallet', 'upi_lite', 'loan', 'investment', 'asset', 'liability'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
/** Account types whose balance is normally money owed (shown as "due" / "owed"). */
export const LIABILITY_TYPES: readonly AccountType[] = ['credit_card', 'loan', 'liability'];

export interface Account extends RowBase {
  name: string;
  type: AccountType;
  currency: Currency;
  /** Signed: positive = money you have, negative = money you owe. */
  opening_balance: Minor;
  opening_date: LocalDate;
  credit_limit: Minor | null;
  statement_day: number | null;
  due_day: number | null;
  institution: string | null;
  last4: string | null;
  color: ColorName;
  icon: string;
  default_mode_id: string | null;
  include_in_net_worth: boolean;
  archived: boolean;
  position: number;
  note: string | null;
}

export const MODE_KEYS = ['upi', 'cash', 'debit_card', 'credit_card', 'net_banking', 'wallet', 'auto_debit', 'cheque', 'custom'] as const;
export type ModeKey = (typeof MODE_KEYS)[number];

export interface PaymentMode extends RowBase {
  key: ModeKey;
  name: string;
  icon: string;
  archived: boolean;
  position: number;
}

export type CategoryKind = 'expense' | 'income';
export type BudgetType = 'fixed' | 'flexible' | 'non_monthly';

export interface Category extends RowBase {
  parent_id: string | null;
  name: string;
  kind: CategoryKind;
  icon: string;
  color: ColorName;
  budget_type: BudgetType;
  system_key: string | null;
  archived: boolean;
  position: number;
}

// ─── people ─────────────────────────────────────────────────────────────────

export interface Person extends RowBase {
  name: string;
  upi_id: string | null;
  phone: string | null;
  color: ColorName;
  emoji: string | null;
  note: string | null;
  archived: boolean;
}

export type GroupKind = 'trip' | 'home' | 'event' | 'other';

export interface Group extends RowBase {
  name: string;
  kind: GroupKind;
  emoji: string | null;
  color: ColorName;
  starts_on: LocalDate | null;
  ends_on: LocalDate | null;
  note: string | null;
  archived: boolean;
}

export interface GroupMember extends RowBase {
  group_id: string;
  person_id: string;
}

export interface Payee extends RowBase {
  name: string;
  /** Normalised lookup key (see `payeeKey` in core/text.ts). */
  match_key: string;
  aliases: string[];
  category_id: string | null;
  mode_id: string | null;
  account_id: string | null;
  use_count: number;
  last_used_at: string | null;
}

// ─── transactions ───────────────────────────────────────────────────────────

export type TxnKind = 'expense' | 'income' | 'transfer' | 'adjustment';
/** Kinds that can be created by capture, imports, connector tools or categorisation rules. */
export type TransactionKind = Exclude<TxnKind, 'adjustment'>;
export type TxnSource = 'manual' | 'shortcut' | 'sms' | 'import' | 'claude' | 'recurring';
export type TransactionSource = TxnSource;

export interface Transaction extends RowBase {
  kind: TxnKind;
  /** In `currency`. Always > 0 except adjustments, which are signed. */
  amount: Minor;
  currency: Currency;
  /** Multiply `amount` by this to get the base currency. 1 for base-currency rows. */
  fx_rate: number;
  /** `amount` converted to the base currency at entry time. Reports use this. */
  amount_base: Minor;
  account_id: string | null;
  to_account_id: string | null;
  /** Transfers between currencies: what arrived in `to_account_id`, in its currency. */
  to_amount: Minor | null;
  category_id: string | null;
  payee_id: string | null;
  payee: string | null;
  mode_id: string | null;
  occurred_at: string; // ISO instant
  note: string | null;
  tags: string[];
  status: 'cleared' | 'pending';
  needs_review: boolean;
  source: TxnSource;
  recurring_id: string | null;
  goal_id: string | null;
  group_id: string | null;
  /** Someone else paid; the owner's account didn't move. */
  paid_by_person_id: string | null;
  /** The owner's part of a split expense, in `currency`. null = all of it. */
  my_share: Minor | null;
  exclude_from_budget: boolean;
  dedupe_key: string | null;
  meta: Record<string, unknown>;
}

export interface TransactionLine extends RowBase {
  transaction_id: string;
  category_id: string | null;
  amount: Minor;
  note: string | null;
  position: number;
}

export interface Share extends RowBase {
  transaction_id: string;
  /** null = the owner. */
  person_id: string | null;
  amount: Minor;
}

export type SettlementKind = 'settle' | 'lend' | 'borrow';

export interface Settlement extends RowBase {
  kind: SettlementKind;
  /** null = the owner. "from" paid "to". */
  from_person_id: string | null;
  to_person_id: string | null;
  amount: Minor;
  currency: Currency;
  account_id: string | null;
  mode_id: string | null;
  group_id: string | null;
  occurred_at: string;
  due_on: LocalDate | null;
  note: string | null;
}

// ─── planning ───────────────────────────────────────────────────────────────

export interface Budget extends RowBase {
  /** null = the overall monthly limit. */
  category_id: string | null;
  amount: Minor;
  rollover: boolean;
  starts_on: LocalDate;
}

export interface BudgetOverride extends RowBase {
  budget_id: string;
  period_start: LocalDate;
  amount: Minor;
}

export interface Goal extends RowBase {
  name: string;
  emoji: string | null;
  color: ColorName;
  target: Minor;
  currency: Currency;
  target_date: LocalDate | null;
  account_id: string | null;
  starting_amount: Minor;
  completed_at: string | null;
  celebrated_at: string | null;
  archived: boolean;
  position: number;
  note: string | null;
}

export interface GoalMove extends RowBase {
  goal_id: string;
  /** Positive = added, negative = taken out. */
  amount: Minor;
  occurred_at: string;
  transaction_id: string | null;
  note: string | null;
}

export type RecurringKind = 'bill' | 'subscription' | 'income' | 'emi' | 'sip' | 'transfer';
export type Freq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Recurring extends RowBase {
  kind: RecurringKind;
  name: string;
  amount: Minor;
  currency: Currency;
  account_id: string | null;
  to_account_id: string | null;
  category_id: string | null;
  payee_id: string | null;
  mode_id: string | null;
  freq: Freq;
  interval: number;
  anchor_date: LocalDate;
  /** 'last' = always the last day of the month (monthly/yearly). */
  day_rule: 'same' | 'last';
  next_due: LocalDate;
  ends_on: LocalDate | null;
  auto_post: boolean;
  remind_days: number;
  trial_ends_on: LocalDate | null;
  status: 'active' | 'paused' | 'cancelled';
  loan_id: string | null;
  price_history: Array<{ on: LocalDate; amount: Minor }>;
  note: string | null;
}

export interface Loan extends RowBase {
  name: string;
  direction: 'borrowed' | 'lent';
  lender: string | null;
  principal: Minor;
  currency: Currency;
  annual_rate: number; // percent, e.g. 10.5
  start_date: LocalDate;
  tenure_months: number;
  emi: Minor | null;
  account_id: string | null;
  prepayments: Array<{ on: LocalDate; amount: Minor }>;
  closed: boolean;
  note: string | null;
}

// ─── automation, extras ─────────────────────────────────────────────────────

export type RuleField = 'payee' | 'note' | 'amount' | 'account' | 'mode' | 'source' | 'kind' | 'category';
export type RuleOp = 'contains' | 'equals' | 'starts_with' | 'ends_with' | 'gt' | 'lt' | 'between' | 'is';

export interface RuleCondition {
  field: RuleField;
  op: RuleOp;
  value: string | number | [number, number];
}

export interface RuleActions {
  category_id?: string;
  payee?: string;
  tags_add?: string[];
  mode_id?: string;
  account_id?: string;
  exclude_from_budget?: boolean;
  mark_reviewed?: boolean;
}

export interface Rule extends RowBase {
  name: string;
  match: 'all' | 'any';
  conditions: RuleCondition[];
  actions: RuleActions;
  priority: number;
  enabled: boolean;
  applied_count: number;
}

export interface Template extends RowBase {
  name: string;
  kind: 'expense' | 'income' | 'transfer';
  amount: Minor | null;
  category_id: string | null;
  account_id: string | null;
  to_account_id: string | null;
  mode_id: string | null;
  payee: string | null;
  note: string | null;
  tags: string[];
  position: number;
}

export interface Attachment extends RowBase {
  transaction_id: string;
  path: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
}

export interface Insight extends RowBase {
  kind: 'monthly_review' | 'note';
  title: string;
  content: string;
  period_start: LocalDate | null;
  period_end: LocalDate | null;
  pinned: boolean;
}

export interface NetWorthSnapshot extends RowBase {
  day: LocalDate;
  assets: Minor;
  liabilities: Minor;
  by_account: Record<string, Minor>;
}

export interface ShareLink extends RowBase {
  kind: 'person' | 'group';
  person_id: string | null;
  group_id: string | null;
  token: string;
  expires_at: string | null;
  view_count: number;
  last_viewed_at: string | null;
}
