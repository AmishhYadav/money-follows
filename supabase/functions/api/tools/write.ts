// Write MCP tools: add_transactions, update_transactions, create_rule, add_split.
// Rules:
// - Never delete any user data.
// - Everything Claude adds (`add_transactions`, `add_split`) gets `source: 'claude'`
//   and `needs_review: true` so it lands in the user's review inbox.
// - Bulk writes are idempotent via deterministic `dedupe_key` and fingerprint matching.

import {
  int,
  list,
  text,
  ToolError,
  uuid,
  type Tool,
} from '../toolkit.ts';
import { localDateOf } from '../../_shared/core/dates.ts';
import { payeeKey } from '../../_shared/core/text.ts';
import {
  draftShares,
  ME,
  myShareOf,
  shareRows,
   SPLIT_METHODS,
  splitMeta,
  type SplitDraft,
  type SplitItem,
  type SplitMethod,
} from '../../_shared/core/splits.ts';
import type {
  LocalDate,
  Minor,
  Person,
  RuleActions,
  RuleCondition,
  RuleField,
  RuleOp,
  Transaction,
  TxnKind,
} from '../../_shared/core/types.ts';
import {
  applyRulesToCandidate,
  buildDedupeKey,
  dateToOccurredAt,
  findExistingDuplicate,
  fmtMoney,
  fold,
  loadUserDataset,
  matchesRule,
  optDate,
  readMoneyInput,
  resolveAccount,
  resolveCategory,
  resolveGroup,
  resolveMode,
  resolvePerson,
  requireAccountCurrency,
} from './shared.ts';

const VALID_KINDS: readonly TxnKind[] = ['expense', 'income', 'transfer', 'adjustment'];
const VALID_RULE_FIELDS: readonly RuleField[] = [
  'payee',
  'note',
  'amount',
  'account',
  'mode',
  'source',
  'kind',
  'category',
];
const VALID_RULE_OPS: readonly RuleOp[] = [
  'contains',
  'equals',
  'starts_with',
  'ends_with',
  'gt',
  'lt',
  'between',
  'is',
];

function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const tag = fold(item).replace(/^#/, '').trim();
    if (tag) set.add(tag.slice(0, 40));
  }
  return [...set].slice(0, 20);
}

