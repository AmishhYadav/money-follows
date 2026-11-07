// Who got the most. Payees are grouped by their cleaned name (so "Swiggy" and "SWIGGY 88123" are one),
// refunds net the payee, and spending with no payee named is counted apart rather than hidden.

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CaretRight } from '@phosphor-icons/react';
import { plural } from '@core/format.ts';
import { categoryInfo, topPayees } from '@core/reports.ts';
import { Whole } from '@/features/budgets/parts';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { ProgressBar } from '@/ui/Progress';
import { useReportBooks, useWindow } from '../data';
import { Thin, WINDOWS, WindowPicker, sharePct, type WindowId } from '../parts';

export function PayeesReport() {
  const [win, setWin] = useState<WindowId>('3');
  const books = useReportBooks();
  const w = useWindow(WINDOWS.find((x) => x.value === win)?.periods ?? 3);
  const t = useMemo(() => topPayees(books, w.from, w.to, 12), [books, w.from, w.to]);
  const peak = t.items[0]?.amount ?? 1;
  const name = WINDOWS.find((x) => x.value === win)?.name ?? '';

  return (
    <section className="hero p-5" aria-label="Top payees">
      <WindowPicker value={win} onChange={setWin} />
      {!t.items.length ? (
        <Thin>No payees named in {name}. Add a payee when you log an expense and the biggest ones show up here.</Thin>
      ) : (
        <>
          <p className="type-display text-title2 text-pretty">{t.summary}</p>
          <ol className="mt-5 flex flex-col gap-1">
            {t.items.map((p) => {
              const c = categoryInfo(books, p.categoryId);
              const q = `payee:"${p.name}"`;
              return (
                <li key={p.key} data-c={c.color}>
                  <Link to={`/activity?q=${encodeURIComponent(q)}`} className="pressable -mx-2 block rounded-[14px] px-2 py-2.5" aria-label={`${p.name}, ${plural(p.count, 'payment')}, ${sharePct(p.share)} of named payees`}>
                    <span className="flex items-center gap-3">
                      <CategoryIcon icon={c.icon} color={c.color} soft size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body">{p.name}</span>
                        <span className="block text-footnote text-ink-2">
                          {plural(p.count, 'payment')} · {sharePct(p.share)}
                        </span>
                      </span>
                      <Whole value={p.amount} kind="expense" />
                      <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
                    </span>
                    <ProgressBar className="mt-2" height={5} value={p.amount / peak} tone="category" label={p.name} />
                  </Link>
                </li>
              );
            })}
          </ol>
          {t.unnamed > 0 ? (
            <p className="mt-4 border-t-[0.5px] border-hairline pt-3 text-footnote text-ink-2">
              <Whole value={t.unnamed} size="inherit" tone={false} /> of the <Whole value={t.total} size="inherit" tone={false} /> spent had no payee.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
