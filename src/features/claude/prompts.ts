// Pure prompt builders and launcher catalog for the Money Follows Claude connector.
// Each builder produces a ready-to-send prompt that tells Claude which Money Follows
// MCP tools to use and reminds it to confirm before bulk writes.

export type LauncherId =
  | 'bank_statement'
  | 'scan_receipt'
  | 'split_bill'
  | 'categorise_inbox'
  | 'monthly_review'
  | 'find_subscriptions';

export interface PromptContext {
  currency?: string;
  periodLabel?: string;
  accountName?: string | null;
  groupName?: string | null;
  peopleNames?: readonly string[];
  inboxCount?: number;
  uncategorizedCount?: number;
  categoryNames?: readonly string[];
}

export interface LauncherSpec {
  id: LauncherId;
  title: string;
  subtitle: string;
  badge?: string;
  needsAttachment: boolean;
  buildPrompt: (ctx?: PromptContext) => string;
}

export function buildBankStatementPrompt(ctx: PromptContext = {}): string {
  const acctHint = ctx.accountName ? ` for my "${ctx.accountName}" account` : '';
  const curHint = ctx.currency ? ` (currency: ${ctx.currency})` : '';
  return [
    `I’m attaching a bank or card statement (PDF or screenshot)${acctHint}${curHint}.`,
    'Please use my Money Follows connector to import the transactions:',
    '1. Call `list_categories` first so you have my exact category, account, and payment mode names.',
    '2. Extract every transaction from the statement (date, amount, payee, kind: expense/income/transfer, and reference/UTR as `dedupe_key` when visible).',
    '3. Run `add_transactions` with `dry_run: true` first and show me a concise summary table (count, total spent, total income, and any duplicates that will be skipped).',
    '4. Wait for my confirmation before calling `add_transactions` with `dry_run: false` to send them to my Inbox.',
  ].join('\n');
}

export function buildScanReceiptPrompt(ctx: PromptContext = {}): string {
  const acctHint = ctx.accountName ? ` paid from "${ctx.accountName}"` : '';
  return [
    `I’m attaching a photo of a receipt${acctHint}.`,
    'Please use my Money Follows connector to log it:',
    '1. Call `list_categories` to see my categories and accounts.',
    '2. Read the merchant name, date, total amount, and line items from the receipt.',
    '3. Suggest the best category (and note the key items), confirm the details with me, and then call `add_transactions` so it lands in my Inbox for review.',
  ].join('\n');
}

export function buildSplitBillPrompt(ctx: PromptContext = {}): string {
  const peoplePart =
    ctx.peopleNames && ctx.peopleNames.length > 0
      ? ` People often in my splits: ${ctx.peopleNames.slice(0, 8).join(', ')}.`
      : '';
  const groupPart = ctx.groupName ? ` Group: "${ctx.groupName}".` : '';
  return [
    `I’m attaching a bill photo to split with friends.${peoplePart}${groupPart}`,
    'Please use my Money Follows connector:',
    '1. Call `list_categories` to check my existing people, groups, categories, and accounts.',
    '2. Read the bill total, merchant, date, and individual items/taxes.',
    '3. Ask me who shared which items (or if we are splitting equally), show the exact per-person breakdown, and once I confirm, call `add_split` to record the split in my Inbox.',
  ].join('\n');
}

export function buildCategoriseInboxPrompt(ctx: PromptContext = {}): string {
  const countBit =
    typeof ctx.inboxCount === 'number' && ctx.inboxCount > 0
      ? ` (${ctx.inboxCount} waiting in Inbox)`
      : '';
  return [
    `Please help me clean up and categorise my uncategorized and Inbox transactions${countBit} in Money Follows:`,
    '1. Call `get_uncategorized` to fetch the transactions needing review or missing a category, along with my categories and existing rules.',
    '2. Group them by merchant or pattern and propose categories (and clean payee names) for each group.',
    '3. Also suggest any auto-categorisation rules (`create_rule`) for recurring merchants you spot.',
    '4. Show me your proposed batch updates and wait for my confirmation before calling `update_transactions` or `create_rule`.',
  ].join('\n');
}

