// Toasts: inverted pills with an icon and an optional action (Undo).
// While a sheet is open they render inside it, at the top, so they're seen and tappable.

import { create } from 'zustand';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { WarningCircle } from '@phosphor-icons/react';
import { prefersReducedMotion } from '@/lib/platform';
import { useLayers } from './layers';
import { DrawCheck, cssEase } from './Motion';

type Tone = 'default' | 'error' | 'info';

interface ToastItem {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
  tone?: Tone;
  icon?: ReactNode;
}

const useToasts = create<{ items: ToastItem[] }>(() => ({ items: [] }));
let seq = 0;

/**
 * `tone`: default confirms something that happened (a check draws in), `error` warns,
 * `info` is a plain note with no icon. `icon` replaces the tone's icon.
 */
export function toast(message: string, opts: { action?: ToastItem['action']; tone?: Tone; icon?: ReactNode; duration?: number } = {}) {
  const id = ++seq;
  useToasts.setState((s) => ({ items: [...s.items.slice(-2), { id, message, action: opts.action, tone: opts.tone, icon: opts.icon }] }));
  setTimeout(() => dismiss(id), opts.duration ?? (opts.action ? 5000 : 3000));
  return id;
}

export function dismiss(id: number) {
  useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }));
}

function ToastIcon({ t }: { t: ToastItem }) {
  if (t.icon) return <span className="grid size-6 shrink-0 place-items-center">{t.icon}</span>;
  if (t.tone === 'info') return null;
  if (t.tone === 'error') return <WarningCircle size={20} weight="fill" className="shrink-0 text-[oklch(0.78_0.13_25)]" aria-hidden />;
  return (
    <span className="grid size-[22px] shrink-0 place-items-center rounded-full bg-on-toast/15">
      <DrawCheck className="size-[15px]" delay={0.12} strokeWidth={2.8} />
    </span>
  );
}

/** A toast on screen. `leaving` ones are already dropped from the store and play their exit before they unmount. */
interface Row {
  t: ToastItem;
  leaving: boolean;
}

function reconcile(prev: Row[], items: ToastItem[]): Row[] {
  const live = new Set(items.map((t) => t.id));
  const out: Row[] = [];
  for (const r of prev) if (!live.has(r.t.id)) out.push(r.leaving ? r : { t: r.t, leaving: true });
  for (const t of items) out.push({ t, leaving: false });
  return out.sort((a, b) => a.t.id - b.t.id);
}

// Ids that have been on screen. A toast carried into (or out of) a sheet remounts; it shouldn't enter a second time.
const shown = new Set<number>();

