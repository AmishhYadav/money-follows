// Helpers shared by Money Follows' Edge Functions (Deno runtime). Domain logic lives in
// ../_shared/core and the route files, never here.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { generateVapidKeys, type VapidKeys } from './webpush.ts';

export type Admin = SupabaseClient;

/**
 * Service-role client. It bypasses row-level security, so every query made with it must
 * be scoped by user_id explicitly.
 */
export function adminClient(): Admin {
  const url = Deno.env.get('SUPABASE_URL')!;
  const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
  let key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (secretKeys) {
    try {
      key = JSON.parse(secretKeys).default ?? key;
    } catch {
      /* fall back to the legacy key */
    }
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'mcp-session-id, mcp-protocol-version',
};

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders, ...(init.headers ?? {}) },
  });
}

export function preflight(req: Request): Response | null {
  return req.method === 'OPTIONS' ? new Response(null, { status: 204, headers: corsHeaders }) : null;
}

/**
 * Log the real error server-side and answer with a generic message, so internals never
 * reach the client.
 */
export function serverError(scope: string, err: unknown, message = 'Something went wrong on the server. Try again in a moment.'): Response {
  console.error(scope, err);
  return json({ error: message }, { status: 500 });
}

/** Resolve the signed-in user from an `Authorization: Bearer <access token>` header. */
export async function requestUser(req: Request, admin: Admin): Promise<{ id: string; email: string | null } | null> {
  const header = req.headers.get('authorization') ?? '';
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string comparison for secrets and token hashes. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Read a Vault secret through public.mf_secret (service role only). */
export async function secret(admin: Admin, name: string): Promise<string | null> {
  const { data, error } = await admin.rpc('mf_secret', { secret_name: name });
  if (error) throw new Error(`secret ${name}: ${error.message}`);
  return (data as string | null) ?? null;
}

let vapidCache: VapidKeys | null = null;

/** VAPID keys live in Vault; generated on first use so the private key never leaves the server. */
export async function vapidKeys(admin: Admin): Promise<VapidKeys> {
  if (vapidCache) return vapidCache;
  let stored = await secret(admin, 'mf_vapid');
  if (!stored) {
    const fresh = await generateVapidKeys();
    const { data, error } = await admin.rpc('mf_secret_init', {
      secret_name: 'mf_vapid',
      secret_value: JSON.stringify(fresh),
    });
    if (error) throw new Error(`vapid init: ${error.message}`);
    stored = data as string;
  }
  vapidCache = JSON.parse(stored) as VapidKeys;
  return vapidCache;
}
