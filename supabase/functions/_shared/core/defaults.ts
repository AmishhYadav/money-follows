// Starting data for a new owner: India-first categories, payment modes and account presets.
// Icon names map to Phosphor icons in src/ui/icons.tsx (keep the two in step).

import type { AccountType, BudgetType, CategoryKind, ColorName, ModeKey } from './types.ts';

export interface DefaultCategory {
  key: string;
  name: string;
  kind: CategoryKind;
  icon: string;
  color: ColorName;
  budget_type: BudgetType;
  children?: Array<{ key: string; name: string; icon: string }>;
}

export const DEFAULT_CATEGORIES: DefaultCategory[] = [
  {
    key: 'food', name: 'Food & dining', kind: 'expense', icon: 'fork-knife', color: 'orange', budget_type: 'flexible',
    children: [
      { key: 'food.delivery', name: 'Food delivery', icon: 'moped' },
      { key: 'food.restaurants', name: 'Eating out', icon: 'fork-knife' },
      { key: 'food.mess', name: 'Mess & canteen', icon: 'bowl-food' },
      { key: 'food.chai', name: 'Chai & snacks', icon: 'coffee' },
    ],
  },
  { key: 'groceries', name: 'Groceries', kind: 'expense', icon: 'basket', color: 'green', budget_type: 'flexible' },
  {
    key: 'transport', name: 'Transport', kind: 'expense', icon: 'bus', color: 'blue', budget_type: 'flexible',
    children: [
      { key: 'transport.metro', name: 'Metro & bus', icon: 'train' },
      { key: 'transport.cab', name: 'Auto & cab', icon: 'taxi' },
      { key: 'transport.fuel', name: 'Fuel', icon: 'gas-pump' },
      { key: 'transport.train', name: 'Train', icon: 'train-regional' },
    ],
  },
  { key: 'rent', name: 'Rent & PG', kind: 'expense', icon: 'house-line', color: 'indigo', budget_type: 'fixed' },
  {
    key: 'bills', name: 'Bills & recharge', kind: 'expense', icon: 'lightning', color: 'cyan', budget_type: 'fixed',
    children: [
      { key: 'bills.mobile', name: 'Mobile recharge', icon: 'device-mobile' },
      { key: 'bills.internet', name: 'Internet', icon: 'wifi-high' },
      { key: 'bills.electricity', name: 'Electricity', icon: 'lightbulb' },
    ],
  },
  { key: 'subscriptions', name: 'Subscriptions', kind: 'expense', icon: 'repeat', color: 'purple', budget_type: 'fixed' },
  {
    key: 'shopping', name: 'Shopping', kind: 'expense', icon: 'shopping-bag', color: 'pink', budget_type: 'flexible',
    children: [
      { key: 'shopping.clothes', name: 'Clothes', icon: 't-shirt' },
      { key: 'shopping.electronics', name: 'Electronics', icon: 'headphones' },
      { key: 'shopping.home', name: 'Home & essentials', icon: 'armchair' },
    ],
  },
  {
    key: 'education', name: 'Education', kind: 'expense', icon: 'graduation-cap', color: 'teal', budget_type: 'non_monthly',
    children: [
      { key: 'education.fees', name: 'Fees', icon: 'bank' },
      { key: 'education.books', name: 'Books & stationery', icon: 'books' },
      { key: 'education.courses', name: 'Courses', icon: 'laptop' },
    ],
  },
  {
    key: 'health', name: 'Health', kind: 'expense', icon: 'first-aid-kit', color: 'red', budget_type: 'flexible',
    children: [
      { key: 'health.medicines', name: 'Medicines', icon: 'pill' },
      { key: 'health.fitness', name: 'Fitness', icon: 'barbell' },
    ],
  },
  { key: 'entertainment', name: 'Entertainment', kind: 'expense', icon: 'film-slate', color: 'yellow', budget_type: 'flexible' },
  { key: 'travel', name: 'Travel', kind: 'expense', icon: 'airplane-tilt', color: 'mint', budget_type: 'non_monthly' },
  { key: 'personal', name: 'Personal care', kind: 'expense', icon: 'sparkle', color: 'brown', budget_type: 'flexible' },
  { key: 'gifts', name: 'Gifts & donations', kind: 'expense', icon: 'gift', color: 'pink', budget_type: 'non_monthly' },
  { key: 'fees', name: 'Fees & charges', kind: 'expense', icon: 'receipt', color: 'gray', budget_type: 'flexible' },
  { key: 'other', name: 'Other', kind: 'expense', icon: 'dots-three-circle', color: 'gray', budget_type: 'flexible' },

  { key: 'income.allowance', name: 'Allowance', kind: 'income', icon: 'hand-coins', color: 'green', budget_type: 'flexible' },
  { key: 'income.salary', name: 'Salary & stipend', kind: 'income', icon: 'briefcase', color: 'green', budget_type: 'flexible' },
  { key: 'income.freelance', name: 'Freelance', kind: 'income', icon: 'laptop', color: 'teal', budget_type: 'flexible' },
  { key: 'income.refunds', name: 'Refunds & cashback', kind: 'income', icon: 'arrow-u-up-left', color: 'mint', budget_type: 'flexible' },
  { key: 'income.gifts', name: 'Gifts received', kind: 'income', icon: 'gift', color: 'pink', budget_type: 'flexible' },
  { key: 'income.interest', name: 'Interest', kind: 'income', icon: 'percent', color: 'blue', budget_type: 'flexible' },
  { key: 'income.other', name: 'Other income', kind: 'income', icon: 'coins', color: 'gray', budget_type: 'flexible' },
];

