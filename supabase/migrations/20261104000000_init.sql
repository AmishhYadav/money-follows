-- Money Follows: initial schema.
-- Single-owner app: every row belongs to auth.uid(); RLS enforces it, and a trigger on
-- auth.users allows exactly one account (the first). Money is stored as bigint minor units
-- (paise for INR). Rows are soft-deleted (deleted_at) so deletes sync as ordinary updates,
-- power Undo and "Recently deleted", and are purged by cron after 30 days.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Shared value checks.
create domain public.mf_color as text check (value in (
  'red', 'orange', 'yellow', 'green', 'mint', 'teal', 'cyan', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray'
));
create domain public.mf_currency as text check (value ~ '^[A-Z]{3}$');
create domain public.mf_icon as text check (char_length(value) between 1 and 40);

-- ─── Profile ───────────────────────────────────────────────────────────────
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 80),
  timezone text not null default 'Asia/Kolkata',
  base_currency public.mf_currency not null default 'INR',
  number_format text not null default 'indian' check (number_format in ('indian', 'international')),
  month_start_day smallint not null default 1 check (month_start_day between 1 and 28),
  week_start smallint not null default 1 check (week_start between 0 and 6),
  upi_id text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$'),
  upi_name text check (upi_name is null or char_length(upi_name) <= 80),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  onboarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── Accounts ──────────────────────────────────────────────────────────────
-- Balances are signed from the owner's point of view: money you have is positive, money you
-- owe (a credit card bill, a loan) is negative.
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  type text not null check (type in ('cash', 'bank', 'credit_card', 'wallet', 'upi_lite', 'loan', 'investment', 'asset', 'liability')),
  currency public.mf_currency not null default 'INR',
  opening_balance bigint not null default 0,
  opening_date date not null default current_date,
  credit_limit bigint check (credit_limit is null or credit_limit >= 0),
  statement_day smallint check (statement_day is null or statement_day between 1 and 31),
  due_day smallint check (due_day is null or due_day between 1 and 31),
  institution text check (institution is null or char_length(institution) <= 60),
  last4 text check (last4 is null or last4 ~ '^[0-9]{4}$'),
  color public.mf_color not null default 'blue',
  icon public.mf_icon not null default 'bank',
  default_mode_id uuid,
  include_in_net_worth boolean not null default true,
  archived boolean not null default false,
  position integer not null default 0,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index accounts_user on public.accounts (user_id, updated_at);

-- ─── Payment modes (UPI, cash, card…) ──────────────────────────────────────
create table public.payment_modes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null check (key in ('upi', 'cash', 'debit_card', 'credit_card', 'net_banking', 'wallet', 'auto_debit', 'cheque', 'custom')),
  name text not null check (char_length(name) between 1 and 40),
  icon public.mf_icon not null default 'credit-card',
  archived boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index payment_modes_user on public.payment_modes (user_id, updated_at);
alter table public.accounts add constraint accounts_default_mode_fk
  foreign key (default_mode_id) references public.payment_modes (id) on delete set null;

-- ─── Categories (two levels) ───────────────────────────────────────────────
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  parent_id uuid references public.categories (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  kind text not null check (kind in ('expense', 'income')),
  icon public.mf_icon not null default 'tag',
  color public.mf_color not null default 'gray',
  budget_type text not null default 'flexible' check (budget_type in ('fixed', 'flexible', 'non_monthly')),
  system_key text check (system_key is null or char_length(system_key) <= 40),
  archived boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (parent_id is null or parent_id <> id)
);
create index categories_user on public.categories (user_id, updated_at);
create index categories_parent on public.categories (parent_id);

