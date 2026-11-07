// Sync engine.
// - Instant start: each table has its own IndexedDB snapshot; only tables that changed are
//   rewritten (a years-long transactions table isn't re-saved on every tap).
// - Delta pull: each table remembers the newest `updated_at` it has seen and asks only for
//   rows changed since (with an overlap, so a slow commit is never missed). Deletes are
//   soft, so they arrive as ordinary updates. A daily id check drops rows purged elsewhere.
// - Outbox flush with retry/backoff; realtime keeps iPhone, Mac and Claude edits live.

import { delMany, get, getMany, setMany } from 'idb-keyval';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { Profile } from '@core/types.ts';
import { supabase } from './supabase';
import { TABLES, applyOutbox, emptyRows, markSending, onOutbox, pendingFor, useDB, type Op, type Rows, type TableName } from './store';

const SNAPSHOT_VERSION = 1;
const prefix = (userId: string) => `mf:v${SNAPSHOT_VERSION}:${userId}`;
const metaKey = (userId: string) => `${prefix(userId)}:meta`;
const tableKey = (userId: string, t: TableName) => `${prefix(userId)}:t:${t}`;

/** Re-read this much before each cursor, so rows committed late by a slow transaction still arrive. */
const CURSOR_OVERLAP_MS = 5 * 60_000;
const RECONCILE_EVERY_MS = 24 * 3_600_000;
/** Tombstones older than this are dropped locally (the server purges at 30 days). */
const TOMBSTONE_KEEP_MS = 31 * 86_400_000;

interface Meta {
  profile: Profile | null;
  outbox: Op[];
  cursors: Partial<Record<TableName, string>>;
  reconciledAt: number;
  savedAt: number;
}

let channel: RealtimeChannel | null = null;
let stopFns: Array<() => void> = [];
let flushing = false;
let pulling: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 2000;
let lastPull = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let errorListener: ((message: string) => void) | null = null;
let cursors: Partial<Record<TableName, string>> = {};
let reconciledAt = 0;
/** The table records last written to IndexedDB, to find which tables changed. */
const saved = new Map<TableName, unknown>();

export function onSyncError(fn: (message: string) => void) {
  errorListener = fn;
}

// ─── normalisation (server → app shapes) ────────────────────────────────────

function normProfile(p: Profile): Profile {
  if (!p) return p;
  return {
    ...p,
    settings: p.settings && typeof p.settings === 'object' && !Array.isArray(p.settings) ? p.settings : {},
  };
}

/** Postgres numeric/bigint columns can arrive as strings (realtime does this); the app wants numbers. */
const NUMERIC: Partial<Record<TableName, string[]>> = {
  transactions: ['amount', 'amount_base', 'fx_rate', 'to_amount', 'my_share'],
  accounts: ['opening_balance', 'credit_limit'],
  transaction_lines: ['amount'],
  shares: ['amount'],
  settlements: ['amount'],
  budgets: ['amount'],
  budget_overrides: ['amount'],
  goals: ['target', 'starting_amount'],
  goal_moves: ['amount'],
  recurrings: ['amount'],
  loans: ['principal', 'annual_rate', 'emi'],
  templates: ['amount'],
  net_worth_snapshots: ['assets', 'liabilities'],
};

function normRow(table: TableName, row: Record<string, unknown>): Record<string, unknown> {
  const cols = NUMERIC[table];
  if (!cols) return row;
  let out = row;
  for (const c of cols) {
    const v = row[c];
    if (typeof v === 'string') out = { ...out, [c]: Number(v) };
  }
  return out;
}

/** Columns that can be large enough to be left out of a realtime UPDATE payload. */
const LARGE: Partial<Record<TableName, { col: string; type: 'string' | 'array' }>> = {
  insights: { col: 'content', type: 'string' },
};

// ─── persistence ────────────────────────────────────────────────────────────

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

