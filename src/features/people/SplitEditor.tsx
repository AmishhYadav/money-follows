// The split editor: who paid, who shares, and how the bill divides (equally, by exact amounts,
// percentages, shares, or item by item with tax and tip shared in proportion). It edits a
// `SplitDraft` (core/splits.ts) and hands it back on Done; the numbers always come from core.

import { useMemo, useState } from 'react';
import { CaretRight, Plus, Trash, UsersThree, WarningCircle, X } from '@phosphor-icons/react';
import { allocate, parseAmount } from '@core/money.ts';
import { ME, percentLeft, splitAmount, type SplitDraft, type SplitItem, type SplitMethod, type SplitProblem } from '@core/splits.ts';
import type { Minor } from '@core/types.ts';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { Amount, useMoneyText } from '@/ui/Amount';
import { Button } from '@/ui/Button';
import { Sheet, SheetButton } from '@/ui/Sheet';
import { Collapse } from '@/ui/Motion';
import { minorToText, NativeSelect } from '../accounts/Form';
import { useGroups, useMemberMap } from '../groups/data';
import { usePersonMap } from './data';
import { PersonAvatar, type AvatarPerson } from './PersonAvatar';
import { PersonMultiPicker, PersonPicker } from './PersonPicker';

const METHODS: Array<{ value: SplitMethod; label: string }> = [
  { value: 'equal', label: 'Equally' },
  { value: 'exact', label: 'Amounts' },
  { value: 'percent', label: 'Percent' },
  { value: 'shares', label: 'Shares' },
  { value: 'items', label: 'By item' },
];

// ─── what to say ────────────────────────────────────────────────────────────

/** The words for a problem that blocks Save. `money` formats minor units. */
export function describeSplitProblem(problem: SplitProblem, diff: Minor, money: (n: Minor) => string): string {
  switch (problem) {
    case 'no-people':
      return 'Choose who to split with.';
    case 'duplicate':
      return 'Someone is in the split twice.';
    case 'no-total':
      return 'Enter the amount first.';
    case 'exact-mismatch':
      return diff > 0 ? `${money(diff)} still to share out.` : `The amounts are ${money(-diff)} over the total.`;
    case 'percent-mismatch':
      return 'The percentages need to add up to 100%.';
    case 'no-weights':
      return 'Give at least one person a share.';
    case 'no-items':
      return 'Add the items on the bill.';
    case 'item-unshared':
      return 'Every item needs someone to share it.';
    case 'items-over':
      return 'The items come to more than the total.';
  }
}

/** A draft that splits nothing: only the owner, who paid. */
export const isNoSplit = (d: SplitDraft) => d.people.length === 1 && d.people[0] === ME && d.paidBy === ME;

// ─── editor state ───────────────────────────────────────────────────────────

interface ItemState {
  id: string;
  name: string;
  amountText: string;
  people: string[];
}

type Texts = Record<SplitMethod, Record<string, string>>;

interface State {
  method: SplitMethod;
  people: string[];
  paidBy: string;
  group_id: string | null;
  texts: Texts;
  items: ItemState[];
}

const emptyTexts = (): Texts => ({ equal: {}, exact: {}, percent: {}, shares: {}, items: {} });
const uid = () => crypto.randomUUID();

function initState(value: SplitDraft | null, currency: string): State {
  const texts = emptyTexts();
  if (!value) return { method: 'equal', people: [ME], paidBy: ME, group_id: null, texts, items: [] };
  for (const p of value.people) {
    const v = value.values[p];
    if (v === undefined) continue;
    if (value.method === 'exact' || value.method === 'percent') texts[value.method][p] = minorToText(v, value.method === 'exact' ? currency : 'INR');
    else if (value.method === 'shares') texts.shares[p] = String(v);
  }
  return {
    method: value.method,
    people: value.people,
    paidBy: value.paidBy,
    group_id: value.group_id,
    texts,
    items: value.items.map((i) => ({ id: i.id, name: i.name, amountText: minorToText(i.amount, currency), people: i.people })),
  };
}

/** The numbers the typed text stands for. One blank row in Amounts or Percent takes whatever is left. */
function valuesFor(method: SplitMethod, people: string[], texts: Record<string, string>, total: Minor, currency: string): Record<string, number> {
  if (method === 'shares') return Object.fromEntries(people.map((p) => [p, Number.isFinite(Number(texts[p])) && texts[p]?.trim() ? Math.max(0, Number(texts[p])) : 0]));
  if (method !== 'exact' && method !== 'percent') return {};
  const parse = (t: string | undefined) => (t?.trim() ? parseAmount(t, method === 'exact' ? currency : 'INR') : null);
  const typed = people.map((p) => parse(texts[p]));
  const values = Object.fromEntries(people.map((p, i) => [p, Math.max(0, typed[i] ?? 0)]));
  const blanks = people.filter((_, i) => typed[i] === null);
  if (blanks.length === 1) {
    const used = people.reduce((a, p) => a + values[p], 0);
    const left = (method === 'exact' ? total : 10_000) - used;
    if (left > 0) values[blanks[0]] = left;
  }
  return values;
}