-- ─── People, groups ────────────────────────────────────────────────────────
create table public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  upi_id text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$'),
  phone text check (phone is null or phone ~ '^\+?[0-9 ()-]{6,20}$'),
  color public.mf_color not null default 'indigo',
  emoji text check (emoji is null or char_length(emoji) <= 8),
  note text check (note is null or char_length(note) <= 500),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index people_user on public.people (user_id, updated_at);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  kind text not null default 'trip' check (kind in ('trip', 'home', 'event', 'other')),
  emoji text check (emoji is null or char_length(emoji) <= 8),
  color public.mf_color not null default 'teal',
  starts_on date,
  ends_on date,
  note text check (note is null or char_length(note) <= 500),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create index groups_user on public.groups (user_id, updated_at);

-- The owner is always a member; only other people are listed.
create table public.group_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index group_members_unique on public.group_members (group_id, person_id) where deleted_at is null;
create index group_members_user on public.group_members (user_id, updated_at);

-- ─── Payees (merchant memory) ──────────────────────────────────────────────
create table public.payees (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  match_key text not null check (char_length(match_key) between 1 and 80),
  aliases text[] not null default '{}',
  category_id uuid references public.categories (id) on delete set null,
  mode_id uuid references public.payment_modes (id) on delete set null,
  account_id uuid references public.accounts (id) on delete set null,
  use_count integer not null default 0,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index payees_unique on public.payees (user_id, match_key) where deleted_at is null;
create index payees_user on public.payees (user_id, updated_at);

-- ─── Goals ─────────────────────────────────────────────────────────────────
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  emoji text check (emoji is null or char_length(emoji) <= 8),
  color public.mf_color not null default 'mint',
  target bigint not null check (target > 0),
  currency public.mf_currency not null default 'INR',
  target_date date,
  account_id uuid references public.accounts (id) on delete set null,
  starting_amount bigint not null default 0,
  completed_at timestamptz,
  celebrated_at timestamptz,
  archived boolean not null default false,
  position integer not null default 0,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index goals_user on public.goals (user_id, updated_at);

-- ─── Loans / EMIs ──────────────────────────────────────────────────────────
create table public.loans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  direction text not null default 'borrowed' check (direction in ('borrowed', 'lent')),
  lender text check (lender is null or char_length(lender) <= 60),
  principal bigint not null check (principal > 0),
  currency public.mf_currency not null default 'INR',
  annual_rate numeric(7, 4) not null default 0 check (annual_rate >= 0 and annual_rate <= 100),
  start_date date not null,
  tenure_months integer not null check (tenure_months between 1 and 600),
  emi bigint check (emi is null or emi > 0),
  account_id uuid references public.accounts (id) on delete set null,
  prepayments jsonb not null default '[]'::jsonb check (jsonb_typeof(prepayments) = 'array'),
  closed boolean not null default false,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index loans_user on public.loans (user_id, updated_at);

-- ─── Recurring (bills, subscriptions, income, EMIs, SIPs, transfers) ───────
create table public.recurrings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('bill', 'subscription', 'income', 'emi', 'sip', 'transfer')),
  name text not null check (char_length(name) between 1 and 60),
  amount bigint not null check (amount > 0),
  currency public.mf_currency not null default 'INR',
  account_id uuid references public.accounts (id) on delete set null,
  to_account_id uuid references public.accounts (id) on delete set null,
  category_id uuid references public.categories (id) on delete set null,
  payee_id uuid references public.payees (id) on delete set null,
  mode_id uuid references public.payment_modes (id) on delete set null,
  freq text not null default 'monthly' check (freq in ('daily', 'weekly', 'monthly', 'yearly')),
  interval smallint not null default 1 check (interval between 1 and 365),
  anchor_date date not null,
  day_rule text not null default 'same' check (day_rule in ('same', 'last')),
  next_due date not null,
  ends_on date,
  auto_post boolean not null default false,
  remind_days smallint not null default 1 check (remind_days between 0 and 30),
  trial_ends_on date,
  status text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  loan_id uuid references public.loans (id) on delete set null,
  price_history jsonb not null default '[]'::jsonb check (jsonb_typeof(price_history) = 'array'),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index recurrings_user on public.recurrings (user_id, updated_at);
