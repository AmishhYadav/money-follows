import { useState } from 'react';
import { Card } from '@/ui/Card';
import { Button } from '@/ui/Button';
import { Amount } from '@/ui/Amount';
import { Glyph } from '@/ui/icons';
import { useLedger, useProfile } from '@/data/hooks';
import { parseSms } from '@core/sms';
import { smsHash, dedupeKey, isDuplicate } from '@core/dedupe';
import { todayISO } from '@core/dates';
import { parseQuickText } from '@core/quicktext';
import type { Transaction } from '@core/types';
import { remove } from '@/data/store';
import { toast } from '@/ui/Toast';
import { captureQuickTextToInbox, captureSmsToInbox } from './keys';

const DISMISSED_HASH_KEY = 'mf:clipboard-dismissed';

export interface ClipboardCandidate {
  kind: 'sms' | 'text';
  /** Kept in component memory only; never written to storage or sent before Add is pressed. */
  rawText: string;
  hash: string;
  amount: number;
  direction: 'expense' | 'income';
  payee: string;
  subtitle: string;
}

export function detectClipboardCandidate(raw: string, existingTxns: Transaction[], today = todayISO(), timeZone = 'UTC'): ClipboardCandidate | null {
  const text = raw.trim();
  if (text.length < 4 || text.length > 1000) return null;
  const hash = smsHash(text);
  try {
    if (localStorage.getItem(DISMISSED_HASH_KEY) === hash) return null;
  } catch {
    // Local storage is optional.
  }

  const sms = parseSms(text);
  if (sms) {
    const dedupe = sms.ref ? (sms.accountHint.mode === 'upi' || sms.vpa ? `upi:${sms.ref}` : `ref:${sms.ref}`) : `sms:${hash.slice(0, 32)}`;
    const direction = sms.direction === 'credit' ? 'income' : 'expense';
    const payee = sms.merchant || sms.vpa || (direction === 'income' ? 'Bank credit' : 'Card / UPI spend');
    if (isDuplicate({ dedupe_key: dedupe, sms_hash: hash, amount: sms.amount, date: today, kind: direction, payee }, existingTxns, timeZone)) return null;
    return {
      kind: 'sms', rawText: text, hash, amount: sms.amount, direction, payee,
      subtitle: [sms.accountHint.institution, sms.last4 ? `ending ${sms.last4}` : null, sms.accountHint.mode?.toUpperCase()].filter(Boolean).join(' · ') || 'Bank SMS',
    };
  }

  if (/(?:₹|\brs\.?|\binr)\s*\d/i.test(text) && text.length <= 120) {
    const quick = parseQuickText(text, { today });
    if (quick && quick.kind !== 'transfer') {
      const key = dedupeKey({ amount: quick.amount, direction: quick.kind, date: quick.date, payee: quick.payee, note: quick.note });
      if (isDuplicate({ dedupe_key: key, amount: quick.amount, date: quick.date, kind: quick.kind, payee: quick.payee }, existingTxns, timeZone)) return null;
      return { kind: 'text', rawText: text, hash, amount: quick.amount, direction: quick.kind, payee: quick.payee || 'Entry', subtitle: 'Amount found in copied text' };
    }
  }
  return null;
}

export function ClipboardAssist() {
  const { txns } = useLedger();
  const profile = useProfile();
  const [candidate, setCandidate] = useState<ClipboardCandidate | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const inspectClipboard = async () => {
    setMessage(null);
    setCandidate(null);
    if (!navigator.clipboard?.readText) {
      setMessage('Clipboard access is unavailable here. You can still add the text in Quick Add.');
      return;
    }
    setChecking(true);
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        setMessage('The clipboard is empty.');
      } else {
        const found = detectClipboardCandidate(text, txns, todayISO(profile?.timezone), profile?.timezone ?? 'UTC');
        if (found) setCandidate(found);
        else setMessage('No new bank message or amount was found.');
      }
    } catch {
      setMessage('Clipboard permission was not granted. Paste the text into Quick Add instead.');
    } finally {
      setChecking(false);
    }
  };

  const dismiss = () => {
    if (!candidate) return;
    try { localStorage.setItem(DISMISSED_HASH_KEY, candidate.hash); } catch { /* optional */ }
    setCandidate(null);
  };

  const accept = () => {
    if (!candidate) return;
    const txn = candidate.kind === 'sms' ? captureSmsToInbox(candidate.rawText) : captureQuickTextToInbox(candidate.rawText);
    setCandidate(null);
    if (!txn) {
      setMessage('That one is already in your inbox.');
      return;
    }
    setMessage('Added to your review inbox.');
    toast('Added to your review inbox', { action: { label: 'Undo', run: () => void remove('transactions', txn.id) } });
  };

  return (
    <Card className="mb-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-ink-2"><Glyph name="sparkle" size={18} /></span>
          <div className="min-w-0">
            <div className="text-body font-medium">Add copied bank text</div>
            <div className="text-footnote text-ink-2">Clipboard is checked only when you tap the button.</div>
          </div>
        </div>
        {!candidate ? <Button size="sm" variant="tinted" loading={checking} onClick={() => void inspectClipboard()}>Check clipboard</Button> : null}
      </div>
      {message ? <p className="mt-3 text-footnote text-ink-2" role="status">{message}</p> : null}
      {candidate ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3">
          <div className="min-w-0">
            <div className="truncate text-body font-medium">{candidate.payee}</div>
            <div className="text-footnote text-ink-2">{candidate.subtitle}</div>
          </div>
          <div className="flex items-center gap-2">
            <Amount value={candidate.amount} kind={candidate.direction} size="body" />
            <Button size="sm" variant="primary" onClick={accept}>Add</Button>
            <Button size="sm" variant="plain" aria-label="Dismiss clipboard suggestion" onClick={dismiss}><Glyph name="x" size={15} /></Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

export default ClipboardAssist;