// ─── pieces ─────────────────────────────────────────────────────────────────

const inputClass =
  'num-money h-9 min-w-0 rounded-[10px] bg-surface-2 px-2.5 text-right text-[max(16px,1rem)] outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-tint/40';

function NumberInput({ value, onChange, label, placeholder, suffix, prefix, width = 'w-24', money = false }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; suffix?: string; prefix?: string; width?: string; money?: boolean }) {
  // Money stays editable under Hide amounts, but its digits and hint draw as dots.
  const masked = usePrefs((p) => p.hideAmounts) && money;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {prefix ? <span className="text-subhead text-ink-2" aria-hidden>{prefix}</span> : null}
      <input value={value} onChange={(e) => onChange(e.target.value)} inputMode="decimal" enterKeyHint="next" autoComplete="off" placeholder={masked ? '••••' : placeholder} aria-label={label} className={`${inputClass} ${width} ${masked ? 'mask-amount' : ''}`} />
      {suffix ? <span className="text-subhead text-ink-2" aria-hidden>{suffix}</span> : null}
    </span>
  );
}

function SectionLabel({ children }: { children: string }) {
  return <p className="eyebrow mb-2 px-4">{children}</p>;
}

// ─── the editor ─────────────────────────────────────────────────────────────

export function SplitEditor({
  open,
  onClose,
  total,
  currency,
  value,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  /** The expense amount, minor units of `currency`. */
  total: Minor;
  currency: string;
  /** The split so far; null starts a fresh one. */
  value: SplitDraft | null;
  /** The finished split, or null when it was removed. */
  onDone: (v: SplitDraft | null) => void;
}) {
  const moneyText = useMoneyText();
  const people = usePersonMap();
  const groups = useGroups();
  const members = useMemberMap();
  const [s, setS] = useState<State>(() => initState(value, currency));
  const [seen, setSeen] = useState(open);
  const [pickPayer, setPickPayer] = useState(false);
  const [pickPeople, setPickPeople] = useState(false);
  if (open !== seen) {
    setSeen(open);
    if (open) setS(initState(value, currency));
  }

  const nameOf = (id: string) => (id === ME ? 'You' : (people.get(id)?.name ?? 'Someone'));
  const personOf = (id: string) => (id === ME ? null : (people.get(id) ?? { name: 'Someone', color: 'gray' as const, emoji: null }));
  const texts = s.texts[s.method];
  const values = useMemo(() => valuesFor(s.method, s.people, texts, total, currency), [s.method, s.people, texts, total, currency]);
  const items: SplitItem[] = useMemo(() => s.items.map((i) => ({ id: i.id, name: i.name.trim(), amount: parseAmount(i.amountText, currency) ?? 0, people: i.people })), [s.items, currency]);
  const result = useMemo(() => splitAmount({ method: s.method, total, people: s.people, values, items }), [s.method, total, s.people, values, items]);
  // Plain text that honours Hide amounts.
  const fmtMoney = (n: Minor) => moneyText(n, { currency });

  const draft: SplitDraft = { method: s.method, people: s.people, paidBy: s.paidBy, group_id: s.group_id, values, items: s.method === 'items' ? items : [] };
  const myShare = result.shares[s.people.indexOf(ME)] ?? 0;
  const alone = !s.people.some((p) => p !== ME) && s.paidBy === ME;
  const problem: string | null = result.problem ? describeSplitProblem(result.problem, result.diff, fmtMoney) : alone ? 'Add someone to split with.' : null;

  const set = (patch: Partial<State>) => setS((cur) => ({ ...cur, ...patch }));
  const setText = (id: string, text: string) => setS((cur) => ({ ...cur, texts: { ...cur.texts, [cur.method]: { ...cur.texts[cur.method], [id]: text } } }));

  /** Switching method starts from what the current one gave, so nothing has to be retyped. */
  const chooseMethod = (method: SplitMethod) => {
    if (method === s.method) return;
    haptic();
    setS((cur) => {
      const next = { ...cur, method };
      if (!Object.keys(cur.texts[method]).length && cur.people.length) {
        const equal = splitAmount({ method: 'equal', total, people: cur.people }).shares;
        if (method === 'exact') next.texts = { ...cur.texts, exact: Object.fromEntries(cur.people.map((p, i) => [p, minorToText(equal[i], currency)])) };
        else if (method === 'percent') next.texts = { ...cur.texts, percent: Object.fromEntries(cur.people.map((p, i) => [p, minorToText(allocate(10_000, cur.people.map(() => 1))[i], 'INR')])) };
        else if (method === 'shares') next.texts = { ...cur.texts, shares: Object.fromEntries(cur.people.map((p) => [p, '1'])) };
      }
      if (method === 'items' && !cur.items.length) next.items = [{ id: uid(), name: '', amountText: '', people: [...cur.people] }];
      return next;
    });
  };

  const setPeople = (ids: string[]) => {
    // Keep the owner's slot and order; drop anyone who was removed, append the new.
    set({ people: ids, items: s.items.map((i) => ({ ...i, people: i.people.filter((p) => ids.includes(p)) })) });
  };
  const toggle = (id: string) => {
    haptic();
    setPeople(s.people.includes(id) ? s.people.filter((p) => p !== id) : [...s.people, id]);
  };
  const chooseGroup = (id: string) => {
    const g = groups.find((x) => x.id === id);
    if (!g) return set({ group_id: null });
    haptic();
    const crew = [ME, ...(members.get(g.id) ?? [])];
    set({ group_id: g.id, people: crew, items: s.items.map((i) => ({ ...i, people: i.people.filter((p) => crew.includes(p)) })) });
  };
  const choosePayer = (id: string) => set({ paidBy: id, people: s.people.includes(id) ? s.people : [...s.people, id] });

  const patchItem = (id: string, patch: Partial<ItemState>) => set({ items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });

  const done = () => {
    if (problem) {
      haptic('warning');
      return;
    }
    haptic('success');
    onDone(draft);
    onClose();
  };

  const sentence = (() => {
    if (problem || !total) return null;
    if (s.paidBy === ME) {
      const others = s.people.filter((p) => p !== ME && (result.shares[s.people.indexOf(p)] ?? 0) > 0);
      if (!others.length) return null;
      const names = others.map(nameOf);
      const who = names.length <= 2 ? names.join(' and ') : `${names.length} people`;
      return `${who} ${names.length === 1 ? 'owes' : 'owe'} you ${fmtMoney(total - myShare)}.`;
    }
    return myShare > 0 ? `You owe ${nameOf(s.paidBy)} ${fmtMoney(myShare)}.` : `You are not part of this one.`;
  })();

  const rowShare = (id: string) => result.shares[s.people.indexOf(id)] ?? 0;
  const itemTotal = items.reduce((a, i) => a + i.amount, 0);
  const payerPerson = personOf(s.paidBy);

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        size="large"
        title="Split"
        leading={<SheetButton onClick={onClose}>Cancel</SheetButton>}
        trailing={
          <SheetButton strong onClick={done} disabled={!!problem}>
            Done
          </SheetButton>
        }
      >
        <div className="space-y-5 px-4 pt-2 pb-6">
          <div className="flex items-baseline justify-between px-1">
            <span className="text-subhead text-ink-2">Bill</span>
            <Amount value={total} currency={currency} size="title" kind="neutral" />
          </div>

          {/* Who paid, and the group */}
          <div className="card-flat overflow-hidden">
            <button type="button" onClick={() => setPickPayer(true)} className="row flex min-h-[56px] w-full items-center gap-3 px-4 text-left hover:bg-press/60 active:bg-press">
              <PersonAvatar person={payerPerson} size={32} />
              <span className="flex min-w-0 flex-1 items-center gap-2 self-stretch py-2.5 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                <span className="flex-1 text-body">Paid by</span>
                <span className="truncate text-body text-ink-2">{s.paidBy === ME ? 'You' : nameOf(s.paidBy)}</span>
                <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />
              </span>
            </button>
            {groups.length ? (
              <label className="row flex min-h-[56px] items-center gap-3 pr-4 pl-4">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-base text-ink-2" aria-hidden>
                  {groups.find((g) => g.id === s.group_id)?.emoji ?? <UsersThree size={17} weight="fill" />}
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-2 self-stretch py-2.5">
                  <span className="flex-1 text-body">Group</span>
                  <NativeSelect value={s.group_id ?? ''} onChange={(e) => (e.target.value ? chooseGroup(e.target.value) : set({ group_id: null }))} aria-label="Group">
                    <option value="">None</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </NativeSelect>
                </span>
              </label>
            ) : null}
          </div>

          {/* Who shares */}
          <div>
            <SectionLabel>Shared between</SectionLabel>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Shared between">
              {[ME, ...s.people.filter((p) => p !== ME)].map((id) => {
                const on = s.people.includes(id);
                if (!on && id !== ME) return null;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${nameOf(id)}${on ? ', in the split. Tap to remove.' : ', not in the split. Tap to add.'}`}
                    onClick={() => toggle(id)}
                    className={`pressable relative flex h-11 items-center gap-2 rounded-full pr-3 pl-1.5 text-callout font-medium ${on ? 'bg-tint-soft text-ink' : 'glass-static text-ink-2'}`}
                  >
                    <PersonAvatar person={personOf(id)} size={30} />
                    {nameOf(id)}
                    {on && id !== ME ? <X size={12} weight="bold" className="text-ink-3" aria-hidden /> : null}
                  </button>
                );
              })}
              <button type="button" onClick={() => setPickPeople(true)} className="pressable glass-static flex h-11 items-center gap-1.5 rounded-full px-4 text-callout font-medium text-tint">
                <Plus size={15} weight="bold" aria-hidden />
                Add people
              </button>
            </div>
          </div>

          {/* How */}
          <div>
            <SectionLabel>Split</SectionLabel>
            <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="How to split">
              {METHODS.map((m) => {
                const on = s.method === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => chooseMethod(m.value)}
                    className={`pressable h-11 shrink-0 rounded-full px-4 text-callout font-medium ${on ? 'bg-tint-fill text-on-tint' : 'glass-static'}`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* The shares */}
          {s.method === 'items' ? (
            <ItemsEditor
              items={s.items}
              parsed={items}
              people={s.people}
              currency={currency}
              nameOf={nameOf}
              personOf={personOf}
              onChange={patchItem}
              onAdd={() => set({ items: [...s.items, { id: uid(), name: '', amountText: '', people: [...s.people] }] })}
              onRemove={(id) => set({ items: s.items.filter((i) => i.id !== id) })}
              itemTotal={itemTotal}
              total={total}
              money={fmtMoney}
            />
          ) : null}

          <div>
            {s.method === 'items' ? <SectionLabel>Each person pays</SectionLabel> : null}
            <div className="card-flat overflow-hidden" role="group" aria-label="Each person's share">
              {s.people.map((id) => (
                <div key={id} className="row flex min-h-[56px] items-center gap-3 px-4">
                  <PersonAvatar person={personOf(id)} size={32} />
                  <span className="flex min-w-0 flex-1 items-center gap-2 self-stretch py-2 [.row:not(:last-child)_&]:shadow-[inset_0_-0.5px_0_0_var(--color-hairline)]">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body">{nameOf(id)}</span>
                      {s.paidBy === id ? <span className="block text-footnote text-ink-2">Paid</span> : null}
                    </span>
                    {s.method === 'exact' ? (
                      <NumberInput value={texts[id] ?? ''} onChange={(v) => setText(id, v)} label={`${nameOf(id)}'s amount`} placeholder={values[id] ? minorToText(values[id], currency) : '0'} prefix={currency === 'INR' ? '₹' : currency} money />
                    ) : s.method === 'percent' ? (
                      <>
                        <NumberInput value={texts[id] ?? ''} onChange={(v) => setText(id, v)} label={`${nameOf(id)}'s percent`} placeholder={values[id] ? minorToText(values[id], 'INR') : '0'} suffix="%" width="w-20" />
                        <Amount value={rowShare(id)} currency={currency} size="body" kind="neutral" className="w-20 text-right" />
                      </>
                    ) : s.method === 'shares' ? (
                      <>
                        <NumberInput value={texts[id] ?? ''} onChange={(v) => setText(id, v)} label={`${nameOf(id)}'s shares`} placeholder="0" width="w-16" />
                        <Amount value={rowShare(id)} currency={currency} size="body" kind="neutral" className="w-20 text-right" />
                      </>
                    ) : (
                      <Amount value={rowShare(id)} currency={currency} size="body" kind="neutral" />
                    )}
                  </span>
                </div>
              ))}
              {s.people.length === 0 ? <p className="px-4 py-4 text-subhead text-ink-2">Add the people who share this bill.</p> : null}
            </div>
          </div>

          {/* What it comes to */}
          <div aria-live="polite" className="space-y-2 px-1">
            {s.method === 'percent' && !result.problem?.startsWith('no') ? (
              <p className="text-footnote text-ink-2">{percentLeft(s.people, values) === 0 ? '100% shared out.' : `${(Math.abs(percentLeft(s.people, values)) / 100).toLocaleString('en-IN')}% ${percentLeft(s.people, values) > 0 ? 'left' : 'over'}.`}</p>
            ) : null}
            <Collapse show={!!problem}>
              <p className="flex items-start gap-2 text-subhead font-medium text-warn" role="status">
                <WarningCircle size={18} weight="fill" className="mt-px shrink-0" aria-hidden />
                {problem}
              </p>
            </Collapse>
            {!problem && sentence ? (
              <p className="text-subhead text-ink-2">
                Your share is <span className="font-semibold text-ink">{fmtMoney(myShare)}</span>. {sentence}
              </p>
            ) : null}
          </div>

          {value ? (
            <Button
              variant="destructive-plain"
              block
              icon={<Trash size={17} aria-hidden />}
              onClick={() => {
                haptic();
                onDone(null);
                onClose();
              }}
            >
              Remove split
            </Button>
          ) : null}
        </div>
      </Sheet>

      <PersonPicker open={pickPayer} onClose={() => setPickPayer(false)} value={s.paidBy} onChange={choosePayer} title="Paid by" owner />
      <PersonMultiPicker
        open={pickPeople}
        onClose={() => setPickPeople(false)}
        value={s.people.filter((p) => p !== ME)}
        onChange={(ids) => setPeople([...(s.people.includes(ME) ? [ME] : []), ...ids])}
        title="Add people"
      />
    </>
  );
}

