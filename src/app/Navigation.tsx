// Floating liquid-glass tab capsule and + button (iPhone, styles in glass.css) and the glass
// sidebar (Mac).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ChartDonut, GearSix, House, ListBullets, Plus, Target, UsersThree, Wallet, type Icon } from '@phosphor-icons/react';
import { useDB } from '@/data/store';
import { flush, pull } from '@/data/sync';
import { useAccounts, useLedger } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { prefersReducedMotion } from '@/lib/platform';
import { openQuickAdd } from '@/features/quickadd/store';
import { Amount } from '@/ui/Amount';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { getModel, setIntent, useNavModel } from './navStore';
import { sectionOf, sectionsFor } from './sections';
import { BrandMark } from './Brand';
import { TAB_GAP, TAB_PAD, TAB_W, useTabLens } from './useTabLens';

interface Tab {
  label: string;
  icon: Icon;
  /** The record flight can land on this item (see ui/fx/flyTo.ts). */
  fly?: string;
}

/** The iPhone tabs, in the order of PHONE_SECTIONS (sections.ts). */
export const TABS: Tab[] = [
  { label: 'Home', icon: House },
  { label: 'Activity', icon: ListBullets, fly: 'tab-activity' },
  { label: 'Plan', icon: Target },
  { label: 'Insights', icon: ChartDonut },
  { label: 'People', icon: UsersThree },
];

/** The Mac sidebar, in the order of MAC_SECTIONS. */
const SIDEBAR: Tab[] = [...TABS, { label: 'Accounts', icon: Wallet }, { label: 'Settings', icon: GearSix }];

/** Transactions waiting in the review inbox (SMS, Claude, imports). */
function useInboxCount(): number {
  const { txns } = useLedger();
  return useMemo(() => txns.reduce((n, t) => n + (t.needs_review ? 1 : 0), 0), [txns]);
}

/**
 * Where each section's tab goes and which one is lit. A tab shows its stack as it was left (the
 * screen and its scroll); pressing the lit tab again goes back to its first screen, and on that
 * screen scrolls to the top, like iOS.
 */
function useSections(desktop: boolean) {
  const model = useNavModel();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const sections = sectionsFor(desktop);
  const ready = model && model.desktop === desktop;
  // Before the first screen settles, the route decides.
  const current = ready ? model.tab : sectionOf(pathname, desktop);
  const hrefs = sections.map((s, i) => {
    const stack = ready ? model.stacks[i] : [];
    const top = stack[stack.length - 1];
    return top ? top.location.pathname + top.location.search : s.root;
  });
  const hrefsRef = useRef(hrefs);
  hrefsRef.current = hrefs;
  const choose = useCallback(
    (i: number, e?: MouseEvent) => {
      const m = getModel();
      const root = sectionsFor(desktop)[i].root;
      if (!m || m.desktop !== desktop || i !== m.tab) {
        // Another tab: its stack, as it was. The link's own click navigates; a drag on the bar navigates here.
        setIntent({ kind: 'tab', tab: i });
        if (!e) navigate(hrefsRef.current[i]);
        return;
      }
      e?.preventDefault();
      const stack = m.stacks[i];
      if (stack.length > 1) {
        // The lit tab, deep in its stack: back to its first screen.
        const first = stack[0].location;
        setIntent({ kind: 'pop' });
        navigate(first.pathname + first.search, { replace: true });
      } else {
        window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        if (stack[0] && stack[0].location.pathname !== root) {
          // A first screen that isn't the tab's root (opened from a notification): the root.
          setIntent({ kind: 'tab', tab: i });
          navigate(root);
        }
      }
    },
    [desktop, navigate],
  );
  return { current, hrefs, choose };
}

const BAR_VARS = { '--tab-w': `${TAB_W}px`, '--tab-gap': `${TAB_GAP}px`, '--tab-pad': `${TAB_PAD}px` } as CSSProperties;

/**
 * The iOS 26 tab bar: a capsule of glass (glass.css) whose lens glides to the current tab, follows
 * a finger dragged across the bar, and stretches as it travels; beside it, the + button, the one
 * primary action reachable from every tab. The lens moves on pointerdown through CSS and Web
 * Animations, so React rendering the next screen never delays it.
 */
