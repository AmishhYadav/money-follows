// Quick Add: the most-used surface, built for one thumb. Amount on a custom keypad (with + − × ÷),
// a category from 8 predictions, Save: three taps for a typical expense. Account, payment mode and
// date sit in a chip row with the last ones used; rarer things hide under More (note, tags, receipt,
// status, leave out of budget, and the slots other areas add).
//
// Saving closes the sheet and sends the money on its flight (ui/fx/flyTo.ts) to where it went, with
// a success haptic and an Undo toast. Long-press Save (or ⌘Return) to save and start another.

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowsDownUp, CaretDown, DotsThreeCircle, Star, X } from '@phosphor-icons/react';
import { displayExpr, evaluate, exprFromMinor, hasOperator, pressKey, type Key } from '@core/calc.ts';
import { addDays, localMinutesOf, weekdayOf } from '@core/dates.ts';
import { payeeKey } from '@core/text.ts';
import { convert, formatMoney, parseAmount } from '@core/money.ts';
import { suggestCategories, type HistoryItem } from '@core/predict.ts';
import type { Category, Template, Transaction, TxnKind } from '@core/types.ts';
import { useDB } from '@/data/store';
import { useAccounts, useCategories, useLedger, useModes, useMoneyFormat, useNow, useTable, useTimeZone, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { prefersReducedMotion } from '@/lib/platform';
import { ActionSheet } from '@/ui/Sheet';
import { Segmented, Switch } from '@/ui/Controls';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Collapse } from '@/ui/Motion';
import { toast } from '@/ui/Toast';
import { useMoneyText } from '@/ui/Amount';
import { flyTo } from '@/ui/fx/flyTo';
import { closeQuickAdd, markFresh, type QuickAddPrefill } from './store';
import { draftFromPrefill, saveDraft, slotProblem, undoSaved, type Draft } from './data';
import { quickAddSlots, SLOT_KEYS, type SlotKey, type SlotValues } from './slots';
import { Keypad } from './Keypad';
import { CategoryPicker } from './CategoryPicker';
import { AccountChip, AccountSheet, Chip, CurrencyChip, DateChip, ModeChip } from './Chips';
import { useFxRate } from '@/features/settings/fx';
import { privateExpressionText, privateMoneyText, quickAddSpokenAmount } from '@/features/settings/privacy';
import { ReceiptsField, TagsField, type PendingReceipt } from './MoreFields';
import { attachReceipt } from './receipts';
import { prefillFromTemplate, removeTemplate, saveTemplate, templateName, useTemplates } from './templates';
import { useLongPress } from './useLongPress';
import { ClipboardAssist } from '@/features/capture/ClipboardAssist';

const LONG_PRESS_MS = 450;
const predictionHistoryCache = new WeakMap<Transaction[], Map<string, HistoryItem[]>>();

function predictionHistory(
  txns: Transaction[],
  dateOf: Map<string, string>,
  timeZone: string,
  today: string,
  kind: TxnKind,
): HistoryItem[] {
  const wanted = kind === 'income' ? 'income' : 'expense';
  const key = `${timeZone}:${today}:${wanted}`;
  const cachedByKey = predictionHistoryCache.get(txns) ?? new Map<string, HistoryItem[]>();
  const cached = cachedByKey.get(key);
  if (cached) return cached;

  const since = addDays(today, -180);
  const history: HistoryItem[] = [];
  for (const t of txns) {
    const date = dateOf.get(t.id)!;
    if (date < since || history.length >= 800) break;
    if (t.kind !== wanted || !t.category_id) continue;
    history.push({ category_id: t.category_id, hour: Math.floor(localMinutesOf(t.occurred_at, timeZone) / 60), weekday: weekdayOf(date) });
  }

  // Keep only the latest few day/type combinations for this stable ledger snapshot.
  if (cachedByKey.size >= 4) {
    const oldest = cachedByKey.keys().next().value;
    if (oldest) cachedByKey.delete(oldest);
  }
  cachedByKey.set(key, history);
  predictionHistoryCache.set(txns, cachedByKey);
  return history;
}

