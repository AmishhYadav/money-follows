import { beforeEach, describe, expect, it } from 'vitest';
import type { Insight } from '@core/types';
import { restore, useDB } from '@/data/store';
import {
  createNote,
  deleteNoteWithUndo,
  filterInsights,
  formatRelativeUsed,
  openClaude,
  sortInsights,
  togglePinNote,
  updateNote,
} from '@/features/claude/data';
import {
  buildBankStatementPrompt,
  buildCategoriseInboxPrompt,
  buildFindSubscriptionsPrompt,
  buildLauncherPrompt,
  buildMonthlyReviewPrompt,
  buildScanReceiptPrompt,
  buildSplitBillPrompt,
  EXAMPLE_QUESTIONS,
  LAUNCHERS,
  type PromptContext,
} from '@/features/claude/prompts';

const SAMPLE_CTX: PromptContext = {
  currency: 'INR',
  periodLabel: 'March 2026',
  accountName: 'HDFC Savings',
  groupName: 'Goa Trip',
  peopleNames: ['Aarav', 'Priya', 'Rohan'],
  inboxCount: 7,
  uncategorizedCount: 4,
  categoryNames: ['Groceries', 'Dining Out', 'Transport'],
};

describe('Claude prompt builders (src/features/claude/prompts.ts)', () => {
  it('builds a bank statement import prompt with account context, dry-run confirmation, and MCP tools', () => {
    const prompt = buildBankStatementPrompt(SAMPLE_CTX);
    expect(prompt).toContain('HDFC Savings');
    expect(prompt).toContain('INR');
    expect(prompt).toContain('list_categories');
    expect(prompt).toContain('add_transactions');
    expect(prompt).toContain('dry_run: true');
    expect(prompt.toLowerCase()).toContain('confirm');
  });

  it('builds a receipt scanner prompt referencing categories and add_transactions', () => {
    const prompt = buildScanReceiptPrompt(SAMPLE_CTX);
    expect(prompt).toContain('HDFC Savings');
    expect(prompt).toContain('list_categories');
    expect(prompt).toContain('add_transactions');
    expect(prompt.toLowerCase()).toContain('confirm');
  });

  it('builds a split bill prompt including active group and people names', () => {
    const prompt = buildSplitBillPrompt(SAMPLE_CTX);
    expect(prompt).toContain('Goa Trip');
    expect(prompt).toContain('Aarav');
    expect(prompt).toContain('Priya');
    expect(prompt).toContain('add_split');
    expect(prompt).toContain('items');
  });

  it('builds a categorise inbox prompt with live inbox count and rule suggestion instructions', () => {
    const prompt = buildCategoriseInboxPrompt(SAMPLE_CTX);
    expect(prompt).toContain('7 waiting in Inbox');
    expect(prompt).toContain('get_uncategorized');
    expect(prompt).toContain('update_transactions');
    expect(prompt).toContain('create_rule');
  });

  it('builds a monthly review prompt that instructs Claude to call save_insight', () => {
    const prompt = buildMonthlyReviewPrompt(SAMPLE_CTX);
    expect(prompt).toContain('March 2026');
    expect(prompt).toContain('money_overview');
    expect(prompt).toContain('get_report');
    expect(prompt).toContain('save_insight');
    expect(prompt).toContain('monthly_review');
  });

  it('builds a subscription audit prompt using get_report(subscriptions) and add_recurring', () => {
    const prompt = buildFindSubscriptionsPrompt(SAMPLE_CTX);
    expect(prompt).toContain('subscriptions');
    expect(prompt).toContain('detected_candidates');
    expect(prompt).toContain('add_recurring');
  });

  it('exposes all 6 launcher specs and sample questions with valid prompts', () => {
    expect(LAUNCHERS.map((l) => l.id)).toEqual([
      'bank_statement',
      'scan_receipt',
      'split_bill',
      'categorise_inbox',
      'monthly_review',
      'find_subscriptions',
    ]);
    for (const spec of LAUNCHERS) {
      const built = buildLauncherPrompt(spec.id, SAMPLE_CTX);
      expect(built.length).toBeGreaterThan(80);
      expect(spec.buildPrompt({})).toBeTruthy();
    }
    expect(EXAMPLE_QUESTIONS.length).toBeGreaterThanOrEqual(4);
  });
});

