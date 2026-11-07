// Choose an account. A sheet for most callers (`AccountPicker`) and the bare list (`AccountList`)
// for a caller that already has a sheet open. Archived accounts are hidden, except the one that is
// currently chosen, so it can still be seen and changed.

import { useMemo } from 'react';
import { Check } from '@phosphor-icons/react';
import type { Account } from '@core/types.ts';
import { useAccounts, useLedger } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { PlateRow } from './PlateRow';
import { AccountBalance } from './AccountBalance';
import { accountSubtitle } from './hooks';

interface ListProps {
  value: string | null;
  onChange: (id: string | null) => void;
  /** Accounts to leave out (the other side of a transfer). */
  exclude?: string[];
  /** Keep only accounts this returns true for. */
  filter?: (a: Account) => boolean;
  /** Adds a first row that picks nothing, e.g. "No account". */
  noneLabel?: string;
  showBalances?: boolean;
}

export function AccountList({ value, onChange, exclude, filter, noneLabel, showBalances = true }: ListProps) {
  const all = useAccounts({ archived: true });
  const { balances } = useLedger();
  const options = useMemo(
    () => all.filter((a) => (!a.archived || a.id === value) && !exclude?.includes(a.id) && (!filter || filter(a))),
    [all, value, exclude, filter],
  );
  return (
    <div className="card-flat overflow-hidden" role="group" aria-label="Accounts">
      {noneLabel ? (
        <PlateRow
          icon="dots-three-circle"
          color="gray"
          title={noneLabel}
          pressed={value === null}
          onClick={() => {
            haptic();
            onChange(null);
          }}
          trailing={value === null ? <Check size={18} weight="bold" className="text-tint" aria-hidden /> : null}
        />
      ) : null}
      {options.map((a) => (
        <PlateRow
          key={a.id}
          icon={a.icon}
          color={a.color}
          title={a.name}
          dim={a.archived}
          pressed={a.id === value}
          subtitle={a.archived ? 'Archived' : accountSubtitle(a)}
          onClick={() => {
            haptic();
            onChange(a.id);
          }}
          trailing={
            <span className="flex items-center gap-3">
              {showBalances ? <AccountBalance account={a} balance={balances.get(a.id) ?? 0} size="inherit" /> : null}
              {a.id === value ? <Check size={18} weight="bold" className="text-tint" aria-hidden /> : <span className="size-[18px]" aria-hidden />}
            </span>
          }
        />
      ))}
      {options.length === 0 && !noneLabel ? <p className="px-4 py-4 text-subhead text-ink-2">No accounts yet.</p> : null}
    </div>
  );
}

interface PickerProps extends ListProps {
  open: boolean;
  onClose: () => void;
  title?: string;
}

/** Pick one account; closes on choosing. */
export function AccountPicker({ open, onClose, title = 'Account', ...list }: PickerProps) {
  return (
    <Sheet open={open} onClose={onClose} title={title} trailing={<SheetButton onClick={onClose}>Done</SheetButton>}>
      <div className="px-4 pb-2">
        <AccountList
          {...list}
          onChange={(id) => {
            list.onChange(id);
            onClose();
          }}
        />
      </div>
    </Sheet>
  );
}