export function buildMonthlyReviewPrompt(ctx: PromptContext = {}): string {
  const periodBit = ctx.periodLabel ? ` for ${ctx.periodLabel}` : ' for this budget period';
  return [
    `Give me a clear, candid monthly review${periodBit} using my Money Follows connector:`,
    '1. Call `money_overview` to see my period spending, income, budgets, safe-to-spend pace, net worth, goals, and open split balances.',
    '2. Call `get_report` with `kind: "spending_by_category"`, `kind: "compare_periods"`, and `kind: "top_payees"` to see where the money went and what changed versus my usual.',
    '3. Walk me through the highlights, surprises, and 2–3 concrete adjustments for next month.',
    '4. Save the written review into my app by calling `save_insight` with `kind: "monthly_review"` so I can read it anytime in Insights.',
  ].join('\n');
}

export function buildFindSubscriptionsPrompt(_ctx: PromptContext = {}): string {
  return [
    'Use my Money Follows connector to audit my recurring bills and find any subscriptions I might have forgotten:',
    '1. Call `get_report` with `kind: "subscriptions"` to see both my active tracked subscriptions (with yearly cost) and `detected_candidates` spotted from my transaction history.',
    '2. Also search recent card/UPI charges with `search_transactions` if needed to spot any quiet price increases or duplicate services.',
    '3. List what I’m paying per month and per year, flag any unlogged recurring charges, and ask which ones you should add with `add_recurring`.',
  ].join('\n');
}

export const LAUNCHERS: readonly LauncherSpec[] = [
  {
    id: 'bank_statement',
    title: 'Import a bank statement (PDF/screenshot)',
    subtitle: 'Extract rows, skip duplicates, and send to Inbox',
    badge: 'Attach PDF or photo',
    needsAttachment: true,
    buildPrompt: buildBankStatementPrompt,
  },
  {
    id: 'scan_receipt',
    title: 'Scan a receipt',
    subtitle: 'Read merchant, date, and total from a photo',
    badge: 'Attach photo',
    needsAttachment: true,
    buildPrompt: buildScanReceiptPrompt,
  },
  {
    id: 'split_bill',
    title: 'Split this bill from a photo',
    subtitle: 'Itemise dishes or split equally across friends',
    badge: 'Attach photo',
    needsAttachment: true,
    buildPrompt: buildSplitBillPrompt,
  },
  {
    id: 'categorise_inbox',
    title: 'Categorise my inbox',
    subtitle: 'Batch-file uncategorised items and suggest rules',
    needsAttachment: false,
    buildPrompt: buildCategoriseInboxPrompt,
  },
  {
    id: 'monthly_review',
    title: 'Monthly review',
    subtitle: 'Compare with your usual and save a review note',
    needsAttachment: false,
    buildPrompt: buildMonthlyReviewPrompt,
  },
  {
    id: 'find_subscriptions',
    title: 'Find subscriptions I forgot',
    subtitle: 'Spot recurring charges and annual cost creep',
    needsAttachment: false,
    buildPrompt: buildFindSubscriptionsPrompt,
  },
];

export function buildLauncherPrompt(id: LauncherId, ctx: PromptContext = {}): string {
  const found = LAUNCHERS.find((l) => l.id === id);
  if (!found) return buildMonthlyReviewPrompt(ctx);
  return found.buildPrompt(ctx);
}

export const EXAMPLE_QUESTIONS: readonly { label: string; prompt: string }[] = [
  {
    label: 'Where did my money go this month, and what is safe to spend per day?',
    prompt:
      'Call money_overview and spending_by_category in Money Follows to tell me where my money went this month and how much is safe to spend per day for the rest of the period.',
  },
  {
    label: 'Categorise my uncategorized expenses and suggest rules',
    prompt: buildCategoriseInboxPrompt(),
  },
  {
    label: 'Write a monthly review and save it to my Insights tab',
    prompt: buildMonthlyReviewPrompt(),
  },
  {
    label: 'Find recurring subscriptions in my ledger and show their yearly cost',
    prompt: buildFindSubscriptionsPrompt(),
  },
];
