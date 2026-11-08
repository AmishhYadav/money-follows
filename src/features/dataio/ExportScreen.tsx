import { useMemo, useState } from 'react';
import { ArrowCounterClockwise, DownloadSimple, FileArrowDown, Printer, UploadSimple } from '@phosphor-icons/react';
import { useAccounts, useCategories, useProfile, useLedger } from '@/data/hooks';
import { inPeriod, localDateOf, periodOf, shiftPeriod, todayISO, type Period } from '@core/dates';
import { incomeOf, spendParts } from '@core/ledger';
import { fmtDateShort, plural } from '@core/format';
import { Amount } from '@/ui/Amount';
import { FieldRow, Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { toast } from '@/ui/Toast';
import { NativeSelect } from '../accounts/Form';
import { BACKUP_SCHEMA_VERSION, exportBackupJsonString, exportTransactionsCsv } from './data';
import { RestoreSheet } from './RestoreSheet';
import './statement.css';

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function monthLabel(period: Period): string {
  const month = period.month;
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${month}-01T12:00:00Z`));
}

const SCREEN_ROWS = 10;

export function ExportScreen() {
  const profile = useProfile();
  const accounts = useAccounts();
  const categories = useCategories();
  const ledger = useLedger();
  const timezone = profile?.timezone ?? 'UTC';
  const baseCurrency = profile?.base_currency ?? 'INR';
  const startDay = profile?.month_start_day ?? 1;
  const currentPeriod = periodOf(todayISO(timezone), startDay);
  const periods = useMemo(() => Array.from({ length: 6 }, (_, index) => shiftPeriod(currentPeriod, -index, startDay)), [currentPeriod.start, startDay]);
  const [selectedStart, setSelectedStart] = useState(currentPeriod.start);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const selectedPeriod = periods.find((period) => period.start === selectedStart) ?? currentPeriod;

  const categoryNames = useMemo(() => new Map(categories.map((category) => [category.id, category.name])), [categories]);
  const accountNames = useMemo(() => new Map(accounts.map((account) => [account.id, account.name])), [accounts]);
  const selectedTransactions = useMemo(() => ledger.txns.filter((txn) => {
    const date = ledger.dateOf.get(txn.id) ?? localDateOf(txn.occurred_at, timezone);
    return inPeriod(date, selectedPeriod);
  }), [ledger.txns, ledger.dateOf, selectedPeriod.start, selectedPeriod.end, timezone]);
  const totals = useMemo(() => {
    let income = 0;
    let expenses = 0;
    for (const txn of selectedTransactions) {
      if (txn.exclude_from_budget || txn.kind === 'transfer' || txn.kind === 'adjustment') continue;
      income += incomeOf(txn, ledger.isExpenseCategory);
      expenses += spendParts(txn, ledger.lines.get(txn.id), ledger.isExpenseCategory).reduce((sum, part) => sum + part.amount, 0);
    }
    return { income, expenses, net: income - expenses };
  }, [selectedTransactions, ledger.isExpenseCategory, ledger.lines]);

  const label = monthLabel(selectedPeriod);
  const count = selectedTransactions.length;

  const exportCsv = () => {
    try {
      const contents = exportTransactionsCsv({ startDate: selectedPeriod.start, endDate: selectedPeriod.end });
      triggerDownload(`money-follows-${selectedPeriod.month}.csv`, contents, 'text/csv;charset=utf-8');
      toast(`Exported ${plural(count, 'entry', 'entries')} for ${label}`, { tone: 'info' });
    } catch {
      toast('Could not make the CSV. Try again.', { tone: 'error' });
    }
  };

  const exportJson = () => {
    try {
      triggerDownload(`money-follows-backup-${todayISO(timezone)}.json`, exportBackupJsonString(), 'application/json;charset=utf-8');
      toast('Backup downloaded. Keep it somewhere safe.', { tone: 'info' });
    } catch {
      toast('Could not make the backup. Try again.', { tone: 'error' });
    }
  };

  return (
    <Screen title="Import & export" subtitle="Your data is yours: take it out or bring it in" back="Settings" backTo="/settings">
      <Section footer="The CSV and the printable statement cover this budget period.">
        <FieldRow label="Period">
          <NativeSelect value={selectedStart} onChange={(event) => setSelectedStart(event.target.value)} aria-label="Budget period">
            {periods.map((period) => (
              <option key={period.start} value={period.start}>
                {monthLabel(period)}
              </option>
            ))}
          </NativeSelect>
        </FieldRow>
      </Section>

      <Section title="Export" footer="The backup holds everything and is the only file you can restore from.">
        <Row
          icon={<DownloadSimple size={17} aria-hidden />}
          title="Transactions CSV"
          subtitle={count === 0 ? `No entries in ${label}` : `${plural(count, 'entry', 'entries')} in ${label}, for spreadsheets`}
          onClick={exportCsv}
          disabled={count === 0}
        />
        <Row
          icon={<FileArrowDown size={17} aria-hidden />}
          title="Full backup"
          subtitle={`Everything in your ledger as JSON, format v${BACKUP_SCHEMA_VERSION}`}
          onClick={exportJson}
        />
      </Section>

      <Section title="Bring data in" footer="Imports and restores show you a preview first.">
        <Row icon={<UploadSimple size={17} aria-hidden />} title="Import a CSV" subtitle="A bank statement or another app's export" to="/settings/import" />
        <Row icon={<ArrowCounterClockwise size={17} aria-hidden />} title="Restore a backup" subtitle="From a Money Follows JSON file" onClick={() => setRestoreOpen(true)} chevron />
      </Section>

      <Section title="Statement" footer="The month on paper: totals and every entry.">
        <Row icon={<Printer size={17} aria-hidden />} title={`Print ${label}`} subtitle="Print or save as PDF" onClick={() => window.print()} />
      </Section>

      <article className="mf-print-statement section-gap" aria-label={`Statement for ${label}`}>
        <header className="mf-statement-header">
          <div className="min-w-0">
            <h2 className="text-title3 font-semibold">Money Follows statement</h2>
            <p className="text-footnote text-ink-2">{profile?.display_name ?? 'Personal ledger'} · {label}</p>
            <p className="text-footnote text-ink-2">{fmtDateShort(selectedPeriod.start)} to {fmtDateShort(selectedPeriod.end)}</p>
          </div>
          <p className="text-right text-footnote text-ink-2">Generated {fmtDateShort(todayISO(timezone))}<br />{plural(count, 'entry', 'entries')}</p>
        </header>
        <dl className="mf-statement-summary">
          <div><dt className="text-footnote text-ink-2">Income</dt><dd><Amount value={totals.income} kind="income" size="title" currency={baseCurrency} /></dd></div>
          <div><dt className="text-footnote text-ink-2">Spent</dt><dd><Amount value={totals.expenses} kind="expense" size="title" currency={baseCurrency} /></dd></div>
          <div><dt className="text-footnote text-ink-2">Net</dt><dd><Amount value={totals.net} kind={totals.net > 0 ? 'income' : 'neutral'} size="title" currency={baseCurrency} /></dd></div>
        </dl>
        {count === 0 ? (
          <p className="py-6 text-center text-subhead text-ink-2">Nothing was recorded in {label}.</p>
        ) : (
          <div className="mf-statement-scroll">
            <table className="mf-statement-table">
              <caption className="sr-only">Entries for {label}</caption>
              <thead><tr><th scope="col">Date</th><th scope="col">Payee</th><th scope="col" className="mf-col-extra">Category</th><th scope="col" className="mf-col-extra">Account</th><th scope="col" className="num">Amount</th></tr></thead>
              <tbody>
                {selectedTransactions.map((txn, index) => {
                  const date = ledger.dateOf.get(txn.id) ?? localDateOf(txn.occurred_at, timezone);
                  return <tr key={txn.id} className={index >= SCREEN_ROWS ? 'mf-extra-row' : undefined}>
                    <td>{fmtDateShort(date)}</td>
                    <td>{txn.payee || txn.note || 'Entry'}</td>
                    <td className="mf-col-extra">{txn.kind === 'transfer' ? 'Transfer' : txn.kind === 'adjustment' ? 'Adjustment' : (txn.category_id && categoryNames.get(txn.category_id)) || 'Uncategorised'}</td>
                    <td className="mf-col-extra">{(txn.account_id && accountNames.get(txn.account_id)) || 'None'}</td>
                    <td className="num"><Amount value={txn.amount} kind={txn.kind === 'adjustment' ? 'neutral' : txn.kind} size="inherit" currency={txn.currency} /></td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        )}
        {count > SCREEN_ROWS ? (
          <p className="mf-no-print mt-3 text-footnote text-ink-2">Showing the first {SCREEN_ROWS} of {count} entries here. The printout has all of them.</p>
        ) : null}
      </article>

      <RestoreSheet open={restoreOpen} onClose={() => setRestoreOpen(false)} />
    </Screen>
  );
}

export default ExportScreen;
