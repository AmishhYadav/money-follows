// First run after creating the account: three short steps, each skippable to a sensible default.
//   1. Currency, number style and the day the month starts (allowance or salary day).
//   2. Where the money is now: a few account presets with their current balances.
//   3. An optional monthly limit, which turns on pacing and "safe to spend".
// Finishing seeds categories and payment modes (seed.ts) and marks the profile onboarded.

import { useState } from 'react';
import { Check } from '@phosphor-icons/react';
import { ACCOUNT_PRESETS, type AccountPreset } from '@core/defaults.ts';
import { parseAmount, formatMoney } from '@core/money.ts';
import { zonedNow } from '@core/dates.ts';
import type { NumberFormat } from '@core/types.ts';
import { patchProfile, useDB } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { BrandMark } from '@/app/Brand';
import { Atmosphere } from '@/ui/Atmosphere';
import { Button } from '@/ui/Button';
import { Segmented, Stepper } from '@/ui/Controls';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { seedFirstRun } from './seed';

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'CAD', 'AUD'];
const START_PRESETS = ACCOUNT_PRESETS.filter((p) => ['cash', 'bank', 'credit_card', 'wallet', 'upi_lite'].includes(p.type));
const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

interface Pick {
  on: boolean;
  name: string;
  balance: string;
}

