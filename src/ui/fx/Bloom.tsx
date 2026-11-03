// Goal reached: a soft bloom of particles in the goal's colour radiates from the centre and fades,
// with a glow ring behind it. Calm, not confetti. Particles are spread on the golden angle so the
// burst looks even without randomness (stable between renders and in screenshots).
// Remount with a new `trigger` to play it again. Nothing renders under Reduce Motion.

import { memo, useMemo } from 'react';
import type { ColorName } from '@core/types.ts';
import { prefersReducedMotion } from '@/lib/platform';

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export const Bloom = memo(function Bloom({
  trigger,
  color,
  count = 16,
  radius = 96,
}: {
  trigger: number | string | null;
  color: ColorName;
  count?: number;
  /** How far the outermost particles travel, in px. */
  radius?: number;
}) {
  const parts = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const angle = i * GOLDEN * 2.4;
        const reach = radius * (0.55 + 0.45 * (((i * 7) % count) / count));
        return {
          x: `${Math.cos(angle) * reach}px`,
          y: `${Math.sin(angle) * reach}px`,
          s: `${6 + ((i * 5) % 7)}px`,
          delay: `${(i % 4) * 22}ms`,
          t: `${820 + ((i * 13) % 5) * 40}ms`,
        };
      }),
    [count, radius],
  );
  if (trigger == null || prefersReducedMotion()) return null;
  return (
    <span key={trigger} data-c={color} className="m-bloom" aria-hidden>
      <span className="m-halo" />
      {parts.map((p, i) => (
        <span key={i} style={{ ['--x' as string]: p.x, ['--y' as string]: p.y, ['--s' as string]: p.s, ['--delay' as string]: p.delay, ['--t' as string]: p.t }} />
      ))}
    </span>
  );
});
