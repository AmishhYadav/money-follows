// Where income went: a Sankey from what came in, through "Money in", to each category and what was
// left. What goes in equals what comes out, so a shortfall shows as "From savings".

import { useMemo, useState } from 'react';
import { moneyFlow, HUB } from '@core/reports.ts';
import { useMoneyText } from '@/ui/Amount';
import { ChartFrame, Sankey, tableFrom } from '@/ui/charts';
import { useReportBooks, useReportPeriod } from '../data';
import { PeriodBar, Thin, sharePct } from '../parts';

export function FlowReport() {
  const [offset, setOffset] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  const books = useReportBooks();
  const period = useReportPeriod(offset);
  const money = useMoneyText();
  const flow = useMemo(() => moneyFlow(books, period.start, period.end), [books, period]);
  const hasFlow = flow.links.length > 0;
  const node = active ? flow.nodes.find((n) => n.id === active) : undefined;

  return (
    <section className="hero p-5" aria-label="Money flow">
      <PeriodBar period={period} offset={offset} onChange={(n) => { setOffset(Math.min(0, n)); setActive(null); }} />
      {!hasFlow ? (
        <Thin>No money moved in this period.</Thin>
      ) : (
        <ChartFrame
          summary={flow.summary}
          table={tableFrom(
            'Money flow',
            [
              { label: 'From', value: (l: (typeof flow.links)[number]) => flow.nodes.find((n) => n.id === l.source)?.name ?? '' },
              { label: 'To', value: (l) => flow.nodes.find((n) => n.id === l.target)?.name ?? '' },
              { label: 'Amount', value: (l) => money(l.value) },
            ],
            flow.links,
            2,
          )}
          readout={
            node ? (
              <div>
                <p className="text-subhead text-ink-2">{node.name}</p>
                <p className="type-display text-title2">
                  {money(node.value)} <span className="text-callout font-normal text-ink-2">{sharePct(node.value / Math.max(1, flow.inflow))} of money in</span>
                </p>
              </div>
            ) : (
              <p className="text-subhead text-ink-2 text-pretty">{flow.summary}</p>
            )
          }
        >
          <Sankey
            nodes={flow.nodes.map((n) => ({ id: n.id, name: n.name, fill: n.color, column: n.column, value: n.value }))}
            links={flow.links}
            active={active}
            onActive={(id) => setActive(id === HUB ? null : id)}
            label="Money flow"
            valueText={(id) => {
              const n = flow.nodes.find((x) => x.id === id);
              return n ? `${n.name}, ${money(n.value)}` : '';
            }}
          />
        </ChartFrame>
      )}
    </section>
  );
}
