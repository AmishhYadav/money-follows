import { useMemo, useState } from 'react';
import { DownloadSimple, Trash, UploadSimple, WarningCircle } from '@phosphor-icons/react';
import { API_URL } from '@/config';
import { emptyRows, patchProfile, TABLES, useDB, type DBState } from '@/data/store';
import { clearShortcutKey } from '@/features/capture/keys';
import { supabase } from '@/data/supabase';
import { haptic } from '@/lib/haptics';
import { useGo } from '@/lib/nav';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';

export interface DataCounts {
  transactions: number;
  accounts: number;
  categories: number;
  peopleAndGroups: number;
  planning: number;
  rulesAndTemplates: number;
  receipts: number;
  recentlyDeleted: number;
  totalLive: number;
}

/** Erase cloud rows only after the server has authenticated and completed the request. */
export async function deleteCloudData(
  token: string | null | undefined,
  apiUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!token) throw new Error('Your session could not be verified. Sign in again before deleting cloud data.');
  if (!apiUrl) throw new Error('Cloud data deletion is unavailable right now. Try again when you are online.');

  const res = await fetcher(`${apiUrl}/account`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ confirm: 'DELETE', scope: 'data' }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Could not wipe cloud data.');
  }
}

export function computeDataCounts(state: Pick<DBState, 'rows'>): DataCounts {
  const rows = state.rows;
  const liveCount = (table: keyof DBState['rows']) =>
    Object.values(rows[table] ?? {}).filter((r: { deleted_at?: string | null }) => !r.deleted_at).length;

  const transactions = liveCount('transactions');
  const accounts = liveCount('accounts');
  const categories = liveCount('categories');
  const peopleAndGroups = liveCount('people') + liveCount('groups') + liveCount('settlements');
  const planning =
    liveCount('budgets') + liveCount('goals') + liveCount('recurrings') + liveCount('loans');
  const rulesAndTemplates = liveCount('rules') + liveCount('templates');
  const receipts = liveCount('attachments');

  let recentlyDeleted = 0;
  for (const t of TABLES) {
    for (const r of Object.values(rows[t] ?? {}) as Array<{ deleted_at?: string | null }>) {
      if (r.deleted_at) recentlyDeleted++;
    }
  }

  return {
    transactions,
    accounts,
    categories,
    peopleAndGroups,
    planning,
    rulesAndTemplates,
    receipts,
    recentlyDeleted,
    totalLive:
      transactions + accounts + categories + peopleAndGroups + planning + rulesAndTemplates + receipts,
  };
}

export function DataSettings() {
  const go = useGo();
  const rows = useDB((s) => s.rows);

  const counts = useMemo(() => computeDataCounts({ rows }), [rows]);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const confirmed = confirmText.trim() === 'DELETE';

  const onDeleteAllData = async () => {
    if (!confirmed || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      await deleteCloudData(token, API_URL);
      clearShortcutKey();

      useDB.setState((s) => ({
        rows: emptyRows(),
        outbox: [],
        profile: s.profile
          ? {
              ...s.profile,
              base_currency: 'INR',
              number_format: 'indian',
              month_start_day: 1,
              week_start: 1,
              upi_id: null,
              upi_name: null,
              settings: {},
              onboarded_at: null,
            }
          : null,
      }));
      patchProfile({ onboarded_at: null });
      haptic('warning');
      setDeleteOpen(false);
      setConfirmText('');
      toast('All data deleted', { tone: 'info' });
      go('/');
    } catch (err) {
      haptic('warning');
      setDeleteError(err instanceof Error ? err.message : 'Could not delete data.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Screen title="Data & storage" back="Settings" backTo="/settings">
      <Section title="Import, export & trash">
        <Row
          icon={<UploadSimple size={18} weight="bold" aria-hidden />}
          title="Import CSV"
          subtitle="Bring in bank statements or spreadsheets"
          to="/settings/import"
        />
        <Row
          icon={<DownloadSimple size={18} weight="bold" aria-hidden />}
          title="Export backup"
          subtitle="Download CSV or full JSON backup"
          to="/settings/export"
        />
        <Row
          icon={<Trash size={18} weight="fill" aria-hidden />}
          title="Recently deleted"
          subtitle="Items are kept for 30 days before permanent removal"
          detail={counts.recentlyDeleted ? `${counts.recentlyDeleted}` : 'Empty'}
          to="/deleted"
        />
      </Section>

      <Section title="On this ledger">
        <Row title="Transactions" detail={String(counts.transactions)} />
        <Row title="Accounts" detail={String(counts.accounts)} />
        <Row title="Categories" detail={String(counts.categories)} />
        <Row title="People, groups & settlements" detail={String(counts.peopleAndGroups)} />
        <Row title="Budgets, goals, bills & loans" detail={String(counts.planning)} />
        <Row title="Rules & templates" detail={String(counts.rulesAndTemplates)} />
        <Row title="Receipts & attachments" detail={String(counts.receipts)} />
      </Section>

      <Section
        title="Reset"
        footer="Deletes every transaction, account, category, budget, goal, person, rule and receipt, then starts fresh from Setup. Your login stays active."
      >
        <Row
          icon={<Trash size={18} weight="fill" aria-hidden />}
          title="Delete all data…"
          tone="destructive"
          onClick={() => {
            haptic('warning');
            setConfirmText('');
            setDeleteError(null);
            setDeleteOpen(true);
          }}
        />
      </Section>

      <Sheet
        open={deleteOpen}
        onClose={() => {
          if (!deleting) setDeleteOpen(false);
        }}
        title="Delete all data"
      >
        <div className="flex flex-col gap-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl bg-bad-soft px-3.5 py-3 text-footnote text-bad"
          >
            <WarningCircle size={18} weight="fill" className="mt-0.5 shrink-0" aria-hidden />
            <div>
              <strong>Permanent reset.</strong> This permanently deletes{' '}
              <strong>{counts.transactions}</strong> transactions,{' '}
              <strong>{counts.accounts}</strong> accounts,{' '}
              <strong>{counts.categories}</strong> categories,{' '}
              <strong>{counts.planning}</strong> budgets/goals/bills,{' '}
              <strong>{counts.peopleAndGroups}</strong> people/group rows and{' '}
              <strong>{counts.receipts}</strong> receipts. Your account login is kept.
            </div>
          </div>

          <TextField
            label='Type "DELETE" to confirm'
            placeholder="DELETE"
            autoCapitalize="characters"
            autoComplete="off"
            value={confirmText}
            error={deleteError}
            onChange={(e) => {
              setDeleteError(null);
              setConfirmText(e.target.value);
            }}
          />

          <Button
            variant="destructive"
            size="lg"
            block
            disabled={!confirmed || deleting}
            loading={deleting}
            onClick={() => void onDeleteAllData()}
          >
            Delete all data permanently
          </Button>
        </div>
      </Sheet>
    </Screen>
  );
}

export default DataSettings;
