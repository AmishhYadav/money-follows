// Local-first store. Every change applies here instantly, is queued in the outbox, and is
// pushed to Supabase by the sync engine (sync.ts).
//
// Deletes are soft: `remove()` stamps `deleted_at` on the row and on its children (one
// timestamp for the whole set), so Undo and "Recently deleted" can bring the set back with
// `restore()`. The server purges tombstones after 30 days; `purge()` deletes for good now.
// Screens read live rows through `useLive()` / `alive()`.

import { create } from 'zustand';
import type {
  Account,
  Attachment,
  Budget,
  BudgetOverride,
  Category,
  Goal,
  GoalMove,
  Group,
  GroupMember,
  Insight,
  Loan,
  NetWorthSnapshot,
  Payee,
  PaymentMode,
  Person,
  Profile,
  Recurring,
  Rule,
  Settlement,
  Share,
  ShareLink,
  Template,
  Transaction,
  TransactionLine,
} from '@core/types.ts';

export interface TableRow {
  accounts: Account;
  payment_modes: PaymentMode;
  categories: Category;
  people: Person;
  groups: Group;
  group_members: GroupMember;
  payees: Payee;
  goals: Goal;
  loans: Loan;
  recurrings: Recurring;
  transactions: Transaction;
  transaction_lines: TransactionLine;
  shares: Share;
  settlements: Settlement;
  budgets: Budget;
  budget_overrides: BudgetOverride;
  goal_moves: GoalMove;
  rules: Rule;
  templates: Template;
  attachments: Attachment;
  insights: Insight;
  share_links: ShareLink;
  net_worth_snapshots: NetWorthSnapshot;
}
export type TableName = keyof TableRow;
export type Rows = { [K in TableName]: Record<string, TableRow[K]> };

/** Parents before children: the pull order, and the order `putAll` sends a batch in (foreign keys). */
export const TABLES: TableName[] = [
  'payment_modes',
  'accounts',
  'categories',
  'people',
  'groups',
  'group_members',
  'payees',
  'goals',
  'loans',
  'recurrings',
  'transactions',
  'transaction_lines',
  'shares',
  'settlements',
  'budgets',
  'budget_overrides',
  'goal_moves',
  'rules',
  'templates',
  'attachments',
  'insights',
  'share_links',
  'net_worth_snapshots',
];

/** Written only by the server; the app never queues changes for these. */
export const READ_ONLY: ReadonlySet<TableName> = new Set(['net_worth_snapshots']);

export type Op =
  | { id: string; kind: 'upsert'; table: TableName; rowId: string; row: Record<string, unknown> }
  | { id: string; kind: 'patch'; table: TableName | 'profiles'; rowId: string; patch: Record<string, unknown> }
  | { id: string; kind: 'delete'; table: TableName; rowId: string };

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error';

export interface DBState {
  userId: string | null;
  hydrated: boolean;
  synced: boolean;
  profile: Profile | null;
  rows: Rows;
  outbox: Op[];
  status: SyncStatus;
}

export const emptyRows = (): Rows => Object.fromEntries(TABLES.map((t) => [t, {}])) as unknown as Rows;

export const useDB = create<DBState>(() => ({
  userId: null,
  hydrated: false,
  synced: false,
  profile: null,
  rows: emptyRows(),
  outbox: [],
  status: 'idle',
}));

let opSeq = 0;
const opId = () => `${Date.now().toString(36)}-${(opSeq++).toString(36)}`;
const now = () => new Date().toISOString();

/** A new row id (UUID v4, generated on the device so rows exist before they sync). */
export const newId = (): string => crypto.randomUUID();

/** The columns every new row starts with. */
export function rowBase(): { id: string; user_id: string; deleted_at: null } {
  const userId = useDB.getState().userId;
  if (!userId) throw new Error('Not signed in');
  return { id: newId(), user_id: userId, deleted_at: null };
}

export const alive = <T extends { deleted_at?: string | null }>(row: T | undefined | null): row is T => !!row && !row.deleted_at;

type Listener = () => void;
const outboxListeners = new Set<Listener>();
export function onOutbox(fn: Listener) {
  outboxListeners.add(fn);
  return () => outboxListeners.delete(fn);
}
function notify() {
  for (const fn of outboxListeners) fn();
}

/** Children soft-deleted (and restored) with their parent. The database cascades purges the same way. */
export const CASCADE: Partial<Record<TableName, Array<{ table: TableName; key: string }>>> = {
  transactions: [
    { table: 'transaction_lines', key: 'transaction_id' },
    { table: 'shares', key: 'transaction_id' },
    { table: 'attachments', key: 'transaction_id' },
    // A contribution made by a transaction lives and dies with it; left behind it would count as manual.
    { table: 'goal_moves', key: 'transaction_id' },
  ],
  categories: [
    { table: 'categories', key: 'parent_id' },
    { table: 'budgets', key: 'category_id' },
  ],
  people: [{ table: 'group_members', key: 'person_id' }],
  groups: [{ table: 'group_members', key: 'group_id' }],
  goals: [{ table: 'goal_moves', key: 'goal_id' }],
  budgets: [{ table: 'budget_overrides', key: 'budget_id' }],
};

