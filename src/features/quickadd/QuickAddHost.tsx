// Quick Add: the most-used surface, built for one thumb. Amount on a custom keypad (with + − × ÷),
// a category from 8 predictions, Save. Account, payment mode and date sit in a chip row with
// sensible defaults (the last ones used); everything rarer hides under More.
//
// Saving closes the sheet and sends the money on its flight (ui/fx/flyTo.ts) to where it went,
// with a success haptic and an Undo toast. Long-press Save to save and start another.

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowsDownUp, Backspace, CalendarBlank, CaretDown, DotsThreeCircle, SquaresFour, X } from '@phosphor-icons/react';
import { displayExpr, evaluate, exprFromMinor, hasOperator, pressKey, type Key } from '@core/calc.ts';
import { addDays, localMinutesOf } from '@core/dates.ts';
import { fmtRelativeDay } from '@core/format.ts';
import type { Category, TxnKind } from '@core/types.ts';
import { remove, useDB } from '@/data/store';
import { useAccounts, useCategories, useLedger, useModes, useMoneyFormat, useTable, useTimeZone, useToday } from '@/data/hooks';
import { haptic } from '@/lib/haptics';
import { ActionSheet, Sheet } from '@/ui/Sheet';
import { Segmented, Switch } from '@/ui/Controls';
import { CategoryIcon } from '@/ui/CategoryIcon';
import { Glyph } from '@/ui/icons';
import { toast } from '@/ui/Toast';
import { useMoneyText } from '@/ui/Amount';
import { flyTo } from '@/ui/fx/flyTo';
import { closeQuickAdd, useQuickAdd, type QuickAddPrefill } from './store';
import { saveDraft } from './data';

export function QuickAddHost() {
  const { open, session, prefill } = useQuickAdd();
  return (
    <Sheet open={open} onClose={closeQuickAdd} bare size="large">
      <QuickAddForm key={session} prefill={prefill} />
    </Sheet>
  );
}

const KEYS: Key[] = ['1', '2', '3', '+', '4', '5', '6', '−', '7', '8', '9', '×', '.', '0', 'back', '÷'];
const LONG_PRESS_MS = 450;

/** The 8 categories most likely next: how often each was used lately, weighted toward this time of day. */
function usePredicted(kind: TxnKind, categories: Category[]): Category[] {
  const { txns } = useLedger();
  const tz = useTimeZone();
  return useMemo(() => {
    const wanted = kind === 'income' ? 'income' : 'expense';
    const pool = categories.filter((c) => c.kind === wanted);
    const nowMin = localMinutesOf(new Date().toISOString(), tz);
    const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
    const score = new Map<string, number>();
    for (const t of txns) {
      if (t.occurred_at < since) break;
      if (!t.category_id || t.kind !== kind) continue;
      const gap = Math.abs(localMinutesOf(t.occurred_at, tz) - nowMin);
      const near = Math.min(gap, 1440 - gap) <= 120 ? 2 : 1;
      score.set(t.category_id, (score.get(t.category_id) ?? 0) + near);
    }
    return [...pool].sort((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) || a.position - b.position).slice(0, 8);
  }, [txns, tz, kind, categories]);
}

