// Claude's saved notes and monthly reviews (`insights` table), rendered with
// react-markdown + remark-gfm inside a reader Sheet.

import { useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUpRight,
  CalendarBlank,
  Check,
  Copy,
  Note,
  PushPin,
  Sparkle,
  Trash,
} from '@phosphor-icons/react';
import { fmtDateShort } from '@core/format';
import type { Insight } from '@core/types';
import { copyText } from '@/lib/device';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { maskMoneyInText } from '@/features/settings/privacy';
import { Button, IconButton } from '@/ui/Button';
import { Row, Section } from '@/ui/List';
import { ActionSheet, Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import {
  deleteNoteWithUndo,
  launchClaudePrompt,
  togglePinNote,
  useClaudeNotes,
  usePromptContext,
} from './data';
import { buildMonthlyReviewPrompt } from './prompts';

function stripPlainPreview(md: string): string {
  const line = md
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\d.\s`]+/, '').trim())
    .find((l) => l.length > 0);
  if (!line) return 'Saved from Claude';
  return line.replace(/[*_~`[\]()]/g, '').slice(0, 96);
}

function formatInsightMeta(item: Insight): string {
  const kindLabel = item.kind === 'monthly_review' ? 'Monthly review' : 'Note';
  if (item.period_start && item.period_end) {
    return `${kindLabel} · ${fmtDateShort(item.period_start)} – ${fmtDateShort(item.period_end)}`;
  }
  if (item.created_at) {
    const d = item.created_at.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      return `${kindLabel} · ${fmtDateShort(d)}`;
    }
  }
  return kindLabel;
}