create index recurrings_due on public.recurrings (next_due) where status = 'active' and deleted_at is null;

-- ─── Transactions ──────────────────────────────────────────────────────────
-- kind: expense | income | transfer (account → account) | adjustment (balance correction).
-- An income row in an expense category is a refund and nets that category's spending.
-- Split with people: shares rows; my_share mirrors the owner's share so reports stay cheap.
-- Paid by someone else: paid_by_person_id set and account_id null.
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('expense', 'income', 'transfer', 'adjustment')),
  amount bigint not null,
  currency public.mf_currency not null default 'INR',
  fx_rate numeric(20, 10) not null default 1 check (fx_rate > 0),
  amount_base bigint not null,
  account_id uuid references public.accounts (id) on delete set null,
  to_account_id uuid references public.accounts (id) on delete set null,
  to_amount bigint check (to_amount is null or to_amount > 0),
  category_id uuid references public.categories (id) on delete set null,
  payee_id uuid references public.payees (id) on delete set null,
  payee text check (payee is null or char_length(payee) <= 80),
  mode_id uuid references public.payment_modes (id) on delete set null,
  occurred_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 500),
  tags text[] not null default '{}',
  status text not null default 'cleared' check (status in ('cleared', 'pending')),
  needs_review boolean not null default false,
  source text not null default 'manual' check (source in ('manual', 'shortcut', 'sms', 'import', 'claude', 'recurring')),
  recurring_id uuid references public.recurrings (id) on delete set null,
  goal_id uuid references public.goals (id) on delete set null,
  group_id uuid references public.groups (id) on delete set null,
  paid_by_person_id uuid references public.people (id) on delete set null,
  my_share bigint check (my_share is null or my_share >= 0),
  exclude_from_budget boolean not null default false,
  dedupe_key text check (dedupe_key is null or char_length(dedupe_key) <= 200),
  meta jsonb not null default '{}'::jsonb check (jsonb_typeof(meta) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (kind = 'adjustment' or amount > 0),
  check (amount <> 0),
  check (kind <> 'transfer' or to_account_id is not null),
  check (my_share is null or my_share <= abs(amount))
);
create index transactions_user_time on public.transactions (user_id, occurred_at desc);
create index transactions_user_updated on public.transactions (user_id, updated_at);
create index transactions_account on public.transactions (account_id);
create index transactions_category on public.transactions (category_id);
create unique index transactions_dedupe on public.transactions (user_id, dedupe_key) where dedupe_key is not null and deleted_at is null;

-- Split one transaction across several categories.
create table public.transaction_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  category_id uuid references public.categories (id) on delete set null,
  amount bigint not null check (amount > 0),
  note text check (note is null or char_length(note) <= 200),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index transaction_lines_txn on public.transaction_lines (transaction_id);
create index transaction_lines_user on public.transaction_lines (user_id, updated_at);

-- Who owes what for a split expense. person_id null = the owner.
create table public.shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  person_id uuid references public.people (id) on delete cascade,
  amount bigint not null check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index shares_txn on public.shares (transaction_id);
create index shares_person on public.shares (person_id);
create index shares_user on public.shares (user_id, updated_at);

-- Money between people: settle up, lend, borrow. from/to null = the owner.
create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null default 'settle' check (kind in ('settle', 'lend', 'borrow')),
  from_person_id uuid references public.people (id) on delete cascade,
  to_person_id uuid references public.people (id) on delete cascade,
  amount bigint not null check (amount > 0),
  currency public.mf_currency not null default 'INR',
  account_id uuid references public.accounts (id) on delete set null,
  mode_id uuid references public.payment_modes (id) on delete set null,
  group_id uuid references public.groups (id) on delete set null,
  occurred_at timestamptz not null default now(),
  due_on date,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (from_person_id is distinct from to_person_id)
);
create index settlements_user on public.settlements (user_id, updated_at);

