// Data hooks, store actions, and pure helpers for the Claude connector and saved Insights notes.

import { useMemo } from 'react';
import { periodOf, zonedNow } from '@core/dates';
import { fmtMonthKey } from '@core/format';
import type { Insight, LocalDate } from '@core/types';
import { alive, patch, put, remove, restore, rowBase, useDB } from '@/data/store';
import { useProfile, useTable, useTimeZone } from '@/data/hooks';
import {
  CLAUDE_CONNECTORS_URL,
  connectorUrl,
  createConnector,
  listConnectors,
  openClaude,
  revokeConnectors,
  type ConnectorRow,
} from '@/lib/claude';
import { haptic } from '@/lib/haptics';
import { toast } from '@/ui/Toast';
import type { PromptContext } from './prompts';

export type ConnectorInfo = ConnectorRow;

export {
  CLAUDE_CONNECTORS_URL,
  connectorUrl,
  createConnector,
  listConnectors,
  openClaude,
  revokeConnectors,
  type ConnectorRow,
};

/** Launch the prompt and report only copy results the browser confirmed. */
export async function launchClaudePrompt(
  prompt: string,
  options: { needsAttachment?: boolean } = {},
): Promise<{ launchRequested: boolean; copied: boolean }> {
  haptic('tick');
  const attempt = openClaude(prompt);
  const copied = await attempt.copied;
  if (copied) {
    toast(
      options.needsAttachment
        ? "Prompt copied. If Claude didn't open, paste it into a new chat, then attach your file or photo."
        : "Prompt copied. If Claude didn't open, paste it into a new Claude chat.",
    );
  } else {
    toast(
      attempt.launchRequested
        ? 'Claude launch attempted, but the prompt could not be copied. Open Claude and enter it manually.'
        : 'Claude could not be opened or the prompt copied. Open Claude and enter it manually.',
      { tone: 'error' },
    );
  }
  return { launchRequested: attempt.launchRequested, copied };
}

/**
 * Pure sort for Claude notes (`insights` rows):
 * Live rows only (`deleted_at === null`), pinned first, then newest (`created_at` / `period_end`) first.
 */
export function sortInsights(rows: readonly Insight[]): Insight[] {
  return rows
    .filter((r) => !r.deleted_at)
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const aTime = a.created_at ?? a.period_end ?? '';
      const bTime = b.created_at ?? b.period_end ?? '';
      if (aTime !== bTime) return aTime < bTime ? 1 : -1;
      return a.title.localeCompare(b.title);
    });
}

export interface InsightFilter {
  kind?: 'all' | 'note' | 'monthly_review';
  query?: string;
}

export function filterInsights(rows: readonly Insight[], filter: InsightFilter = {}): Insight[] {
  const sorted = sortInsights(rows);
  const kind = filter.kind ?? 'all';
  const q = (filter.query ?? '').trim().toLowerCase();
  return sorted.filter((item) => {
    if (kind !== 'all' && item.kind !== kind) return false;
    if (q) {
      const hay = `${item.title}\n${item.content}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function useClaudeNotes(filter: InsightFilter = {}): Insight[] {
  const map = useTable('insights');
  return useMemo(
    () => filterInsights(Object.values(map), { kind: filter.kind, query: filter.query }),
    [map, filter.kind, filter.query],
  );
}

export function usePromptContext(): PromptContext {
  const profile = useProfile();
  const tz = useTimeZone();
  const accountsMap = useTable('accounts');
  const peopleMap = useTable('people');
  const groupsMap = useTable('groups');
  const categoriesMap = useTable('categories');
  const txnsMap = useTable('transactions');

  return useMemo(() => {
    const today = zonedNow(tz).date;
    const period = periodOf(today, profile?.month_start_day || 1);
    const periodLabel = fmtMonthKey(period.month);

    const accounts = Object.values(accountsMap).filter(alive);
    const people = Object.values(peopleMap).filter(alive);
    const groups = Object.values(groupsMap).filter(alive);
    const categories = Object.values(categoriesMap).filter(alive);
    const transactions = Object.values(txnsMap).filter(alive);

    const defaultAcc =
      accounts.find((a) => a.id === profile?.settings?.default_account_id && !a.archived) ??
      accounts.find((a) => !a.archived) ??
      null;
    const inboxCount = transactions.filter((t) => t.needs_review).length;
    const uncategorizedCount = transactions.filter(
      (t) => (t.kind === 'expense' || t.kind === 'income') && t.category_id === null,
    ).length;

    return {
      currency: profile?.base_currency || 'INR',
      periodLabel,
      accountName: defaultAcc?.name ?? null,
      groupName: groups.find((g) => !g.archived)?.name ?? null,
      peopleNames: people.filter((p) => !p.archived).map((p) => p.name),
      inboxCount,
      uncategorizedCount,
      categoryNames: categories.filter((c) => !c.archived).map((c) => c.name),
    };
  }, [profile, tz, accountsMap, peopleMap, groupsMap, categoriesMap, txnsMap]);
}

export function createNote(input: {
  title: string;
  content: string;
  kind?: Insight['kind'];
  period_start?: LocalDate | null;
  period_end?: LocalDate | null;
  pinned?: boolean;
}): Insight {
  const row: Insight = {
    ...rowBase(),
    kind: input.kind ?? 'note',
    title: input.title.trim(),
    content: input.content.trim(),
    period_start: input.period_start ?? null,
    period_end: input.period_end ?? null,
    pinned: input.pinned ?? false,
  };
  put('insights', row);
  return row;
}

export function updateNote(
  id: string,
  changes: Partial<Pick<Insight, 'title' | 'content' | 'kind' | 'pinned' | 'period_start' | 'period_end'>>,
): void {
  patch('insights', id, changes);
}

export function togglePinNote(id: string): boolean {
  const existing = useDB.getState().rows.insights[id];
  if (!alive(existing)) return false;
  const next = !existing.pinned;
  patch('insights', id, { pinned: next });
  if (typeof window !== 'undefined') haptic('tick');
  toast(next ? 'Pinned to top' : 'Unpinned');
  return next;
}

export function deleteNoteWithUndo(id: string): void {
  const existing = useDB.getState().rows.insights[id];
  if (!alive(existing)) return;
  remove('insights', id);
  if (typeof window !== 'undefined') haptic('warning');
  toast('Note deleted', {
    action: {
      label: 'Undo',
      run: () => {
        restore('insights', id);
        if (typeof window !== 'undefined') haptic('tick');
      },
    },
  });
}

export function formatRelativeUsed(iso: string | null, nowMs: number = Date.now()): string {
  if (!iso) return 'not used yet';
  const diffSec = Math.round((nowMs - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return 'used just now';
  if (diffSec < 3600) return `used ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `used ${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86_400);
  if (days < 30) return `used ${days}d ago`;
  return `used on ${new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
}
