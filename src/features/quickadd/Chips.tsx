// The chips under the category grid: account, payment mode and date. They are static glass (no blur),
// 36px tall with a larger hit area. B's AccountPicker replaces AccountSheet when it lands.

import { useRef, useState, type ReactNode } from 'react';
import { CalendarBlank, CaretDown, Check } from '@phosphor-icons/react';
import { addDays } from '@core/dates.ts';
import { fmtRelativeDay } from '@core/format.ts';
import { useAccounts, useModes } from '@/data/hooks';
import { COMMON_CURRENCIES } from '@/features/settings/fx';
import { haptic } from '@/lib/haptics';
import { AccountPicker } from '@/features/accounts/AccountPicker';
import { ActionSheet } from '@/ui/Sheet';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Glyph } from '@/ui/icons';

export function Chip({
  children,
  onClick,
  label,
  pressed,
  caret = true,
}: {
  children: ReactNode;
  onClick: () => void;
  label: string;
  pressed?: boolean;
  caret?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic();
        onClick();
      }}
      aria-label={label}
      aria-pressed={pressed}
      className={`glass-static glass-press relative flex h-9 shrink-0 items-center gap-1.5 rounded-full pr-3 pl-2 text-subhead font-medium before:absolute before:inset-x-0 before:-inset-y-1 ${pressed ? 'text-tint' : ''}`}
    >
      {children}
      {caret ? <CaretDown size={11} weight="bold" className="text-ink-3" aria-hidden /> : null}
    </button>
  );
}

/** The list of accounts as a sheet (backed by AccountPicker). */
export function AccountSheet({
  open,
  onClose,
  title = 'Account',
  value,
  onPick,
  exclude,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  value?: string | null;
  onPick: (accountId: string) => void;
  /** An account to leave out (the other side of a transfer). */
  exclude?: string | null;
}) {
  return <AccountPicker open={open} onClose={onClose} title={title} value={value ?? null} exclude={exclude ? [exclude] : undefined} onChange={(id) => id && onPick(id)} />;
}

export function AccountChip({ value, onChange }: { value: string | null; onChange: (id: string) => void }) {
  const accounts = useAccounts();
  const [open, setOpen] = useState(false);
  const account = accounts.find((a) => a.id === value);
  return (
    <>
      <Chip onClick={() => setOpen(true)} label={`Account: ${account?.name ?? 'none'}`}>
        {account ? <CategoryIcon icon={account.icon} color={account.color} size="xs" /> : null}
        {account?.name ?? 'Account'}
      </Chip>
      <AccountSheet open={open} onClose={() => setOpen(false)} value={value} onPick={onChange} />
    </>
  );
}

export function ModeChip({ value, onChange }: { value: string | null; onChange: (id: string) => void }) {
  const modes = useModes();
  const [open, setOpen] = useState(false);
  const mode = modes.find((m) => m.id === value);
  return (
    <>
      <Chip onClick={() => setOpen(true)} label={`Paid with: ${mode?.name ?? 'none'}`}>
        {mode ? <Glyph name={mode.icon} size={16} weight="bold" className="text-ink-2" /> : null}
        {mode?.name ?? 'Mode'}
      </Chip>
      <ActionSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Paid with"
        actions={modes.map((m) => ({ label: m.name, icon: <Glyph name={m.icon} size={20} weight="bold" />, onSelect: () => onChange(m.id) }))}
      />
    </>
  );
}

/** Currency for this transaction; the profile's base currency remains unchanged. */
export function CurrencyChip({ value, onChange }: { value: string; onChange: (currency: string) => void }) {
  const [open, setOpen] = useState(false);
  const meta = COMMON_CURRENCIES.find((c) => c.code === value);
  return (
    <>
      <Chip onClick={() => setOpen(true)} label={`Currency: ${meta?.name ?? value}`}>
        <span className="num">{value}</span>
      </Chip>
      <ActionSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Currency"
        actions={COMMON_CURRENCIES.map((c) => ({
          label: `${c.code} · ${c.name}`,
          icon: c.code === value ? <Check size={17} weight="bold" className="text-tint" aria-hidden /> : <span className="w-[17px] text-footnote text-ink-3">{c.symbol}</span>,
          onSelect: () => onChange(c.code),
        }))}
      />
    </>
  );
}

/** Today, Yesterday, or pick a day. The picked day is the third chip's label. */
export function DateChip({ value, today, onChange }: { value: string; today: string; onChange: (date: string) => void }) {
  const yesterday = addDays(today, -1);
  const picked = value !== today && value !== yesterday;
  const input = useRef<HTMLInputElement>(null);
  const pill = (on: boolean) =>
    `glass-static glass-press relative flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-subhead before:absolute before:inset-x-0 before:-inset-y-1 ${on ? 'font-semibold text-tint shadow-[inset_0_0_0_1.5px_var(--color-tint)]' : 'font-medium'}`;
  return (
    <>
      <button
        type="button"
        aria-pressed={value === today}
        onClick={() => {
          haptic();
          onChange(today);
        }}
        className={pill(value === today)}
      >
        {value === today ? <Check size={12} weight="bold" aria-hidden /> : null}
        Today
      </button>
      <button
        type="button"
        aria-pressed={value === yesterday}
        onClick={() => {
          haptic();
          onChange(yesterday);
        }}
        className={pill(value === yesterday)}
      >
        {value === yesterday ? <Check size={12} weight="bold" aria-hidden /> : null}
        Yesterday
      </button>
      {/* The date input covers the chip, so a tap opens the system date picker on iPhone and Mac. */}
      <label className={`${pill(picked)} cursor-pointer`}>
        {picked ? <Check size={12} weight="bold" aria-hidden /> : <CalendarBlank size={16} weight="bold" className="text-ink-2" aria-hidden />}
        {picked ? fmtRelativeDay(value, today) : 'Pick'}
        <input
          ref={input}
          type="date"
          value={value}
          max={today}
          aria-label="Pick a date"
          onChange={(e) => e.target.value && onChange(e.target.value)}
          className="absolute inset-0 size-full cursor-pointer text-[16px] opacity-0"
        />
      </label>
    </>
  );
}