async function saveNow() {
  const { userId, profile, rows, outbox, synced } = useDB.getState();
  if (!userId || (!synced && !outbox.length)) return;
  const changed = TABLES.filter((t) => saved.get(t) !== rows[t]);
  const meta: Meta = { profile, outbox, cursors, reconciledAt, savedAt: Date.now() };
  try {
    await setMany([[metaKey(userId), meta], ...changed.map((t) => [tableKey(userId, t), rows[t]] as [string, unknown])]);
    for (const t of changed) saved.set(t, rows[t]);
  } catch {
    // Storage full or unavailable: the app keeps working from memory and the server.
  }
}

function dropOldTombstones(rows: Rows): Rows {
  const cutoff = Date.now() - TOMBSTONE_KEEP_MS;
  let next = rows;
  for (const t of TABLES) {
    const table = rows[t] as unknown as Record<string, { deleted_at?: string | null }>;
    for (const [id, r] of Object.entries(table)) {
      if (r.deleted_at && Date.parse(r.deleted_at) < cutoff) {
        if (next === rows) next = { ...rows };
        if (next[t] === rows[t]) (next as Record<string, unknown>)[t] = { ...rows[t] };
        delete (next[t] as Record<string, unknown>)[id];
      }
    }
  }
  return next;
}

async function loadSnapshot(userId: string): Promise<boolean> {
  try {
    const meta = (await get(metaKey(userId))) as Meta | undefined;
    if (!meta) return false;
    const values = await getMany(TABLES.map((t) => tableKey(userId, t)));
    const rows = emptyRows();
    TABLES.forEach((t, i) => {
      if (values[i] && typeof values[i] === 'object') (rows as Record<string, unknown>)[t] = values[i];
      saved.set(t, rows[t]);
    });
    cursors = meta.cursors ?? {};
    reconciledAt = meta.reconciledAt ?? 0;
    useDB.setState({ profile: meta.profile, rows: dropOldTombstones(rows), outbox: meta.outbox ?? [], hydrated: true });
    return true;
  } catch {
    return false;
  }
}

// ─── pull ───────────────────────────────────────────────────────────────────

async function fetchSince(table: TableName, since: string | undefined): Promise<Record<string, unknown>[]> {
  const page = 1000;
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += page) {
    let q = supabase.from(table).select('*');
    if (since) q = q.gte('updated_at', since);
    const { data, error } = await q.order('updated_at', { ascending: true }).order('id', { ascending: true }).range(from, from + page - 1);
    if (error) throw error;
    out.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < page) break;
  }
  return out;
}

async function fetchIds(table: TableName): Promise<Set<string>> {
  const page = 5000;
  const ids = new Set<string>();
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase.from(table).select('id').order('id').range(from, from + page - 1);
    if (error) throw error;
    for (const r of (data ?? []) as Array<{ id: string }>) ids.add(r.id);
    if (!data || data.length < page) break;
  }
  return ids;
}

const minus = (iso: string, ms: number) => new Date(Date.parse(iso) - ms).toISOString();

export function pull(): Promise<void> {
  if (!pulling) pulling = doPull().finally(() => (pulling = null));
  return pulling;
}

async function doPull(): Promise<void> {
  const userId = useDB.getState().userId;
  if (!userId) return;
  lastPull = Date.now();
  useDB.setState({ status: 'syncing' });
  try {
    const [profileRes, lists] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).single(),
      Promise.all(TABLES.map((t) => fetchSince(t, cursors[t] ? minus(cursors[t]!, CURSOR_OVERLAP_MS) : undefined))),
    ]);
    if (profileRes.error) throw profileRes.error;

    let purged: Map<TableName, Set<string>> | null = null;
    if (Date.now() - reconciledAt > RECONCILE_EVERY_MS) {
      const idSets = await Promise.all(TABLES.map((t) => fetchIds(t)));
      purged = new Map(TABLES.map((t, i) => [t, idSets[i]]));
    }

    const state = useDB.getState();
    if (state.userId !== userId) return;
    const rows = { ...state.rows };
    const nextCursors = { ...cursors };
    TABLES.forEach((t, i) => {
      const list = lists[i];
      const wasFull = !cursors[t];
      const serverIds = purged?.get(t);
      if (!list.length && !wasFull && !serverIds) return;
      const target = wasFull ? {} : { ...(state.rows[t] as Record<string, unknown>) };
      for (const r of list) {
        target[r.id as string] = normRow(t, r);
        const u = r.updated_at as string | undefined;
        if (u && (!nextCursors[t] || u > nextCursors[t]!)) nextCursors[t] = u;
      }
      if (serverIds) for (const id of Object.keys(target)) if (!serverIds.has(id) && !pendingFor(t, id)) delete target[id];
      (rows as Record<string, unknown>)[t] = target;
    });
    cursors = nextCursors;
    if (purged) reconciledAt = Date.now();

    const merged = applyOutbox(rows, normProfile(profileRes.data as Profile), useDB.getState().outbox);
    useDB.setState({ rows: merged.rows, profile: merged.profile, synced: true, hydrated: true, status: navigator.onLine ? 'idle' : 'offline' });
    scheduleSave();
  } catch (err) {
    console.warn('pull failed', err);
    useDB.setState({ status: navigator.onLine ? 'error' : 'offline' });
    throw err;
  }
}

