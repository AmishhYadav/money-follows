// UPI, cash, card and the rest: one split bar for the whole, a row for each. Parts use the brand tint
// at falling strength; the rows name them, so nothing depends on telling two tints apart.

import { useMemo, useState } from 'react';
import { plural } from '@core/format.ts';
import { byMode } from '@core/reports.ts';
import { Whole } from '@/features/budgets/parts';
import { useMoneyText } from '@/ui/Amount';
import { ChartFrame, SplitBar, TINT_STEPS, fillColor, tableFrom } from '@/ui/charts';
import { useReportBooks, useWindow } from '../data';
import { Thin, WINDOWS, WindowPicker, sharePct, type WindowId } from '../parts';

export function ModesReport() {
  const [win, setWin] = useState<WindowId>('3');
  const books = useReportBooks();
  const money = useMoneyText();
  const w = useWindow(WINDOWS.find((x) => x.value === win)?.periods ?? 3);
  const m = useMemo(() => byMode(books, w.from, w.to), [books, w.from, w.to]);
  const fill = (i: number) => TINT_STEPS[Math.min(i, TINT_STEPS.length - 1)];

  return (
    <section className="hero p-5" aria-label="Payment modes">
      <WindowPicker value={win} onChange={setWin} />
      {!m.items.length ? (
        <Thin>Nothing spent in {WINDOWS.find((x) => x.value === win)?.name}.</Thin>
      ) : (
        <ChartFrame
          summary={m.summary}
          table={tableFrom(
            'Spending by payment mode',
            [
              { label: 'Mode', value: (x: (typeof m.items)[number]) => x.name },
              { label: 'Spent', value: (x) => money(x.amount) },
              { label: 'Share', value: (x) => sharePct(x.share) },
            ],
            m.items,
          )}
        >
          <p className="type-display text-title2 text-pretty">{m.summary}</p>
          <div className="mt-5">
            <SplitBar parts={m.items.map((x, i) => ({ id: x.id ?? 'none', share: x.share, fill: fill(i) }))} />
          </div>
          <ul className="mt-5">
            {m.items.map((x, i) => (
              <li key={x.id ?? 'none'} className="row flex min-h-[56px] items-center gap-3">
                <span aria-hidden className="size-3 shrink-0 rounded-[4px]" style={{ background: fillColor(fill(i)) }} />
                <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body">{x.name}</span>
                    <span className="block text-footnote text-ink-2">
                      {sharePct(x.share)} · {plural(x.count, 'payment')}
                    </span>
                  </span>
                  <Whole value={x.amount} kind="expense" />
                </span>
              </li>
            ))}
          </ul>
        </ChartFrame>
      )}
    </section>
  );
}
