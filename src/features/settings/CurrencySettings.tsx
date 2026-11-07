import { useState } from 'react';
import { parseMoneyInput } from '@core/money';
import type { Currency } from '@core/types';
import { patchProfile, useProfile } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Switch, TextField } from '@/ui/Controls';
import { Icon } from '@/ui/icons';
import { ListGroup, ListRow } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { COMMON_CURRENCIES, convertCurrencyMinor, getCachedFxRows, lookupFallbackRate, lookupFxRate, useFxRate } from './fx';

export function CurrencySettings() {
  const profile = useProfile();
  const base = (profile.base_currency || 'INR').toUpperCase();
  const travelCurrency = profile.settings?.travel_currency
    ? String(profile.settings.travel_currency).toUpperCase()
    : null;

  const [pickerMode, setPickerMode] = useState<'base' | 'travel' | null>(null);
  const [sampleCurrency, setSampleCurrency] = useState<Currency>(() =>
    travelCurrency && travelCurrency !== base ? travelCurrency : base === 'USD' ? 'EUR' : 'USD',
  );
  const [sampleInput, setSampleInput] = useState('100');

  const fx = useFxRate(sampleCurrency);
  const sampleMinor = parseMoneyInput(sampleInput, sampleCurrency) ?? 0;
  const convertedMinor =
    fx.rate && sampleMinor > 0 ? convertCurrencyMinor(sampleMinor, sampleCurrency, base, fx.rate) : 0;

  const onSelectCurrency = (code: Currency) => {
    haptic('selection');
    if (pickerMode === 'base') {
      patchProfile({
        base_currency: code,
        settings: {
          ...profile.settings,
          travel_currency: travelCurrency === code ? null : travelCurrency,
        },
      });
      if (sampleCurrency === code) {
        setSampleCurrency(code === 'USD' ? 'INR' : 'USD');
      }
      toast.show({ title: `Base currency set to ${code}`, tone: 'ok' });
    } else if (pickerMode === 'travel') {
      patchProfile({
        settings: {
          ...profile.settings,
          travel_currency: code === base ? null : code,
        },
      });
      setSampleCurrency(code);
      toast.show({ title: `Travel mode set to ${code}`, tone: 'ok' });
    }
    setPickerMode(null);
  };

  const onToggleTravel = (enabled: boolean) => {
    haptic('selection');
    if (!enabled) {
      patchProfile({
        settings: {
          ...profile.settings,
          travel_currency: null,
        },
      });
      toast.show({ title: 'Travel mode turned off', tone: 'info' });
    } else {
      const next = base === 'USD' ? 'EUR' : 'USD';
      patchProfile({
        settings: {
          ...profile.settings,
          travel_currency: next,
        },
      });
      setSampleCurrency(next);
      setPickerMode('travel');
    }
  };

  const cachedRows = getCachedFxRows();

  return (
    <Screen
      title="Currency & travel"
      back
      action={
        <Button
          variant="ghost"
          size="sm"
          loading={fx.loading}
          onClick={() => {
            haptic('light');
            void fx.refresh();
          }}
        >
          Refresh FX
        </Button>
      }
    >
      <ListGroup
        header="Base currency"
        footer="Every budget, net-worth total and report is kept in your base currency. Foreign entries store both their original currency and converted base amount."
      >
        <ListRow
          title="Base currency"
          subtitle={COMMON_CURRENCIES.find((c) => c.code === base)?.name ?? base}
          value={base}
          chevron
          onClick={() => {
            haptic('light');
            setPickerMode('base');
          }}
        />
      </ListGroup>

      <ListGroup
        header="Travel mode"
        footer="While travelling, Quick Add starts in your travel currency and fills the latest FX rate automatically."
      >
        <ListRow
          title="Travel mode"
          subtitle={
            travelCurrency
              ? `Quick Add starts in ${travelCurrency}`
              : 'Start Quick Add in another currency while abroad'
          }
          trailing={
            <Switch
              checked={Boolean(travelCurrency && travelCurrency !== base)}
              onChange={onToggleTravel}
              label="Travel mode"
            />
          }
        />
        {travelCurrency && travelCurrency !== base && (
          <ListRow
            title="Travel currency"
            subtitle={COMMON_CURRENCIES.find((c) => c.code === travelCurrency)?.name ?? travelCurrency}
            value={travelCurrency}
            chevron
            onClick={() => {
              haptic('light');
              setPickerMode('travel');
            }}
          />
        )}
      </ListGroup>

      <ListGroup
        header="FX calculator"
        footer={
          fx.day
            ? `Rate from ${fx.day} (${fx.source === 'table' ? 'ECB / Frankfurter' : 'recent entry'})`
            : 'Reference rate (refreshes nightly from frankfurter.app)'
        }
      >
        <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span className="field__label">Currency</span>
              <select
                aria-label="Converter currency"
                value={sampleCurrency}
                onChange={(e) => setSampleCurrency(e.target.value)}
                style={{
                  minHeight: 44,
                  borderRadius: 10,
                  border: '1px solid var(--sep)',
                  background: 'var(--fill-tertiary)',
                  color: 'var(--text-primary)',
                  padding: '0 10px',
                  fontSize: 'var(--text-body)',
                  fontWeight: 600,
                }}
              >
                {COMMON_CURRENCIES.filter((c) => c.code !== base).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol})
                  </option>
                ))}
              </select>
            </label>
            <TextField
              label={`Amount in ${sampleCurrency}`}
              inputMode="decimal"
              value={sampleInput}
              onChange={(e) => setSampleInput(e.target.value)}
            />
          </div>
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
            <span style={{ fontSize: 'var(--text-footnote)', color: 'var(--text-secondary)' }}>
              1 {sampleCurrency} = {fx.rate ?? '—'} {base}
            </span>
            <Amount value={convertedMinor} currency={base} size="headline" />
          </div>
        </div>
      </ListGroup>

      <ListGroup header={`Reference rates (in ${base})`}>
        {COMMON_CURRENCIES.filter((c) => c.code !== base).map((c) => {
          const hit = lookupFxRate(cachedRows, c.code, base);
          const rate = hit?.rate ?? lookupFallbackRate(c.code, base) ?? 1;
          const oneUnitMinor = convertCurrencyMinor(100, c.code, base, rate);
          return (
            <ListRow
              key={c.code}
              title={`${c.code} · ${c.name}`}
              subtitle={hit?.day ? `Updated ${hit.day}` : 'Reference rate'}
              trailing={<Amount value={oneUnitMinor} currency={base} />}
              onClick={() => {
                haptic('selection');
                setSampleCurrency(c.code);
              }}
            />
          );
        })}
      </ListGroup>

      <Sheet
        open={pickerMode !== null}
        onClose={() => setPickerMode(null)}
        title={pickerMode === 'base' ? 'Choose base currency' : 'Choose travel currency'}
      >
        <ListGroup>
          {COMMON_CURRENCIES.filter((c) => (pickerMode === 'travel' ? c.code !== base : true)).map((c) => {
            const selected = pickerMode === 'base' ? c.code === base : c.code === travelCurrency;
            return (
              <ListRow
                key={c.code}
                title={`${c.code} — ${c.name}`}
                subtitle={`Symbol: ${c.symbol}`}
                trailing={
                  selected ? (
                    <span style={{ color: 'var(--brand)', display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
                      <Icon name="check" size={18} />
                      <span>Selected</span>
                    </span>
                  ) : null
                }
                onClick={() => onSelectCurrency(c.code)}
              />
            );
          })}
        </ListGroup>
      </Sheet>
    </Screen>
  );
}

export default CurrencySettings;