function pullSoon() {
  if (Date.now() - lastPull < 15_000) return;
  pull().catch(() => {});
}

// ─── outbox flush ───────────────────────────────────────────────────────────

function strip(row: Record<string, unknown>) {
  const { created_at: _c, updated_at: _u, ...rest } = row;
  return rest;
}

type Outcome = 'ok' | 'retry' | 'drop';

async function execute(op: Op): Promise<{ outcome: Outcome; message?: string }> {
  let res: { error: { message: string; code?: string } | null; status: number };
  if (op.kind === 'upsert') res = await supabase.from(op.table).upsert(strip(op.row));
  else if (op.kind === 'patch') res = await supabase.from(op.table).update(op.patch).eq('id', op.rowId);
  else res = await supabase.from(op.table).delete().eq('id', op.rowId);

  if (!res.error) return { outcome: 'ok' };
  if (res.status === 0 || res.status >= 500 || res.status === 401 || res.status === 408 || res.status === 429) {
    if (res.status === 401) await supabase.auth.refreshSession().catch(() => {});
    return { outcome: 'retry', message: res.error.message };
  }
  return { outcome: 'drop', message: res.error.message };
}

export async function flush(): Promise<void> {
  if (flushing) return;
  const { userId } = useDB.getState();
  if (!userId) return;
  if (!navigator.onLine) {
    useDB.setState({ status: 'offline' });
    return;
  }
  flushing = true;
  let dropped = false;
  try {
    while (useDB.getState().outbox.length) {
      const op = useDB.getState().outbox[0];
      let result: { outcome: Outcome; message?: string };
      // While it's on the wire, a new write to the same row queues behind it instead of merging
      // into it (a merged change would be dropped with the op once it's sent).
      markSending(op.id);
      try {
        result = await execute(op);
      } catch (err) {
        result = { outcome: 'retry', message: String(err) };
      } finally {
        markSending(null);
      }
      if (result.outcome === 'retry') {
        useDB.setState({ status: navigator.onLine ? 'error' : 'offline' });
        scheduleRetry();
        return;
      }
      if (result.outcome === 'drop') {
        dropped = true;
        console.warn('change rejected by server', op, result.message);
        errorListener?.("A change couldn't be saved and was undone.");
      }
      useDB.setState((s) => ({ outbox: s.outbox[0]?.id === op.id ? s.outbox.slice(1) : s.outbox.filter((o) => o.id !== op.id) }));
      scheduleSave();
    }
    retryDelay = 2000;
    useDB.setState({ status: 'idle' });
  } finally {
    flushing = false;
  }
  if (dropped) {
    // Re-read everything so the rejected change visibly reverts.
    cursors = {};
    pull().catch(() => {});
  }
}

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    flush().catch(() => {});
  }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 60_000);
}

// ─── realtime ───────────────────────────────────────────────────────────────

