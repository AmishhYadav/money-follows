// The transaction list behind Activity and Search: a search box that understands operators, quick
// filters, saved filters, and the day-grouped list with day totals, swipe actions, a long-press
// menu and multi-select. Instant and offline: it filters the in-memory ledger.
//
// Performance: each day is one `content-visibility: auto` section. The first 30 days mount initially;
// more day groups are added as you scroll so the rendered list grows in bounded pages.

import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Copy, MagnifyingGlass, SlidersHorizontal, Trash, X } from '@phosphor-icons/react';
import { addDays, parts } from '@core/dates.ts';
import { fmtDateShort, fmtRelativeDay, plural } from '@core/format.ts';
import { buildIndex, getToken, groupByDay, parseQuery, runQuery, setToken, tokenize, totalsOf } from '@core/search.ts';
import type { Transaction } from '@core/types.ts';
import { useBaseCurrency, useCategoryMap, useIsDesktop, useLedger, useTable, useToday } from '@/data/hooks';
import { useDB } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { Amount } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { ActionSheet, Sheet, SheetButton } from '@/ui/Sheet';
import { SwipeRow } from '@/ui/SwipeRow';
import { TextField } from '@/ui/Controls';
import { toast } from '@/ui/Toast';
import { openQuickAdd } from '@/features/quickadd/store';
import { TransactionRow, rowTitle } from './TransactionRow';
import { FiltersSheet } from './FiltersSheet';
import { acceptReview, addSavedFilter, deleteTransaction, duplicatePrefill, isEditable, removeSavedFilter, undoDelete, type SavedFilter } from './data';
import { useSearchCtx } from './useActivityData';

// ─── selection ──────────────────────────────────────────────────────────────

export interface Selection {
  active: boolean;
  ids: string[];
  has: (id: string) => boolean;
  toggle: (id: string) => void;
  /** Start selecting, optionally with one row already chosen. */
  start: (id?: string) => void;
  selectAll: (ids: string[]) => void;
  clear: () => void;
}

export function useSelection(): Selection {
  const [active, setActive] = useState(false);
  const [set, setSet] = useState<ReadonlySet<string>>(new Set());
  return useMemo(
    () => ({
      active,
      ids: [...set],
      has: (id) => set.has(id),
      toggle: (id) =>
        setSet((s) => {
          const next = new Set(s);
          if (!next.delete(id)) next.add(id);
          return next;
        }),
      start: (id) => {
        setActive(true);
        setSet(id ? new Set([id]) : new Set());
      },
      selectAll: (ids) => setSet(new Set(ids)),
      clear: () => {
        setActive(false);
        setSet(new Set());
      },
    }),
    [active, set],
  );
}

// ─── the feed ───────────────────────────────────────────────────────────────

const PAGE_DAYS = 30;
const HINTS = ['>500', '#trip', '@name', 'cat:food', 'is:review', 'date:today', 'upi'];
const EMPTY = new Set<string>();

export function dayLabel(date: string, today: string): string {
  if (date === today || date === addDays(today, -1)) return fmtRelativeDay(date, today);
  const year = parts(date)[0];
  return year === parts(today)[0] ? fmtDateShort(date) : `${fmtDateShort(date)} ${year}`;
}

