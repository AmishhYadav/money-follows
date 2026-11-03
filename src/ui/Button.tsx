import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Spinner } from './Spinner';

type Variant = 'primary' | 'tinted' | 'gray' | 'plain' | 'destructive' | 'destructive-plain';
type Size = 'lg' | 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  trailingIcon?: ReactNode;
  loading?: boolean;
  block?: boolean;
}

// primary: the ink pill, one per view. tinted: the outline pill beside or below it.
// gray: a quiet filled pill. plain: ink text.
const variants: Record<Variant, string> = {
  primary: 'bg-tint-fill text-on-tint hover:opacity-90 active:opacity-85',
  tinted: 'bg-transparent text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] hover:bg-press active:bg-press',
  gray: 'bg-surface-2 text-ink hover:brightness-[0.98] active:brightness-[0.96]',
  plain: 'text-ink hover:opacity-70 active:opacity-55',
  destructive: 'bg-bad-soft text-bad active:brightness-[0.97]',
  'destructive-plain': 'text-bad hover:opacity-75 active:opacity-55',
};

const sizes: Record<Size, string> = {
  lg: 'h-[52px] px-6 text-headline font-medium gap-2 rounded-full',
  md: 'h-11 px-5 text-callout font-medium gap-1.5 rounded-full',
  sm: 'h-8 px-3.5 text-subhead font-medium gap-1 rounded-full before:absolute before:inset-x-0 before:-inset-y-1.5',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', icon, trailingIcon, loading, block, className = '', children, disabled, ...rest },
  ref,
) {
  const plain = variant === 'plain' || variant === 'destructive-plain';
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      className={[
        'pressable relative inline-flex items-center justify-center whitespace-nowrap select-none',
        'disabled:opacity-40',
        sizes[size],
        plain ? 'px-2' : '',
        variants[variant],
        block ? 'w-full' : '',
        className,
      ].join(' ')}
      {...rest}
    >
      {loading ? <Spinner className="size-[1.1em]" /> : icon}
      {children}
      {trailingIcon}
    </button>
  );
});

export function IconButton({
  label,
  children,
  className = '',
  tone = 'plain',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tone?: 'plain' | 'filled' | 'glass' }) {
  const tones = {
    plain: 'text-ink hover:bg-press active:opacity-60',
    filled: 'bg-surface-2 text-ink hover:brightness-[0.98] active:brightness-95',
    glass: 'bg-surface text-ink shadow-[0_0_0_0.5px_var(--color-edge),0_4px_14px_-6px_rgb(0_0_0/0.18)] active:scale-95',
  };
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`pressable relative grid size-11 shrink-0 place-items-center rounded-full ${tones[tone]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
