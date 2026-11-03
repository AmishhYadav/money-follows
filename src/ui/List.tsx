// Inset grouped lists: white cards with a hairline edge on the grouped canvas.

import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { CaretRight } from '@phosphor-icons/react';

export function Section({
  title,
  footer,
  children,
  className = '',
}: {
  title?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  /** Extra classes. A margin-top here (mt-4, mt-7...) replaces the default gap above the section. */
  className?: string;
}) {
  return (
    <section className={`section-gap first:mt-0 ${className}`}>
      {title ? <h3 className="eyebrow mb-2 px-4">{title}</h3> : null}
      <div className="card-flat overflow-hidden">{children}</div>
      {footer ? <p className="mt-2 px-4 text-footnote text-ink-2">{footer}</p> : null}
    </section>
  );
}

interface RowProps {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  /** Value shown on the right in secondary text. */
  detail?: ReactNode;
  accessory?: ReactNode;
  to?: string;
  onClick?: () => void;
  tone?: 'default' | 'tint' | 'destructive';
  chevron?: boolean;
  disabled?: boolean;
}

export function Row({ title, subtitle, icon, detail, accessory, to, onClick, tone = 'default', chevron, disabled }: RowProps) {
  const interactive = Boolean(to || onClick);
  const showChevron = chevron ?? Boolean(to);
  const content = (
    <>
      {icon ? (
        <span
          className={`grid size-8 shrink-0 place-items-center rounded-full ${tone === 'destructive' ? 'bg-bad-soft text-bad' : 'bg-surface-2 text-ink'}`}
        >
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-3 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <span className="min-w-0 flex-1">
          <span
            className={[
              // Wraps to a second line at large text sizes, like iOS, instead of cutting the title short.
              'line-clamp-2 break-words text-body',
              tone === 'destructive' ? 'text-bad' : tone === 'tint' ? 'font-medium text-ink' : 'text-ink',
            ].join(' ')}
          >
            {title}
          </span>
          {subtitle ? <span className="mt-0.5 block text-footnote text-ink-2">{subtitle}</span> : null}
        </span>
        {detail !== undefined ? <span className="max-w-[55%] shrink-0 truncate text-right text-body text-ink-2">{detail}</span> : null}
        {accessory}
        {showChevron ? <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden /> : null}
      </span>
    </>
  );
  const cls = `row group flex min-h-11 w-full items-center gap-3 pl-4 pr-4 text-left transition-colors duration-150 ${interactive && !disabled ? 'hover:bg-press/60 active:bg-press' : ''} ${disabled ? 'opacity-40' : ''}`;
  if (to && !disabled)
    return (
      <Link to={to} className={cls} onClick={() => (document.documentElement.dataset.nav = 'push')}>
        {content}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick} disabled={disabled}>
        {content}
      </button>
    );
  return <div className={cls}>{content}</div>;
}

/** A labelled input row: label left, control right. */
export function FieldRow({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="row flex min-h-11 items-center gap-3 pl-4 pr-4">
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <span className="shrink-0 text-body">{label}</span>
        <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-right">{children}</span>
        {hint}
      </span>
    </label>
  );
}
