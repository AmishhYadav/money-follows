import { useEffect, useState } from 'react';
import { patchProfile, useProfile } from '@/data/hooks';
import {
  disablePasscode,
  enablePasscode,
  isValidPin,
  type RelockMinutes,
  setCoverEnabled,
  setRelockMinutes,
  setWebAuthnCredential,
  useLockStore,
} from '@/features/lock/passcode';
import { isBiometricAvailable, registerBiometric } from '@/features/lock/webauthn';
import { haptic } from '@/lib/haptics';
import { setPrefs, usePrefs } from '@/lib/prefs';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Segmented, Switch, TextField } from '@/ui/Controls';
import { Icon } from '@/ui/icons';
import { ListGroup, ListRow } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';

export function PrivacySettings() {
  const profile = useProfile();
  const hideAmounts = usePrefs((s) => s.hideAmounts);
  const lockEnabled = useLockStore((s) => s.enabled);
  const relockMinutes = useLockStore((s) => s.relockMinutes);
  const webauthnId = useLockStore((s) => s.webauthnId);
  const coverEnabled = useLockStore((s) => s.coverEnabled);
  const lockNow = useLockStore((s) => s.lockNow);

  const [bioSupported, setBioSupported] = useState(false);
  const [pinSheetOpen, setPinSheetOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [savingPin, setSavingPin] = useState(false);

  useEffect(() => {
    void isBiometricAvailable().then(setBioSupported);
  }, []);

  const hideInNotifs = profile.settings?.hide_amounts_in_notifications === true;

  const onToggleHideAmounts = (next: boolean) => {
    setPrefs({ hideAmounts: next });
    haptic('selection');
  };

  const onToggleHideInNotifs = (next: boolean) => {
    patchProfile({
      settings: {
        ...profile.settings,
        hide_amounts_in_notifications: next,
      },
    });
    haptic('selection');
  };

  const onToggleCover = (next: boolean) => {
    setCoverEnabled(next);
    haptic('selection');
  };

  const openSetPin = () => {
    haptic('light');
    setPin('');
    setConfirmPin('');
    setPinError(null);
    setPinSheetOpen(true);
  };

  const onSavePin = async () => {
    if (!isValidPin(pin)) {
      setPinError('Enter a 4 to 6 digit numeric passcode.');
      haptic('error');
      return;
    }
    if (pin !== confirmPin) {
      setPinError('Passcodes do not match.');
      haptic('error');
      return;
    }
    setSavingPin(true);
    try {
      await enablePasscode(pin, relockMinutes);
      haptic('success');
      setPinSheetOpen(false);
      toast.show({ title: 'App lock enabled', tone: 'ok' });
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Could not save passcode.');
      haptic('error');
    } finally {
      setSavingPin(false);
    }
  };

  const onTogglePasscode = (next: boolean) => {
    if (next) {
      openSetPin();
    } else {
      disablePasscode();
      haptic('warning');
      toast.show({ title: 'App lock turned off', tone: 'info' });
    }
  };

  const onToggleBiometric = async (next: boolean) => {
    if (!lockEnabled) {
      toast.show({ title: 'Set a passcode first', tone: 'warn' });
      return;
    }
    if (!next) {
      setWebAuthnCredential(null);
      haptic('selection');
      toast.show({ title: 'Face ID / Touch ID turned off', tone: 'info' });
      return;
    }
    try {
      const credId = await registerBiometric(profile.display_name || 'Money Follows');
      setWebAuthnCredential(credId);
      haptic('success');
      toast.show({ title: 'Face ID / Touch ID enabled', tone: 'ok' });
    } catch (err) {
      haptic('error');
      toast.show({
        title: err instanceof Error ? err.message : 'Could not enable biometrics',
        tone: 'err',
      });
    }
  };

  return (
    <Screen title="Privacy & app lock" back>
      <ListGroup
        header="Amount privacy"
        footer="Mask every rupee figure across screens, charts, share sheets and spoken labels with ₹••••. Double-tap any masked figure on Home to peek."
      >
        <ListRow
          title="Hide amounts everywhere"
          subtitle="Masks balances, totals, charts and share text"
          trailing={<Switch checked={hideAmounts} onChange={onToggleHideAmounts} label="Hide amounts everywhere" />}
        />
        <ListRow
          title="Preview"
          subtitle="How figures look right now"
          trailing={<Amount value={482_500} size="headline" />}
        />
        <ListRow
          title="Hide amounts in notifications"
          subtitle="Keep figures off your lock screen (shows ₹••••)"
          trailing={
            <Switch
              checked={hideInNotifs}
              onChange={onToggleHideInNotifs}
              label="Hide amounts in notifications"
            />
          }
        />
        <ListRow
          title="Cover in app switcher"
          subtitle="Hide Money Follows when switching apps"
          trailing={<Switch checked={coverEnabled} onChange={onToggleCover} label="Cover in app switcher" />}
        />
      </ListGroup>

      <ListGroup
        header="App lock"
        footer="Passcode is stored as a salted PBKDF2 hash on this device only. Signing out resets the device lock if you ever forget your passcode."
      >
        <ListRow
          title="Passcode lock"
          subtitle={lockEnabled ? '4–6 digit PIN is active on this device' : 'Require a passcode when opening Money Follows'}
          trailing={<Switch checked={lockEnabled} onChange={onTogglePasscode} label="Passcode lock" />}
        />
        {lockEnabled && (
          <>
            <ListRow
              title="Change passcode"
              subtitle="Set a new 4–6 digit passcode"
              chevron
              onClick={openSetPin}
            />
            <ListRow
              title="Face ID / Touch ID"
              subtitle={
                bioSupported
                  ? 'Unlock with your device platform authenticator'
                  : 'Use your device biometric authenticator when available'
              }
              trailing={
                <Switch
                  checked={Boolean(webauthnId)}
                  onChange={(next) => void onToggleBiometric(next)}
                  label="Face ID or Touch ID"
                />
              }
            />
            <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="field__label">Relock after backgrounding</span>
              <Segmented<`${RelockMinutes}`>
                label="Relock interval"
                value={`${relockMinutes}`}
                onChange={(v) => {
                  setRelockMinutes(Number(v) as RelockMinutes);
                  haptic('selection');
                }}
                options={[
                  { value: '0', label: 'Immediately' },
                  { value: '1', label: '1 min' },
                  { value: '5', label: '5 min' },
                  { value: '15', label: '15 min' },
                ]}
              />
            </div>
            <ListRow
              leading={<Icon name="lock" size={18} />}
              title="Lock Money Follows now"
              onClick={() => {
                haptic('medium');
                lockNow();
              }}
            />
          </>
        )}
      </ListGroup>

      <Sheet
        open={pinSheetOpen}
        onClose={() => setPinSheetOpen(false)}
        title={lockEnabled ? 'Change passcode' : 'Set passcode'}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <TextField
            label="New passcode (4–6 digits)"
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            placeholder="••••"
            value={pin}
            onChange={(e) => {
              setPinError(null);
              setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
            }}
          />
          <TextField
            label="Confirm passcode"
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            placeholder="••••"
            value={confirmPin}
            error={pinError ?? undefined}
            onChange={(e) => {
              setPinError(null);
              setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6));
            }}
          />
          <Button variant="primary" size="lg" block loading={savingPin} onClick={() => void onSavePin()}>
            Save passcode
          </Button>
        </div>
      </Sheet>
    </Screen>
  );
}

export default PrivacySettings;