export function Setup() {
  const profile = useDB((s) => s.profile);
  const [step, setStep] = useState(0);
  const [currency, setCurrency] = useState(profile?.base_currency ?? 'INR');
  const [format, setFormat] = useState<NumberFormat>(profile?.number_format ?? 'indian');
  const [startDay, setStartDay] = useState(profile?.month_start_day ?? 1);
  const [picks, setPicks] = useState<Record<string, Pick>>(() =>
    Object.fromEntries(START_PRESETS.map((p) => [p.type, { on: p.type === 'cash' || p.type === 'bank', name: p.name, balance: '' }])),
  );
  const [budget, setBudget] = useState('');
  const [busy, setBusy] = useState(false);

  const finish = () => {
    if (busy) return;
    setBusy(true);
    const tz = profile?.timezone || deviceZone;
    const today = zonedNow(tz).date;
    const accounts = START_PRESETS.filter((p) => picks[p.type].on).map((p: AccountPreset) => {
      const v = parseAmount(picks[p.type].balance, currency) ?? 0;
      // A card balance is money owed.
      return { preset: p, name: picks[p.type].name, opening: p.type === 'credit_card' ? -v : v };
    });
    seedFirstRun({ currency, today, accounts, budget: parseAmount(budget, currency) });
    haptic('success');
    patchProfile({ base_currency: currency, number_format: format, month_start_day: startDay, timezone: tz, onboarded_at: new Date().toISOString() });
  };

  const steps = [
    {
      title: 'Your money, your way',
      body: 'Pick a currency and when your month begins. You can change these later.',
      content: (
        <div className="space-y-5">
          <div>
            <p className="mb-2 px-1 text-footnote font-medium text-ink-2">Currency</p>
            <div className="grid grid-cols-4 gap-2">
              {CURRENCIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={c === currency}
                  onClick={() => {
                    haptic();
                    setCurrency(c);
                    setFormat(c === 'INR' ? 'indian' : 'international');
                  }}
                  className={`h-11 rounded-[14px] text-callout font-semibold transition-colors ${c === currency ? 'bg-tint-fill text-on-tint' : 'glass-static'}`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 px-1 text-footnote font-medium text-ink-2">Number style</p>
            <Segmented<NumberFormat>
              label="Number style"
              value={format}
              onChange={setFormat}
              options={[
                { value: 'indian', label: formatMoney(10000000, { currency, format: 'indian', fraction: 'never' }) },
                { value: 'international', label: formatMoney(10000000, { currency, format: 'international', fraction: 'never' }) },
              ]}
            />
          </div>
          <div className="card flex items-center justify-between gap-4 p-4">
            <div>
              <p className="text-body font-medium">Month starts on</p>
              <p className="text-footnote text-ink-2">The day your allowance or salary arrives</p>
            </div>
            <Stepper value={startDay} onChange={setStartDay} min={1} max={28} label="Month start day" format={(v) => `${v}${ordinal(v)}`} />
          </div>
        </div>
      ),
    },
    {
      title: 'Where is your money?',
      body: 'Add what you use today with roughly what’s in it. Exact numbers can wait.',
      content: (
        <ul className="card overflow-hidden">
          {START_PRESETS.map((p, i) => {
            const pick = picks[p.type];
            const set = (patch: Partial<Pick>) => setPicks((all) => ({ ...all, [p.type]: { ...all[p.type], ...patch } }));
            return (
              <li key={p.type} className={i ? 'border-t-[0.5px] border-hairline' : ''}>
                <button
                  type="button"
                  aria-pressed={pick.on}
                  onClick={() => {
                    haptic();
                    set({ on: !pick.on });
                  }}
                  className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left"
                >
                  <CategoryIcon icon={p.icon} color={p.color} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-medium">{p.name}</span>
                    <span className="block text-footnote text-ink-2">{p.hint}</span>
                  </span>
                  <span className={`grid size-6 place-items-center rounded-full ${pick.on ? 'bg-tint-fill text-on-tint' : 'shadow-[inset_0_0_0_1.5px_var(--color-line-strong)]'}`} aria-hidden>
                    {pick.on ? <Check size={14} weight="bold" /> : null}
                  </span>
                </button>
                {pick.on ? (
                  <div className="flex gap-2 px-4 pb-3">
                    <input
                      value={pick.name}
                      onChange={(e) => set({ name: e.target.value })}
                      aria-label={`${p.name} name`}
                      className="h-10 min-w-0 flex-1 rounded-[12px] bg-surface-2 px-3 text-subhead outline-none"
                    />
                    <input
                      value={pick.balance}
                      onChange={(e) => set({ balance: e.target.value })}
                      inputMode="decimal"
                      placeholder={p.type === 'credit_card' ? 'Owed' : 'Balance'}
                      aria-label={p.type === 'credit_card' ? `${p.name} amount owed` : `${p.name} balance`}
                      className="num-money h-10 w-32 rounded-[12px] bg-surface-2 px-3 text-right text-subhead outline-none"
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ),
    },
    {
      title: 'A monthly limit?',
      body: 'With a limit, Home shows how you’re pacing and what’s safe to spend each day. Leave it empty to skip.',
      content: (
        <div className="card p-5">
          <label className="block text-footnote font-medium text-ink-2" htmlFor="mf-budget">
            Spend at most, per month
          </label>
          <input
            id="mf-budget"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            inputMode="decimal"
            placeholder={formatMoney(2000000, { currency, format, fraction: 'never' })}
            className="num-display mt-2 h-14 w-full bg-transparent text-[2.4rem] outline-none placeholder:text-ink-3"
          />
          <p className="mt-2 text-footnote text-ink-2">You can add category budgets and bills from Plan later.</p>
        </div>
      ),
    },
  ];
  const s = steps[step];
  const last = step === steps.length - 1;

  return (
    <div className="relative isolate flex min-h-dvh flex-col px-5 pt-[calc(var(--sat)+20px)] pb-[calc(var(--sab)+20px)]">
      <Atmosphere />
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col">
        <div className="flex items-center justify-between">
          <BrandMark size={34} />
          <div className="flex gap-1.5" aria-label={`Step ${step + 1} of ${steps.length}`}>
            {steps.map((_, i) => (
              <span key={i} className={`h-1.5 rounded-full transition-all duration-300 ${i === step ? 'w-6 bg-tint-fill' : 'w-1.5 bg-line-strong'}`} />
            ))}
          </div>
        </div>
        <div key={step} className="m-swap mt-8 flex-1">
          <h1 className="type-display text-title1">{s.title}</h1>
          <p className="mt-2 mb-6 text-body text-ink-2">{s.body}</p>
          {s.content}
        </div>
        <div className="mt-6 flex gap-3">
          {step > 0 ? (
            <Button variant="gray" size="lg" onClick={() => setStep(step - 1)}>
              Back
            </Button>
          ) : null}
          <Button size="lg" block loading={busy} onClick={() => (last ? finish() : setStep(step + 1))}>
            {last ? (budget ? 'Start' : 'Skip and start') : 'Continue'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ordinal(n: number) {
  const s = n % 100;
  if (s >= 11 && s <= 13) return 'th';
  return n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
}
