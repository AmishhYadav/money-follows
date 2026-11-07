import { useEffect, useMemo, useState } from 'react';
import { Screen, Section, Card, Pill } from '@/ui/Screen';
import { TextArea } from '@/ui/Controls';
import { Button } from '@/ui/Button';
import { Amount } from '@/ui/Amount';
import { Icon } from '@/ui/icons';
import { parseSms } from '@core/sms';
import { smsHash } from '@core/dedupe';
import {
  captureEndpointUrls,
  captureSmsToInbox,
  ensureShortcutKey,
  readStoredShortcutKey,
  type StoredShortcutKey,
} from './keys';

const SAMPLE_SMS_LIST: Array<{ label: string; body: string }> = [
  {
    label: 'HDFC Credit Card',
    body: 'Rs.240.00 spent on HDFC Bank Card ending 4821 at SWIGGY on 07-11-2026. Avl Lmt: Rs.1,42,000.00.',
  },
  {
    label: 'SBI UPI debit',
    body: 'Dear UPI user A/C X1234 debited by 350.0 on date 07Nov26 trf to ZOMATO Refno 431298765432. If not u? call 1800111109.',
  },
  {
    label: 'ICICI UPI debit',
    body: 'ICICI Bank Acct XX123 debited for Rs 180.00 on 07-Nov-26; BENGALURU METRO credited. UPI:431211223344.',
  },
  {
    label: 'Axis Salary credit',
    body: 'INR 85,000.00 credited to A/c no. XX7890 on 07-11-2026 by NEFT from ACME TECHNOLOGIES. Avl Bal: INR 1,12,400.00.',
  },
  {
    label: 'OTP (rejected)',
    body: '482910 is your OTP for transaction of Rs. 2,400.00 on HDFC Bank Card. Do not share this OTP with anyone.',
  },
];

const FOUR_STEPS = [
  {
    step: '1',
    title: 'Create a Personal Automation',
    detail:
      'Open the Shortcuts app on your iPhone, switch to the Automation tab at the bottom, tap +, and choose Message.',
  },
  {
    step: '2',
    title: 'Filter by banking keywords',
    detail:
      'Under Message Contains, add "debited", "credited", "spent", and "sent". Leave Sender blank so all bank headers match.',
  },
  {
    step: '3',
    title: 'Choose Run Immediately',
    detail:
      'Select Run Immediately (iOS 17+) so entries land quietly in your inbox without waiting for a confirmation tap.',
  },
  {
    step: '4',
    title: 'Send to Money Follows',
    detail:
      'Select New Blank Automation → add "Get Contents of URL", paste the SMS endpoint URL below, set Method to POST, and add JSON key "sms" set to Shortcut Input.',
  },
];

