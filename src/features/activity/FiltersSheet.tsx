// Filters as a form. It edits the same query string the search box does (cat:food, kind:income,
// after:2026-11-01 …), so a filter can be typed, built here, saved, and means the same everywhere.

import { useState } from 'react';
import { X } from '@phosphor-icons/react';
import { addDays } from '@core/dates.ts';
import { getToken, parseMajor, setToken, tokenize } from '@core/search.ts';
import { useBaseCurrency, useModes, usePeriod, useTable } from '@/data/hooks';
import { ActionSheet, Sheet, SheetButton } from '@/ui/Sheet';
import { Section, Row, FieldRow } from '@/ui/List';
import { CaretRight } from '@phosphor-icons/react';
import { CommitInput, PickerInput, Segmented, Switch } from '@/ui/Controls';
import { AccountSheet } from '@/features/quickadd/Chips';
import { CategorySheet } from '@/features/quickadd/CategoryPicker';

type When = 'any' | 'month' | 'last' | 'custom';
type Kind = 'any' | 'expense' | 'income' | 'transfer';

const FLAGS: Array<{ raw: string; label: string }> = [
  { raw: 'is:review', label: 'Needs review' },
  { raw: 'is:pending', label: 'Pending' },
  { raw: 'is:split', label: 'Split with people' },
  { raw: 'has:receipt', label: 'Has a receipt' },
  { raw: 'is:excluded', label: 'Left out of budget' },
];

const has = (q: string, raw: string) => tokenize(q).includes(raw);
const toggle = (q: string, raw: string) => (has(q, raw) ? tokenize(q).filter((t) => t !== raw).join(' ') : [...tokenize(q), raw].join(' '));

