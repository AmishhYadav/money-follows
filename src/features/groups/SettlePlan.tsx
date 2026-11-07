// The fewest payments that settle a group. Each row says who pays whom; tapping "Mark paid" records
// that payment against the group (a settle-up between those two people), and the row leaves. When
// the owner is one side of it, it opens the settle-up form so the account and UPI are handled.

import { useState } from 'react';
import { Check } from '@phosphor-icons/react';
import { spokenAmountText } from '@/features/settings/privacy';
import type { Transfer } from '@core/simplify.ts';
import type { Person } from '@core/types.ts';
import { useBaseCurrency, useTimeZone, useToday } from '@/data/hooks';
import { remove } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { CollapseBox, DrawCheck } from '@/ui/Motion';
import { ActionSheet } from '@/ui/Sheet';
import { toast } from '@/ui/Toast';
import { PersonAvatar } from '../people/PersonAvatar';
import { SettleSheet } from '../people/SettleSheet';
import { recordSettlement } from '../people/data';
import { firstName } from '../people/parts';
import { GROUP_ME } from './data';

const keyOf = (t: Transfer) => `${t.from}>${t.to}:${t.amount}`;

export function SettlePlan({ groupId, plan, people }: { groupId: string; plan: Transfer[]; people: Map<string, Person> }) {
  const money = useMoneyText();
  const currency = useBaseCurrency();
  const hideAmounts = usePrefs((s) => s.hideAmounts);
  const tz = useTimeZone();
  const today = useToday();
  const [sheet, setSheet] = useState<Transfer | null>(null);
  const [confirm, setConfirm] = useState<Transfer | null>(null);
  // Rows that were just paid stay for the length of their exit, then the plan has already dropped them.
  const [leaving, setLeaving] = useState<Transfer[]>([]);

  const nameOf = (id: string) => (id === GROUP_ME ? 'You' : (people.get(id)?.name ?? 'Someone'));
  const personOf = (id: string) => (id === GROUP_ME ? null : (people.get(id) ?? null));

  const current = new Set(plan.map(keyOf));
  const rows = [...plan.map((t) => ({ t, out: false })), ...leaving.filter((t) => !current.has(keyOf(t))).map((t) => ({ t, out: true }))];

  const markPaid = (t: Transfer) => {
    setLeaving((l) => [...l, t]);
    window.setTimeout(() => setLeaving((l) => l.filter((x) => keyOf(x) !== keyOf(t))), 900);
  };

  const recordOthers = (t: Transfer) => {
    const row = recordSettlement({ kind: 'settle', from: t.from, to: t.to, amount: t.amount, currency, account_id: null, mode_id: null, group_id: groupId, date: today, note: null, today, timeZone: tz });
    markPaid(t);
    haptic('success');
    toast(`${nameOf(t.from)} paid ${nameOf(t.to)} ${money(t.amount)}`, { action: { label: 'Undo', run: () => remove('settlements', row.id) } });
  };

  const open = (t: Transfer) => {
    haptic();
    // The owner is on one side: use the full settle-up form. Two other people: just record it.
    if (t.from === GROUP_ME || t.to === GROUP_ME) setSheet(t);
    else setConfirm(t);
  };

  const other = sheet ? (sheet.from === GROUP_ME ? sheet.to : sheet.from) : null;

  return (
    <>
      <ul className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden" aria-label="Payments to settle up">
        {rows.map(({ t, out }) => (
          <li key={keyOf(t)}>
            <CollapseBox phase={out ? 'out' : 'open'}>
              <div className="flex min-h-[64px] items-center gap-3 px-4 py-2.5" aria-label={`${nameOf(t.from)} ${t.from === GROUP_ME ? 'pay' : 'pays'} ${t.to === GROUP_ME ? 'you' : nameOf(t.to)} ${spokenAmountText(t.amount, currency, hideAmounts)}`}>
                <span className="relative flex shrink-0 items-center" aria-hidden>
                  <PersonAvatar person={personOf(t.from)} size={34} />
                  {out ? (
                    <span className="m-pop-in absolute -right-1 -bottom-1 grid size-[18px] place-items-center rounded-full bg-good-fill text-white shadow-[0_0_0_2px_var(--color-surface)]">
                      <DrawCheck className="size-3" strokeWidth={3.2} />
                    </span>
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">
                    <span className="font-medium">{nameOf(t.from)}</span> {t.from === GROUP_ME ? 'pay' : 'pays'} <span className="font-medium">{t.to === GROUP_ME ? 'you' : nameOf(t.to)}</span>
                  </span>
                  <Amount value={t.amount} kind="neutral" size="body" className="text-ink-2" />
                </span>
                {out ? (
                  <span className="flex items-center gap-1 text-subhead font-medium text-good">
                    <Check size={15} weight="bold" aria-hidden /> Paid
                  </span>
                ) : (
                  <Button variant="tinted" size="sm" onClick={() => open(t)}>
                    Mark paid
                  </Button>
                )}
              </div>
            </CollapseBox>
          </li>
        ))}
      </ul>

      <SettleSheet
        open={!!sheet}
        onClose={() => setSheet(null)}
        person={other ? (people.get(other) ?? null) : null}
        start={{ direction: sheet?.to === GROUP_ME ? 'in' : 'out', amount: sheet?.amount ?? 0 }}
        groupId={groupId}
        onSettled={() => sheet && markPaid(sheet)}
      />
      <ActionSheet
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm ? `Did ${firstName(nameOf(confirm.from))} pay ${firstName(nameOf(confirm.to))} ${money(confirm.amount)}?` : undefined}
        message="This only changes the trip's balances. Your accounts do not move."
        actions={[{ label: 'Yes, record it', onSelect: () => confirm && recordOthers(confirm) }]}
      />
    </>
  );
}
