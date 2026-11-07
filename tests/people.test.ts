import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { personBalances } from '@core/people.ts';
import { ME, equalDraft, type LineDraft, type SplitDraft } from '@core/splits.ts';
import type { Person, Profile } from '@core/types.ts';
import { emptyRows, markSending, put, useDB } from '@/data/store';
import { draftFromPrefill, saveDraft, slotProblem, undoSaved, type Draft, type DraftEnv } from '@/features/quickadd/data';
import { quickAddSlots } from '@/features/quickadd/slots';
import { initialsOf } from '@/features/people/PersonAvatar';
import { createPerson, deletePerson, personUsage, recordSettlement, settlementDefaults, sortBalances } from '@/features/people/data';
import { linesSlot, splitSlot } from '@/features/people/quickadd';
import { isNoSplit } from '@/features/people/SplitEditor';
import { createGroup, groupUsage, setGroupMembers } from '@/features/groups/data';

const TZ = 'Asia/Kolkata';
const TODAY = '2026-11-05';
const NOW = new Date('2026-11-05T08:00:00Z');
const profile: Profile = {
  id: 'u', display_name: 'Amish', timezone: TZ, base_currency: 'INR', number_format: 'indian', month_start_day: 1, week_start: 1,
  upi_id: null, upi_name: null, settings: {}, onboarded_at: '2026-01-01T00:00:00Z',
};
const opts = { today: TODAY, timeZone: TZ, now: NOW };
const state = () => useDB.getState();

const draft = (over: Partial<Draft> = {}): Draft => ({
  kind: 'expense', amount: 90000, currency: 'INR', category_id: 'food', account_id: 'hdfc', to_account_id: null, mode_id: 'upi',
  payee: 'Dinner', note: '', date: TODAY, exclude_from_budget: false, ...over,
});

let rahul: Person;
let asha: Person;
const live = <T extends { deleted_at: string | null }>(rows: Record<string, T>) => Object.values(rows).filter((r) => !r.deleted_at);
const sharesOf = (txnId: string) => live(state().rows.shares).filter((s) => s.transaction_id === txnId);

beforeEach(() => {
  markSending(null);
  useDB.setState({ userId: 'u', profile, rows: emptyRows(), outbox: [] });
  quickAddSlots.split = splitSlot as never;
  quickAddSlots.lines = linesSlot as never;
  rahul = createPerson({ name: 'Rahul', upi_id: 'rahul@ybl', phone: null, color: 'blue', emoji: null, note: null });
  asha = createPerson({ name: 'Asha', upi_id: null, phone: null, color: 'pink', emoji: null, note: null });
});
afterEach(() => {
  for (const k of Object.keys(quickAddSlots)) delete quickAddSlots[k as keyof typeof quickAddSlots];
});

const equal = (...ids: string[]): SplitDraft => equalDraft(ids);
const balances = () => personBalances(Object.values(state().rows.transactions), Object.values(state().rows.shares), Object.values(state().rows.settlements));

