// Data hooks, store actions, and pure helpers for the Claude connector and saved Insights notes.

import { useMemo } from 'react';
import { periodOf } from '@core/dates';
import { fmtMonthKey } from '@core/format';
import type { Insight, LocalDate } from '@core/types';
import { useStore } from '@/data/store';
import { useClock, useLive, useProfile } from '@/data/hooks';
import {
  CLAUDE_CONNECTORS_URL,
  connectorUrl,
  createConnector,
  listConnectors,
  openClaude,
  revokeConnectors,
  savedConnectorUrl,
  type ConnectorInfo,
} from '@/lib/claude';
import { haptic } from '@/lib/haptics';
import { toast } from '@/ui/Toast';
import type { PromptContext } from './prompts';

export {
  CLAUDE_CONNECTORS_URL,
  connectorUrl,
  createConnector,
  listConnectors,
  openClaude,
  revokeConnectors,
  savedConnectorUrl,
  type ConnectorInfo,
};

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
  const raw = useStore((s) => s.insights);
  return useMemo(
    () => filterInsights(raw, { kind: filter.kind, query: filter.query }),
    [raw, filter.kind, filter.query],
  );
}

export function usePromptContext(): PromptContext {
  const profile = useProfile();
  const { date: today } = useClock();
  const accounts = useLive((s) => s.accounts);
  const people = useLive((s) => s.people);
  const groups = useLive((s) => s.groups);
  const categories = useLive((s) => s.categories);
  const transactions = useLive((s) => s.transactions);

  return useMemo(() => {
    const period = periodOf(today, profile.month_start_day || 1);
    const periodLabel = fmtMonthKey(period.month);
    const defaultAcc =
      accounts.find((a) => a.id === profile.settings?.default_account_id && !a.archived) ??
      accounts.find((a) => !a.archived) ??
      null;
    const inboxCount = transactions.filter((t) => t.needs_review).length;
    const uncategorizedCount = transactions.filter(
      (t) => (t.kind === 'expense' || t.kind === 'income') && t.category_id === null,
    ).length;

    return {
      currency: profile.base_currency || 'INR',
      periodLabel,
      accountName: defaultAcc?.name ?? null,
      groupName: groups.find((g) => !g.archived)?.name ?? null,
      peopleNames: people.filter((p) => !p.archived).map((p) => p.name),
      inboxCount,
      uncategorizedCount,
      categoryNames: categories.filter((c) => !c.archived).map((c) => c.name),
    };
  }, [profile, today, accounts, people, groups, categories, transactions]);
}

export function createNote(input: {
  title: string;
  content: string;
  kind?: Insight['kind'];
  period_start?: LocalDate | null;
  period_end?: LocalDate | null;
  pinned?: boolean;
}): Insight {
  return useStore.getState().put('insights', {
    kind: input.kind ?? 'note',
    title: input.title.trim(),
    content: input.content.trim(),
    period_start: input.period_start ?? null,
    period_end: input.period_end ?? null,
    pinned: input.pinned ?? false,
  });
}

export function updateNote(
  id: string,
  patch: Partial<Pick<Insight, 'title' | 'content' | 'kind' | 'pinned' | 'period_start' | 'period_end'>>,
): void {
  useStore.getState().patch('insights', id, patch);
}

export function togglePinNote(id: string): boolean {
  const existing = useStore.getState().insights.find((i) => i.id === id && !i.deleted_at);
  if (!existing) return false;
  const next = !existing.pinned;
  useStore.getState().patch('insights', id, { pinned: next });
  haptic('tick');
  toast(next ? 'Pinned to top' : 'Unpinned');
  return next;
}

export function deleteNoteWithUndo(id: string): void {
  const existing = useStore.getState().insights.find((i) => i.id === id && !i.deleted_at);
  if (!existing) return;
  useStore.getState().remove('insights', id);
  haptic('warning');
  toast('Note deleted', {
    action: {
      label: 'Undo',
      run: () => {
        useStore.getState().restore('insights', id);
        haptic('tick');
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
