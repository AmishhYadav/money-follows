import { describe, expect, it } from 'vitest';
import { SHARE_TOKEN_BYTES, SHARE_TOKEN_LENGTH, buildGroupPage, buildPersonPage, isShareToken, shareExpiry, shareLinkState, shareMessage, shareTokenFromBytes, type ShareProfile } from '@core/sharepage.ts';

const profile: ShareProfile = { display_name: 'Amish', upi_id: 'amish@okhdfcbank', upi_name: 'Amish Yadav', base_currency: 'INR', timezone: 'Asia/Kolkata' };
const NOW = new Date('2026-11-07T10:00:00Z');

describe('tokens', () => {
  it('16 random bytes become 22 URL-safe characters', () => {
    const bytes = new Uint8Array(SHARE_TOKEN_BYTES).map((_, i) => i * 17);
    const token = shareTokenFromBytes(bytes);
    expect(token).toHaveLength(SHARE_TOKEN_LENGTH);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(isShareToken(token)).toBe(true);
  });

  it('matches standard base64url on known input', () => {
    expect(shareTokenFromBytes(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-');
    expect(shareTokenFromBytes(new Uint8Array([0x4d, 0x61]))).toBe('TWE');
    expect(shareTokenFromBytes(new Uint8Array(16))).toBe('AAAAAAAAAAAAAAAAAAAAAA');
    expect(shareTokenFromBytes(new Uint8Array(16).fill(255))).toBe('_____________________w');
  });

  it('different bytes give different tokens', () => {
    const a = shareTokenFromBytes(new Uint8Array(16).fill(1));
    const b = shareTokenFromBytes(new Uint8Array(16).fill(2));
    expect(a).not.toBe(b);
  });

  it('only accepts the shape the database does', () => {
    expect(isShareToken('abc')).toBe(false);
    expect(isShareToken('x'.repeat(15))).toBe(false);
    expect(isShareToken('x'.repeat(65))).toBe(false);
    expect(isShareToken('x'.repeat(16))).toBe(true);
    expect(isShareToken('abc def ghi jkl mno pqr')).toBe(false);
    expect(isShareToken('../../etc/passwd/aaaa')).toBe(false);
    expect(isShareToken(undefined)).toBe(false);
  });
});

describe('expiry', () => {
  it('defaults to 30 days; 0 means never', () => {
    expect(shareExpiry(NOW)).toBe('2026-12-07T10:00:00.000Z');
    expect(shareExpiry(NOW, 7)).toBe('2026-11-14T10:00:00.000Z');
    expect(shareExpiry(NOW, 0)).toBeNull();
  });

  it('a link is active, expired (at the instant) or revoked', () => {
    expect(shareLinkState({ deleted_at: null, expires_at: null }, NOW)).toBe('active');
    expect(shareLinkState({ deleted_at: null, expires_at: '2026-11-07T10:00:01Z' }, NOW)).toBe('active');
    expect(shareLinkState({ deleted_at: null, expires_at: '2026-11-07T10:00:00Z' }, NOW)).toBe('expired');
    expect(shareLinkState({ deleted_at: '2026-11-01T00:00:00Z', expires_at: null }, NOW)).toBe('revoked');
  });
});

const t = (id: string, amount: number, over: Record<string, unknown> = {}) => ({
  id, kind: 'expense' as const, amount, amount_base: amount, my_share: null, paid_by_person_id: null, group_id: null,
  occurred_at: '2026-11-03T14:00:00Z', payee: null, note: null, deleted_at: null, ...over,
});
const sh = (transaction_id: string, person_id: string | null, amount: number) => ({ transaction_id, person_id, amount, deleted_at: null });

describe('person page', () => {
  const person = { id: 'rahul', name: 'Rahul', emoji: null, color: 'blue' as const };
  const dinner = t('d', 90000, { my_share: 30000, payee: 'Britto Beach Shack' });
  const movie = t('m', 84000, { my_share: 28000, note: 'Movie night', occurred_at: '2026-11-05T14:00:00Z' });
  const shares = [sh('d', null, 30000), sh('d', 'rahul', 30000), sh('m', null, 28000), sh('m', 'rahul', 28000)];

  it('shows the balance and only the items that make it up', () => {
    const page = buildPersonPage({
      person, profile, now: NOW, expires_at: '2026-12-01T00:00:00Z', txns: [dinner, movie], shares,
      settlements: [{ id: 's', kind: 'settle', from_person_id: 'rahul', to_person_id: null, amount: 40000, occurred_at: '2026-11-06T10:00:00Z', note: null, group_id: null, due_on: null, deleted_at: null }],
    });
    expect(page).toMatchObject({ kind: 'person', title: 'Rahul', balance: 18000, currency: 'INR', expires_at: '2026-12-01T00:00:00Z' });
    expect(page.owner).toEqual({ name: 'Amish', upi_id: 'amish@okhdfcbank', upi_name: 'Amish Yadav' });
    // 58,000 in, 40,000 paid: the movie (28,000) is partly covered; 18,000 of it is still open.
    expect(page.items).toEqual([{ date: '2026-11-05', label: 'Movie night', amount: 18000, due_on: null }]);
    expect(page.members).toEqual([]);
  });

  it('a loan carries its due date; a settled person has no items', () => {
    const loan = { id: 'l', kind: 'lend' as const, from_person_id: null, to_person_id: 'rahul', amount: 50000, occurred_at: '2026-11-04T10:00:00Z', note: 'Bike repair', group_id: null, due_on: '2026-11-12', deleted_at: null };
    const owing = buildPersonPage({ person, profile, now: NOW, expires_at: null, txns: [], shares: [], settlements: [loan] });
    expect(owing.balance).toBe(50000);
    expect(owing.items).toEqual([{ date: '2026-11-04', label: 'Bike repair', amount: 50000, due_on: '2026-11-12' }]);
    const square = buildPersonPage({ person, profile, now: NOW, expires_at: null, txns: [], shares: [], settlements: [loan, { ...loan, id: 'b', from_person_id: 'rahul', to_person_id: null, kind: 'settle' as const, due_on: null }] });
    expect(square.balance).toBe(0);
    expect(square.items).toEqual([]);
  });

  it('when I owe them the balance is negative', () => {
    const cab = t('c', 60000, { paid_by_person_id: 'rahul', my_share: 20000, payee: 'Cab' });
    const page = buildPersonPage({ person, profile, now: NOW, expires_at: null, txns: [cab], shares: [], settlements: [] });
    expect(page.balance).toBe(-20000);
    expect(page.items.map((i) => i.amount)).toEqual([20000]);
  });

  it('carries no ids, categories or accounts', () => {
    const page = buildPersonPage({ person, profile, now: NOW, expires_at: null, txns: [{ ...dinner, category_id: 'food-cat', account_id: 'acct-9' } as typeof dinner], shares, settlements: [] });
    const text = JSON.stringify(page);
    expect(text).not.toMatch(/food-cat|acct-9|category|account|user_id/);
    expect(Object.keys(page).sort()).toEqual(['as_of', 'balance', 'color', 'currency', 'emoji', 'expenses', 'expires_at', 'items', 'kind', 'members', 'owner', 'plan', 'time_zone', 'title']);
  });
});

describe('group page', () => {
  const group = { id: 'goa', name: 'Goa trip', emoji: '🏖️', color: 'teal' as const };
  const members = [{ id: 'asha', name: 'Asha' }, { id: 'rahul', name: 'Rahul' }];
  const stay = t('stay', 90000, { group_id: 'goa', payee: 'Baga stay' });
  const dinner = t('dinner', 60000, { group_id: 'goa', paid_by_person_id: 'asha', payee: 'Dinner', occurred_at: '2026-11-04T14:00:00Z' });
  const shares = [sh('stay', null, 30000), sh('stay', 'asha', 30000), sh('stay', 'rahul', 30000), sh('dinner', null, 20000), sh('dinner', 'asha', 20000), sh('dinner', 'rahul', 20000)];

  it('lists everyone\'s net, the fewest payments and the expenses', () => {
    const page = buildGroupPage({ group, members, profile, now: NOW, expires_at: null, txns: [stay, dinner], shares, settlements: [] });
    // Me: paid 90,000, owe 30,000 + 20,000 → +40,000. Asha: paid 60,000, owes 50,000 → +10,000. Rahul: -50,000.
    expect(page.members).toEqual([
      { name: 'Amish', net: 40000, is_owner: true },
      { name: 'Asha', net: 10000, is_owner: false },
      { name: 'Rahul', net: -50000, is_owner: false },
    ]);
    expect(page.plan).toEqual([
      { from: 'Rahul', to: 'Amish', amount: 40000, to_owner: true },
      { from: 'Rahul', to: 'Asha', amount: 10000, to_owner: false },
    ]);
    expect(page.expenses.map((e) => [e.label, e.paid_by])).toEqual([['Dinner', 'Asha'], ['Baga stay', 'Amish']]);
    expect(page.balance).toBeNull();
  });

  it('a recorded payment takes the plan down', () => {
    const paid = { id: 'p', kind: 'settle' as const, from_person_id: 'rahul', to_person_id: null, amount: 40000, occurred_at: '2026-11-06T10:00:00Z', note: null, group_id: 'goa', due_on: null, deleted_at: null };
    const page = buildGroupPage({ group, members, profile, now: NOW, expires_at: null, txns: [stay, dinner], shares, settlements: [paid] });
    expect(page.plan).toEqual([{ from: 'Rahul', to: 'Asha', amount: 10000, to_owner: false }]);
  });

  it('names the owner "The organiser" when the profile has no name', () => {
    const page = buildGroupPage({ group, members, profile: { ...profile, display_name: null }, now: NOW, expires_at: null, txns: [stay], shares, settlements: [] });
    expect(page.members[0].name).toBe('The organiser');
  });
});

describe('share message', () => {
  const url = 'https://money-follows.vercel.app/s/abc';
  it('says who owes whom, or leaves the amount out when amounts are hidden', () => {
    expect(shareMessage({ name: 'Rahul', balance: 134000, amountText: '₹1,340', url })).toBe(`Hi Rahul, you owe me ₹1,340. The details and a pay button are here: ${url}`);
    expect(shareMessage({ name: 'Rahul', balance: -50000, amountText: '₹500', url })).toBe(`Hi Rahul, I owe you ₹500. The details are here: ${url}`);
    expect(shareMessage({ name: 'Rahul', balance: 0, amountText: '₹0', url })).toContain('all square');
    const hidden = shareMessage({ name: 'Rahul', balance: 134000, amountText: null, url });
    expect(hidden).not.toMatch(/₹|\d{3}/);
    expect(hidden).toContain(url);
  });
});