function ToastRow({ row, layer, onGone }: { row: Row; layer: boolean; onGone: (id: number) => void }) {
  const { t, leaving } = row;
  // Fixed for the life of this element: adding the enter class later would restart it.
  const enter = useRef(!shown.has(t.id)).current;
  useEffect(() => {
    shown.add(t.id);
  }, [t.id]);

  // Animation end events come from the toast itself (the check inside it draws with its own keyframes).
  // The timeout covers a toast that never got to animate (a hidden tab).
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => onGone(t.id), 500);
    return () => clearTimeout(timer);
  }, [leaving, t.id, onGone]);

  return (
    // The slot is what slides when its neighbours come and go (see ToastHost); the toast inside plays enter and exit.
    <div data-slot={t.id} className="pointer-events-none flex max-w-full justify-center">
      <div
        style={{ '--m-from': layer ? '-18px' : '22px', '--m-to': layer ? '-8px' : '10px' } as CSSProperties}
        onAnimationEnd={(e) => {
          if (leaving && e.target === e.currentTarget && e.animationName === 'm-toast-out') onGone(t.id);
        }}
        className={[
          'pointer-events-auto flex min-h-12 max-w-[440px] items-center gap-2.5 rounded-full bg-toast py-1.5 text-on-toast',
          'shadow-[0_0_0_0.5px_oklch(1_0_0/0.06),0_14px_36px_-14px_oklch(0.1_0.01_50/0.55)]',
          t.action ? 'pr-1.5' : 'pr-5',
          t.tone === 'info' && !t.icon ? 'pl-5' : 'pl-3',
          leaving ? 'm-toast-out' : enter ? 'm-toast-in' : '',
        ].join(' ')}
        role={t.tone === 'error' ? 'alert' : 'status'}
      >
        <ToastIcon t={t} />
        <span className="text-subhead font-medium">{t.message}</span>
        {t.action ? (
          <button
            type="button"
            onClick={() => {
              t.action?.run();
              dismiss(t.id);
            }}
            className="pressable ml-1 h-9 shrink-0 rounded-full bg-on-toast/14 px-4 text-subhead font-semibold text-on-toast hover:bg-on-toast/20"
          >
            {t.action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * `shell`: the tab bar (phone) or sidebar (desktop) is on screen, so toasts sit clear of the
 * tab bar and centre over the content area. False on Welcome, Setup and the error screens.
 */
export function ToastHost({ shell = true }: { shell?: boolean }) {
  const items = useToasts((s) => s.items);
  const layer = useLayers((s) => s.stack[s.stack.length - 1]);
  const host = useRef<HTMLDivElement>(null);

  // What's on screen: the store's toasts plus the ones still leaving.
  const [rows, setRows] = useState<Row[]>(() => {
    // Already there when the host mounted: no entrance.
    items.forEach((t) => shown.add(t.id));
    return items.map((t) => ({ t, leaving: false }));
  });
  const [from, setFrom] = useState(items);
  if (items !== from) {
    setFrom(items);
    setRows(reconcile(rows, items));
  }
  const gone = useRef((id: number) => setRows((rs) => rs.filter((r) => !(r.t.id === id && r.leaving)))).current;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && useToasts.setState({ items: [] });
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // When a toast arrives or leaves, the others move to make room (or close the gap). Measure where
  // each one sits now against where it sat, and slide it over with a transform.
  const tops = useRef(new Map<number, number>());
  const lastLayer = useRef(layer);
  useLayoutEffect(() => {
    // Moving into or out of a sheet puts every toast somewhere else on screen; that's not a slide.
    if (lastLayer.current !== layer) {
      lastLayer.current = layer;
      tops.current = new Map();
    }
    const slots = host.current?.querySelectorAll<HTMLElement>('[data-slot]');
    const next = new Map<number, number>();
    const reduce = prefersReducedMotion();
    slots?.forEach((el) => {
      const id = Number(el.dataset.slot);
      const matrix = getComputedStyle(el).transform;
      const sliding = matrix === 'none' ? 0 : new DOMMatrixReadOnly(matrix).m42;
      const top = el.getBoundingClientRect().top - sliding;
      next.set(id, top);
      const was = tops.current.get(id);
      if (was === undefined || Math.abs(was - top) < 1 || reduce) return;
      el.getAnimations().forEach((a) => a.cancel());
      el.animate([{ transform: `translateY(${was + sliding - top}px)` }, { transform: 'translateY(0px)' }], {
        duration: 400,
        easing: cssEase('--ease-spring-snappy'),
      });
    });
    tops.current = next;
  }, [rows, layer]);

  const place = layer
    ? // Inside a sheet the bottom is the sheet's own: drop in from the top instead.
      'top-[calc(var(--sat)+10px)] flex-col-reverse'
    : shell
      ? // 10px above the floating tab bar, which sits at max(sab - 12px, 12px).
        'bottom-[calc(max(var(--sab)-12px,12px)+var(--tabbar-h)+10px)] flex-col lg:bottom-8 lg:left-[260px]'
      : 'bottom-[calc(var(--sab)+100px)] flex-col';

  const content = (
    <div ref={host} aria-live="polite" className={`pointer-events-none fixed inset-x-0 z-50 flex items-center gap-2 px-4 ${place}`}>
      {rows.map((r) => (
        <ToastRow key={r.t.id} row={r} layer={!!layer} onGone={gone} />
      ))}
    </div>
  );

  return layer ? createPortal(content, layer) : content;
}