/** The categories most likely next, ranked by payee memory, then this time and weekday, then frequency. */
function usePredicted(kind: TxnKind, categories: Category[], typed: string): string[] {
  const { txns, dateOf } = useLedger();
  const tz = useTimeZone();
  const today = useToday();
  const now = useNow();
  const payeeRows = useTable('payees');
  const wanted = kind === 'income' ? 'income' : 'expense';
  const pool = useMemo(() => categories.filter((c) => c.kind === wanted).map((c) => c.id), [categories, wanted]);
  const history = useMemo(() => predictionHistory(txns, dateOf, tz, today, kind), [txns, dateOf, tz, today, kind]);
  const payees = useMemo(() => Object.values(payeeRows).filter((p) => !p.deleted_at), [payeeRows]);
  const key = payeeKey(typed);
  return useMemo(
    () => suggestCategories({ payeeKey: key, hour: Math.floor(now.minutes / 60), weekday: now.weekday, history, payees, pool }),
    // `now` ticks each minute; the ranking only needs the hour.
    [key, Math.floor(now.minutes / 60), now.weekday, history, payees, pool],
  );
}

export function QuickAddForm({ prefill }: { prefill: QuickAddPrefill | null }) {
  const fmt = useMoneyFormat();
  const tz = useTimeZone();
  const today = useToday();
  const settings = useDB((s) => s.profile?.settings);
  const accounts = useAccounts();
  const modes = useModes();
  const categories = useCategories();
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const payees = useTable('payees');
  const templates = useTemplates();
  const money = useMoneyText();
  const hideAmounts = usePrefs((s) => s.hideAmounts);

  // The starting values, resolved once per open.
  const [{ draft: start, editing, source }] = useState(() => {
    const txns = useDB.getState().rows.transactions;
    const firstAccount = accounts.find((a) => a.type === 'bank')?.id ?? accounts[0]?.id ?? null;
    const accountId = settings?.default_account_id && accounts.some((a) => a.id === settings.default_account_id) ? settings.default_account_id : firstAccount;
    const modeId =
      settings?.default_mode_id ?? accounts.find((a) => a.id === accountId)?.default_mode_id ?? modes.find((m) => m.key === 'upi')?.id ?? null;
    const draft = draftFromPrefill(prefill, {
      today,
      timeZone: tz,
      baseCurrency: fmt.currency,
      txns,
      travelCurrency: settings?.travel_currency,
      defaults: { accountId, toAccountId: accounts.find((a) => a.id !== accountId)?.id ?? null, modeId },
    });
    return { draft, editing: !!(prefill?.editId && txns[prefill.editId]), source: sourceOf(prefill, txns) };
  });

  const [kind, setKind] = useState<TxnKind>(start.kind);
  const [expr, setExpr] = useState(start.amount ? exprFromMinor(start.amount, start.currency) : '');
  const [categoryId, setCategoryId] = useState<string | null>(start.category_id);
  const [accountId, setAccountId] = useState<string | null>(start.account_id);
  const [toAccountId, setToAccountId] = useState<string | null>(start.to_account_id);
  const [modeId, setModeId] = useState<string | null>(start.mode_id);
  const [date, setDate] = useState(start.date);
  const [currency, setCurrency] = useState(start.currency);
  const [payee, setPayee] = useState(start.payee);
  const [note, setNote] = useState(start.note);
  const [tags, setTags] = useState<string[]>(start.tags ?? []);
  const [status, setStatus] = useState<'cleared' | 'pending'>(start.status ?? 'cleared');
  const [exclude, setExclude] = useState(start.exclude_from_budget);
  const [receipts, setReceipts] = useState<PendingReceipt[]>([]);
  const [slotValues, setSlotValues] = useState<SlotValues>(() => {
    const out: SlotValues = {};
    for (const key of SLOT_KEYS) {
      const v = quickAddSlots[key]?.initial?.(source, prefill);
      if (v !== undefined && v !== null) out[key] = v;
    }
    return out;
  });
  const [more, setMore] = useState(
    Boolean(
      (editing && (start.note || start.tags?.length || start.exclude_from_budget || start.status === 'pending')) ||
        slotValues.lines != null ||
        slotValues.repeat != null ||
        slotValues.goal != null,
    ),
  );
  const [picker, setPicker] = useState<null | 'account' | 'to'>(null);
  const [nudge, setNudge] = useState<null | 'amount' | 'category'>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [forget, setForget] = useState<Template | null>(null);
  const picked = useRef(Boolean(prefill?.category_id) || editing);
  const saveRef = useRef<HTMLButtonElement>(null);
  const morePanel = useRef<HTMLDivElement>(null);
  const press = useRef<{ timer: number; long: boolean } | null>(null);

  const fx = useFxRate(currency, date, fmt.currency);
  const amount = evaluate(expr, currency);

  // A transfer between accounts in different currencies records what arrives, never a silent guess.
  const fromCurrency = accounts.find((a) => a.id === accountId)?.currency ?? currency;
  const toCurrency = accounts.find((a) => a.id === toAccountId)?.currency ?? fromCurrency;
  const crossCurrency = kind === 'transfer' && !!accountId && !!toAccountId && fromCurrency !== toCurrency;
  const transferFx = useFxRate(fromCurrency, date, toCurrency);
  const toAmountInput = useRef<HTMLInputElement>(null);
  const [toAmountText, setToAmountText] = useState(() => {
    const startTo = accounts.find((a) => a.id === start.to_account_id)?.currency;
    return start.to_amount && startTo ? exprFromMinor(start.to_amount, startTo) : '';
  });
  // A stored amount (editing) holds only while the amount and accounts it was for are unchanged.
  const [toAmountTouched, setToAmountTouched] = useState(false);
  const keepToText = toAmountTouched || ((amount ?? 0) === start.amount && accountId === start.account_id && toAccountId === start.to_account_id);
  const shownToText = keepToText ? toAmountText : '';
  const typedToAmount = crossCurrency && shownToText.trim() ? parseAmount(shownToText, toCurrency) : null;
  const estimatedToAmount =
    crossCurrency && amount && transferFx.rate && transferFx.rate > 0 ? convert(amount, transferFx.rate, fromCurrency, toCurrency) : null;
  const toAmount = crossCurrency ? (typedToAmount && typedToAmount > 0 ? typedToAmount : estimatedToAmount) : null;
  const fxRate = editing && currency === start.currency && date === start.date ? start.fx_rate ?? fx.rate ?? undefined : fx.rate ?? undefined;
  const needsFxRate = currency.toUpperCase() !== fmt.currency.toUpperCase() && !(Number.isFinite(fxRate) && (fxRate ?? 0) > 0);
  const account = accounts.find((a) => a.id === accountId);
  const toAccount = accounts.find((a) => a.id === toAccountId);
  const predicted = usePredicted(kind, categories, payee);

  const draft: Draft = {
    kind,
    amount: amount ?? 0,
    currency,
    fx_rate: fxRate,
    category_id: categoryId,
    account_id: accountId,
    to_account_id: toAccountId,
    to_amount: toAmount,
    mode_id: modeId,
    payee,
    note,
    date,
    exclude_from_budget: exclude,
    tags,
    status,
    goal_id: start.goal_id,
    group_id: start.group_id,
    slots: slotValues,
  };

  // Known payees: suggestions while typing, and an exact match brings its category and mode.
  const known = useMemo(() => Object.values(payees).filter((p) => !p.deleted_at), [payees]);
  const suggestions = useMemo(() => {
    const q = payee.trim().toLowerCase();
    if (q.length < 2) return [];
    return known
      .filter((p) => p.name.toLowerCase().includes(q) && p.name.toLowerCase() !== q)
      .sort((a, b) => b.use_count - a.use_count)
      .slice(0, 3);
  }, [payee, known]);

  const applyPayee = (p: (typeof known)[number]) => {
    const wanted = kind === 'income' ? 'income' : 'expense';
    if (p.category_id && catMap.get(p.category_id)?.kind === wanted) setCategoryId(p.category_id);
    if (kind === 'expense') {
      if (p.mode_id) setModeId(p.mode_id);
      if (p.account_id) setAccountId(p.account_id);
    }
  };

  useEffect(() => {
    // A typed payee that matches a saved one fills the category unless one was chosen by hand.
    const key = payeeKey(payee);
    if (!key || picked.current || kind === 'transfer') return;
    const hit = known.find((p) => p.match_key === key);
    if (hit?.category_id && catMap.get(hit.category_id)?.kind === (kind === 'income' ? 'income' : 'expense')) {
      setCategoryId(hit.category_id);
      if (kind === 'expense' && hit.mode_id) setModeId(hit.mode_id);
    }
  }, [payee, known, catMap, kind]);

  const press1 = (k: Key) => {
    haptic();
    setNudge(null);
    setExpr((e) => pressKey(e, k, currency));
  };

  const applyTemplate = (t: Template) => {
    haptic();
    const p = prefillFromTemplate(t);
    setKind(t.kind);
    if (p.amount) setExpr(exprFromMinor(p.amount, currency));
    setCategoryId(p.category_id ?? null);
    if (p.account_id) setAccountId(p.account_id);
    setToAccountId(p.to_account_id ?? toAccountId);
    setModeId(p.mode_id ?? null);
    setPayee(p.payee ?? '');
    setNote(p.note ?? '');
    setTags(p.tags ?? []);
    picked.current = true;
    setNudge(null);
  };

  const save = (another: boolean) => {
    if (!amount) {
      setNudge('amount');
      haptic('warning');
      return;
    }
    const hasCategoryLines = Array.isArray(slotValues.lines) && slotValues.lines.length > 0;
    if (kind !== 'transfer' && !categoryId && !hasCategoryLines) {
      setNudge('category');
      haptic('warning');
      return;
    }
    if (kind === 'transfer' && (!accountId || !toAccountId || accountId === toAccountId)) {
      setPicker(!accountId || accountId === toAccountId ? 'account' : 'to');
      haptic('warning');
      return;
    }
    if (needsFxRate) {
      if (!fx.loading) void fx.refresh();
      haptic('warning');
      return;
    }
    if (crossCurrency && !toAmount) {
      // The caption under the field already says why; take the user there.
      toAmountInput.current?.focus();
      haptic('warning');
      return;
    }
    const issue = slotProblem(draft);
    if (issue) {
      setProblem(issue);
      setMore(true);
      haptic('warning');
      return;
    }
    const from = saveRef.current?.getBoundingClientRect();
    const saved = saveDraft(draft, { today, timeZone: tz, editId: prefill?.editId });
    const txn = saved.txn;
    haptic('success');
    for (const r of receipts) {
      attachReceipt(txn.id, r.file)
        .then((res) => res === 'queued' && toast('Receipt kept on this device. It uploads when you are back online.', { tone: 'info' }))
        .catch(() => toast('A receipt could not be added. Open the transaction to try again.', { tone: 'error' }));
    }
    const cat = categoryId ? catMap.get(categoryId) : undefined;
    const amountLabel = privateMoneyText(amount, currency, fmt.format, hideAmounts);
    const sign = kind === 'income' ? '+' : kind === 'expense' ? '−' : '';
    const label = `${sign}${amountLabel}${cat ? ` · ${cat.name}` : ''}`;
    if (editing) {
      closeQuickAdd();
      markFresh(txn.id);
      toast('Saved', { action: { label: 'Undo', run: () => undoSaved(saved) } });
      return;
    }
    toast(kind === 'transfer' ? `Moved ${amountLabel}` : `Added ${amountLabel}${cat ? ` · ${cat.name}` : ''}`, {
      action: { label: 'Undo', run: () => undoSaved(saved) },
    });
    if (another) {
      // Start the next one: account, mode and date stay.
      setExpr('');
      setPayee('');
      setNote('');
      setTags([]);
      setReceipts([]);
      setSlotValues({});
      setCategoryId(null);
      setProblem(null);
      picked.current = false;
      markFresh(txn.id);
      return;
    }
    closeQuickAdd();
    if (from) {
      // Let the sheet start dropping before the pill takes off, then wash the new row where it lands.
      window.setTimeout(() => {
        flyTo({
          from,
          to: kind === 'income' ? ['home-accounts', 'tab-activity'] : ['home-total', 'home-recent', 'tab-activity'],
          label,
          color: cat?.color ?? 'gray',
          income: kind === 'income',
        }).then(() => markFresh(txn.id));
      }, 90);
    } else markFresh(txn.id);
  };

  // Mac keyboard: type the amount, Return saves, ⌘Return saves and adds another.
  const onKeyDown = (e: globalThis.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const typing = t.closest('input, textarea, select, [contenteditable="true"]');
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save(true);
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const map: Record<string, Key> = { '*': '×', x: '×', X: '×', '/': '÷', '-': '−', '+': '+', '.': '.', Backspace: 'back' };
    const k = /^\d$/.test(e.key) ? (e.key as Key) : map[e.key];
    if (k) {
      e.preventDefault();
      press1(k);
    } else if (e.key === 'Enter' && (t.tagName !== 'BUTTON' || t.getAttribute('role') === 'radio')) {
      e.preventDefault();
      save(false);
    }
  };

  // The sheet's dialog owns focus, so keys are read from the document while this form is the top dialog.
  const keyHandler = useRef(onKeyDown);
  keyHandler.current = onKeyDown;
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if (document.querySelectorAll('dialog[open]').length === 1) keyHandler.current(e);
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, []);

  const exprText = expr ? displayExpr(expr, fmt.format) : '0';
  const symbol = formatMoney(0, { currency, format: fmt.format }).replace(/[\d.,\s]/g, '');
  const amountLabel = amount ? privateMoneyText(amount, currency, fmt.format, hideAmounts) : '';
  const displayedAmount = privateExpressionText(exprText, Boolean(expr), hideAmounts);
  const spokenAmount = quickAddSpokenAmount(amount, currency, hideAmounts, Boolean(expr));
  const convertedAmount = amount && fxRate ? convert(amount, fxRate, currency, fmt.currency) : 0;
  const wantedKind = kind === 'income' ? 'income' : 'expense';
  const split = quickAddSlots.split;

  return (
    <div role="group" aria-label="Quick Add" className="flex max-h-[calc(100dvh-var(--sat)-24px)] flex-col">
      {/* Header: kind and close. It clears the grabber the sheet draws above. */}
      <div className="flex items-center gap-2 px-4 pt-1 pb-2">
        <div className="flex-1">
          <Segmented<TxnKind>
            label="Type"
            size="sm"
            value={kind}
            onChange={(v) => {
              setKind(v);
              if (v === 'transfer') setCurrency(account?.currency ?? fmt.currency);
              setCategoryId(null);
              picked.current = false;
              setNudge(null);
            }}
            options={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
              { value: 'transfer', label: 'Transfer' },
            ]}
          />
        </div>
        <button type="button" onClick={closeQuickAdd} aria-label="Close" className="glass-static relative grid size-9 shrink-0 place-items-center rounded-full text-ink-2 before:absolute before:-inset-1">
          <X size={17} weight="bold" aria-hidden />
        </button>
      </div>

      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        <div className="px-4 pt-2">
          <ClipboardAssist />
        </div>
        {/* Amount */}
        <div className={`px-5 pt-2 pb-1 text-center ${nudge === 'amount' ? 'm-nudge' : ''}`}>
          <p
            className={`num-display max-w-full px-1 leading-tight [overflow-wrap:anywhere] ${expr ? (kind === 'income' ? 'text-income' : 'text-ink') : 'text-ink-3'}`}
            style={{ fontSize: exprText.length > 12 ? '2.25rem' : exprText.length > 8 ? '2.9rem' : '3.6rem' }}
            aria-live="polite"
            aria-label={spokenAmount}
          >
            <span className="mr-[0.04em] inline-block align-[0.36em] text-[0.5em] font-semibold">{symbol}</span>
            {displayedAmount}
          </p>
          <p className="mt-1 min-h-5 text-subhead text-ink-2" role={needsFxRate ? (fx.loading ? 'status' : 'alert') : nudge === 'amount' ? 'alert' : undefined}>
            {needsFxRate
              ? fx.loading
                ? 'Loading exchange rate…'
                : <>
                    Exchange rate unavailable.{' '}
                    <button type="button" className="font-semibold text-tint underline underline-offset-2" onClick={() => void fx.refresh()}>
                      Try again
                    </button>
                  </>
              : hasOperator(expr) && amount
                ? `= ${amountLabel}`
                : nudge === 'amount'
                  ? 'Enter an amount'
                  : amount && currency.toUpperCase() !== fmt.currency.toUpperCase()
                    ? `≈ ${money(convertedAmount)}${fxRate ? ` · 1 ${currency} = ${Number(fxRate.toFixed(4))} ${fmt.currency}${fx.source === 'fallback' ? ' · reference rate' : ''}${fx.refreshError ? ' · refresh failed' : ''}` : ''}`
                    : ''}
          </p>
        </div>

        {/* Favourites */}
        {templates.length && !editing ? (
          <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-3" role="group" aria-label="Favourites">
            {templates.map((t) => (
              <TemplateChip key={t.id} template={t} money={money} onUse={() => applyTemplate(t)} onForget={() => setForget(t)} />
            ))}
          </div>
        ) : null}

        {/* Payee */}
        {kind !== 'transfer' ? (
          <div className="px-4">
            <input
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              placeholder={kind === 'income' ? 'From (optional)' : 'Where or what (optional)'}
              aria-label="Payee"
              autoComplete="off"
              enterKeyHint="done"
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              className="h-11 w-full rounded-[14px] bg-surface-2 px-4 text-center text-body outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-tint/40"
            />
            {suggestions.length ? (
              <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto" aria-label="Known payees">
                {suggestions.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      haptic();
                      setPayee(p.name);
                      picked.current = false;
                      applyPayee(p);
                    }}
                    className="glass-static glass-press relative h-8 shrink-0 rounded-full px-3 text-subhead before:absolute before:inset-x-0 before:-inset-y-1.5"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Category grid, or the two accounts of a transfer */}
        {kind === 'transfer' ? (
          <div className="mx-4 mt-4 divide-y-[0.5px] divide-hairline overflow-hidden rounded-[18px] bg-surface-2">
            <div>
              <AccountRow label="From" account={account} onClick={() => setPicker('account')} />
              <div className="relative h-px bg-hairline">
                <button
                  type="button"
                  aria-label="Swap accounts"
                  onClick={() => {
                    haptic();
                    setAccountId(toAccountId);
                    setToAccountId(accountId);
                    const nextAccount = accounts.find((a) => a.id === toAccountId);
                    if (nextAccount) setCurrency(nextAccount.currency);
                  }}
                  className="glass-static absolute top-1/2 right-4 grid size-8 -translate-y-1/2 place-items-center rounded-full text-ink-2 before:absolute before:-inset-2"
                >
                  <ArrowsDownUp size={16} weight="bold" aria-hidden />
                </button>
              </div>
              <AccountRow label="To" account={toAccount} onClick={() => setPicker('to')} />
            </div>
            {crossCurrency ? (
              <div className="px-4 py-2.5">
                <label className="flex min-h-11 items-center gap-3">
                  <span className="w-24 shrink-0 text-footnote font-medium text-ink-2">Arrives as</span>
                  <span className="num-money text-body text-ink-2" aria-hidden>
                    {formatMoney(0, { currency: toCurrency, format: fmt.format }).replace(/[\d.,\s]/g, '')}
                  </span>
                  <input
                    ref={toAmountInput}
                    value={hideAmounts && shownToText ? '••••' : shownToText}
                    onChange={(e) => {
                      setToAmountTouched(true);
                      setToAmountText(e.target.value.replace(/[^\d.,]/g, ''));
                    }}
                    readOnly={hideAmounts}
                    inputMode="decimal"
                    enterKeyHint="done"
                    autoComplete="off"
                    aria-label={`Amount that arrives in ${toAccount?.name ?? toCurrency}`}
                    placeholder={hideAmounts ? '••••' : estimatedToAmount ? exprFromMinor(estimatedToAmount, toCurrency) : '0'}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    className="num-money min-w-0 flex-1 bg-transparent text-right text-body outline-none placeholder:text-ink-3"
                  />
                </label>
                <p className="text-right text-caption text-ink-3">
                  {typedToAmount
                    ? 'The exact amount you entered'
                    : transferFx.rate
                      ? `Estimate at 1 ${fromCurrency} = ${Number(transferFx.rate.toFixed(4))} ${toCurrency}${transferFx.source === 'fallback' ? ' (reference rate)' : ''}. Type the real amount if you know it.`
                      : 'No exchange rate yet. Type the amount that arrived.'}
                </p>
              </div>
            ) : null}
            <SlotField slotKey="goal" draft={draft} amount={amount ?? 0} value={slotValues.goal} onChange={(v) => setSlotValues((s) => ({ ...s, goal: v }))} />
          </div>
        ) : (
          <CategoryPicker
            kind={wantedKind}
            value={categoryId}
            suggestions={predicted}
            nudge={nudge === 'category'}
            onChange={(id) => {
              picked.current = true;
              setNudge(null);
              setCategoryId(id);
            }}
          />
        )}

        {/* The split, once it has a value, stays in view */}
        {split && slotValues.split != null && kind === 'expense' ? (
          <div className="mx-4 mb-3 overflow-hidden rounded-[18px] bg-surface-2">
            <split.Field draft={draft} amount={amount ?? 0} value={slotValues.split} onChange={(v) => setSlotValues((s) => ({ ...s, split: v }))} />
          </div>
        ) : null}

        <div ref={morePanel}>
        <Collapse show={more && kind !== 'transfer'}>
          <div className="mx-4 mb-3 divide-y-[0.5px] divide-hairline overflow-hidden rounded-[18px] bg-surface-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note"
              aria-label="Note"
              className="h-12 w-full bg-transparent px-4 text-body outline-none placeholder:text-ink-3"
            />
            <TagsField value={tags} onChange={setTags} />
            <ReceiptsField value={receipts} onChange={setReceipts} />
            <div className="flex min-h-12 items-center justify-between gap-3 px-4 py-1.5">
              <span className="text-body">Status</span>
              <div className="w-44">
                <Segmented<'cleared' | 'pending'>
                  label="Status"
                  size="sm"
                  value={status}
                  onChange={setStatus}
                  options={[
                    { value: 'cleared', label: 'Cleared' },
                    { value: 'pending', label: 'Pending' },
                  ]}
                />
              </div>
            </div>
            {kind === 'expense' ? (
              <label className="flex min-h-12 items-center justify-between gap-3 px-4 text-body">
                Leave out of budget
                <Switch checked={exclude} onChange={setExclude} label="Leave out of budget" />
              </label>
            ) : null}
            {SLOT_KEYS.filter((key) => quickAddSlots[key] && !(key === 'split' && slotValues.split != null && kind === 'expense')).map((key) => (
              <SlotField key={key} slotKey={key} draft={draft} amount={amount ?? 0} value={slotValues[key]} onChange={(v) => setSlotValues((s) => ({ ...s, [key]: v }))} />
            ))}
            {problem ? (
              <p className="px-4 py-3 text-subhead font-medium text-warn" role="alert">
                {problem}
              </p>
            ) : null}
            {!editing ? (
              <button
                type="button"
                disabled={!amount && !payee.trim()}
                onClick={() => {
                  const name = templateName(draft, (categoryId && catMap.get(categoryId)?.name) || (kind === 'income' ? 'Income' : 'Expense'));
                  saveTemplate(draft, name, templates.length);
                  haptic('success');
                  toast(`Saved “${name}” as a favourite`, { tone: 'info' });
                }}
                className="flex h-12 w-full items-center gap-2 px-4 text-body font-medium text-tint disabled:opacity-40"
              >
                <Star size={18} weight="bold" aria-hidden />
                Save as favourite
              </button>
            ) : null}
          </div>
        </Collapse>
        </div>
      </div>

      {/* Keypad and Save: the bottom third, under the thumb */}
      <div className="border-t-[0.5px] border-hairline px-3 pt-3 pb-[max(var(--sab),14px)]">
        {/* Chips: account, mode, date, more. They stay in view above the keypad. */}
        <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-4 pb-3" role="group" aria-label="Details">
          {kind !== 'transfer' ? <AccountChip value={accountId} onChange={(id) => {
            setAccountId(id);
            const dm = accounts.find((a) => a.id === id)?.default_mode_id;
            if (dm) setModeId(dm);
          }} /> : null}
          {kind === 'expense' ? <ModeChip value={modeId} onChange={setModeId} /> : null}
          {kind !== 'transfer' ? <CurrencyChip value={currency} onChange={setCurrency} /> : null}
          <DateChip value={date} today={today} onChange={setDate} />
          {kind !== 'transfer' ? (
            <Chip
              onClick={() => {
                setMore((m) => !m);
                // The panel opens above the keypad; bring it into view.
                window.setTimeout(() => morePanel.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }), 80);
              }}
              label="More options"
              pressed={more}
              caret={false}
            >
              <DotsThreeCircle size={16} weight="bold" className="text-ink-2" aria-hidden />
              More
            </Chip>
          ) : null}
        </div>

        {/* On a short screen the open More panel needs the room: the keypad steps aside until it is closed. */}
        <div className={more && kind !== 'transfer' ? '[@media(max-height:720px)]:hidden' : ''}>
        <Keypad
          onKey={(k) => {
            if (k === 'clear') {
              setExpr('');
              return;
            }
            press1(k);
          }}
        />
        </div>
        <button
          ref={saveRef}
          type="button"
          className="pressable mt-3 flex h-[54px] w-full items-center justify-center rounded-full bg-tint-fill text-headline font-semibold text-on-tint"
          onPointerDown={() => {
            const p = { timer: 0, long: false };
            p.timer = window.setTimeout(() => {
              p.long = true;
              save(true);
            }, LONG_PRESS_MS);
            press.current = p;
          }}
          onPointerUp={() => press.current && window.clearTimeout(press.current.timer)}
          onPointerLeave={() => press.current && window.clearTimeout(press.current.timer)}
          onClick={() => {
            if (press.current?.long) {
              press.current = null;
              return;
            }
            save(false);
          }}
          onContextMenu={(e) => e.preventDefault()}
          aria-description={editing ? undefined : 'Hold to save and add another'}
        >
          {editing ? 'Save changes' : amount ? `Save ${amountLabel}` : 'Save'}
        </button>
      </div>

      <AccountSheet
        open={picker === 'account' || picker === 'to'}
        onClose={() => setPicker(null)}
        title={picker === 'to' ? 'To account' : 'From account'}
        exclude={picker === 'to' ? accountId : toAccountId}
        onPick={(id) => {
          if (picker === 'to') setToAccountId(id);
          else {
            setAccountId(id);
            if (kind === 'transfer') setCurrency(accounts.find((a) => a.id === id)?.currency ?? fmt.currency);
          }
        }}
      />
      <ActionSheet
        open={!!forget}
        onClose={() => setForget(null)}
        title={forget ? `Remove “${forget.name}”?` : undefined}
        message="It leaves your favourites. Transactions you already saved stay."
        actions={[
          {
            label: 'Remove favourite',
            tone: 'destructive',
            onSelect: () => {
              if (forget) removeTemplate(forget.id);
            },
          },
        ]}
      />
    </div>
  );
}