describe('split slot: saving', () => {
  it('paying ₹900 for three: my share is ₹300, ₹600 is owed to me, the account moves in full', () => {
    const { txn } = saveDraft(draft({ slots: { split: equal(rahul.id, asha.id) } }), opts);
    expect(txn).toMatchObject({ amount: 90000, my_share: 30000, paid_by_person_id: null, account_id: 'hdfc' });
    expect(sharesOf(txn.id).map((s) => [s.person_id, s.amount]).sort()).toEqual([[null, 30000], [asha.id, 30000], [rahul.id, 30000]].sort());
    const b = balances();
    expect(b.get(rahul.id)).toBe(30000);
    expect(b.get(asha.id)).toBe(30000);
  });

  it('a friend paying ₹900 for three: my share is ₹300, no account moves, I owe them ₹300', () => {
    const split: SplitDraft = { ...equal(rahul.id, asha.id), paidBy: rahul.id };
    const { txn } = saveDraft(draft({ slots: { split } }), opts);
    expect(txn).toMatchObject({ my_share: 30000, paid_by_person_id: rahul.id, account_id: null, mode_id: null });
    expect(balances().get(rahul.id)).toBe(-30000);
  });

  it('keeps how it was entered, so editing reopens the same split', () => {
    const exact: SplitDraft = { ...equal(rahul.id), method: 'exact', values: { [ME]: 50000, [rahul.id]: 40000 } };
    const { txn } = saveDraft(draft({ slots: { split: exact } }), opts);
    expect(txn.meta).toMatchObject({ split: { method: 'exact', values: { [ME]: 50000, [rahul.id]: 40000 } } });
    const again = splitSlot.initial!(txn, { editId: txn.id });
    expect(again).toMatchObject({ method: 'exact', paidBy: ME, saved: true, values: exact.values });
    // A duplicate gets the split but is not an edit.
    expect(splitSlot.initial!(txn, { duplicateOf: txn.id })).toMatchObject({ method: 'exact', saved: false });
  });

  it('a split with only me paying changes nothing and writes no shares', () => {
    expect(isNoSplit(equalDraft([]))).toBe(true);
    const { txn } = saveDraft(draft({ slots: { split: equalDraft([]) } }), opts);
    expect(txn.my_share).toBeNull();
    expect(sharesOf(txn.id)).toEqual([]);
  });

  it('ignores the split on income', () => {
    const { txn } = saveDraft(draft({ kind: 'income', slots: { split: equal(rahul.id) } }), opts);
    expect(txn.my_share).toBeNull();
    expect(sharesOf(txn.id)).toEqual([]);
    expect(slotProblem(draft({ kind: 'income', slots: { split: { ...equal(rahul.id), method: 'exact', values: {} } } }))).toBeNull();
  });

  it('Undo of a new split takes the shares away with the transaction', () => {
    const saved = saveDraft(draft({ slots: { split: equal(rahul.id) } }), opts);
    undoSaved(saved);
    expect(live(state().rows.transactions)).toEqual([]);
    expect(sharesOf(saved.txn.id)).toEqual([]);
  });
});

describe('split slot: blocking Save', () => {
  const check = (split: SplitDraft, amount = 90000) => slotProblem(draft({ amount, slots: { split } }));
  it('says what is wrong in plain words', () => {
    expect(check(equal(rahul.id))).toBeNull();
    expect(check(equalDraft([]))).toBeNull();
    expect(check({ ...equal(rahul.id), method: 'exact', values: { [ME]: 30000, [rahul.id]: 40000 } })).toBe('₹200 still to share out.');
    expect(check({ ...equal(rahul.id), method: 'exact', values: { [ME]: 60000, [rahul.id]: 40000 } })).toBe('The amounts are ₹100 over the total.');
    expect(check({ ...equal(rahul.id), method: 'percent', values: { [ME]: 5000, [rahul.id]: 4000 } })).toBe('The percentages need to add up to 100%.');
    expect(check({ ...equal(rahul.id), method: 'items', items: [] })).toBe('Add the items on the bill.');
    expect(check({ ...equal(), people: [ME] , paidBy: rahul.id })).toBeNull(); // a friend paid and I am the only one sharing: fine
    expect(check({ ...equal(rahul.id), people: [ME, ME] })).toBe('Someone is in the split twice.');
  });

  it('paying for one friend alone is a split (my share is 0); only me is not', () => {
    expect(check({ method: 'equal', people: [ME], paidBy: ME, group_id: null, values: {}, items: [] })).toBeNull(); // that is "no split"
    expect(check({ method: 'equal', people: [rahul.id], paidBy: ME, group_id: null, values: {}, items: [] })).toBeNull(); // I paid for Rahul alone: my share is 0
  });
});

