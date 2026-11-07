// A line with no axes, for a row or a card corner. It stretches to its box; the stroke keeps its
// width. Decorative unless given a label (then it is an image with that name).

import { fillCategory, fillColor, linear, paddedDomain, type Fill } from './geometry';

export function Sparkline({
  values,
  fill = 'tint',
  width = 72,
  height = 28,
  label,
  className = '',
}: {
  values: number[];
  fill?: Fill;
  width?: number;
  height?: number;
  label?: string;
  className?: string;
}) {
  if (values.length < 2) return null;
  const [lo, hi] = paddedDomain(values, 0.15);
  const x = linear(0, values.length - 1, 1.5, width - 1.5);
  const y = linear(lo, hi, height - 2, 2);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  return (
    <svg
      data-c={fillCategory(fill)}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`block shrink-0 overflow-visible ${className}`}
    >
      <path d={d} fill="none" stroke={fillColor(fill)} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="m-line" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.5} fill={fillColor(fill)} />
    </svg>
  );
}
