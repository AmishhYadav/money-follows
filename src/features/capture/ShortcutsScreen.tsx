import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Screen, Section, Card, Pill, List, Row, TextField, Button, Amount, Icon, usePayees, useRules } from './feature-ui';
import {
  useAccounts,
  useCategories,
  useModes,
} from '@/data/hooks';
import { parseQuickText } from '@core/quicktext';
import { applyRules } from '@core/rules';
import { todayISO } from '@core/dates';
import {
  captureEndpointUrls,
  captureQuickTextToInbox,
  ensureShortcutKey,
  generateShortcutKey,
  readStoredShortcutKey,
  revokeShortcutKey,
  type StoredShortcutKey,
} from './keys';

interface ShortcutRecipe {
  id: string;
  title: string;
  subtitle: string;
  trigger: string;
  method: 'POST' | 'GET';
  endpointKey: 'textUrl' | 'smsUrl' | 'summaryUrl';
  sampleBody?: string;
  steps: string[];
}

const RECIPES: ShortcutRecipe[] = [
  {
    id: 'quick-text',
    title: 'Quick text entry',
    subtitle: 'Type "250 chai cash" from Action Button, Back Tap, or Lock Screen.',
    trigger: 'Action Button or Back Tap',
    method: 'POST',
    endpointKey: 'textUrl',
    sampleBody: '{"text": "250 chai cash"}',
    steps: [
      'Open the Shortcuts app on iPhone and tap + to create a new shortcut.',
      'Add "Ask for Input" (Text) with prompt "What did you spend?".',
      'Add "Get Contents of URL", paste the Quick Text URL below, set Method to POST, and add JSON field "text" set to Provided Input.',
      'In Headers, set Authorization to Bearer followed by your shortcut key.',
      'Bind the shortcut to Action Button, Back Tap (Settings → Accessibility → Touch), or a Lock Screen widget.',
    ],
  },
  {
    id: 'sms-automation',
    title: 'Automatic bank & UPI SMS capture',
    subtitle: 'Parses Indian bank, credit card, and UPI alerts in the background.',
    trigger: 'Personal Automation · Message received',
    method: 'POST',
    endpointKey: 'smsUrl',
    sampleBody: '{"sms": "Rs.240.00 spent on HDFC Bank Card ending 4821 at SWIGGY"}',
    steps: [
      'Open Shortcuts → Automation tab → tap + → Message.',
      'Set Message Contains to "debited", "credited", "spent", or "sent", and select Run Immediately.',
      'Add "Get Contents of URL" with the SMS Capture URL below, Method POST, and JSON field "sms" set to Shortcut Input.',
      'In Headers, set Authorization to Bearer followed by your shortcut key.',
    ],
  },
  {
    id: 'siri-summary',
    title: 'Ask Siri "How much did I spend today?"',
    subtitle: 'Speaks today’s spend, month total, and daily safe-to-spend.',
    trigger: '"Hey Siri, Money Follows summary"',
    method: 'GET',
    endpointKey: 'summaryUrl',
    steps: [
      'Create a shortcut named "Money Follows summary".',
      'Add "Get Contents of URL" with the Summary URL below (Method GET).',
      'In Headers, set Authorization to Bearer followed by your shortcut key.',
      'Add "Speak Text" or "Show Result" using Contents of URL.',
    ],
  },
];

const SAMPLE_PHRASES = [
  '250 chai cash',
  'spent 450 on swiggy hdfc #late',
  'income 15000 allowance upi yesterday',
  '1200 groceries icici card',
];

