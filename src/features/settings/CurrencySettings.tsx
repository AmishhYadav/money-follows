import { useState } from 'react';
import { Check } from '@phosphor-icons/react';
import { parseAmount } from '@core/money.ts';
import type { Currency } from '@core/types.ts';
import { useBaseCurrency, useProfile } from '@/data/hooks';
import { patchProfile, useDB } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Switch, TextField } from '@/ui/Controls';
import { Row, Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { Sheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import {
  COMMON_CURRENCIES,
  canChangeBaseCurrency,
  convertCurrencyMinor,
  getCachedFxRows,
  lookupFallbackRate,
  lookupFxRate,
  useFxRate,
} from './fx';

export function CurrencySettings() {
  const profile = useProfile();
  const rows = useDB((s) => s.rows);
  const base = useBaseCurrency().toUpperCase();
  const hasUnconvertedHistory =
    Object.keys(rows.transactions).length > 0 ||
    Object.keys(rows.budgets).length > 0 ||
    Object.keys(rows.budget_overrides).length > 0 ||
    Object.keys(rows.templates).length > 0 ||
    Object.keys(rows.net_worth_snapshots).length > 0;
  const travelCurrency = profile?.settings?.travel_currency
    ? String(profile.settings.travel_currency).toUpperCase()
    : null;

  const [pickerMode, setPickerMode] = useState<'base' | 'travel' | null>(null);
  const [sampleCurrency, setSampleCurrency] = useState<Currency>(() =>
    travelCurrency && travelCurrency !== base ? travelCurrency : base === 'USD' ? 'EUR' : 'USD',
  );
  const [sampleInput, setSampleInput] = useState('100');

  const fx = useFxRate(sampleCurrency);
  const sampleMinor = parseAmount(sampleInput, sampleCurrency) ?? 0;
  const convertedMinor = fx.rate ? convertCurrencyMinor(sampleMinor, sampleCurrency, base, fx.rate) : null;

  const onSelectCurrency = (code: Currency) => {
    haptic('tick');
    if (pickerMode === 'base') {
      if (!canChangeBaseCurrency(base, code, hasUnconvertedHistory)) {
        setPickerMode(null);
        toast('Base currency is locked because existing money records do not store their original base currency. Keep this base to preserve historical totals.', { tone: 'error' });
        return;
      }
      patchProfile({
        base_currency: code,
        settings: {
          ...(profile?.settings ?? {}),
          travel_currency: travelCurrency === code ? null : travelCurrency,
        },
      });
      if (sampleCurrency === code) {
        setSampleCurrency(code === 'USD' ? 'INR' : 'USD');
      }
      toast(`Base currency set to ${code}`);
    } else if (pickerMode === 'travel') {
      patchProfile({
        settings: {
          ...(profile?.settings ?? {}),
          travel_currency: code === base ? null : code,
        },
      });
      setSampleCurrency(code);
      toast(`Travel mode set to ${code}`);
    }
    setPickerMode(null);
  };

  const onToggleTravel = (enabled: boolean) => {
    haptic('tick');
    if (!enabled) {
      patchProfile({
        settings: {
          ...(profile?.settings ?? {}),
          travel_currency: null,
        },
      });
      toast('Travel mode turned off', { tone: 'info' });
    } else {
      const next = base === 'USD' ? 'EUR' : 'USD';
      patchProfile({
        settings: {
          ...(profile?.settings ?? {}),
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
      back="Settings"
      backTo="/settings"
      trailing={
        <Button
          variant="plain"
          size="sm"
          loading={fx.loading}
          onClick={() => {
            haptic('tick');
            void fx.refresh();
          }}
        >
          Refresh FX
        </Button>
      }
    >
      <Section
        title="Base currency"
        footer={
          hasUnconvertedHistory
            ? 'Base currency is locked after money records are saved because older entries do not retain the base currency used for their totals. Keeping this base preserves historical reports.'
            : 'Every budget, net-worth total and report is kept in your base currency. Foreign entries store both their original currency and converted base amount.'
        }
      >
        <Row
          title="Base currency"
          subtitle={COMMON_CURRENCIES.find((c) => c.code === base)?.name ?? base}
          detail={base}
          chevron
          disabled={hasUnconvertedHistory}
          onClick={() => {
            haptic('tick');
            setPickerMode('base');
          }}
        />
      </Section>

      <Section
        title="Travel mode"
        footer="While travelling, Quick Add starts in your travel currency and fills the latest FX rate automatically."
      >
        <Row
          title="Travel mode"
          subtitle={
            travelCurrency
              ? `Quick Add starts in ${travelCurrency}`
              : 'Start Quick Add in another currency while abroad'
          }
          accessory={
            <Switch
              checked={Boolean(travelCurrency && travelCurrency !== base)}
              onChange={onToggleTravel}
              label="Travel mode"
            />
          }
        />
        {travelCurrency && travelCurrency !== base && (
          <Row
            title="Travel currency"
            subtitle={COMMON_CURRENCIES.find((c) => c.code === travelCurrency)?.name ?? travelCurrency}
            detail={travelCurrency}
            chevron
            onClick={() => {
              haptic('tick');
              setPickerMode('travel');
            }}
          />
        )}
      </Section>

      <Section
        title="FX calculator"
        footer={
          fx.day
            ? `Rate from ${fx.day} (${fx.source === 'table' ? 'ECB / Frankfurter' : 'recent entry'})`
            : 'Reference rate (refreshes nightly from frankfurter.app)'
        }
      >
        <div className="flex flex-col gap-3 px-4 py-3.5">
          <div className="grid grid-cols-[112px_1fr] gap-2.5">
            <label className="flex flex-col gap-1.5">
              <span className="px-1 text-footnote font-medium text-ink-2">Currency</span>
              <select
                aria-label="Converter currency"
                value={sampleCurrency}
                onChange={(e) => setSampleCurrency(e.target.value)}
                className="h-12 rounded-[14px] bg-surface px-3 text-body font-semibold text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] outline-none"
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
          <div className="flex items-baseline justify-between rounded-xl bg-surface-2 px-3 py-2.5">
            <span className="text-footnote text-ink-2">
              1 {sampleCurrency} = {fx.rate ?? '—'} {base}
            </span>
            {convertedMinor === null ? <span className="text-subhead text-ink-3">—</span> : <Amount value={convertedMinor} currency={base} size="title" />}
          </div>
          {fx.loading ? (
            <p role="status" className="text-footnote text-ink-2">Refreshing exchange rates…</p>
          ) : fx.refreshError ? (
            <p role="status" className="text-footnote text-warn">{fx.refreshError}</p>
          ) : !fx.rate ? (
            <p role="alert" className="text-footnote text-warn">No exchange rate is available for {sampleCurrency} to {base}. Try Refresh FX.</p>
          ) : null}
        </div>
      </Section>

      <Section title={`Reference rates (in ${base})`}>
        {COMMON_CURRENCIES.filter((c) => c.code !== base).map((c) => {
          const hit = lookupFxRate(cachedRows, c.code, base);
          const rate = hit?.rate ?? lookupFallbackRate(c.code, base);
          const oneUnitMinor = rate === null ? null : convertCurrencyMinor(100, c.code, base, rate);
          return (
            <Row
              key={c.code}
              title={`${c.code} · ${c.name}`}
              subtitle={hit?.day ? `Updated ${hit.day}` : rate === null ? 'Rate unavailable' : 'Reference rate'}
              accessory={oneUnitMinor === null ? <span className="text-footnote text-ink-3">—</span> : <Amount value={oneUnitMinor} currency={base} />}
              onClick={() => {
                haptic('tick');
                setSampleCurrency(c.code);
              }}
            />
          );
        })}
      </Section>

      <Sheet
        open={pickerMode !== null}
        onClose={() => setPickerMode(null)}
        title={pickerMode === 'base' ? 'Choose base currency' : 'Choose travel currency'}
      >
        <Section>
          {COMMON_CURRENCIES.filter((c) => (pickerMode === 'travel' ? c.code !== base : true)).map((c) => {
            const selected = pickerMode === 'base' ? c.code === base : c.code === travelCurrency;
            return (
              <Row
                key={c.code}
                title={`${c.code} — ${c.name}`}
                subtitle={`Symbol: ${c.symbol}`}
                accessory={
                  selected ? (
                    <span className="inline-flex items-center gap-1 text-subhead font-semibold text-tint">
                      <Check size={16} weight="bold" aria-hidden />
                      <span>Selected</span>
                    </span>
                  ) : null
                }
                disabled={pickerMode === 'base' && !canChangeBaseCurrency(base, c.code, hasUnconvertedHistory)}
                onClick={() => onSelectCurrency(c.code)}
              />
            );
          })}
        </Section>
      </Sheet>
    </Screen>
  );
}

export default CurrencySettings;
