import { useId, useMemo, useState } from 'react';
import { ArrowsClockwise, CaretRight, Copy, Funnel, PaperPlaneTilt, Sparkle, Tray } from '@phosphor-icons/react';
import { remove } from '@/data/store';
import { useAccounts, useCategories, useModes } from '@/data/hooks';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Collapse } from '@/ui/Motion';
import { Screen } from '@/ui/Screen';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { parseQuickText } from '@core/quicktext';
import { applyRules } from '@core/rules';
import { todayISO } from '@core/dates';
import { fmtDateShort, plural } from '@core/format';
import { Block, Chip, CodeBlock, Pill, useRules, usePayees } from './feature-ui';
import {
  captureEndpointUrls,
  captureQuickTextToInbox,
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

/** One recipe in the gallery: a row that opens its steps, address and (for POST) body. */
function RecipeItem({ recipe, url, open, copied, onToggle, onCopy }: {
  recipe: ShortcutRecipe;
  url: string;
  open: boolean;
  copied: boolean;
  onToggle: () => void;
  onCopy: () => void;
}) {
  const panel = useId();
  return (
    <li className="relative after:absolute after:right-0 after:bottom-0 after:left-[60px] after:h-[0.5px] after:bg-hairline last:after:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={onToggle}
        className="flex min-h-11 w-full items-center gap-3 py-3 pr-4 pl-4 text-left transition-colors duration-150 hover:bg-press/60 active:bg-press"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-tint-soft text-tint" aria-hidden>
          <Sparkle size={17} weight="fill" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-body">{recipe.title}</span>
          <span className="mt-0.5 block text-footnote text-ink-2">
            {recipe.trigger} · {recipe.method}
          </span>
        </span>
        <CaretRight size={13} weight="bold" className={`shrink-0 text-ink-3/80 transition-transform duration-200 ${open ? 'rotate-90' : ''}`} aria-hidden />
      </button>
      <Collapse show={open}>
        <div id={panel} className="flex flex-col gap-3 pr-4 pb-4 pl-[60px]">
          <p className="text-subhead text-ink-2">{recipe.subtitle}</p>
          <ol className="list-decimal space-y-1.5 pl-5 text-subhead">
            {recipe.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <CodeBlock label={`${recipe.title} address`}>{url}</CodeBlock>
          {recipe.sampleBody ? <CodeBlock label="Example body">{recipe.sampleBody}</CodeBlock> : null}
          <div>
            <Button size="sm" variant="tinted" icon={<Copy size={15} aria-hidden />} onClick={onCopy} aria-live="polite">
              {copied ? 'Copied' : 'Copy address'}
            </Button>
          </div>
        </div>
      </Collapse>
    </li>
  );
}

export function ShortcutsScreen() {
  const accounts = useAccounts();
  const categories = useCategories();
  const modes = useModes();
  const payees = usePayees();
  const rules = useRules();

  const [keyState, setKeyState] = useState<StoredShortcutKey | null>(() => readStoredShortcutKey());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedRecipe, setExpandedRecipe] = useState<string | null>('quick-text');
  const [testInput, setTestInput] = useState('250 chai cash');
  const [keyBusy, setKeyBusy] = useState(false);
  const [confirm, setConfirm] = useState<'rotate' | 'revoke' | null>(null);

  // No automatic key: the key lives on the device that made it, so minting one here on a second
  // device would silently replace (and break) the one already pasted into the iPhone's shortcuts.
  const urls = useMemo(() => captureEndpointUrls(), []);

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
      toast('Could not copy. Press and hold the text to copy it.', { tone: 'error' });
    }
  };

  const makeKey = async () => {
    setKeyBusy(true);
    try {
      setKeyState(await generateShortcutKey());
      toast('New shortcut key ready. Update your shortcuts with it.', { tone: 'info' });
    } catch {
      toast('Could not make a key. Check your connection and try again.', { tone: 'error' });
    } finally {
      setKeyBusy(false);
    }
  };

  const dropKey = async () => {
    setKeyBusy(true);
    try {
      await revokeShortcutKey();
      setKeyState(null);
      toast('Shortcut key revoked. Shortcuts using it stop working.', { tone: 'info' });
    } catch {
      toast('Could not revoke the key. Check your connection and try again.', { tone: 'error' });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleSendTestToInbox = () => {
    const txn = captureQuickTextToInbox(testInput);
    if (!txn) {
      toast('That entry is already in your inbox.', { tone: 'info' });
      return;
    }
    toast(`Saved "${txn.payee}" to your review inbox`, {
      action: { label: 'Undo', run: () => void remove('transactions', txn.id) },
    });
  };

  return (
    <Screen title="Shortcuts" subtitle="Log from anywhere on your phone" back="Settings" backTo="/settings">
      <Section title="Shortcut key" footer="Works only for capture. It cannot read or change the rest of your ledger.">
        <Block>
          <CodeBlock label="Shortcut key">{keyState ? keyState.key : 'No key on this device'}</CodeBlock>
          {keyState ? null : (
            <p className="text-subhead text-ink-2">
              A key is shown only on the device that made it. If your shortcuts already work, leave this alone: making a new key here stops the old one.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {keyState ? (
              <>
                <Button size="sm" variant="tinted" icon={<Copy size={15} aria-hidden />} onClick={() => void copyText('key', keyState.key)} aria-live="polite">
                  {copiedId === 'key' ? 'Copied' : 'Copy key'}
                </Button>
                <Button size="sm" variant="plain" icon={<ArrowsClockwise size={15} aria-hidden />} disabled={keyBusy} onClick={() => setConfirm('rotate')}>
                  Replace key
                </Button>
                <Button size="sm" variant="destructive-plain" disabled={keyBusy} onClick={() => setConfirm('revoke')}>
                  Revoke
                </Button>
              </>
            ) : (
              <Button size="sm" variant="primary" loading={keyBusy} onClick={() => void makeKey()}>
                Make a shortcut key
              </Button>
            )}
          </div>
        </Block>
      </Section>

      <Section title="Recipes" footer="Open one for the steps and the address to paste into Shortcuts.">
        <ul>
          {RECIPES.map((recipe) => (
            <RecipeItem
              key={recipe.id}
              recipe={recipe}
              url={urls[recipe.endpointKey]}
              open={expandedRecipe === recipe.id}
              copied={copiedId === recipe.id}
              onToggle={() => setExpandedRecipe(expandedRecipe === recipe.id ? null : recipe.id)}
              onCopy={() => void copyText(recipe.id, urls[recipe.endpointKey])}
            />
          ))}
        </ul>
      </Section>

      <Section title="Try a phrase" footer="See how a quick entry is read before you wire up a shortcut.">
        <Block>
          <TextField
            label="Quick entry"
            value={testInput}
            onChange={(e) => setTestInput(e.target.value)}
            placeholder="250 chai cash"
            autoComplete="off"
            enterKeyHint="done"
          />
          <div role="group" aria-label="Example phrases" className="flex flex-wrap gap-2">
            {SAMPLE_PHRASES.map((sample) => (
              <Chip key={sample} selected={testInput === sample} onClick={() => setTestInput(sample)}>
                {sample}
              </Chip>
            ))}
          </div>
        </Block>

        <div className="border-t-[0.5px] border-hairline">
          {livePreview ? (
            <Block>
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 text-headline font-semibold break-words">{livePreview.final.payee || 'Entry'}</p>
                <Amount value={livePreview.final.amount} kind={livePreview.final.kind} size="title" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Pill tone={livePreview.final.kind === 'income' ? 'positive' : 'neutral'}>{livePreview.final.kind === 'income' ? 'Income' : 'Expense'}</Pill>
                <Pill>{livePreview.categoryName}</Pill>
                <Pill>{livePreview.accountName}</Pill>
                <Pill>{livePreview.modeName}</Pill>
                <Pill>{fmtDateShort(livePreview.parsed.date)}</Pill>
                {(livePreview.final.tags ?? []).map((t) => (
                  <Pill key={t} tone="accent">
                    #{t}
                  </Pill>
                ))}
                {livePreview.matchedRuleCount > 0 ? <Pill tone="accent">{plural(livePreview.matchedRuleCount, 'rule')} matched</Pill> : null}
              </div>
              <Button variant="primary" icon={<PaperPlaneTilt size={17} weight="bold" aria-hidden />} onClick={handleSendTestToInbox}>
                Save to inbox
              </Button>
            </Block>
          ) : (
            <Block>
              <p className="text-subhead text-ink-2">Include an amount to see it read, for example "250 chai cash".</p>
            </Block>
          )}
        </div>
      </Section>

      <Section title="More ways to capture">
        <Row icon={<Tray size={17} aria-hidden />} title="Bank and UPI SMS" subtitle="A four-step iPhone automation and a message tester" to="/settings/sms" />
        <Row icon={<Funnel size={17} aria-hidden />} title="Rules" subtitle="Set a category, tags or review status on new captures" to="/settings/rules" />
      </Section>

      <ActionSheet
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === 'revoke' ? 'Revoke the shortcut key?' : 'Replace the shortcut key?'}
        message={
          confirm === 'revoke'
            ? 'Shortcuts using this key stop working until you make a new one.'
            : 'The old key stops working. Paste the new one into each shortcut.'
        }
        actions={[
          confirm === 'revoke'
            ? { label: 'Revoke key', tone: 'destructive', onSelect: () => void dropKey() }
            : { label: 'Replace key', tone: 'destructive', onSelect: () => void makeKey() },
        ]}
      />
    </Screen>
  );
}

export default ShortcutsScreen;
