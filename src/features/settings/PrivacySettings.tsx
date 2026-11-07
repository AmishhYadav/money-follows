import { useEffect, useState } from 'react';
import { Lock } from '@phosphor-icons/react';
import { useProfile } from '@/data/hooks';
import { patchProfile } from '@/data/store';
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
import { Row, Section } from '@/ui/List';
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

  const hideInNotifs = profile?.settings?.hide_amounts_in_notifications === true;

  const onToggleHideAmounts = (next: boolean) => {
    setPrefs({ hideAmounts: next });
    haptic('tick');
  };

  const onToggleHideInNotifs = (next: boolean) => {
    patchProfile({
      settings: {
        ...(profile?.settings ?? {}),
        hide_amounts_in_notifications: next,
      },
    });
    haptic('tick');
  };

  const onToggleCover = (next: boolean) => {
    setCoverEnabled(next);
    haptic('tick');
  };

  const openSetPin = () => {
    haptic('tick');
    setPin('');
    setConfirmPin('');
    setPinError(null);
    setPinSheetOpen(true);
  };

  const onSavePin = async () => {
    if (!isValidPin(pin)) {
      setPinError('Enter a 4 to 6 digit numeric passcode.');
      haptic('warning');
      return;
    }
    if (pin !== confirmPin) {
      setPinError('Passcodes do not match.');
      haptic('warning');
      return;
    }
    setSavingPin(true);
    try {
      await enablePasscode(pin, relockMinutes);
      haptic('success');
      setPinSheetOpen(false);
      toast('App lock enabled');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Could not save passcode.');
      haptic('warning');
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
      toast('App lock turned off', { tone: 'info' });
    }
  };

  const onToggleBiometric = async (next: boolean) => {
    if (!lockEnabled) {
      toast('Set a passcode first', { tone: 'error' });
      return;
    }
    if (!next) {
      setWebAuthnCredential(null);
      haptic('tick');
      toast('Face ID / Touch ID turned off', { tone: 'info' });
      return;
    }
    try {
      const credId = await registerBiometric(profile?.display_name || 'Money Follows');
      setWebAuthnCredential(credId);
      haptic('success');
      toast('Face ID / Touch ID enabled');
    } catch (err) {
      haptic('warning');
      toast(err instanceof Error ? err.message : 'Could not enable biometrics', {
        tone: 'error',
      });
    }
  };

  return (
    <Screen title="Privacy & app lock" back="Settings" backTo="/settings">
      <Section
        title="Amount privacy"
        footer="Mask every rupee figure across screens, charts, share sheets and spoken labels with ₹••••. Double-tap any masked figure on Home to peek."
      >
        <Row
          title="Hide amounts everywhere"
          subtitle="Masks balances, totals, charts and share text"
          accessory={<Switch checked={hideAmounts} onChange={onToggleHideAmounts} label="Hide amounts everywhere" />}
        />
        <Row
          title="Preview"
          subtitle="How figures look right now"
          accessory={<Amount value={482_500} size="title" />}
        />
        <Row
          title="Hide amounts in notifications"
          subtitle="Keep figures off your lock screen (shows ₹••••)"
          accessory={
            <Switch
              checked={hideInNotifs}
              onChange={onToggleHideInNotifs}
              label="Hide amounts in notifications"
            />
          }
        />
        <Row
          title="Cover in app switcher"
          subtitle="Hide Money Follows when switching apps"
          accessory={<Switch checked={coverEnabled} onChange={onToggleCover} label="Cover in app switcher" />}
        />
      </Section>

      <Section
        title="App lock"
        footer="Passcode is stored as a salted PBKDF2 hash on this device only. Signing out resets the device lock if you ever forget your passcode."
      >
        <Row
          title="Passcode lock"
          subtitle={lockEnabled ? '4–6 digit PIN is active on this device' : 'Require a passcode when opening Money Follows'}
          accessory={<Switch checked={lockEnabled} onChange={onTogglePasscode} label="Passcode lock" />}
        />
        {lockEnabled && (
          <>
            <Row
              title="Change passcode"
              subtitle="Set a new 4–6 digit passcode"
              chevron
              onClick={openSetPin}
            />
            <Row
              title="Face ID / Touch ID"
              subtitle={
                bioSupported
                  ? 'Unlock with your device platform authenticator'
                  : 'Use your device biometric authenticator when available'
              }
              accessory={
                <Switch
                  checked={Boolean(webauthnId)}
                  onChange={(next) => void onToggleBiometric(next)}
                  label="Face ID or Touch ID"
                />
              }
            />
            <div className="flex flex-col gap-2 px-4 py-3">
              <span className="text-footnote font-medium text-ink-2">Relock after backgrounding</span>
              <Segmented<`${RelockMinutes}`>
                label="Relock interval"
                value={`${relockMinutes}`}
                onChange={(v) => {
                  setRelockMinutes(Number(v) as RelockMinutes);
                  haptic('tick');
                }}
                options={[
                  { value: '0', label: 'Immediately' },
                  { value: '1', label: '1 min' },
                  { value: '5', label: '5 min' },
                  { value: '15', label: '15 min' },
                ]}
              />
            </div>
            <Row
              icon={<Lock size={18} weight="fill" aria-hidden />}
              title="Lock Money Follows now"
              onClick={() => {
                haptic('tick');
                lockNow();
              }}
            />
          </>
        )}
      </Section>

      <Sheet
        open={pinSheetOpen}
        onClose={() => setPinSheetOpen(false)}
        title={lockEnabled ? 'Change passcode' : 'Set passcode'}
      >
        <div className="flex flex-col gap-4">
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
            error={pinError}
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
