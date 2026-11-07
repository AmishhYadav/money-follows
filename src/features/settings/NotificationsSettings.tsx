import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle, WarningCircle } from '@phosphor-icons/react';
import { DEFAULT_LOW_BALANCE } from '@core/notifications.ts';
import { parseAmount, toMajor } from '@core/money.ts';
import type { NotifyKind } from '@core/types.ts';
import { useBaseCurrency, useProfile } from '@/data/hooks';
import { patchProfile } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { disablePush, enablePush, type PushState, pushState, sendTestPush } from '@/lib/push';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { PickerInput, Switch, TextField } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';

type NotifyToggleKind = NotifyKind;

const NOTIFY_ITEMS: Array<{ kind: NotifyToggleKind; title: string; subtitle: string; group: 'due' | 'digest' }> = [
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
    kind: 'goals',
    title: 'Goal date reminders',
    subtitle: 'A week before a goal date while it is still in progress',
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
  const baseCurrency = useBaseCurrency();
  const settings = profile?.settings ?? {};
  const notifyMap = (settings.notify ?? {}) as Partial<Record<NotifyToggleKind, boolean>>;

  const [state, setState] = useState<PushState>('off');
  const [busyPush, setBusyPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [thresholdSheet, setThresholdSheet] = useState(false);

  const rawThreshold =
    typeof settings.low_balance_threshold === 'number'
      ? settings.low_balance_threshold
      : DEFAULT_LOW_BALANCE;
  const [thresholdInput, setThresholdInput] = useState(() =>
    String(toMajor(rawThreshold, baseCurrency)),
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
        setState(res);
        if (res === 'on') {
          haptic('success');
          toast('Notifications enabled on this device');
        } else {
          haptic('warning');
          toast(
            res === 'denied'
              ? 'Permission is blocked in browser settings.'
              : 'Could not enable notifications.',
            { tone: 'error' },
          );
        }
      } else {
        await disablePush();
        haptic('tick');
        toast('Notifications turned off for this device', { tone: 'info' });
        await refreshPushState();
      }
    } finally {
      setBusyPush(false);
    }
  };

  const onSendTest = async () => {
    setTestingPush(true);
    try {
      const msg = await sendTestPush();
      haptic('success');
      toast(msg, { tone: msg.startsWith('Sent') ? 'default' : 'info' });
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

  const onToggleKind = (kind: NotifyToggleKind, enabled: boolean) => {
    haptic('tick');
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
    const parsed = parseAmount(thresholdInput, baseCurrency);
    if (parsed === null || parsed < 0) {
      haptic('warning');
      toast('Enter a valid amount', { tone: 'error' });
      return;
    }
    patchSettings({ low_balance_threshold: parsed });
    haptic('success');
    setThresholdSheet(false);
    toast('Low-balance mark updated');
  };

  const statusMeta: Record<PushState, { word: string; sub: string; warn?: boolean }> = {
    on: {
      word: 'Subscribed',
      sub: 'This device receives Web Push alerts.',
    },
    off: {
      word: 'Off',
      sub: 'Turn on Web Push to receive reminders on this device.',
    },
    denied: {
      word: 'Blocked',
      sub: 'Permission is blocked in browser settings for this site.',
      warn: true,
    },
    'needs-install': {
      word: 'Install first',
      sub: 'On iPhone / iPad, tap Share → Add to Home Screen first to enable Web Push.',
      warn: true,
    },
    unsupported: {
      word: 'Unsupported',
      sub: 'Web Push is not supported in this browser.',
      warn: true,
    },
  };

  const currentMeta = statusMeta[state];

  return (
    <Screen title="Notifications" back="Settings" backTo="/settings">
      <Section title="This device" footer={currentMeta.sub}>
        <Row
          icon={
            currentMeta.warn ? (
              <WarningCircle size={18} weight="fill" aria-hidden />
            ) : state === 'on' ? (
              <CheckCircle size={18} weight="fill" aria-hidden />
            ) : (
              <Bell size={18} weight="fill" aria-hidden />
            )
          }
          title="Push notifications"
          subtitle={`Status: ${currentMeta.word}`}
          accessory={
            <Switch
              checked={state === 'on'}
              disabled={busyPush || state === 'unsupported' || state === 'denied' || state === 'needs-install'}
              onChange={(next) => void onToggleDevicePush(next)}
              label="Push notifications on this device"
            />
          }
        />
        {state === 'on' && (
          <Row
            title="Send a test notification"
            subtitle="Check that push reaches your lock screen"
            accessory={
              <Button variant="gray" size="sm" loading={testingPush} onClick={() => void onSendTest()}>
                Send test
              </Button>
            }
          />
        )}
      </Section>

      <Section
        title="Schedule & quiet hours"
        footer="Times use your profile timezone. Nothing goes out during quiet hours."
      >
        <Row
          title="Morning reminder time"
          subtitle="Bills, trials, goals, card due & digests"
          accessory={
            <PickerInput
              type="time"
              aria-label="Morning reminder time"
              value={reminderTime}
              onChange={(e) => {
                if (e.target.value) patchSettings({ reminder_time: e.target.value });
              }}
            />
          }
        />
        <Row
          title="Evening nudge time"
          subtitle="When to ask if you logged today"
          accessory={
            <PickerInput
              type="time"
              aria-label="Evening nudge time"
              value={nudgeTime}
              onChange={(e) => {
                if (e.target.value) patchSettings({ daily_nudge_time: e.target.value });
              }}
            />
          }
        />
        <Row
          title="Quiet hours"
          subtitle={quietEnabled ? `${quietStart} – ${quietEnd}` : 'Silence notifications overnight'}
          accessory={
            <Switch
              checked={quietEnabled}
              onChange={(next) => {
                haptic('tick');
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
            <Row
              title="Quiet starts"
              accessory={
                <PickerInput
                  type="time"
                  aria-label="Quiet hours start"
                  value={quietStart}
                  onChange={(e) => {
                    if (e.target.value) patchSettings({ quiet_start: e.target.value });
                  }}
                />
              }
            />
            <Row
              title="Quiet ends"
              accessory={
                <PickerInput
                  type="time"
                  aria-label="Quiet hours end"
                  value={quietEnd}
                  onChange={(e) => {
                    if (e.target.value) patchSettings({ quiet_end: e.target.value });
                  }}
                />
              }
            />
          </>
        )}
      </Section>

      <Section title="Thresholds">
        <Row
          title="Low-balance mark"
          subtitle="Alert when a spending account drops below this figure"
          accessory={<Amount value={rawThreshold} />}
          chevron
          onClick={() => {
            haptic('tick');
            setThresholdInput(String(toMajor(rawThreshold, baseCurrency)));
            setThresholdSheet(true);
          }}
        />
      </Section>

      <Section title="Alerts & reminders">
        {NOTIFY_ITEMS.filter((i) => i.group === 'due').map((item) => {
          const checked = notifyMap[item.kind] !== false;
          return (
            <Row
              key={item.kind}
              title={item.title}
              subtitle={item.subtitle}
              accessory={
                <Switch
                  checked={checked}
                  onChange={(next) => onToggleKind(item.kind, next)}
                  label={item.title}
                />
              }
            />
          );
        })}
      </Section>

      <Section title="Nudges & recaps">
        {NOTIFY_ITEMS.filter((i) => i.group === 'digest').map((item) => {
          const checked = notifyMap[item.kind] !== false;
          return (
            <Row
              key={item.kind}
              title={item.title}
              subtitle={item.subtitle}
              accessory={
                <Switch
                  checked={checked}
                  onChange={(next) => onToggleKind(item.kind, next)}
                  label={item.title}
                />
              }
            />
          );
        })}
      </Section>

      <Sheet
        open={thresholdSheet}
        onClose={() => setThresholdSheet(false)}
        title="Low-balance mark"
        trailing={
          <Button variant="plain" size="sm" onClick={saveThreshold}>
            Save
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <TextField
            label={`Threshold (${baseCurrency})`}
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
