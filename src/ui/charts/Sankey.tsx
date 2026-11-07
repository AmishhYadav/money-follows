// Money flow: income on the left, "Money in" in the middle, where it went on the right. Layout is
// d3-sankey; the nodes and links are hand-built SVG and the labels are HTML over it, so they follow
// Dynamic Type and truncate with CSS instead of guessing at text width. Links draw in once. Tap a
// destination (or step through them with the arrow keys) to light its path.

import { useMemo, useRef, type PointerEvent } from 'react';
import { sankey as d3sankey, sankeyLinkHorizontal, type SankeyGraph } from 'd3-sankey';
import { useMoneyText } from '@/ui/Amount';
import { haptic } from '@/lib/haptics';
import { fillCategory, fillColor, type Fill } from './geometry';
import { Scrub } from './Scrub';
import { useBox } from './useBox';

export interface FlowNodeDatum {
  id: string;
  name: string;
  fill: Fill;
  /** 0 sources, 1 the middle, 2 destinations. */
  column: 0 | 1 | 2;
  value: number;
}
export interface FlowLinkDatum {
  source: string;
  target: string;
  value: number;
}

type N = FlowNodeDatum & { x0?: number; x1?: number; y0?: number; y1?: number; index?: number };
type L = { source: N | string; target: N | string; value: number; width?: number };

const NODE_W = 10;

