// People's two Quick Add slots (the lead registers them in quickadd/slots.ts):
//   split  who shares this expense and how; sets my_share, paid_by_person_id and group_id, and writes
//          one `shares` row per person. My spending is my share.
//   lines  one purchase across several categories; writes `transaction_lines`.
//
// On an edit both load what was saved (`initial`) and rewrite it: rows are matched to the saved
// ones, changed in place, and any left over are returned with `deleted_at` set.

import { useState } from 'react';
import { CaretRight, Rows, UsersThree, X } from '@phosphor-icons/react';
import {
  ME,
  draftFromSaved,
  draftShares,
  equalDraft,
  linesDiff,
  linesProblem,
  myShareOf,
  shareRows,
  splitMeta,
  type LineDraft,
  type SplitDraft,
} from '@core/splits.ts';
import type { Minor, Share, Transaction, TransactionLine } from '@core/types.ts';
import { useCategoryMap } from '@/data/hooks';
import { rowBase, useDB } from '@/data/store';
import { haptic } from '@/lib/haptics';
import { usePrefs } from '@/lib/prefs';
import { privateMoneyText } from '@/features/settings/privacy';
import { useMoneyText } from '@/ui/Amount';
import type { Draft } from '../quickadd/data';
import type { Entries, QuickAddSlot } from '../quickadd/slots';
import { usePersonMap } from './data';
import { describeLinesProblem, LinesEditor } from './LinesEditor';
import { PersonAvatar } from './PersonAvatar';
import { describeSplitProblem, isNoSplit, SplitEditor } from './SplitEditor';

interface FieldProps<V> {
  draft: Draft;
  amount: Minor;
  value: V | null;
  onChange: (v: V | null) => void;
}

/** Taking a saved split off: the draft that says "no split" and clears what was stored. */
const cleared = (): SplitDraft => ({ ...equalDraft([ME]), saved: true });

const liveRows = <K extends 'shares' | 'transaction_lines'>(table: K, txnId: string) =>
  Object.values(useDB.getState().rows[table]).filter((r) => (r as { transaction_id: string }).transaction_id === txnId && !r.deleted_at);

/**
 * A row left over after an edit is returned deleted. The timestamp comes from the caller so one
 * save uses a single instant.
 */
const dropped = <T extends { deleted_at: string | null }>(row: T, at: string): T => ({ ...row, deleted_at: at });

// ─── split ──────────────────────────────────────────────────────────────────