export function TabBar() {
  const inbox = useInboxCount();
  const syncStatus = useDB((s) => s.status);
  const pending = useDB((s) => s.outbox.length);
  const { current, hrefs, choose } = useSections(false);
  const { barRef, lensRef, fxRef, handlers, preview } = useTabLens({
    count: TABS.length,
    active: current,
    onPick: (i) => {
      haptic();
      choose(i);
    },
  });
  const showSyncStatus = syncStatus === 'offline' || syncStatus === 'error' || pending > 0;
  const syncMessage =
    syncStatus === 'offline'
      ? `Offline${pending ? ` · ${pending} change${pending === 1 ? '' : 's'} waiting` : ''}`
      : syncStatus === 'error'
        ? `Sync will retry${pending ? ` · ${pending} change${pending === 1 ? '' : 's'} waiting` : ''}`
        : `Saving ${pending} change${pending === 1 ? '' : 's'}…`;

  const retrySync = () => {
    haptic('tick');
    void (async () => {
      try {
        await flush();
        await pull();
      } catch {
        // The sync status stays visible and the engine's automatic retry remains active.
      }
    })();
  };

  return (
    <div className="fixed inset-x-0 z-30 flex items-center justify-center gap-2.5 px-3 bottom-[max(calc(var(--sab)-12px),12px)] pointer-events-none">
      {showSyncStatus ? (
        <button
          type="button"
          aria-label={`Sync status: ${syncMessage}. Tap to try again.`}
          onClick={retrySync}
          className="pointer-events-auto absolute bottom-[calc(100%+8px)] left-1/2 min-h-8 -translate-x-1/2 rounded-full bg-surface px-3.5 py-1 text-caption font-medium text-ink-2 shadow-[0_1px_5px_rgba(20,20,24,0.12)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tint"
        >
          <span aria-live="polite">{syncMessage}</span>
        </button>
      ) : null}
      <div className="tab-dock pointer-events-auto relative" style={BAR_VARS}>
        {/* The pane of glass is a sibling of the nav, not its ancestor: an element with a view-transition-name (vt-chrome) is a
            backdrop root, which would leave the backdrop-filter nothing to blur. */}
        <div className="tab-glass" aria-hidden />
        <nav ref={barRef} aria-label="Main" className="tab-bar vt-chrome" {...handlers}>
          <span ref={lensRef} className="tab-lens" aria-hidden>
            <span ref={fxRef} className="tab-lens-fx">
              <span className="tab-lens-body" />
            </span>
          </span>
          {TABS.map((t, i) => {
            const active = i === current;
            const Glyph = t.icon;
            const badge = i === 1 && inbox > 0;
            return (
              <Link
                key={t.label}
                to={hrefs[i]}
                data-tab
                data-fly={t.fly}
                data-hot={active ? '' : undefined}
                draggable={false}
                onClick={(e) => {
                  if (!active) haptic();
                  preview(i);
                  choose(i, e);
                }}
                aria-current={active ? 'page' : undefined}
                className="tab-link"
              >
                <span className="tab-icon" aria-hidden>
                  <Glyph size={23} weight="regular" className="tab-icon-off" />
                  <Glyph size={23} weight="fill" className="tab-icon-on" />
                  {badge ? <span className="tab-badge" /> : null}
                </span>
                <span className="tab-label">{t.label}</span>
                {badge ? <span className="sr-only">, {inbox} to review</span> : null}
              </Link>
            );
          })}
        </nav>
      </div>
      <button
        type="button"
        className="fab pointer-events-auto"
        aria-label="Add transaction"
        aria-keyshortcuts="Meta+N"
        onClick={() => {
          haptic();
          openQuickAdd();
        }}
      >
        <Plus size={26} weight="bold" aria-hidden />
      </button>
    </div>
  );
}

