// The shell every chart sits in: a readout line above (the total, or the point being scrubbed), the
// plot with its screen-reader summary, and a "Show as table" switch that swaps the plot for the same
// numbers as a real table. The chart itself is drawn by the caller and passed as children.

import { useId, useState, type ReactNode } from 'react';
import { ChartTable } from './ChartTable';
import { hasRows, type TableModel } from './table';

export function ChartFrame({
  summary,
  table,
  readout,
  children,
  className = '',
}: {
  /** What the chart says in a sentence; the plot's accessible name. */
  summary: string;
  table: TableModel;
  /** Above the plot: the default figure, or the scrubbed point. */
  readout?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const id = useId();
  return (
    <figure className={`m-0 ${className}`}>
      {readout ? <div className="mb-3 min-h-[3.4rem]">{readout}</div> : null}
      <div id={id} role="group" aria-label={summary} className={asTable ? 'hidden' : ''}>
        {children}
      </div>
      {asTable ? <ChartTable table={table} /> : null}
      {hasRows(table) ? (
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            aria-pressed={asTable}
            aria-controls={id}
            onClick={() => setAsTable((v) => !v)}
            className="pressable relative -mr-2 h-9 rounded-full px-3 text-footnote font-medium text-tint before:absolute before:inset-x-0 before:-inset-y-1"
          >
            {asTable ? 'Show chart' : 'Show as table'}
          </button>
        </div>
      ) : null}
    </figure>
  );
}
