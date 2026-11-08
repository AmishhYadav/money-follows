import { describe, expect, it } from 'vitest';
import {
  escapeCsvCell,
  parseCsvDate,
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

describe('core/csv — formula injection', () => {
  it('prefixes an apostrophe to text that a spreadsheet would run, and only to text', () => {
    expect(escapeCsvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(escapeCsvCell('+91 98765')).toBe("'+91 98765");
    expect(escapeCsvCell('-cmd')).toBe("'-cmd");
    expect(escapeCsvCell('@home')).toBe("'@home");
    expect(escapeCsvCell('\tTabbed')).toBe("'\tTabbed");
    expect(escapeCsvCell('\rCR')).toBe('"\'\rCR"');
    // numeric cells stay numeric
    expect(escapeCsvCell('-240.00')).toBe('-240.00');
    expect(escapeCsvCell('+5')).toBe('+5');
    expect(escapeCsvCell(-240)).toBe('-240');
    expect(escapeCsvCell('Plain')).toBe('Plain');
    expect(escapeCsvCell('')).toBe('');
  });

  it('round-trips our own escaped text through parseCsv', () => {
    const csv = serializeCsv(['Date', 'Payee', 'Note', 'Amount'], [['2026-11-05', '=1+1', '@x', '-240.00']]);
    const res = parseCsv(csv);
    expect(res.rows[0].payee).toContain('1+1');
    expect(res.rows[0].raw.Payee).toBe('=1+1');
    expect(res.rows[0].raw.Note).toBe('@x');
    expect(res.rows[0].amount).toBe(24000);
  });

  it('keeps a genuine leading apostrophe', () => {
    const res = parseCsv("Date,Payee,Amount\n2026-11-05,'Quick Mart,100");
    expect(res.rows[0].raw.Payee).toBe("'Quick Mart");
  });
});

describe('core/csv — signed amounts, timestamps, quoting, kind column', () => {
  it('reads a single signed Amount column: negatives are expenses, positives income', () => {
    const res = parseCsv('Date,Narration,Amount\n2026-11-05,Swiggy,-250.00\n2026-11-01,Salary,50000.00');
    expect(res.rows.map((r) => [r.kind, r.amount])).toEqual([['expense', 25000], ['income', 5000000]]);
  });

  it('keeps an all-positive amount column as expenses (no sign information)', () => {
    const res = parseCsv('Date,Narration,Amount\n2026-11-05,Swiggy,250.00\n2026-11-06,Zomato,120.00');
    expect(res.rows.map((r) => r.kind)).toEqual(['expense', 'expense']);
  });

  it('does not apply the signed rule when a direction column exists', () => {
    const res = parseCsv('Date,Narration,Amount,Type\n2026-11-05,Swiggy,-250.00,Expense\n2026-11-06,Refund,50.00,Income');
    expect(res.rows.map((r) => r.kind)).toEqual(['expense', 'income']);
  });

  it('reads the Kind column of our own export (income and transfer survive)', () => {
    const csv = 'Date,Kind,Amount,Payee\n2026-11-05,income,100.00,Pay\n2026-11-06,transfer,50.00,Move\n2026-11-07,expense,10.00,Tea';
    expect(parseCsv(csv).rows.map((r) => r.kind)).toEqual(['income', 'transfer', 'expense']);
  });

  it('splits `a, "b,c"` (space before the opening quote) into two cells', () => {
    expect(parseCsvTable('a, "b,c"')).toEqual([['a', 'b,c']]);
    expect(parseCsvTable('x,  "he said ""hi"""')).toEqual([['x', 'he said "hi"']]);
  });

  it('converts ISO instants with Z or an offset to the owner timezone', () => {
    expect(parseCsvDate('2026-11-07T20:00:00Z', 'Asia/Kolkata')).toBe('2026-11-08');
    expect(parseCsvDate('2026-11-07T20:00:00Z', 'UTC')).toBe('2026-11-07');
    expect(parseCsvDate('2026-11-07T23:30:00-05:00', 'Asia/Kolkata')).toBe('2026-11-08');
    expect(parseCsvDate('2026-11-07T20:00:00+05:30', 'Asia/Kolkata')).toBe('2026-11-07');
    // naive timestamps are already local: the date prefix wins
    expect(parseCsvDate('2026-11-07T20:00:00', 'Asia/Kolkata')).toBe('2026-11-07');
    expect(parseCsvDate('2026-11-07', 'Asia/Kolkata')).toBe('2026-11-07');
  });

  it('applies the timezone option in parseCsv', () => {
    const csv = 'Date,Narration,Amount\n2026-11-07T20:00:00Z,Late night,-10.00';
    expect(parseCsv(csv, { timeZone: 'Asia/Kolkata' }).rows[0].date).toBe('2026-11-08');
  });

  it('scales amounts for currencies that do not have two decimals', () => {
    const csv = 'Date,Narration,Amount,Currency\n2026-11-05,Ramen,1500,JPY\n2026-11-05,Coffee,12.50,USD';
    const rows = parseCsv(csv).rows;
    expect(rows[0].amount).toBe(1500);
    expect(rows[1].amount).toBe(1250);
  });
});
