// What the public share page (/s/<token>) shows, and the rules for a share link. Everything here is
// pure: the Edge Function fetches the rows (always scoped to one owner), the app and the tests call
// the same builders. The payload holds only that person's or group's balance and open items.

import type { ColorName, LocalDate, Minor, Settlement, Share, Transaction } from './types.ts';
import { localDateOf } from './dates.ts';
import { openItems, personLedger } from './people.ts';
import { groupNets, simplifyDebts, GROUP_ME } from './simplify.ts';

// ─── tokens and expiry ──────────────────────────────────────────────────────

/** Random bytes in a token: 16 bytes = 128 bits, 22 URL-safe characters. */
export const SHARE_TOKEN_BYTES = 16;
export const SHARE_TOKEN_LENGTH = 22;
/** Default life of a link. */
export const SHARE_DEFAULT_DAYS = 30;

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Base64url, no padding. The caller supplies the randomness (`crypto.getRandomValues`). */
export function shareTokenFromBytes(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64URL[(n >>> 18) & 63] + B64URL[(n >>> 12) & 63];
    if (i + 1 < bytes.length) out += B64URL[(n >>> 6) & 63];
    if (i + 2 < bytes.length) out += B64URL[n & 63];
  }
  return out;
}

/** The shape the database accepts (`share_links.token` check). Anything else is a 404. */
export const isShareToken = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(s);

/** When a link made `now` stops working. `days` of 0 or less means it never expires. */
export function shareExpiry(now: Date, days: number = SHARE_DEFAULT_DAYS): string | null {
  return days > 0 ? new Date(now.getTime() + days * 86_400_000).toISOString() : null;
}

export type ShareLinkState = 'active' | 'expired' | 'revoked';

export function shareLinkState(link: { deleted_at: string | null; expires_at: string | null }, now: Date): ShareLinkState {
  if (link.deleted_at) return 'revoked';
  if (link.expires_at && Date.parse(link.expires_at) <= now.getTime()) return 'expired';
  return 'active';
}

// ─── the page ───────────────────────────────────────────────────────────────

export interface ShareItem {
  date: LocalDate;
  label: string;
  /** Always positive: what this item is worth to the balance. */
  amount: Minor;
  /** Loans carry the day they are due. */
  due_on: LocalDate | null;
}

export interface ShareMember {
  name: string;
  /** Positive = the group owes them. */
  net: Minor;
  is_owner: boolean;
}

export interface ShareStep {
  from: string;
  to: string;
  amount: Minor;
  /** True when the owner receives it: only these get a pay button. */
  to_owner: boolean;
}

export interface ShareExpense {
  date: LocalDate;
  label: string;
  amount: Minor;
  paid_by: string;
}

export interface SharePayload {
  kind: 'person' | 'group';
  /** The person's or the group's name. */
  title: string;
  emoji: string | null;
  color: ColorName;
  currency: string;
  time_zone: string;
  owner: { name: string | null; upi_id: string | null; upi_name: string | null };
  /** ISO instant the page was built. */
  as_of: string;
  expires_at: string | null;
  /** Person pages: positive = they owe the owner, negative = the owner owes them. */
  balance: Minor | null;
  /** Person pages: what makes up the balance, newest first. */
  items: ShareItem[];
  /** Group pages. */
  members: ShareMember[];
  plan: ShareStep[];
  expenses: ShareExpense[];
}

export interface ShareProfile {
  display_name: string | null;
  upi_id: string | null;
  upi_name: string | null;
  base_currency: string;
  timezone: string;
}

type PageTxn = Pick<
  Transaction,
  'id' | 'kind' | 'amount' | 'amount_base' | 'my_share' | 'paid_by_person_id' | 'group_id' | 'occurred_at' | 'payee' | 'note' | 'deleted_at'
>;
type PageShare = Pick<Share, 'transaction_id' | 'person_id' | 'amount' | 'deleted_at'>;
type PageSettlement = Pick<Settlement, 'id' | 'kind' | 'from_person_id' | 'to_person_id' | 'amount' | 'occurred_at' | 'note' | 'group_id' | 'due_on' | 'deleted_at'>;

const MAX_ITEMS = 40;

