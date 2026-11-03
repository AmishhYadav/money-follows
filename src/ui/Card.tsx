// Content cards: solid surfaces (never glass) so numbers stay crisp. A card that opens something
// is a link or button with the press scale; the hero variant is the one big card on a screen.

import type { ReactNode } from 'react';
import { Link } from 'react-router';

interface CardProps {
  children: ReactNode;
  /** Opens a screen. */
  to?: string;
  onClick?: () => void;
  hero?: boolean;
  /** Inner padding; 'none' for cards that hold full-width rows. */
  pad?: 'none' | 'sm' | 'md' | 'lg';
  className?: string;
  label?: string;
}

const PAD = { none: '', sm: 'p-3', md: 'p-4', lg: 'p-5' };

export function Card({ children, to, onClick, hero = false, pad = 'md', className = '', label }: CardProps) {
  const cls = `${hero ? 'hero' : 'card'} block ${PAD[pad]} ${className}`;
  if (to) {
    return (
      <Link to={to} aria-label={label} className={`${cls} pressable text-left`}>
        {children}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={label} className={`${cls} pressable w-full text-left`}>
        {children}
      </button>
    );
  }
  return <section className={cls}>{children}</section>;
}

/** A card's heading row: a muted label and an optional trailing link. */
export function CardHeader({ title, trailing }: { title: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h3 className="text-subhead font-semibold text-ink-2">{title}</h3>
      {trailing}
    </div>
  );
}