describe('Claude insights data helpers & store actions (src/features/claude/data.ts)', () => {
  beforeEach(() => {
    useDB.setState((s) => ({
      ...s,
      userId: 'u1',
      rows: { ...s.rows, insights: {} },
      outbox: [],
    }));
  });

  it('requests a Claude launch and reports the clipboard result accurately', async () => {
    let copiedPrompt = '';
    let openedUrl = '';
    let openedTarget = '';
    let openedFeatures = '';
    const attempt = openClaude('Review my March expenses', {
      copy: async (value) => {
        copiedPrompt = value;
        return true;
      },
      open: (url, target, features) => {
        openedUrl = url;
        openedTarget = target;
        openedFeatures = features;
        return null;
      },
    });

    expect(attempt.launchRequested).toBe(true);
    expect(openedUrl).toBe('https://claude.ai/new?q=Review%20my%20March%20expenses');
    expect(openedTarget).toBe('_blank');
    expect(openedFeatures).toBe('noopener');
    await expect(attempt.copied).resolves.toBe(true);
    expect(copiedPrompt).toBe('Review my March expenses');
  });

  it('reports launch and copy failures independently', async () => {
    const attempt = openClaude('A prompt', {
      copy: async () => false,
      open: () => {
        throw new Error('popup unavailable');
      },
    });

    expect(attempt.launchRequested).toBe(false);
    await expect(attempt.copied).resolves.toBe(false);
  });

  it('sorts insights with pinned first, newest next, and hides soft-deleted rows', () => {
    const rows: Insight[] = [
      {
        id: '1',
        user_id: 'u1',
        kind: 'note',
        title: 'Older unpinned',
        content: 'Body 1',
        period_start: null,
        period_end: null,
        pinned: false,
        created_at: '2026-03-01T10:00:00.000Z',
        updated_at: '2026-03-01T10:00:00.000Z',
        deleted_at: null,
      },
      {
        id: '2',
        user_id: 'u1',
        kind: 'monthly_review',
        title: 'Newer unpinned',
        content: 'Body 2',
        period_start: '2026-03-01',
        period_end: '2026-03-31',
        pinned: false,
        created_at: '2026-03-15T10:00:00.000Z',
        updated_at: '2026-03-15T10:00:00.000Z',
        deleted_at: null,
      },
      {
        id: '3',
        user_id: 'u1',
        kind: 'note',
        title: 'Pinned oldest',
        content: 'Body 3',
        period_start: null,
        period_end: null,
        pinned: true,
        created_at: '2026-02-10T10:00:00.000Z',
        updated_at: '2026-02-10T10:00:00.000Z',
        deleted_at: null,
      },
      {
        id: '4',
        user_id: 'u1',
        kind: 'note',
        title: 'Deleted pinned',
        content: 'Body 4',
        period_start: null,
        period_end: null,
        pinned: true,
        created_at: '2026-03-20T10:00:00.000Z',
        updated_at: '2026-03-20T10:00:00.000Z',
        deleted_at: '2026-03-21T10:00:00.000Z',
      },
    ];

    const sorted = sortInsights(rows);
    expect(sorted.map((r) => r.id)).toEqual(['3', '2', '1']);

    const onlyReviews = filterInsights(rows, { kind: 'monthly_review' });
    expect(onlyReviews.map((r) => r.id)).toEqual(['2']);

    const byQuery = filterInsights(rows, { query: 'body 1' });
    expect(byQuery.map((r) => r.id)).toEqual(['1']);
  });

  it('creates, updates, pins, soft-deletes, and restores notes in the local store', () => {
    const note = createNote({
      title: '  March Subscription Audit  ',
      content: 'You have 4 recurring charges totalling ₹1,899/mo.',
      kind: 'note',
    });
    expect(note.title).toBe('March Subscription Audit');
    expect(note.pinned).toBe(false);

    updateNote(note.id, { title: 'Updated Audit' });
    expect(useDB.getState().rows.insights[note.id].title).toBe('Updated Audit');

    const pinnedState = togglePinNote(note.id);
    expect(pinnedState).toBe(true);
    expect(useDB.getState().rows.insights[note.id].pinned).toBe(true);

    deleteNoteWithUndo(note.id);
    expect(useDB.getState().rows.insights[note.id].deleted_at).not.toBeNull();
    expect(sortInsights(Object.values(useDB.getState().rows.insights))).toHaveLength(0);

    restore('insights', note.id);
    expect(useDB.getState().rows.insights[note.id].deleted_at).toBeNull();
    expect(sortInsights(Object.values(useDB.getState().rows.insights))).toHaveLength(1);
  });

  it('formats relative last_used_at timestamps cleanly', () => {
    const now = Date.parse('2026-03-20T12:00:00.000Z');
    expect(formatRelativeUsed(null, now)).toBe('not used yet');
    expect(formatRelativeUsed('2026-03-20T11:59:40.000Z', now)).toBe('used just now');
    expect(formatRelativeUsed('2026-03-20T11:45:00.000Z', now)).toBe('used 15m ago');
    expect(formatRelativeUsed('2026-03-20T09:00:00.000Z', now)).toBe('used 3h ago');
    expect(formatRelativeUsed('2026-03-16T12:00:00.000Z', now)).toBe('used 4d ago');
  });
});