function base(kind: SharePayload['kind'], title: string, emoji: string | null, color: ColorName, profile: ShareProfile, now: Date, expires_at: string | null): SharePayload {
  return {
    kind,
    title,
    emoji,
    color,
    currency: profile.base_currency,
    time_zone: profile.timezone,
    owner: { name: profile.display_name, upi_id: profile.upi_id, upi_name: profile.upi_name },
    as_of: now.toISOString(),
    expires_at,
    balance: null,
    items: [],
    members: [],
    plan: [],
    expenses: [],
  };
}

const labelOf = (t: Pick<Transaction, 'payee' | 'note'>, fallback: string) => t.payee || t.note || fallback;

/** A person's page: the balance and the entries behind it. `txns` and `shares` may be just that person's. */
export function buildPersonPage(args: {
  person: { id: string; name: string; emoji: string | null; color: ColorName };
  profile: ShareProfile;
  txns: PageTxn[];
  shares: PageShare[];
  settlements: PageSettlement[];
  now: Date;
  expires_at: string | null;
}): SharePayload {
  const { person, profile, now } = args;
  const entries = personLedger(person.id, args.txns, args.shares, args.settlements);
  const balance = entries[0]?.after ?? 0;
  const out = base('person', person.name, person.emoji, person.color, profile, now, args.expires_at);
  out.balance = balance;
  out.items = openItems(entries, balance)
    .slice(0, MAX_ITEMS)
    .map(({ entry, open }) => ({
      date: localDateOf(entry.at, profile.timezone),
      label: entry.label || (entry.source === 'settlement' ? (entry.kind === 'borrowed' ? 'Borrowed' : 'Lent') : 'Shared expense'),
      amount: open,
      due_on: entry.due_on,
    }));
  return out;
}

/** A group's page: everyone's net, the fewest payments to settle, and the expenses. */
export function buildGroupPage(args: {
  group: { id: string; name: string; emoji: string | null; color: ColorName };
  /** The other members; the owner is always in the group. */
  members: Array<{ id: string; name: string }>;
  profile: ShareProfile;
  txns: PageTxn[];
  shares: PageShare[];
  settlements: PageSettlement[];
  now: Date;
  expires_at: string | null;
}): SharePayload {
  const { group, profile, now } = args;
  const ownerName = profile.display_name?.trim() || 'The organiser';
  const names = new Map<string, string>([[GROUP_ME, ownerName], ...args.members.map((m): [string, string] => [m.id, m.name])]);
  const nets = groupNets(group.id, args.txns, args.shares, args.settlements);

  const out = base('group', group.name, group.emoji, group.color, profile, now, args.expires_at);
  out.members = [GROUP_ME, ...args.members.map((m) => m.id)].map((id) => ({ name: names.get(id)!, net: nets.get(id) ?? 0, is_owner: id === GROUP_ME }));
  out.plan = simplifyDebts(nets)
    .filter((t) => names.has(t.from) && names.has(t.to))
    .map((t) => ({ from: names.get(t.from)!, to: names.get(t.to)!, amount: t.amount, to_owner: t.to === GROUP_ME }));
  out.expenses = args.txns
    .filter((t) => !t.deleted_at && t.kind === 'expense' && t.group_id === group.id)
    .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : a.occurred_at > b.occurred_at ? -1 : 0))
    .slice(0, MAX_ITEMS)
    .map((t) => ({
      date: localDateOf(t.occurred_at, profile.timezone),
      label: labelOf(t, 'Shared expense'),
      amount: t.amount_base,
      paid_by: names.get(t.paid_by_person_id ?? GROUP_ME) ?? 'Someone',
    }));
  return out;
}

/** The text that goes with the link when it is sent. Amounts are left out when `amountText` is null (Hide amounts is on). */
export function shareMessage(args: { name: string; balance: Minor; amountText: string | null; url: string }): string {
  const { name, balance, amountText, url } = args;
  const hello = `Hi ${name}`;
  if (balance === 0) return `${hello}, we're all square. Here's the full picture: ${url}`;
  if (!amountText) return `${hello}, here is where we stand and how to settle up: ${url}`;
  return balance > 0
    ? `${hello}, you owe me ${amountText}. The details and a pay button are here: ${url}`
    : `${hello}, I owe you ${amountText}. The details are here: ${url}`;
}