export const writeTools: Tool[] = [
  {
    name: 'add_transactions',
    title: 'Add transactions to inbox',
    annotations: { destructiveHint: false, idempotentHint: true },
    description:
      'Bulk add transactions (e.g. from a bank statement PDF/screenshot, receipt, or expense list). Every added row is tagged with `source: "claude"`, `needs_review: true` (lands in the user’s inbox to review), and a deterministic `dedupe_key` so retries and overlapping statement imports skip duplicates idempotently. Confirm with the user before performing a bulk write.',
    inputSchema: {
      type: 'object',
      required: ['items'],
      properties: {
        dry_run: {
          type: 'boolean',
          description:
            'If true, validate, resolve categories/accounts, and check duplicates without inserting.',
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
                description:
                  'Amount in major currency units (e.g. 450 or "450.50" for ₹450.50).',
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
      const rawItems = list<Record<string, unknown>>(a.items, 'items', 200);
      const dryRun = a.dry_run === true;
      const defaultAccRef = text(a.default_account, 'default_account', { optional: true });
      const defaultModeRef = text(a.default_mode, 'default_mode', { optional: true });

      const ds = await loadUserDataset(ctx);
      if (ds.accounts.length === 0) {
        throw new ToolError(
          'The user has no accounts configured yet. Ask them to complete onboarding first.',
        );
      }

      const fallbackAccount = resolveAccount(
        ds.accounts,
        defaultAccRef,
        ds.profile.settings?.default_account_id ?? null,
      );
      if (!fallbackAccount) {
        throw new ToolError('Could not resolve a default account.');
      }
      const fallbackMode = resolveMode(
        ds.modes,
        defaultModeRef,
        ds.profile.settings?.default_mode_id ?? null,
      );
      const payeeMemByKey = new Map(ds.payees.map((p) => [p.match_key, p]));

      const fingerprintCountsInBatch = new Map<string, number>();
      const preparedRows: Array<{ row: Transaction; date: LocalDate }> = [];
      const skippedDuplicates: Array<{
        index: number;
        date: LocalDate;
        payee: string | null;
        amount: Minor;
        dedupe_key: string;
        existing_id: string;
      }> = [];

      const workingExisting: Transaction[] = [...ds.transactions];

      for (let i = 0; i < rawItems.length; i++) {
        const item = rawItems[i];
        if (!item || typeof item !== 'object') {
          throw new ToolError(`items[${i}] must be an object.`);
        }

        const kindRaw = (text(item.kind, `items[${i}].kind`, { optional: true }) ??
          'expense') as TxnKind;
        if (!VALID_KINDS.includes(kindRaw)) {
          throw new ToolError(
            `items[${i}].kind must be one of: ${VALID_KINDS.join(', ')}.`,
          );
        }

        const amount = readMoneyInput(item, 'amount', 'amount_minor', {
          required: true,
          allowZero: false,
          allowNegative: kindRaw === 'adjustment',
          currency: ds.currency,
          label: `items[${i}].amount`,
        })!;

        const txDate = optDate(item.date, `items[${i}].date`) ?? ds.today;
        const payeeRaw = text(item.payee, `items[${i}].payee`, { max: 160, optional: true });
        const noteRaw = text(item.note, `items[${i}].note`, { max: 1000, optional: true });
        const explicitDedupe = text(item.dedupe_key, `items[${i}].dedupe_key`, {
          max: 200,
          optional: true,
        });

        const accRef = text(item.account, `items[${i}].account`, { optional: true });
        const account = accRef ? resolveAccount(ds.accounts, accRef) : fallbackAccount;
        if (!account) {
          throw new ToolError(`items[${i}]: could not resolve account.`);
        }
        requireAccountCurrency(account, ds.currency, `items[${i}].account`);

        let toAccountId: string | null = null;
        if (kindRaw === 'transfer') {
          const toAccRef = text(item.to_account, `items[${i}].to_account`, { optional: true });
          if (!toAccRef) {
            throw new ToolError(`items[${i}]: to_account is required when kind is "transfer".`);
          }
          const toAcc = resolveAccount(ds.accounts, toAccRef);
          if (!toAcc) {
            throw new ToolError(`items[${i}]: to_account "${toAccRef}" not found.`);
          }
          requireAccountCurrency(toAcc, ds.currency, `items[${i}].to_account`);
          if (toAcc.id === account.id) {
            throw new ToolError(
              `items[${i}]: transfer source and destination accounts must differ.`,
            );
          }
          toAccountId = toAcc.id;
        }

        const modeRef = text(item.mode, `items[${i}].mode`, { optional: true });
        const mode = modeRef ? resolveMode(ds.modes, modeRef) : fallbackMode;

        const catRef = text(item.category, `items[${i}].category`, { optional: true });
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

        const ruled = applyRulesToCandidate(ds.rules, {
          kind: kindRaw,
          amount,
          payee: payeeRaw,
          note: noteRaw,
          source: 'claude',
          category_id: categoryId,
          mode_id: mode?.id ?? null,
          account_id: account.id,
          tags: cleanTags(item.tags),
          exclude_from_budget: item.exclude_from_budget === true,
          needs_review: true,
        }).result;

        const finalPayee = ruled.payee ?? null;
        const finalPk = payeeKey(finalPayee ?? '');
        let payeeId: string | null = null;
        if (finalPk) {
          const mem = payeeMemByKey.get(finalPk);
          if (mem) {
            payeeId = mem.id;
            if (!ruled.category_id && mem.category_id && (kindRaw === 'expense' || kindRaw === 'income')) {
              ruled.category_id = mem.category_id;
            }
          }
        }

        const accountId = ruled.account_id ?? account.id;
        const dedupeInput = {
          accountId,
          explicitKey: explicitDedupe,
          date: txDate,
          kind: kindRaw,
          amount,
          payee: finalPayee,
          note: noteRaw,
        };
        const baseDedupeKey = buildDedupeKey(dedupeInput);
        const occ = (fingerprintCountsInBatch.get(baseDedupeKey) ?? 0) + 1;
        fingerprintCountsInBatch.set(baseDedupeKey, occ);
        const dedupeKey = buildDedupeKey({ ...dedupeInput, occurrence: occ });

        const dup = findExistingDuplicate(workingExisting, ds.timeZone, {
          dedupe_key: dedupeKey,
          date: txDate,
          kind: kindRaw,
          amount,
          account_id: accountId,
          payee: finalPayee,
          note: noteRaw,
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

        const nowIso = new Date().toISOString();
        const occurredAt = dateToOccurredAt(txDate, ds.timeZone);
        const row: Transaction = {
          id: uuid(),
          user_id: ctx.userId,
          kind: kindRaw,
          amount,
          currency: account.currency || ds.currency,
          fx_rate: 1,
          amount_base: amount,
          account_id: accountId,
          to_account_id: toAccountId,
          to_amount: null,
          category_id: kindRaw === 'transfer' ? null : (ruled.category_id ?? null),
          payee_id: payeeId,
          payee: finalPayee,
          mode_id: ruled.mode_id ?? null,
          occurred_at: occurredAt,
          note: noteRaw,
          tags: ruled.tags ?? [],
          status: 'cleared',
          needs_review: true, // Always lands in the user's inbox for approval
          source: 'claude',
          recurring_id: null,
          goal_id: null,
          group_id: null,
          paid_by_person_id: null,
          my_share: null,
          exclude_from_budget: ruled.exclude_from_budget ?? false,
          dedupe_key: dedupeKey,
          meta: {},
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null,
        };

        preparedRows.push({ row, date: txDate });
        workingExisting.push(row);
      }

      let insertedRows: Transaction[] = [];
      if (!dryRun && preparedRows.length > 0) {
        const { data, error } = await ctx.admin
          .from('transactions')
          .insert(preparedRows.map((p) => p.row))
          .select('*');
        if (error) throw new Error(`transactions insert: ${error.message}`);
        insertedRows = (data ?? []) as Transaction[];
      } else {
        insertedRows = preparedRows.map((p) => p.row);
      }

      let totalExpense = 0;
      let totalIncome = 0;
      for (const r of insertedRows) {
        if (r.kind === 'expense') totalExpense += r.amount_base;
        else if (r.kind === 'income') totalIncome += r.amount_base;
      }

      const catById = new Map(ds.categories.map((c) => [c.id, c]));
      const accById = new Map(ds.accounts.map((ac) => [ac.id, ac]));

      return {
        dry_run: dryRun,
        currency: ds.currency,
        added_count: insertedRows.length,
        skipped_duplicate_count: skippedDuplicates.length,
        total_expense: totalExpense,
        total_expense_formatted: fmtMoney(totalExpense, ds.currency),
        total_income: totalIncome,
        total_income_formatted: fmtMoney(totalIncome, ds.currency),
        inbox_notice:
          'All added transactions have needs_review=true and source="claude" so the user can review and approve them in their Inbox.',
        transactions: insertedRows.map((t) => ({
          id: t.id,
          date: localDateOf(t.occurred_at, ds.timeZone),
          occurred_at: t.occurred_at,
          kind: t.kind,
          amount: t.amount,
          amount_formatted: fmtMoney(t.amount, t.currency),
          payee: t.payee,
          note: t.note,
          category_id: t.category_id,
          category_name: t.category_id ? (catById.get(t.category_id)?.name ?? null) : null,
          account_id: t.account_id,
          account_name: t.account_id ? (accById.get(t.account_id)?.name ?? null) : null,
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
    title: 'Update transactions',
    annotations: { destructiveHint: false, idempotentHint: true },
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
          description:
            'Per-transaction updates when different transactions need different categories/payees/notes.',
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
        category?: string | null;
        payee?: string | null;
        note?: string | null;
        add_tags?: unknown;
        tags?: unknown;
        account?: string | null;
        mode?: string | null;
        date?: LocalDate | null;
        needs_review?: boolean;
        exclude_from_budget?: boolean;
      }

      const specs: PatchSpec[] = [];

      if (Array.isArray(a.ids) && a.ids.length > 0) {
        const sharedIds = list<string>(a.ids, 'ids', 200);
        for (const rawId of sharedIds) {
          if (typeof rawId !== 'string' || !rawId.trim()) {
            throw new ToolError('Each entry in ids must be a non-empty transaction ID string.');
          }
          specs.push({
            id: rawId.trim(),
            category: text(a.category, 'category', { optional: true }),
            payee: text(a.payee, 'payee', { max: 160, optional: true }),
            note: text(a.note, 'note', { max: 1000, optional: true }),
            add_tags: a.add_tags,
            tags: a.tags,
            account: text(a.account, 'account', { optional: true }),
            mode: text(a.mode, 'mode', { optional: true }),
            needs_review: typeof a.needs_review === 'boolean' ? a.needs_review : undefined,
            exclude_from_budget:
              typeof a.exclude_from_budget === 'boolean' ? a.exclude_from_budget : undefined,
          });
        }
      }

      if (Array.isArray(a.updates) && a.updates.length > 0) {
        const perItemUpdates = list<Record<string, unknown>>(a.updates, 'updates', 200);
        for (let i = 0; i < perItemUpdates.length; i++) {
          const u = perItemUpdates[i];
          const id = text(u.id, `updates[${i}].id`)!;
          specs.push({
            id,
            category: text(u.category, `updates[${i}].category`, { optional: true }),
            payee: text(u.payee, `updates[${i}].payee`, { max: 160, optional: true }),
            note: text(u.note, `updates[${i}].note`, { max: 1000, optional: true }),
            add_tags: u.add_tags,
            tags: u.tags,
            account: text(u.account, `updates[${i}].account`, { optional: true }),
            mode: text(u.mode, `updates[${i}].mode`, { optional: true }),
            date: optDate(u.date, `updates[${i}].date`),
            needs_review: typeof u.needs_review === 'boolean' ? u.needs_review : undefined,
            exclude_from_budget:
              typeof u.exclude_from_budget === 'boolean' ? u.exclude_from_budget : undefined,
          });
        }
      }

      if (specs.length === 0) {
        throw new ToolError(
          'Provide either `ids` with fields to update, or `updates` with per-transaction patches.',
        );
      }

      const updated: Array<{
        id: string;
        payee: string | null;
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

        if (spec.category !== undefined && spec.category !== null) {
          const preferred = existing.kind === 'income' ? 'income' : 'expense';
          const cat = resolveCategory(ds.categories, spec.category, preferred);
          if (!cat) {
            throw new ToolError(`Category "${spec.category}" not found.`);
          }
          patch.category_id = cat.id;
        }

        if (spec.payee !== undefined && spec.payee !== null) {
          patch.payee = spec.payee;
        }

        if (spec.note !== undefined && spec.note !== null) {
          patch.note = spec.note;
        }

        if (spec.account !== undefined && spec.account !== null) {
          const acc = resolveAccount(ds.accounts, spec.account);
          if (!acc) throw new ToolError(`Account "${spec.account}" not found.`);
          if (acc.currency !== existing.currency) {
            throw new ToolError(
              `Transaction "${existing.id}" uses ${existing.currency}; choose an account in ${existing.currency} to preserve its recorded FX value.`,
            );
          }
          patch.account_id = acc.id;
        }

        if (spec.mode !== undefined && spec.mode !== null) {
          const m = resolveMode(ds.modes, spec.mode);
          if (!m) throw new ToolError(`Payment mode "${spec.mode}" not found.`);
          patch.mode_id = m.id;
        }

        if (spec.date !== undefined && spec.date !== null) {
          patch.occurred_at = dateToOccurredAt(spec.date, ds.timeZone);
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
    title: 'Create auto-categorisation rule',
    annotations: { destructiveHint: false },
    description:
      'Create an auto-categorisation rule so future transactions (and optionally existing uncategorized/inbox transactions) matching the conditions are automatically categorized, renamed, or tagged.',
    inputSchema: {
      type: 'object',
      required: ['name', 'conditions', 'actions'],
      properties: {
        name: {
          type: 'string',
          description:
            'Short descriptive name for the rule (1..60 chars, e.g. "Swiggy & Zomato -> Eating Out").',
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
                enum: ['payee', 'note', 'amount', 'account', 'mode', 'source', 'kind', 'category'],
              },
              op: {
                type: 'string',
                enum: [
                  'contains',
                  'equals',
                  'starts_with',
                  'ends_with',
                  'gt',
                  'lt',
                  'between',
                  'is',
                ],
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
      const name = text(a.name, 'name', { max: 60 })!;
      const match = (text(a.match, 'match', { optional: true }) ?? 'all') as 'all' | 'any';
      if (match !== 'all' && match !== 'any') {
        throw new ToolError('match must be "all" or "any".');
      }
      const priority = int(a.priority, 'priority', { min: 1, max: 10000, fallback: 100 });
      const rawConds = list<Record<string, unknown>>(a.conditions, 'conditions', 10);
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
        const field = text(c.field, `conditions[${idx}].field`) as RuleField;
        const op = text(c.op, `conditions[${idx}].op`) as RuleOp;
        if (!VALID_RULE_FIELDS.includes(field)) {
          throw new ToolError(
            `conditions[${idx}].field must be one of: ${VALID_RULE_FIELDS.join(', ')}.`,
          );
        }
        if (!VALID_RULE_OPS.includes(op)) {
          throw new ToolError(
            `conditions[${idx}].op must be one of: ${VALID_RULE_OPS.join(', ')}.`,
          );
        }

        const rawVal = c.value;
        if (field === 'amount') {
          if (op === 'between') {
            if (!Array.isArray(rawVal) || rawVal.length !== 2) {
              throw new ToolError(
                `conditions[${idx}].value for "between" must be a [min, max] array.`,
              );
            }
            const lo = readMoneyInput({ v: rawVal[0] }, 'v', 'v_minor', {
              required: true,
              allowZero: true,
              currency: ds.currency,
            })!;
            const hi = readMoneyInput({ v: rawVal[1] }, 'v', 'v_minor', {
              required: true,
              allowZero: true,
              currency: ds.currency,
            })!;
            return { field, op, value: [lo, hi] as [Minor, Minor] };
          }
          const amt = readMoneyInput({ v: rawVal }, 'v', 'v_minor', {
            required: true,
            allowZero: true,
            currency: ds.currency,
          })!;
          return { field, op, value: amt };
        }

        if (typeof rawVal !== 'string' || !rawVal.trim()) {
          throw new ToolError(`conditions[${idx}].value must be a non-empty string.`);
        }
        return { field, op, value: rawVal.trim() };
      });

      const actions: RuleActions = {};
      const catRef =
        text(actObj.category, 'actions.category', { optional: true }) ??
        text(actObj.category_id, 'actions.category_id', { optional: true });
      if (catRef) {
        const cat = resolveCategory(ds.categories, catRef);
        if (!cat) {
          throw new ToolError(`Action category "${catRef}" not found.`);
        }
        actions.category_id = cat.id;
      }
      const payeeAction = text(actObj.payee, 'actions.payee', { max: 160, optional: true });
      if (payeeAction) actions.payee = payeeAction;

      if (actObj.tags_add !== undefined) {
        actions.tags_add = cleanTags(actObj.tags_add);
      }
      const modeRef = text(actObj.mode, 'actions.mode', { optional: true });
      if (modeRef) {
        const m = resolveMode(ds.modes, modeRef);
        if (!m) throw new ToolError(`Action payment mode "${modeRef}" not found.`);
        actions.mode_id = m.id;
      }
      const accRef = text(actObj.account, 'actions.account', { optional: true });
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
        throw new ToolError(
          'actions must set at least one field (category, payee, tags_add, mode, account, exclude_from_budget, or mark_reviewed).',
        );
      }

      const nowIso = new Date().toISOString();
      const ruleId = uuid();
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
            source: t.source,
            account_id: t.account_id,
            mode_id: t.mode_id,
            category_id: t.category_id,
          }),
      );

      let appliedCount = 0;
      if (a.apply_to_existing === true && matchingExisting.length > 0) {
        for (const tx of matchingExisting) {
          if (!tx.needs_review && tx.category_id !== null) continue;
          const patch: Record<string, unknown> = { updated_at: nowIso };
          if (actions.category_id && !tx.category_id) patch.category_id = actions.category_id;
          if (actions.payee) patch.payee = actions.payee;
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
    title: 'Add split expense',
    annotations: { destructiveHint: false, idempotentHint: true },
    description:
      'Create a split expense across people (e.g. from a restaurant bill photo or trip receipt). Uses `_shared/core/splits.ts` (`draftShares`, `myShareOf`, `shareRows`, `splitMeta`) for exact paise-accurate allocation. Lands in the user’s review inbox (`needs_review: true`, `source: "claude"`).',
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
          description:
            'Whether the user ("me") is also included in the split (default true unless "me" is already listed in participants).',
        },
        participants: {
          type: 'array',
          description:
            'People in the split (names or IDs, with optional exact amount, percent, or share weight).',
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
          description:
            'Line items when method is "items" (bill itemisation; tax/tip is distributed proportionally).',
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
        currency: ds.currency,
        label: 'amount',
      })!;

      const method = (text(a.method, 'method', { optional: true }) ?? 'equal') as SplitMethod;
      if (!SPLIT_METHODS.includes(method)) {
        throw new ToolError(`method must be one of: ${SPLIT_METHODS.join(', ')}.`);
      }

      const rawParticipants = list<Record<string, unknown>>(a.participants, 'participants', 30);
      const txDate = optDate(a.date, 'date') ?? ds.today;
      const payeeRaw = text(a.payee, 'payee', { max: 160, optional: true }) ?? 'Split expense';
      const noteRaw = text(a.note, 'note', { max: 1000, optional: true });

      const account = resolveAccount(
        ds.accounts,
        text(a.account, 'account', { optional: true }),
        ds.profile.settings?.default_account_id ?? null,
      );
      if (!account) {
        throw new ToolError('No account available to record the split expense.');
      }
      requireAccountCurrency(account, ds.currency, 'account');

      const mode = resolveMode(
        ds.modes,
        text(a.mode, 'mode', { optional: true }),
        ds.profile.settings?.default_mode_id ?? null,
      );
      const catRef = text(a.category, 'category', { optional: true });
      const category = catRef ? resolveCategory(ds.categories, catRef, 'expense') : null;
      if (catRef && !category) {
        throw new ToolError(`Category "${catRef}" not found.`);
      }

      const groupRef = text(a.group, 'group', { optional: true });
      const group = groupRef ? resolveGroup(ds.groups, groupRef) : null;
      if (groupRef && !group) {
        throw new ToolError(`Group "${groupRef}" not found.`);
      }

      const peoplePool: Person[] = [...ds.people];
      const ensurePerson = async (ref: string): Promise<string> => {
        const clean = ref.trim();
        if (fold(clean) === 'me' || fold(clean) === 'self' || fold(clean) === 'i') {
          return ME;
        }
        const found = resolvePerson(peoplePool, clean);
        if (found) return found.id;

        const nowIso = new Date().toISOString();
        const newPerson: Person = {
          id: uuid(),
          user_id: ctx.userId,
          name: clean.replace(/^@/, '').slice(0, 80),
          upi_id: null,
          phone: null,
          color: 'blue',
          emoji: null,
          note: null,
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

      const paidByRef = text(a.paid_by, 'paid_by', { optional: true }) ?? ME;
      const paidByKey = await ensurePerson(paidByRef);
      const paidByPersonId = paidByKey === ME ? null : paidByKey;

      const participantEntries: Array<{
        key: string;
        exact?: Minor;
        percent?: number;
        shares?: number;
      }> = [];

      for (let i = 0; i < rawParticipants.length; i++) {
        const pObj = rawParticipants[i];
        const pRef = text(pObj.person, `participants[${i}].person`)!;
        const key = await ensurePerson(pRef);
        const exact = readMoneyInput(pObj, 'amount', 'amount_minor', {
          required: false,
          allowZero: true,
          currency: ds.currency,
          label: `participants[${i}].amount`,
        });
        const percent = typeof pObj.percent === 'number' ? pObj.percent : undefined;
        const shares = typeof pObj.shares === 'number' ? pObj.shares : undefined;
        participantEntries.push({ key, exact, percent, shares });
      }

      const includeMe = a.include_me !== false;
      if (includeMe && !participantEntries.some((p) => p.key === ME)) {
        participantEntries.unshift({ key: ME, shares: 1 });
      }

      const peopleKeys = [...new Set(participantEntries.map((p) => p.key))];
      if (!peopleKeys.some((k) => k !== ME)) {
        throw new ToolError('A split expense must include at least one person other than "me".');
      }

      const values: Record<string, number> = {};
      const splitItems: SplitItem[] = [];

      if (method === 'exact') {
        for (const p of participantEntries) {
          if (p.exact === undefined) {
            throw new ToolError(
              `Participant "${p.key}" is missing an exact amount for method="exact".`,
            );
          }
          values[p.key] = p.exact;
        }
      } else if (method === 'percent') {
        for (const p of participantEntries) {
          if (p.percent === undefined) {
            throw new ToolError(
              `Participant "${p.key}" is missing a percent value for method="percent".`,
            );
          }
          // `splits.ts` stores percentages in hundredths of a percent (100% = 10000)
          values[p.key] = Math.round(p.percent * 100);
        }
      } else if (method === 'shares') {
        for (const p of participantEntries) {
          values[p.key] = p.shares ?? 1;
        }
      } else if (method === 'items') {
        const rawItems = list<Record<string, unknown>>(a.items, 'items', 100);
        for (let i = 0; i < rawItems.length; i++) {
          const it = rawItems[i];
          const label = text(it.label, `items[${i}].label`, { max: 120 })!;
          const itemAmt = readMoneyInput(it, 'amount', 'amount_minor', {
            required: true,
            allowZero: false,
            currency: ds.currency,
            label: `items[${i}].amount`,
          })!;
          const betweenRefs = list<string>(it.between, `items[${i}].between`, 30);
          const betweenKeys: string[] = [];
          for (const br of betweenRefs) {
            betweenKeys.push(await ensurePerson(String(br)));
          }
          splitItems.push({
            id: uuid(),
            name: label,
            amount: itemAmt,
            people: betweenKeys,
          });
        }
      }

      const draft: SplitDraft = {
        method,
        people: peopleKeys,
        paidBy: paidByKey,
        group_id: group?.id ?? null,
        values,
        items: splitItems,
      };

      const computed = draftShares(draft, total);
      if (computed.problem) {
        throw new ToolError(
          `Invalid split (${computed.problem}): check that participant amounts/percents/items match the total ${fmtMoney(total, ds.currency)}.`,
        );
      }

      const myShare = myShareOf(draft, total);
      const rowsForShares = shareRows(draft, total);
      const dedupeKey = buildDedupeKey({
        accountId: account.id,
        explicitKey: text(a.dedupe_key, 'dedupe_key', { optional: true }),
        date: txDate,
        kind: 'expense',
        amount: total,
        payee: payeeRaw,
        note: noteRaw,
      });

      const existingDup = findExistingDuplicate(ds.transactions, ds.timeZone, {
        dedupe_key: dedupeKey,
        date: txDate,
        kind: 'expense',
        amount: total,
        account_id: paidByPersonId ? null : account.id,
        payee: payeeRaw,
        note: noteRaw,
      });

      const personById = new Map(peoplePool.map((p) => [p.id, p]));

      if (existingDup) {
        return {
          deduplicated: true,
          transaction_id: existingDup.id,
          total,
          total_formatted: fmtMoney(total, ds.currency),
          my_share: existingDup.my_share ?? myShare,
          my_share_formatted: fmtMoney(existingDup.my_share ?? myShare, ds.currency),
          allocations: computed.entries.map((al) => ({
            person_id: al.who === ME ? null : al.who,
            name: al.who === ME ? 'You' : (personById.get(al.who)?.name ?? al.who),
            amount: al.amount,
            amount_formatted: fmtMoney(al.amount, ds.currency),
          })),
        };
      }

      const txId = uuid();
      const nowIso = new Date().toISOString();
      const occurredAt = dateToOccurredAt(txDate, ds.timeZone);
      const txRow: Transaction = {
        id: txId,
        user_id: ctx.userId,
        kind: 'expense',
        amount: total,
        currency: account.currency || ds.currency,
        fx_rate: 1,
        amount_base: total,
        account_id: paidByPersonId ? null : account.id,
        to_account_id: null,
        to_amount: null,
        category_id: category?.id ?? null,
        payee_id: null,
        payee: payeeRaw,
        mode_id: mode?.id ?? null,
        occurred_at: occurredAt,
        note: noteRaw,
        tags: cleanTags(a.tags),
        status: 'cleared',
        needs_review: true,
        source: 'claude',
        recurring_id: null,
        goal_id: null,
        group_id: group?.id ?? null,
        paid_by_person_id: paidByPersonId,
        my_share: myShare,
        exclude_from_budget: false,
        dedupe_key: dedupeKey,
        meta: { split: splitMeta(draft) },
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
      };

      const { error: txErr } = await ctx.admin.from('transactions').insert(txRow);
      if (txErr) throw new Error(`transactions insert: ${txErr.message}`);

      const dbShares = rowsForShares.map((s) => ({
        id: uuid(),
        user_id: ctx.userId,
        transaction_id: txId,
        person_id: s.person_id,
        amount: s.amount,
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
        paid_by: paidByKey === ME ? 'me' : (personById.get(paidByKey)?.name ?? paidByKey),
        total,
        total_formatted: fmtMoney(total, ds.currency),
        my_share: myShare,
        my_share_formatted: fmtMoney(myShare, ds.currency),
        needs_review: true,
        source: 'claude',
        allocations: computed.entries.map((al) => ({
          person_id: al.who === ME ? null : al.who,
          name: al.who === ME ? 'You' : (personById.get(al.who)?.name ?? al.who),
          amount: al.amount,
          amount_formatted: fmtMoney(al.amount, ds.currency),
        })),
      };
    },
  },
];