export function ShortcutsScreen() {
  const nav = useNavigate();
  const accounts = useAccounts();
  const categories = useCategories();
  const modes = useModes();
  const payees = usePayees();
  const rules = useRules();

  const [keyState, setKeyState] = useState<StoredShortcutKey | null>(() =>
    readStoredShortcutKey(),
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedRecipe, setExpandedRecipe] = useState<string | null>('quick-text');
  const [testInput, setTestInput] = useState('250 chai cash');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!keyState) {
      void ensureShortcutKey().then(setKeyState);
    }
  }, [keyState]);

  const urls = useMemo(
    () => captureEndpointUrls(),
    [],
  );

  const livePreview = useMemo(() => {
    const parsed = parseQuickText(testInput, {
      today: todayISO(),
      accounts,
      categories,
      modes,
      payees,
    });
    if (!parsed) return null;
    const applied = applyRules(rules, {
      kind: parsed.kind,
      amount: parsed.amount,
      account_id: parsed.accountId,
      category_id: parsed.categoryId,
      mode_id: parsed.modeId,
      payee: parsed.payee,
      note: parsed.note,
      tags: parsed.tags,
      source: 'shortcut',
      needs_review: true,
    });
    const acct = accounts.find((a) => a.id === applied.target.account_id);
    const cat = categories.find((c) => c.id === applied.target.category_id);
    const mode = modes.find((m) => m.id === applied.target.mode_id);
    return {
      parsed,
      final: applied.target,
      matchedRuleCount: applied.matchedRuleIds.length,
      accountName: acct?.name ?? parsed.accountHint ?? 'Default account',
      categoryName: cat?.name ?? 'Uncategorised',
      modeName: mode?.name ?? parsed.modeSlug ?? 'Any mode',
    };
  }, [testInput, accounts, categories, modes, payees, rules]);

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRotateKey = async () => {
    const next = await generateShortcutKey();
    setKeyState(next);
  };

  const handleRevokeKey = async () => {
    await revokeShortcutKey();
    setKeyState(null);
  };

  const handleSendTestToInbox = () => {
    const txn = captureQuickTextToInbox(testInput);
    if (txn) {
      setSavedNotice(`Saved "${txn.payee}" to your inbox for review.`);
      setTimeout(() => setSavedNotice(null), 3500);
    }
  };

  return (
    <Screen
      title="Shortcuts & capture"
      subtitle="Log from anywhere on your phone"
      back
    >
      <Section
        title="Live shorthand tester"
        subtitle="Try natural phrases before wiring your shortcut"
      >
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <TextField
              label="Quick text phrase"
              value={testInput}
              onChange={(e) => setTestInput(e.target.value)}
              placeholder="e.g. 250 chai cash"
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {SAMPLE_PHRASES.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setTestInput(sample)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 'var(--r-pill)',
                    border: '1px solid var(--border-subtle)',
                    background:
                      testInput === sample ? 'var(--accent-soft)' : 'var(--bg-sunken)',
                    color:
                      testInput === sample ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                    fontSize: 'var(--text-xs)',
                    cursor: 'pointer',
                  }}
                >
                  {sample}
                </button>
              ))}
            </div>

            {livePreview ? (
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
                    alignItems: 'baseline',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-md)' }}>
                    {livePreview.final.payee || 'Entry'}
                  </div>
                  <Amount
                    value={livePreview.final.amount}
                    kind={livePreview.final.kind}
                    size="md"
                    weight={600}
                  />
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <Pill tone={livePreview.final.kind === 'income' ? 'positive' : 'neutral'}>
                    {livePreview.final.kind}
                  </Pill>
                  <Pill>{livePreview.categoryName}</Pill>
                  <Pill>{livePreview.accountName}</Pill>
                  <Pill>{livePreview.modeName}</Pill>
                  <Pill>{livePreview.parsed.date}</Pill>
                  {(livePreview.final.tags ?? []).map((t) => (
                    <Pill key={t} tone="accent">
                      #{t}
                    </Pill>
                  ))}
                  {livePreview.matchedRuleCount > 0 && (
                    <Pill tone="accent">
                      {livePreview.matchedRuleCount} rule
                      {livePreview.matchedRuleCount === 1 ? '' : 's'} matched
                    </Pill>
                  )}
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: 4,
                  }}
                >
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                    Lands in your inbox with needs review
                  </span>
                  <Button size="sm" variant="primary" onClick={handleSendTestToInbox}>
                    Save to inbox
                  </Button>
                </div>
                {savedNotice && (
                  <div
                    role="status"
                    style={{
                      fontSize: 'var(--text-xs)',
                      color: 'var(--pos-ink)',
                      marginTop: 2,
                    }}
                  >
                    {savedNotice}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>
                Include a number to parse an amount (for example, "250 chai cash").
              </div>
            )}
          </div>
        </Card>
      </Section>

      <Section
        title="Shortcut key"
        subtitle="Scoped only to /capture/* — cannot read or modify your full ledger"
      >
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 'var(--text-xs)',
                padding: '10px 12px',
                borderRadius: 'var(--r-md)',
                background: 'var(--bg-sunken)',
                wordBreak: 'break-all',
                color: 'var(--ink-primary)',
              }}
            >
              {keyState ? keyState.key : 'No active shortcut key'}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {keyState ? (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Icon name="copy" size={15} />}
                    onClick={() => copyText('key', keyState.key)}
                  >
                    {copiedId === 'key' ? 'Copied key' : 'Copy key'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Icon name="refresh" size={15} />}
                    onClick={handleRotateKey}
                  >
                    Rotate key
                  </Button>
                  <Button size="sm" variant="ghost" onClick={handleRevokeKey}>
                    Revoke
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="primary" onClick={handleRotateKey}>
                  Generate shortcut key
                </Button>
              )}
            </div>
          </div>
        </Card>
      </Section>

      <Section
        title="Apple Shortcuts gallery"
        subtitle="Tap a recipe for step-by-step instructions and ready-to-paste URL"
      >
        <List>
          {RECIPES.map((recipe) => {
            const open = expandedRecipe === recipe.id;
            const endpointUrl = urls[recipe.endpointKey];
            return (
              <div key={recipe.id}>
                <Row
                  leading={
                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 'var(--r-md)',
                        background: 'var(--accent-soft)',
                        color: 'var(--accent-ink)',
                        display: 'grid',
                        placeItems: 'center',
                      }}
                    >
                      <Icon name="sparkle" size={18} />
                    </div>
                  }
                  title={recipe.title}
                  subtitle={`${recipe.trigger} · ${recipe.method}`}
                  onClick={() => setExpandedRecipe(open ? null : recipe.id)}
                  chevron
                />
                {open && (
                  <div
                    style={{
                      padding: '0 16px 16px 16px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <p
                      style={{
                        margin: 0,
                        fontSize: 'var(--text-sm)',
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      {recipe.subtitle}
                    </p>
                    <ol
                      style={{
                        margin: 0,
                        paddingLeft: 18,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        fontSize: 'var(--text-sm)',
                        color: 'var(--ink-primary)',
                      }}
                    >
                      {recipe.steps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>

                    <div
                      style={{
                        padding: 10,
                        borderRadius: 'var(--r-md)',
                        background: 'var(--bg-sunken)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 'var(--text-xs)',
                        wordBreak: 'break-all',
                      }}
                    >
                      {endpointUrl}
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Icon name="copy" size={15} />}
                        onClick={() => copyText(recipe.id, endpointUrl)}
                      >
                        {copiedId === recipe.id ? 'Copied URL' : 'Copy endpoint URL'}
                      </Button>
                      {recipe.id === 'sms-automation' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => nav('/settings/sms')}
                        >
                          Open SMS setup guide
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </List>
      </Section>

      <Section title="SMS & clipboard">
        <List>
          <Row
            leading={<Icon name="inbox" size={18} />}
            title="Bank & UPI SMS setup"
            subtitle="4-step iPhone automation walkthrough and SMS parser tester"
            onClick={() => nav('/settings/sms')}
            chevron
          />
          <Row
            leading={<Icon name="filter" size={18} />}
            title="Categorisation rules"
            subtitle="Auto-assign categories, tags, and review status on incoming captures"
            onClick={() => nav('/settings/rules')}
            chevron
          />
        </List>
      </Section>
    </Screen>
  );
}

export default ShortcutsScreen;
