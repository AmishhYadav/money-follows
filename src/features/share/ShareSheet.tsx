// Send a friend their balance: a message with a private link to a read-only page (what they owe,
// what for, and a button to pay by UPI). They install nothing. The link expires, can be extended,
// and can be stopped at any time.

import { useState } from 'react';
import { ArrowSquareOut, Copy, Link as LinkIcon, PaperPlaneTilt, ShareNetwork, Trash } from '@phosphor-icons/react';
import { fmtDateLong, plural } from '@core/format.ts';
import { localDateOf } from '@core/dates.ts';
import { SHARE_DEFAULT_DAYS, shareMessage } from '@core/sharepage.ts';
import type { Group, Minor, Person } from '@core/types.ts';
import { useTimeZone } from '@/data/hooks';
import { restore } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Section, Row } from '@/ui/List';
import { ActionSheet, Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { NativeSelect } from '../accounts/Form';
import { PersonAvatar } from '../people/PersonAvatar';
import { createShareLink, revokeShareLink, setShareExpiry, shareUrl, useShareLink, type ShareTarget } from './data';

const EXPIRY_CHOICES = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 0, label: 'No expiry' },
];

export type ShareSubject = { kind: 'person'; person: Person; balance: Minor } | { kind: 'group'; group: Group };

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ShareSheet({ open, onClose, subject }: { open: boolean; onClose: () => void; subject: ShareSubject }) {
  const money = useMoneyText();
  const hidden = usePrefs((s) => s.hideAmounts);
  const tz = useTimeZone();
  const target: ShareTarget = subject.kind === 'person' ? { kind: 'person', id: subject.person.id } : { kind: 'group', id: subject.group.id };
  const link = useShareLink(target);
  const [days, setDays] = useState(SHARE_DEFAULT_DAYS);
  const [confirmStop, setConfirmStop] = useState(false);
  const [copied, setCopied] = useState(false);
  const [extend, setExtend] = useState(false);

  const name = subject.kind === 'person' ? subject.person.name : subject.group.name;
  /** The words that go with a link. With Hide amounts on, the amount is left out. */
  const messageFor = (url: string) =>
    subject.kind === 'person'
      ? shareMessage({ name: subject.person.name.split(/\s+/)[0], balance: subject.balance, amountText: hidden ? null : money(Math.abs(subject.balance)), url })
      : `Here is where ${name} stands and how to settle up: ${url}`;
  const message = messageFor(link ? shareUrl(link.token) : '…');

  const ensureLink = () => link ?? createShareLink(target, days);

  const send = async () => {
    haptic();
    const made = ensureLink();
    const text = messageFor(shareUrl(made.token));
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ text });
        return;
      } catch (e) {
        if ((e as DOMException).name === 'AbortError') return; // closed the share sheet: nothing went wrong
      }
    }
    if (await copyText(text)) toast('Message copied. Paste it into WhatsApp or Messages.', { tone: 'info' });
    else toast('Could not share from here. Copy the link instead.', { tone: 'error' });
  };

  const copyLink = async () => {
    haptic();
    const made = ensureLink();
    if (await copyText(shareUrl(made.token))) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } else toast('Could not copy. Press and hold the link to copy it.', { tone: 'error' });
  };

  const stop = () => {
    if (!link) return;
    const stamp = revokeShareLink(link.id);
    haptic('warning');
    // Offline, the revoke is only queued: the page keeps opening until it reaches the server.
    const live = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (stamp)
      toast(live ? 'Link stopped. The page no longer opens.' : 'Link stopped here. It stops working once you are back online and synced.', {
        action: { label: 'Undo', run: () => restore('share_links', link.id) },
      });
  };

  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

  return (
    <>
      <Sheet open={open} onClose={onClose} size="large" title="Share balance" leading={<SheetButton onClick={onClose}>Close</SheetButton>}>
        <div className="space-y-5 px-4 pt-2 pb-6">
          <div className="flex items-center gap-3 px-1">
            {subject.kind === 'person' ? <PersonAvatar person={subject.person} size={44} /> : <span className="grid size-11 place-items-center rounded-full bg-surface-2 text-xl" aria-hidden>{subject.group.emoji ?? '👥'}</span>}
            <div className="min-w-0">
              <p className="truncate text-headline font-semibold">{name}</p>
              <p className="text-footnote text-ink-2">Gets a private page. They do not need the app.</p>
            </div>
          </div>

          <div className="card p-4">
            <p className="text-footnote font-medium text-ink-2">Message</p>
            <p className="mt-1.5 text-body break-words whitespace-pre-wrap" data-testid="share-message">
              {message}
            </p>
          </div>

          <div className="space-y-2">
            <Button size="lg" block icon={typeof navigator.share === 'function' ? <ShareNetwork size={19} weight="bold" aria-hidden /> : <PaperPlaneTilt size={19} weight="bold" aria-hidden />} onClick={send}>
              {typeof navigator.share === 'function' ? 'Send message' : 'Copy message'}
            </Button>
            <Button variant="tinted" block icon={<Copy size={18} aria-hidden />} onClick={copyLink} aria-live="polite">
              {copied ? 'Link copied' : 'Copy link'}
            </Button>
            {offline ? <p className="px-2 text-center text-footnote text-ink-2">You are offline. The page opens once your latest changes sync.</p> : null}
          </div>

          {link ? (
            <Section footer={link.view_count ? `Opened ${plural(link.view_count, 'time')}${link.last_viewed_at ? `, last on ${fmtDateLong(localDateOf(link.last_viewed_at, tz))}` : ''}.` : 'Not opened yet.'}>
              <Row title="Works until" detail={link.expires_at ? fmtDateLong(localDateOf(link.expires_at, tz)) : 'You stop it'} chevron onClick={() => setExtend(true)} />
              <Row title="See their page" icon={<ArrowSquareOut size={17} aria-hidden />} onClick={() => window.open(shareUrl(link.token), '_blank', 'noopener')} />
            </Section>
          ) : (
            <Section footer="The link is made when you send it, and works for the time you choose.">
              <label className="row flex min-h-11 items-center gap-3 pr-4 pl-4">
                <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5">
                  <span className="flex-1 text-body">Link works for</span>
                  <NativeSelect value={String(days)} onChange={(e) => setDays(Number(e.target.value))} aria-label="How long the link works">
                    {EXPIRY_CHOICES.map((c) => (
                      <option key={c.days} value={c.days}>
                        {c.label}
                      </option>
                    ))}
                  </NativeSelect>
                </span>
              </label>
            </Section>
          )}

          {link ? (
            <Button variant="destructive-plain" block icon={<Trash size={17} aria-hidden />} onClick={() => setConfirmStop(true)}>
              Stop sharing
            </Button>
          ) : (
            <p className="flex items-center justify-center gap-1.5 text-footnote text-ink-3">
              <LinkIcon size={13} aria-hidden /> Nothing is shared until you send it.
            </p>
          )}
        </div>
      </Sheet>
      <ActionSheet
        open={extend}
        onClose={() => setExtend(false)}
        title="Keep the link working for"
        message="Counted from today."
        actions={EXPIRY_CHOICES.map((c) => ({
          label: c.label,
          onSelect: () => {
            if (link) setShareExpiry(link.id, c.days);
            toast(c.days ? `Link works for ${c.label}` : 'Link works until you stop it', { tone: 'info' });
          },
        }))}
      />
      <ActionSheet
        open={confirmStop}
        onClose={() => setConfirmStop(false)}
        title={`Stop sharing with ${name}?`}
        message={offline ? 'Their page stops opening once your changes sync. You can undo this, or send a new link any time.' : 'Their page stops opening right away. You can undo this, or send a new link any time.'}
        actions={[{ label: 'Stop sharing', tone: 'destructive', onSelect: stop }]}
      />
    </>
  );
}
