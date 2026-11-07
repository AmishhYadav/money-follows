import { useState } from 'react';
import { signOut, useAuthStore } from '@/data/auth';
import { patchProfile, useCategories, useModes, useProfile } from '@/data/hooks';
import { useDataStore } from '@/data/store';
import { syncNow } from '@/data/sync';
import { clearLockState, useLockStore } from '@/features/lock/passcode';
import { haptic } from '@/lib/haptics';
import { useGo } from '@/lib/nav';
import { usePrefs } from '@/lib/prefs';
import { getTheme } from '@/lib/theme';
import { Button } from '@/ui/Button';
import { Segmented, TextField } from '@/ui/Controls';
import { Icon, type IconName } from '@/ui/icons';
import { ListGroup, ListRow } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';

function SettingsTileIcon({ name, color = 'var(--brand)' }: { name: IconName; color?: string }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: 32,
        height: 32,
        borderRadius: 8,
        background: 'var(--fill-tertiary)',
        color,
        display: 'grid',
        placeItems: 'center',
      }}
    >
      <Icon name={name} size={18} />
    </span>
  );
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

export function SettingsScreen() {
  const go = useGo();
  const profile = useProfile();
  const categories = useCategories();
  const modes = useModes();
  const rulesCount = useDataStore((s) => s.rules.filter((r) => !r.deleted_at).length);
  const txnsCount = useDataStore((s) => s.transactions.filter((t) => !t.deleted_at).length);
  const syncStatus = useDataStore((s) => s.syncStatus);
  const session = useAuthStore((s) => s.session);
  const hideAmounts = usePrefs((s) => s.hideAmounts);
  const lockEnabled = useLockStore((s) => s.enabled);

  const [editOpen, setEditOpen] = useState(false);
  const [displayName, setDisplayName] = useState(profile.display_name ?? '');
  const [upiId, setUpiId] = useState(profile.upi_id ?? '');
  const [upiName, setUpiName] = useState(profile.upi_name ?? '');
  const [monthStartDay, setMonthStartDay] = useState(String(profile.month_start_day || 1));
  const [weekStart, setWeekStart] = useState<'1' | '0'>(profile.week_start === 0 ? '0' : '1');

  const openProfileSheet = () => {
    haptic('light');
    setDisplayName(profile.display_name ?? '');
    setUpiId(profile.upi_id ?? '');
    setUpiName(profile.upi_name ?? '');
    setMonthStartDay(String(profile.month_start_day || 1));
    setWeekStart(profile.week_start === 0 ? '0' : '1');
    setEditOpen(true);
  };

  const saveProfile = () => {
    const parsedDay = Math.min(28, Math.max(1, Number.parseInt(monthStartDay, 10) || 1));
    patchProfile({
      display_name: displayName.trim() || null,
      upi_id: upiId.trim() || null,
      upi_name: upiName.trim() || null,
      month_start_day: parsedDay,
      week_start: weekStart === '0' ? 0 : 1,
    });
    haptic('success');
    setEditOpen(false);
    toast.show({ title: 'Profile updated', tone: 'ok' });
  };

  const travelCurrency = profile.settings?.travel_currency;
  const currencyValue = travelCurrency
    ? `${profile.base_currency} · Travel ${travelCurrency}`
    : profile.base_currency;

  const theme = getTheme();
  const themeLabel = theme === 'system' ? 'System' : theme === 'dark' ? 'Dark' : 'Light';
  const formatLabel = profile.number_format === 'international' ? '100K' : '1,00,000';
  const privacyValue = lockEnabled
    ? hideAmounts
      ? 'Locked · Hidden'
      : 'Lock on'
    : hideAmounts
      ? 'Amounts hidden'
      : 'Off';

  const reminderTime =
    typeof profile.settings?.reminder_time === 'string' ? profile.settings.reminder_time : '09:00';

  const syncWord =
    syncStatus === 'syncing'
      ? 'Syncing'
      : syncStatus === 'error'
        ? 'Sync paused'
        : session
          ? 'Synced'
          : 'On this device';

  return (
    <Screen title="Settings">
      <ListGroup header="Profile & calendar">
        <ListRow
          leading={<SettingsTileIcon name="people" />}
          title={profile.display_name || session?.user?.email || 'Your profile'}
          subtitle={
            profile.upi_id
              ? `UPI: ${profile.upi_id}`
              : session?.user?.email || 'Name, UPI ID, month & week start'
          }
          value="Edit"
          chevron
          onClick={openProfileSheet}
        />
        <ListRow
          leading={<SettingsTileIcon name="calendar" />}
          title="Budget month starts"
          subtitle="Salary-day or calendar-month periods"
          value={`${ordinal(profile.month_start_day || 1)} of month`}
          chevron
          onClick={openProfileSheet}
        />
      </ListGroup>

      <ListGroup header="Money & setup">
        <ListRow
          leading={<SettingsTileIcon name="tag" />}
          title="Categories"
          subtitle="Expense and income categories & subcategories"
          value={String(categories.length)}
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/categories');
          }}
        />
        <ListRow
          leading={<SettingsTileIcon name="card" />}
          title="Payment modes"
          subtitle="UPI, cards, cash, wallets & custom modes"
          value={String(modes.length)}
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/modes');
          }}
        />
        <ListRow
          leading={<SettingsTileIcon name="globe" />}
          title="Currency & travel"
          subtitle="Base currency, travel currency & FX rates"
          value={currencyValue}
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/currency');
          }}
        />
      </ListGroup>

      <ListGroup header="Preferences & trust">
        <ListRow
          leading={<SettingsTileIcon name="sparkles" />}
          title="Appearance"
          subtitle="Theme, brand tint, Indian or international numbers & haptics"
          value={`${themeLabel} · ${formatLabel}`}
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/appearance');
          }}
        />
        <ListRow
          leading={<SettingsTileIcon name="lock" />}
          title="Privacy & app lock"
          subtitle="Hide amounts, Face ID / Touch ID, passcode & app-switcher cover"
          value={privacyValue}
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/privacy');
          }}
        />
        <ListRow
          leading={<SettingsTileIcon name="bell" />}
          title="Notifications"
          subtitle="Push alerts, reminder times, quiet hours & digests"
          value={reminderTime}
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/notifications');
          }}
        />
      </ListGroup>

      <ListGroup header="Capture & automation">
        <ListRow
          leading={<SettingsTileIcon name="bolt" />}
          title="iOS Shortcuts & SMS"
          subtitle="One-tap Apple Pay / UPI capture & bank SMS parsing"
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/shortcuts');
          }}
        />
        <ListRow
          leading={<SettingsTileIcon name="filter" />}
          title="Rules"
          subtitle="Auto-categorise, rename payees & tag entries"
          value={rulesCount ? String(rulesCount) : 'None'}
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/rules');
          }}
        />
        <ListRow
          leading={<SettingsTileIcon name="sparkles" color="var(--indigo, var(--brand))" />}
          title="Claude connector"
          subtitle="Connect Claude via remote MCP to ask or log"
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/claude');
          }}
        />
      </ListGroup>

      <ListGroup header="Data & storage">
        <ListRow
          leading={<SettingsTileIcon name="upload" />}
          title="Import CSV"
          subtitle="Bring in bank statements or spreadsheets"
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/import');
          }}
        />
        <ListRow
          leading={<SettingsTileIcon name="download" />}
          title="Export backup"
          subtitle="Download CSV or full JSON backup"
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/export');
          }}
        />
        <ListRow
          leading={<SettingsTileIcon name="shield" />}
          title="Data, trash & reset"
          subtitle="Storage counts, Recently deleted & delete all data"
          value={`${txnsCount} entries`}
          chevron
          onClick={() => {
            haptic('light');
            go('/settings/data');
          }}
        />
      </ListGroup>

      <ListGroup header="Account">
        <ListRow
          leading={
            <SettingsTileIcon
              name={syncStatus === 'error' ? 'warning' : 'check'}
              color={syncStatus === 'error' ? 'var(--orange)' : 'var(--brand)'}
            />
          }
          title="Cloud sync"
          subtitle={session?.user?.email ?? 'Local-first storage'}
          value={syncWord}
          onClick={() => {
            haptic('light');
            void syncNow();
            toast.show({ title: 'Syncing with cloud…', tone: 'info' });
          }}
        />
        {session && (
          <ListRow
            leading={<SettingsTileIcon name="close" color="var(--red)" />}
            title="Sign out"
            destructive
            onClick={() => {
              haptic('warning');
              clearLockState();
              void signOut();
            }}
          />
        )}
      </ListGroup>

      <Sheet
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Profile & calendar"
        action={
          <Button variant="ghost" size="sm" onClick={saveProfile}>
            Save
          </Button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <TextField
            label="Your name"
            placeholder="Amish"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
          <TextField
            label="UPI ID (for settle-up links)"
            placeholder="name@okicici"
            value={upiId}
            onChange={(e) => setUpiId(e.target.value)}
          />
          <TextField
            label="Payee name on UPI"
            placeholder="Shown when friends pay you"
            value={upiName}
            onChange={(e) => setUpiName(e.target.value)}
          />
          <TextField
            label="Budget month start day (1–28)"
            type="number"
            min={1}
            max={28}
            inputMode="numeric"
            value={monthStartDay}
            onChange={(e) => setMonthStartDay(e.target.value)}
            hint="Use 1 for calendar months, or your salary day (e.g. 25)."
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="field__label">Week starts on</span>
            <Segmented
              label="Week starts on"
              value={weekStart}
              onChange={setWeekStart}
              options={[
                { value: '1', label: 'Monday' },
                { value: '0', label: 'Sunday' },
              ]}
            />
          </div>
          <Button variant="primary" size="lg" block onClick={saveProfile}>
            Save changes
          </Button>
        </div>
      </Sheet>
    </Screen>
  );
}

export default SettingsScreen;