describe('split slot: editing rewrites the shares', () => {
  const firstSave = () => saveDraft(draft({ slots: { split: equal(rahul.id, asha.id) } }), opts);

  it('changed amounts update in place, a removed person is returned deleted, a new one is added', () => {
    const saved = firstSave();
    const before = sharesOf(saved.txn.id);
    const next: SplitDraft = { ...equal(rahul.id), method: 'exact', values: { [ME]: 40000, [rahul.id]: 50000 }, saved: true };
    const edit = saveDraft(draft({ slots: { split: next } }), { ...opts, editId: saved.txn.id });
    expect(edit.txn).toMatchObject({ my_share: 40000 });
    const after = sharesOf(saved.txn.id);
    expect(after.map((s) => [s.person_id, s.amount]).sort()).toEqual([[null, 40000], [rahul.id, 50000]].sort());
    // The rows that stayed kept their ids; Asha's was soft-deleted, not purged.
    expect(after.map((s) => s.id).sort()).toEqual(before.filter((s) => s.person_id !== asha.id).map((s) => s.id).sort());
    expect(Object.values(state().rows.shares).find((s) => s.person_id === asha.id)?.deleted_at).toBeTruthy();
    expect(balances().get(asha.id) ?? 0).toBe(0);
    expect(balances().get(rahul.id)).toBe(50000);
  });

  it('taking the split off an edited expense clears my share, the payer and the shares', () => {
    const saved = saveDraft(draft({ slots: { split: { ...equal(rahul.id), paidBy: rahul.id } } }), opts);
    expect(saved.txn.paid_by_person_id).toBe(rahul.id);
    const edit = saveDraft(draft({ slots: { split: { ...equalDraft([]), saved: true } } }), { ...opts, editId: saved.txn.id });
    expect(edit.txn).toMatchObject({ my_share: null, paid_by_person_id: null, account_id: 'hdfc' });
    expect(edit.txn.meta).not.toHaveProperty('split');
    expect(sharesOf(saved.txn.id)).toEqual([]);
    expect(balances().get(rahul.id) ?? 0).toBe(0);
  });

  it('editing an expense that has a split but whose slot value is untouched keeps everything', () => {
    const saved = firstSave();
    const initial = splitSlot.initial!(saved.txn, { editId: saved.txn.id })!;
    saveDraft(draft({ slots: { split: initial } }), { ...opts, editId: saved.txn.id });
    expect(sharesOf(saved.txn.id)).toHaveLength(3);
    expect(state().rows.transactions[saved.txn.id].my_share).toBe(30000);
  });

  it('a duplicate writes its own shares and leaves the original alone', () => {
    const saved = firstSave();
    const dup = saveDraft(draft({ slots: { split: splitSlot.initial!(saved.txn, { duplicateOf: saved.txn.id })! } }), opts);
    expect(dup.txn.id).not.toBe(saved.txn.id);
    expect(sharesOf(saved.txn.id)).toHaveLength(3);
    expect(sharesOf(dup.txn.id)).toHaveLength(3);
  });

  it('works out the split of an expense Claude or SMS created without the entry details', () => {
    const t = firstSave().txn;
    put('transactions', { ...t, meta: {} });
    expect(splitSlot.initial!(state().rows.transactions[t.id], { editId: t.id })).toMatchObject({ method: 'equal', people: [ME, rahul.id, asha.id] });
  });
});

describe('split slot: from a group', () => {
  it('opening Quick Add from a group starts with everyone in it sharing equally', () => {
    const g = createGroup({ name: 'Goa trip', kind: 'trip', emoji: null, color: 'teal', starts_on: null, ends_on: null, note: null }, [rahul.id, asha.id]);
    const v = splitSlot.initial!(undefined, { group_id: g.id });
    expect(v).toMatchObject({ method: 'equal', people: [ME, rahul.id, asha.id], group_id: g.id, paidBy: ME });
    expect(splitSlot.initial!(undefined, null)).toBeNull();
    const { txn } = saveDraft(draft({ group_id: g.id, slots: { split: v! } }), opts);
    expect(txn.group_id).toBe(g.id);
    expect(groupUsage(g.id)).toBe(1);
  });

  it('members can be changed without touching the rest', () => {
    const g = createGroup({ name: 'Flat', kind: 'home', emoji: null, color: 'teal', starts_on: null, ends_on: null, note: null }, [rahul.id]);
    setGroupMembers(g.id, [rahul.id, asha.id]);
    setGroupMembers(g.id, [asha.id]);
    const members = live(state().rows.group_members).filter((m) => m.group_id === g.id).map((m) => m.person_id);
    expect(members).toEqual([asha.id]);
  });
});

