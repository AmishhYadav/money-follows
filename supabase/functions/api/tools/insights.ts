// Insights MCP tool: save_insight.
// Writes a Markdown note or monthly review into the user's `insights` table
// (`kind: 'note' | 'monthly_review'`), which appears in Insights inside the app.

import {
  text,
  ToolError,
  uuid,
  type Tool,
} from '../toolkit.ts';
import type { Insight } from '../../_shared/core/types.ts';
import { loadProfile, optDate } from './shared.ts';

function stripDuplicateHeading(title: string, md: string): string {
  const m = md.match(/^\s*#\s+([^\n]+)\n+/);
  if (!m) return md;
  const heading = m[1].replace(/[*_`~]/g, '').trim().toLowerCase();
  if (heading === title.trim().toLowerCase()) {
    return md.slice(m[0].length);
  }
  return md;
}

export const insightTools: Tool[] = [
  {
    name: 'save_insight',
    title: 'Save note or monthly review',
    annotations: { destructiveHint: false, idempotentHint: true },
    description:
      'Save a Markdown note or monthly review into the user’s Insights tab in Money Follows (`kind: "note" | "monthly_review"`). Supports Markdown headings, tables, lists, and blockquotes. Do not repeat `title` as a `# Heading` on line 1.',
    inputSchema: {
      type: 'object',
      required: ['title', 'content'],
      properties: {
        insight_id: {
          type: 'string',
          description: 'Optional existing insight ID to update in place.',
        },
        kind: {
          type: 'string',
          enum: ['note', 'monthly_review'],
          description: 'Insight kind (default "note"; use "monthly_review" for month-end reviews).',
        },
        title: {
          type: 'string',
          description: 'Concise title (1..120 chars, e.g. "November 2026 Spending Review").',
        },
        content: {
          type: 'string',
          description: 'Markdown body (up to 60,000 characters).',
        },
        period_start: {
          type: 'string',
          description: 'Optional period start date YYYY-MM-DD covered by this review.',
        },
        period_end: {
          type: 'string',
          description: 'Optional period end date YYYY-MM-DD covered by this review.',
        },
        pinned: {
          type: 'boolean',
          description: 'Pin this note to the top of the user’s Claude notes list (default false).',
        },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      await loadProfile(ctx);
      const rawTitle = text(a.title, 'title', { max: 120 })!;
      const rawBody = text(a.content, 'content', { max: 60000 })!;
      const content = stripDuplicateHeading(rawTitle, rawBody).trim();
      if (!content) {
        throw new ToolError('content cannot be empty.');
      }

      const kind = (text(a.kind, 'kind', { optional: true }) ?? 'note') as Insight['kind'];
      if (kind !== 'note' && kind !== 'monthly_review') {
        throw new ToolError('kind must be "note" or "monthly_review".');
      }

      const periodStart = optDate(a.period_start, 'period_start');
      const periodEnd = optDate(a.period_end, 'period_end');
      if (periodStart && periodEnd && periodStart > periodEnd) {
        throw new ToolError(`period_start (${periodStart}) cannot be after period_end (${periodEnd}).`);
      }

      const insightId = text(a.insight_id, 'insight_id', { optional: true });
      const nowIso = new Date().toISOString();

      if (insightId) {
        const patch: Record<string, unknown> = {
          kind,
          title: rawTitle,
          content,
          updated_at: nowIso,
        };
        if (periodStart !== null) patch.period_start = periodStart;
        if (periodEnd !== null) patch.period_end = periodEnd;
        if (typeof a.pinned === 'boolean') patch.pinned = a.pinned;

        const { data, error } = await ctx.admin
          .from('insights')
          .update(patch)
          .eq('id', insightId)
          .eq('user_id', ctx.userId)
          .is('deleted_at', null)
          .select('*')
          .maybeSingle();

        if (error) throw new Error(`insights update: ${error.message}`);
        if (!data) throw new ToolError(`Insight "${insightId}" not found.`);
        const updated = data as Insight;
        return {
          updated: true,
          insight_id: updated.id,
          kind: updated.kind,
          title: updated.title,
          period_start: updated.period_start,
          period_end: updated.period_end,
          pinned: updated.pinned,
          chars: updated.content.length,
        };
      }

      const { data: existingRows } = await ctx.admin
        .from('insights')
        .select('*')
        .eq('user_id', ctx.userId)
        .eq('kind', kind)
        .eq('title', rawTitle)
        .is('deleted_at', null);

      const dup = ((existingRows ?? []) as Insight[]).find((row) => row.content === content);
      if (dup) {
        return {
          updated: false,
          deduplicated: true,
          insight_id: dup.id,
          kind: dup.kind,
          title: dup.title,
          period_start: dup.period_start,
          period_end: dup.period_end,
          pinned: dup.pinned,
          chars: dup.content.length,
        };
      }

      const newRow: Insight = {
        id: uuid(),
        user_id: ctx.userId,
        kind,
        title: rawTitle,
        content,
        period_start: periodStart,
        period_end: periodEnd,
        pinned: a.pinned === true,
        created_at: nowIso,
        updated_at: nowIso,
        deleted_at: null,
      };

      const { data, error } = await ctx.admin
        .from('insights')
        .insert(newRow)
        .select('*')
        .single();
      if (error) throw new Error(`insights insert: ${error.message}`);
      const saved = data as Insight;

      return {
        updated: false,
        deduplicated: false,
        insight_id: saved.id,
        kind: saved.kind,
        title: saved.title,
        period_start: saved.period_start,
        period_end: saved.period_end,
        pinned: saved.pinned,
        chars: saved.content.length,
      };
    },
  },
];