// ─── by item ────────────────────────────────────────────────────────────────

function ItemsEditor({
  items,
  parsed,
  people,
  currency,
  nameOf,
  personOf,
  onChange,
  onAdd,
  onRemove,
  itemTotal,
  total,
  money,
}: {
  items: ItemState[];
  parsed: SplitItem[];
  people: string[];
  currency: string;
  nameOf: (id: string) => string;
  personOf: (id: string) => AvatarPerson | null;
  onChange: (id: string, patch: Partial<ItemState>) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  itemTotal: Minor;
  total: Minor;
  money: (n: Minor) => string;
}) {
  const extra = total - itemTotal;
  return (
    <div>
      <SectionLabel>Items</SectionLabel>
      <div className="card-flat divide-y-[0.5px] divide-hairline overflow-hidden">
        {items.map((item, i) => (
          <div key={item.id} className="space-y-2.5 px-4 py-3">
            <div className="flex items-center gap-2">
              <input
                value={item.name}
                onChange={(e) => onChange(item.id, { name: e.target.value })}
                placeholder={`Item ${i + 1}`}
                aria-label={`Item ${i + 1} name`}
                maxLength={60}
                autoComplete="off"
                enterKeyHint="next"
                className="h-9 min-w-0 flex-1 bg-transparent text-[max(16px,1rem)] outline-none placeholder:text-ink-3"
              />
              <NumberInput value={item.amountText} onChange={(v) => onChange(item.id, { amountText: v })} label={`Item ${i + 1} amount`} placeholder="0" prefix={currency === 'INR' ? '₹' : currency} money />
              <button type="button" aria-label={`Remove item ${i + 1}`} onClick={() => onRemove(item.id)} className="relative grid size-8 shrink-0 place-items-center rounded-full text-ink-3 before:absolute before:-inset-1.5 hover:text-ink">
                <X size={15} weight="bold" aria-hidden />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Who shared ${item.name.trim() || `item ${i + 1}`}`}>
              {people.map((id) => {
                const on = item.people.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      haptic();
                      onChange(item.id, { people: on ? item.people.filter((p) => p !== id) : [...item.people, id] });
                    }}
                    className={`relative flex h-8 items-center gap-1.5 rounded-full pr-2.5 pl-1 text-footnote font-medium before:absolute before:inset-x-0 before:-inset-y-1.5 ${on ? 'bg-tint-soft text-ink' : 'bg-surface-2 text-ink-3'}`}
                  >
                    <PersonAvatar person={personOf(id)} size={22} />
                    {nameOf(id)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <button type="button" onClick={onAdd} className="flex min-h-12 w-full items-center gap-2 px-4 text-body font-medium text-tint hover:bg-press/60 active:bg-press">
          <Plus size={16} weight="bold" aria-hidden />
          Add an item
        </button>
      </div>
      {parsed.some((p) => p.amount > 0) ? (
        <p className="mt-2 px-1 text-footnote text-ink-2">
          Items come to {money(itemTotal)}.{' '}
          {extra > 0 ? `The other ${money(extra)} (tax, tip, fees) is shared in proportion to what each person's items came to.` : extra < 0 ? `That is ${money(-extra)} more than the bill.` : 'That is the whole bill.'}
        </p>
      ) : null}
    </div>
  );
}
