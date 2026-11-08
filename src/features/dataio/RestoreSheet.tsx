import { useMemo, useState } from 'react';
import { CheckCircle, WarningCircle } from '@phosphor-icons/react';
import { useProfile } from '@/data/hooks';
import { fmtDateShort, plural } from '@core/format';
import { localDateOf } from '@core/dates';
import { haptic } from '@/lib/haptics';
import { Button } from '@/ui/Button';
import { TextArea } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { Block, FilePicker } from '../capture/feature-ui';
import { BACKUP_SCHEMA_VERSION, commitBackupRestore, planBackupRestore, validateBackupJson, type RestorePlan } from './data';

export interface RestoreSheetProps {
  open: boolean;
  onClose: () => void;
  onRestored?: () => void;
}

const TABLE_LABELS: Record<string, string> = {
  transactions: 'Transactions',
  accounts: 'Accounts',
  categories: 'Categories',
  budgets: 'Budgets',
  recurrings: 'Recurring',
  people: 'People',
  loans: 'Loans',
  goals: 'Goals',
  rules: 'Rules',
  payees: 'Payees',
  payment_modes: 'Payment modes',
  shares: 'Split shares',
  transaction_lines: 'Split lines',
  groups: 'Groups',
  group_members: 'Group members',
};

const humanize = (key: string) => {
  const spaced = key.replaceAll('_', ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};
const tableLabel = (key: string) => TABLE_LABELS[key] ?? humanize(key);

/** "Adds 120, replaces 4 older rows, keeps 9 newer rows on this device." */
export function describePlan({ add, replace, keepLocal }: { add: number; replace: number; keepLocal: number }, past = false): string {
  const parts: string[] = [];
  parts.push(`${past ? 'Added' : 'Adds'} ${add}`);
  if (replace > 0) parts.push(`${past ? 'replaced' : 'replaces'} ${replace} older ${replace === 1 ? 'row' : 'rows'}`);
  if (keepLocal > 0) parts.push(`${past ? 'kept' : 'keeps'} ${keepLocal} newer ${keepLocal === 1 ? 'row' : 'rows'} on this device`);
  return `${parts.join(', ')}.`;
}

function tableDetail(t: { add: number; replace: number; keepLocal: number }): string {
  const parts: string[] = [];
  if (t.add) parts.push(`${t.add} new`);
  if (t.replace) parts.push(`${t.replace} replaced`);
  if (t.keepLocal) parts.push(`${t.keepLocal} kept`);
  return parts.join(' · ');
}

function RestoreBody({ onClose, onRestored }: { onClose: () => void; onRestored?: () => void }) {
  const profile = useProfile();
  const timezone = profile?.timezone ?? 'UTC';
  const [rawJson, setRawJson] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<RestorePlan | null>(null);

  const check = useMemo(() => (rawJson.trim() ? validateBackupJson(rawJson) : null), [rawJson]);
  const validated = check?.ok ? check.backup : null;
  const plan = useMemo(() => (validated ? planBackupRestore(validated) : null), [validated]);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setFailure(null);
    const reader = new FileReader();
    reader.onload = () => setRawJson(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => toast('Could not read that file. Try another one or paste its contents.', { tone: 'error' });
    reader.readAsText(file);
  };

  const confirm = () => {
    if (!validated || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const written = commitBackupRestore(validated);
      haptic('success');
      setDone(written);
      onRestored?.();
    } catch (err) {
      haptic('warning');
      setFailure(err instanceof Error ? err.message : 'Could not restore this backup. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="px-4 pt-2 pb-6">
        <div className="px-2 py-8 text-center">
          <CheckCircle size={40} weight="fill" className="mx-auto text-good" aria-hidden />
          <h3 className="type-display mt-3 text-title3">Backup applied</h3>
          <p role="status" className="mx-auto mt-1.5 max-w-xs text-subhead text-ink-2">
            {describePlan(done.totals, true)} It syncs to your account when you are online.
          </p>
          {done.profileFieldsChanged.length > 0 ? (
            <p className="mx-auto mt-2 max-w-xs text-subhead text-ink-2">Profile settings updated: {done.profileFieldsChanged.map(humanize).join(', ').toLowerCase()}.</p>
          ) : null}
        </div>
        <Button variant="primary" size="lg" block onClick={onClose}>
          Done
        </Button>
      </div>
    );
  }

  const changedTables = plan ? Object.entries(plan.perTable).filter(([, t]) => t.add + t.replace + t.keepLocal > 0) : [];
  const exported = validated?.exportedAt ? fmtDateShort(localDateOf(validated.exportedAt, timezone)) : null;

  return (
    <div className="px-4 pt-2 pb-6">
      <Section title="Backup file" footer={`Only backups from this app's schema version ${BACKUP_SCHEMA_VERSION} can be restored.`}>
        <Block>
          <FilePicker label={fileName ?? 'Choose a backup .json'} accept=".json,application/json" onFile={handleFile} />
          <TextArea
            label="Or paste the backup"
            rows={4}
            value={rawJson}
            onChange={(e) => {
              setRawJson(e.target.value);
              setFailure(null);
            }}
            placeholder='{"app": "money-follows", "version": 1, ...}'
            spellCheck={false}
            autoCapitalize="none"
          />
        </Block>
      </Section>

      {check && !check.ok ? (
        <p role="alert" className="mt-4 flex items-start gap-2 px-1 text-subhead font-medium text-bad">
          <WarningCircle size={18} weight="fill" className="mt-px shrink-0" aria-hidden />
          {check.error}
        </p>
      ) : null}

      {validated && plan ? (
        <>
          <Section
            title="What restoring will do"
            footer={`${exported ? `Backup from ${exported}. ` : ''}Rows that this backup replaces cannot be brought back, so export a fresh backup first if you are unsure.`}
          >
            <Block>
              <p className="text-headline font-semibold">{describePlan(plan.totals)}</p>
            </Block>
            {changedTables.map(([key, t]) => (
              <Row key={key} title={tableLabel(key)} subtitle={tableDetail(t)} />
            ))}
          </Section>

          {plan.profileFieldsChanged.length > 0 ? (
            <Section title="Profile settings that change" footer="These take the backup's values on this device and on your account.">
              {plan.profileFieldsChanged.map((field) => (
                <Row key={field} title={humanize(field)} />
              ))}
            </Section>
          ) : null}

          {failure ? (
            <p role="alert" className="mt-4 flex items-start gap-2 px-1 text-subhead font-medium text-bad">
              <WarningCircle size={18} weight="fill" className="mt-px shrink-0" aria-hidden />
              {failure}
            </p>
          ) : null}

          <div className="section-gap">
            <Button variant="primary" size="lg" block loading={busy} onClick={confirm}>
              {plan.totals.add + plan.totals.replace === 0 ? 'Apply backup' : `Restore ${plural(plan.totals.add + plan.totals.replace, 'row')}`}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function RestoreSheet({ open, onClose, onRestored }: RestoreSheetProps) {
  // Every opening starts clean, so a finished or half-filled restore never greets the next one.
  const [opening, setOpening] = useState(0);
  const [seen, setSeen] = useState(open);
  if (open !== seen) {
    setSeen(open);
    if (open) setOpening((n) => n + 1);
  }
  return (
    <Sheet open={open} onClose={onClose} title="Restore a backup" size="large" leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}>
      <RestoreBody key={opening} onClose={onClose} onRestored={onRestored} />
    </Sheet>
  );
}

export default RestoreSheet;