export function Sidebar() {
  const status = useDB((s) => s.status);
  const pending = useDB((s) => s.outbox.length);
  const inbox = useInboxCount();
  const accounts = useAccounts();
  const { balances } = useLedger();
  const { current, hrefs, choose } = useSections(true);
  const { pathname } = useLocation();

  // The lens is one element that slides on the compositor (transform only) to the current item.
  const navRef = useRef<HTMLElement>(null);
  const lensRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const currentRef = useRef(current);
  const pressed = useRef(false);
  currentRef.current = current;
  const slideTo = (i: number) => {
    const el = itemRefs.current[i];
    const lens = lensRef.current;
    if (!lens) return;
    lens.toggleAttribute('data-none', !el);
    if (el) lens.style.setProperty('--lens-y', `${el.offsetTop}px`);
  };
  useLayoutEffect(() => slideTo(current));
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    // Transitions switch on after the first placement; a resize re-seats the lens (Settings is pushed to the bottom).
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => nav.setAttribute('data-ready', '')));
    const ro = new ResizeObserver(() => slideTo(currentRef.current));
    ro.observe(nav);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const item = (t: Tab, i: number) => {
    const active = i === current;
    const Glyph = t.icon;
    return (
      <Link
        key={t.label}
        to={hrefs[i]}
        data-fly={t.fly}
        aria-current={active ? 'page' : undefined}
        aria-keyshortcuts={i < 5 ? `Meta+${i + 1}` : undefined}
        ref={(el) => {
          itemRefs.current[i] = el;
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          pressed.current = true;
          slideTo(i);
        }}
        onPointerUp={() => (pressed.current = false)}
        onPointerLeave={() => {
          // Pressed, then slid off without releasing on the item: the route didn't change, so the lens goes back.
          if (pressed.current) slideTo(currentRef.current);
          pressed.current = false;
        }}
        onClick={(e) => choose(i, e)}
        className={`relative flex min-h-[44px] items-center gap-3 rounded-[10px] px-3 text-callout transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tint ${active ? 'font-semibold text-tint' : 'text-ink hover:bg-press'}`}
      >
        <Glyph size={19} weight={active ? 'fill' : 'regular'} className={`relative ${active ? '' : 'text-ink-2'}`} aria-hidden />
        <span className="relative flex-1">{t.label}</span>
        {i === 1 && inbox > 0 ? <span className="sr-only">, {inbox} to review</span> : null}
      </Link>
    );
  };

  return (
    <aside className="side-glass fixed inset-y-0 left-0 z-30 flex w-[260px] flex-col px-3 pt-5 pb-4">
      <div className="flex items-center gap-2.5 px-2 pb-5">
        <BrandMark size={30} />
        <span className="type-display text-title3">Money Follows</span>
      </div>
      <button
        type="button"
        onClick={() => openQuickAdd()}
        aria-keyshortcuts="Meta+N"
        className="pressable mb-4 flex h-10 items-center gap-2 rounded-full bg-tint-fill px-4 text-callout font-semibold text-on-tint"
      >
        <Plus size={18} weight="bold" aria-hidden />
        <span className="flex-1 text-left">Add</span>
        <kbd className="font-sans text-footnote font-medium opacity-75">⌘N</kbd>
      </button>
      <nav ref={navRef} aria-label="Main" className="side-nav relative flex min-h-0 flex-1 flex-col gap-0.5">
        <span ref={lensRef} className="side-lens" aria-hidden />
        {SIDEBAR.slice(0, 5).map(item)}
        <div className="mt-5 mb-1 flex items-center justify-between px-3">
          <span className="eyebrow">Accounts</span>
        </div>
        {item(SIDEBAR[5], 5)}
        <div className="no-scrollbar -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {accounts.map((a) => {
            const here = pathname === `/accounts/${a.id}`;
            return (
              <Link
                key={a.id}
                to={`/accounts/${a.id}`}
                className={`flex min-h-[44px] items-center gap-2.5 rounded-[10px] px-3 text-subhead transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tint ${here ? 'bg-press' : 'hover:bg-press'}`}
              >
                <CategoryIcon icon={a.icon} color={a.color} size="xs" />
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                <Amount value={balances.get(a.id) ?? 0} currency={a.currency} compact size="inherit" className="text-footnote text-ink-2" />
              </Link>
            );
          })}
        </div>
        {item(SIDEBAR[6], 6)}
      </nav>
      <p className="flex items-center gap-2 px-3 pt-3 text-caption text-ink-3">
        <span
          aria-hidden
          className={`relative size-1.5 rounded-full ${status === 'offline' || status === 'error' ? 'bg-warn' : pending ? 'live-dot bg-ink-3' : 'bg-good'}`}
        />
        {status === 'offline'
          ? `Offline${pending ? ` · ${pending} change${pending === 1 ? '' : 's'} waiting` : ''}`
          : status === 'error'
            ? 'Retrying sync…'
            : pending
              ? 'Saving…'
              : 'Synced'}
      </p>
    </aside>
  );
}

/** Mac keyboard: ⌘N adds, ⌘F searches, ⌘1–5 switch sections. */
export function useShortcuts(desktop: boolean) {
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      const typing = target?.closest('input, textarea, [contenteditable="true"]');
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openQuickAdd();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setIntent({ kind: 'tab', tab: 1 });
        navigate('/activity?search=1');
      } else if (!typing && /^[1-5]$/.test(e.key)) {
        e.preventDefault();
        const i = Number(e.key) - 1;
        setIntent({ kind: 'tab', tab: i });
        navigate(sectionsFor(desktop)[i].root);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [desktop, navigate]);
}
