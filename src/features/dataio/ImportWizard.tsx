import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Check, CheckCircle, Circle, Warning } from '@phosphor-icons/react';
import { useAccounts, useCategories, useProfile } from '@/data/hooks';
import {
  CSV_PRESETS,
  detectCsvPreset,
  parseCsvTable,
  resolveColumnMapping,
  type CsvColumnMapping,
  type CsvPresetId,
} from '@core/csv';
import { fmtDateShort, plural } from '@core/format';
import type { UUID } from '@core/types';
import { haptic } from '@/lib/haptics';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { TextArea } from '@/ui/Controls';
import { Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { toast } from '@/ui/Toast';
import { Block, Empty, FilePicker, Pill, SelectField } from '../capture/feature-ui';
import { commitCsvImport, prepareCsvImportPreview, type ImportPreviewItem } from './data';

const SAMPLE_CSV = `Date,Narration,Debit,Credit,Ref No.
05/11/2026,UPI-SWIGGY-swiggy@axisbank,320.00,,431011223344
06/11/2026,UPI-BENGALURU METRO-bmrc@sbi,60.00,,431122334455
06/11/2026,NEFT-FREELANCE DESIGN INVOICE,,18500.00,NEFT99887766
07/11/2026,POS BLUE TOKAI COFFEE,290.00,,431233445566`;

const STEP_LABELS = ['Choose a file', 'Match columns', 'Check the rows', 'Add to inbox'];

type Step = 1 | 2 | 3 | 4;

/** What the last import did. `undone` flips if the toast's Undo is used. */
interface ImportResult {
  count: number;
  undone: boolean;
}

const COLUMN_FIELDS: Array<{ key: keyof CsvColumnMapping; label: string }> = [
  { key: 'date', label: 'Date' },
  { key: 'amount', label: 'Amount (one column)' },
  { key: 'debit', label: 'Debit or withdrawal' },
  { key: 'credit', label: 'Credit or deposit' },
  { key: 'payee', label: 'Payee or merchant' },
  { key: 'note', label: 'Note or narration' },
  { key: 'category', label: 'Category' },
  { key: 'account', label: 'Account or wallet' },
];

/** One CSV format. A radio, so the choice is announced and shown with a check, not just a tint. */
function PresetOption({ name, description, selected, onSelect }: { name: string; description: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className="row flex min-h-14 w-full items-center gap-3 py-3 pr-4 pl-4 text-left transition-colors duration-150 hover:bg-press/60 active:bg-press [&:not(:last-child)]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]"
    >
      <span className="min-w-0 flex-1">
        <span className={`block text-body ${selected ? 'font-semibold' : ''}`}>{name}</span>
        <span className="mt-0.5 block text-footnote text-ink-2">{description}</span>
      </span>
      <span className="grid size-6 shrink-0 place-items-center" aria-hidden>
        {selected ? <Check size={18} weight="bold" className="text-tint" /> : null}
      </span>
    </button>
  );
}

/** A previewed row: tap to include or leave it out. */
function PreviewRow({ item, category, onToggle }: { item: ImportPreviewItem; category: string; onToggle: () => void }) {
  const Mark = item.selected ? CheckCircle : Circle;
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={item.selected}
        onClick={onToggle}
        className="row flex min-h-14 w-full items-center gap-3 py-2.5 pr-4 pl-4 text-left transition-colors duration-150 hover:bg-press/60 active:bg-press"
      >
        <Mark size={24} weight={item.selected ? 'fill' : 'regular'} className={`shrink-0 ${item.selected ? 'text-tint' : 'text-ink-3'}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className={`block break-words text-body ${item.selected ? 'font-medium' : 'text-ink-2'}`}>{item.payee}</span>
          <span className="mt-0.5 block text-footnote text-ink-2">
            {fmtDateShort(item.row.date)} · {category}
          </span>
          {item.duplicate ? (
            <span className="mt-1.5 block">
              <Pill tone="warning" icon={<Warning size={12} weight="fill" />}>
                Looks like a duplicate
              </Pill>
            </span>
          ) : null}
        </span>
        <Amount value={item.row.amount} currency={item.row.currency} kind={item.row.kind === 'transfer' ? 'transfer' : item.row.kind === 'income' ? 'income' : item.row.kind === 'expense' ? 'expense' : 'neutral'} size="body" />
      </button>
    </li>
  );
}

export function ImportWizard() {
  const nav = useNavigate();
  const accounts = useAccounts().filter((a) => !a.archived);
  const categories = useCategories();
  const profile = useProfile();

  const [step, setStep] = useState<Step>(1);
  const [preset, setPreset] = useState<CsvPresetId>('bank_generic');
  const [rawCsv, setRawCsv] = useState<string>('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [defaultAccountId, setDefaultAccountId] = useState<string>(() => profile?.settings.default_account_id ?? accounts[0]?.id ?? '');
  const [mappingOverrides, setMappingOverrides] = useState<Partial<CsvColumnMapping>>({});
  const [items, setItems] = useState<ImportPreviewItem[]>([]);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  const resolvedMapping = useMemo(() => resolveColumnMapping(headers, preset, mappingOverrides), [headers, preset, mappingOverrides]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const colOptions = useMemo(() => [{ value: '', label: 'Not used' }, ...headers.map((h) => ({ value: h, label: h }))], [headers]);

  const selectedCount = useMemo(() => items.filter((i) => i.selected).length, [items]);
  const duplicateCount = useMemo(() => items.filter((i) => i.duplicate).length, [items]);
  const ruleMatchCount = useMemo(() => items.filter((i) => i.matchedRuleIds.length > 0).length, [items]);

  const goTo = (next: Step) => {
    setStep(next);
    window.scrollTo({ top: 0 });
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setRawCsv(content);
      const table = parseCsvTable(content);
      if (table.length > 0) {
        setPreset(detectCsvPreset(table[0]));
        setMappingOverrides({});
      }
    };
    reader.onerror = () => toast('Could not read that file. Try another one or paste the rows.', { tone: 'error' });
    reader.readAsText(file);
  };

  const handleLoadSample = () => {
    setFileName('sample-bank-statement.csv');
    setRawCsv(SAMPLE_CSV);
    setPreset('bank_generic');
    setMappingOverrides({});
  };

  const goToPreview = () => {
    const preview = prepareCsvImportPreview(rawCsv, {
      preset,
      mapping: resolvedMapping,
      defaultAccountId: (defaultAccountId || null) as UUID | null,
    });
    setItems(preview.items);
    setResult(null);
    goTo(3);
  };

  const toggleItem = (idx: number) => {
    haptic();
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, selected: !it.selected } : it)));
  };

  const handleConfirmImport = () => {
    setErrorMsg(null);
    try {
      const { created, undo } = commitCsvImport(items, preset);
      haptic('success');
      setResult({ count: created.length, undone: false });
      toast(`Added ${plural(created.length, 'entry', 'entries')} to your review inbox`, {
        action: {
          label: 'Undo',
          run: () => {
            undo();
            setResult((r) => (r ? { ...r, undone: true } : r));
          },
        },
      });
    } catch (err) {
      haptic('warning');
      setErrorMsg(err instanceof Error ? err.message : 'Could not add the entries. Try again.');
    }
  };

  const presetKeys = Object.keys(CSV_PRESETS) as Array<Exclude<CsvPresetId, 'custom'>>;

  return (
    <Screen title="Import CSV" subtitle="Bring in a bank statement or another app's export" back="Settings" backTo="/settings">
      <p className="mb-4 px-1 text-footnote text-ink-2" aria-live="polite">
        <span className="num">Step {step} of 4</span> · {STEP_LABELS[step - 1]}
      </p>

      {step === 1 && (
        <>
          <Section title="Format" footer="Pick the app the file came from. A plain bank statement works with the first option.">
            <div role="radiogroup" aria-label="CSV format">
              {presetKeys.map((key) => {
                const p = CSV_PRESETS[key];
                return (
                  <PresetOption
                    key={p.id}
                    name={p.name}
                    description={p.description}
                    selected={preset === p.id}
                    onSelect={() => {
                      setPreset(p.id);
                      setMappingOverrides({});
                    }}
                  />
                );
              })}
            </div>
          </Section>

          <Section title="File" footer="The file is read on this device. Nothing is added until the last step.">
            <Block>
              <div className="flex flex-wrap items-center gap-2">
                <FilePicker label={fileName ?? 'Choose a CSV file'} accept=".csv,text/csv,text/plain" onFile={handleFileUpload} />
                <Button size="sm" variant="plain" onClick={handleLoadSample}>
                  Try a sample
                </Button>
              </div>
              <TextArea label="Or paste the rows" rows={5} value={rawCsv} onChange={(e) => setRawCsv(e.target.value)} placeholder="Date,Narration,Debit,Credit" spellCheck={false} autoCapitalize="none" />
            </Block>
          </Section>

          <div className="section-gap">
            <Button variant="primary" size="lg" block disabled={!rawCsv.trim()} onClick={() => goTo(2)}>
              Next: match columns
            </Button>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <Section title="Account" footer="Rows without an account of their own go here.">
            <Block>
              {accounts.length === 0 ? (
                <p className="text-subhead text-ink-2">Add an account first, then come back to import.</p>
              ) : (
                <SelectField label="Add rows to" value={defaultAccountId} onChange={(e) => setDefaultAccountId(e.target.value)} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
              )}
            </Block>
          </Section>

          <Section title="Columns" footer="Check how your file's headings map to Money Follows. Most files need no changes.">
            <Block>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
                {COLUMN_FIELDS.map(({ key, label }) => (
                  <SelectField
                    key={key}
                    label={label}
                    value={resolvedMapping[key] ?? ''}
                    onChange={(e) => setMappingOverrides((m) => ({ ...m, [key]: e.target.value || undefined }))}
                    options={colOptions}
                  />
                ))}
              </div>
            </Block>
          </Section>

          <div className="section-gap flex gap-2">
            <Button variant="gray" size="lg" onClick={() => goTo(1)}>
              Back
            </Button>
            <Button variant="primary" size="lg" className="flex-1" onClick={goToPreview}>
              Next: check the rows
            </Button>
          </div>
        </>
      )}

      {step === 3 && (
        <>
          {items.length === 0 ? (
            <Empty
              title="No rows found"
              body="Check that Date and an amount, debit or credit column are matched in the last step."
              action={
                <Button variant="tinted" onClick={() => goTo(2)}>
                  Back to columns
                </Button>
              }
            />
          ) : (
            <>
              <p className="mb-3 px-1 text-subhead text-ink-2" aria-live="polite">
                <span className="font-semibold text-ink num">{selectedCount}</span> of {items.length} will be added.
                {duplicateCount > 0 ? ` ${plural(duplicateCount, 'row')} look like entries you already have and start unchecked.` : ''}
                {ruleMatchCount > 0 ? ` Your rules sorted ${ruleMatchCount}.` : ''}
              </p>
              <Section footer="Tap a row to include or leave it out.">
                <ul>
                  {items.map((item, idx) => (
                    <PreviewRow
                      key={`${item.row.dedupeKey}-${item.row.rowIndex}`}
                      item={item}
                      category={item.categoryId ? (catMap.get(item.categoryId) ?? 'Categorised') : 'Uncategorised'}
                      onToggle={() => toggleItem(idx)}
                    />
                  ))}
                </ul>
              </Section>
              <div className="section-gap flex gap-2">
                <Button variant="gray" size="lg" onClick={() => goTo(2)}>
                  Back
                </Button>
                <Button variant="primary" size="lg" className="flex-1" disabled={selectedCount === 0} onClick={() => goTo(4)}>
                  Continue with {selectedCount}
                </Button>
              </div>
            </>
          )}
        </>
      )}

      {step === 4 &&
        (result === null ? (
          <>
            <Section
              title="Ready"
              footer="They land in your review inbox marked for review, so you can check each one. You can undo right after."
            >
              <Block>
                <p className="text-headline font-semibold">Add {plural(selectedCount, 'entry', 'entries')} to your review inbox</p>
                {errorMsg ? (
                  <p role="alert" className="flex items-start gap-2 text-subhead font-medium text-bad">
                    <Warning size={18} weight="fill" className="mt-px shrink-0" aria-hidden />
                    {errorMsg}
                  </p>
                ) : null}
              </Block>
            </Section>
            <div className="section-gap flex gap-2">
              <Button variant="gray" size="lg" onClick={() => goTo(3)}>
                Back
              </Button>
              <Button variant="primary" size="lg" className="flex-1" disabled={selectedCount === 0} onClick={handleConfirmImport}>
                Add {selectedCount}
              </Button>
            </div>
          </>
        ) : (
          <Empty
            title={result.undone ? 'Import undone' : `Added ${plural(result.count, 'entry', 'entries')}`}
            body={result.undone ? 'Nothing from this file is in your ledger.' : 'They are in your review inbox, waiting for a look.'}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {result.undone ? null : (
                  <Button variant="primary" onClick={() => nav('/inbox')}>
                    Review in inbox
                  </Button>
                )}
                <Button
                  variant="tinted"
                  onClick={() => {
                    setResult(null);
                    setItems([]);
                    goTo(1);
                  }}
                >
                  Import another file
                </Button>
              </div>
            }
          />
        ))}
    </Screen>
  );
}

export default ImportWizard;