function SplitField({ draft, amount, value, onChange }: FieldProps<SplitDraft>) {
  const [open, setOpen] = useState(false);
  const people = usePersonMap();
  const money = useMoneyText();
  if (draft.kind !== 'expense') return null;

  const filled = value && !isNoSplit(value) ? value : null;
  const mine = filled ? myShareOf(filled, amount) : 0;
  const names = filled ? filled.people.filter((p) => p !== ME).map((p) => people.get(p)?.name ?? 'Someone') : [];
  const who = names.length <= 2 ? names.join(' and ') : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
  const payer = filled && filled.paidBy !== ME ? (people.get(filled.paidBy)?.name ?? 'Someone') : null;
  const subtitle = !filled
    ? null
    : !amount
      ? 'Enter the amount to see the shares'
      : payer
        ? `${payer} paid · you owe ${money(mine, { currency: draft.currency })}`
        : `You paid · your share ${money(mine, { currency: draft.currency })}`;

  // The field moves between "More" and the form when it gains or loses a split. Wait for the sheet
  // to finish leaving before it does, or the sheet would vanish mid-animation.
  const finish = (next: SplitDraft | null) => {
    const merged = next ? { ...next, saved: value?.saved } : value?.saved ? cleared() : null;
    const moves = !!filled !== !!(merged && !isNoSplit(merged));
    if (moves) window.setTimeout(() => onChange(merged), 320);
    else onChange(merged);
  };

  return (
    <>
      <div className="row flex min-h-14 items-center">
        <button
          type="button"
          onClick={() => {
            haptic();
            setOpen(true);
          }}
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pr-2 pl-4 text-left hover:bg-press/60 active:bg-press"
        >
          {filled ? (
            <span className="flex -space-x-2" aria-hidden>
              {filled.people.slice(0, 3).map((p) => (
                <PersonAvatar key={p} person={p === ME ? null : (people.get(p) ?? null)} size={28} className="rounded-full shadow-[0_0_0_2px_var(--color-surface-2)]" />
              ))}
            </span>
          ) : (
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-tint-soft text-tint" aria-hidden>
              <UsersThree size={18} weight="fill" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body">{filled ? `Split with ${who}` : 'Split with others'}</span>
            {subtitle ? <span className="block truncate text-footnote text-ink-2">{subtitle}</span> : null}
          </span>
          {filled ? null : <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />}
        </button>
        {filled ? (
          <button
            type="button"
            aria-label="Remove split"
            onClick={() => {
              haptic();
              finish(null);
            }}
            className="relative mr-2 grid size-9 shrink-0 place-items-center rounded-full text-ink-3 before:absolute before:-inset-1 hover:text-ink"
          >
            <X size={15} weight="bold" aria-hidden />
          </button>
        ) : null}
      </div>
      <SplitEditor open={open} onClose={() => setOpen(false)} total={amount} currency={draft.currency} value={filled} onDone={finish} />
    </>
  );
}

function splitMoney(currency: string): (n: number) => string {
  const format = useDB.getState().profile?.number_format ?? 'indian';
  const hidden = usePrefs.getState().hideAmounts;
  return (n) => privateMoneyText(n, currency, format, hidden);
}

export const splitSlot: QuickAddSlot<SplitDraft> = {
  Field: SplitField,

  validate(value, draft) {
    if (draft.kind !== 'expense' || isNoSplit(value)) return null;
    const shares = draftShares(value, draft.amount);
    if (shares.problem) return describeSplitProblem(shares.problem, shares.diff, splitMoney(draft.currency));
    if (!value.people.some((p) => p !== ME) && value.paidBy === ME) return 'Add someone to split with, or remove the split.';
    return null;
  },

  patchTxn(value, txn) {
    const { split: _old, ...meta } = (txn.meta ?? {}) as Record<string, unknown>;
    if (txn.kind !== 'expense' || isNoSplit(value)) {
      return {
        my_share: null,
        paid_by_person_id: null,
        group_id: null,
        meta,
      };
    }
    const byFriend = value.paidBy !== ME;
    return {
      my_share: myShareOf(value, txn.amount),
      paid_by_person_id: byFriend ? value.paidBy : null,
      group_id: value.group_id ?? txn.group_id,
      // Someone else paying means none of my accounts moved.
      ...(byFriend ? { account_id: null, mode_id: null } : {}),
      meta: { ...meta, split: splitMeta(value) },
    };
  },

  rows(value, txn) {
    const wanted = txn.kind !== 'expense' || isNoSplit(value) ? [] : shareRows(value, txn.amount);
    const saved = liveRows('shares', txn.id) as Share[];
    const at = new Date().toISOString();
    const out: Entries = [];
    const left = [...saved];
    for (const w of wanted) {
      const i = left.findIndex((s) => s.person_id === w.person_id);
      if (i < 0) {
        out.push(['shares', { ...rowBase(), transaction_id: txn.id, person_id: w.person_id, amount: w.amount }]);
        continue;
      }
      const [row] = left.splice(i, 1);
      if (row.amount !== w.amount) out.push(['shares', { ...row, amount: w.amount }]);
    }
    for (const row of left) out.push(['shares', dropped(row, at)]);
    return out;
  },

  initial(source, prefill) {
    if (source) {
      const saved = draftFromSaved(source, (liveRows('shares', source.id) as Share[]).map((s) => ({ person_id: s.person_id, amount: s.amount })));
      return saved ? { ...saved, saved: !!prefill?.editId } : null;
    }
    // Opened from a group: everyone in it shares equally to start with.
    const groupId = prefill?.group_id;
    if (groupId) {
      const members = Object.values(useDB.getState().rows.group_members).filter((m) => m.group_id === groupId && !m.deleted_at);
      if (members.length) return equalDraft(members.map((m) => m.person_id), { group_id: groupId });
    }
    return null;
  },
};

// ─── lines ──────────────────────────────────────────────────────────────────

function LinesField({ draft, amount, value, onChange }: FieldProps<LineDraft[]>) {
  const [open, setOpen] = useState(false);
  const cats = useCategoryMap();
  const money = useMoneyText();
  if (draft.kind !== 'expense') return null;
  const lines = value ?? [];
  const filled = lines.length > 0;
  const summary = lines
    .slice(0, 3)
    .map((l) => `${(l.category_id && cats.get(l.category_id)?.name) || 'Other'} ${money(l.amount, { currency: draft.currency })}`)
    .join(' · ');

  return (
    <>
      <div className="row flex min-h-14 items-center">
        <button
          type="button"
          onClick={() => {
            haptic();
            setOpen(true);
          }}
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pr-2 pl-4 text-left hover:bg-press/60 active:bg-press"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-tint-soft text-tint" aria-hidden>
            <Rows size={18} weight="fill" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body">{filled ? `Split across ${lines.length} categories` : 'Split across categories'}</span>
            {filled ? <span className="block truncate text-footnote text-ink-2">{summary}</span> : null}
          </span>
          {filled ? null : <CaretRight size={13} weight="bold" className="shrink-0 text-ink-3/80" aria-hidden />}
        </button>
        {filled ? (
          <button
            type="button"
            aria-label="Use one category"
            onClick={() => {
              haptic();
              onChange([]);
            }}
            className="relative mr-2 grid size-9 shrink-0 place-items-center rounded-full text-ink-3 before:absolute before:-inset-1 hover:text-ink"
          >
            <X size={15} weight="bold" aria-hidden />
          </button>
        ) : null}
      </div>
      <LinesEditor open={open} onClose={() => setOpen(false)} total={amount} currency={draft.currency} category={draft.category_id} value={lines} onDone={(next) => onChange(next)} />
    </>
  );
}

export const linesSlot: QuickAddSlot<LineDraft[]> = {
  Field: LinesField,

  // Lines only exist on expenses and income; a leftover value must not put a category on a transfer.
  patchTxn: (lines, txn) =>
    (txn.kind === 'expense' || txn.kind === 'income') && !txn.category_id && lines[0]?.category_id ? { category_id: lines[0].category_id } : {},

  validate(value, draft) {
    if (draft.kind !== 'expense' || value.length === 0) return null;
    const problem = linesProblem(value, draft.amount);
    return problem ? describeLinesProblem(problem, linesDiff(value, draft.amount), splitMoney(draft.currency)) : null;
  },

  rows(value, txn) {
    const saved = (liveRows('transaction_lines', txn.id) as TransactionLine[]).sort((a, b) => a.position - b.position);
    const wanted = txn.kind === 'expense' ? value : [];
    const at = new Date().toISOString();
    const out: Entries = [];
    wanted.forEach((l, i) => {
      const row = saved[i];
      const next = { category_id: l.category_id, amount: l.amount, note: l.note || null, position: i };
      if (!row) out.push(['transaction_lines', { ...rowBase(), transaction_id: txn.id, ...next }]);
      else if (row.category_id !== next.category_id || row.amount !== next.amount || row.note !== next.note || row.position !== i) out.push(['transaction_lines', { ...row, ...next }]);
    });
    for (const row of saved.slice(wanted.length)) out.push(['transaction_lines', dropped(row, at)]);
    return out;
  },

  initial(source) {
    if (!source) return null;
    const saved = (liveRows('transaction_lines', source.id) as TransactionLine[]).sort((a, b) => a.position - b.position);
    return saved.length ? saved.map((l) => ({ category_id: l.category_id, amount: l.amount, note: l.note ?? '' })) : null;
  },
};

export type { SplitDraft, LineDraft, Transaction };
