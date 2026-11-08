import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptyRows, useDB } from '@/data/store';
import { setPrefs } from '@/lib/prefs';
import { NoteMarkdown } from '@/features/claude/NotesList';
import { describePlan } from '@/features/dataio/RestoreSheet';
import { linesSlot, splitSlot } from '@/features/people/quickadd';
import { ME, equalDraft } from '@core/splits.ts';
import type { Profile, Transaction } from '@core/types.ts';

const render = (md: string) => renderToStaticMarkup(createElement(NoteMarkdown, { content: md }));

describe('NoteMarkdown treats Claude-written notes as untrusted', () => {
  it('never renders an image element, so nothing is fetched when a note opens', () => {
    const html = render('Before ![the receipt](https://evil.example/x?d=balance-482500) after');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('evil.example');
    expect(html).toContain('the receipt');
  });

  it('drops an image with no alt text entirely', () => {
    const html = render('![](https://evil.example/pixel.gif)');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('evil.example');
  });

  it('opens https links in a new tab without the opener', () => {
    const html = render('[Docs](https://example.com/help)');
    expect(html).toContain('href="https://example.com/help"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('renders other schemes as plain text, not links', () => {
    for (const href of ['http://example.com', 'javascript:alert(1)', 'data:text/html,hi', 'mailto:a@b.co', 'tel:100']) {
      const html = render(`[click me](${href})`);
      expect(html, href).not.toContain('<a ');
      expect(html, href).toContain('click me');
    }
  });
});

describe('describePlan', () => {
  it('says what a restore adds, replaces and keeps', () => {
    expect(describePlan({ add: 120, replace: 4, keepLocal: 9 })).toBe('Adds 120, replaces 4 older rows, keeps 9 newer rows on this device.');
  });

  it('leaves out what does not happen and handles singular rows', () => {
    expect(describePlan({ add: 0, replace: 0, keepLocal: 0 })).toBe('Adds 0.');
    expect(describePlan({ add: 2, replace: 1, keepLocal: 1 })).toBe('Adds 2, replaces 1 older row, keeps 1 newer row on this device.');
  });

  it('is in the past tense once written', () => {
    expect(describePlan({ add: 3, replace: 0, keepLocal: 2 }, true)).toBe('Added 3, kept 2 newer rows on this device.');
  });
});

const profile: Profile = {
  id: 'u', display_name: null, timezone: 'Asia/Kolkata', base_currency: 'INR', number_format: 'indian', month_start_day: 1, week_start: 1,
  upi_id: null, upi_name: null, settings: {}, onboarded_at: '2026-01-01T00:00:00Z',
};

beforeEach(() => {
  useDB.setState({ userId: 'u', profile, rows: emptyRows(), outbox: [] });
  setPrefs({ hideAmounts: false });
});
afterEach(() => setPrefs({ hideAmounts: false }));

const txn = (over: Partial<Transaction>): Transaction => ({ kind: 'expense', category_id: null, amount: 1000, ...over }) as Transaction;

describe('linesSlot.patchTxn', () => {
  const lines = [{ category_id: 'food', amount: 1000, note: '' }];

  it('sets the category of an uncategorised expense or income', () => {
    expect(linesSlot.patchTxn?.(lines, txn({ kind: 'expense' }))).toEqual({ category_id: 'food' });
    expect(linesSlot.patchTxn?.(lines, txn({ kind: 'income' }))).toEqual({ category_id: 'food' });
  });

  it('leaves a transfer alone when a lines value was left over from before', () => {
    expect(linesSlot.patchTxn?.(lines, txn({ kind: 'transfer' }))).toEqual({});
  });

  it('keeps a category that is already chosen', () => {
    expect(linesSlot.patchTxn?.(lines, txn({ category_id: 'rent' }))).toEqual({});
  });
});

describe('split validation honours Hide amounts', () => {
  const unbalanced = { ...equalDraft([ME, 'rahul']), method: 'exact' as const, values: { [ME]: 30000, rahul: 10000 } };
  const draft = { kind: 'expense', amount: 100000, currency: 'INR' } as never;

  it('names the amount when amounts are shown', () => {
    expect(splitSlot.validate?.(unbalanced, draft)).toContain('₹');
    expect(splitSlot.validate?.(unbalanced, draft)).toMatch(/[0-9]/);
  });

  it('shows only a masked amount when they are hidden', () => {
    setPrefs({ hideAmounts: true });
    const text = splitSlot.validate?.(unbalanced, draft) ?? '';
    expect(text).toContain('₹••••');
    expect(text).not.toMatch(/[0-9]/);
  });
});