const mdComponents: Components = {
  h1: ({ children }) => (
    <h2 className="mt-6 mb-2 text-title3 font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h2>
  ),
  h2: ({ children }) => (
    <h3 className="mt-5 mb-2 border-b border-hairline pb-1.5 text-headline font-semibold text-ink first:mt-0">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-4 mb-1.5 text-body font-semibold text-ink">{children}</h4>
  ),
  p: ({ children }) => (
    <p className="my-2.5 text-body leading-relaxed text-ink">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="my-2.5 list-disc space-y-1.5 pl-5 text-body leading-relaxed text-ink">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2.5 list-decimal space-y-1.5 pl-5 text-body leading-relaxed text-ink">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-0.5">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  blockquote: ({ children }) => (
    <blockquote className="my-3 rounded-md bg-surface-2 px-3.5 py-2.5 text-subhead text-ink-2">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-5 border-hairline" />,
  // The note is written by Claude, so it is untrusted: a remote image would fetch a URL the moment
  // the note opens (a way to leak data in the query string). Show the alt text and nothing else.
  img: ({ alt }) => (alt ? <span className="text-ink-3">{alt}</span> : null),
  // Only https links open, always in a new tab without the opener. Anything else is plain text.
  a: ({ href, children }) =>
    typeof href === 'string' && /^https:\/\//i.test(href) ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-tint underline underline-offset-2">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  code: ({ className, children }) => {
    const isBlock = Boolean(className?.includes('language-'));
    if (isBlock) {
      return <code className="font-mono text-footnote text-ink">{children}</code>;
    }
    return (
      <code className="rounded-[6px] bg-surface-2 px-1.5 py-0.5 font-mono text-footnote text-ink">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="my-3 overflow-x-auto rounded-[12px] bg-surface-2 p-3.5 font-mono text-footnote leading-relaxed text-ink">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-[12px] border border-hairline">
      <table className="w-full border-collapse text-left text-subhead">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-hairline bg-surface-2 text-footnote font-semibold text-ink-2">
      {children}
    </thead>
  ),
  th: ({ children }) => <th className="px-3 py-2 font-semibold">{children}</th>,
  td: ({ children }) => (
    <td className="border-t border-hairline px-3 py-2 align-top text-ink">{children}</td>
  ),
};

export function NoteMarkdown({ content }: { content: string }) {
  // Notes are prose written by Claude, so Hide amounts masks the figures in the text itself.
  const hidden = usePrefs((p) => p.hideAmounts);
  return (
    <div className="note-markdown select-text">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
        {maskMoneyInText(content, hidden)}
      </ReactMarkdown>
    </div>
  );
}

export function NoteReaderSheet({
  note,
  open,
  onClose,
}: {
  note: Insight | null;
  open: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!note) return null;

  const handleCopy = async () => {
    const ok = await copyText(`# ${note.title}\n\n${note.content}`);
    if (ok) {
      haptic('success');
      setCopied(true);
      toast('Copied note');
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handlePin = () => {
    togglePinNote(note.id);
  };

  const handleContinueInClaude = () => {
    void launchClaudePrompt(
      `Look up my saved Money Follows insight "${note.title}" (id: ${note.id}) and help me follow up on it.`,
    );
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={note.kind === 'monthly_review' ? 'Monthly review' : 'Note from Claude'}
        size="large"
        trailing={
          <IconButton
            label={note.pinned ? 'Unpin note' : 'Pin note'}
            onClick={handlePin}
          >
            <PushPin size={18} weight={note.pinned ? 'fill' : 'regular'} />
          </IconButton>
        }
      >
        <div className="px-4 pt-2 pb-6">
          <div className="mb-4 px-1">
            <h2 className="text-title2 font-bold tracking-tight text-ink">{note.title}</h2>
            <p className="mt-1 text-footnote text-ink-2">{formatInsightMeta(note)}</p>
          </div>

          <div className="card p-4">
            <NoteMarkdown content={note.content} />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              variant="gray"
              size="sm"
              icon={copied ? <Check size={15} weight="bold" /> : <Copy size={15} />}
              onClick={handleCopy}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button
              variant="gray"
              size="sm"
              icon={<PushPin size={15} weight={note.pinned ? 'fill' : 'regular'} />}
              onClick={handlePin}
            >
              {note.pinned ? 'Pinned' : 'Pin'}
            </Button>
            <Button
              variant="gray"
              size="sm"
              icon={<ArrowUpRight size={15} weight="bold" />}
              onClick={handleContinueInClaude}
            >
              Ask Claude
            </Button>
            <Button
              variant="destructive-plain"
              size="sm"
              icon={<Trash size={15} />}
              onClick={() => setConfirmDelete(true)}
              className="ml-auto"
            >
              Delete
            </Button>
          </div>
        </div>
      </Sheet>

      <ActionSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete “${note.title}”?`}
        message="You can undo this right after deleting."
        actions={[
          {
            label: 'Delete note',
            tone: 'destructive',
            onSelect: () => {
              deleteNoteWithUndo(note.id);
              onClose();
            },
          },
        ]}
      />
    </>
  );
}

export function NotesList({
  title = 'Notes from Claude',
  hideWhenEmpty = false,
  limit,
  footer,
}: {
  title?: ReactNode;
  hideWhenEmpty?: boolean;
  limit?: number;
  footer?: ReactNode;
}) {
  const notes = useClaudeNotes();
  const ctx = usePromptContext();
  const hidden = usePrefs((p) => p.hideAmounts);
  const [activeId, setActiveId] = useState<string | null>(null);

  const activeNote = notes.find((n) => n.id === activeId) ?? null;
  const visible = typeof limit === 'number' ? notes.slice(0, limit) : notes;

  if (notes.length === 0) {
    if (hideWhenEmpty) return null;
    return (
      <Section
        title={title}
        footer={
          footer ??
          'When Claude writes a monthly review or spending note with save_insight, it appears here.'
        }
      >
        <Row
          icon={<Sparkle size={18} weight="regular" />}
          title="Ask Claude for a monthly review"
          subtitle="Opens Claude and saves the written review here"
          accessory={<ArrowUpRight size={16} weight="bold" className="text-ink-3" aria-hidden />}
          onClick={() => {
            void launchClaudePrompt(buildMonthlyReviewPrompt(ctx));
          }}
        />
      </Section>
    );
  }

  return (
    <>
      <Section title={title} footer={footer}>
        {visible.map((item) => (
          <Row
            key={item.id}
            icon={
              item.kind === 'monthly_review' ? (
                <CalendarBlank size={18} weight="regular" />
              ) : (
                <Note size={18} weight="regular" />
              )
            }
            title={item.title}
            subtitle={`${formatInsightMeta(item)} · ${maskMoneyInText(stripPlainPreview(item.content), hidden)}`}
            accessory={
              item.pinned ? (
                <PushPin size={15} weight="fill" className="text-ink-2" aria-label="Pinned" />
              ) : undefined
            }
            onClick={() => {
              haptic('tick');
              setActiveId(item.id);
            }}
          />
        ))}
      </Section>

      <NoteReaderSheet
        note={activeNote}
        open={activeNote !== null}
        onClose={() => setActiveId(null)}
      />
    </>
  );
}
