import { useMemo } from 'react';
import { Card, Pill, Empty, Amount, Button, Sheet } from '../capture/feature-ui';
import { useAccounts, useCategories, useModes, useProfile } from '@/data/hooks';
import { localDateOf } from '@core/dates';
import type { RuleBatchChange } from '@core/rules';
import { commitRuleBatch } from './data';

export interface ApplyPreviewProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  changes: RuleBatchChange[];
  onApplied?: (count: number) => void;
}

export function ApplyPreview({
  open,
  onClose,
  title = 'Preview rule changes',
  changes,
  onApplied,
}: ApplyPreviewProps) {
  const categories = useCategories();
  const accounts = useAccounts();
  const modes = useModes();
  const profile = useProfile();

  const catMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of categories) m.set(c.id, c.name);
    return m;
  }, [categories]);

  const acctMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of accounts) m.set(a.id, a.name);
    return m;
  }, [accounts]);

  const modeMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const mo of modes) m.set(mo.id, mo.name);
    return m;
  }, [modes]);

  const handleConfirm = () => {
    const count = commitRuleBatch(changes);
    onApplied?.(count);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
            {changes.length === 0
              ? 'No existing entries need changes'
              : `Updates ${changes.length} ${changes.length === 1 ? 'entry' : 'entries'} in one undoable batch`}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={changes.length === 0}
              onClick={handleConfirm}
            >
              Apply to {changes.length} {changes.length === 1 ? 'entry' : 'entries'}
            </Button>
          </div>
        </div>
      }
    >
      {changes.length === 0 ? (
        <Empty
          title="Nothing to update"
          body="All matching entries already have their categories and fields set. Hand-picked categories are never overwritten."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', marginBottom: 4 }}>
            Hand-picked categories are preserved. Only uncategorised fields or new tags/review flags are updated.
          </div>
          {changes.map((c) => {
            const t = c.transaction;
            return (
              <Card key={t.id} style={{ padding: 12 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
                      {c.after.payee ?? t.payee ?? 'Entry'}
                    </div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                      {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${localDateOf(t.occurred_at, profile?.timezone ?? 'UTC')}T12:00:00Z`))}
                      {t.note ? ` · ${t.note}` : ''}
                    </div>
                  </div>
                  <Amount value={t.amount} kind={t.kind} size="sm" weight={600} />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {c.after.category_id !== undefined && (
                    <Pill tone="accent">
                      {c.before.category_id
                        ? catMap.get(c.before.category_id) ?? 'Prior'
                        : 'Uncategorised'}{' '}
                      → {catMap.get(c.after.category_id ?? '') ?? 'Categorised'}
                    </Pill>
                  )}
                  {c.after.payee !== undefined && (
                    <Pill tone="accent">
                      Payee: {c.before.payee || 'None'} → {c.after.payee}
                    </Pill>
                  )}
                  {c.after.account_id !== undefined && (
                    <Pill tone="accent">
                      Account → {acctMap.get(c.after.account_id ?? '') ?? 'Assigned'}
                    </Pill>
                  )}
                  {c.after.mode_id !== undefined && (
                    <Pill tone="accent">
                      Mode → {modeMap.get(c.after.mode_id ?? '') ?? 'Assigned'}
                    </Pill>
                  )}
                  {c.after.tags !== undefined && (
                    <Pill tone="accent">
                      Tags: {c.after.tags.map((tag) => `#${tag}`).join(' ')}
                    </Pill>
                  )}
                  {c.after.needs_review === false && (
                    <Pill tone="positive">Mark reviewed</Pill>
                  )}
                  {c.after.exclude_from_budget !== undefined && (
                    <Pill>
                      {c.after.exclude_from_budget
                        ? 'Exclude from budget'
                        : 'Include in budget'}
                    </Pill>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}

export default ApplyPreview;
