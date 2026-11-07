import { useCallback, useEffect, useState } from 'react';
import { Card, Pill } from '@/ui/Screen';
import { Button } from '@/ui/Button';
import { Amount } from '@/ui/Amount';
import { Icon } from '@/ui/icons';
import { useProfile, useTransactions } from '@/data/hooks';
import { parseSms } from '@core/sms';
import { parseQuickText } from '@core/quicktext';
import { dedupeKey, isDuplicate, smsHash } from '@core/dedupe';
import { todayISO } from '@core/dates';
import { captureQuickTextToInbox, captureSmsToInbox } from './keys';

const DISMISSED_HASH_KEY = 'mf:clipboard-dismissed';

export interface ClipboardCandidate {
  kind: 'sms' | 'text';
  rawText: string;
  hash: string;
  amount: number;
  direction: 'expense' | 'income';
  payee: string;
  subtitle: string;
}

export function detectClipboardCandidate(
  raw: string,
  existingTxns: ReturnType<typeof useTransactions>,
): ClipboardCandidate | null {
  const trimmed = raw.trim();
  if (trimmed.length < 4 || trimmed.length > 1000) return null;

  const hash = smsHash(trimmed);
  try {
    const dismissed = localStorage.getItem(DISMISSED_HASH_KEY);
    if (dismissed === hash) return null;
  } catch {
    // ignore
  }

  const today = todayISO();

  // 1. Check if it's a valid bank / card / UPI SMS
  const sms = parseSms(trimmed);
  if (sms) {
    const dKey = sms.ref
      ? sms.accountHint.mode === 'upi' || sms.vpa
        ? `upi:${sms.ref}`
        : `ref:${sms.ref}`
      : `sms:${hash.slice(0, 32)}`;
    const direction = sms.direction === 'credit' ? 'income' : 'expense';
    const payee = sms.merchant || sms.vpa || (direction === 'income' ? 'Bank credit' : 'Card / UPI spend');

    if (
      isDuplicate(
        {
          dedupe_key: dKey,
          sms_hash: hash,
          amount: sms.amount,
          date: today,
          kind: direction,
          payee,
        },
        existingTxns,
      )
    ) {
      return null;
    }

    return {
      kind: 'sms',
      rawText: trimmed,
      hash,
      amount: sms.amount,
      direction,
      payee,
      subtitle: [
        sms.accountHint.institution,
        sms.last4 ? `ending ${sms.last4}` : null,
        sms.accountHint.mode?.toUpperCase(),
      ]
        .filter(Boolean)
        .join(' · ') || 'Bank SMS on clipboard',
    };
  }

  // 2. Check if it's a short phrase containing an explicit ₹ / Rs / INR amount
  if (/(?:₹|\brs\.?|\binr)\s*\d/i.test(trimmed) && trimmed.length <= 120) {
    const quick = parseQuickText(trimmed, { today });
    if (quick && quick.kind !== 'transfer') {
      const dKey = dedupeKey({
        amount: quick.amount,
        direction: quick.kind,
        date: quick.date,
        payee: quick.payee,
        note: quick.note,
      });
      if (
        isDuplicate(
          {
            dedupe_key: dKey,
            amount: quick.amount,
            date: quick.date,
            kind: quick.kind,
            payee: quick.payee,
          },
          existingTxns,
        )
      ) {
        return null;
      }
      return {
        kind: 'text',
        rawText: trimmed,
        hash,
        amount: quick.amount,
        direction: quick.kind,
        payee: quick.payee || 'Clipboard entry',
        subtitle: 'Amount found on clipboard',
      };
    }
  }

  return null;
}

export function ClipboardAssist({ forceEnabled = false }: { forceEnabled?: boolean }) {
  const profile = useProfile();
  const txns = useTransactions();
  const enabled = forceEnabled || Boolean(profile?.settings?.clipboard_assist);

  const [candidate, setCandidate] = useState<ClipboardCandidate | null>(null);

  const inspectClipboard = useCallback(async () => {
    if (!enabled) return;
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const found = detectClipboardCandidate(text, txns);
      setCandidate(found);
    } catch {
      // Clipboard permission not granted or document not focused — fail silently
    }
  }, [enabled, txns]);

  useEffect(() => {
    if (!enabled) {
      setCandidate(null);
      return;
    }
    void inspectClipboard();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void inspectClipboard();
      }
    };
    window.addEventListener('focus', inspectClipboard);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', inspectClipboard);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, inspectClipboard]);

  if (!enabled || !candidate) return null;

  const handleDismiss = () => {
    try {
      localStorage.setItem(DISMISSED_HASH_KEY, candidate.hash);
    } catch {
      // ignore
    }
    setCandidate(null);
  };

  const handleAccept = () => {
    if (candidate.kind === 'sms') {
      captureSmsToInbox(candidate.rawText);
    } else {
      captureQuickTextToInbox(candidate.rawText);
    }
    handleDismiss();
  };

  return (
    <Card
      style={{
        border: '1px solid var(--accent)',
        background: 'var(--bg-elevated)',
        marginBottom: 12,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 'var(--r-md)',
              background: 'var(--accent-soft)',
              color: 'var(--accent-ink)',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <Icon name="sparkle" size={18} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  fontWeight: 600,
                  fontSize: 'var(--text-base)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {candidate.payee}
              </span>
              <Pill tone="accent">Clipboard</Pill>
            </div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
              {candidate.subtitle}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <Amount
            value={candidate.amount}
            kind={candidate.direction}
            size="sm"
            weight={600}
          />
          <Button size="sm" variant="primary" onClick={handleAccept}>
            Add
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Dismiss clipboard suggestion"
            onClick={handleDismiss}
          >
            <Icon name="close" size={15} />
          </Button>
        </div>
      </div>
    </Card>
  );
}

export default ClipboardAssist;
