import type { TableModel } from './table';

/** The numbers behind a chart as a plain table. Tabular figures, no horizontal scroll. */
export function ChartTable({ table }: { table: TableModel }) {
  const from = table.numericFrom ?? 1;
  return (
    <table className="fade-in w-full border-collapse text-subhead">
      <caption className="sr-only">{table.caption}</caption>
      <thead>
        <tr>
          {table.head.map((h, i) => (
            <th key={h + i} scope="col" className={`border-b-[0.5px] border-hairline pb-2 text-footnote font-medium text-ink-2 ${i >= from ? 'pl-3 text-right' : 'text-left'}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, r) => (
          <tr key={r}>
            {row.map((cell, i) =>
              i === 0 ? (
                <th key={i} scope="row" className="border-b-[0.5px] border-hairline py-2 text-left font-normal text-ink">
                  {cell}
                </th>
              ) : (
                <td key={i} className={`num border-b-[0.5px] border-hairline py-2 ${i >= from ? 'pl-3 text-right' : 'pl-3 text-left'} text-ink`}>
                  {cell}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