function subscribe(userId: string) {
  channel?.unsubscribe();
  const ch = supabase.channel(`mf-${userId}`);
  for (const table of TABLES) {
    const onRow = (p: { new: unknown }) => applyRemote(table, p.new as Record<string, unknown>);
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter: `user_id=eq.${userId}` }, onRow);
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter: `user_id=eq.${userId}` }, onRow);
    // Hard deletes (purges) can't be filtered and carry only the id.
    ch.on('postgres_changes', { event: 'DELETE', schema: 'public', table }, (p) => {
      const id = (p.old as { id?: string }).id;
      if (!id || pendingFor(table, id)) return;
      useDB.setState((s) => {
        if (!s.rows[table][id]) return s;
        const rows = { ...s.rows, [table]: { ...s.rows[table] } };
        delete (rows[table] as Record<string, unknown>)[id];
        return { rows };
      });
      scheduleSave();
    });
  }
  const onProfile = (p: { new: unknown }) => {
    if (!p.new || pendingFor('profiles', userId)) return;
    useDB.setState({ profile: normProfile(p.new as Profile) });
    scheduleSave();
  };
  ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` }, onProfile);
  ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` }, onProfile);
  ch.subscribe((status) => {
    if (status === 'SUBSCRIBED') pullSoon();
  });
  channel = ch;
}

async function applyRemote(table: TableName, row: Record<string, unknown>) {
  const id = row.id as string;
  if (!id || pendingFor(table, id)) return;
  let value = normRow(table, row);
  const large = LARGE[table];
  const v = large ? row[large.col] : undefined;
  if (large && (large.type === 'string' ? typeof v !== 'string' : !Array.isArray(v))) {
    const { data } = await supabase.from(table).select('*').eq('id', id).maybeSingle();
    if (!data) return;
    value = normRow(table, data as Record<string, unknown>);
  }
  const u = value.updated_at as string | undefined;
  if (u && (!cursors[table] || u > cursors[table]!)) cursors = { ...cursors, [table]: u };
  useDB.setState((s) => ({ rows: { ...s.rows, [table]: { ...s.rows[table], [id]: value } } }));
  scheduleSave();
}

// ─── lifecycle ──────────────────────────────────────────────────────────────

export async function startSync(userId: string) {
  stopSync();
  cursors = {};
  reconciledAt = 0;
  saved.clear();
  useDB.setState({ userId, hydrated: false, synced: false, profile: null, rows: emptyRows(), outbox: [], status: 'syncing' });
  const hadSnapshot = await loadSnapshot(userId);
  if (!hadSnapshot) useDB.setState({ hydrated: false });

  const unsubStore = useDB.subscribe((s, prev) => {
    if (s.rows !== prev.rows || s.profile !== prev.profile || s.outbox !== prev.outbox) scheduleSave();
  });
  const unsubOutbox = onOutbox(() => {
    queueMicrotask(() => flush().catch(() => {}));
  });
  const onOnline = () => {
    useDB.setState({ status: 'syncing' });
    flush().then(() => pull()).catch(() => {});
  };
  const onOffline = () => useDB.setState({ status: 'offline' });
  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      flush().catch(() => {});
      pullSoon();
    } else {
      // Leaving the app: write the snapshot now instead of in 400 ms.
      if (saveTimer) clearTimeout(saveTimer);
      saveNow();
    }
  };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  document.addEventListener('visibilitychange', onVisible);
  stopFns = [
    unsubStore,
    () => {
      unsubOutbox();
    },
    () => window.removeEventListener('online', onOnline),
    () => window.removeEventListener('offline', onOffline),
    () => document.removeEventListener('visibilitychange', onVisible),
  ];

  subscribe(userId);
  try {
    await flush();
    await pull();
  } catch {
    if (!hadSnapshot) useDB.setState({ hydrated: true });
  }
}

export function stopSync() {
  for (const fn of stopFns) fn();
  stopFns = [];
  channel?.unsubscribe();
  channel = null;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

export async function clearLocal(userId: string | null) {
  stopSync();
  if (userId) {
    await delMany([metaKey(userId), ...TABLES.map((t) => tableKey(userId, t))]).catch(() => {});
  }
  cursors = {};
  saved.clear();
  useDB.setState({ userId: null, hydrated: false, synced: false, profile: null, rows: emptyRows(), outbox: [], status: 'idle' });
}

// Exposed for tests.
export const __test = { normRow, dropOldTombstones };
