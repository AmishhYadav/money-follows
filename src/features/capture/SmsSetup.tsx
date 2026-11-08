import { useMemo, useState } from 'react';
import { Copy, Key, PaperPlaneTilt, ProhibitInset } from '@phosphor-icons/react';
import { remove } from '@/data/store';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { TextArea } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { toast } from '@/ui/Toast';
import { Block, Chip, CodeBlock, Pill, StepRow } from './feature-ui';
import { parseSms } from '@core/sms';
import { smsHash } from '@core/dedupe';
import { captureEndpointUrls, captureSmsToInbox } from './keys';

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
    step: 1,
    title: 'Create a Personal Automation',
    detail:
      'Open the Shortcuts app on your iPhone, switch to the Automation tab at the bottom, tap +, and choose Message.',
  },
  {
    step: 2,
    title: 'Filter by banking keywords',
    detail:
      'Under Message Contains, add "debited", "credited", "spent", and "sent". Leave Sender blank so all bank headers match.',
  },
  {
    step: 3,
    title: 'Choose Run Immediately',
    detail:
      'Select Run Immediately (iOS 17+) so entries land quietly in your inbox without waiting for a confirmation tap.',
  },
  {
    step: 4,
    title: 'Send to Money Follows',
    detail:
      'Select New Blank Automation → add "Get Contents of URL", paste the SMS endpoint URL below, set Method to POST, add JSON key "sms" set to Shortcut Input, and add Authorization: Bearer plus your shortcut key in Headers.',
  },
];

export function SmsSetup() {
  const [sampleSms, setSampleSms] = useState(SAMPLE_SMS_LIST[0].body);
  const [copied, setCopied] = useState(false);

  const smsUrl = useMemo(() => captureEndpointUrls().smsUrl, []);

  const parsed = useMemo(() => parseSms(sampleSms), [sampleSms]);
  const hashPreview = useMemo(() => (sampleSms.trim() ? smsHash(sampleSms).slice(0, 16) : ''), [sampleSms]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(smsUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('Could not copy. Press and hold the address to copy it.', { tone: 'error' });
    }
  };

  const handleSaveSample = () => {
    const txn = captureSmsToInbox(sampleSms);
    if (!txn) {
      toast('That message is already in your inbox.', { tone: 'info' });
      return;
    }
    toast(`Added "${txn.payee}" to your review inbox`, {
      action: { label: 'Undo', run: () => void remove('transactions', txn.id) },
    });
  };

  return (
    <Screen title="SMS capture" subtitle="Bank, card and UPI alerts, read on your phone" back="Settings" backTo="/settings">
      <Section
        title="Set up on iPhone"
        footer="Uses Apple's Personal Automation, so no extra SMS app is needed."
      >
        <ol>
          {FOUR_STEPS.map((item) => (
            <StepRow key={item.step} n={item.step} title={item.title}>
              {item.detail}
            </StepRow>
          ))}
        </ol>
      </Section>

      <Section
        title="Address to paste"
        footer="Raw message text is never stored, only the parsed fields and a SHA-256 hash."
      >
        <Block>
          <CodeBlock label="SMS capture address">{smsUrl}</CodeBlock>
          <div>
            <Button size="sm" variant="tinted" icon={<Copy size={15} aria-hidden />} onClick={() => void handleCopyUrl()} aria-live="polite">
              {copied ? 'Copied' : 'Copy address'}
            </Button>
          </div>
        </Block>
        <Row icon={<Key size={17} aria-hidden />} title="Shortcut key" subtitle="Copy it, or make one, on the Shortcuts screen" to="/settings/shortcuts" />
      </Section>

      <Section title="Try a message" footer="Paste a bank alert to see how it is read. Nothing is saved until you send it to your inbox.">
        <Block>
          <div role="group" aria-label="Sample messages" className="flex flex-wrap gap-2">
            {SAMPLE_SMS_LIST.map((sample) => (
              <Chip key={sample.label} selected={sampleSms === sample.body} onClick={() => setSampleSms(sample.body)}>
                {sample.label}
              </Chip>
            ))}
          </div>
          <TextArea
            label="Message text"
            rows={3}
            value={sampleSms}
            onChange={(e) => setSampleSms(e.target.value)}
            placeholder="Paste a bank or UPI message"
          />
        </Block>

        <div className="border-t-[0.5px] border-hairline">
          {parsed ? (
            <Block>
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 text-headline font-semibold break-words">{parsed.merchant || parsed.vpa || 'Transaction found'}</p>
                <Amount value={parsed.amount} kind={parsed.direction === 'credit' ? 'income' : 'expense'} size="title" />
              </div>

              <div className="flex flex-wrap gap-1.5">
                <Pill tone={parsed.direction === 'credit' ? 'positive' : 'neutral'}>{parsed.direction === 'credit' ? 'Money in' : 'Money out'}</Pill>
                {parsed.accountHint.institution ? <Pill>{parsed.accountHint.institution}</Pill> : null}
                {parsed.accountHint.type ? <Pill>{parsed.accountHint.type.replace('_', ' ')}</Pill> : null}
                {parsed.last4 ? <Pill>ending {parsed.last4}</Pill> : null}
                {parsed.accountHint.mode ? <Pill>{parsed.accountHint.mode.toUpperCase()}</Pill> : null}
                {parsed.ref ? <Pill>ref {parsed.ref}</Pill> : null}
                {parsed.vpa ? <Pill>{parsed.vpa}</Pill> : null}
              </div>

              {parsed.balance !== null ? (
                <p className="text-subhead text-ink-2">
                  Balance in the message: <Amount value={parsed.balance} kind="neutral" size="inherit" />
                </p>
              ) : null}

              <p className="font-mono text-footnote break-all text-ink-3">sha256 {hashPreview}…</p>

              <Button variant="primary" icon={<PaperPlaneTilt size={17} weight="bold" aria-hidden />} onClick={handleSaveSample}>
                Send test to inbox
              </Button>
            </Block>
          ) : (
            <Block>
              <p className="flex items-start gap-2 text-subhead text-ink-2">
                <ProhibitInset size={18} className="mt-px shrink-0" aria-hidden />
                <span>Ignored. This looks like a one-time code, an offer or a reminder, or it has no clear debit or credit.</span>
              </p>
            </Block>
          )}
        </div>
      </Section>
    </Screen>
  );
}

export default SmsSetup;