export function Sankey({
  nodes,
  links,
  active,
  onActive,
  label,
  valueText,
}: {
  nodes: FlowNodeDatum[];
  links: FlowLinkDatum[];
  /** The id of the picked destination or source. */
  active: string | null;
  onActive: (id: string | null) => void;
  label: string;
  valueText: (id: string) => string;
}) {
  const [ref, { width, em }] = useBox<HTMLDivElement>();
  const money = useMoneyText();
  const lineH = Math.round(em * 0.706 * 1.33);
  const rows = Math.max(nodes.filter((n) => n.column === 0).length, nodes.filter((n) => n.column === 2).length, 1);
  const pad = lineH + 8;
  const top = lineH + 8;
  const height = Math.max(230, top + rows * (lineH + pad) + 6);
  const labelL = Math.round(Math.min(120, width * 0.31));
  const labelR = Math.round(Math.min(132, width * 0.35));

  const graph = useMemo(() => {
    if (width <= 0 || !nodes.length || !links.length) return null;
    const layout = d3sankey<N, L>()
      .nodeId((n) => n.id)
      .nodeAlign((n) => n.column)
      .nodeSort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .nodeWidth(NODE_W)
      .nodePadding(pad)
      .extent([
        [labelL, top],
        [width - labelR, height - 4],
      ]);
    const g: SankeyGraph<N, L> = { nodes: nodes.map((n) => ({ ...n })), links: links.map((l) => ({ ...l })) };
    return layout(g);
  }, [nodes, links, width, height, pad, top, labelL, labelR]);

  const ids = useMemo(() => nodes.filter((n) => n.column !== 1).map((n) => n.id), [nodes]);
  const activeIndex = active ? ids.indexOf(active) : -1;
  const down = useRef<{ before: string | null; moved: boolean } | null>(null);

  const idAt = (e: PointerEvent<HTMLDivElement>): string | null => {
    if (!graph) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const col: 0 | 2 | null = x < labelL + NODE_W * 3 ? 0 : x > width - labelR - NODE_W * 3 ? 2 : null;
    if (col === null) return null;
    let best: N | null = null;
    let bestD = Infinity;
    for (const n of graph.nodes) {
      if (n.column !== col || n.y0 === undefined || n.y1 === undefined) continue;
      const d = Math.abs((n.y0 + n.y1) / 2 - y);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best && bestD <= (pad + lineH) / 2 + 6 ? best.id : null;
  };
  const pick = (id: string | null) => {
    if (id !== null && id !== active) {
      haptic('tick');
      onActive(id);
    }
  };

  const hub = graph?.nodes.find((n) => n.column === 1);
  return (
    <div
      ref={ref}
      className="relative touch-pan-y select-none"
      style={{ height }}
      onPointerDown={(e) => {
        down.current = { before: active, moved: false };
        if (e.pointerType !== 'mouse') e.currentTarget.setPointerCapture(e.pointerId);
        pick(idAt(e));
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse' && !down.current) return;
        if (down.current) down.current.moved = true;
        pick(idAt(e));
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (d && !d.moved && e.pointerType !== 'mouse' && d.before !== null && d.before === idAt(e)) onActive(null);
      }}
      onPointerCancel={() => {
        down.current = null;
        onActive(null);
      }}
      onPointerLeave={(e) => e.pointerType === 'mouse' && onActive(null)}
    >
      {graph ? (
        <>
          <svg width={width} height={height} className="block overflow-visible" aria-hidden>
            <g fill="none">
              {(graph.links as unknown as Array<L & { source: N; target: N }>).map((l, i) => {
                const end = l.source.column === 1 ? l.target : l.source;
                const lit = active === null || active === end.id;
                return (
                  <path
                    key={`${l.source.id}>${l.target.id}`}
                    data-c={fillCategory(end.fill)}
                    d={sankeyLinkHorizontal<N, L>()(l as never) ?? ''}
                    stroke={fillColor(end.fill)}
                    strokeWidth={Math.max(1, l.width ?? 1)}
                    strokeOpacity={lit ? 0.34 : 0.12}
                    pathLength={1}
                    className="m-line"
                    style={{ transition: 'stroke-opacity 180ms var(--ease-out)', animationDelay: `${i * 30}ms` }}
                  />
                );
              })}
            </g>
            {graph.nodes.map((n) => {
              if (
                n.x0 === undefined ||
                n.x1 === undefined ||
                n.y0 === undefined ||
                n.y1 === undefined ||
                Number.isNaN(n.x0) ||
                Number.isNaN(n.y0)
              ) return null;
              const lit = active === null || active === n.id || n.column === 1;
              return (
                <rect
                  key={n.id}
                  data-c={fillCategory(n.fill)}
                  x={n.x0}
                  y={n.y0}
                  width={n.x1 - n.x0}
                  height={Math.max(2, n.y1 - n.y0)}
                  rx={3}
                  fill={n.column === 1 ? 'var(--color-ink-3)' : fillColor(n.fill)}
                  className="fade-in [@media(prefers-contrast:more)]:stroke-ink"
                  style={{ opacity: lit ? 1 : 0.4, transition: 'opacity 180ms var(--ease-out)' }}
                />
              );
            })}
          </svg>
          {graph.nodes.map((n) => {
            if (n.y0 === undefined || n.y1 === undefined || n.x0 === undefined || n.x1 === undefined || n.column === 1) return null;
            const mid = (n.y0 + n.y1) / 2;
            const left = n.column === 0;
            const lit = active === null || active === n.id;
            return (
              <div
                key={n.id}
                aria-hidden
                className={`pointer-events-none absolute flex items-baseline gap-1.5 text-caption ${left ? 'justify-end text-right' : 'text-left'}`}
                style={{
                  top: mid - lineH / 2,
                  height: lineH,
                  lineHeight: `${lineH}px`,
                  ...(left ? { right: width - n.x0 + 6, width: labelL - 6 } : { left: n.x1 + 6, width: labelR - 6 }),
                  opacity: lit ? 1 : 0.5,
                  transition: 'opacity 180ms var(--ease-out)',
                }}
              >
                <span className={`min-w-0 truncate ${active === n.id ? 'font-semibold text-ink' : 'text-ink'}`}>{n.name}</span>
                <span className="num shrink-0 text-ink-2">{money(n.value, { compact: true })}</span>
              </div>
            );
          })}
          {hub &&
          hub.x0 !== undefined &&
          hub.x1 !== undefined &&
          !Number.isNaN(hub.x0) &&
          !Number.isNaN(hub.x1) ? (
            <div aria-hidden className="pointer-events-none absolute -translate-x-1/2 text-center text-caption whitespace-nowrap text-ink-2" style={{ left: (hub.x0 + hub.x1) / 2, top: 0 }}>
              Money in
            </div>
          ) : null}
          <Scrub
            passive
            label={label}
            count={ids.length}
            value={activeIndex >= 0 ? activeIndex : null}
            onChange={(i) => onActive(i === null ? null : (ids[i] ?? null))}
            locate={() => 0}
            valueText={(i) => valueText(ids[i] ?? '')}
            startAt="first"
          />
        </>
      ) : null}
    </div>
  );
}
