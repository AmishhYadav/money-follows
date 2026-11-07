// People: reads (balances, each person's ledger) and writes (add, edit, archive, settle up, lend).
// Store functions are plain (no React) so tests can run them; screens call these, then show the
// Undo toast. Balances come from core/people.ts: one number per person, in the base currency.

import { useMemo } from 'react';
import { personBalances, personLedger, type PersonEntry } from '@core/people.ts';
import { zonedToUtc } from '@core/dates.ts';
import { isValidVpa } from '@core/upi.ts';
import type { ColorName, Currency, LocalDate, Minor, Person, Settlement, SettlementKind } from '@core/types.ts';
import { useLedger, useTable } from '@/data/hooks';
import { patch, put, remove, rowBase, useDB } from '@/data/store';

// ─── reading ────────────────────────────────────────────────────────────────

/** All live people, archived ones included (for names in old entries); `usePeople()` hides archived. */
export function useAllPeople(): Person[] {
  const rows = useTable('people');
  return useMemo(() => Object.values(rows).filter((p) => !p.deleted_at).sort((a, b) => a.name.localeCompare(b.name)), [rows]);
}

export function usePersonMap(): Map<string, Person> {
  const all = useAllPeople();
  return useMemo(() => new Map(all.map((p) => [p.id, p])), [all]);
}

/** Live share and settlement rows as arrays (derived once per table change). */
export function useShareData() {
  const shareRows = useTable('shares');
  const settlementRows = useTable('settlements');
  const shares = useMemo(() => Object.values(shareRows).filter((s) => !s.deleted_at), [shareRows]);
  const settlements = useMemo(() => Object.values(settlementRows).filter((s) => !s.deleted_at), [settlementRows]);
  return { shares, settlements };
}

/** Everyone's balance with the owner: positive = they owe you. */
export function usePersonBalances(): Map<string, Minor> {
  const { txns } = useLedger();
  const { shares, settlements } = useShareData();
  return useMemo(() => personBalances(txns, shares, settlements), [txns, shares, settlements]);
}

export function usePersonLedger(personId: string): PersonEntry[] {
  const { txns } = useLedger();
  const { shares, settlements } = useShareData();
  return useMemo(() => personLedger(personId, txns, shares, settlements), [personId, txns, shares, settlements]);
}

/** How people are grouped on the People screen. A balance of zero is "settled". */
export function sortBalances<T extends { id: string }>(people: T[], balances: Map<string, Minor>) {
  const bal = (p: T) => balances.get(p.id) ?? 0;
  const byName = (a: T & { name?: string }, b: T & { name?: string }) => (a.name ?? '').localeCompare(b.name ?? '');
  return {
    owesYou: people.filter((p) => bal(p) > 0).sort((a, b) => bal(b) - bal(a) || byName(a, b)),
    youOwe: people.filter((p) => bal(p) < 0).sort((a, b) => bal(a) - bal(b) || byName(a, b)),
    settled: people.filter((p) => bal(p) === 0),
  };
}

// ─── people ─────────────────────────────────────────────────────────────────

export interface PersonInput {
  name: string;
  upi_id: string | null;
  phone: string | null;
  color: ColorName;
  emoji: string | null;
  note: string | null;
}

/** Colours new people cycle through, so a fresh list is not all one hue. */
const PERSON_COLORS: ColorName[] = ['blue', 'pink', 'orange', 'purple', 'green', 'teal', 'indigo', 'brown'];
export const nextPersonColor = (existing: number): ColorName => PERSON_COLORS[existing % PERSON_COLORS.length];

const trimmed = (s: string | null | undefined, max: number) => {
  const t = (s ?? '').trim().slice(0, max);
  return t || null;
};

/** The phone format the database accepts: digits, spaces, brackets, dashes, optional leading +. */
export const isValidPhone = (s: string) => /^\+?[0-9 ()-]{6,20}$/.test(s.trim());

export function cleanPerson(input: PersonInput): PersonInput {
  const upi = trimmed(input.upi_id, 256);
  return {
    name: input.name.trim().slice(0, 60),
    upi_id: upi && isValidVpa(upi) ? upi : null,
    phone: trimmed(input.phone, 20),
    color: input.color,
    emoji: trimmed(input.emoji, 8),
    note: trimmed(input.note, 500),
  };
}

