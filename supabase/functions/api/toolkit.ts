// Generic plumbing for the Claude connector's tools (wave H): the tool shape and the
// argument validators. No tools are registered here and nothing imports this file yet.
//
// What wave H still has to add, reusing Chalk's sibling app as the reference
// (../chalk/supabase/functions/api/mcp.ts):
//   - connector auth: SHA-256 the key from the URL and match it against
//     access_tokens (kind 'connector', token_hash), then touch last_used_at;
//   - the stateless JSON-RPC 2.0 envelope (initialize, ping, tools/list, tools/call,
//     empty resources/prompts lists, batches, 202 for notifications);
//   - a tools registry that builds `Tool[]` from ToolFeature objects.
// The service-role client bypasses RLS, so every query must be scoped to ctx.userId.

import type { Admin } from '../_shared/server.ts';
import { isLocalDate } from '../_shared/core/dates.ts';

export interface ToolContext {
  admin: Admin;
  userId: string;
}

/** A message for Claude about bad input or missing data. Shown as the tool's error text. */
export class ToolError extends Error {}

export type JsonSchema = Record<string, unknown>;

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  /** Returns JSON-able data (sent to Claude as text) or a ToolContent with MCP content blocks. */
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

export type ContentBlock = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

/** Return this from a tool to send MCP content blocks instead of JSON text. */
export class ToolContent {
  constructor(public readonly blocks: ContentBlock[]) {}
}

/** One feature's contribution to the connector. */
export interface ToolFeature {
  tools: Tool[];
  /** A paragraph appended to the server instructions (how Claude should use these tools). */
  instructions?: string;
}

// ─── validation helpers ─────────────────────────────────────────────────────

export function text(v: unknown, field: string, opts: { max?: number; optional?: boolean } = {}): string | null {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
    if (opts.optional) return null;
    throw new ToolError(`"${field}" is required.`);
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw new ToolError(`"${field}" must be text.`);
  const s = String(v).trim();
  if (opts.max && s.length > opts.max) throw new ToolError(`"${field}" is longer than ${opts.max} characters.`);
  return s;
}

export function date(v: unknown, field: string): string {
  const s = text(v, field)!;
  if (!isLocalDate(s)) throw new ToolError(`"${field}" must be a date like 2026-10-23.`);
  return s;
}

/** A whole number in [min, max]; `fallback` when missing (or an error when there is none). */
export function int(v: unknown, field: string, opts: { min: number; max: number; fallback?: number }): number {
  if (v === undefined || v === null || v === '') {
    if (opts.fallback !== undefined) return opts.fallback;
    throw new ToolError(`"${field}" is required.`);
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ToolError(`"${field}" must be a number.`);
  const r = Math.round(n);
  if (r < opts.min || r > opts.max) throw new ToolError(`"${field}" must be between ${opts.min} and ${opts.max}.`);
  return r;
}

export function list<T = Record<string, unknown>>(v: unknown, field: string, max = 200): T[] {
  if (!Array.isArray(v) || v.length === 0) throw new ToolError(`"${field}" must be a non-empty list.`);
  if (v.length > max) throw new ToolError(`"${field}" can have at most ${max} items.`);
  return v as T[];
}

export const uuid = () => crypto.randomUUID();
