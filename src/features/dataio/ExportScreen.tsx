import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAccounts, useCategories, useProfile, useLedger } from '@/data/hooks';
import { inPeriod, localDateOf, periodOf, shiftPeriod, todayISO, type Period } from '@core/dates';
import { incomeOf, spendParts } from '@core/ledger';
import { Screen, Section, Card, Pill, SelectField, Button, Amount, Icon } from '../capture/feature-ui';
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

function shortDate(date: string): string {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`));
}

export function ExportScreen() {
  const nav = useNavigate();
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

  const exportCsv = () => {
    const contents = exportTransactionsCsv({ startDate: selectedPeriod.start, endDate: selectedPeriod.end });
    triggerDownload(`money-follows-${selectedPeriod.month}.csv`, contents, 'text/csv;charset=utf-8');
  };

  const exportJson = () => {
    triggerDownload(`money-follows-backup-${todayISO(timezone)}.json`, exportBackupJsonString(), 'application/json;charset=utf-8');
  };

  return (
    <Screen title="Import & export" subtitle="Your data belongs to you — export or restore anytime" back>
      <Section title="Export & backup" subtitle="Download a period CSV or a full offline JSON snapshot">
        <div className="flex flex-col gap-3">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-body font-semibold">Transactions CSV</div>
                <div className="text-footnote text-ink-2">{ledger.txns.length} live entries, formatted for spreadsheets</div>
              </div>
              <Button size="sm" variant="secondary" icon={<Icon name="download" />} onClick={exportCsv}>Download CSV</Button>
            </div>
          </Card>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-body font-semibold">Full JSON backup <Pill>v{BACKUP_SCHEMA_VERSION}</Pill></div>
                <div className="text-footnote text-ink-2">A complete local snapshot that can be restored after review.</div>
              </div>
              <Button size="sm" variant="secondary" icon={<Icon name="download" />} onClick={exportJson}>Backup JSON</Button>
            </div>
          </Card>
        </div>
      </Section>

      <Section title="Import & restore" subtitle="Preview CSV rows before they enter your review inbox">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-body font-semibold">Import CSV</div>
            <div className="text-footnote text-ink-2">Supports common finance exports and generic bank statements.</div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" icon={<Icon name="upload" />} onClick={() => nav('/settings/import')}>Open wizard</Button>
            <Button size="sm" variant="secondary" onClick={() => setRestoreOpen(true)}>Restore JSON</Button>
          </div>
        </div>
      </Section>

      <Section
        title="Printable statement"
        subtitle="Choose a budget period, then print or save it as PDF"
        action={<div className="mf-no-print flex items-center gap-2"><SelectField aria-label="Statement period" value={selectedStart} onChange={(event) => setSelectedStart(event.target.value)} options={periods.map((period) => ({ value: period.start, label: monthLabel(period) }))} /><Button size="sm" variant="secondary" onClick={() => window.print()}>Print / PDF</Button></div>}
      >
        <div className="mf-print-statement">
          <header className="mf-statement-header">
            <div>
              <div className="text-title3 font-semibold">Money Follows · Statement</div>
              <div className="text-footnote text-ink-2">{profile?.display_name ?? 'Personal ledger'} · {monthLabel(selectedPeriod)}</div>
              <div className="text-footnote text-ink-2">{shortDate(selectedPeriod.start)} – {shortDate(selectedPeriod.end)}</div>
            </div>
            <div className="text-right text-footnote text-ink-2">Generated {shortDate(todayISO(timezone))}<br />{selectedTransactions.length} entries</div>
          </header>
          <div className="mf-statement-summary">
            <div><div className="text-footnote text-ink-2">Income</div><Amount value={totals.income} kind="income" size="title" currency={baseCurrency} /></div>
            <div><div className="text-footnote text-ink-2">Outflow</div><Amount value={totals.expenses} kind="expense" size="title" currency={baseCurrency} /></div>
            <div><div className="text-footnote text-ink-2">Net saved</div><Amount value={totals.net} sign="always" size="title" currency={baseCurrency} /></div>
          </div>
          <table className="mf-statement-table">
            <thead><tr><th>Date</th><th>Payee</th><th>Category</th><th>Account</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {selectedTransactions.map((txn) => {
                const date = ledger.dateOf.get(txn.id) ?? localDateOf(txn.occurred_at, timezone);
                return <tr key={txn.id}>
                  <td>{shortDate(date)}</td>
                  <td>{txn.payee || txn.note || 'Entry'}</td>
                  <td>{txn.kind === 'transfer' ? 'Transfer' : txn.kind === 'adjustment' ? 'Adjustment' : (txn.category_id && categoryNames.get(txn.category_id)) || 'Uncategorised'}</td>
                  <td>{(txn.account_id && accountNames.get(txn.account_id)) || '—'}</td>
                  <td className="num"><Amount value={txn.amount} kind={txn.kind === 'adjustment' ? 'adjustment' : txn.kind} size="xs" currency={txn.currency} /></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </Section>
      <RestoreSheet open={restoreOpen} onClose={() => setRestoreOpen(false)} />
    </Screen>
  );
}

export default ExportScreen;
