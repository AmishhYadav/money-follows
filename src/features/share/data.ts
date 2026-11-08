// Share links: the private /s/<token> page a friend opens to see what they owe and pay. A link
// belongs to one person or one group, expires (30 days unless chosen otherwise) and can be revoked.

import { useMemo } from 'react';
import { SHARE_DEFAULT_DAYS, SHARE_TOKEN_BYTES, shareExpiry, shareLinkState, shareTokenFromBytes } from '@core/sharepage.ts';
import type { ShareLink } from '@core/types.ts';
import { useTable } from '@/data/hooks';
import { patch, put, remove, rowBase, useDB } from '@/data/store';

export type ShareTarget = { kind: 'person'; id: string } | { kind: 'group'; id: string };

/** A fresh 22-character URL-safe token from the browser's random source. */
export function newShareToken(): string {
  return shareTokenFromBytes(crypto.getRandomValues(new Uint8Array(SHARE_TOKEN_BYTES)));
}

/** Where the page lives, for the browser the owner is using (production: money-follows-nu.vercel.app). */
export const shareUrl = (token: string): string => `${window.location.origin}/s/${token}`;

const matches = (l: ShareLink, t: ShareTarget) => (t.kind === 'person' ? l.kind === 'person' && l.person_id === t.id : l.kind === 'group' && l.group_id === t.id);

/** The newest link for a person or group that still works, if any. */
export function activeLink(links: Iterable<ShareLink>, target: ShareTarget, now: Date): ShareLink | null {
  let best: ShareLink | null = null;
  for (const l of links) {
    if (!matches(l, target) || shareLinkState(l, now) !== 'active') continue;
    if (!best || (l.created_at ?? '') > (best.created_at ?? '')) best = l;
  }
  return best;
}

export function useShareLink(target: ShareTarget): ShareLink | null {
  const rows = useTable('share_links');
  return useMemo(() => activeLink(Object.values(rows), target, new Date()), [rows, target.kind, target.id]);
}

export function createShareLink(target: ShareTarget, days: number = SHARE_DEFAULT_DAYS, now: Date = new Date()): ShareLink {
  const row: ShareLink = {
    ...rowBase(),
    kind: target.kind,
    person_id: target.kind === 'person' ? target.id : null,
    group_id: target.kind === 'group' ? target.id : null,
    token: newShareToken(),
    expires_at: shareExpiry(now, days),
    view_count: 0,
    last_viewed_at: null,
    created_at: now.toISOString(),
  };
  put('share_links', row);
  return row;
}

/** Change when a link stops working (0 days = never). */
export function setShareExpiry(id: string, days: number, now: Date = new Date()): void {
  patch('share_links', id, { expires_at: shareExpiry(now, days) });
}

/** Revoke: the page stops working at once. Undo is `restore('share_links', id)`. */
export function revokeShareLink(id: string): string | null {
  return remove('share_links', id);
}

export const hasLink = (target: ShareTarget): boolean => activeLink(Object.values(useDB.getState().rows.share_links), target, new Date()) !== null;