export function createPerson(input: PersonInput): Person {
  const row: Person = { ...rowBase(), ...cleanPerson(input), archived: false };
  put('people', row);
  return row;
}

/** Add someone by name only (from a picker); the colour follows the people already there. */
export function quickCreatePerson(name: string): Person {
  const count = Object.values(useDB.getState().rows.people).filter((p) => !p.deleted_at).length;
  return createPerson({ name, upi_id: null, phone: null, color: nextPersonColor(count), emoji: null, note: null });
}

export function updatePerson(id: string, input: PersonInput): void {
  patch('people', id, cleanPerson(input));
}

export function archivePerson(id: string, archived: boolean): void {
  patch('people', id, { archived });
}

/** What points at a person: only people with none can be deleted, the rest are archived. */
export function personUsage(personId: string): { entries: number; groups: number } {
  const { rows } = useDB.getState();
  let entries = 0;
  for (const t of Object.values(rows.transactions)) if (!t.deleted_at && t.paid_by_person_id === personId) entries++;
  for (const s of Object.values(rows.shares)) if (!s.deleted_at && s.person_id === personId) entries++;
  for (const s of Object.values(rows.settlements)) if (!s.deleted_at && (s.from_person_id === personId || s.to_person_id === personId)) entries++;
  let groups = 0;
  for (const m of Object.values(rows.group_members)) if (!m.deleted_at && m.person_id === personId) groups++;
  return { entries, groups };
}

/** Delete a person with no history. Returns the Undo stamp, or null when they have any. */
export function deletePerson(id: string): string | null {
  const usage = personUsage(id);
  if (usage.entries > 0) return null;
  return remove('people', id);
}

// ─── settling up, lending ───────────────────────────────────────────────────

export interface SettlementInput {
  kind: SettlementKind;
  /** null = the owner. "From" paid "to". */
  from: string | null;
  to: string | null;
  amount: Minor;
  currency: Currency;
  account_id: string | null;
  mode_id: string | null;
  group_id?: string | null;
  /** The day it happened (YYYY-MM-DD). */
  date: LocalDate;
  due_on?: LocalDate | null;
  note?: string | null;
  today: LocalDate;
  timeZone: string;
  now?: Date;
}

/** Today keeps the exact moment; another day keeps the current clock time on that day. */
function instantFor(date: LocalDate, today: LocalDate, timeZone: string, now: Date): string {
  if (date === today) return now.toISOString();
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  return zonedToUtc(date, clock, timeZone).toISOString();
}

/** One payment between two people (or the owner and a person). Undo is `remove('settlements', id)`. */
export function recordSettlement(input: SettlementInput): Settlement {
  const row: Settlement = {
    ...rowBase(),
    kind: input.kind,
    from_person_id: input.from,
    to_person_id: input.to,
    amount: input.amount,
    currency: input.currency,
    // Only the owner's own account moves, and only when the owner is one side of it.
    account_id: input.from === null || input.to === null ? input.account_id : null,
    mode_id: input.from === null || input.to === null ? input.mode_id : null,
    group_id: input.group_id ?? null,
    occurred_at: instantFor(input.date, input.today, input.timeZone, input.now ?? new Date()),
    due_on: input.due_on ?? null,
    note: trimmed(input.note, 500),
  };
  put('settlements', row);
  return row;
}

/** Account and mode a settlement starts with: cash goes with the cash account, UPI with the usual account. */
export function settlementDefaults(method: 'cash' | 'upi' | 'net_banking'): { account_id: string | null; mode_id: string | null } {
  const { rows, profile } = useDB.getState();
  const accounts = Object.values(rows.accounts).filter((a) => !a.deleted_at && !a.archived).sort((a, b) => a.position - b.position);
  const modes = Object.values(rows.payment_modes).filter((m) => !m.deleted_at);
  const mode = modes.find((m) => m.key === method) ?? null;
  const settings = profile?.settings ?? {};
  const usual = accounts.find((a) => a.id === settings.default_account_id) ?? accounts.find((a) => a.type === 'bank') ?? accounts[0] ?? null;
  const account = method === 'cash' ? (accounts.find((a) => a.type === 'cash') ?? usual) : usual;
  return { account_id: account?.id ?? null, mode_id: mode?.id ?? null };
}