export const DEFAULT_MODES: Array<{ key: ModeKey; name: string; icon: string }> = [
  { key: 'upi', name: 'UPI', icon: 'qr-code' },
  { key: 'cash', name: 'Cash', icon: 'money' },
  { key: 'debit_card', name: 'Debit card', icon: 'credit-card' },
  { key: 'credit_card', name: 'Credit card', icon: 'credit-card' },
  { key: 'net_banking', name: 'Net banking', icon: 'bank' },
  { key: 'wallet', name: 'Wallet', icon: 'wallet' },
  { key: 'auto_debit', name: 'Auto-debit', icon: 'arrows-clockwise' },
];

export interface AccountPreset {
  type: AccountType;
  name: string;
  icon: string;
  color: ColorName;
  /** The payment mode new transactions from this account default to. */
  mode: ModeKey;
  hint: string;
}

export const ACCOUNT_PRESETS: AccountPreset[] = [
  { type: 'cash', name: 'Cash', icon: 'money', color: 'green', mode: 'cash', hint: 'Notes and coins in your wallet' },
  { type: 'bank', name: 'Bank account', icon: 'bank', color: 'blue', mode: 'upi', hint: 'Savings account your UPI apps use' },
  { type: 'credit_card', name: 'Credit card', icon: 'credit-card', color: 'indigo', mode: 'credit_card', hint: 'Spend now, pay the bill later' },
  { type: 'wallet', name: 'Wallet', icon: 'wallet', color: 'orange', mode: 'wallet', hint: 'Paytm, Amazon Pay and other balances' },
  { type: 'upi_lite', name: 'UPI Lite', icon: 'lightning', color: 'yellow', mode: 'upi', hint: 'Small payments without a PIN' },
  { type: 'investment', name: 'Investments', icon: 'chart-line-up', color: 'purple', mode: 'net_banking', hint: 'Mutual funds, stocks, FDs' },
  { type: 'asset', name: 'Asset', icon: 'diamond', color: 'teal', mode: 'cash', hint: 'Gold, a bike, anything you own' },
  { type: 'loan', name: 'Loan', icon: 'hand-coins', color: 'red', mode: 'auto_debit', hint: 'Education or personal loan you repay' },
  { type: 'liability', name: 'Other debt', icon: 'scales', color: 'brown', mode: 'cash', hint: 'Money you owe that isn’t a loan' },
];

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  cash: 'Cash',
  bank: 'Bank',
  credit_card: 'Credit card',
  wallet: 'Wallet',
  upi_lite: 'UPI Lite',
  loan: 'Loan',
  investment: 'Investment',
  asset: 'Asset',
  liability: 'Debt',
};