type AnyRow = Record<string, unknown> & { id: string; deleted_at?: string | null };

/** Every live row in the set rooted at (table, id): the row itself and its cascaded children. */
function collectSet(
  rows: Rows,
  table: TableName,
  id: string,
  match: (r: AnyRow) => boolean,
  out: Array<[TableName, string]>,
  visited: Set<string> = new Set(),
) {
  const key = `${table}:${id}`;
  if (visited.has(key)) return;
  visited.add(key);
  out.push([table, id]);
  for (const rule of CASCADE[table] ?? []) {
    const children = rows[rule.table] as unknown as Record<string, AnyRow>;
    for (const child of Object.values(children)) {
      if (child[rule.key] === id && match(child)) collectSet(rows, rule.table, child.id, match, out, visited);
    }
  }
}

function cloneRows(rows: Rows, tables: Iterable<TableName>): Rows {
  const next = { ...rows };
  for (const t of new Set(tables)) (next as Record<string, unknown>)[t] = { ...rows[t] };
  return next;
}

/** The op sync.ts is sending right now. It leaves the outbox once sent, so nothing may merge into it. */
let sendingId: string | null = null;
export function markSending(id: string | null) {
  sendingId = id;
}

function enqueue(op: Op) {
  useDB.setState((s) => {
    const outbox = [...s.outbox];
    const last = outbox.length ? outbox[outbox.length - 1] : undefined;
    // Coalesce rapid edits to the same row (typing, toggling), unless that op is already on its way.
    if (last && last.id !== sendingId && last.rowId === op.rowId && last.table === op.table) {
      if (op.kind === 'patch' && last.kind === 'patch') {
        outbox[outbox.length - 1] = { ...last, patch: { ...last.patch, ...op.patch } };
        return { outbox };
      }
      if (op.kind === 'patch' && last.kind === 'upsert') {
        outbox[outbox.length - 1] = { ...last, row: { ...last.row, ...op.patch } };
        return { outbox };
      }
      if (op.kind === 'upsert' && (last.kind === 'upsert' || last.kind === 'patch')) {
        outbox[outbox.length - 1] = op;
        return { outbox };
      }
    }
    outbox.push(op);
    return { outbox };
  });
  notify();
}

function assertWritable(table: TableName) {
  if (READ_ONLY.has(table)) throw new Error(`${table} is written by the server only`);
}

// ─── public mutations ───────────────────────────────────────────────────────

export function put<K extends TableName>(table: K, row: TableRow[K]) {
  assertWritable(table);
  const stamped = { ...row, updated_at: now() } as TableRow[K];
  useDB.setState((s) => {
    const rows = cloneRows(s.rows, [table]);
    (rows[table] as Record<string, TableRow[K]>)[row.id] = stamped;
    return { rows };
  });
  enqueue({ id: opId(), kind: 'upsert', table, rowId: row.id, row: stamped as unknown as Record<string, unknown> });
}

/** Several rows, possibly across tables, in one store update (one render). */
export function putAll(entries: Array<{ [K in TableName]: [K, TableRow[K]] }[TableName]>) {
  if (!entries.length) return;
  const stamp = now();
  useDB.setState((s) => {
    const rows = cloneRows(s.rows, entries.map(([t]) => t));
    for (const [t, row] of entries) {
      assertWritable(t);
      (rows[t] as Record<string, unknown>)[row.id] = { ...row, updated_at: stamp };
    }
    return { rows };
  });
  // Send parents before children (a transaction before the shares that reference it, a new
  // recurring rule before the transaction that links to it), or the server rejects the child's
  // foreign key and sync drops it. Stable, so rows of one table keep the caller's order.
  const ordered = [...entries].sort(([a], [b]) => TABLES.indexOf(a) - TABLES.indexOf(b));
  for (const [t, row] of ordered) {
    enqueue({
      id: opId(),
      kind: 'upsert',
      table: t,
      rowId: row.id,
      row: { ...row, updated_at: stamp } as Record<string, unknown>,
    });
  }
}

export function putMany<K extends TableName>(table: K, list: TableRow[K][]) {
  putAll(list.map((row) => [table, row] as [K, TableRow[K]]) as Parameters<typeof putAll>[0]);
}

export function patch<K extends TableName>(table: K, id: string, changes: Partial<TableRow[K]>) {
  assertWritable(table);
  const current = useDB.getState().rows[table][id];
  if (!current) return;
  useDB.setState((s) => {
    const rows = cloneRows(s.rows, [table]);
    (rows[table] as Record<string, TableRow[K]>)[id] = { ...current, ...changes, updated_at: now() };
    return { rows };
  });
  enqueue({ id: opId(), kind: 'patch', table, rowId: id, patch: { ...changes } as Record<string, unknown> });
}

