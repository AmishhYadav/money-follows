// Groups and trips: reads (members, everyone's net, the settle plan, the trip report) and writes
// (create, edit, members, archive, delete). Money comes from core/simplify.ts and core/ledger.ts;
// nothing here re-derives a total.

import { useMemo } from 'react';
import { myShareBase } from '@core/ledger.ts';
import { GROUP_ME, groupNets, simplifyDebts, type Transfer } from '@core/simplify.ts';
import type { ColorName, Group, GroupKind, GroupMember, LocalDate, Minor, Transaction } from '@core/types.ts';
import { useLedger, useTable } from '@/data/hooks';
import { patch, put, putAll, remove, rowBase, useDB } from '@/data/store';
import { useShareData } from '../people/data';

export { GROUP_ME };

export const GROUP_KIND_LABEL: Record<GroupKind, string> = { trip: 'Trip', home: 'Home', event: 'Event', other: 'Other' };
export const GROUP_KIND_EMOJI: Record<GroupKind, string> = { trip: '🏖️', home: '🏠', event: '🎉', other: '👥' };

// ─── reading ────────────────────────────────────────────────────────────────

/** Live groups, newest trips first; archived ones only when asked. */
export function useGroups(opts: { archived?: boolean } = {}): Group[] {
  const rows = useTable('groups');
  return useMemo(
    () =>
      Object.values(rows)
        .filter((g) => !g.deleted_at && (opts.archived || !g.archived))
        .sort((a, b) => (b.starts_on ?? b.created_at ?? '').localeCompare(a.starts_on ?? a.created_at ?? '') || a.name.localeCompare(b.name)),
    [rows, opts.archived],
  );
}

/** Each group's member ids (people only; the owner is always in). */
export function useMemberMap(): Map<string, string[]> {
  const rows = useTable('group_members');
  return useMemo(() => {
    const out = new Map<string, string[]>();
    for (const m of Object.values(rows)) {
      if (m.deleted_at) continue;
      const list = out.get(m.group_id);
      if (list) list.push(m.person_id);
      else out.set(m.group_id, [m.person_id]);
    }
    return out;
  }, [rows]);
}

export interface GroupSummary {
  txns: Transaction[];
  /** Everyone's net, positive = the group owes them; the owner is `GROUP_ME`. */
  nets: Map<string, Minor>;
  /** The fewest payments that settle it. */
  plan: Transfer[];
  /** All spent together, base currency. */
  spent: Minor;
  /** The owner's part of it. */
  mine: Minor;
  /** Spent together by category id (null = uncategorised), largest first. */
  byCategory: Array<{ category_id: string | null; amount: Minor }>;
  settled: boolean;
}

export function useGroupSummary(groupId: string): GroupSummary {
  const { txns } = useLedger();
  const { shares, settlements } = useShareData();
  return useMemo(() => {
    const own = txns.filter((t) => t.group_id === groupId && t.kind === 'expense');
    const nets = groupNets(groupId, own, shares, settlements);
    const plan = simplifyDebts(nets);
    let spent = 0;
    let mine = 0;
    const by = new Map<string | null, Minor>();
    for (const t of own) {
      spent += t.amount_base;
      mine += myShareBase(t);
      by.set(t.category_id, (by.get(t.category_id) ?? 0) + t.amount_base);
    }
    const byCategory = [...by.entries()].map(([category_id, amount]) => ({ category_id, amount })).sort((a, b) => b.amount - a.amount);
    return { txns: own, nets, plan, spent, mine, byCategory, settled: plan.length === 0 };
  }, [txns, shares, settlements, groupId]);
}

/** What the owner is owed (positive) or owes (negative) inside a group. */
export const myNetIn = (summary: Pick<GroupSummary, 'nets'>): Minor => summary.nets.get(GROUP_ME) ?? 0;

// ─── writes ─────────────────────────────────────────────────────────────────

export interface GroupInput {
  name: string;
  kind: GroupKind;
  emoji: string | null;
  color: ColorName;
  starts_on: LocalDate | null;
  ends_on: LocalDate | null;
  note: string | null;
}

function cleanGroup(input: GroupInput): GroupInput {
  const ends = input.starts_on && input.ends_on && input.ends_on < input.starts_on ? input.starts_on : input.ends_on;
  return {
    ...input,
    name: input.name.trim().slice(0, 60),
    emoji: input.emoji?.trim() ? input.emoji.trim().slice(0, 8) : null,
    ends_on: ends,
    note: input.note?.trim() ? input.note.trim().slice(0, 500) : null,
  };
}

export function createGroup(input: GroupInput, memberIds: string[]): Group {
  const group: Group = { ...rowBase(), ...cleanGroup(input), archived: false };
  const members: GroupMember[] = [...new Set(memberIds)].map((person_id) => ({ ...rowBase(), group_id: group.id, person_id }));
  putAll([['groups', group], ...members.map((m): ['group_members', GroupMember] => ['group_members', m])]);
  return group;
}

export function updateGroup(id: string, input: GroupInput): void {
  patch('groups', id, cleanGroup(input));
}

/** Make the group's members exactly `personIds`: new ones added, the rest soft-deleted (Undo restores them). */
export function setGroupMembers(groupId: string, personIds: string[]): void {
  const rows = Object.values(useDB.getState().rows.group_members).filter((m) => m.group_id === groupId && !m.deleted_at);
  const want = new Set(personIds);
  const have = new Set(rows.map((m) => m.person_id));
  for (const m of rows) if (!want.has(m.person_id)) remove('group_members', m.id);
  const added = [...want].filter((id) => !have.has(id)).map((person_id): ['group_members', GroupMember] => ['group_members', { ...rowBase(), group_id: groupId, person_id }]);
  if (added.length) putAll(added);
}

export function archiveGroup(id: string, archived: boolean): void {
  patch('groups', id, { archived });
}

/** What points at a group: only a group with nothing in it can be deleted. */
export function groupUsage(groupId: string): number {
  const { rows } = useDB.getState();
  let n = 0;
  for (const t of Object.values(rows.transactions)) if (!t.deleted_at && t.group_id === groupId) n++;
  for (const s of Object.values(rows.settlements)) if (!s.deleted_at && s.group_id === groupId) n++;
  return n;
}

export function deleteGroup(id: string): string | null {
  if (groupUsage(id) > 0) return null;
  return remove('groups', id);
}

/** Add one group member without touching the rest. */
export function addGroupMember(groupId: string, personId: string): void {
  const exists = Object.values(useDB.getState().rows.group_members).some((m) => m.group_id === groupId && m.person_id === personId && !m.deleted_at);
  if (!exists) put('group_members', { ...rowBase(), group_id: groupId, person_id: personId });
}
