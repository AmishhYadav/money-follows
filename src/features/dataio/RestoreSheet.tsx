import { useState } from 'react';
import { Sheet } from '@/ui/Sheet';
import { Card, Pill } from '@/ui/Screen';
import { TextArea } from '@/ui/Controls';
import { Button } from '@/ui/Button';
import { Icon } from '@/ui/icons';
import {
  BACKUP_SCHEMA_VERSION,
  commitBackupRestore,
  validateBackupJson,
  type ValidatedBackup,
} from './data';

export interface RestoreSheetProps {
  open: boolean;
  onClose: () => void;
  onRestored?: () => void;
}

export function RestoreSheet({ open, onClose, onRestored }: RestoreSheetProps) {
  const [rawJson, setRawJson] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [validated, setValidated] = useState<ValidatedBackup | null>(null);
  const [restoredDone, setRestoredDone] = useState(false);

  const inspectJson = (content: string) => {
    setRawJson(content);
    setRestoredDone(false);
    if (!content.trim()) {
      setErrorMsg(null);
      setValidated(null);
      return;
    }
    const res = validateBackupJson(content);
    if (!res.ok) {
      setErrorMsg(res.error);
      setValidated(null);
    } else {
      setErrorMsg(null);
      setValidated(res.backup);
    }
  };

  const handleFileChange = (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      inspectJson(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.readAsText(file);
  };

  const handleConfirmRestore = () => {
    if (!validated) return;
    commitBackupRestore(validated);
    setRestoredDone(true);
    onRestored?.();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Restore JSON backup"
      size="lg"
      footer={
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
            Only schema version {BACKUP_SCHEMA_VERSION} backups are accepted
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="ghost" onClick={onClose}>
              {restoredDone ? 'Done' : 'Cancel'}
            </Button>
            {!restoredDone && (
              <Button
                variant="primary"
                disabled={!validated}
                onClick={handleConfirmRestore}
              >
                Confirm restore
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 14px',
              borderRadius: 'var(--r-md)',
              background: 'var(--bg-sunken)',
              border: '1px solid var(--border-subtle)',
              fontSize: 'var(--text-sm)',
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            <Icon name="upload" size={15} />
            <span>{fileName ?? 'Choose backup .json'}</span>
            <input
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => handleFileChange(e.target.files?.[0])}
            />
          </label>
        </div>

        <TextArea
          label="Or paste backup JSON"
          rows={5}
          value={rawJson}
          onChange={(e) => inspectJson(e.target.value)}
          placeholder={`{"app": "money-follows", "version": ${BACKUP_SCHEMA_VERSION}, "data": { ... }}`}
        />

        {errorMsg && (
          <Card
            style={{
              border: '1px solid var(--neg-ink)',
              background: 'var(--bg-sunken)',
              padding: 12,
            }}
          >
            <div
              role="alert"
              style={{
                color: 'var(--neg-ink)',
                fontSize: 'var(--text-sm)',
                fontWeight: 500,
              }}
            >
              {errorMsg}
            </div>
          </Card>
        )}

        {validated && !restoredDone && (
          <Card style={{ background: 'var(--bg-sunken)', padding: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                  Backup summary before restore
                </span>
                <Pill tone="positive">Schema v{validated.version}</Pill>
              </div>
              {validated.exportedAt && (
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                  Exported at {validated.exportedAt.slice(0, 19).replace('T', ' ')}
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <Pill>{validated.counts.transactions} entries</Pill>
                <Pill>{validated.counts.accounts} accounts</Pill>
                <Pill>{validated.counts.categories} categories</Pill>
                <Pill>{validated.counts.budgets} budgets</Pill>
                <Pill>{validated.counts.recurring} recurring</Pill>
                <Pill>{validated.counts.people} people</Pill>
                <Pill>{validated.counts.loans} loans</Pill>
                <Pill>{validated.counts.goals} goals</Pill>
                <Pill>{validated.counts.rules} rules</Pill>
              </div>
            </div>
          </Card>
        )}

        {restoredDone && (
          <Card style={{ background: 'var(--bg-sunken)', padding: 12 }}>
            <div
              role="status"
              style={{
                color: 'var(--pos-ink)',
                fontWeight: 600,
                fontSize: 'var(--text-sm)',
              }}
            >
              Backup restored cleanly.
            </div>
          </Card>
        )}
      </div>
    </Sheet>
  );
}

export default RestoreSheet;
