// One group or trip: what was spent together, everyone's balance, the fewest payments that settle
// it, the trip report by category, and the expenses. Settle-ups recorded here keep every balance
// in step (the owner's person balances too, when the owner is one side of a payment).

import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { PaperPlaneTilt, PencilSimple, Plus } from '@phosphor-icons/react';
import { fmtDateLong, fmtRange, fmtRelativeDay, plural } from '@core/format.ts';
import { GROUP_ME } from '@core/simplify.ts';
import type { Group } from '@core/types.ts';
import { useAccounts, useCategoryMap, useLedger, useToday } from '@/data/hooks';
import { Amount } from '@/ui/Amount';
import { Button, IconButton } from '@/ui/Button';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Section } from '@/ui/List';
import { ProgressBar } from '@/ui/Progress';
import { Screen } from '@/ui/Screen';
import { DrawCheck } from '@/ui/Motion';
import { TransactionRow } from '../activity/TransactionRow';
import { openQuickAdd } from '../quickadd/store';
import { PersonAvatar } from '../people/PersonAvatar';
import { BalanceAmount, EmptyCard } from '../people/parts';
import { usePersonMap } from '../people/data';
import { ShareSheet } from '../share/ShareSheet';
import { GroupPlate } from './GroupRow';
import { GroupSheet } from './GroupSheet';
import { SettlePlan } from './SettlePlan';
import { myNetIn, useGroupSummary, useGroups, useMemberMap } from './data';

export function GroupScreen() {
  const { id = '' } = useParams();
  const groups = useGroups({ archived: true });
  const group = groups.find((g) => g.id === id);
  if (!group) {
    return (
      <Screen title="Group" large={false} back="People" backTo="/people">
        <EmptyCard title="Not found">This group is not here any more. It may have been deleted.</EmptyCard>
      </Screen>
    );
  }
  return <GroupDetail key={group.id} group={group} />;
}

