// What each trip or group cost you: your share, what the group spent, where it went and day by day.
// A trip is looked at on its own terms, so expenses marked "leave out of budget" are counted here.

import { useMemo, useState } from 'react';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { fmtDateShort, fmtRange, plural } from '@core/format.ts';
import { groupReport, type CategorySpend } from '@core/reports.ts';
import { useTable } from '@/data/hooks';
import { Whole } from '@/features/budgets/parts';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { useMoneyText } from '@/ui/Amount';
import { Bars, ChartFrame, tableFrom } from '@/ui/charts';
import { useBooks, useReportBooks } from '../data';
import { Fact, Thin } from '../parts';
import { SpendDonut } from '../SpendDonut';

export function TripsReport() {
  const groups = useTable('groups');
  const books = useBooks();
  const [open, setOpen] = useState<string | null>(null);
  const list = useMemo(
    () =>
      Object.values(groups)
        .filter((g) => !g.deleted_at && !g.archived)
        .map((g) => ({ g, r: groupReport(books, g.id, g.name) }))
        .sort((a, b) => (b.r.to ?? b.g.ends_on ?? '') .localeCompare(a.r.to ?? a.g.ends_on ?? '')),
    [groups, books],
  );
  const chosen = open ? list.find((x) => x.g.id === open) : undefined;

  if (!list.length) return <Thin>No trips or groups yet. Make one under People and tag expenses to it.</Thin>;
  if (chosen) return <Trip item={chosen} onBack={() => setOpen(null)} />;

  return (
    <ul className="card-flat overflow-hidden" aria-label="Trips and groups">
      {list.map(({ g, r }) => (
        <li key={g.id} className="row">
          <button type="button" onClick={() => setOpen(g.id)} className="row flex min-h-[64px] w-full items-center gap-3 pr-4 pl-4 text-left transition-colors hover:bg-press/60 active:bg-press">
            <CategoryIcon icon="suitcase" emoji={g.emoji} color={g.color} size="md" round />
            <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body">{g.name}</span>
                <span className="block text-footnote text-ink-2">
                  {r.count ? `${r.from && r.to ? fmtRange(r.from, r.to) : ''} · ${plural(r.count, 'expense')}` : 'Nothing logged yet'}
                </span>
              </span>
              {r.count ? <Whole value={r.mine} kind="expense" /> : null}
              <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Trip({ item, onBack }: { item: { g: { name: string; emoji: string | null; color: import('@core/types.ts').ColorName }; r: ReturnType<typeof groupReport> }; onBack: () => void }) {
  const { g, r } = item;
  const books = useReportBooks();
  const money = useMoneyText();
  const [active, setActive] = useState<number | null>(null);
  const spend: CategorySpend = useMemo(
    () => ({ from: r.from ?? '', to: r.to ?? '', total: r.mine, slices: r.byCategory, credits: 0, positive: r.mine, count: r.count, parent: null, summary: r.summary }),
    [r],
  );
  const text = useMemo(() => groupReport(books, r.groupId, g.name), [books, r.groupId, g.name]);
  const idx = active !== null && active < r.byDay.length ? active : null;

  return (
    <section className="hero p-5" aria-label={g.name}>
      <button type="button" onClick={onBack} className="pressable -ml-2 mb-3 flex h-11 items-center gap-1 rounded-full pr-3 pl-1 text-callout font-medium text-tint">
        <CaretLeft size={18} weight="bold" aria-hidden />
        All trips
      </button>
      <div className="flex items-center gap-3">
        <CategoryIcon icon="suitcase" emoji={g.emoji} color={g.color} size="lg" round />
        <div className="min-w-0">
          <h2 className="type-display truncate text-title2">{g.name}</h2>
          {r.from && r.to ? <p className="text-footnote text-ink-2">{fmtRange(r.from, r.to)} · {plural(r.days, 'day')}</p> : null}
        </div>
      </div>
      {!r.count ? (
        <div className="mt-4">
          <Thin>Nothing logged to this trip yet.</Thin>
        </div>
      ) : (
        <>
          <p className="mt-4 text-subhead text-ink-2">Your share</p>
          <Whole value={r.mine} size="hero" kind="neutral" context={`your share of ${g.name}`} />
          <div className="mt-4 grid grid-cols-2 gap-4 border-t-[0.5px] border-hairline pt-4">
            <Fact label="The group spent">
              <Whole value={r.group} />
            </Fact>
            <Fact label="A day, your share">
              <Whole value={r.perDay} />
            </Fact>
          </div>
          <div className="mt-6">
            <SpendDonut spend={spend} totalLabel="Your share" emptyText="" />
          </div>
          {r.byDay.length > 1 ? (
            <div className="mt-6">
              <h3 className="mb-2 text-subhead font-semibold text-ink-2">Day by day</h3>
              <ChartFrame
                summary={text.summary}
                table={tableFrom('Your share by day', [{ label: 'Day', value: (d: (typeof r.byDay)[number]) => fmtDateShort(d.date) }, { label: 'Spent', value: (d) => money(d.amount) }], r.byDay)}
                readout={idx !== null ? <div><p className="text-subhead text-ink-2">{fmtDateShort(r.byDay[idx].date)}</p><Whole value={r.byDay[idx].amount} size="large" kind="neutral" /></div> : undefined}
              >
                <Bars
                  series={[{ id: 'd', fill: g.color }]}
                  slots={r.byDay.map((d) => ({ key: d.date, label: String(Number(d.date.slice(8))), values: [Math.max(0, d.amount)] }))}
                  active={idx}
                  onActive={setActive}
                  label="Your share by day"
                  valueText={(i) => `${fmtDateShort(r.byDay[i].date)}, ${money(r.byDay[i].amount)}`}
                  labelWidth={22}
                  height={150}
                />
              </ChartFrame>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
