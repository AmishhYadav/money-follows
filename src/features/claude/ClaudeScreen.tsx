// Settings → Claude (/settings/claude): 3-step MCP connector setup,
// in-app launchers, Claude Code CLI snippet, saved notes, and key revocation.

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowClockwise,
  ArrowUpRight,
  Check,
  Copy,
  LinkBreak,
  Sparkle,
  TerminalWindow,
} from '@phosphor-icons/react';
import { copyText } from '@/lib/device';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import {
  CLAUDE_CONNECTORS_URL,
  createConnector,
  formatRelativeUsed,
  listConnectors,
  openClaude,
  revokeConnectors,
  type ConnectorRow,
} from './data';
import { Launchers } from './Launchers';
import { NotesList } from './NotesList';
import { EXAMPLE_QUESTIONS } from './prompts';

function StepBadge({ n, done }: { n: number; done?: boolean }) {
  return (
    <span
      className={`grid size-6 shrink-0 place-items-center rounded-full text-caption font-semibold transition-colors ${
        done ? 'bg-tint text-on-tint' : 'bg-surface-2 text-ink-2'
      }`}
    >
      {done ? <Check size={13} weight="bold" aria-hidden /> : n}
    </span>
  );
}

export function ClaudeScreen() {
  const [connectors, setConnectors] = useState<ConnectorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [freshUrl, setFreshUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCli, setCopiedCli] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'replace' | 'revoke' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listConnectors();
      setConnectors(rows);
    } catch {
      // Offline or local guest mode: keep local state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const active = connectors[0] ?? null;
  const hasLink = Boolean(active || freshUrl);

  const copyLink = async (url: string) => {
    const ok = await copyText(url);
    if (!ok) {
      toast('Could not copy automatically — select the link and copy', { tone: 'error' });
      return;
    }
    haptic('success');
    setCopiedUrl(true);
    toast('Connector link copied');
    window.setTimeout(() => setCopiedUrl(false), 2000);
  };

  const handleGenerate = async (replaceCurrent = false) => {
    setBusy(true);
    try {
      if (replaceCurrent) {
        await revokeConnectors();
        setFreshUrl(null);
        setConnectors([]);
      }
      const url = await createConnector();
      setFreshUrl(url);
      await load();
      await copyLink(url);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create link', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    try {
      await revokeConnectors();
      setFreshUrl(null);
      setConnectors([]);
      haptic('warning');
      toast('Claude disconnected');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not revoke link', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const cliCommand = `claude mcp add --transport http money-follows ${freshUrl ?? '<your-link>'}`;

  const copyCli = async () => {
    const ok = await copyText(cliCommand);
    if (ok) {
      haptic('success');
      setCopiedCli(true);
      toast('Command copied');
      window.setTimeout(() => setCopiedCli(false), 2000);
    }
  };

  return (
    <Screen title="Claude" large={false} back="Settings" backTo="/settings">
      {/* Intro card */}
      <div className="mb-6 rounded-[18px] bg-surface p-4 shadow-[0_0_0_0.5px_var(--color-edge)]">
        <div className="flex items-start gap-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-tint-soft text-tint">
            <Sparkle size={20} weight="fill" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-headline font-semibold text-ink">Use Money Follows inside Claude</h2>
              {hasLink ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-good-soft px-2.5 py-0.5 text-caption font-semibold text-good">
                  <span className="size-1.5 rounded-full bg-good" />
                  Connected
                  {active?.last_used_at ? ` · ${formatRelativeUsed(active.last_used_at)}` : ''}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-subhead leading-relaxed text-ink-2">
              Give Claude a private connector link so it can read your budgets and reports, import
              bank statements or receipts into your Inbox, split bills, and save monthly reviews.
              Claude never deletes data, and every expense it adds waits in your Inbox for approval.
            </p>
          </div>
        </div>
      </div>

      {/* Step 1: Create your link */}
      <Section
        title={
          <span className="inline-flex items-center gap-2">
            <StepBadge n={1} done={hasLink} />
            <span>Create your private link</span>
          </span>
        }
        footer={
          freshUrl
            ? 'Treat this link like a password — anyone with it can read your ledger and add items to your Inbox.'
            : active
              ? 'Only a one-way SHA-256 hash is stored on the server. Replace the link if you need to copy it on a new device.'
              : undefined
        }
      >
        {loading ? (
          <div className="px-4 py-5 text-subhead text-ink-3">Checking connection…</div>
        ) : freshUrl ? (
          <div className="p-4">
            <div className="flex items-center gap-2 rounded-[12px] bg-surface-2 px-3 py-2.5">
              <code className="min-w-0 flex-1 select-all truncate font-mono text-footnote text-ink">
                {freshUrl}
              </code>
              <Button
                size="sm"
                variant={copiedUrl ? 'tinted' : 'primary'}
                icon={copiedUrl ? <Check size={14} weight="bold" /> : <Copy size={14} />}
                onClick={() => void copyLink(freshUrl)}
              >
                {copiedUrl ? 'Copied' : 'Copy'}
              </Button>
            </div>
            {active ? (
              <p className="mt-2.5 text-footnote text-ink-2">
                Created{' '}
                {new Date(active.created_at).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                })}{' '}
                · {formatRelativeUsed(active.last_used_at)}
              </p>
            ) : null}
          </div>
        ) : active ? (
          <Row
            title="Link active"
            subtitle={`Created ${new Date(active.created_at).toLocaleDateString('en-IN', {
              day: 'numeric',
              month: 'short',
            })} · ${formatRelativeUsed(active.last_used_at)}`}
            accessory={
              <Button
                size="sm"
                variant="gray"
                icon={<ArrowClockwise size={14} weight="bold" />}
                onClick={() => setConfirmAction('replace')}
                disabled={busy}
              >
                New link
              </Button>
            }
          />
        ) : (
          <div className="flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0">
              <div className="text-body font-medium text-ink">Generate connector link</div>
              <div className="mt-0.5 text-footnote text-ink-2">
                Creates a private <code className="font-mono">mfc_…</code> URL for Claude
              </div>
            </div>
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              onClick={() => void handleGenerate()}
            >
              Create link
            </Button>
          </div>
        )}
      </Section>

      {/* Step 2: Paste it into Claude */}
      <Section
        title={
          <span className="inline-flex items-center gap-2">
            <StepBadge n={2} done={Boolean(active?.last_used_at)} />
            <span>Paste it into Claude</span>
          </span>
        }
      >
        <div className="space-y-2 px-4 py-3.5 text-subhead leading-relaxed text-ink-2">
          <p>
            1. Open{' '}
            <span className="font-medium text-ink">
              Claude → Settings → Connectors → Add custom connector
            </span>
            .
          </p>
          <p>
            2. Name it <span className="font-medium text-ink">Money Follows</span> and paste the link
            from Step 1 as the Remote MCP server URL.
          </p>
          <p>
            3. Once added, your connector works across Claude on the web, desktop, and mobile.
          </p>
        </div>
        <Row
          title="Open Claude connector settings"
          subtitle="claude.ai/settings/connectors"
          accessory={<ArrowUpRight size={16} weight="bold" className="text-ink-3" aria-hidden />}
          onClick={() => {
            haptic('tick');
            window.open(CLAUDE_CONNECTORS_URL, '_blank', 'noopener,noreferrer');
          }}
        />
      </Section>

      {/* Step 3: Launchers */}
      <Launchers
        title={
          <span className="inline-flex items-center gap-2">
            <StepBadge n={3} />
            <span>Try a workflow in Claude</span>
          </span>
        }
      />

      {/* Quick questions */}
      <Section
        title="Sample questions"
        footer="Tap any question to open a new Claude chat with the prompt ready."
      >
        {EXAMPLE_QUESTIONS.map((item) => (
          <Row
            key={item.label}
            title={`“${item.label}”`}
            accessory={<ArrowUpRight size={16} weight="bold" className="text-ink-3" aria-hidden />}
            onClick={() => {
              haptic('tick');
              openClaude(item.prompt);
              toast('Opened in Claude');
            }}
          />
        ))}
      </Section>

      {/* Saved notes & monthly reviews */}
      <NotesList />

      {/* Claude Code CLI */}
      <Section
        title="Claude Code CLI"
        footer="Use Money Follows from your terminal in Claude Code."
      >
        <div className="p-4">
          <div className="flex items-center gap-2 rounded-[12px] bg-surface-2 px-3 py-2.5">
            <TerminalWindow size={16} className="shrink-0 text-ink-2" aria-hidden />
            <code className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap font-mono text-footnote text-ink">
              {cliCommand}
            </code>
            {freshUrl ? (
              <Button
                size="sm"
                variant="gray"
                icon={copiedCli ? <Check size={14} weight="bold" /> : <Copy size={14} />}
                onClick={() => void copyCli()}
              >
                {copiedCli ? 'Copied' : 'Copy'}
              </Button>
            ) : null}
          </div>
        </div>
      </Section>

      {/* Revoke / Replace */}
      {hasLink ? (
        <Section>
          <Row
            icon={<ArrowClockwise size={18} className="text-ink-2" />}
            title="Replace link"
            subtitle="Invalidates the current link and creates a new one"
            onClick={() => setConfirmAction('replace')}
          />
          <Row
            icon={<LinkBreak size={18} className="text-bad" />}
            title="Disconnect Claude"
            subtitle="Revokes your connector link immediately"
            tone="destructive"
            onClick={() => setConfirmAction('revoke')}
          />
        </Section>
      ) : null}

      <ActionSheet
        open={confirmAction !== null}
        onClose={() => setConfirmAction(null)}
        title={
          confirmAction === 'replace'
            ? 'Replace your Claude link?'
            : 'Disconnect Claude from Money Follows?'
        }
        message={
          confirmAction === 'replace'
            ? 'Your current connector link will stop working right away. You will need to paste the new link into Claude.'
            : 'Claude will no longer be able to read your ledger or add transactions until you create a new link.'
        }
        actions={
          confirmAction === 'replace'
            ? [
                {
                  label: 'Create new link',
                  tone: 'destructive',
                  onSelect: () => void handleGenerate(true),
                },
              ]
            : [
                {
                  label: 'Disconnect Claude',
                  tone: 'destructive',
                  onSelect: () => void handleRevoke(),
                },
              ]
        }
      />
    </Screen>
  );
}

export default ClaudeScreen;
