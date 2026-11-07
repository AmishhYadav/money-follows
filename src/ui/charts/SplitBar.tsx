// One bar split into parts, for shares of a whole where a donut would be too much (payment modes).
// Parts take the tint at falling strength, so no new hues; the caller labels each part in a list.

import { fillColor, type Fill } from './geometry';

export interface SplitPart {
  id: string;
  share: number;
  fill: Fill;
}

export function SplitBar({ parts, height = 14 }: { parts: SplitPart[]; height?: number }) {
  return (
    <div aria-hidden className="overflow-hidden rounded-full bg-surface-2" style={{ height }}>
      <div className="m-fill flex h-full gap-[2px]">
        {parts.map((p) => (
          <span key={p.id} className="h-full first:rounded-l-full last:rounded-r-full" style={{ flex: `${Math.max(0.0001, p.share)} 1 0`, background: fillColor(p.fill) }} />
        ))}
      </div>
    </div>
  );
}