function GroupDetail({ group }: { group: Group }) {
  const summary = useGroupSummary(group.id);
  const members = useMemberMap().get(group.id) ?? [];
  const people = usePersonMap();
  const cats = useCategoryMap();
  const accounts = useAccounts({ archived: true });
  const today = useToday();
  const { dateOf } = useLedger();
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);

  const net = myNetIn(summary);
  const names = (pid: string) => (pid === GROUP_ME ? 'You' : (people.get(pid)?.name ?? 'Someone'));
  const everyone = useMemo(() => [GROUP_ME, ...members.filter((m) => people.has(m))], [members, people]);
  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const when = group.starts_on && group.ends_on ? fmtRange(group.starts_on, group.ends_on) : group.starts_on ? `From ${fmtDateLong(group.starts_on)}` : null;
  const state = net === 0 ? (summary.settled ? 'Everyone is settled' : 'You are square') : net > 0 ? 'You are owed' : 'You owe';

  return (
    <Screen
      title={group.name}
      large={false}
      width="wide"
      back="People"
      backTo="/people"
      trailing={
        <>
          <IconButton label={`Share ${group.name}`} onClick={() => setSharing(true)}>
            <PaperPlaneTilt size={21} />
          </IconButton>
          <IconButton label={`Edit ${group.name}`} onClick={() => setEditing(true)}>
            <PencilSimple size={21} />
          </IconButton>
        </>
      }
    >
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start lg:gap-x-8">
        <div className="flex flex-col gap-4 lg:sticky lg:top-[calc(var(--nav-h)+16px)]">
          <section className="hero p-5" aria-label={group.name}>
            <div className="flex items-center gap-3">
              <GroupPlate group={group} size={56} />
              <div className="min-w-0">
                <h1 className="type-display truncate text-title2">{group.name}</h1>
                <p className="truncate text-footnote text-ink-2">{[when, plural(members.length + 1, 'person', 'people')].filter(Boolean).join(' · ')}</p>
              </div>
            </div>
            <div className="mt-5">
              <p className="text-subhead font-medium text-ink-2">Spent together</p>
              <Amount value={summary.spent} size="hero" kind="neutral" roll context="spent together" />
              {summary.txns.length ? (
                <p className="mt-1 text-subhead text-ink-2">
                  Your share <Amount value={summary.mine} size="inherit" kind="neutral" tone={false} className="font-medium text-ink" />
                </p>
              ) : null}
            </div>
            {summary.txns.length ? (
              <div className="mt-4 flex items-center justify-between gap-3 border-t-[0.5px] border-hairline pt-4">
                <span className="flex items-center gap-2 text-subhead font-medium">
                  {summary.settled ? <DrawCheck className="size-4 text-good" /> : null}
                  {state}
                </span>
                {net !== 0 ? <BalanceAmount balance={net} size="title" roll /> : null}
              </div>
            ) : null}
            <Button size="lg" block className="mt-5" icon={<Plus size={19} weight="bold" aria-hidden />} onClick={() => openQuickAdd({ kind: 'expense', group_id: group.id })}>
              Add expense
            </Button>
          </section>
          {group.note ? <p className="px-2 text-subhead text-ink-2">{group.note}</p> : null}
        </div>

        <div>
          {summary.txns.length === 0 ? (
            <EmptyCard title="No expenses yet">Add what you spend together. Pick who paid and who shares it, and the balances work themselves out.</EmptyCard>
          ) : (
            <>
              <section className="section-gap first:mt-0" aria-label="Settle up">
                <h3 className="eyebrow mb-2 px-4">Settle up</h3>
                {summary.settled ? (
                  <div className="card-flat flex items-center gap-3 px-4 py-4">
                    <span className="grid size-9 place-items-center rounded-full bg-good-soft text-good" aria-hidden>
                      <DrawCheck className="size-5" />
                    </span>
                    <p className="text-body">Everyone is square. Nothing to pay.</p>
                  </div>
                ) : (
                  <SettlePlan groupId={group.id} plan={summary.plan} people={people} />
                )}
              </section>

              <Section title="Everyone">
                {everyone.map((pid) => {
                  const v = summary.nets.get(pid) ?? 0;
                  return (
                    <div key={pid} className="row flex min-h-[56px] items-center gap-3 px-4">
                      <PersonAvatar person={pid === GROUP_ME ? null : (people.get(pid) ?? null)} size={34} />
                      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                        <span className="min-w-0 flex-1 truncate text-body">{names(pid)}</span>
                        <span className="shrink-0 text-right">
                          {v === 0 ? (
                            <span className="text-subhead text-ink-2">Settled</span>
                          ) : (
                            <>
                              <BalanceAmount balance={v} size="body" />
                              <span className="block text-footnote text-ink-2">{v > 0 ? 'gets back' : 'owes'}</span>
                            </>
                          )}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </Section>

              {summary.byCategory.length ? (
                <Section title="Where it went" footer={`By category, all of it together. ${plural(summary.txns.length, 'expense')}.`}>
                  {summary.byCategory.map(({ category_id, amount }) => {
                    const c = category_id ? cats.get(category_id) : undefined;
                    return (
                      <div key={category_id ?? 'none'} data-c={c?.color ?? 'gray'} className="row flex min-h-[60px] items-center gap-3 px-4 py-2">
                        <CategoryIcon icon={c?.icon} color={c?.color} size="sm" />
                        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="truncate text-body">{c?.name ?? 'Uncategorised'}</span>
                            <span className="flex shrink-0 items-baseline gap-2">
                              <Amount value={amount} kind="neutral" size="body" />
                              <span className="num w-9 text-right text-footnote text-ink-2">{Math.round((amount / summary.spent) * 100)}%</span>
                            </span>
                          </span>
                          <ProgressBar value={summary.spent ? amount / summary.spent : 0} tone="category" height={5} label={`${c?.name ?? 'Uncategorised'} share of the trip`} />
                        </span>
                      </div>
                    );
                  })}
                </Section>
              ) : null}

              <Section title="Expenses">
                <ul>
                  {summary.txns.map((t) => (
                    <li key={t.id} className="px-1">
                      <TransactionRow
                        txn={t}
                        category={t.category_id ? cats.get(t.category_id) : undefined}
                        account={t.account_id ? accountMap.get(t.account_id) : undefined}
                        meta={`${fmtRelativeDay(dateOf.get(t.id) ?? today, today)} · ${t.paid_by_person_id ? `${people.get(t.paid_by_person_id)?.name ?? 'Someone'} paid` : 'You paid'}`}
                      />
                    </li>
                  ))}
                </ul>
              </Section>
            </>
          )}
        </div>
      </div>
      <GroupSheet open={editing} onClose={() => setEditing(false)} group={group} />
      <ShareSheet open={sharing} onClose={() => setSharing(false)} subject={{ kind: 'group', group }} />
    </Screen>
  );
}