describe('lines slot', () => {
  const lines: LineDraft[] = [
    { category_id: 'groceries', amount: 60000, note: '' },
    { category_id: 'household', amount: 30000, note: 'Soap' },
  ];
  const liveLines = (id: string) => live(state().rows.transaction_lines).filter((l) => l.transaction_id === id).sort((a, b) => a.position - b.position);

  it('saves one row per line with its position', () => {
    const { txn } = saveDraft(draft({ slots: { lines } }), opts);
    expect(liveLines(txn.id).map((l) => [l.category_id, l.amount, l.note, l.position])).toEqual([['groceries', 60000, null, 0], ['household', 30000, 'Soap', 1]]);
  });

  it('blocks Save until the lines add up to the bill', () => {
    expect(slotProblem(draft({ slots: { lines } }))).toBeNull();
    expect(slotProblem(draft({ amount: 100000, slots: { lines } }))).toBe('₹100 still to assign.');
    expect(slotProblem(draft({ slots: { lines: [lines[0]] } }))).toBe('Use at least two categories, or leave this off.');
    expect(slotProblem(draft({ slots: { lines: [] } }))).toBeNull();
  });

  it('editing changes lines in place, drops extra ones, and loads them back', () => {
    const saved = saveDraft(draft({ slots: { lines } }), opts);
    const loaded = linesSlot.initial!(saved.txn, { editId: saved.txn.id })!;
    expect(loaded).toEqual([{ category_id: 'groceries', amount: 60000, note: '' }, { category_id: 'household', amount: 30000, note: 'Soap' }]);
    const ids = liveLines(saved.txn.id).map((l) => l.id);
    saveDraft(draft({ slots: { lines: [{ category_id: 'groceries', amount: 90000, note: '' }] } }), { ...opts, editId: saved.txn.id });
    // One line left: the first kept its id, the second was soft-deleted.
    expect(liveLines(saved.txn.id).map((l) => [l.id, l.amount])).toEqual([[ids[0], 90000]]);
    expect(Object.values(state().rows.transaction_lines).find((l) => l.id === ids[1])?.deleted_at).toBeTruthy();
  });

  it('using one category again clears the lines', () => {
    const saved = saveDraft(draft({ slots: { lines } }), opts);
    saveDraft(draft({ slots: { lines: [] } }), { ...opts, editId: saved.txn.id });
    expect(liveLines(saved.txn.id)).toEqual([]);
  });

  it('leaves the spending as my share across the lines', () => {
    const { txn } = saveDraft(draft({ slots: { lines, split: equal(rahul.id) } }), opts);
    expect(txn.my_share).toBe(45000);
    expect(liveLines(txn.id)).toHaveLength(2);
  });
});