export function ActivityFeed({
  query,
  onQuery,
  autoFocus,
  selection,
  currentId,
  onOpen,
  header,
}: {
  query: string;
  onQuery: (q: string) => void;
  autoFocus?: boolean;
  selection: Selection;
  /** The transaction shown in the Mac inspector. */
  currentId?: string | null;
  /** Show a transaction beside the list instead of pushing it (Mac). */
  onOpen?: (t: Transaction) => void;
  /** Extra content above the list, under the filters (the review nudge). */
  header?: ReactNode;
}) {
  const today = useToday();
  const currency = useBaseCurrency();
  const desktop = useIsDesktop();
  const { txns, dateOf, lines, isExpenseCategory } = useLedger();
  const ctx = useSearchCtx();
  const cats = useCategoryMap();
  const accounts = useTable('accounts');
  const profile = useDB((s) => s.profile);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [focused, setFocused] = useState(false);
  const [menu, setMenu] = useState<Transaction | null>(null);
  const [forget, setForget] = useState<SavedFilter | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Search runs on a deferred copy of the text, so typing stays instant even on a big ledger.
  const lookup = useDeferredValue(query);
  const searching = lookup.trim() !== '';
  const parsed = useMemo(() => parseQuery(lookup, { currency, today }), [lookup, currency, today]);
  const index = useMemo(() => (searching ? buildIndex(txns, ctx) : null), [searching, txns, ctx]);
  const results = useMemo(() => (index ? runQuery(index, parsed, ctx) : txns), [index, parsed, ctx, txns]);
  const groups = useMemo(() => groupByDay(results, (t) => dateOf.get(t.id)!, lines, isExpenseCategory), [results, dateOf, lines, isExpenseCategory]);
  const totals = useMemo(() => totalsOf(groups), [groups]);
  const reviewCount = useMemo(() => txns.reduce((n, t) => n + (t.needs_review ? 1 : 0), 0), [txns]);
  const filterCount = useMemo(() => parseQuery(query, { currency, today }).terms.filter((t) => t.t !== 'text').length, [query, currency, today]);

  // Days appear a page at a time.
  const [shownDays, setShownDays] = useState(PAGE_DAYS);
  useEffect(() => setShownDays(PAGE_DAYS), [lookup]);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || shownDays >= groups.length) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setShownDays((n) => n + PAGE_DAYS), { rootMargin: '1200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [shownDays, groups.length]);

  // A row that just arrived opens with the collapse animation (the wash follows once the flight lands).
  const seen = useRef<{ ids: Set<string>; query: string } | null>(null);
  const arrived = useMemo(() => {
    const prev = seen.current;
    if (!prev || prev.query !== lookup) return EMPTY;
    const out = new Set<string>();
    for (const t of results) {
      if (!prev.ids.has(t.id) && out.add(t.id).size > 5) return EMPTY;
    }
    return out;
  }, [results, lookup]);
  useLayoutEffect(() => {
    seen.current = { ids: new Set(results.map((t) => t.id)), query: lookup };
  }, [results, lookup]);

  const kind = getToken(query, 'kind');
  const reviewOn = tokenize(query).includes('is:review');
  const saved = profile?.settings.saved_filters ?? [];
  const sameSaved = saved.find((f) => f.query.trim() === query.trim());

  const doDelete = (t: Transaction) => {
    if (!deleteTransaction(t.id)) return;
    haptic('warning');
    toast(`Deleted ${rowTitle(t, t.category_id ? cats.get(t.category_id) : undefined)}`, { action: { label: 'Undo', run: () => undoDelete(t.id) } });
  };
  const edit = (t: Transaction) => openQuickAdd({ editId: t.id });
  const copy = (t: Transaction) => openQuickAdd(duplicatePrefill(t));

  const chip = (on: boolean) =>
    `relative flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-subhead before:absolute before:inset-x-0 before:-inset-y-1 ${on ? 'bg-tint-fill font-semibold text-on-tint' : 'bg-surface font-medium text-ink shadow-[0_0_0_0.5px_var(--color-edge)]'}`;

  const summary = searching
    ? totals.count === 0
      ? null
      : [
          plural(totals.count, 'result'),
          totals.spent ? <Amount key="s" value={totals.spent} size="inherit" tone={false} fraction="never" context="spent" /> : null,
          totals.income ? <Amount key="i" value={totals.income} kind="income" size="inherit" fraction="never" context="received" /> : null,
        ]
    : null;

  return (
    <div>
      {/* Search */}
      <div className="relative">
        <MagnifyingGlass size={18} weight="bold" className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
        <input
          ref={input}
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="Search, or try >500 or #trip"
          aria-label="Search transactions"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="h-11 w-full appearance-none rounded-[14px] bg-surface-2 pr-11 pl-10 text-body outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-tint/40 [&::-webkit-search-cancel-button]:hidden"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              onQuery('');
              input.current?.focus();
            }}
            className="absolute top-1/2 right-1.5 grid size-9 -translate-y-1/2 place-items-center rounded-full text-ink-3"
          >
            <X size={16} weight="bold" aria-hidden />
          </button>
        ) : null}
      </div>
      {focused && !query ? (
        <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto" aria-label="Search shortcuts">
          {HINTS.map((h) => (
            <button
              key={h}
              type="button"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                onQuery(h);
                input.current?.focus();
              }}
              className="num relative h-8 shrink-0 rounded-full bg-surface px-3 text-subhead text-ink-2 shadow-[0_0_0_0.5px_var(--color-edge)] before:absolute before:inset-x-0 before:-inset-y-1.5"
            >
              {h}
            </button>
          ))}
        </div>
      ) : null}

      {/* Quick filters and saved searches */}
      <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Filters">
        {([
          [null, 'All'],
          ['expense', 'Expenses'],
          ['income', 'Income'],
          ['transfer', 'Transfers'],
        ] as const).map(([k, label]) => (
          <button key={label} type="button" aria-pressed={kind === k} onClick={() => onQuery(setToken(query, 'kind', k))} className={chip(kind === k)}>
            {label}
          </button>
        ))}
        {reviewCount || reviewOn ? (
          <button
            type="button"
            aria-pressed={reviewOn}
            onClick={() => onQuery(reviewOn ? tokenize(query).filter((t) => t !== 'is:review').join(' ') : [...tokenize(query), 'is:review'].join(' '))}
            className={chip(reviewOn)}
          >
            To review · {reviewCount}
          </button>
        ) : null}
        <button type="button" onClick={() => setFiltersOpen(true)} className={chip(false)}>
          <SlidersHorizontal size={15} weight="bold" aria-hidden />
          {filterCount ? `Filters · ${filterCount}` : 'Filters'}
        </button>
        {saved.map((f) => (
          <SavedChip key={f.id} filter={f} on={f.query.trim() === query.trim()} cls={chip(f.query.trim() === query.trim())} onUse={() => onQuery(f.query)} onForget={() => setForget(f)} />
        ))}
      </div>

      {header}

      {summary ? (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 px-1 text-footnote text-ink-2" aria-live="polite">
          {summary.filter(Boolean).map((part, i) => (
            <span key={i} className={i ? 'before:mr-2 before:content-["·"]' : ''}>
              {part}
            </span>
          ))}
          {!sameSaved ? (
            <button type="button" onClick={() => setSaving(true)} className="relative ml-auto h-8 font-medium text-tint before:absolute before:-inset-x-2 before:-inset-y-1">
              Save this search
            </button>
          ) : null}
        </p>
      ) : null}

      {selection.active ? (
        <div className="mt-3 flex items-center justify-between px-1 text-subhead">
          <button type="button" className="relative h-9 font-medium text-tint before:absolute before:-inset-2" onClick={() => selection.selectAll(results.map((t) => t.id))}>
            Select all {results.length > 99 ? `${results.length}` : ''}
          </button>
          <button type="button" className="relative h-9 text-ink-2 before:absolute before:-inset-2" onClick={() => selection.selectAll([])}>
            Select none
          </button>
        </div>
      ) : null}

      {/* The list */}
      {txns.length === 0 ? (
        <div className="card mt-4 px-6 py-10 text-center">
          <p className="text-headline font-semibold">Nothing logged yet</p>
          <p className="mx-auto mt-1.5 max-w-[30ch] text-subhead text-ink-2">Tap + to add your first expense. It takes a few seconds.</p>
        </div>
      ) : groups.length === 0 ? (
        <div className="card mt-4 px-6 py-10 text-center">
          <p className="text-headline font-semibold">No matches</p>
          <p className="mx-auto mt-1.5 max-w-[32ch] text-subhead text-ink-2">Nothing fits “{query.trim()}”. Try fewer words, or take a filter off.</p>
          <Button className="mt-5" variant="gray" onClick={() => onQuery('')}>
            Clear search
          </Button>
        </div>
      ) : (
        <div>
          {groups.slice(0, shownDays).map((g) => {
            const label = dayLabel(g.date, today);
            return (
              <section key={g.date} aria-label={label} style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${g.txns.length * 62 + 56}px` }}>
                <header className="flex items-baseline justify-between px-1 pt-5 pb-1.5">
                  <h3 className="text-subhead font-semibold">{label}</h3>
                  <p className="flex items-baseline gap-2 text-footnote text-ink-2">
                    {g.spent ? <Amount value={Math.abs(g.spent)} size="inherit" tone={false} fraction="never" context={g.spent < 0 ? 'refunded' : 'spent'} /> : null}
                    {g.income ? <Amount value={g.income} kind="income" size="inherit" fraction="never" context="received" /> : null}
                  </p>
                </header>
                <ul className="card overflow-hidden px-1 py-1">
                  {g.txns.map((t) => {
                    const row = (
                      <TransactionRow
                        txn={t}
                        category={t.category_id ? cats.get(t.category_id) : undefined}
                        account={t.account_id ? accounts[t.account_id] : undefined}
                        toAccount={t.to_account_id ? accounts[t.to_account_id] : undefined}
                        showTime
                        dateLabel={label}
                        selectMode={selection.active}
                        selected={selection.has(t.id)}
                        onToggle={() => {
                          haptic();
                          selection.toggle(t.id);
                        }}
                        onOpen={desktop ? onOpen : undefined}
                        onMenu={(x) => {
                          haptic();
                          setMenu(x);
                        }}
                        current={currentId === t.id}
                      />
                    );
                    return (
                      <li key={t.id} className={`group relative m-collapse ${arrived.has(t.id) ? 'm-collapse-in' : ''}`}>
                        <div className="m-collapse-box">
                          <SwipeRow
                            disabled={desktop || selection.active}
                            right={isEditable(t) ? { label: 'Duplicate', icon: <Copy size={18} weight="bold" aria-hidden />, className: 'bg-tint-fill text-on-tint', run: () => copy(t) } : undefined}
                            left={{ label: 'Delete', icon: <Trash size={18} weight="bold" aria-hidden />, className: 'bg-bad-fill text-white', run: () => doDelete(t) }}
                          >
                            {row}
                          </SwipeRow>
                        </div>
                        <span aria-hidden className="pointer-events-none absolute right-3 bottom-0 left-[64px] h-[0.5px] bg-hairline group-last:hidden" />
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {shownDays < groups.length ? <div ref={sentinel} className="h-10" aria-hidden /> : <p className="px-1 pt-6 text-center text-footnote text-ink-3">That is everything{searching ? ' that matches' : ''}.</p>}
        </div>
      )}

      <FiltersSheet open={filtersOpen} onClose={() => setFiltersOpen(false)} query={query} onQuery={onQuery} count={results.length} />
      <SaveSearchSheet
        open={saving}
        onClose={() => setSaving(false)}
        suggested={suggestName(query)}
        onSave={(name) => {
          if (addSavedFilter(name, query)) toast(`Saved “${name}”`, { tone: 'info' });
        }}
      />
      <ActionSheet
        open={!!forget}
        onClose={() => setForget(null)}
        title={forget ? `Remove “${forget.name}”?` : undefined}
        actions={[{ label: 'Remove saved search', tone: 'destructive', onSelect: () => forget && removeSavedFilter(forget.id) }]}
      />
      <ActionSheet
        open={!!menu}
        onClose={() => setMenu(null)}
        title={menu ? rowTitle(menu, menu.category_id ? cats.get(menu.category_id) : undefined) : undefined}
        actions={
          menu
            ? [
                ...(menu.needs_review ? [{ label: 'Accept', onSelect: () => acceptReview([menu.id]) }] : []),
                ...(isEditable(menu) ? [{ label: 'Edit', onSelect: () => edit(menu) }, { label: 'Duplicate', onSelect: () => copy(menu) }] : []),
                { label: 'Select', onSelect: () => selection.start(menu.id) },
                { label: 'Delete', tone: 'destructive' as const, onSelect: () => doDelete(menu) },
              ]
            : []
        }
      />
    </div>
  );
}

function SavedChip({ filter, on, cls, onUse, onForget }: { filter: SavedFilter; on: boolean; cls: string; onUse: () => void; onForget: () => void }) {
  // A long press (or right-click) removes it.
  const timer = useRef(0);
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cls}
      onClick={onUse}
      onContextMenu={(e) => {
        e.preventDefault();
        onForget();
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== 'mouse') timer.current = window.setTimeout(onForget, 600);
      }}
      onPointerUp={() => window.clearTimeout(timer.current)}
      onPointerLeave={() => window.clearTimeout(timer.current)}
      aria-label={`Saved search: ${filter.name}. Press and hold to remove.`}
    >
      {filter.name}
    </button>
  );
}

const suggestName = (q: string) => tokenize(q).slice(0, 2).join(' ').replace(/["]/g, '').slice(0, 24);

function SaveSearchSheet({ open, onClose, suggested, onSave }: { open: boolean; onClose: () => void; suggested: string; onSave: (name: string) => void }) {
  const [name, setName] = useState(suggested);
  useEffect(() => {
    if (open) setName(suggested);
  }, [open, suggested]);
  const go = () => {
    if (!name.trim()) return;
    onSave(name);
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Save this search"
      leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
      trailing={
        <SheetButton strong disabled={!name.trim()} onClick={go}>
          Save
        </SheetButton>
      }
    >
      <form
        className="px-4 pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Trip food" maxLength={30} autoFocus enterKeyHint="done" />
        <p className="mt-3 px-1 text-footnote text-ink-2">It appears as a chip under the search box. Press and hold the chip to remove it.</p>
      </form>
    </Sheet>
  );
}
