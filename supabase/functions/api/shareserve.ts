// The public balance page's data. No sign-in: the unguessable token in the path is the key.
//
//   GET /functions/v1/api/share/<token>
//     200 -> the page (core/sharepage.ts: balance, open items, and for a group the nets and the
//            fewest payments). `Cache-Control: public, max-age=60`. Counts a view.
//     404 -> malformed, unknown, revoked or expired token (the same answer for all four, so a probe
//            learns nothing).
//
// The service-role client bypasses row-level security, so every query below is scoped to the link
// owner's user_id and to live rows, and only fields the page shows are selected. Nothing about
// accounts, categories or other people leaves, apart from a group's own members.
//
// This file has no Deno-only imports so Vitest can run it against a fake database; share.ts wires
// it to the real client.

import { buildGroupPage, buildPersonPage, isShareToken, shareLinkState, type ShareProfile } from '../_shared/core/sharepage.ts';
import type { ColorName, Settlement, Share, Transaction } from '../_shared/core/types.ts';

/** The slice of the Supabase client this route uses. */
export type ShareDb = { from: (table: string) => any };

const json = (data: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', ...(init.headers ?? {}) },
  });

const NOT_FOUND = { error: 'This link is not active.' };
const noindex = { 'X-Robots-Tag': 'noindex, nofollow' };

const TXN_FIELDS = 'id, kind, amount, amount_base, my_share, paid_by_person_id, group_id, occurred_at, payee, note, deleted_at';
const SHARE_FIELDS = 'transaction_id, person_id, amount, deleted_at';
const SETTLEMENT_FIELDS = 'id, kind, from_person_id, to_person_id, amount, occurred_at, note, group_id, due_on, deleted_at';

type Rows<T> = T[];
type TxnRow = Pick<Transaction, 'id' | 'kind' | 'amount' | 'amount_base' | 'my_share' | 'paid_by_person_id' | 'group_id' | 'occurred_at' | 'payee' | 'note' | 'deleted_at'>;
type ShareRow = Pick<Share, 'transaction_id' | 'person_id' | 'amount' | 'deleted_at'>;
type SettlementRow = Pick<Settlement, 'id' | 'kind' | 'from_person_id' | 'to_person_id' | 'amount' | 'occurred_at' | 'note' | 'group_id' | 'due_on' | 'deleted_at'>;

const notFound = () => json(NOT_FOUND, { status: 404, headers: { ...noindex, 'Cache-Control': 'no-store' } });

/** PostgREST puts the ids in the URL, so a long list goes in chunks. */
async function inChunks<T>(ids: string[], fetchChunk: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<Rows<T>> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await fetchChunk(ids.slice(i, i + 100));
    if (error) throw error;
    out.push(...(data ?? []));
  }
  return out;
}

async function rows<T>(query: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<Rows<T>> {
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

const unique = <T extends { id: string }>(list: T[]) => [...new Map(list.map((r) => [r.id, r])).values()];

/** Answer one request. `admin` and `now` are passed in so the whole flow can be exercised against a fake database. */
export async function serveShare(req: Request, admin: ShareDb, now: Date): Promise<Response> {
  if (req.method !== 'GET') return json({ error: 'Method not allowed' }, { status: 405 });
  const segments = new URL(req.url).pathname.split('/').filter(Boolean);
  const at = segments.lastIndexOf('api');
  const token = segments[at + 2];
  if (at < 0 || segments.length !== at + 3 || !isShareToken(token)) return notFound();

  const { data: link, error: linkError } = await admin.from('share_links').select('id, user_id, kind, person_id, group_id, expires_at, view_count, deleted_at').eq('token', token).is('deleted_at', null).maybeSingle();
  if (linkError) throw linkError;
  if (!link || shareLinkState(link, now) !== 'active') return notFound();
  const uid = link.user_id as string;

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('display_name, upi_id, upi_name, base_currency, timezone')
    .eq('id', uid)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) return notFound();

  let payload;
  if (link.kind === 'person' && link.person_id) {
    const { data: person, error } = await admin.from('people').select('id, name, emoji, color').eq('user_id', uid).eq('id', link.person_id).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!person) return notFound();

    const shares = await rows<ShareRow>(admin.from('shares').select(SHARE_FIELDS).eq('user_id', uid).eq('person_id', person.id).is('deleted_at', null));
    const shared = await inChunks<TxnRow>([...new Set(shares.map((s) => s.transaction_id))], (chunk) =>
      admin.from('transactions').select(TXN_FIELDS).eq('user_id', uid).in('id', chunk).is('deleted_at', null),
    );
    const paid = await rows<TxnRow>(admin.from('transactions').select(TXN_FIELDS).eq('user_id', uid).eq('paid_by_person_id', person.id).is('deleted_at', null));
    const out = await rows<SettlementRow>(admin.from('settlements').select(SETTLEMENT_FIELDS).eq('user_id', uid).eq('from_person_id', person.id).is('deleted_at', null));
    const inn = await rows<SettlementRow>(admin.from('settlements').select(SETTLEMENT_FIELDS).eq('user_id', uid).eq('to_person_id', person.id).is('deleted_at', null));

    payload = buildPersonPage({
      person: { id: person.id as string, name: person.name as string, emoji: (person.emoji as string | null) ?? null, color: person.color as ColorName },
      profile: profile as ShareProfile,
      txns: unique([...shared, ...paid]),
      shares,
      settlements: unique([...out, ...inn]),
      now,
      expires_at: link.expires_at as string | null,
    });
  } else if (link.kind === 'group' && link.group_id) {
    const { data: group, error } = await admin.from('groups').select('id, name, emoji, color').eq('user_id', uid).eq('id', link.group_id).is('deleted_at', null).maybeSingle();
    if (error) throw error;
    if (!group) return notFound();

    const memberRows = await rows<{ person_id: string }>(admin.from('group_members').select('person_id').eq('user_id', uid).eq('group_id', group.id).is('deleted_at', null));
    const people = await inChunks<{ id: string; name: string }>(memberRows.map((m) => m.person_id), (chunk) =>
      admin.from('people').select('id, name').eq('user_id', uid).in('id', chunk).is('deleted_at', null),
    );
    const txns = await rows<TxnRow>(admin.from('transactions').select(TXN_FIELDS).eq('user_id', uid).eq('group_id', group.id).is('deleted_at', null));
    const shares = await inChunks<ShareRow>(txns.map((t) => t.id), (chunk) =>
      admin.from('shares').select(SHARE_FIELDS).eq('user_id', uid).in('transaction_id', chunk).is('deleted_at', null),
    );
    const settlements = await rows<SettlementRow>(admin.from('settlements').select(SETTLEMENT_FIELDS).eq('user_id', uid).eq('group_id', group.id).is('deleted_at', null));

    payload = buildGroupPage({
      group: { id: group.id as string, name: group.name as string, emoji: (group.emoji as string | null) ?? null, color: group.color as ColorName },
      members: people,
      profile: profile as ShareProfile,
      txns,
      shares,
      settlements,
      now,
      expires_at: link.expires_at as string | null,
    });
  } else {
    return notFound();
  }

  // A view that fails to count must not break the page.
  const { error: countError } = await admin
    .from('share_links')
    .update({ view_count: (Number(link.view_count) || 0) + 1, last_viewed_at: now.toISOString() })
    .eq('id', link.id)
    .eq('user_id', uid);
  if (countError) console.error('share view count', countError);

  return json(payload, { headers: { ...noindex, 'Cache-Control': 'public, max-age=60' } });
}

