import { useState } from 'react';
import { Check } from '@phosphor-icons/react';
import type { NumberFormat } from '@core/types.ts';
import { useProfile } from '@/data/hooks';
import { patchProfile } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { setPrefs, type Tint, usePrefs } from '@/lib/prefs';
import { getTheme, setTheme, type ThemePref } from '@/lib/theme';
import { Amount } from '@/ui/Amount';
import { Segmented, Switch } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';

const TINT_SWATCHES: Array<{ value: Tint; label: string; subtitle: string; color: string }> = [
  { value: 'mint', label: 'Emerald mint', subtitle: 'Default Money Follows signature', color: '#10b981' },
  { value: 'indigo', label: 'Royal indigo', subtitle: 'Calm deep violet-blue', color: '#5856d6' },
  { value: 'blue', label: 'System blue', subtitle: 'Classic iOS accent', color: '#007aff' },
  { value: 'ink', label: 'Monochrome ink', subtitle: 'High-contrast editorial black & white', color: '#18181b' },
];

export function AppearanceSettings() {
  const profile = useProfile();
  const tint = usePrefs((s) => s.tint);
  const hapticsOn = usePrefs((s) => s.haptics);
  const [theme, setThemeState] = useState<ThemePref>(() => getTheme());

  const onChangeTheme = (next: ThemePref) => {
    setTheme(next);
    setThemeState(next);
    haptic('tick');
  };

  const onChangeTint = (next: Tint) => {
    setPrefs({ tint: next });
    haptic('tick');
  };

  const onChangeNumberFormat = (next: NumberFormat) => {
    patchProfile({ number_format: next });
    haptic('tick');
  };

  const onToggleHaptics = (next: boolean) => {
    setPrefs({ haptics: next });
    if (profile) {
      patchProfile({ settings: { ...profile.settings, haptics: next } });
    }
    if (next) haptic('tick');
  };

  return (
    <Screen title="Appearance" back="Settings" backTo="/settings">
      <Section title="Theme" footer="System follows your device appearance automatically.">
        <div className="px-4 py-3">
          <Segmented<ThemePref>
            label="Appearance theme"
            value={theme}
            onChange={onChangeTheme}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
        </div>
      </Section>

      <Section title="Brand tint" footer="Applies to primary buttons, focus rings and active states.">
        {TINT_SWATCHES.map((swatch) => {
          const active = tint === swatch.value;
          return (
            <Row
              key={swatch.value}
              icon={
                <span
                  aria-hidden="true"
                  style={{ background: swatch.color }}
                  className="inline-block size-6 rounded-full shadow-[inset_0_0_0_1px_rgba(255,255,255,0.24)]"
                />
              }
              title={swatch.label}
              subtitle={swatch.subtitle}
              accessory={
                active ? (
                  <span className="inline-flex items-center gap-1 text-subhead font-semibold text-tint">
                    <Check size={16} weight="bold" aria-hidden />
                    <span>Active</span>
                  </span>
                ) : null
              }
              onClick={() => onChangeTint(swatch.value)}
            />
          );
        })}
      </Section>

      <Section
        title="Number grouping"
        footer="Indian grouping formats Lakhs (L) and Crores (Cr); International formats Thousands (K) and Millions (M)."
      >
        <div className="flex flex-col gap-3 px-4 py-3">
          <Segmented<NumberFormat>
            label="Number format"
            value={profile?.number_format ?? 'indian'}
            onChange={onChangeNumberFormat}
            options={[
              { value: 'indian', label: 'Indian (1,00,000)' },
              { value: 'international', label: 'International (100,000)' },
            ]}
          />
          <div className="flex items-baseline justify-between rounded-xl bg-surface-2 px-3 py-2.5">
            <span className="text-footnote text-ink-2">Live preview</span>
            <span className="inline-flex items-baseline gap-2.5">
              <Amount value={12_500_000} size="title" />
              <span className="text-footnote text-ink-2">
                (<Amount value={12_500_000} compact />)
              </span>
            </span>
          </div>
        </div>
      </Section>

      <Section title="Feedback">
        <Row
          title="Haptic feedback"
          subtitle="Subtle taps on keypads, toggles and confirmations"
          accessory={<Switch checked={hapticsOn} onChange={onToggleHaptics} label="Haptic feedback" />}
        />
      </Section>
    </Screen>
  );
}

export default AppearanceSettings;
