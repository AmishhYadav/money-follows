// Favourites: saved starting points for the expenses you log again and again ("Chai ₹20, cash").
// A template fills Quick Add; it never saves by itself.

import { useMemo } from 'react';
import type { Template } from '@core/types.ts';
import { put, remove, rowBase } from '@/data/store';
import { useTable } from '@/data/hooks';
import type { Draft } from './data';
import type { QuickAddPrefill } from './store';

export function useTemplates(): Template[] {
  const rows = useTable('templates');
  return useMemo(() => Object.values(rows).filter((t) => !t.deleted_at).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)), [rows]);
}

/** A name for a favourite: the payee, else the note. Callers add the category name when both are empty. */
export function templateName(d: Pick<Draft, 'payee' | 'note'>, fallback: string): string {
  return d.payee.trim() || d.note.trim() || fallback;
}

export function saveTemplate(d: Draft, name: string, position: number): Template {
  if (d.kind === 'adjustment') throw new Error('Adjustments cannot be favourites');
  const row: Template = {
    ...rowBase(),
    name: name.trim(),
    kind: d.kind,
    amount: d.amount > 0 ? d.amount : null,
    category_id: d.kind === 'transfer' ? null : d.category_id,
    account_id: d.account_id,
    to_account_id: d.kind === 'transfer' ? d.to_account_id : null,
    mode_id: d.kind === 'transfer' ? null : d.mode_id,
    payee: d.payee.trim() || null,
    note: d.note.trim() || null,
    tags: d.tags ?? [],
    position,
  };
  put('templates', row);
  return row;
}

export function removeTemplate(id: string): string | null {
  return remove('templates', id);
}

export function prefillFromTemplate(t: Template): QuickAddPrefill {
  return {
    kind: t.kind,
    amount: t.amount ?? undefined,
    category_id: t.category_id,
    account_id: t.account_id ?? undefined,
    to_account_id: t.to_account_id,
    mode_id: t.mode_id,
    payee: t.payee,
    note: t.note,
    tags: t.tags,
  };
}
