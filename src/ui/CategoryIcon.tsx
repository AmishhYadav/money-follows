// A category's (or account's) icon on a plate of its colour, iOS Settings style: a filled glyph
// on a solid rounded square, or on a soft tint for quieter places. The plate's corner radius
// scales with its size so it always reads as the same shape.

import type { ColorName } from '@core/types.ts';
import { Glyph } from './icons';

const SIZES = { xs: 22, sm: 30, md: 36, lg: 44, xl: 56 } as const;
export type PlateSize = keyof typeof SIZES;

export function CategoryIcon({
  icon,
  color,
  size = 'md',
  soft = false,
  round = false,
  emoji,
  className = '',
}: {
  icon: string | null | undefined;
  color: ColorName | null | undefined;
  size?: PlateSize;
  /** Soft tint plate with a coloured glyph instead of a solid plate with a white one. */
  soft?: boolean;
  /** A circle (people, goals) instead of the rounded square. */
  round?: boolean;
  /** Shown in place of the glyph (goals and people can pick an emoji). */
  emoji?: string | null;
  className?: string;
}) {
  const px = SIZES[size];
  return (
    <span
      data-c={color ?? 'gray'}
      aria-hidden
      className={`${soft || emoji ? 'cat-plate-soft' : 'cat-plate'} ${className}`}
      style={{ width: px, height: px, borderRadius: round ? 9999 : Math.round(px * 0.3) }}
    >
      {emoji ? (
        <span style={{ fontSize: Math.round(px * 0.52), lineHeight: 1 }}>{emoji}</span>
      ) : (
        <Glyph name={icon} size={Math.round(px * 0.56)} weight="fill" />
      )}
    </span>
  );
}