-- ─── Budgets ───────────────────────────────────────────────────────────────
-- category_id null = the overall monthly limit.
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_id uuid references public.categories (id) on delete cascade,
  amount bigint not null check (amount >= 0),
  rollover boolean not null default false,
  starts_on date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index budgets_unique on public.budgets (user_id, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid)) where deleted_at is null;
create index budgets_user on public.budgets (user_id, updated_at);

-- A different amount for one period, without rewriting the months before it.
create table public.budget_overrides (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  budget_id uuid not null references public.budgets (id) on delete cascade,
  period_start date not null,
  amount bigint not null check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index budget_overrides_unique on public.budget_overrides (budget_id, period_start) where deleted_at is null;
create index budget_overrides_user on public.budget_overrides (user_id, updated_at);

create table public.goal_moves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  goal_id uuid not null references public.goals (id) on delete cascade,
  amount bigint not null check (amount <> 0),
  occurred_at timestamptz not null default now(),
  transaction_id uuid references public.transactions (id) on delete set null,
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index goal_moves_goal on public.goal_moves (goal_id);
create index goal_moves_user on public.goal_moves (user_id, updated_at);

-- ─── Automation ────────────────────────────────────────────────────────────
create table public.rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  match text not null default 'all' check (match in ('all', 'any')),
  conditions jsonb not null default '[]'::jsonb check (jsonb_typeof(conditions) = 'array'),
  actions jsonb not null default '{}'::jsonb check (jsonb_typeof(actions) = 'object'),
  priority integer not null default 0,
  enabled boolean not null default true,
  applied_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index rules_user on public.rules (user_id, updated_at);

-- Quick Add favourites ("Chai ₹20").
create table public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  kind text not null default 'expense' check (kind in ('expense', 'income', 'transfer')),
  amount bigint check (amount is null or amount > 0),
  category_id uuid references public.categories (id) on delete set null,
  account_id uuid references public.accounts (id) on delete set null,
  to_account_id uuid references public.accounts (id) on delete set null,
  mode_id uuid references public.payment_modes (id) on delete set null,
  payee text check (payee is null or char_length(payee) <= 80),
  note text check (note is null or char_length(note) <= 200),
  tags text[] not null default '{}',
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index templates_user on public.templates (user_id, updated_at);

-- Receipt photos in the private `receipts` bucket: <user_id>/<attachment_id>.<ext>
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  path text not null check (char_length(path) between 1 and 300),
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size integer not null check (size > 0 and size <= 8388608),
  width integer,
  height integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index attachments_txn on public.attachments (transaction_id);
create index attachments_user on public.attachments (user_id, updated_at);

-- Notes Claude saves through the connector (monthly reviews, answers worth keeping).
create table public.insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null default 'note' check (kind in ('monthly_review', 'note')),
  title text not null check (char_length(title) between 1 and 120),
  content text not null check (char_length(content) <= 60000),
  period_start date,
  period_end date,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index insights_user on public.insights (user_id, updated_at);

-- ─── Server-written history ────────────────────────────────────────────────
create table public.net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  assets bigint not null,
  liabilities bigint not null,
  by_account jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, day)
);
create index net_worth_snapshots_user on public.net_worth_snapshots (user_id, updated_at);

-- Daily reference rates (ECB via frankfurter.app). Shared, read-only for the app.
create table public.fx_rates (
  day date not null,
  base public.mf_currency not null,
  quote public.mf_currency not null,
  rate numeric(20, 10) not null check (rate > 0),
  primary key (day, base, quote)
);