/**
 * Soft-delete a row and its live children with one shared timestamp. Returns the timestamp
 * (pass it to `restore` for Undo), or null when the row isn't there or is already deleted.
 */
export function remove(table: TableName, id: string): string | null {
  assertWritable(table);
  const state = useDB.getState();
  const row = state.rows[table][id] as unknown as AnyRow | undefined;
  if (!row || row.deleted_at) return null;
  const stamp = now();
  const set: Array<[TableName, string]> = [];
  collectSet(state.rows, table, id, (r) => !r.deleted_at, set);
  useDB.setState((s) => {
    const rows = cloneRows(s.rows, set.map(([t]) => t));
    for (const [t, rid] of set) {
      const r = (rows[t] as unknown as Record<string, AnyRow>)[rid];
      (rows[t] as unknown as Record<string, AnyRow>)[rid] = { ...r, deleted_at: stamp, updated_at: stamp };
    }
    return { rows };
  });
  for (const [t, rid] of set) enqueue({ id: opId(), kind: 'patch', table: t, rowId: rid, patch: { deleted_at: stamp, updated_at: stamp } });
  return stamp;
}

/** Bring back a soft-deleted row and the children that were deleted with it. */
export function restore(table: TableName, id: string) {
  assertWritable(table);
  const state = useDB.getState();
  const row = state.rows[table][id] as unknown as AnyRow | undefined;
  if (!row || !row.deleted_at) return;
  const stamp = row.deleted_at;
  const set: Array<[TableName, string]> = [];
  collectSet(state.rows, table, id, (r) => r.deleted_at === stamp, set);
  const at = now();
  useDB.setState((s) => {
    const rows = cloneRows(s.rows, set.map(([t]) => t));
    for (const [t, rid] of set) {
      const r = (rows[t] as unknown as Record<string, AnyRow>)[rid];
      (rows[t] as unknown as Record<string, AnyRow>)[rid] = { ...r, deleted_at: null, updated_at: at };
    }
    return { rows };
  });
  for (const [t, rid] of set) enqueue({ id: opId(), kind: 'patch', table: t, rowId: rid, patch: { deleted_at: null, updated_at: at } });
}

/** Delete for good, now (Recently deleted → Delete). The database cascades to children. */
export function purge(table: TableName, id: string) {
  assertWritable(table);
  const state = useDB.getState();
  if (!state.rows[table][id]) return;
  const set: Array<[TableName, string]> = [];
  collectSet(state.rows, table, id, () => true, set);
  useDB.setState((s) => {
    const rows = cloneRows(s.rows, set.map(([t]) => t));
    for (const [t, rid] of set) delete (rows[t] as Record<string, unknown>)[rid];
    return { rows };
  });
  enqueue({ id: opId(), kind: 'delete', table, rowId: id });
}

export function patchProfile(changes: Partial<Profile>) {
  const profile = useDB.getState().profile;
  if (!profile) return;
  useDB.setState({ profile: { ...profile, ...changes, updated_at: now() } });
  enqueue({ id: opId(), kind: 'patch', table: 'profiles', rowId: profile.id, patch: { ...changes } as Record<string, unknown> });
}

/** Re-apply queued local changes on top of fresh server data so nothing visibly reverts. */
export function applyOutbox(rows: Rows, profile: Profile | null, outbox: Op[]): { rows: Rows; profile: Profile | null } {
  const touched = new Set<TableName>();
  for (const op of outbox) if (op.table !== 'profiles') touched.add(op.table);
  const next = cloneRows(rows, touched);
  let p = profile;
  for (const op of outbox) {
    if (op.table === 'profiles') {
      if (op.kind === 'patch' && p) p = { ...p, ...(op.patch as Partial<Profile>) };
      continue;
    }
    const table = next[op.table] as unknown as Record<string, Record<string, unknown>>;
    if (op.kind === 'upsert') table[op.rowId] = { ...op.row };
    else if (op.kind === 'patch' && table[op.rowId]) table[op.rowId] = { ...table[op.rowId], ...op.patch };
    else if (op.kind === 'delete') {
      const set: Array<[TableName, string]> = [];
      collectSet(next, op.table, op.rowId, () => true, set);
      for (const [t, rid] of set) {
        if (t !== op.table && !touched.has(t)) {
          (next as Record<string, unknown>)[t] = { ...next[t] };
          touched.add(t);
        }
        delete (next[t] as Record<string, unknown>)[rid];
      }
    }
  }
  return { rows: next, profile: p };
}

export function pendingFor(table: TableName | 'profiles', rowId: string): boolean {
  return useDB.getState().outbox.some((op) => op.table === table && op.rowId === rowId);
}
