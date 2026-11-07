import { useMemo, useState } from 'react';
import { useAuthStore } from '@/data/auth';
import { SYNCED_TABLES, useDataStore } from '@/data/store';
import { API_URL } from '@/data/supabase';
import { haptic } from '@/lib/haptics';
import { useGo } from '@/lib/nav';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/Controls';
import { Icon } from '@/ui/icons';
import { ListGroup, ListRow } from '@/ui/List';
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

export function computeDataCounts(state: ReturnType<typeof useDataStore.getState>): DataCounts {
  const live = <T extends { deleted_at: string | null }>(rows: T[]) => rows.filter((r) => !r.deleted_at).length;
  const transactions = live(state.transactions);
  const accounts = live(state.accounts);
  const categories = live(state.categories);
  const peopleAndGroups = live(state.people) + live(state.groups) + live(state.settlements);
  const planning = live(state.budgets) + live(state.goals) + live(state.recurrings) + live(state.loans);
  const rulesAndTemplates = live(state.rules) + live(state.templates);
  const receipts = live(state.attachments);

  let recentlyDeleted = 0;
  for (const t of SYNCED_TABLES) {
    for (const r of state[t]) {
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
  const storeState = useDataStore();
  const session = useAuthStore((s) => s.session);

  const counts = useMemo(() => computeDataCounts(storeState), [storeState]);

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
      if (session?.access_token && API_URL) {
        const res = await fetch(`${API_URL}/account`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ confirm: 'DELETE', scope: 'data' }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || 'Could not wipe cloud data.');
        }
      }

      const store = useDataStore.getState();
      store.clearAll();
      store.ensureLocalDefaults();
      if (store.profile) {
        store.setProfile({ ...store.profile, onboarded_at: null });
      }
      haptic('warning');
      setDeleteOpen(false);
      setConfirmText('');
      toast.show({ title: 'All data deleted', tone: 'info' });
      go('/');
    } catch (err) {
      haptic('error');
      setDeleteError(err instanceof Error ? err.message : 'Could not delete data.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Screen title="Data & storage" back>
      <ListGroup header="Import, export & trash">
        <ListRow
          leading={<Icon name="upload" size={18} />}
          title="Import CSV"
          subtitle="Bring in bank statements or spreadsheets"
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/import');
          }}
        />
        <ListRow
          leading={<Icon name="download" size={18} />}
          title="Export backup"
          subtitle="Download CSV or full JSON backup"
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/export');
          }}
        />
        <ListRow
          leading={<Icon name="trash" size={18} />}
          title="Recently deleted"
          subtitle="Items are kept for 30 days before permanent removal"
          value={counts.recentlyDeleted ? `${counts.recentlyDeleted}` : 'Empty'}
          chevron
          onClick={() => {
            haptic('light');
            go('/deleted');
          }}
        />
      </ListGroup>

      <ListGroup header="On this ledger">
        <ListRow title="Transactions" value={String(counts.transactions)} />
        <ListRow title="Accounts" value={String(counts.accounts)} />
        <ListRow title="Categories" value={String(counts.categories)} />
        <ListRow title="People, groups & settlements" value={String(counts.peopleAndGroups)} />
        <ListRow title="Budgets, goals, bills & loans" value={String(counts.planning)} />
        <ListRow title="Rules & templates" value={String(counts.rulesAndTemplates)} />
        <ListRow title="Receipts & attachments" value={String(counts.receipts)} />
      </ListGroup>

      <ListGroup
        header="Reset"
        footer="Deletes every transaction, account, category, budget, goal, person, rule and receipt, then starts fresh from Setup. Your login stays active."
      >
        <ListRow
          leading={<Icon name="trash" size={18} />}
          title="Delete all data…"
          destructive
          onClick={() => {
            haptic('warning');
            setConfirmText('');
            setDeleteError(null);
            setDeleteOpen(true);
          }}
        />
      </ListGroup>

      <Sheet
        open={deleteOpen}
        onClose={() => {
          if (!deleting) setDeleteOpen(false);
        }}
        title="Delete all data"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div
            role="alert"
            style={{
              padding: '12px 14px',
              borderRadius: 12,
              background: 'var(--Status-Over-bg, var(--fill-tertiary))',
              color: 'var(--Status-Over-text, var(--red))',
              fontSize: 'var(--text-footnote)',
              display: 'flex',
              gap: 10,
              alignItems: 'flex-start',
            }}
          >
            <Icon name="warning" size={18} />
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
            error={deleteError ?? undefined}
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