-- ─── Sharing, keys, push ───────────────────────────────────────────────────
-- Read-only balance pages for a friend (/s/<token>). Revoke = soft delete.
create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('person', 'group')),
  person_id uuid references public.people (id) on delete cascade,
  group_id uuid references public.groups (id) on delete cascade,
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{16,64}$'),
  expires_at timestamptz,
  view_count integer not null default 0,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((kind = 'person' and person_id is not null) or (kind = 'group' and group_id is not null))
);
create index share_links_user on public.share_links (user_id, updated_at);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://'),
  p256dh text not null,
  auth text not null,
  device text check (device is null or char_length(device) <= 80),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index push_subscriptions_user on public.push_subscriptions (user_id);

-- Server-only: dedupe log for sent notifications.
create table public.notification_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Claude connector and Shortcuts keys. Only the SHA-256 hash is stored; the key is shown once.
create table public.access_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('connector', 'shortcut')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label text check (label is null or char_length(label) <= 80),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index access_tokens_user on public.access_tokens (user_id);

-- ─── updated_at triggers, RLS, grants, realtime ────────────────────────────
create trigger touch_updated_at before update on public.profiles
  for each row execute function private.touch_updated_at();

do $$
declare t text;
begin
  foreach t in array array[
    'accounts', 'payment_modes', 'categories', 'people', 'groups', 'group_members', 'payees', 'goals',
    'loans', 'recurrings', 'transactions', 'transaction_lines', 'shares', 'settlements', 'budgets',
    'budget_overrides', 'goal_moves', 'rules', 'templates', 'attachments', 'insights', 'share_links'
  ]
  loop
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function private.touch_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "Owner manages rows" on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)',
      t
    );
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end $$;

alter table public.profiles enable row level security;
create policy "Owner reads profile" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "Owner updates profile" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
revoke all on public.profiles from anon;
grant select, update on public.profiles to authenticated;
alter publication supabase_realtime add table public.profiles;

create trigger touch_updated_at before update on public.net_worth_snapshots
  for each row execute function private.touch_updated_at();
alter table public.net_worth_snapshots enable row level security;
create policy "Owner reads snapshots" on public.net_worth_snapshots for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.net_worth_snapshots from anon;
grant select on public.net_worth_snapshots to authenticated;

alter table public.fx_rates enable row level security;
create policy "Anyone signed in reads rates" on public.fx_rates for select to authenticated using (true);
revoke all on public.fx_rates from anon;
grant select on public.fx_rates to authenticated;

alter table public.push_subscriptions enable row level security;
create policy "Owner manages rows" on public.push_subscriptions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.push_subscriptions from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

alter table public.access_tokens enable row level security;
create policy "Owner lists keys" on public.access_tokens for select to authenticated using ((select auth.uid()) = user_id);
create policy "Owner adds keys" on public.access_tokens for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Owner revokes keys" on public.access_tokens for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.access_tokens from anon;
grant select, insert, delete on public.access_tokens to authenticated;

alter table public.notification_log enable row level security; -- no policies: server only
revoke all on public.notification_log from anon, authenticated;

-- ─── Receipts bucket: private, one folder per user ─────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy "Owner reads receipts" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Owner uploads receipts" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Owner deletes receipts" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ─── Accounts: exactly one owner, profile row on creation ──────────────────
-- Supabase Auth writes app_metadata after inserting the auth.users row, so the guard can't
-- check for an owner tag. It allows the first account only; the advisory lock makes two
-- sign-ups at the same moment wait for each other.
create or replace function private.guard_single_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('mf_single_owner'));
  if exists (select 1 from auth.users) then
    raise exception 'This Money Follows already has an owner.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger mf_single_owner before insert on auth.users
  for each row execute function private.guard_single_owner();

create or replace function private.create_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
declare tz text := nullif(new.raw_user_meta_data ->> 'timezone', '');
begin
  if tz is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = tz) then
    tz := 'Asia/Kolkata';
  end if;
  insert into public.profiles (id, display_name, timezone)
  values (new.id, nullif(left(new.raw_user_meta_data ->> 'display_name', 80), ''), tz);
  return new;
end $$;

create trigger mf_create_profile after insert on auth.users
  for each row execute function private.create_profile();
