// Small shared pieces for the capture, rules and import/export screens. Everything else comes
// straight from the UI kit (`Screen`, `Section`, `Row`, `Button`, `Sheet`, `Amount`).

import { useId, useMemo, type ChangeEventHandler, type ReactNode, type SelectHTMLAttributes } from 'react';
import { CaretUpDown, Check, UploadSimple } from '@phosphor-icons/react';
import { useDB } from '@/data/store';
import { useLedger, useTable } from '@/data/hooks';
import type { Rule, Transaction } from '@core/types';

/** A small read-only tag. Status tones always carry an icon next to the word. */
export function Pill({ children, tone = 'neutral', icon }: { children: ReactNode; tone?: 'positive' | 'warning' | 'accent' | 'neutral'; icon?: ReactNode }) {
  const color =
    tone === 'positive'
      ? 'bg-income-soft text-income'
      : tone === 'warning'
        ? 'bg-warn-soft text-warn'
        : tone === 'accent'
          ? 'bg-tint-soft text-tint'
          : 'bg-surface-2 text-ink-2';
  return (
    <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-footnote font-medium break-words ${color}`}>
      {icon ? <span className="shrink-0" aria-hidden>{icon}</span> : null}
      {children}
    </span>
  );
}

/** A choice chip. Selected is a check and a tinted fill, never colour alone. */
export function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`pressable relative inline-flex min-h-8 max-w-full items-center gap-1 rounded-full px-3 py-1 text-left text-footnote before:absolute before:inset-x-0 before:-inset-y-1.5 ${
        selected ? 'bg-tint-soft font-semibold text-tint' : 'bg-surface-2 font-medium text-ink-2 hover:bg-press'
      }`}
    >
      {selected ? <Check size={12} weight="bold" className="shrink-0" aria-hidden /> : null}
      <span className="min-w-0 break-words">{children}</span>
    </button>
  );
}

/** A URL, key or hash the user copies or reads out. */
export function CodeBlock({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div role={label ? 'group' : undefined} aria-label={label} className="rounded-md bg-surface-2 px-3 py-2.5 font-mono text-footnote leading-relaxed break-all text-ink select-text">
      {children}
    </div>
  );
}

/** A file chooser that looks like a tinted button and stays keyboard reachable. */
export function FilePicker({ label, accept, onFile }: { label: string; accept: string; onFile: (file: File | undefined) => void }) {
  return (
    <label className="pressable relative inline-flex h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-full px-5 text-callout font-medium text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-tint hover:bg-press">
      <UploadSimple size={17} className="shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{label}</span>
      <input type="file" accept={accept} className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
    </label>
  );
}

/** Padding for free-form content (text, inputs, buttons) inside a `Section`'s grouped card. */
export function Block({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`flex flex-col gap-3 px-4 py-3 ${className}`}>{children}</div>;
}

/** One numbered step in a guide. The number is the sequence, so it is shown as a number. */
export function StepRow({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="row flex gap-3 pl-4 pr-4">
      <span className="mt-3 grid size-7 shrink-0 place-items-center rounded-full bg-tint-soft text-subhead font-semibold text-tint num" aria-hidden>
        {n}
      </span>
      <div className="min-w-0 flex-1 py-3 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
        <p className="text-body font-medium">
          <span className="sr-only">Step {n}: </span>
          {title}
        </p>
        <p className="mt-0.5 text-subhead text-ink-2">{children}</p>
      </div>
    </li>
  );
}

/** A place with nothing in it yet: what it is for, and the one action that fills it. */
export function Empty({ title, body, action }: { title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="px-6 py-10 text-center">
      <h3 className="type-display text-title3">{title}</h3>
      {body ? <p className="mx-auto mt-1.5 max-w-xs text-subhead text-ink-2">{body}</p> : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

/** A labelled native select, styled like `TextField`. */
export function SelectField({ label, options, value, onChange, ...props }: {
  label: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: ChangeEventHandler<HTMLSelectElement>;
} & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block px-1 text-footnote font-medium text-ink-2">
        {label}
      </label>
      <div className="relative">
        <select
          {...props}
          id={id}
          value={value}
          onChange={onChange}
          className="h-12 w-full cursor-pointer appearance-none truncate rounded-md bg-surface py-0 pr-9 pl-4 text-body text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] outline-none transition-shadow duration-200 focus:shadow-[inset_0_0_0_1.5px_var(--color-tint)] disabled:opacity-45"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <CaretUpDown size={14} weight="bold" className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
      </div>
    </div>
  );
}

export function useTransactions(): Transaction[] {
  return useLedger().txns;
}

export function useRules(): Rule[] {
  const rows = useTable('rules');
  return useMemo(() => Object.values(rows).filter((rule) => !rule.deleted_at), [rows]);
}

export function useRule(id?: string): Rule | undefined {
  const rows = useTable('rules');
  return id ? rows[id] : undefined;
}

export function usePayees() {
  const rows = useTable('payees');
  return useMemo(() => Object.values(rows).filter((payee) => !payee.deleted_at), [rows]);
}

export function useUserId(): string | null {
  return useDB((state) => state.userId);
}
