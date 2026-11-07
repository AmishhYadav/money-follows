import { describe, expect, it } from 'vitest';
import {
  dedupeKey,
  isDuplicate,
  sha256Hex,
  smsHash,
} from '../supabase/functions/_shared/core/dedupe.ts';
import type { Transaction, UUID } from '../supabase/functions/_shared/core/types.ts';

describe('core/dedupe — SHA-256, smsHash, dedupeKey, and duplicate detection', () => {
  it('computes standard FIPS 180-4 SHA-256 hex digests', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('normalises whitespace and casing in smsHash', () => {
    const a = smsHash('Rs.240.00   spent on HDFC Bank Card  ending 4821');
    const b = smsHash('  rs.240.00 spent on hdfc bank card ending 4821 \n');
    expect(a).toBe(b);
    expect(a).toHaveLength(64);
  });

  it('prefers UPI ref, then bank ref, then deterministic content fingerprint', () => {
    expect(
      dedupeKey({
        upiRef: '431211223344',
        amount: 24000,
        date: '2026-11-07',
        payee: 'Swiggy',
      }),
    ).toBe('upi:431211223344');

    expect(
      dedupeKey({
        bankRef: 'NEFT99887766',
        amount: 500000,
        date: '2026-11-07',
        payee: 'Acme',
      }),
    ).toBe('ref:NEFT99887766');

    const fp1 = dedupeKey({
      accountId: 'acct-1',
      amount: 25000,
      direction: 'expense',
      date: '2026-11-07',
      payee: 'Chai',
    });
    const fp2 = dedupeKey({
      accountId: 'acct-1',
      amount: 25000,
      direction: 'expense',
      date: '2026-11-07',
      payee: 'chai',
    });
    expect(fp1).toBe(fp2);
    expect(fp1.startsWith('fp:')).toBe(true);
  });

  it('detects duplicates by dedupe_key, sms_hash, or matching (date, amount, kind, payee)', () => {
    const existing: Pick<
      Transaction,
      'dedupe_key' | 'meta' | 'amount' | 'occurred_at' | 'kind' | 'account_id' | 'payee' | 'note' | 'deleted_at'
    >[] = [
      {
        dedupe_key: 'upi:431211223344',
        meta: { sms_hash: 'hash-abc' },
        amount: 24000,
        occurred_at: '2026-11-07T12:00:00.000Z',
        kind: 'expense',
        account_id: 'acct-1' as UUID,
        payee: 'Swiggy',
        note: '',
        deleted_at: null,
      },
    ];

    // Match by dedupe_key
    expect(
      isDuplicate(
        { dedupe_key: 'upi:431211223344', amount: 24000, date: '2026-11-07' },
        existing,
      ),
    ).toBe(true);

    // Match by sms_hash
    expect(
      isDuplicate(
        { sms_hash: 'hash-abc', amount: 99900, date: '2026-11-01' },
        existing,
      ),
    ).toBe(true);

    // Match by same date + amount + kind + folded payee
    expect(
      isDuplicate(
        {
          amount: 24000,
          date: '2026-11-07',
          kind: 'expense',
          account_id: 'acct-1' as UUID,
          payee: 'SWIGGY',
        },
        existing,
      ),
    ).toBe(true);

    // Non-duplicate on different date
    expect(
      isDuplicate(
        {
          amount: 24000,
          date: '2026-11-08',
          kind: 'expense',
          account_id: 'acct-1' as UUID,
          payee: 'Swiggy',
        },
        existing,
      ),
    ).toBe(false);
  });
});