function QuickAddForm({ prefill }: { prefill: QuickAddPrefill | null }) {
  const fmt = useMoneyFormat();
  const tz = useTimeZone();
  const today = useToday();
  const settings = useDB((s) => s.profile?.settings);
  const accounts = useAccounts();
  const modes = useModes();
  const categories = useCategories();
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const payees = useTable('payees');
  const money = useMoneyText();

  const editing = prefill?.editId ? useDB.getState().rows.transactions[prefill.editId] : undefined;
  const defaultAccount = prefill?.account_id ?? settings?.default_account_id ?? accounts.find((a) => a.type === 'bank')?.id ?? accounts[0]?.id ?? null;
  const [kind, setKind] = useState<TxnKind>(prefill?.kind ?? 'expense');
  const [expr, setExpr] = useState(prefill?.amount ? exprFromMinor(prefill.amount, fmt.currency) : '');
  const [categoryId, setCategoryId] = useState<string | null>(prefill?.category_id ?? null);
  const [accountId, setAccountId] = useState<string | null>(defaultAccount);
  const [toAccountId, setToAccountId] = useState<string | null>(prefill?.to_account_id ?? accounts.find((a) => a.id !== defaultAccount)?.id ?? null);
  const [modeId, setModeId] = useState<string | null>(
    prefill?.mode_id ?? settings?.default_mode_id ?? accounts.find((a) => a.id === defaultAccount)?.default_mode_id ?? modes.find((m) => m.key === 'upi')?.id ?? null,
  );
  const [date, setDate] = useState(today);
  const [payee, setPayee] = useState(prefill?.payee ?? '');
  const [note, setNote] = useState(prefill?.note ?? '');
  const [exclude, setExclude] = useState(false);
  const [more, setMore] = useState(false);
  const [picker, setPicker] = useState<null | 'account' | 'to' | 'mode' | 'category'>(null);
  const [nudge, setNudge] = useState<null | 'amount' | 'category'>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const press = useRef<{ timer: number; long: boolean } | null>(null);

  const predicted = usePredicted(kind, categories);
  const shown = useMemo(() => {
    // A chosen category from "All" joins the grid in place of the last prediction.
    if (!categoryId || predicted.some((c) => c.id === categoryId)) return predicted;
    const c = catMap.get(categoryId);
    return c ? [...predicted.slice(0, 7), c] : predicted;
  }, [predicted, categoryId, catMap]);

  const amount = evaluate(expr, fmt.currency);
  const account = accounts.find((a) => a.id === accountId);
  const toAccount = accounts.find((a) => a.id === toAccountId);
  const mode = modes.find((m) => m.id === modeId);

  // Payee suggestions while typing: known payees bring their category and mode with them.
  const suggestions = useMemo(() => {
    const q = payee.trim().toLowerCase();
    if (q.length < 2) return [];
    return Object.values(payees)
      .filter((p) => !p.deleted_at && p.name.toLowerCase().includes(q) && p.name.toLowerCase() !== q)
      .sort((a, b) => b.use_count - a.use_count)
      .slice(0, 3);
  }, [payee, payees]);

  const key = (k: Key) => {
    haptic();
    setNudge(null);
    setExpr((e) => pressKey(e, k, fmt.currency));
  };

  const save = (another: boolean) => {
    if (!amount) {
      setNudge('amount');
      haptic('warning');
      return;
    }
    if (kind !== 'transfer' && !categoryId) {
      setNudge('category');
      haptic('warning');
      return;
    }
    if (kind === 'transfer' && (!accountId || !toAccountId || accountId === toAccountId)) {
      setPicker('to');
      return;
    }
    const from = saveRef.current?.getBoundingClientRect();
    const txn = saveDraft(
      { kind, amount, currency: fmt.currency, category_id: categoryId, account_id: accountId, to_account_id: toAccountId, mode_id: modeId, payee, note, date, exclude_from_budget: exclude },
      { today, timeZone: tz, editId: prefill?.editId },
    );
    haptic('success');
    const cat = categoryId ? catMap.get(categoryId) : undefined;
    const label = `${kind === 'income' ? '+' : kind === 'expense' ? '−' : ''}${money(amount)}${cat ? ` · ${cat.name}` : ''}`;
    if (editing) {
      closeQuickAdd();
      toast('Saved');
      return;
    }
    toast(kind === 'transfer' ? `Moved ${money(amount)}` : `Added ${money(amount)}${cat ? ` · ${cat.name}` : ''}`, {
      action: { label: 'Undo', run: () => remove('transactions', txn.id) },
    });
    if (another) {
      setExpr('');
      setPayee('');
      setNote('');
      setCategoryId(null);
      return;
    }
    closeQuickAdd();
    if (from) {
      // Let the sheet start dropping before the pill takes off.
      window.setTimeout(() => {
        flyTo({
          from,
          to: kind === 'income' ? ['home-accounts', 'tab-activity'] : ['home-total', 'home-recent', 'tab-activity'],
          label,
          color: cat?.color ?? 'gray',
          income: kind === 'income',
        });
      }, 90);
    }
  };

  const dateLabel = date === today ? 'Today' : date === addDays(today, -1) ? 'Yesterday' : fmtRelativeDay(date, today);
  const exprText = expr ? displayExpr(expr, fmt.format) : '0';
  const symbol = money(0).replace(/[\d.,\s]/g, '');

  return (
    <div className="flex max-h-[calc(100dvh-var(--sat)-24px)] flex-col">
      {/* Header: kind and close */}
      <div className="flex items-center gap-2 px-4 pt-1 pb-2">
        <div className="flex-1">
          <Segmented<TxnKind>
            label="Type"
            size="sm"
            value={kind}
            onChange={(v) => {
              haptic();
              setKind(v);
              setCategoryId(null);
              setNudge(null);
            }}
            options={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
              { value: 'transfer', label: 'Transfer' },
            ]}
          />
        </div>
        <button type="button" onClick={closeQuickAdd} aria-label="Close" className="glass-static grid size-9 shrink-0 place-items-center rounded-full text-ink-2">
          <X size={17} weight="bold" aria-hidden />
        </button>
      </div>

      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        {/* Amount */}
        <div className={`px-5 pt-3 pb-1 text-center ${nudge === 'amount' ? 'm-nudge' : ''}`}>
          <p
            className={`num-display truncate leading-none ${expr ? (kind === 'income' ? 'text-income' : 'text-ink') : 'text-ink-3'}`}
            style={{ fontSize: exprText.length > 12 ? '2.25rem' : exprText.length > 8 ? '2.9rem' : '3.6rem' }}
            aria-live="polite"
            aria-label={amount ? money(amount) : 'Amount, empty'}
          >
            <span className="mr-[0.04em] inline-block align-[0.36em] text-[0.5em] font-semibold">{symbol}</span>
            {exprText}
          </p>
          <p className="mt-1.5 h-5 text-subhead text-ink-2">
            {hasOperator(expr) && amount ? `= ${money(amount)}` : nudge === 'amount' ? 'Enter an amount' : ''}
          </p>
        </div>

        {/* Payee / note */}
        {kind !== 'transfer' ? (
          <div className="px-4">
            <input
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              placeholder={kind === 'income' ? 'From (optional)' : 'Where or what (optional)'}
              aria-label="Payee"
              autoComplete="off"
              enterKeyHint="done"
              className="h-11 w-full rounded-[14px] bg-surface-2 px-4 text-center text-body outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-tint/40"
            />
            {suggestions.length ? (
              <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto">
                {suggestions.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      haptic();
                      setPayee(p.name);
                      if (p.category_id && catMap.get(p.category_id)?.kind === (kind === 'income' ? 'income' : 'expense')) setCategoryId(p.category_id);
                      if (p.mode_id) setModeId(p.mode_id);
                      if (p.account_id) setAccountId(p.account_id);
                    }}
                    className="glass-static glass-press h-8 shrink-0 rounded-full px-3 text-subhead"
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
          <div className="mx-4 mt-4 overflow-hidden rounded-[18px] bg-surface-2">
            <AccountPick label="From" account={account} onClick={() => setPicker('account')} />
            <div className="relative h-px bg-hairline">
              <button
                type="button"
                aria-label="Swap accounts"
                onClick={() => {
                  haptic();
                  setAccountId(toAccountId);
                  setToAccountId(accountId);
                }}
                className="glass-static absolute top-1/2 right-4 grid size-8 -translate-y-1/2 place-items-center rounded-full text-ink-2"
              >
                <ArrowsDownUp size={16} weight="bold" aria-hidden />
              </button>
            </div>
            <AccountPick label="To" account={toAccount} onClick={() => setPicker('to')} />
          </div>
        ) : (
          <div className={`px-3 pt-4 ${nudge === 'category' ? 'm-nudge' : ''}`} role="radiogroup" aria-label="Category">
            <div className="grid grid-cols-4 gap-y-1">
              {shown.map((c) => {
                const on = c.id === categoryId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-c={c.color}
                    onClick={() => {
                      haptic();
                      setNudge(null);
                      setCategoryId(on ? null : c.id);
                    }}
                    className={`flex flex-col items-center gap-1.5 rounded-[16px] px-1 py-2 transition-colors duration-150 ${on ? 'bg-[var(--c-soft)]' : 'active:bg-press'}`}
                  >
                    <span className={`rounded-[13px] p-[2px] transition-shadow duration-150 ${on ? 'shadow-[0_0_0_2px_var(--c)]' : ''}`}>
                      <CategoryIcon icon={c.icon} color={c.color} size="md" />
                    </span>
                    <span className={`w-full truncate text-center text-caption ${on ? 'font-semibold text-[var(--c-ink)]' : 'text-ink-2'}`}>{c.name}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-1 flex items-center justify-between px-2">
              <p className={`text-footnote ${nudge === 'category' ? 'font-medium text-warn' : 'text-ink-3'}`}>{nudge === 'category' ? 'Pick a category' : ' '}</p>
              <button type="button" onClick={() => setPicker('category')} className="flex h-9 items-center gap-1 rounded-full px-2 text-subhead font-medium text-tint">
                <SquaresFour size={16} weight="bold" aria-hidden />
                All categories
              </button>
            </div>
          </div>
        )}

        {/* Chips: account, mode, date, more */}
        <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pt-2 pb-3">
          {kind !== 'transfer' ? (
            <Chip onClick={() => setPicker('account')} label={`Account: ${account?.name ?? 'none'}`}>
              {account ? <CategoryIcon icon={account.icon} color={account.color} size="xs" /> : null}
              {account?.name ?? 'Account'}
            </Chip>
          ) : null}
          {kind === 'expense' ? (
            <Chip onClick={() => setPicker('mode')} label={`Paid with: ${mode?.name ?? 'none'}`}>
              {mode ? <Glyph name={mode.icon} size={16} weight="bold" className="text-ink-2" /> : null}
              {mode?.name ?? 'Mode'}
            </Chip>
          ) : null}
          <Chip onClick={() => dateRef.current?.showPicker?.() ?? dateRef.current?.click()} label={`Date: ${dateLabel}`}>
            <CalendarBlank size={16} weight="bold" className="text-ink-2" aria-hidden />
            {dateLabel}
            <input
              ref={dateRef}
              type="date"
              value={date}
              max={today}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="pointer-events-none absolute inset-0 opacity-0"
              tabIndex={-1}
              aria-hidden
            />
          </Chip>
          {kind !== 'transfer' ? (
            <Chip onClick={() => setMore((m) => !m)} label="More options" pressed={more}>
              <DotsThreeCircle size={16} weight="bold" className="text-ink-2" aria-hidden />
              More
            </Chip>
          ) : null}
        </div>
        {more && kind !== 'transfer' ? (
          <div className="mx-4 mb-3 overflow-hidden rounded-[18px] bg-surface-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note"
              aria-label="Note"
              className="h-12 w-full bg-transparent px-4 text-body outline-none placeholder:text-ink-3"
            />
            {kind === 'expense' ? (
              <label className="flex h-12 items-center justify-between gap-3 border-t-[0.5px] border-hairline px-4 text-body">
                Leave out of budget
                <Switch checked={exclude} onChange={setExclude} label="Leave out of budget" />
              </label>
            ) : null}
            <p className="border-t-[0.5px] border-hairline px-4 py-2.5 text-footnote text-ink-3">Split with people, tags, receipt and repeat arrive in the next update.</p>
          </div>
        ) : null}
      </div>

      {/* Keypad and Save: the bottom third, under the thumb */}
      <div className="border-t-[0.5px] border-hairline px-3 pt-3 pb-[max(var(--sab),14px)]">
        <div className="grid grid-cols-4 gap-2" role="group" aria-label="Keypad">
          {KEYS.map((k) => {
            const op = k === '+' || k === '−' || k === '×' || k === '÷';
            return (
              <button
                key={k}
                type="button"
                onClick={() => key(k)}
                onContextMenu={(e) => e.preventDefault()}
                aria-label={k === 'back' ? 'Delete' : k === '−' ? 'minus' : k === '×' ? 'times' : k === '÷' ? 'divided by' : k === '.' ? 'point' : k}
                className={`glass-static glass-press grid h-[52px] place-items-center rounded-[16px] text-[1.45rem] ${op ? 'font-medium text-tint' : 'num-money font-medium'}`}
                onPointerDown={
                  k === 'back'
                    ? (e) => {
                        // Hold delete to clear.
                        const el = e.currentTarget;
                        const t = window.setTimeout(() => {
                          haptic('warning');
                          setExpr('');
                        }, 550);
                        const up = () => window.clearTimeout(t);
                        el.addEventListener('pointerup', up, { once: true });
                        el.addEventListener('pointerleave', up, { once: true });
                      }
                    : undefined
                }
              >
                {k === 'back' ? <Backspace size={24} aria-hidden /> : k}
              </button>
            );
          })}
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
            if (press.current?.long) return;
            save(false);
          }}
          onContextMenu={(e) => e.preventDefault()}
          aria-description="Hold to save and add another"
        >
          {editing ? 'Save changes' : amount ? `Save ${money(amount)}` : 'Save'}
        </button>
      </div>

      <ActionSheet
        open={picker === 'account' || picker === 'to'}
        onClose={() => setPicker(null)}
        title={picker === 'to' ? 'To account' : kind === 'transfer' ? 'From account' : 'Account'}
        actions={accounts.map((a) => ({
          label: a.name,
          icon: <CategoryIcon icon={a.icon} color={a.color} size="sm" />,
          onSelect: () => {
            if (picker === 'to') setToAccountId(a.id);
            else {
              setAccountId(a.id);
              if (a.default_mode_id) setModeId(a.default_mode_id);
            }
          },
        }))}
      />
      <ActionSheet
        open={picker === 'mode'}
        onClose={() => setPicker(null)}
        title="Paid with"
        actions={modes.map((m) => ({ label: m.name, icon: <Glyph name={m.icon} size={20} weight="bold" />, onSelect: () => setModeId(m.id) }))}
      />
      <CategorySheet
        open={picker === 'category'}
        onClose={() => setPicker(null)}
        categories={categories.filter((c) => c.kind === (kind === 'income' ? 'income' : 'expense'))}
        value={categoryId}
        onPick={(id) => {
          setNudge(null);
          setCategoryId(id);
          setPicker(null);
        }}
      />
    </div>
  );
}

function Chip({ children, onClick, label, pressed }: { children: ReactNode; onClick: () => void; label: string; pressed?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic();
        onClick();
      }}
      aria-label={label}
      aria-pressed={pressed}
      className={`glass-static glass-press relative flex h-9 shrink-0 items-center gap-1.5 rounded-full pr-3 pl-2 text-subhead font-medium ${pressed ? 'text-tint' : ''}`}
    >
      {children}
      <CaretDown size={11} weight="bold" className="text-ink-3" aria-hidden />
    </button>
  );
}

