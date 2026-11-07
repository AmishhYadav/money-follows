// In-app Claude launchers that open claude.ai with a tailored Money Follows prompt.

import type { ReactNode } from 'react';
import {
  ArrowsClockwise,
  ArrowUpRight,
  CalendarBlank,
  FileText,
  Receipt,
  Tray,
  UsersThree,
} from '@phosphor-icons/react';
import { haptic } from '@/lib/haptics';
import { Row, Section } from '@/ui/List';
import { toast } from '@/ui/Toast';
import { openClaude, usePromptContext } from './data';
import { LAUNCHERS, type LauncherId, type LauncherSpec } from './prompts';

function launcherGlyph(id: LauncherId): ReactNode {
  switch (id) {
    case 'bank_statement':
      return <FileText size={19} weight="regular" />;
    case 'scan_receipt':
      return <Receipt size={19} weight="regular" />;
    case 'split_bill':
      return <UsersThree size={19} weight="regular" />;
    case 'categorise_inbox':
      return <Tray size={19} weight="regular" />;
    case 'monthly_review':
      return <CalendarBlank size={19} weight="regular" />;
    case 'find_subscriptions':
      return <ArrowsClockwise size={19} weight="regular" />;
  }
}

export function launchInClaude(spec: LauncherSpec, prompt: string) {
  haptic('tick');
  openClaude(prompt);
  toast(
    spec.needsAttachment
      ? 'Prompt copied — attach your file or photo in Claude'
      : 'Opened in Claude (prompt also copied)',
  );
}

export function Launchers({
  title = 'Ask Claude',
  footer = 'Each shortcut opens Claude with a ready prompt and copies it to your clipboard.',
  compact = false,
}: {
  title?: ReactNode;
  footer?: ReactNode;
  compact?: boolean;
}) {
  const ctx = usePromptContext();

  if (compact) {
    return (
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {LAUNCHERS.map((spec) => {
          const prompt = spec.buildPrompt(ctx);
          return (
            <button
              key={spec.id}
              type="button"
              onClick={() => launchInClaude(spec, prompt)}
              className="card pressable flex min-h-[64px] items-center gap-3 p-3.5 text-left"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-[11px] bg-surface-2 text-ink">
                {launcherGlyph(spec.id)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-ink">{spec.title}</span>
                <span className="mt-0.5 block truncate text-footnote text-ink-2">
                  {spec.subtitle}
                </span>
              </span>
              <ArrowUpRight size={16} weight="bold" className="shrink-0 text-ink-3" aria-hidden />
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <Section title={title} footer={footer}>
      {LAUNCHERS.map((spec) => {
        const prompt = spec.buildPrompt(ctx);
        const sub =
          spec.id === 'categorise_inbox' && ctx.inboxCount && ctx.inboxCount > 0
            ? `${spec.subtitle} · ${ctx.inboxCount} waiting`
            : spec.subtitle;
        return (
          <Row
            key={spec.id}
            leading={
              <span className="grid size-9 place-items-center rounded-[10px] bg-surface-2 text-ink">
                {launcherGlyph(spec.id)}
              </span>
            }
            title={spec.title}
            subtitle={sub}
            trailing={
              <span className="flex items-center gap-1.5 text-footnote text-ink-3">
                {spec.badge ? (
                  <span className="hidden rounded-full bg-surface-2 px-2 py-0.5 text-caption font-medium text-ink-2 sm:inline">
                    {spec.badge}
                  </span>
                ) : null}
                <ArrowUpRight size={16} weight="bold" aria-hidden />
              </span>
            }
            onClick={() => launchInClaude(spec, prompt)}
          />
        );
      })}
    </Section>
  );
}
