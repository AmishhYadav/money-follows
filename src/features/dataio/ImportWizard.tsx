import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Screen, Section, Card, Pill, Empty, SelectField, Button, Amount, Icon } from '../capture/feature-ui';
import { TextArea } from '@/ui/Controls';
import { useAccounts, useCategories, useProfile } from '@/data/hooks';
import {
  CSV_PRESETS,
  detectCsvPreset,
  parseCsvTable,
  resolveColumnMapping,
  type CsvColumnMapping,
  type CsvPresetId,
} from '@core/csv';
import type { UUID } from '@core/types';
import {
  commitCsvImport,
  prepareCsvImportPreview,
  type ImportPreviewItem,
} from './data';

const SAMPLE_CSV = `Date,Narration,Debit,Credit,Ref No.
05/11/2026,UPI-SWIGGY-swiggy@axisbank,320.00,,431011223344
06/11/2026,UPI-BENGALURU METRO-bmrc@sbi,60.00,,431122334455
06/11/2026,NEFT-FREELANCE DESIGN INVOICE,,18500.00,NEFT99887766
07/11/2026,POS BLUE TOKAI COFFEE,290.00,,431233445566`;

const STEP_LABELS = [
  '1. Upload & preset',
  '2. Map columns',
  '3. Preview & dedupe',
  '4. Confirm to inbox',
];