function AccountPick({ label, account, onClick }: { label: string; account?: { name: string; icon: string; color: Category['color'] }; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-14 w-full items-center gap-3 px-4 text-left active:bg-press">
      <span className="w-12 text-footnote font-medium text-ink-2">{label}</span>
      {account ? <CategoryIcon icon={account.icon} color={account.color} size="sm" /> : null}
      <span className="flex-1 text-body font-medium">{account?.name ?? 'Choose'}</span>
      <CaretDown size={13} weight="bold" className="text-ink-3" aria-hidden />
    </button>
  );
}

function CategorySheet({
  open,
  onClose,
  categories,
  value,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  value: string | null;
  onPick: (id: string) => void;
}) {
  const parents = categories.filter((c) => !c.parent_id);
  return (
    <Sheet open={open} onClose={onClose} title="Categories" size="large">
      <div className="px-4 pb-6">
        {parents.map((p) => {
          const kids = categories.filter((c) => c.parent_id === p.id);
          return (
            <section key={p.id} className="mt-3">
              <div className="grid grid-cols-4 gap-y-1">
                {[p, ...kids].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      haptic();
                      onPick(c.id);
                    }}
                    aria-pressed={c.id === value}
                    className={`flex flex-col items-center gap-1.5 rounded-[16px] px-1 py-2 ${c.id === value ? 'bg-tint-soft' : 'active:bg-press'}`}
                  >
                    <CategoryIcon icon={c.icon} color={c.color} size="md" soft={c.id !== p.id} />
                    <span className={`w-full truncate text-center text-caption ${c.id === p.id ? 'font-semibold' : 'text-ink-2'}`}>{c.name}</span>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </Sheet>
  );
}

