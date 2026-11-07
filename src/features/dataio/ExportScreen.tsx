import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Screen, Section, Card, Pill } from '@/ui/Screen';
import { SelectField } from '@/ui/Controls';
import { Button } from '@/ui/Button';
import { Amount } from '@/ui/Amount';
import { Icon } from '@/ui/icons';
import {
  useAccounts,
  useCategories,
  useProfile,
  useTransactions,
} from '@/data/hooks';
import {
  addMonths,
  currentMonth,
  formatDateShort,
  formatMonthLong,
  inMonth,
  todayISO,
} from '@core/dates';
import { monthCashflow } from '@core/ledger';
import type { YYYYMM } from '@core/types';
import {
  BACKUP_SCHEMA_VERSION,
  exportBackupJsonString,
  exportTransactionsCsv,
} from './data';
import { RestoreSheet } from './RestoreSheet';
import './statement.css';

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ExportScreen() {
  const nav = useNavigate();
  const profile = useProfile();
  const transactions = useTransactions();
  const categories = useCategories();
  const accounts = useAccounts();

  const curMonth = currentMonth();
  const monthOptions = useMemo(() => {
    const list: Array<{ value: YYYYMM; label: string }> = [];
    for (let i = 0; i < 6; i++) {
      const m = addMonths(curMonth, -i);
      list.push({ value: m, label: formatMonthLong(m) });
    }
    return list;
  }, [curMonth]);

  const [selectedMonth, setSelectedMonth] = useState<YYYYMM>(curMonth);
  const [restoreOpen, setRestoreOpen] = useState(false);

  const catMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );
  const acctMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts],
  );

  const statementTxns = useMemo(
    () =>
      transactions
        .filter((t) => inMonth(t.date, selectedMonth) && !t.parent_id)
        .sort((a, b) => a.date.localeCompare(b.date)),
    [transactions, selectedMonth],
  );

  const flow = useMemo(
    () => monthCashflow(transactions, selectedMonth),
    [transactions, selectedMonth],
  );

  const handleDownloadCsv = () => {
    const csv = exportTransactionsCsv();
    triggerDownload(`money-follows-${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleDownloadJson = () => {
    const jsonStr = exportBackupJsonString();
    triggerDownload(
      `money-follows-backup-v${BACKUP_SCHEMA_VERSION}-${todayISO()}.json`,
      jsonStr,
      'application/json;charset=utf-8',
    );
  };

  const handlePrintStatement = () => {
    window.print();
  };

  return (
    <Screen
      title="Import & export"
      subtitle="Your data belongs to you — export or restore anytime"
      back
    >
      <Section
        title="Export & backup"
        subtitle="Download spreadsheets or a complete offline JSON snapshot"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Card>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
                  Transactions CSV
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                  {transactions.length} entries formatted for Excel, Numbers, or Google Sheets
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon={<Icon name="download" size={15} />}
                onClick={handleDownloadCsv}
              >
                Download CSV
              </Button>
            </div>
          </Card>

          <Card>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
                    Full JSON backup
                  </span>
                  <Pill>v{BACKUP_SCHEMA_VERSION}</Pill>
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                  Accounts, categories, transactions, budgets, recurring, splits, loans, goals, and rules
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon={<Icon name="download" size={15} />}
                onClick={handleDownloadJson}
              >
                Backup JSON
              </Button>
            </div>
          </Card>
        </div>
      </Section>

      <Section
        title="Import & restore"
        subtitle="Bring in CSV bank statements or restore a saved JSON backup"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Card>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
                  Import CSV wizard
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                  Supports Money Manager, Walnut/axio, Spendee, Splitwise, and bank CSVs
                </div>
              </div>
              <Button
                size="sm"
                variant="primary"
                icon={<Icon name="upload" size={15} />}
                onClick={() => nav('/import')}
              >
                Open wizard
              </Button>
            </div>
          </Card>

          <Card>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
                  Restore from JSON backup
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                  Verifies schema v{BACKUP_SCHEMA_VERSION} and previews counts before writing
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setRestoreOpen(true)}
              >
                Restore JSON
              </Button>
            </div>
          </Card>
        </div>
      </Section>

      <Section
        title="Printable monthly statement"
        subtitle="Clean ledger statement ready for printing or saving as PDF"
        action={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }} className="mf-no-print">
            <SelectField
              aria-label="Statement month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value as YYYYMM)}
              options={monthOptions}
            />
            <Button size="sm" variant="secondary" onClick={handlePrintStatement}>
              Print / PDF
            </Button>
          </div>
        }
      >
        <div className="mf-print-statement">
          <div className="mf-statement-header">
            <div>
              <div style={{ fontWeight: 700, fontSize: 'var(--text-lg)' }}>
                Money Follows · Monthly Statement
              </div>
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                {profile?.display_name ?? 'Personal ledger'} · {formatMonthLong(selectedMonth)}
              </div>
            </div>
            <div style={{ textAlign: 'right', fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
              <div>Generated {todayISO()}</div>
              <div>{statementTxns.length} entries</div>
            </div>
          </div>

          <div className="mf-statement-summary">
            <div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Income
              </div>
              <Amount value={flow.income} kind="income" size="md" weight={600} />
            </div>
            <div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Outflow
              </div>
              <Amount value={flow.expense} kind="expense" size="md" weight={600} />
            </div>
            <div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)' }}>
                Net saved
              </div>
              <Amount value={flow.net} sign="always" size="md" weight={600} />
            </div>
          </div>

          <table className="mf-statement-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Payee</th>
                <th>Category</th>
                <th>Account</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {statementTxns.map((t) => (
                <tr key={t.id}>
                  <td>{formatDateShort(t.date)}</td>
                  <td>{t.payee || t.note || 'Entry'}</td>
                  <td>
                    {t.kind === 'transfer'
                      ? 'Transfer'
                      : (t.category_id && catMap.get(t.category_id)) || 'Uncategorised'}
                  </td>
                  <td>{(t.account_id && acctMap.get(t.account_id)) || '—'}</td>
                  <td className="num">
                    <Amount
                      value={t.amount}
                      kind={t.kind}
                      sign={t.kind === 'income' ? 'always' : 'auto'}
                      size="xs"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <RestoreSheet
        open={restoreOpen}
        onClose={() => setRestoreOpen(false)}
      />
    </Screen>
  );
}

export default ExportScreen;