export function SmsSetup() {
  const [keyState, setKeyState] = useState<StoredShortcutKey | null>(() =>
    readStoredShortcutKey(),
  );
  const [sampleSms, setSampleSms] = useState(SAMPLE_SMS_LIST[0].body);
  const [copied, setCopied] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!keyState) {
      void ensureShortcutKey().then(setKeyState);
    }
  }, [keyState]);

  const smsUrl = useMemo(
    () => captureEndpointUrls(keyState?.key).smsUrl,
    [keyState?.key],
  );

  const parsed = useMemo(() => parseSms(sampleSms), [sampleSms]);
  const hashPreview = useMemo(
    () => (sampleSms.trim() ? smsHash(sampleSms).slice(0, 16) : ''),
    [sampleSms],
  );

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(smsUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleSaveSample = () => {
    const txn = captureSmsToInbox(sampleSms);
    if (txn) {
      setSavedMsg(`Added "${txn.payee}" to your inbox for review.`);
      setTimeout(() => setSavedMsg(null), 3500);
    }
  };

  return (
    <Screen
      title="SMS capture setup"
      subtitle="Automatic bank, card, and UPI parsing"
      back
    >
      <Section
        title="4-step iPhone setup"
        subtitle="Uses Apple’s on-device Personal Automation — no third-party SMS reader app needed"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {FOUR_STEPS.map((item) => (
            <Card key={item.step}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 'var(--r-pill)',
                    background: 'var(--accent-soft)',
                    color: 'var(--accent-ink)',
                    fontWeight: 600,
                    fontSize: 'var(--text-sm)',
                    display: 'grid',
                    placeItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  {item.step}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
                    {item.title}
                  </div>
                  <div
                    style={{
                      fontSize: 'var(--text-sm)',
                      color: 'var(--ink-secondary)',
                      lineHeight: 1.45,
                    }}
                  >
                    {item.detail}
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </Section>

      <Section
        title="SMS endpoint URL"
        subtitle="Paste this into the Get Contents of URL action (POST with JSON field sms)"
      >
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--r-md)',
                background: 'var(--bg-sunken)',
                fontFamily: 'var(--font-mono)',
                fontSize: 'var(--text-xs)',
                wordBreak: 'break-all',
              }}
            >
              {smsUrl}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                Raw SMS text is never stored — only parsed fields and a SHA-256 hash.
              </span>
              <Button
                size="sm"
                variant="secondary"
                icon={<Icon name="copy" size={15} />}
                onClick={handleCopyUrl}
              >
                {copied ? 'Copied' : 'Copy URL'}
              </Button>
            </div>
          </div>
        </Card>
      </Section>

      <Section
        title="Paste a sample SMS to test"
        subtitle="Verify how HDFC, SBI, ICICI, Axis, Kotak, cards, and UPI alerts are parsed"
      >
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {SAMPLE_SMS_LIST.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setSampleSms(s.body)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 'var(--r-pill)',
                    border: '1px solid var(--border-subtle)',
                    background:
                      sampleSms === s.body ? 'var(--accent-soft)' : 'var(--bg-sunken)',
                    color:
                      sampleSms === s.body ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                    fontSize: 'var(--text-xs)',
                    cursor: 'pointer',
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <TextArea
              label="Sample SMS text"
              rows={3}
              value={sampleSms}
              onChange={(e) => setSampleSms(e.target.value)}
              placeholder="Paste any bank or UPI SMS here…"
            />

            {parsed ? (
              <div
                style={{
                  padding: 12,
                  borderRadius: 'var(--r-md)',
                  background: 'var(--bg-sunken)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-md)' }}>
                    {parsed.merchant || parsed.vpa || 'Transaction detected'}
                  </div>
                  <Amount
                    value={parsed.amount}
                    kind={parsed.direction === 'credit' ? 'income' : 'expense'}
                    sign={parsed.direction === 'credit' ? 'always' : 'auto'}
                    size="md"
                    weight={600}
                  />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <Pill tone={parsed.direction === 'credit' ? 'positive' : 'neutral'}>
                    {parsed.direction}
                  </Pill>
                  {parsed.accountHint.institution && (
                    <Pill>{parsed.accountHint.institution}</Pill>
                  )}
                  {parsed.accountHint.type && (
                    <Pill>{parsed.accountHint.type.replace('_', ' ')}</Pill>
                  )}
                  {parsed.last4 && <Pill>ending {parsed.last4}</Pill>}
                  {parsed.accountHint.mode && (
                    <Pill>{parsed.accountHint.mode.toUpperCase()}</Pill>
                  )}
                  {parsed.ref && <Pill>ref {parsed.ref}</Pill>}
                  {parsed.vpa && <Pill>{parsed.vpa}</Pill>}
                </div>

                {parsed.balance !== null && (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                    Available balance detected: <Amount value={parsed.balance} size="xs" />
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: 4,
                  }}
                >
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 'var(--text-xs)',
                      color: 'var(--ink-muted)',
                    }}
                  >
                    sha256: {hashPreview}…
                  </span>
                  <Button size="sm" variant="primary" onClick={handleSaveSample}>
                    Send test to inbox
                  </Button>
                </div>

                {savedMsg && (
                  <div
                    role="status"
                    style={{ fontSize: 'var(--text-xs)', color: 'var(--pos-ink)' }}
                  >
                    {savedMsg}
                  </div>
                )}
              </div>
            ) : (
              <div
                style={{
                  padding: 12,
                  borderRadius: 'var(--r-md)',
                  background: 'var(--bg-sunken)',
                  fontSize: 'var(--text-sm)',
                  color: 'var(--ink-secondary)',
                }}
              >
                Ignored — this message looks like an OTP, promotional offer, bill reminder, or does not contain a clear debit/credit direction.
              </div>
            )}
          </div>
        </Card>
      </Section>
    </Screen>
  );
}

export default SmsSetup;
