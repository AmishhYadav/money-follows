import { useMemo, useState } from 'react';
import {
  Bell,
  CalendarBlank,
  CheckCircle,
  CreditCard,
  DownloadSimple,
  Funnel,
  Globe,
  Lightning,
  Lock,
  ShieldCheck,
  SignOut,
  Sparkle,
  Tag,
  UploadSimple,
  User,
  WarningCircle,
} from '@phosphor-icons/react';
import { signOut, useAuth } from '@/data/auth';
import { useBaseCurrency, useCategories, useModes, useMonthStart, useProfile, useTable } from '@/data/hooks';
import { alive, patchProfile, useDB } from '@/data/store';
import { startSync } from '@/data/sync';
import { clearLockState, useLockStore } from '@/features/lock/passcode';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { getTheme } from '@/lib/theme';
import { Button } from '@/ui/Button';
import { Segmented, TextField } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

export function SettingsScreen() {
  const profile = useProfile();
  const baseCurrency = useBaseCurrency();
  const monthStart = useMonthStart();
  const categories = useCategories();
  const modes = useModes();
  const rulesMap = useTable('rules');
  const txnsMap = useTable('transactions');
  const syncStatus = useDB((s) => s.status);
  const auth = useAuth();
  const hideAmounts = usePrefs((s) => s.hideAmounts);
  const lockEnabled = useLockStore((s) => s.enabled);

  const rulesCount = useMemo(() => Object.values(rulesMap).filter(alive).length, [rulesMap]);
  const txnsCount = useMemo(() => Object.values(txnsMap).filter(alive).length, [txnsMap]);

  const [editOpen, setEditOpen] = useState(false);
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [upiId, setUpiId] = useState(profile?.upi_id ?? '');
  const [upiName, setUpiName] = useState(profile?.upi_name ?? '');
  const [monthStartDay, setMonthStartDay] = useState(String(monthStart));
  const [weekStart, setWeekStart] = useState<'1' | '0'>(profile?.week_start === 0 ? '0' : '1');

  const openProfileSheet = () => {
    haptic('tick');
    setDisplayName(profile?.display_name ?? '');
    setUpiId(profile?.upi_id ?? '');
    setUpiName(profile?.upi_name ?? '');
    setMonthStartDay(String(profile?.month_start_day || 1));
    setWeekStart(profile?.week_start === 0 ? '0' : '1');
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
    toast('Profile updated');
  };

  const travelCurrency = profile?.settings?.travel_currency;
  const currencyValue = travelCurrency
    ? `${baseCurrency} · Travel ${travelCurrency}`
    : baseCurrency;

  const theme = getTheme();
  const themeLabel = theme === 'system' ? 'System' : theme === 'dark' ? 'Dark' : 'Light';
  const formatLabel = profile?.number_format === 'international' ? '100K' : '1,00,000';
  const privacyValue = lockEnabled
    ? hideAmounts
      ? 'Locked · Hidden'
      : 'Lock on'
    : hideAmounts
      ? 'Amounts hidden'
      : 'Off';

  const reminderTime =
    typeof profile?.settings?.reminder_time === 'string' ? profile.settings.reminder_time : '09:00';

  const syncWord =
    syncStatus === 'syncing'
      ? 'Syncing'
      : syncStatus === 'error'
        ? 'Sync paused'
        : syncStatus === 'offline'
          ? 'Offline'
          : auth.status === 'signedIn'
            ? 'Synced'
            : 'On this device';

  return (
    <Screen title="Settings">
      <Section title="Profile & calendar">
        <Row
          icon={<User size={18} weight="fill" aria-hidden />}
          title={profile?.display_name || auth.email || 'Your profile'}
          subtitle={
            profile?.upi_id
              ? `UPI: ${profile.upi_id}`
              : auth.email || 'Name, UPI ID, month & week start'
          }
          detail="Edit"
          chevron
          onClick={openProfileSheet}
        />
        <Row
          icon={<CalendarBlank size={18} weight="fill" aria-hidden />}
          title="Budget month starts"
          subtitle="Salary-day or calendar-month periods"
          detail={`${ordinal(monthStart)} of month`}
          chevron
          onClick={openProfileSheet}
        />
      </Section>

      <Section title="Money & setup">
        <Row
          icon={<Tag size={18} weight="fill" aria-hidden />}
          title="Categories"
          subtitle="Expense and income categories & subcategories"
          detail={String(categories.length)}
          to="/settings/categories"
        />
        <Row
          icon={<CreditCard size={18} weight="fill" aria-hidden />}
          title="Payment modes"
          subtitle="UPI, cards, cash, wallets & custom modes"
          detail={String(modes.length)}
          to="/settings/modes"
        />
        <Row
          icon={<Globe size={18} weight="fill" aria-hidden />}
          title="Currency & travel"
          subtitle="Base currency, travel currency & FX rates"
          detail={currencyValue}
          to="/settings/currency"
        />
      </Section>

      <Section title="Preferences & trust">
        <Row
          icon={<Sparkle size={18} weight="fill" aria-hidden />}
          title="Appearance"
          subtitle="Theme, brand tint, Indian or international numbers & haptics"
          detail={`${themeLabel} · ${formatLabel}`}
          to="/settings/appearance"
        />
        <Row
          icon={<Lock size={18} weight="fill" aria-hidden />}
          title="Privacy & app lock"
          subtitle="Hide amounts, Face ID / Touch ID, passcode & app-switcher cover"
          detail={privacyValue}
          to="/settings/privacy"
        />
        <Row
          icon={<Bell size={18} weight="fill" aria-hidden />}
          title="Notifications"
          subtitle="Push alerts, reminder times, quiet hours & digests"
          detail={reminderTime}
          to="/settings/notifications"
        />
      </Section>

      <Section title="Capture & automation">
        <Row
          icon={<Lightning size={18} weight="fill" aria-hidden />}
          title="iOS Shortcuts & SMS"
          subtitle="One-tap Apple Pay / UPI capture & bank SMS parsing"
          to="/settings/shortcuts"
        />
        <Row
          icon={<Funnel size={18} weight="fill" aria-hidden />}
          title="Rules"
          subtitle="Auto-categorise, rename payees & tag entries"
          detail={rulesCount ? String(rulesCount) : 'None'}
          to="/settings/rules"
        />
        <Row
          icon={<Sparkle size={18} weight="fill" aria-hidden />}
          title="Claude connector"
          subtitle="Connect Claude via remote MCP to ask or log"
          to="/settings/claude"
        />
      </Section>

      <Section title="Data & storage">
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
          icon={<ShieldCheck size={18} weight="fill" aria-hidden />}
          title="Data, trash & reset"
          subtitle="Storage counts, Recently deleted & delete all data"
          detail={`${txnsCount} entries`}
          to="/settings/data"
        />
      </Section>

      <Section title="Account">
        <Row
          icon={
            syncStatus === 'error' ? (
              <WarningCircle size={18} weight="fill" aria-hidden />
            ) : (
              <CheckCircle size={18} weight="fill" aria-hidden />
            )
          }
          title="Cloud sync"
          subtitle={auth.email ?? 'Local-first storage'}
          detail={syncWord}
          onClick={() => {
            haptic('tick');
            if (auth.userId) void startSync(auth.userId);
            toast('Syncing with cloud…', { tone: 'info' });
          }}
        />
        {auth.status === 'signedIn' && (
          <Row
            icon={<SignOut size={18} weight="bold" aria-hidden />}
            title="Sign out"
            tone="destructive"
            onClick={() => {
              haptic('warning');
              clearLockState();
              void signOut();
            }}
          />
        )}
      </Section>

      <Sheet
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Profile & calendar"
        trailing={
          <Button variant="plain" size="sm" onClick={saveProfile}>
            Save
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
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
          <div className="flex flex-col gap-1.5">
            <span className="px-1 text-footnote font-medium text-ink-2">Week starts on</span>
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