export function FiltersSheet({
  open,
  onClose,
  query,
  onQuery,
  count,
}: {
  open: boolean;
  onClose: () => void;
  query: string;
  onQuery: (q: string) => void;
  /** How many transactions the current query shows. */
  count: number;
}) {
  const currency = useBaseCurrency();
  const modes = useModes();
  const accounts = useTable('accounts');
  const categories = useTable('categories');
  const [picker, setPicker] = useState<null | 'cat' | 'acct' | 'mode'>(null);
  const month = usePeriod(0);
  const last = usePeriod(-1);

  const kind = (getToken(query, 'kind') as Kind | null) ?? 'any';
  const cat = getToken(query, 'cat');
  const acct = getToken(query, 'acct');
  const mode = getToken(query, 'mode');
  const after = getToken(query, 'after');
  const before = getToken(query, 'before');
  const min = getToken(query, 'min') ?? '';
  const max = getToken(query, 'max') ?? '';
  const tag = getToken(query, 'tag') ?? '';

  const monthRange = { after: month.start, before: addDays(month.end, 1) };
  const lastRange = { after: last.start, before: addDays(last.end, 1) };
  const when: When = !after && !before ? 'any' : after === monthRange.after && before === monthRange.before ? 'month' : after === lastRange.after && before === lastRange.before ? 'last' : 'custom';

  const setRange = (r: { after: string | null; before: string | null }) => onQuery(setToken(setToken(query, 'after', r.after), 'before', r.before));
  const money = (v: string) => (v && parseMajor(v.trim(), currency) === null ? null : v.trim() || null);

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title="Filters"
        leading={<SheetButton onClick={() => onQuery('')}>Reset</SheetButton>}
        trailing={
          <SheetButton strong onClick={onClose}>
            {count === 1 ? 'Show 1' : `Show ${count}`}
          </SheetButton>
        }
      >
        <div className="px-4 pb-8">
          <div>
            <Segmented<Kind>
              label="Type"
              value={kind}
              onChange={(v) => onQuery(setToken(query, 'kind', v === 'any' ? null : v))}
              options={[
                { value: 'any', label: 'All' },
                { value: 'expense', label: 'Expenses' },
                { value: 'income', label: 'Income' },
                { value: 'transfer', label: 'Transfers' },
              ]}
            />
          </div>

          <Section title="Where">
            <FilterRow title="Category" value={cat} onOpen={() => setPicker('cat')} onClear={() => onQuery(setToken(query, 'cat', null))} />
            <FilterRow title="Account" value={acct} onOpen={() => setPicker('acct')} onClear={() => onQuery(setToken(query, 'acct', null))} />
            <FilterRow title="Paid with" value={mode} onOpen={() => setPicker('mode')} onClear={() => onQuery(setToken(query, 'mode', null))} />
          </Section>

          <div className="section-gap">
            <h3 className="eyebrow mb-2 px-4">When</h3>
            <Segmented<When>
              label="When"
              value={when}
              onChange={(v) => {
                if (v === 'any') setRange({ after: null, before: null });
                else if (v === 'month') setRange(monthRange);
                else if (v === 'last') setRange(lastRange);
                else setRange({ after: after ?? monthRange.after, before: before ?? monthRange.before });
              }}
              options={[
                { value: 'any', label: 'Any time' },
                { value: 'month', label: 'This month' },
                { value: 'last', label: 'Last month' },
                { value: 'custom', label: 'Pick' },
              ]}
            />
            {when === 'custom' ? (
              <div className="card-flat mt-3 overflow-hidden">
                <FieldRow label="From">
                  <PickerInput type="date" value={after ?? ''} onChange={(e) => setRange({ after: e.target.value || null, before })} />
                </FieldRow>
                <FieldRow label="Up to and including">
                  <PickerInput type="date" value={before ? addDays(before, -1) : ''} onChange={(e) => setRange({ after, before: e.target.value ? addDays(e.target.value, 1) : null })} />
                </FieldRow>
              </div>
            ) : null}
          </div>

          <Section title="Amount and tag" className="mt-7">
            <FieldRow label="At least">
              <CommitInput value={min} allowEmpty inputMode="decimal" placeholder="Any" aria-label="Minimum amount" onCommit={(v) => onQuery(setToken(query, 'min', money(v)))} />
            </FieldRow>
            <FieldRow label="At most">
              <CommitInput value={max} allowEmpty inputMode="decimal" placeholder="Any" aria-label="Maximum amount" onCommit={(v) => onQuery(setToken(query, 'max', money(v)))} />
            </FieldRow>
            <FieldRow label="Tag">
              <CommitInput value={tag} allowEmpty placeholder="Any" autoCapitalize="none" aria-label="Tag" onCommit={(v) => onQuery(setToken(query, 'tag', v.replace(/^#/, '') || null))} />
            </FieldRow>
          </Section>

          <Section title="Only show" className="mt-7">
            {FLAGS.map((f) => (
              <Row key={f.raw} title={f.label} accessory={<Switch checked={has(query, f.raw)} onChange={() => onQuery(toggle(query, f.raw))} label={f.label} />} />
            ))}
          </Section>
        </div>
      </Sheet>

      <CategorySheet
        open={picker === 'cat'}
        onClose={() => setPicker(null)}
        value={null}
        title="Category"
        onPick={(id) => {
          onQuery(setToken(query, 'cat', categories[id]?.name ?? null));
          setPicker(null);
        }}
      />
      <AccountSheet open={picker === 'acct'} onClose={() => setPicker(null)} onPick={(id) => onQuery(setToken(query, 'acct', accounts[id]?.name ?? null))} />
      <ActionSheet
        open={picker === 'mode'}
        onClose={() => setPicker(null)}
        title="Paid with"
        actions={modes.map((m) => ({ label: m.name, onSelect: () => onQuery(setToken(query, 'mode', m.name)) }))}
      />
    </>
  );
}

/** A row that opens a picker, with a separate button to clear it (a button inside a button is not valid). */
function FilterRow({ title, value, onOpen, onClear }: { title: string; value: string | null; onOpen: () => void; onClear: () => void }) {
  return (
    <div className="row flex min-h-11 items-center pr-3 pl-4">
      <button type="button" onClick={onOpen} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left active:opacity-60">
        <span className="flex-1 text-body">{title}</span>
        <span className="max-w-[55%] truncate text-body text-ink-2">{value ?? 'Any'}</span>
        {value ? null : <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />}
      </button>
      {value ? (
        <button type="button" aria-label={`Remove ${title.toLowerCase()} filter`} onClick={onClear} className="relative ml-2 grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-ink-2 before:absolute before:-inset-2">
          <X size={13} weight="bold" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
