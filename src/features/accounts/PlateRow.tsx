// A list row with a category-style plate: the shape accounts, categories and modes share.
// It sits inside a `Section` (a `card-flat`) and draws its own hairline like `Row` does.

import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { CaretRight } from '@phosphor-icons/react';
import type { ColorName } from '@core/types.ts';
import { CategoryIcon, type PlateSize } from '@/ui/CategoryIcon';

interface PlateRowProps {
  icon: string;
  color: ColorName;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  to?: string;
  onClick?: () => void;
  chevron?: boolean;
  size?: PlateSize;
  soft?: boolean;
  /** Archived or switched off: quieter. */
  dim?: boolean;
  /** Indent under a parent (subcategories). */
  inset?: boolean;
  /** Left of the plate (a reorder handle). */
  leading?: ReactNode;
  label?: string;
  /** A choice in a list: marks it chosen for assistive tech. */
  pressed?: boolean;
  className?: string;
}

export function PlateRow({ icon, color, title, subtitle, trailing, to, onClick, chevron, size = 'sm', soft, dim, inset, leading, label, pressed, className = '' }: PlateRowProps) {
  const interactive = Boolean(to || onClick);
  const showChevron = chevron ?? Boolean(to);
  const body = (
    <>
      <CategoryIcon icon={icon} color={color} size={size} soft={soft} className={dim ? 'opacity-55' : ''} />
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <span className="min-w-0 flex-1">
          <span className={`line-clamp-2 break-words text-body ${dim ? 'text-ink-2' : 'text-ink'}`}>{title}</span>
          {subtitle ? <span className="mt-0.5 block text-footnote text-ink-2">{subtitle}</span> : null}
        </span>
        {trailing ? <span className="shrink-0 text-right">{trailing}</span> : null}
        {showChevron ? <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden /> : null}
      </span>
    </>
  );
  const cls = `row flex min-h-[56px] w-full items-center gap-3 pr-4 text-left transition-colors duration-150 ${inset ? 'pl-12' : 'pl-4'} ${interactive ? 'hover:bg-press/60 active:bg-press' : ''} ${className}`;
  if (leading) {
    return (
      <div className="flex items-stretch">
        <div className="flex items-center pl-1">{leading}</div>
        <div className="min-w-0 flex-1">
          {to ? (
            <Link to={to} aria-label={label} className={`${cls} !pl-2`} onClick={() => (document.documentElement.dataset.nav = 'push')}>
              {body}
            </Link>
          ) : onClick ? (
            <button type="button" aria-label={label} aria-pressed={pressed} onClick={onClick} className={`${cls} !pl-2`}>
              {body}
            </button>
          ) : (
            <div className={`${cls} !pl-2`}>{body}</div>
          )}
        </div>
      </div>
    );
  }
  if (to)
    return (
      <Link to={to} aria-label={label} className={cls} onClick={() => (document.documentElement.dataset.nav = 'push')}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" aria-label={label} aria-pressed={pressed} onClick={onClick} className={cls}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}