function sourceOf(prefill: QuickAddPrefill | null, txns: Record<string, import('@core/types.ts').Transaction>) {
  const id = prefill?.editId ?? prefill?.duplicateOf;
  return id ? txns[id] : undefined;
}

function SlotField({ slotKey, draft, amount, value, onChange }: { slotKey: SlotKey; draft: Draft; amount: number; value: unknown; onChange: (v: unknown) => void }) {
  const slot = quickAddSlots[slotKey];
  if (!slot) return null;
  return <slot.Field draft={draft} amount={amount} value={value ?? null} onChange={onChange} />;
}

function TemplateChip({ template, money, onUse, onForget }: { template: Template; money: (n: number) => string; onUse: () => void; onForget: () => void }) {
  const { swallowClick, ...press } = useLongPress(onForget);
  return (
    <button
      type="button"
      {...press}
      onClick={(e) => {
        swallowClick(e);
        if (!e.defaultPrevented) onUse();
      }}
      aria-label={`Favourite: ${template.name}${template.amount ? `, ${money(template.amount)}` : ''}. Press and hold to remove.`}
      className="glass-static glass-press relative flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-subhead font-medium select-none before:absolute before:inset-x-0 before:-inset-y-1"
    >
      <Star size={13} weight="fill" className="text-ink-3" aria-hidden />
      {template.name}
      {template.amount ? <span className="num-money font-normal text-ink-2">{money(template.amount)}</span> : null}
    </button>
  );
}

function AccountRow({ label, account, onClick }: { label: string; account?: { name: string; icon: string; color: Category['color'] }; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-14 w-full items-center gap-3 px-4 text-left active:bg-press">
      <span className="w-12 text-footnote font-medium text-ink-2">{label}</span>
      {account ? <CategoryIcon icon={account.icon} color={account.color} size="sm" /> : null}
      <span className="flex-1 text-body font-medium">{account?.name ?? 'Choose'}</span>
      <CaretDown size={13} weight="bold" className="text-ink-3" aria-hidden />
    </button>
  );
}
