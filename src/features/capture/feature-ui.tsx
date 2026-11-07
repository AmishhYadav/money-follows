import type { CSSProperties, ComponentProps, ReactNode, SelectHTMLAttributes, ChangeEventHandler } from 'react';
import { useMemo } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowsClockwise,
  ClipboardText,
  Copy,
  DownloadSimple,
  Funnel,
  Plus,
  Sparkle,
  Trash,
  UploadSimple,
  DotsThreeCircle,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react';
import { useDB } from '@/data/store';
import { useLedger, useTable } from '@/data/hooks';
import { Amount as BaseAmount, type AmountKind, type AmountSize } from '@/ui/Amount';
import { Button as BaseButton, type ButtonProps } from '@/ui/Button';
import { Card as BaseCard } from '@/ui/Card';
import { TextField as BaseTextField } from '@/ui/Controls';
import { Row as BaseRow, Section as BaseSection } from '@/ui/List';
import { Screen as BaseScreen } from '@/ui/Screen';
import { Sheet as BaseSheet } from '@/ui/Sheet';
import type { Rule, Transaction } from '@core/types';

const ICONS: Record<string, PhosphorIcon> = {
  'arrow-down': ArrowDown,
  'arrow-up': ArrowUp,
  copy: Copy,
  filter: Funnel,
  inbox: ClipboardText,
  plus: Plus,
  refresh: ArrowsClockwise,
  sparkle: Sparkle,
  trash: Trash,
  upload: UploadSimple,
  download: DownloadSimple,
  clipboard: ClipboardText,
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const Component = ICONS[name] ?? DotsThreeCircle;
  return <Component size={size} aria-hidden />;
}

export function Screen({ actions, ...props }: ComponentProps<typeof BaseScreen> & { actions?: ReactNode }) {
  return <BaseScreen {...props} trailing={actions ?? props.trailing} />;
}

export function Section({ title, subtitle, action, className, children }: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return <BaseSection title={title} footer={subtitle} className={className}>{action ? <div className="mb-3 flex justify-end">{action}</div> : null}{children}</BaseSection>;
}

export function Card({ children, style, className, ...props }: ComponentProps<typeof BaseCard> & { style?: CSSProperties }) {
  return <div style={style}><BaseCard {...props} className={className}>{children}</BaseCard></div>;
}

export function Pill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'positive' | 'warning' | 'accent' | 'neutral' }) {
  const color = tone === 'positive' ? 'text-income bg-income/10' : tone === 'warning' ? 'text-warning bg-warning/10' : tone === 'accent' ? 'text-tint bg-tint-soft' : 'text-ink-2 bg-surface-2';
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-footnote font-medium ${color}`}>{children}</span>;
}

export function Empty({ title, body, description, action }: { title: ReactNode; body?: ReactNode; description?: ReactNode; action?: ReactNode }) {
  return <div className="card p-5 text-center"><h3 className="text-headline font-semibold">{title}</h3><p className="mt-1 text-footnote text-ink-2">{body ?? description}</p>{action ? <div className="mt-4 flex justify-center">{action}</div> : null}</div>;
}

export function List({ children }: { children: ReactNode }) {
  return <div className="card-flat overflow-hidden">{children}</div>;
}

export function Row({ leading, ...props }: ComponentProps<typeof BaseRow> & { leading?: ReactNode }) {
  return <BaseRow {...props} icon={props.icon ?? leading} />;
}

export function SelectField({ label, options, value, onChange, ...props }: {
  label?: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: ChangeEventHandler<HTMLSelectElement>;
} & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>) {
  const title = label ?? props['aria-label'];
  return <label className="block min-w-0"><span className="mb-1.5 block px-1 text-footnote font-medium text-ink-2">{title}</span><select {...props} aria-label={props['aria-label'] ?? label} value={value} onChange={onChange} className="h-11 w-full rounded-[12px] bg-surface px-3 text-body text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)]">{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}

export function TextField({ label, ...props }: Omit<ComponentProps<typeof BaseTextField>, 'label'> & { label?: string }) {
  return <BaseTextField {...props} label={label ?? props['aria-label'] ?? 'Value'} />;
}

export function Amount({ size = 'body', weight, sign, kind, value, className, ...props }: {
  value: number;
  size?: AmountSize | 'xs' | 'sm' | 'md';
  weight?: number;
  sign?: 'always' | 'never' | 'auto';
  kind?: AmountKind | 'adjustment';
  className?: string;
  currency?: string;
} & Omit<ComponentProps<typeof BaseAmount>, 'value' | 'size' | 'kind' | 'className' | 'currency'>) {
  const sizeMap: Record<string, AmountSize> = { xs: 'body', sm: 'body', md: 'title', body: 'body', title: 'title', hero: 'hero', large: 'large', inherit: 'inherit' };
  let normalizedKind: AmountKind = kind === 'adjustment' ? 'neutral' : kind ?? 'neutral';
  if (sign === 'always') normalizedKind = value > 0 ? 'income' : 'neutral';
  return <BaseAmount {...props} value={value} size={sizeMap[size] ?? 'body'} kind={normalizedKind} className={`${weight && weight >= 600 ? 'font-semibold' : ''} ${className ?? ''}`} currency={props.currency} />;
}

export function Button({ variant, ...props }: Omit<ButtonProps, 'variant'> & { variant?: ButtonProps['variant'] | 'secondary' | 'ghost' | 'danger' }) {
  const mapped: ButtonProps['variant'] = variant === 'secondary' ? 'tinted' : variant === 'ghost' ? 'plain' : variant === 'danger' ? 'destructive' : variant;
  return <BaseButton {...props} variant={mapped} />;
}

export function Sheet({ footer, size, children, ...props }: Omit<ComponentProps<typeof BaseSheet>, 'size'> & { footer?: ReactNode; size?: 'auto' | 'large' | 'lg' }) {
  return <BaseSheet {...props} size={size === 'lg' ? 'large' : size}>{children}{footer ? <div className="mt-4 border-t border-hairline pt-3">{footer}</div> : null}</BaseSheet>;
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
