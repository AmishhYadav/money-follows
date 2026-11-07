import { useState } from 'react';
import type { NumberFormat } from '@core/types';
import { patchProfile, useProfile } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { type BrandTint, setPrefs, usePrefs } from '@/lib/prefs';
import { getTheme, setTheme, type ThemePref } from '@/lib/theme';
import { Amount } from '@/ui/Amount';
import { Segmented, Switch } from '@/ui/Controls';
import { Icon } from '@/ui/icons';
import { ListGroup, ListRow } from '@/ui/List';
import { Screen } from '@/ui/Screen';

const BRAND_SWATCHES: Array<{ value: BrandTint; label: string; subtitle: string; color: string }> = [
  { value: 'mint', label: 'Emerald mint', subtitle: 'Default Money Follows signature', color: '#10b981' },
  { value: 'indigo', label: 'Royal indigo', subtitle: 'Calm deep violet-blue', color: '#5856d6' },
  { value: 'blue', label: 'System blue', subtitle: 'Classic iOS accent', color: '#007aff' },
  { value: 'ink', label: 'Monochrome ink', subtitle: 'High-contrast editorial black & white', color: '#18181b' },
];

export function AppearanceSettings() {
  const profile = useProfile();
  const brand = usePrefs((s) => s.brand);
  const hapticsOn = usePrefs((s) => s.haptics);
  const [theme, setThemeState] = useState<ThemePref>(() => getTheme());

  const onChangeTheme = (next: ThemePref) => {
    setTheme(next);
    setThemeState(next);
    haptic('selection');
  };

  const onChangeBrand = (next: BrandTint) => {
    setPrefs({ brand: next });
    haptic('selection');
  };

  const onChangeNumberFormat = (next: NumberFormat) => {
    patchProfile({ number_format: next });
    haptic('selection');
  };

  const onToggleHaptics = (next: boolean) => {
    setPrefs({ haptics: next });
    patchProfile({ settings: { ...profile.settings, haptics: next } });
    if (next) haptic('light');
  };

  return (
    <Screen title="Appearance" back>
      <ListGroup header="Theme" footer="System follows your device appearance automatically.">
        <div style={{ padding: '12px 16px' }}>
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
      </ListGroup>

      <ListGroup header="Brand tint" footer="Applies to primary buttons, focus rings and active states.">
        {BRAND_SWATCHES.map((swatch) => {
          const active = brand === swatch.value;
          return (
            <ListRow
              key={swatch.value}
              leading={
                <span
                  aria-hidden="true"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 999,
                    background: swatch.color,
                    display: 'inline-block',
                    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.24)',
                  }}
                />
              }
              title={swatch.label}
              subtitle={swatch.subtitle}
              trailing={
                active ? (
                  <span style={{ color: 'var(--brand)', display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
                    <Icon name="check" size={18} />
                    <span>Active</span>
                  </span>
                ) : null
              }
              onClick={() => onChangeBrand(swatch.value)}
            />
          );
        })}
      </ListGroup>

      <ListGroup
        header="Number grouping"
        footer="Indian grouping formats Lakhs (L) and Crores (Cr); International formats Thousands (K) and Millions (M)."
      >
        <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Segmented<NumberFormat>
            label="Number format"
            value={profile.number_format ?? 'indian'}
            onChange={onChangeNumberFormat}
            options={[
              { value: 'indian', label: 'Indian (1,00,000)' },
              { value: 'international', label: 'International (100,000)' },
            ]}
          />
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              padding: '10px 12px',
              borderRadius: 12,
              background: 'var(--fill-tertiary)',
            }}
          >
            <span style={{ fontSize: 'var(--text-footnote)', color: 'var(--text-secondary)' }}>Live preview</span>
            <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 10 }}>
              <Amount value={12_500_000} size="headline" />
              <span style={{ fontSize: 'var(--text-footnote)', color: 'var(--text-secondary)' }}>
                (<Amount value={12_500_000} compact />)
              </span>
            </span>
          </div>
        </div>
      </ListGroup>

      <ListGroup header="Feedback">
        <ListRow
          title="Haptic feedback"
          subtitle="Subtle taps on keypads, toggles and confirmations"
          trailing={<Switch checked={hapticsOn} onChange={onToggleHaptics} label="Haptic feedback" />}
        />
      </ListGroup>
    </Screen>
  );
}

export default AppearanceSettings;
