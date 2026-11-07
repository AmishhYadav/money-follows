// Net worth: what you have minus what you owe, by account type, with the history so far. Nightly
// snapshots come from `net_worth_snapshots`; today's number is live. The chart is drawn by the
// Insights charts when they land; until then the numbers below are the whole story.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { fmtDateShort, fmtDayMonth } from '@core/format.ts';
import { ACCOUNT_PRESETS, ACCOUNT_TYPE_LABEL } from '@core/defaults.ts';
import { ACCOUNT_TYPES, type Account } from '@core/types.ts';
import { useAccounts, useBaseCurrency, useToday } from '@/data/hooks';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Section } from '@/ui/List';
import { Screen } from '@/ui/Screen';
import { NetWorthChart } from '@/ui/charts';
import { AccountBalance } from './AccountBalance';
import { PlateRow } from './PlateRow';
import { accountSubtitle, useNetWorthHistory, useNetWorthNow } from './hooks';

const PAGE = 12;

export function NetWorthScreen() {
  const now = useNetWorthNow();
  const { series, change } = useNetWorthHistory();
  const accounts = useAccounts();
  const base = useBaseCurrency();
  const today = useToday();
  const [shown, setShown] = useState(PAGE);

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const types = ACCOUNT_TYPES.filter((t) => now.byType[t] !== undefined);
  const counted = (list: Account[]) => list.filter((a) => now.byAccount.has(a.id));
  const have = counted(accounts).filter((a) => (now.byAccount.get(a.id) ?? 0) >= 0);
  const owe = counted(accounts).filter((a) => (now.byAccount.get(a.id) ?? 0) < 0);
  const history = useMemo(() => [...series].reverse(), [series]);
  const points = history.slice(0, shown);

  return (
    <Screen title="Net worth" large={false} back backTo="/accounts" width="wide" ambient>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-6">
        <div className="flex flex-col gap-5">
          <section className="hero p-5" aria-label="Net worth">
            <p className="text-subhead font-medium text-ink-2">Net worth today</p>
            <div className="mt-1">
              <Amount value={now.net} size="hero" roll kind="neutral" context="net worth" />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 border-t-[0.5px] border-hairline pt-3">
              <div>
                <p className="text-footnote text-ink-2">You have</p>
                <Amount value={now.assets} size="title" />
              </div>
              <div>
                <p className="text-footnote text-ink-2">You owe</p>
                <Amount value={now.liabilities} size="title" />
              </div>
            </div>
            <p className="mt-3 text-footnote text-ink-2">
              {change ? (
                <>
                  {change.change >= 0 ? 'Up ' : 'Down '}
                  <Amount value={Math.abs(change.change)} size="inherit" tone={false} /> since {fmtDayMonth(change.since)}
                </>
              ) : (
                'History builds up night by night.'
              )}
            </p>
          </section>

          <div className="card p-4">
            <NetWorthChart points={series} today={today} />
          </div>

          {types.length ? (
            <Section title="By type" footer="Archived accounts and accounts switched out of net worth are not counted.">
              {types.map((t) => {
                const preset = ACCOUNT_PRESETS.find((p) => p.type === t);
                const v = now.byType[t] ?? 0;
                const n = counted(accounts).filter((a) => a.type === t).length;
                return (
                  <PlateRow
                    key={t}
                    icon={preset?.icon ?? 'bank'}
                    color={preset?.color ?? 'gray'}
                    soft
                    title={ACCOUNT_TYPE_LABEL[t]}
                    subtitle={`${n} ${n === 1 ? 'account' : 'accounts'}`}
                    trailing={<AccountBalance account={{ type: t, currency: base }} balance={v} />}
                  />
                );
              })}
            </Section>
          ) : null}
          {now.unconverted.length ? (
            <p className="px-4 text-footnote text-ink-2">
              {now.unconverted.map((id) => byId.get(id)?.name).filter(Boolean).join(', ')} {now.unconverted.length === 1 ? 'is' : 'are'} in another currency with no rate yet, so left out.
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-5">
          {have.length ? (
            <Section title="What you have">
              {have.map((a) => (
                <AccountLine key={a.id} account={a} value={now.byAccount.get(a.id) ?? 0} currency={base} />
              ))}
            </Section>
          ) : null}
          {owe.length ? (
            <Section title="What you owe">
              {owe.map((a) => (
                <AccountLine key={a.id} account={a} value={now.byAccount.get(a.id) ?? 0} currency={base} />
              ))}
            </Section>
          ) : null}

          <section aria-label="History">
            <h2 className="eyebrow mb-2 px-4">History</h2>
            {history.length < 2 ? (
              <div className="card px-5 py-5 text-subhead text-ink-2">
                Net worth is saved once a night. In a few days this list shows how it moves. <Link to="/accounts" className="font-semibold text-tint">Back to accounts</Link>
              </div>
            ) : (
              <>
                <ul className="card-flat overflow-hidden">
                  {points.map((p, i) => {
                    const prev = history[i + 1];
                    const delta = prev ? p.net - prev.net : null;
                    return (
                      <li key={p.day} className="row flex min-h-[56px] items-center gap-3 px-4">
                        <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                          <span className="min-w-0 flex-1">
                            <span className="block text-body">{i === 0 ? 'Today' : fmtDateShort(p.day)}</span>
                            <span className="block text-footnote text-ink-2">
                              <Amount value={p.assets} size="inherit" tone={false} /> have · <Amount value={p.liabilities} size="inherit" tone={false} /> owed
                            </span>
                          </span>
                          <span className="shrink-0 text-right">
                            <Amount value={p.net} kind="neutral" />
                            {delta !== null && delta !== 0 ? (
                              <span className="block text-caption">
                                <Amount value={delta} size="inherit" kind={delta > 0 ? 'income' : 'neutral'} />
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {shown < history.length ? (
                  <Button variant="gray" block className="mt-3" onClick={() => setShown((n) => n + 24)}>
                    Show earlier
                  </Button>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>
    </Screen>
  );
}

function AccountLine({ account: a, value, currency }: { account: Account; value: number; currency: string }) {
  return (
    <PlateRow
      to={`/accounts/${a.id}`}
      icon={a.icon}
      color={a.color}
      title={a.name}
      subtitle={accountSubtitle(a)}
      trailing={<AccountBalance account={{ type: a.type, currency }} balance={value} />}
    />
  );
}
