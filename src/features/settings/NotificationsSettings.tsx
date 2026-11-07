import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_LOW_BALANCE } from '@core/notifications';
import { parseMoneyInput, toMajorString } from '@core/money';
import type { NotifyKind } from '@core/types';
import { patchProfile, useProfile } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { disablePush, enablePush, type PushState, pushState, sendTestPush } from '@/lib/push';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Switch, TextField } from '@/ui/Controls';
import { Icon } from '@/ui/icons';
import { ListGroup, ListRow } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';

const NOTIFY_ITEMS: Array<{ kind: NotifyKind; title: string; subtitle: string; group: 'due' | 'digest' }> = [
  {
    kind: 'bills',
    title: 'Bills, EMIs & subscriptions',
    subtitle: 'Before due dates and the day after a missed manual bill',
    group: 'due',
  },
  {
    kind: 'trials',
    title: 'Free trials ending',
    subtitle: 'Remind before the first charge hits',
    group: 'due',
  },
  {
    kind: 'budgets',
    title: 'Budget 80% & 100% alerts',
    subtitle: 'Once at 80% and once at 100% in each budget period',
    group: 'due',
  },
  {
    kind: 'card_due',
    title: 'Credit-card bills due',
    subtitle: '3 days before statement due date and if overdue',
    group: 'due',
  },
  {
    kind: 'low_balance',
    title: 'Low balance on spending accounts',
    subtitle: 'When a bank, cash, wallet or UPI Lite account drops below your mark',
    group: 'due',
  },
  {
    kind: 'iou_due',
    title: 'IOUs & lent money due back',
    subtitle: 'On the promised date while the balance is still open',
    group: 'due',
  },
  {
    kind: 'captures',
    title: 'SMS & Shortcut captures',
    subtitle: 'Confirm auto-logged entries so you can check the category',
    group: 'due',
  },
  {
    kind: 'daily_nudge',
    title: 'Daily "log today?" nudge',
    subtitle: 'Only sent when nothing has been logged all day',
    group: 'digest',
  },
  {
    kind: 'weekly_digest',
    title: 'Sunday weekly digest',
    subtitle: 'Total spent and top category over the last 7 days',
    group: 'digest',
  },
  {
    kind: 'monthly_recap',
    title: 'Monthly period recap',
    subtitle: 'Summary on the first morning of each new budget period',
    group: 'digest',
  },
];