export function ImportWizard() {
  const nav = useNavigate();
  const accounts = useAccounts().filter((a) => !a.archived);
  const categories = useCategories();
  const profile = useProfile();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [preset, setPreset] = useState<CsvPresetId>('bank_generic');
  const [rawCsv, setRawCsv] = useState<string>('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [defaultAccountId, setDefaultAccountId] = useState<string>(
    () => profile?.settings.default_account_id ?? accounts[0]?.id ?? '',
  );
  const [mappingOverrides, setMappingOverrides] = useState<Partial<CsvColumnMapping>>({});
  const [items, setItems] = useState<ImportPreviewItem[]>([]);
  const [importedCount, setImportedCount] = useState<number | null>(null);

  const headers = useMemo(() => {
    const table = parseCsvTable(rawCsv);
    if (table.length === 0) return [];
    for (let i = 0; i < Math.min(table.length, 10); i++) {
      const r = table[i];
      if (
        r.length >= 3 &&
        r.some((c) => /\b(?:date|time)\b/i.test(c)) &&
        r.some((c) => /\b(?:amount|inr|cost|debit|credit|withdrawal|deposit)\b/i.test(c))
      ) {
        return r.map((h) => h.trim());
      }
    }
    return table[0].map((h) => h.trim());
  }, [rawCsv]);

  const resolvedMapping = useMemo(
    () => resolveColumnMapping(headers, preset, mappingOverrides),
    [headers, preset, mappingOverrides],
  );

  const catMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setRawCsv(content);
      const table = parseCsvTable(content);
      if (table.length > 0) {
        const autoPreset = detectCsvPreset(table[0]);
        setPreset(autoPreset);
        setMappingOverrides({});
      }
    };
    reader.readAsText(file);
  };

  const handleLoadSample = () => {
    setFileName('sample-bank-statement.csv');
    setRawCsv(SAMPLE_CSV);
    setPreset('bank_generic');
    setMappingOverrides({});
  };

  const goToStep2 = () => {
    if (!rawCsv.trim()) return;
    setStep(2);
  };

  const goToStep3 = () => {
    const preview = prepareCsvImportPreview(rawCsv, {
      preset,
      mapping: resolvedMapping,
      defaultAccountId: (defaultAccountId || null) as UUID | null,
    });
    setItems(preview.items);
    setImportedCount(null);
    setStep(3);
  };

  const toggleItem = (idx: number) => {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, selected: !it.selected } : it)),
    );
  };

  const selectedCount = useMemo(
    () => items.filter((i) => i.selected).length,
    [items],
  );
  const duplicateCount = useMemo(
    () => items.filter((i) => i.duplicate).length,
    [items],
  );
  const ruleMatchCount = useMemo(
    () => items.filter((i) => i.matchedRuleIds.length > 0).length,
    [items],
  );

  const handleConfirmImport = () => {
    const created = commitCsvImport(items, preset);
    setImportedCount(created.length);
  };

  const colOptions = useMemo(
    () => [
      { value: '', label: '— Not mapped —' },
      ...headers.map((h) => ({ value: h, label: h })),
    ],
    [headers],
  );

  return (
    <Screen
      title="Import CSV"
      subtitle="Bring statements or exports from other apps into your inbox"
      back
    >
      <div
        style={{
          display: 'flex',
          gap: 6,
          flexWrap: 'wrap',
          marginBottom: 16,
        }}
      >
        {STEP_LABELS.map((label, idx) => {
          const sNum = (idx + 1) as 1 | 2 | 3 | 4;
          const active = step === sNum;
          return (
            <Pill key={label} tone={active ? 'accent' : 'neutral'}>
              {label}
            </Pill>
          );
        })}
      </div>

      {step === 1 && (
        <>
          <Section
            title="Step 1 · Choose format & file"
            subtitle="Pick an app preset or generic bank statement CSV"
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {(Object.keys(CSV_PRESETS) as Array<Exclude<CsvPresetId, 'custom'>>).map(
                (key) => {
                  const p = CSV_PRESETS[key];
                  const selected = preset === p.id;
                  return (
                    <Card
                      key={p.id}
                      onClick={() => {
                        setPreset(p.id);
                        setMappingOverrides({});
                      }}
                      style={{
                        cursor: 'pointer',
                        border: selected
                          ? '1px solid var(--accent)'
                          : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
                            {p.name}
                          </div>
                          <div
                            style={{
                              fontSize: 'var(--text-xs)',
                              color: 'var(--ink-secondary)',
                            }}
                          >
                            {p.description}
                          </div>
                        </div>
                        {selected && <Pill tone="accent">Selected</Pill>}
                      </div>
                    </Card>
                  );
                },
              )}
            </div>
          </Section>

          <Section title="Upload CSV or paste contents">
            <Card>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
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
                    <span>{fileName ?? 'Choose CSV file'}</span>
                    <input
                      type="file"
                      accept=".csv,text/csv,text/plain"
                      style={{ display: 'none' }}
                      onChange={(e) => handleFileUpload(e.target.files?.[0])}
                    />
                  </label>
                  <Button size="sm" variant="ghost" onClick={handleLoadSample}>
                    Load sample CSV
                  </Button>
                </div>

                <TextArea
                  label="CSV contents"
                  rows={5}
                  value={rawCsv}
                  onChange={(e) => setRawCsv(e.target.value)}
                  placeholder="Date,Narration,Debit,Credit..."
                />

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    variant="primary"
                    disabled={!rawCsv.trim()}
                    onClick={goToStep2}
                  >
                    Next: Map columns
                  </Button>
                </div>
              </div>
            </Card>
          </Section>
        </>
      )}

      {step === 2 && (
        <Section
          title="Step 2 · Map columns"
          subtitle="Verify how your CSV headers map to Money Follows fields"
        >
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <SelectField
                label="Default target account"
                value={defaultAccountId}
                onChange={(e) => setDefaultAccountId(e.target.value)}
                options={accounts.map((a) => ({ value: a.id, label: a.name }))}
              />

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                  gap: 10,
                }}
              >
                <SelectField
                  label="Date column"
                  value={resolvedMapping.date ?? ''}
                  onChange={(e) =>
                    setMappingOverrides((m) => ({ ...m, date: e.target.value || undefined }))
                  }
                  options={colOptions}
                />
                <SelectField
                  label="Amount column (single)"
                  value={resolvedMapping.amount ?? ''}
                  onChange={(e) =>
                    setMappingOverrides((m) => ({ ...m, amount: e.target.value || undefined }))
                  }
                  options={colOptions}
                />
                <SelectField
                  label="Debit / Withdrawal column"
                  value={resolvedMapping.debit ?? ''}
                  onChange={(e) =>
                    setMappingOverrides((m) => ({ ...m, debit: e.target.value || undefined }))
                  }
                  options={colOptions}
                />
                <SelectField
                  label="Credit / Deposit column"
                  value={resolvedMapping.credit ?? ''}
                  onChange={(e) =>
                    setMappingOverrides((m) => ({ ...m, credit: e.target.value || undefined }))
                  }
                  options={colOptions}
                />
                <SelectField
                  label="Payee / Merchant column"
                  value={resolvedMapping.payee ?? ''}
                  onChange={(e) =>
                    setMappingOverrides((m) => ({ ...m, payee: e.target.value || undefined }))
                  }
                  options={colOptions}
                />
                <SelectField
                  label="Note / Narration column"
                  value={resolvedMapping.note ?? ''}
                  onChange={(e) =>
                    setMappingOverrides((m) => ({ ...m, note: e.target.value || undefined }))
                  }
                  options={colOptions}
                />
                <SelectField
                  label="Category column"
                  value={resolvedMapping.category ?? ''}
                  onChange={(e) =>
                    setMappingOverrides((m) => ({ ...m, category: e.target.value || undefined }))
                  }
                  options={colOptions}
                />
                <SelectField
                  label="Account / Wallet column"
                  value={resolvedMapping.account ?? ''}
                  onChange={(e) =>
                    setMappingOverrides((m) => ({ ...m, account: e.target.value || undefined }))
                  }
                  options={colOptions}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  marginTop: 8,
                }}
              >
                <Button variant="ghost" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button variant="primary" onClick={goToStep3}>
                  Next: Preview & deduplicate
                </Button>
              </div>
            </div>
          </Card>
        </Section>
      )}

      {step === 3 && (
        <Section
          title="Step 3 · Preview & deduplicate"
          subtitle="Nothing is saved yet. Duplicates are unchecked automatically."
        >
          <Card style={{ marginBottom: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Pill tone="accent">{selectedCount} selected to import</Pill>
                <Pill>{duplicateCount} duplicates skipped</Pill>
                {ruleMatchCount > 0 && (
                  <Pill tone="positive">{ruleMatchCount} categorised by rules</Pill>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
                  Back
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={selectedCount === 0}
                  onClick={() => setStep(4)}
                >
                  Continue ({selectedCount})
                </Button>
              </div>
            </div>
          </Card>

          {items.length === 0 ? (
            <Empty
              title="No valid rows found"
              body="Check your column mappings in Step 2 to ensure Date and Amount/Debit/Credit columns match."
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {items.map((item, idx) => (
                <Card
                  key={`${item.row.dedupeKey}-${idx}`}
                  onClick={() => toggleItem(idx)}
                  style={{
                    cursor: 'pointer',
                    opacity: item.selected ? 1 : 0.55,
                    padding: 12,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={() => toggleItem(idx)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Select ${item.payee}`}
                      />
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
                          {item.payee}
                        </div>
                        <div
                          style={{
                            fontSize: 'var(--text-xs)',
                            color: 'var(--ink-secondary)',
                          }}
                        >
                          {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${item.row.date}T12:00:00Z`))}
                          {item.categoryId
                            ? ` · ${catMap.get(item.categoryId) ?? 'Categorised'}`
                            : ' · Uncategorised'}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {item.duplicate && <Pill tone="warning">Duplicate</Pill>}
                      <Amount
                        value={item.row.amount}
                        kind={item.row.kind}
                        size="sm"
                        weight={600}
                      />
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </Section>
      )}

      {step === 4 && (
        <Section
          title="Step 4 · Confirm import into inbox"
          subtitle="Imported entries land in your inbox so you can review or undo in one tap"
        >
          <Card>
            {importedCount === null ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ fontSize: 'var(--text-base)', fontWeight: 600 }}>
                  Ready to import {selectedCount}{' '}
                  {selectedCount === 1 ? 'entry' : 'entries'} into your inbox
                </div>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                  Each imported entry is marked for review and given a deterministic deduplication key so re-uploading the same file will never create duplicates.
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Button variant="ghost" onClick={() => setStep(3)}>
                    Back to preview
                  </Button>
                  <Button
                    variant="primary"
                    disabled={selectedCount === 0}
                    onClick={handleConfirmImport}
                  >
                    Confirm & import {selectedCount}{' '}
                    {selectedCount === 1 ? 'entry' : 'entries'}
                  </Button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    fontWeight: 600,
                    fontSize: 'var(--text-md)',
                    color: 'var(--pos-ink)',
                  }}
                >
                  Imported {importedCount}{' '}
                  {importedCount === 1 ? 'entry' : 'entries'} into your inbox.
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button variant="primary" onClick={() => nav('/inbox')}>
                    Review in inbox
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setImportedCount(null);
                      setStep(1);
                    }}
                  >
                    Import another file
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </Section>
      )}
    </Screen>
  );
}

export default ImportWizard;
