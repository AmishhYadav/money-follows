import { describe, expect, it } from 'vitest';
import {
  detectCsvPreset,
  parseCsv,
  parseCsvTable,
  serializeCsv,
} from '../supabase/functions/_shared/core/csv.ts';

describe('core/csv — RFC-4180 edge cases and app presets', () => {
  it('handles UTF-8 BOM, quoted commas, embedded newlines, and escaped double quotes', () => {
    const raw =
      '\uFEFFDate,Description,Amount\r\n' +
      '2026-11-07,"Coffee, ""Blue Tokai""\nIndiranagar","₹1,250.50"\r\n' +
      '06/11/2026,"Simple row",450\n';

    const table = parseCsvTable(raw);
    expect(table).toHaveLength(3);
    expect(table[0]).toEqual(['Date', 'Description', 'Amount']);
    expect(table[1][1]).toBe('Coffee, "Blue Tokai"\nIndiranagar');
    expect(table[1][2]).toBe('₹1,250.50');

    const roundTrip = serializeCsv(['Date', 'Description', 'Amount'], [table[1], table[2]]);
    const reparsed = parseCsvTable(roundTrip);
    expect(reparsed[1][1]).toBe('Coffee, "Blue Tokai"\nIndiranagar');
  });

  it('auto-detects and parses Money Manager preset', () => {
    const csv = `Date,Account,Category,Subcategory,Note,INR,Income/Expense,Description
07/11/2026,HDFC Bank,Food,Dining,Swiggy Dinner,420.00,Expense,Ordered biriyani
01/11/2026,HDFC Bank,Salary,,Monthly Salary,95000.00,Income,November pay`;

    const res = parseCsv(csv);
    expect(res.preset).toBe('money_manager');
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0].amount).toBe(42000);
    expect(res.rows[0].kind).toBe('expense');
    expect(res.rows[0].payee).toBe('Swiggy Dinner');
    expect(res.rows[1].amount).toBe(9500000);
    expect(res.rows[1].kind).toBe('income');
  });

  it('auto-detects and parses Walnut / axio preset', () => {
    const csv = `Date,Place,Amount,Dr/Cr,Account,Category,Tags,Notes
07-11-2026,Zomato,"1,250.00",Dr,HDFC 4821,Food,"dinner,weekend",Team meal
06-11-2026,Cashback,150.00,Cr,Paytm,Refund,,Promo cashback`;

    const res = parseCsv(csv);
    expect(res.preset).toBe('walnut');
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0].amount).toBe(125000);
    expect(res.rows[0].kind).toBe('expense');
    expect(res.rows[0].tags).toEqual(['dinner', 'weekend']);
    expect(res.rows[1].kind).toBe('income');
  });

  it('auto-detects and parses Spendee preset (signed amounts)', () => {
    const csv = `Date,Wallet,Type,Category name,Amount,Currency,Note,Labels,Author
2026-11-07T12:30:00Z,Main Bank,Expense,Groceries,-840.50,INR,Bigbasket,weekly,Aarav
2026-11-05T09:00:00Z,Main Bank,Income,Freelance,12000.00,INR,Design sprint,,Aarav`;

    const res = parseCsv(csv);
    expect(res.preset).toBe('spendee');
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0].date).toBe('2026-11-07');
    expect(res.rows[0].amount).toBe(84050);
    expect(res.rows[0].kind).toBe('expense');
    expect(res.rows[1].amount).toBe(1200000);
    expect(res.rows[1].kind).toBe('income');
  });

  it('auto-detects and parses Splitwise preset and skips Total balance row', () => {
    const csv = `Date,Description,Category,Cost,Currency
2026-11-04,Goa Airbnb,Hotel,14500.00,INR
2026-11-05,Total balance, ,14500.00,INR`;

    expect(detectCsvPreset(['Date', 'Description', 'Category', 'Cost', 'Currency'])).toBe(
      'splitwise',
    );
    const res = parseCsv(csv);
    expect(res.preset).toBe('splitwise');
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].payee).toBe('Goa Airbnb');
    expect(res.rows[0].amount).toBe(1450000);
    expect(res.skipped).toHaveLength(1);
  });

  it('parses generic Indian bank statement with separate Debit/Credit columns and lakh commas', () => {
    const csv = `Date,Narration,Chq./Ref.No.,Withdrawal Amt.,Deposit Amt.,Closing Balance
07/11/26,UPI-SWIGGY-swiggy@axisbank-431211223344,431211223344,340.00,,45,660.00
01/11/26,NEFT CR-ACME INDIA PVT LTD,NEFT112233,,1,25,000.00,46,000.00`;

    const res = parseCsv(csv);
    expect(res.preset).toBe('bank_generic');
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0].date).toBe('2026-11-07');
    expect(res.rows[0].amount).toBe(34000);
    expect(res.rows[0].kind).toBe('expense');
    expect(res.rows[0].dedupeKey).toBe('ref:431211223344');
    expect(res.rows[1].amount).toBe(12500000);
    expect(res.rows[1].kind).toBe('income');
  });
});