export function NotificationsSettings() {
  const profile = useProfile();
  const settings = profile.settings ?? {};
  const notifyMap = (settings.notify ?? {}) as Partial<Record<NotifyKind, boolean>>;

  const [state, setState] = useState<PushState>('unsubscribed');
  const [busyPush, setBusyPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [thresholdSheet, setThresholdSheet] = useState(false);

  const rawThreshold =
    typeof settings.low_balance_threshold === 'number'
      ? settings.low_balance_threshold
      : DEFAULT_LOW_BALANCE;
  const [thresholdInput, setThresholdInput] = useState(() =>
    toMajorString(rawThreshold, profile.base_currency),
  );

  const refreshPushState = useCallback(async () => {
    const s = await pushState();
    setState(s);
  }, []);

  useEffect(() => {
    void refreshPushState();
  }, [refreshPushState]);

  const onToggleDevicePush = async (next: boolean) => {
    setBusyPush(true);
    try {
      if (next) {
        const res = await enablePush();
        if (res.ok) {
          haptic('success');
          toast.show({ title: 'Notifications enabled on this device', tone: 'ok' });
        } else {
          haptic('error');
          toast.show({ title: res.reason, tone: 'err' });
        }
      } else {
        await disablePush();
        haptic('selection');
        toast.show({ title: 'Notifications turned off for this device', tone: 'info' });
      }
      await refreshPushState();
    } finally {
      setBusyPush(false);
    }
  };

  const onSendTest = async () => {
    setTestingPush(true);
    try {
      const err = await sendTestPush();
      if (!err) {
        haptic('success');
        toast.show({ title: 'Test notification sent', tone: 'ok' });
      } else {
        haptic('error');
        toast.show({ title: err, tone: 'err' });
      }
    } finally {
      setTestingPush(false);
    }
  };

  const patchSettings = (patch: Record<string, unknown>) => {
    patchProfile({
      settings: {
        ...settings,
        ...patch,
      },
    });
  };

  const onToggleKind = (kind: NotifyKind, enabled: boolean) => {
    haptic('selection');
    patchSettings({
      notify: {
        ...notifyMap,
        [kind]: enabled,
      },
    });
  };

  const reminderTime = typeof settings.reminder_time === 'string' ? settings.reminder_time : '09:00';
  const nudgeTime = typeof settings.daily_nudge_time === 'string' ? settings.daily_nudge_time : '21:00';
  const quietEnabled = Boolean(settings.quiet_hours);
  const quietStart = typeof settings.quiet_start === 'string' ? settings.quiet_start : '22:00';
  const quietEnd = typeof settings.quiet_end === 'string' ? settings.quiet_end : '08:00';

  const saveThreshold = () => {
    const parsed = parseMoneyInput(thresholdInput, profile.base_currency);
    if (parsed === null || parsed < 0) {
      haptic('error');
      toast.show({ title: 'Enter a valid amount', tone: 'err' });
      return;
    }
    patchSettings({ low_balance_threshold: parsed });
    haptic('success');
    setThresholdSheet(false);
    toast.show({ title: 'Low-balance mark updated', tone: 'ok' });
  };

  const statusMeta: Record<PushState, { word: string; sub: string; icon: 'check' | 'warning' | 'bell' }> = {
    subscribed: {
      word: 'Subscribed',
      sub: 'This device receives Web Push alerts.',
      icon: 'check',
    },
    unsubscribed: {
      word: 'Off',
      sub: 'Turn on Web Push to receive reminders on this device.',
      icon: 'bell',
    },
    denied: {
      word: 'Blocked',
      sub: 'Permission is blocked in browser settings for this site.',
      icon: 'warning',
    },
    'needs-install': {
      word: 'Install first',
      sub: 'On iPhone / iPad, tap Share → Add to Home Screen first to enable Web Push.',
      icon: 'warning',
    },
    unsupported: {
      word: 'Unsupported',
      sub: 'Web Push is not supported in this browser.',
      icon: 'warning',
    },
  };

  const currentMeta = statusMeta[state];

  return (
    <Screen title="Notifications" back>
      <ListGroup header="This device" footer={currentMeta.sub}>
        <ListRow
          leading={<Icon name={currentMeta.icon} size={18} />}
          title="Push notifications"
          subtitle={`Status: ${currentMeta.word}`}
          trailing={
            <Switch
              checked={state === 'subscribed'}
              disabled={busyPush || state === 'unsupported' || state === 'denied' || state === 'needs-install'}
              onChange={(next) => void onToggleDevicePush(next)}
              label="Push notifications on this device"
            />
          }
        />
        {state === 'subscribed' && (
          <ListRow
            title="Send a test notification"
            subtitle="Check that push reaches your lock screen"
            trailing={
              <Button variant="secondary" size="sm" loading={testingPush} onClick={() => void onSendTest()}>
                Send test
              </Button>
            }
          />
        )}
      </ListGroup>

      <ListGroup
        header="Schedule & quiet hours"
        footer="Times use your profile timezone. Nothing goes out during quiet hours."
      >
        <ListRow
          title="Morning reminder time"
          subtitle="Bills, trials, goals, card due & digests"
          trailing={
            <input
              type="time"
              aria-label="Morning reminder time"
              value={reminderTime}
              onChange={(e) => {
                if (e.target.value) patchSettings({ reminder_time: e.target.value });
              }}
              style={{
                border: '1px solid var(--sep)',
                borderRadius: 8,
                padding: '6px 10px',
                background: 'var(--fill-tertiary)',
                color: 'var(--text-primary)',
                fontSize: 'var(--text-body)',
                fontVariantNumeric: 'tabular-nums',
              }}
            />
          }
        />
        <ListRow
          title="Evening nudge time"
          subtitle="When to ask if you logged today"
          trailing={
            <input
              type="time"
              aria-label="Evening nudge time"
              value={nudgeTime}
              onChange={(e) => {
                if (e.target.value) patchSettings({ daily_nudge_time: e.target.value });
              }}
              style={{
                border: '1px solid var(--sep)',
                borderRadius: 8,
                padding: '6px 10px',
                background: 'var(--fill-tertiary)',
                color: 'var(--text-primary)',
                fontSize: 'var(--text-body)',
                fontVariantNumeric: 'tabular-nums',
              }}
            />
          }
        />
        <ListRow
          title="Quiet hours"
          subtitle={quietEnabled ? `${quietStart} – ${quietEnd}` : 'Silence notifications overnight'}
          trailing={
            <Switch
              checked={quietEnabled}
              onChange={(next) => {
                haptic('selection');
                patchSettings({
                  quiet_hours: next,
                  quiet_start: quietStart,
                  quiet_end: quietEnd,
                });
              }}
              label="Quiet hours"
            />
          }
        />
        {quietEnabled && (
          <>
            <ListRow
              title="Quiet starts"
              trailing={
                <input
                  type="time"
                  aria-label="Quiet hours start"
                  value={quietStart}
                  onChange={(e) => {
                    if (e.target.value) patchSettings({ quiet_start: e.target.value });
                  }}
                  style={{
                    border: '1px solid var(--sep)',
                    borderRadius: 8,
                    padding: '6px 10px',
                    background: 'var(--fill-tertiary)',
                    color: 'var(--text-primary)',
                    fontSize: 'var(--text-body)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                />
              }
            />
            <ListRow
              title="Quiet ends"
              trailing={
                <input
                  type="time"
                  aria-label="Quiet hours end"
                  value={quietEnd}
                  onChange={(e) => {
                    if (e.target.value) patchSettings({ quiet_end: e.target.value });
                  }}
                  style={{
                    border: '1px solid var(--sep)',
                    borderRadius: 8,
                    padding: '6px 10px',
                    background: 'var(--fill-tertiary)',
                    color: 'var(--text-primary)',
                    fontSize: 'var(--text-body)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                />
              }
            />
          </>
        )}
      </ListGroup>

      <ListGroup header="Thresholds">
        <ListRow
          title="Low-balance mark"
          subtitle="Alert when a spending account drops below this figure"
          trailing={<Amount value={rawThreshold} />}
          chevron
          onClick={() => {
            haptic('light');
            setThresholdInput(toMajorString(rawThreshold, profile.base_currency));
            setThresholdSheet(true);
          }}
        />
      </ListGroup>

      <ListGroup header="Alerts & reminders">
        {NOTIFY_ITEMS.filter((i) => i.group === 'due').map((item) => {
          const checked = notifyMap[item.kind] !== false;
          return (
            <ListRow
              key={item.kind}
              title={item.title}
              subtitle={item.subtitle}
              trailing={
                <Switch
                  checked={checked}
                  onChange={(next) => onToggleKind(item.kind, next)}
                  label={item.title}
                />
              }
            />
          );
        })}
      </ListGroup>

      <ListGroup header="Nudges & recaps">
        {NOTIFY_ITEMS.filter((i) => i.group === 'digest').map((item) => {
          const checked = notifyMap[item.kind] !== false;
          return (
            <ListRow
              key={item.kind}
              title={item.title}
              subtitle={item.subtitle}
              trailing={
                <Switch
                  checked={checked}
                  onChange={(next) => onToggleKind(item.kind, next)}
                  label={item.title}
                />
              }
            />
          );
        })}
      </ListGroup>

      <Sheet
        open={thresholdSheet}
        onClose={() => setThresholdSheet(false)}
        title="Low-balance mark"
        action={
          <Button variant="ghost" size="sm" onClick={saveThreshold}>
            Save
          </Button>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <TextField
            label={`Threshold (${profile.base_currency})`}
            inputMode="decimal"
            value={thresholdInput}
            onChange={(e) => setThresholdInput(e.target.value)}
            hint="Applies to bank, cash, wallet and UPI Lite accounts."
          />
          <Button variant="primary" size="lg" block onClick={saveThreshold}>
            Save threshold
          </Button>
        </div>
      </Sheet>
    </Screen>
  );
}

export default NotificationsSettings;
