import { fillCategory, fillColor, type Fill } from './geometry';

/** Colour dot and name, wrapping. For charts with too many marks to label directly. */
export function ChartLegend({ items }: { items: Array<{ id: string; name: string; fill: Fill }> }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
      {items.map((it) => (
        <li key={it.id} className="flex items-center gap-1.5 text-footnote text-ink-2" data-c={fillCategory(it.fill)}>
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: fillColor(it.fill) }} />
          {it.name}
        </li>
      ))}
    </ul>
  );
}
