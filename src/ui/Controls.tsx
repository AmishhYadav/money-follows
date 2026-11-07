// Form controls: switch, segmented control, stepper, text inputs.

import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes, type KeyboardEvent } from 'react';
import { Minus, Plus } from '@phosphor-icons/react';
import { haptic } from '@/lib/haptics';
import { Lens, lensItem } from './Lens';
import { Swap } from './Motion';

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        haptic();
        onChange(!checked);
      }}
      className={[
        // The extra hit area brings the 31px switch up to a 44px target.
        'relative h-[31px] w-[51px] shrink-0 rounded-full p-[2px] transition-colors duration-300 before:absolute before:-inset-x-1 before:-inset-y-[7px] disabled:opacity-40',
        checked ? 'bg-tint-fill' : 'bg-ink-3/28',
      ].join(' ')}
    >
      {/* The knob slides on a CSS spring (m-knob), so it stays smooth while the toggle's change renders. */}
      <span
        style={{ transform: `translateX(${checked ? 20 : 0}px)` }}
        className={[
          'm-knob block size-[27px] rounded-full shadow-[0_3px_8px_oklch(0_0_0/0.15),0_1px_1px_oklch(0_0_0/0.16)]',
          checked ? 'bg-on-tint' : 'bg-white',
        ].join(' ')}
      />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: ReactNode }>;
  label: string;
  size?: 'md' | 'sm';
}) {
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const moveTo = (index: number) => {
    const option = options[index];
    if (!option) return;
    haptic();
    onChange(option.value);
    optionRefs.current[index]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={`relative flex rounded-full bg-surface-2 p-[3px] ${size === 'sm' ? 'h-8' : 'h-9'}`}>
      <Lens active={value} className="rounded-full bg-thumb shadow-[0_2px_6px_rgb(0_0_0/0.12),0_0_0_0.5px_var(--color-edge)]" />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            ref={(el) => { optionRefs.current[options.indexOf(o)] = el; }}
            onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
              const index = options.indexOf(o);
              let next: number | null = null;
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % options.length;
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + options.length) % options.length;
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = options.length - 1;
              if (next !== null) {
                event.preventDefault();
                moveTo(next);
              }
            }}
            {...lensItem(o.value)}
            onClick={() => {
              if (!active) {
                haptic();
                onChange(o.value);
              }
            }}
            className={`relative z-[1] min-w-0 flex-1 rounded-full px-1 text-subhead transition-colors duration-200 before:absolute before:inset-x-0 ${size === 'sm' ? 'before:-inset-y-2' : 'before:-inset-y-1.5'} ${active ? 'font-semibold text-ink' : 'font-medium text-ink-2 hover:text-ink'}`}
          >
            {/* One line, like iOS: a label too long for its segment (large text sizes) truncates instead of wrapping out of the bar. */}
            <span className="block truncate">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Stepper({
  value,
  onChange,
  min = 0,
  max = 999,
  step = 1,
  format,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  format?: (v: number) => ReactNode;
  label: string;
}) {
  const set = (v: number) => {
    const next = Math.min(max, Math.max(min, v));
    if (next !== value) {
      haptic();
      onChange(next);
    }
  };
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <span className="num relative min-w-[3ch] text-right text-body text-ink" aria-live="polite">
        <Swap id={value}>{format ? format(value) : value}</Swap>
      </span>
      <div className="flex h-8 items-center rounded-full bg-surface-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          onClick={() => set(value - step)}
          disabled={value <= min}
          className="relative grid h-8 w-11 place-items-center rounded-l-full transition-transform before:absolute before:inset-x-0 before:-inset-y-1.5 hover:bg-press active:scale-90 disabled:opacity-30"
        >
          <Minus size={15} weight="bold" />
        </button>
        <span className="h-4 w-px bg-hairline" aria-hidden />
        <button
          type="button"
          aria-label={`Increase ${label}`}
          onClick={() => set(value + step)}
          disabled={value >= max}
          className="relative grid h-8 w-11 place-items-center rounded-r-full transition-transform before:absolute before:inset-x-0 before:-inset-y-1.5 hover:bg-press active:scale-90 disabled:opacity-30"
        >
          <Plus size={15} weight="bold" />
        </button>
      </div>
    </div>
  );
}

/** Borderless input for use inside list rows. */
export function InlineInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`min-w-0 flex-1 bg-transparent text-right text-body text-ink outline-none placeholder:text-ink-3 ${props.className ?? ''}`}
    />
  );
}

/**
 * Inline input that keeps a draft and saves on blur or Return, so half-typed
 * values never sync. An empty value reverts unless `allowEmpty`.
 */
export function CommitInput({
  value,
  onCommit,
  allowEmpty,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onCommit: (v: string) => void; allowEmpty?: boolean }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const v = draft.trim();
    if (!v && !allowEmpty) setDraft(value);
    else if (v !== value) onCommit(v);
  };
  return (
    <InlineInput
      {...props}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

/** Standalone text field with a visible label. */
export function TextField({
  label,
  hint,
  error,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: string | null }) {
  const id = useId();
  return (
    <div className="block">
      <label htmlFor={id} className="mb-1.5 block px-1 text-footnote font-medium text-ink-2">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={!!error}
        aria-describedby={error || hint ? `${id}-h` : undefined}
        {...props}
        className={`h-12 w-full rounded-[14px] bg-surface px-4 text-body outline-none transition-shadow duration-200 placeholder:text-ink-3 ${error ? 'shadow-[inset_0_0_0_2px_var(--color-bad)]' : 'shadow-[inset_0_0_0_1px_var(--color-line-strong)] focus:shadow-[inset_0_0_0_1.5px_var(--color-tint)]'} ${props.className ?? ''}`}
      />
      {error ? (
        <p id={`${id}-h`} className="mt-1.5 px-1 text-footnote text-bad">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-h`} className="mt-1.5 px-1 text-footnote text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextArea({ label, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string }) {
  const id = useId();
  return (
    <div>
      {label ? (
        <label htmlFor={id} className="mb-1.5 block px-1 text-footnote font-medium text-ink-2">
          {label}
        </label>
      ) : null}
      <textarea
        id={id}
        {...props}
        className={`w-full resize-none rounded-[14px] bg-surface px-4 py-3 text-body leading-relaxed shadow-[inset_0_0_0_1px_var(--color-line-strong)] outline-none transition-shadow duration-200 placeholder:text-ink-3 focus:shadow-[inset_0_0_0_1.5px_var(--color-tint)] ${props.className ?? ''}`}
      />
    </div>
  );
}

/** Compact native date/time picker styled for list rows. */
export function PickerInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`h-[34px] rounded-[10px] bg-surface-2 px-2.5 text-body text-ink outline-none transition-shadow [color-scheme:inherit] focus:shadow-[inset_0_0_0_1.5px_var(--color-tint)] ${props.className ?? ''}`}
    />
  );
}
