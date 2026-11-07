// Write MCP tools: add_transactions, update_transactions, create_rule, add_split.
// Rules:
// - Never delete any user data.
// - Everything Claude adds (`add_transactions`, `add_split`) gets `source: 'claude'`
//   and `needs_review: true` so it lands in the user's review inbox.
// - Bulk writes are idempotent via deterministic `dedupe_key` and fingerprint matching.

import {
  date,
  int,
  list,
  text,
  ToolError,
  type Tool,
} from '../toolkit.ts';
import { formatMoney } from '../../_shared/core/money.ts';
import { norm, payeeKey } from '../../_shared/core/text.ts';
import {
  myShareOf,
  shareRows,
  splitAmount,
  splitMeta,
  type SplitInput,
  type SplitMethod,
} from '../../_shared/core/splits.ts';
import type {
  ISODate,
  Minor,
  Person,
  RuleActions,
  RuleCondition,
  Transaction,
  TransactionKind,
} from '../../_shared/core/types.ts';
import {
  applyRulesToCandidate,
  buildDedupeKey,
  findExistingDuplicate,
  loadUserDataset,
  matchesRule,
  readMoneyInput,
  resolveAccount,
  resolveCategory,
  resolveGroup,
  resolveMode,
  resolvePerson,
} from './shared.ts';

const VALID_KINDS: readonly TransactionKind[] = ['expense', 'income', 'transfer', 'adjustment'];
const VALID_RULE_FIELDS = ['payee', 'note', 'raw_text', 'amount', 'kind', 'source'] as const;
const VALID_RULE_OPS = ['contains', 'equals', 'starts_with', 'regex', 'gt', 'lt', 'between'] as const;
const VALID_SPLIT_METHODS: readonly SplitMethod[] = ['equal', 'exact', 'percent', 'shares', 'items'];

function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const tag = norm(item).replace(/^#/, '').trim();
    if (tag) set.add(tag.slice(0, 40));
  }
  return [...set].slice(0, 20);
}