describe('settling up', () => {
  const settle = (from: string | null, to: string | null, amount: number, kind: 'settle' | 'lend' | 'borrow' = 'settle') =>
    recordSettlement({ kind, from, to, amount, currency: 'INR', account_id: 'hdfc', mode_id: 'upi', date: TODAY, today: TODAY, timeZone: TZ, now: NOW });

  it('a payment from them takes their balance to zero and records the account it landed in', () => {
    saveDraft(draft({ slots: { split: equal(rahul.id, asha.id) } }), opts);
    const s = settle(rahul.id, null, 30000);
    expect(balances().get(rahul.id)).toBe(0);
    expect(s).toMatchObject({ from_person_id: rahul.id, to_person_id: null, account_id: 'hdfc', occurred_at: NOW.toISOString() });
  });

  it('a payment between two other people does not touch my accounts or balances', () => {
    const s = settle(rahul.id, asha.id, 10000);
    expect(s.account_id).toBeNull();
    expect(s.mode_id).toBeNull();
    expect(balances().size).toBe(0);
  });

  it('lend and borrow move one person in each direction', () => {
    settle(null, rahul.id, 50000, 'lend');
    settle(asha.id, null, 20000, 'borrow');
    expect(balances().get(rahul.id)).toBe(50000);
    expect(balances().get(asha.id)).toBe(-20000);
  });

  it('an earlier date keeps the current clock time on that day', () => {
    const s = recordSettlement({ kind: 'settle', from: rahul.id, to: null, amount: 100, currency: 'INR', account_id: null, mode_id: null, date: '2026-11-01', today: TODAY, timeZone: TZ, now: NOW });
    expect(s.occurred_at).toBe('2026-11-01T13:30:00.000Z'.replace('13:30', '08:00'));
  });

  it('picks the cash account for cash and the usual account for UPI', () => {
    put('accounts', { id: 'cash', user_id: 'u', deleted_at: null, name: 'Cash', type: 'cash', currency: 'INR', opening_balance: 0, opening_date: '2026-01-01', credit_limit: null, statement_day: null, due_day: null, institution: null, last4: null, color: 'green', icon: 'money', default_mode_id: null, include_in_net_worth: true, archived: false, position: 1, note: null });
    put('accounts', { id: 'bank', user_id: 'u', deleted_at: null, name: 'Bank', type: 'bank', currency: 'INR', opening_balance: 0, opening_date: '2026-01-01', credit_limit: null, statement_day: null, due_day: null, institution: null, last4: null, color: 'blue', icon: 'bank', default_mode_id: null, include_in_net_worth: true, archived: false, position: 0, note: null });
    put('payment_modes', { id: 'm-cash', user_id: 'u', deleted_at: null, key: 'cash', name: 'Cash', icon: 'money', archived: false, position: 0 });
    put('payment_modes', { id: 'm-upi', user_id: 'u', deleted_at: null, key: 'upi', name: 'UPI', icon: 'qr-code', archived: false, position: 1 });
    expect(settlementDefaults('cash')).toEqual({ account_id: 'cash', mode_id: 'm-cash' });
    expect(settlementDefaults('upi')).toEqual({ account_id: 'bank', mode_id: 'm-upi' });
  });
});

describe('people', () => {
  it('cleans what is saved: trims, drops a malformed UPI ID', () => {
    const p = createPerson({ name: '  Kabir  ', upi_id: 'not a upi id', phone: ' ', color: 'orange', emoji: '', note: '' });
    expect(p).toMatchObject({ name: 'Kabir', upi_id: null, phone: null, emoji: null, note: null });
    expect(createPerson({ name: 'Dev', upi_id: 'dev.s@paytm', phone: '+91 90000 11005', color: 'green', emoji: null, note: null })).toMatchObject({ upi_id: 'dev.s@paytm', phone: '+91 90000 11005' });
  });

  it('a person with history cannot be deleted; one without can', () => {
    saveDraft(draft({ slots: { split: equal(rahul.id) } }), opts);
    expect(personUsage(rahul.id).entries).toBe(1);
    expect(deletePerson(rahul.id)).toBeNull();
    expect(deletePerson(asha.id)).toBeTruthy();
    expect(state().rows.people[asha.id].deleted_at).toBeTruthy();
  });

  it('sorts people into owes you, you owe and settled', () => {
    const b = new Map([[rahul.id, 500], [asha.id, -200]]);
    const kabir = createPerson({ name: 'Kabir', upi_id: null, phone: null, color: 'orange', emoji: null, note: null });
    const s = sortBalances([rahul, asha, kabir], b);
    expect([s.owesYou, s.youOwe, s.settled].map((l) => l.map((p) => p.name))).toEqual([['Rahul'], ['Asha'], ['Kabir']]);
  });

  it('shows initials for the avatar', () => {
    expect(initialsOf('Rahul Kumar')).toBe('RK');
    expect(initialsOf('asha')).toBe('A');
    expect(initialsOf('  ')).toBe('?');
    expect(initialsOf('Dev Kumar Singh')).toBe('DS');
  });

  it('opening Quick Add with a group sets the draft group', () => {
    const env: DraftEnv = { today: TODAY, timeZone: TZ, baseCurrency: 'INR', txns: {}, defaults: { accountId: 'a', toAccountId: null, modeId: 'm' } };
    expect(draftFromPrefill({ group_id: 'g1' }, env).group_id).toBe('g1');
  });
});
