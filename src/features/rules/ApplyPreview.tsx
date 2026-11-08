import { useMemo } from 'react';
import { useAccounts, useCategories, useModes, useProfile } from '@/data/hooks';
import { fmtDateShort, plural } from '@core/format';
import { localDateOf } from '@core/dates';
import type { RuleBatchChange } from '@core/rules';
import { haptic } from '@/lib/haptics';
import { Amount } from '@/ui/Amount';
import { Row, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { Empty, Pill } from '../capture/feature-ui';
import { commitRuleBatch } from './data';

export interface ApplyPreviewProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  changes: RuleBatchChange[];
  onApplied?: (count: number) => void;
}

const nameMap = (rows: Array<{ id: string; name: string }>) => new Map(rows.map((r) => [r.id, r.name]));

export function ApplyPreview({ open, onClose, title = 'Preview rule changes', changes, onApplied }: ApplyPreviewProps) {
  const categories = useCategories();
  const accounts = useAccounts();
  const modes = useModes();
  const profile = useProfile();
  const timezone = profile?.timezone ?? 'UTC';

  const catMap = useMemo(() => nameMap(categories), [categories]);
  const acctMap = useMemo(() => nameMap(accounts), [accounts]);
  const modeMap = useMemo(() => nameMap(modes), [modes]);

  const handleConfirm = () => {
    const { count, undo } = commitRuleBatch(changes);
    haptic('success');
    toast(`Updated ${plural(count, 'transaction')}`, { action: { label: 'Undo', run: undo } });
    onApplied?.(count);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      size="large"
      leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
      trailing={
        <SheetButton strong disabled={changes.length === 0} onClick={handleConfirm}>
          {changes.length === 0 ? 'Apply' : `Apply to ${changes.length}`}
        </SheetButton>
      }
    >
      <div className="px-4 pt-2 pb-6">
        {changes.length === 0 ? (
          <Empty
            title="Nothing to update"
            body="Every matching entry already has these fields set. A category you picked yourself is never overwritten."
          />
        ) : (
          <>
            <p className="mb-4 px-1 text-subhead text-ink-2">
              {plural(changes.length, 'entry', 'entries')} would change. Categories you picked yourself stay as they are, and you can undo this right after.
            </p>
            <Section>
              {changes.map((c) => {
                const t = c.transaction;
                const date = fmtDateShort(localDateOf(t.occurred_at, timezone));
                return (
                  <Row
                    key={t.id}
                    title={c.after.payee ?? t.payee ?? 'Entry'}
                    subtitle={
                      <>
                        <span className="block">
                          {date}
                          {t.note ? ` · ${t.note}` : ''}
                        </span>
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {c.after.category_id !== undefined ? (
                            <Pill tone="accent">
                              {c.before.category_id ? (catMap.get(c.before.category_id) ?? 'Previous') : 'Uncategorised'} → {catMap.get(c.after.category_id ?? '') ?? 'Categorised'}
                            </Pill>
                          ) : null}
                          {c.after.payee !== undefined ? (
                            <Pill tone="accent">
                              Payee: {c.before.payee || 'None'} → {c.after.payee}
                            </Pill>
                          ) : null}
                          {c.after.account_id !== undefined ? <Pill tone="accent">Account → {acctMap.get(c.after.account_id ?? '') ?? 'Assigned'}</Pill> : null}
                          {c.after.mode_id !== undefined ? <Pill tone="accent">Mode → {modeMap.get(c.after.mode_id ?? '') ?? 'Assigned'}</Pill> : null}
                          {c.after.tags !== undefined ? <Pill tone="accent">Tags: {c.after.tags.map((tag) => `#${tag}`).join(' ')}</Pill> : null}
                          {c.after.needs_review === false ? <Pill tone="positive">Mark reviewed</Pill> : null}
                          {c.after.exclude_from_budget !== undefined ? (
                            <Pill>{c.after.exclude_from_budget ? 'Exclude from budget' : 'Include in budget'}</Pill>
                          ) : null}
                        </span>
                      </>
                    }
                    accessory={<Amount value={t.amount} currency={t.currency} kind={t.kind === 'adjustment' ? 'neutral' : t.kind} size="body" />}
                  />
                );
              })}
            </Section>
          </>
        )}
      </div>
    </Sheet>
  );
}

export default ApplyPreview;