export const writeTools: Tool[] = [
  {
    name: 'add_transactions',
    description:
      'Bulk add transactions (e.g. from a bank statement PDF/screenshot, receipt, or expense list). Every added row is tagged with `source: "claude"`, `needs_review: true` (lands in the user’s inbox to review), and a deterministic `dedupe_key` so retries and overlapping statement imports skip duplicates idempotently. Confirm with the user before performing a bulk write.',
    inputSchema: {
      type: 'object',
      required: ['items'],
      properties: {
        dry_run: {
          type: 'boolean',
          description: 'If true, validate, resolve categories/accounts, and check duplicates without inserting.',
        },
        default_account: {
          type: 'string',
          description: 'Default account ID or name for items that do not specify an account.',
        },
        default_mode: {
          type: 'string',
          description: 'Default payment mode ID or name for items that do not specify a mode.',
        },
        items: {
          type: 'array',
          description: 'Transactions to add (1..200 items per call).',
          items: {
            type: 'object',
            required: ['amount'],
            properties: {
              date: {
                type: 'string',
                description: 'Transaction date YYYY-MM-DD (defaults to today).',
              },
              kind: {
                type: 'string',
                enum: ['expense', 'income', 'transfer', 'adjustment'],
                description: 'Transaction kind (default "expense").',
              },
              amount: {
                type: ['number', 'string'],
                description: 'Amount in major currency units (e.g. 450 or "450.50" for ₹450.50).',
              },
              amount_minor: {
                type: 'integer',
                description: 'Optional amount in integer minor units (paise: 45050 = ₹450.50).',
              },
              payee: {
                type: 'string',
                description: 'Merchant, payee, or counter-party name.',
              },
              note: {
                type: 'string',
                description: 'Optional note or memo.',
              },
              category: {
                type: 'string',
                description: 'Category ID or name (e.g. "Food & Dining" or "Groceries").',
              },
              account: {
                type: 'string',
                description: 'Account ID or name.',
              },
              to_account: {
                type: 'string',
                description: 'Destination account ID or name (required when kind is "transfer").',
              },
              mode: {
                type: 'string',
                description: 'Payment mode ID or name (e.g. "UPI", "Credit Card").',
              },
              tags: {
                type: 'array',
                items: { type: 'string' },
                description: 'Optional list of tags.',
              },
              raw_text: {
                type: 'string',
                description: 'Original statement line or SMS/receipt text.',
              },
              dedupe_key: {
                type: 'string',
                description: 'Optional bank reference / UPI RRN or unique key for deduplication.',
              },
              exclude_from_budget: {
                type: 'boolean',
                description: 'Exclude this transaction from monthly budget tracking.',
              },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const rawItems = list<Record<string, unknown>>(a, 'items', { required: true, min: 1, max: 200 })!;
      const dryRun = a.dry_run === true;
      const defaultAccRef = text(a, 'default_account');
      const defaultModeRef = text(a, 'default_mode');

      const ds = await loadUserDataset(ctx);
      if (ds.accounts.length === 0) {
        throw new ToolError('The user has no accounts configured yet. Ask them to complete onboarding first.');
      }

      const fallbackAccount = resolveAccount(
        ds.accounts,
        defaultAccRef,
        ds.profile.default_account_id,
      );
      if (!fallbackAccount) {
        throw new ToolError('Could not resolve a default account.');
      }
      const fallbackMode = resolveMode(ds.modes, defaultModeRef, ds.profile.default_mode_id);
      const payeeMemByKey = new Map(ds.payees.map((p) => [p.match_key, p]));

      const fingerprintCountsInBatch = new Map<string, number>();
      const preparedRows: Record<string, unknown>[] = [];
      const skippedDuplicates: Array<{
        index: number;
        date: ISODate;
        payee: string;
        amount: Minor;
        dedupe_key: string;
        existing_id: string;
      }> = [];

      // Keep track of simulated live transactions so duplicates within the same batch are also caught
      const workingExisting: Transaction[] = [...ds.transactions];

      for (let i = 0; i < rawItems.length; i++) {
        const item = rawItems[i];
        if (!item || typeof item !== 'object') {
          throw new ToolError(`items[${i}] must be an object.`);
        }

        const kindRaw = (text(item, 'kind') ?? 'expense') as TransactionKind;
        if (!VALID_KINDS.includes(kindRaw)) {
          throw new ToolError(`items[${i}].kind must be one of: ${VALID_KINDS.join(', ')}.`);
        }

        const amount = readMoneyInput(item, 'amount', 'amount_minor', {
          required: true,
          allowZero: false,
          allowNegative: kindRaw === 'adjustment',
          label: `items[${i}].amount`,
        })!;

        const txDate = (date(item, 'date') ?? ds.today) as ISODate;
        const payeeRaw = text(item, 'payee', { max: 160 }) ?? '';
        const noteRaw = text(item, 'note', { max: 1000 }) ?? '';
        const rawText = text(item, 'raw_text', { max: 2000 }) ?? null;
        const explicitDedupe = text(item, 'dedupe_key', { max: 200 });

        const accRef = text(item, 'account');
        const account = accRef ? resolveAccount(ds.accounts, accRef) : fallbackAccount;
        if (!account) {
          throw new ToolError(`items[${i}]: could not resolve account.`);
        }

        let toAccountId: string | null = null;
        if (kindRaw === 'transfer') {
          const toAccRef = text(item, 'to_account');
          if (!toAccRef) {
            throw new ToolError(`items[${i}]: to_account is required when kind is "transfer".`);
          }
          const toAcc = resolveAccount(ds.accounts, toAccRef);
          if (!toAcc) {
            throw new ToolError(`items[${i}]: to_account "${toAccRef}" not found.`);
          }
          if (toAcc.id === account.id) {
            throw new ToolError(`items[${i}]: transfer source and destination accounts must differ.`);
          }
          toAccountId = toAcc.id;
        }

        const modeRef = text(item, 'mode');
        const mode = modeRef ? resolveMode(ds.modes, modeRef) : fallbackMode;

        const catRef = text(item, 'category');
        let categoryId: string | null = null;
        if (catRef) {
          const preferred = kindRaw === 'income' ? 'income' : 'expense';
          const resolvedCat = resolveCategory(ds.categories, catRef, preferred);
          if (!resolvedCat) {
            throw new ToolError(
              `items[${i}]: category "${catRef}" not found. Call list_categories to see valid category names and IDs.`,
            );
          }
          categoryId = resolvedCat.id;
        }

        // Apply active rules and payee memory when fields are not explicitly given
        const ruled = applyRulesToCandidate(ds.rules, {
          kind: kindRaw,
          amount,
          payee: payeeRaw,
          note: noteRaw,
          raw_text: rawText,
          source: 'claude',
          category_id: categoryId,
          mode_id: mode?.id ?? null,
          account_id: account.id,
          tags: cleanTags(item.tags),
          exclude_from_budget: item.exclude_from_budget === true,
          needs_review: true,
        }).result;

        const finalPayee = ruled.payee;
        const finalPk = payeeKey(finalPayee);
        if (!ruled.category_id && finalPk && (kindRaw === 'expense' || kindRaw === 'income')) {
          const mem = payeeMemByKey.get(finalPk);
          if (mem?.category_id) ruled.category_id = mem.category_id;
        }

        const fpBase = `${txDate}:${kindRaw}:${Math.abs(amount)}:${finalPk || 'unknown'}`;
        const occ = (fingerprintCountsInBatch.get(fpBase) ?? 0) + 1;
        fingerprintCountsInBatch.set(fpBase, occ);

        const dedupeKey = buildDedupeKey({
          explicitKey: explicitDedupe,
          date: txDate,
          kind: kindRaw,
          amount,
          payee: finalPayee || noteRaw || 'item',
          occurrence: explicitDedupe ? 1 : occ,
        });

        const dup = findExistingDuplicate(workingExisting, {
          dedupe_key: dedupeKey,
          date: txDate,
          kind: kindRaw,
          amount,
          payee: finalPayee,
          occurrence: occ,
        });

        if (dup) {
          skippedDuplicates.push({
            index: i,
            date: txDate,
            payee: finalPayee,
            amount,
            dedupe_key: dedupeKey,
            existing_id: dup.id,
          });
          continue;
        }

        const rowId = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const row = {
          id: rowId,
          user_id: ctx.userId,
          kind: kindRaw,
          amount,
          currency: account.currency || ds.currency,
          fx_rate: 1,
          amount_in_base: amount,
          account_id: ruled.account_id ?? account.id,
          to_account_id: toAccountId,
          category_id: kindRaw === 'transfer' ? null : (ruled.category_id ?? null),
          mode_id: ruled.mode_id ?? null,
          date: txDate,
          time: null,
          payee: finalPayee,
          payee_key: finalPk,
          note: noteRaw,
          tags: ruled.tags ?? [],
          attachment_path: null,
          my_share: null,
          paid_by_person_id: null,
          person_id: null,
          group_id: null,
          recurring_id: null,
          goal_id: null,
          loan_id: null,
          needs_review: true, // Always lands in the user's inbox for approval
          exclude_from_budget: ruled.exclude_from_budget ?? false,
          source: 'claude' as const,
          raw_text: rawText,
          dedupe_key: dedupeKey,
          meta: {},
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null,
        };

        preparedRows.push(row);
        workingExisting.push(row as unknown as Transaction);
      }

      let insertedRows: Transaction[] = [];
      if (!dryRun && preparedRows.length > 0) {
        const { data, error } = await ctx.admin
          .from('transactions')
          .insert(preparedRows)
          .select('*');
        if (error) throw new Error(`transactions insert: ${error.message}`);
        insertedRows = (data ?? []) as Transaction[];
      } else {
        insertedRows = preparedRows as unknown as Transaction[];
      }

      let totalExpense = 0;
      let totalIncome = 0;
      for (const r of insertedRows) {
        if (r.kind === 'expense') totalExpense += r.amount;
        else if (r.kind === 'income') totalIncome += r.amount;
      }

      const catById = new Map(ds.categories.map((c) => [c.id, c]));
      const accById = new Map(ds.accounts.map((ac) => [ac.id, ac]));

      return {
        dry_run: dryRun,
        currency: ds.currency,
        added_count: insertedRows.length,
        skipped_duplicate_count: skippedDuplicates.length,
        total_expense: totalExpense,
        total_expense_formatted: formatMoney(totalExpense, ds.currency),
        total_income: totalIncome,
        total_income_formatted: formatMoney(totalIncome, ds.currency),
        inbox_notice:
          'All added transactions have needs_review=true and source="claude" so the user can review and approve them in their Inbox.',
        transactions: insertedRows.map((t) => ({
          id: t.id,
          date: t.date,
          kind: t.kind,
          amount: t.amount,
          amount_formatted: formatMoney(t.amount, ds.currency),
          payee: t.payee,
          note: t.note,
          category_id: t.category_id,
          category_name: t.category_id ? (catById.get(t.category_id)?.name ?? null) : null,
          account_id: t.account_id,
          account_name: accById.get(t.account_id)?.name ?? null,
          tags: t.tags,
          needs_review: t.needs_review,
          source: t.source,
          dedupe_key: t.dedupe_key,
        })),
        skipped_duplicates: skippedDuplicates,
      };
    },
  },

  {
    name: 'update_transactions',
    description:
      'Batch update existing transactions: assign or change category, rename payee, add/replace tags, update notes, change account/mode/date, or mark reviewed. Never deletes transactions.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Transaction IDs to apply the shared patch fields to.',
        },
        category: {
          type: 'string',
          description: 'Category ID or name to set on all `ids`.',
        },
        payee: {
          type: 'string',
          description: 'Payee name to set on all `ids`.',
        },
        note: {
          type: 'string',
          description: 'Note text to set on all `ids`.',
        },
        add_tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Tags to append to existing tags on `ids`.',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Tags to replace on `ids`.',
        },
        account: {
          type: 'string',
          description: 'Account ID or name to set on `ids`.',
        },
        mode: {
          type: 'string',
          description: 'Payment mode ID or name to set on `ids`.',
        },
        needs_review: {
          type: 'boolean',
          description: 'Set needs_review flag (e.g. false after user approves inbox items).',
        },
        exclude_from_budget: {
          type: 'boolean',
          description: 'Set exclude_from_budget flag.',
        },
        updates: {
          type: 'array',
          description: 'Per-transaction updates when different transactions need different categories/payees/notes.',
          items: {
            type: 'object',
            required: ['id'],
            properties: {
              id: { type: 'string', description: 'Transaction UUID.' },
              category: { type: 'string', description: 'Category ID or name.' },
              payee: { type: 'string', description: 'New payee name.' },
              note: { type: 'string', description: 'New note.' },
              add_tags: { type: 'array', items: { type: 'string' } },
              tags: { type: 'array', items: { type: 'string' } },
              account: { type: 'string' },
              mode: { type: 'string' },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              needs_review: { type: 'boolean' },
              exclude_from_budget: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const txById = new Map(ds.transactions.filter((t) => !t.deleted_at).map((t) => [t.id, t]));

      interface PatchSpec {
        id: string;
        category?: string;
        payee?: string;
        note?: string;
        add_tags?: unknown;
        tags?: unknown;
        account?: string;
        mode?: string;
        date?: ISODate;
        needs_review?: boolean;
        exclude_from_budget?: boolean;
      }

      const specs: PatchSpec[] = [];

      const sharedIds = list<string>(a, 'ids', { max: 200 });
      if (sharedIds && sharedIds.length > 0) {
        for (const rawId of sharedIds) {
          if (typeof rawId !== 'string' || !rawId.trim()) {
            throw new ToolError('Each entry in ids must be a non-empty transaction ID string.');
          }
          specs.push({
            id: rawId.trim(),
            category: text(a, 'category'),
            payee: text(a, 'payee', { max: 160 }),
            note: text(a, 'note', { max: 1000 }),
            add_tags: a.add_tags,
            tags: a.tags,
            account: text(a, 'account'),
            mode: text(a, 'mode'),
            needs_review: typeof a.needs_review === 'boolean' ? a.needs_review : undefined,
            exclude_from_budget:
              typeof a.exclude_from_budget === 'boolean' ? a.exclude_from_budget : undefined,
          });
        }
      }

      const perItemUpdates = list<Record<string, unknown>>(a, 'updates', { max: 200 });
      if (perItemUpdates && perItemUpdates.length > 0) {
        for (let i = 0; i < perItemUpdates.length; i++) {
          const u = perItemUpdates[i];
          const id = text(u, 'id', { required: true })!;
          specs.push({
            id,
            category: text(u, 'category'),
            payee: text(u, 'payee', { max: 160 }),
            note: text(u, 'note', { max: 1000 }),
            add_tags: u.add_tags,
            tags: u.tags,
            account: text(u, 'account'),
            mode: text(u, 'mode'),
            date: date(u, 'date') as ISODate | undefined,
            needs_review: typeof u.needs_review === 'boolean' ? u.needs_review : undefined,
            exclude_from_budget:
              typeof u.exclude_from_budget === 'boolean' ? u.exclude_from_budget : undefined,
          });
        }
      }

      if (specs.length === 0) {
        throw new ToolError('Provide either `ids` with fields to update, or `updates` with per-transaction patches.');
      }

      const updated: Array<{
        id: string;
        payee: string;
        category_id: string | null;
        category_name: string | null;
        tags: string[];
        needs_review: boolean;
      }> = [];

      const catById = new Map(ds.categories.map((c) => [c.id, c]));
      const nowIso = new Date().toISOString();

      for (const spec of specs) {
        const existing = txById.get(spec.id);
        if (!existing) {
          throw new ToolError(`Transaction "${spec.id}" was not found in the user’s ledger.`);
        }

        const patch: Record<string, unknown> = { updated_at: nowIso };

        if (spec.category !== undefined) {
          const preferred = existing.kind === 'income' ? 'income' : 'expense';
          const cat = resolveCategory(ds.categories, spec.category, preferred);
          if (!cat) {
            throw new ToolError(`Category "${spec.category}" not found.`);
          }
          patch.category_id = cat.id;
        }

        if (spec.payee !== undefined) {
          patch.payee = spec.payee;
          patch.payee_key = payeeKey(spec.payee);
        }

        if (spec.note !== undefined) {
          patch.note = spec.note;
        }

        if (spec.account !== undefined) {
          const acc = resolveAccount(ds.accounts, spec.account);
          if (!acc) throw new ToolError(`Account "${spec.account}" not found.`);
          patch.account_id = acc.id;
        }

        if (spec.mode !== undefined) {
          const m = resolveMode(ds.modes, spec.mode);
          if (!m) throw new ToolError(`Payment mode "${spec.mode}" not found.`);
          patch.mode_id = m.id;
        }

        if (spec.date !== undefined) {
          patch.date = spec.date;
        }

        if (spec.needs_review !== undefined) {
          patch.needs_review = spec.needs_review;
        }

        if (spec.exclude_from_budget !== undefined) {
          patch.exclude_from_budget = spec.exclude_from_budget;
        }

        if (spec.tags !== undefined) {
          patch.tags = cleanTags(spec.tags);
        } else if (spec.add_tags !== undefined) {
          const merged = new Set([...(existing.tags ?? []), ...cleanTags(spec.add_tags)]);
          patch.tags = [...merged].slice(0, 20);
        }

        const { data, error } = await ctx.admin
          .from('transactions')
          .update(patch)
          .eq('id', existing.id)
          .eq('user_id', ctx.userId)
          .is('deleted_at', null)
          .select('*')
          .single();

        if (error) throw new Error(`transactions update (${existing.id}): ${error.message}`);
        const row = data as Transaction;
        txById.set(row.id, row);
        updated.push({
          id: row.id,
          payee: row.payee,
          category_id: row.category_id,
          category_name: row.category_id ? (catById.get(row.category_id)?.name ?? null) : null,
          tags: row.tags,
          needs_review: row.needs_review,
        });
      }

      return {
        updated_count: updated.length,
        transactions: updated,
      };
    },
  },

  {
    name: 'create_rule',
    description:
      'Create an auto-categorisation rule so future transactions (and optionally existing uncategorized/inbox transactions) matching the conditions are automatically categorized, renamed, or tagged.',
    inputSchema: {
      type: 'object',
      required: ['name', 'conditions', 'actions'],
      properties: {
        name: {
          type: 'string',
          description: 'Short descriptive name for the rule (1..60 chars, e.g. "Swiggy & Zomato -> Eating Out").',
        },
        match: {
          type: 'string',
          enum: ['all', 'any'],
          description: 'Whether all conditions or any condition must match (default "all").',
        },
        priority: {
          type: 'integer',
          description: 'Priority order (lower numbers run first, default 100).',
        },
        conditions: {
          type: 'array',
          description: '1..10 rule conditions.',
          items: {
            type: 'object',
            required: ['field', 'op', 'value'],
            properties: {
              field: {
                type: 'string',
                enum: ['payee', 'note', 'raw_text', 'amount', 'kind', 'source'],
              },
              op: {
                type: 'string',
                enum: ['contains', 'equals', 'starts_with', 'regex', 'gt', 'lt', 'between'],
              },
              value: {
                description:
                  'String for text/kind/source fields; major-unit amount (or [min, max]) for amount field.',
              },
            },
            additionalProperties: false,
          },
        },
        actions: {
          type: 'object',
          description: 'Actions to perform when the rule matches.',
          properties: {
            category: { type: 'string', description: 'Category ID or name to assign.' },
            category_id: { type: 'string', description: 'Category UUID to assign.' },
            payee: { type: 'string', description: 'Normalized payee name to set.' },
            tags_add: {
              type: 'array',
              items: { type: 'string' },
              description: 'Tags to add.',
            },
            mode: { type: 'string', description: 'Payment mode ID or name.' },
            account: { type: 'string', description: 'Account ID or name.' },
            exclude_from_budget: { type: 'boolean' },
            mark_reviewed: { type: 'boolean' },
          },
          additionalProperties: false,
        },
        apply_to_existing: {
          type: 'boolean',
          description:
            'If true, apply this rule immediately to existing uncategorized or needs_review transactions.',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const name = text(a, 'name', { required: true, max: 60 })!;
      const match = (text(a, 'match') ?? 'all') as 'all' | 'any';
      if (match !== 'all' && match !== 'any') {
        throw new ToolError('match must be "all" or "any".');
      }
      const priority = int(a, 'priority', { min: 1, max: 10000 }) ?? 100;
      const rawConds = list<Record<string, unknown>>(a, 'conditions', { required: true, min: 1, max: 10 })!;
      const rawActions = a.actions;
      if (!rawActions || typeof rawActions !== 'object' || Array.isArray(rawActions)) {
        throw new ToolError('actions must be an object specifying at least one action.');
      }
      const actObj = rawActions as Record<string, unknown>;

      const ds = await loadUserDataset(ctx);

      const conditions: RuleCondition[] = rawConds.map((c, idx) => {
        if (!c || typeof c !== 'object') {
          throw new ToolError(`conditions[${idx}] must be an object.`);
        }
        const field = text(c, 'field', { required: true }) as RuleCondition['field'];
        const op = text(c, 'op', { required: true }) as RuleCondition['op'];
        if (!VALID_RULE_FIELDS.includes(field)) {
          throw new ToolError(`conditions[${idx}].field must be one of: ${VALID_RULE_FIELDS.join(', ')}.`);
        }
        if (!VALID_RULE_OPS.includes(op)) {
          throw new ToolError(`conditions[${idx}].op must be one of: ${VALID_RULE_OPS.join(', ')}.`);
        }

        const rawVal = c.value;
        if (field === 'amount') {
          if (op === 'between') {
            if (!Array.isArray(rawVal) || rawVal.length !== 2) {
              throw new ToolError(`conditions[${idx}].value for "between" must be a [min, max] array.`);
            }
            const lo = readMoneyInput({ v: rawVal[0] }, 'v', 'v_minor', { required: true, allowZero: true })!;
            const hi = readMoneyInput({ v: rawVal[1] }, 'v', 'v_minor', { required: true, allowZero: true })!;
            return { field, op, value: [lo, hi] as [Minor, Minor] };
          }
          const amt = readMoneyInput({ v: rawVal }, 'v', 'v_minor', { required: true, allowZero: true })!;
          return { field, op, value: amt };
        }

        if (typeof rawVal !== 'string' || !rawVal.trim()) {
          throw new ToolError(`conditions[${idx}].value must be a non-empty string.`);
        }
        if (op === 'regex') {
          try {
            new RegExp(rawVal);
          } catch {
            throw new ToolError(`conditions[${idx}].value "${rawVal}" is not a valid regular expression.`);
          }
        }
        return { field, op, value: rawVal.trim() };
      });

      const actions: RuleActions = {};
      const catRef = text(actObj, 'category') ?? text(actObj, 'category_id');
      if (catRef) {
        const cat = resolveCategory(ds.categories, catRef);
        if (!cat) {
          throw new ToolError(`Action category "${catRef}" not found.`);
        }
        actions.category_id = cat.id;
      }
      const payeeAction = text(actObj, 'payee', { max: 160 });
      if (payeeAction) actions.payee = payeeAction;

      if (actObj.tags_add !== undefined) {
        actions.tags_add = cleanTags(actObj.tags_add);
      }
      const modeRef = text(actObj, 'mode');
      if (modeRef) {
        const m = resolveMode(ds.modes, modeRef);
        if (!m) throw new ToolError(`Action payment mode "${modeRef}" not found.`);
        actions.mode_id = m.id;
      }
      const accRef = text(actObj, 'account');
      if (accRef) {
        const acc = resolveAccount(ds.accounts, accRef);
        if (!acc) throw new ToolError(`Action account "${accRef}" not found.`);
        actions.account_id = acc.id;
      }
      if (typeof actObj.exclude_from_budget === 'boolean') {
        actions.exclude_from_budget = actObj.exclude_from_budget;
      }
      if (typeof actObj.mark_reviewed === 'boolean') {
        actions.mark_reviewed = actObj.mark_reviewed;
      }

      if (Object.keys(actions).length === 0) {
        throw new ToolError('actions must set at least one field (category, payee, tags_add, mode, account, exclude_from_budget, or mark_reviewed).');
      }

      const nowIso = new Date().toISOString();
      const ruleId = crypto.randomUUID();
      const ruleRow = {
        id: ruleId,
        user_id: ctx.userId,
        name,
        enabled: true,
        priority,
        match,
        conditions,
        actions,
        applied_count: 0,
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
      };

      const matchingExisting = ds.transactions.filter(
        (t) =>
          !t.deleted_at &&
          matchesRule(ruleRow, {
            kind: t.kind,
            amount: t.amount,
            payee: t.payee,
            note: t.note,
            raw_text: t.raw_text,
            source: t.source,
          }),
      );

      let appliedCount = 0;
      if (a.apply_to_existing === true && matchingExisting.length > 0) {
        for (const tx of matchingExisting) {
          // Only touch uncategorized or inbox transactions so we never overwrite manual curation
          if (!tx.needs_review && tx.category_id !== null) continue;
          const patch: Record<string, unknown> = { updated_at: nowIso };
          if (actions.category_id && !tx.category_id) patch.category_id = actions.category_id;
          if (actions.payee) {
            patch.payee = actions.payee;
            patch.payee_key = payeeKey(actions.payee);
          }
          if (actions.tags_add && actions.tags_add.length > 0) {
            patch.tags = [...new Set([...(tx.tags ?? []), ...actions.tags_add])];
          }
          if (typeof actions.exclude_from_budget === 'boolean') {
            patch.exclude_from_budget = actions.exclude_from_budget;
          }
          if (actions.mark_reviewed === true) {
            patch.needs_review = false;
          }
          const { error: upErr } = await ctx.admin
            .from('transactions')
            .update(patch)
            .eq('id', tx.id)
            .eq('user_id', ctx.userId)
            .is('deleted_at', null);
          if (!upErr) appliedCount++;
        }
        ruleRow.applied_count = appliedCount;
      }

      const { data, error } = await ctx.admin
        .from('rules')
        .insert(ruleRow)
        .select('*')
        .single();
      if (error) throw new Error(`rules insert: ${error.message}`);

      return {
        rule: data,
        matching_transactions_count: matchingExisting.length,
        applied_to_existing_count: appliedCount,
      };
    },
  },

  {
    name: 'add_split',
    description:
      'Create a split expense across people (e.g. from a restaurant bill photo or trip receipt). Uses `_shared/core/splits.ts` (`splitAmount`, `myShareOf`, `shareRows`, `splitMeta`) for exact penny-accurate integer allocation. Lands in the user’s review inbox (`needs_review: true`, `source: "claude"`).',
    inputSchema: {
      type: 'object',
      required: ['amount', 'participants'],
      properties: {
        amount: {
          type: ['number', 'string'],
          description: 'Total bill amount in major currency units (e.g. 1200 or "1200.50").',
        },
        amount_minor: {
          type: 'integer',
          description: 'Optional total bill amount in integer minor units (paise).',
        },
        payee: {
          type: 'string',
          description: 'Restaurant, merchant, or bill title.',
        },
        note: {
          type: 'string',
          description: 'Optional note or item breakdown.',
        },
        date: {
          type: 'string',
          description: 'Transaction date YYYY-MM-DD (defaults to today).',
        },
        category: {
          type: 'string',
          description: 'Category ID or name (e.g. "Eating Out").',
        },
        account: {
          type: 'string',
          description: 'Account ID or name used for payment.',
        },
        mode: {
          type: 'string',
          description: 'Payment mode ID or name.',
        },
        group: {
          type: 'string',
          description: 'Optional group ID or name (e.g. "Goa Trip").',
        },
        paid_by: {
          type: 'string',
          description: 'Who paid the bill: "me" (default) or a person’s name / ID.',
        },
        method: {
          type: 'string',
          enum: ['equal', 'exact', 'percent', 'shares', 'items'],
          description: 'Split method (default "equal").',
        },
        include_me: {
          type: 'boolean',
          description: 'Whether the user ("me") is also included in the split (default true unless "me" is already listed in participants).',
        },
        participants: {
          type: 'array',
          description: 'People in the split (names or IDs, with optional exact amount, percent, or share weight).',
          items: {
            type: 'object',
            required: ['person'],
            properties: {
              person: {
                type: 'string',
                description: 'Person name, ID, or "me".',
              },
              amount: {
                type: ['number', 'string'],
                description: 'Exact amount in major units (when method is "exact").',
              },
              amount_minor: {
                type: 'integer',
                description: 'Exact amount in integer minor units (when method is "exact").',
              },
              percent: {
                type: 'number',
                description: 'Percentage 0..100 (when method is "percent").',
              },
              shares: {
                type: 'number',
                description: 'Relative share count, e.g. 1 or 2 (when method is "shares").',
              },
            },
            additionalProperties: false,
          },
        },
        items: {
          type: 'array',
          description: 'Line items when method is "items" (bill itemisation).',
          items: {
            type: 'object',
            required: ['label', 'amount', 'between'],
            properties: {
              label: { type: 'string', description: 'Dish or item name.' },
              amount: { type: ['number', 'string'], description: 'Item price in major units.' },
              amount_minor: { type: 'integer', description: 'Item price in minor units.' },
              between: {
                type: 'array',
                items: { type: 'string' },
                description: 'Names or IDs of people (or "me") who shared this item.',
              },
            },
            additionalProperties: false,
          },
        },
        tax_or_tip: {
          type: ['number', 'string'],
          description: 'Optional tax/service charge/tip in major units (distributed proportionally in "items" mode).',
        },
        tax_or_tip_minor: {
          type: 'integer',
          description: 'Optional tax/tip in minor units.',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
        },
        dedupe_key: {
          type: 'string',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const ds = await loadUserDataset(ctx);
      const total = readMoneyInput(a, 'amount', 'amount_minor', {
        required: true,
        allowZero: false,
        allowNegative: false,
        label: 'amount',
      })!;

      const method = (text(a, 'method') ?? 'equal') as SplitMethod;
      if (!VALID_SPLIT_METHODS.includes(method)) {
        throw new ToolError(`method must be one of: ${VALID_SPLIT_METHODS.join(', ')}.`);
      }

      const rawParticipants = list<Record<string, unknown>>(a, 'participants', {
        required: true,
        min: 1,
        max: 30,
      })!;

      const txDate = (date(a, 'date') ?? ds.today) as ISODate;
      const payeeRaw = text(a, 'payee', { max: 160 }) ?? 'Split expense';
      const noteRaw = text(a, 'note', { max: 1000 }) ?? '';

      const account = resolveAccount(
        ds.accounts,
        text(a, 'account'),
        ds.profile.default_account_id,
      );
      if (!account) {
        throw new ToolError('No account available to record the split expense.');
      }

      const mode = resolveMode(ds.modes, text(a, 'mode'), ds.profile.default_mode_id);
      const catRef = text(a, 'category');
      const category = catRef ? resolveCategory(ds.categories, catRef, 'expense') : null;
      if (catRef && !category) {
        throw new ToolError(`Category "${catRef}" not found.`);
      }

      const groupRef = text(a, 'group');
      const group = groupRef ? resolveGroup(ds.groups, groupRef) : null;
      if (groupRef && !group) {
        throw new ToolError(`Group "${groupRef}" not found.`);
      }

      // Helper to resolve or create a Person row when given a friend's name
      const peoplePool: Person[] = [...ds.people];
      const ensurePerson = async (ref: string): Promise<string> => {
        const clean = ref.trim();
        if (norm(clean) === 'me' || norm(clean) === 'self' || norm(clean) === 'i') {
          return 'me';
        }
        const found = resolvePerson(peoplePool, clean);
        if (found) return found.id;

        const nowIso = new Date().toISOString();
        const newPerson: Person = {
          id: crypto.randomUUID(),
          user_id: ctx.userId,
          name: clean.replace(/^@/, '').slice(0, 80),
          phone: null,
          email: null,
          upi_id: null,
          avatar_color: '#2563EB',
          note: '',
          archived: false,
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null,
        };
        const { data, error } = await ctx.admin
          .from('people')
          .insert(newPerson)
          .select('*')
          .single();
        if (error) throw new Error(`people insert: ${error.message}`);
        const created = data as Person;
        peoplePool.push(created);
        return created.id;
      };

      const paidByRef = text(a, 'paid_by') ?? 'me';
      const paidByKey = await ensurePerson(paidByRef);
      const paidByPersonId = paidByKey === 'me' ? null : paidByKey;

      const participantEntries: Array<{
        key: string;
        exact?: Minor;
        percent?: number;
        shares?: number;
      }> = [];

      for (let i = 0; i < rawParticipants.length; i++) {
        const pObj = rawParticipants[i];
        const pRef = text(pObj, 'person', { required: true })!;
        const key = await ensurePerson(pRef);
        const exact = readMoneyInput(pObj, 'amount', 'amount_minor', {
          required: false,
          allowZero: true,
          label: `participants[${i}].amount`,
        });
        const percent = typeof pObj.percent === 'number' ? pObj.percent : undefined;
        const shares = typeof pObj.shares === 'number' ? pObj.shares : undefined;
        participantEntries.push({ key, exact, percent, shares });
      }

      const includeMe = a.include_me !== false;
      if (includeMe && !participantEntries.some((p) => p.key === 'me')) {
        participantEntries.unshift({
          key: 'me',
          shares: 1,
        });
      }

      const participantKeys = [...new Set(participantEntries.map((p) => p.key))];
      if (!participantKeys.some((k) => k !== 'me')) {
        throw new ToolError('A split expense must include at least one person other than "me".');
      }

      const splitInput: SplitInput = {
        total,
        method,
        participants: participantKeys,
        paidBy: paidByKey,
      };

      if (method === 'exact') {
        const exactMap: Record<string, Minor> = {};
        for (const p of participantEntries) {
          if (p.exact === undefined) {
            throw new ToolError(`Participant "${p.key}" is missing an exact amount for method="exact".`);
          }
          exactMap[p.key] = p.exact;
        }
        splitInput.exact = exactMap;
      } else if (method === 'percent') {
        const pctMap: Record<string, number> = {};
        for (const p of participantEntries) {
          if (p.percent === undefined) {
            throw new ToolError(`Participant "${p.key}" is missing a percent value for method="percent".`);
          }
          pctMap[p.key] = p.percent;
        }
        splitInput.percents = pctMap;
      } else if (method === 'shares') {
        const shMap: Record<string, number> = {};
        for (const p of participantEntries) {
          shMap[p.key] = p.shares ?? 1;
        }
        splitInput.shares = shMap;
      } else if (method === 'items') {
        const rawItems = list<Record<string, unknown>>(a, 'items', { required: true, min: 1, max: 100 })!;
        const itemsList = [];
        for (let i = 0; i < rawItems.length; i++) {
          const it = rawItems[i];
          const label = text(it, 'label', { required: true, max: 120 })!;
          const itemAmt = readMoneyInput(it, 'amount', 'amount_minor', {
            required: true,
            allowZero: true,
            label: `items[${i}].amount`,
          })!;
          const betweenRefs = list<string>(it, 'between', { required: true, min: 1 })!;
          const betweenKeys: string[] = [];
          for (const br of betweenRefs) {
            betweenKeys.push(await ensurePerson(String(br)));
          }
          itemsList.push({ label, amount: itemAmt, between: betweenKeys });
        }
        splitInput.items = itemsList;
        const taxTip = readMoneyInput(a, 'tax_or_tip', 'tax_or_tip_minor', {
          required: false,
          allowZero: true,
        });
        if (taxTip !== undefined) splitInput.taxOrTip = taxTip;
      }

      const splitRes = splitAmount(splitInput);
      if (!splitRes.ok) {
        throw new ToolError(splitRes.error);
      }

      const myShare = myShareOf(splitRes.value);
      const dedupeKey = buildDedupeKey({
        explicitKey: text(a, 'dedupe_key'),
        date: txDate,
        kind: 'expense',
        amount: total,
        payee: payeeRaw,
      });

      const existingDup = findExistingDuplicate(ds.transactions, {
        dedupe_key: dedupeKey,
        date: txDate,
        kind: 'expense',
        amount: total,
        payee: payeeRaw,
      });

      const personById = new Map(peoplePool.map((p) => [p.id, p]));
      const sharesToInsert = shareRows(splitRes.value);

      if (existingDup) {
        return {
          deduplicated: true,
          transaction_id: existingDup.id,
          total,
          total_formatted: formatMoney(total, ds.currency),
          my_share: existingDup.my_share ?? myShare,
          my_share_formatted: formatMoney(existingDup.my_share ?? myShare, ds.currency),
          allocations: splitRes.value.map((al) => ({
            person_id: al.key,
            name: al.key === 'me' ? 'You' : (personById.get(al.key)?.name ?? al.key),
            amount: al.amount,
            amount_formatted: formatMoney(al.amount, ds.currency),
          })),
        };
      }

      const txId = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const txRow = {
        id: txId,
        user_id: ctx.userId,
        kind: 'expense' as const,
        amount: total,
        currency: account.currency || ds.currency,
        fx_rate: 1,
        amount_in_base: total,
        account_id: account.id,
        to_account_id: null,
        category_id: category?.id ?? null,
        mode_id: mode?.id ?? null,
        date: txDate,
        time: null,
        payee: payeeRaw,
        payee_key: payeeKey(payeeRaw),
        note: noteRaw,
        tags: cleanTags(a.tags),
        attachment_path: null,
        my_share: myShare,
        paid_by_person_id: paidByPersonId,
        person_id: sharesToInsert.length === 1 ? sharesToInsert[0].person_id : null,
        group_id: group?.id ?? null,
        recurring_id: null,
        goal_id: null,
        loan_id: null,
        needs_review: true,
        exclude_from_budget: false,
        source: 'claude' as const,
        raw_text: null,
        dedupe_key: dedupeKey,
        meta: { split: splitMeta(splitInput) },
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
      };

      const { error: txErr } = await ctx.admin.from('transactions').insert(txRow);
      if (txErr) throw new Error(`transactions insert: ${txErr.message}`);

      const dbShares = sharesToInsert.map((s) => ({
        id: crypto.randomUUID(),
        user_id: ctx.userId,
        transaction_id: txId,
        person_id: s.person_id,
        amount: s.amount,
        settled: false,
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
      }));

      if (dbShares.length > 0) {
        const { error: shErr } = await ctx.admin.from('shares').insert(dbShares);
        if (shErr) throw new Error(`shares insert: ${shErr.message}`);
      }

      return {
        deduplicated: false,
        transaction_id: txId,
        date: txDate,
        payee: payeeRaw,
        method,
        paid_by: paidByKey === 'me' ? 'me' : (personById.get(paidByKey)?.name ?? paidByKey),
        total,
        total_formatted: formatMoney(total, ds.currency),
        my_share: myShare,
        my_share_formatted: formatMoney(myShare, ds.currency),
        needs_review: true,
        source: 'claude',
        allocations: splitRes.value.map((al) => ({
          person_id: al.key,
          name: al.key === 'me' ? 'You' : (personById.get(al.key)?.name ?? al.key),
          amount: al.amount,
          amount_formatted: formatMoney(al.amount, ds.currency),
        })),
      };
    },
  },
];
