import { describe, expect, it } from 'vitest';
import { UNVERIFIED_UPI_APP_SCHEMES, isValidVpa, upiAmount, upiAppLinks, upiLink } from '@core/upi.ts';

describe('upiAmount', () => {
  it('writes rupees with two decimals from paise, with no float in between', () => {
    expect(upiAmount(90000)).toBe('900.00');
    expect(upiAmount(1)).toBe('0.01');
    expect(upiAmount(12345)).toBe('123.45');
    expect(upiAmount(10)).toBe('0.10');
    expect(upiAmount(299999999)).toBe('2999999.99');
  });
});

describe('upiLink', () => {
  it('builds the standard link', () => {
    expect(upiLink({ vpa: 'amish@okhdfcbank', name: 'Amish Yadav', amount: 134000, note: 'Goa trip' })).toBe(
      'upi://pay?pa=amish@okhdfcbank&pn=Amish%20Yadav&am=1340.00&cu=INR&tn=Goa%20trip',
    );
  });

  it('leaves out what is missing: no name, no amount, no note', () => {
    expect(upiLink({ vpa: 'a.b@ybl' })).toBe('upi://pay?pa=a.b@ybl&cu=INR');
    expect(upiLink({ vpa: 'a.b@ybl', amount: null, name: '  ', note: '' })).toBe('upi://pay?pa=a.b@ybl&cu=INR');
  });

  it('encodes awkward characters and trims long text', () => {
    const link = upiLink({ vpa: 'x-y_z@paytm', name: 'Asha & Co.', amount: 50, note: `Dinner #2 ₹300\nthanks ${'x'.repeat(80)}` })!;
    expect(link).toContain('pn=Asha%20%26%20Co.');
    expect(link).toContain('am=0.50');
    expect(decodeURIComponent(link.split('tn=')[1]).length).toBeLessThanOrEqual(50);
    expect(link).not.toContain('\n');
    expect(link).not.toContain('+');
  });

  it('is null without a valid UPI ID or with an amount that is not whole paise', () => {
    expect(upiLink({ vpa: '' })).toBeNull();
    expect(upiLink({ vpa: 'no-at-sign' })).toBeNull();
    expect(upiLink({ vpa: 'a@b' })).toBeNull(); // the bank handle needs 2+ characters
    expect(upiLink({ vpa: 'amish@okhdfcbank', amount: 10.5 })).toBeNull();
    expect(upiLink({ vpa: 'amish@okhdfcbank', amount: -5 })).toBeNull();
    expect(upiLink({ vpa: 'amish@okhdfcbank&am=1' })).toBeNull(); // no smuggling parameters in
  });
});

describe('upiAppLinks', () => {
  it('lists the generic link first, then each app with the same parameters', () => {
    const links = upiAppLinks({ vpa: 'amish@okhdfcbank', amount: 20000 });
    expect(links.map((l) => l.app)).toEqual(['upi', 'gpay', 'phonepe', 'paytm']);
    const query = 'pa=amish@okhdfcbank&am=200.00&cu=INR';
    for (const l of links) expect(l.url).toBe(`${UNVERIFIED_UPI_APP_SCHEMES[l.app].base}?${query}`);
    expect(links[0].url).toBe(upiLink({ vpa: 'amish@okhdfcbank', amount: 20000 }));
  });

  it('is empty when the link cannot be built', () => {
    expect(upiAppLinks({ vpa: 'nope' })).toEqual([]);
  });
});

describe('isValidVpa', () => {
  it('matches what the database accepts', () => {
    expect(isValidVpa('rahul.k@okhdfcbank')).toBe(true);
    expect(isValidVpa('9000011001@ybl')).toBe(true);
    expect(isValidVpa('a b@ybl')).toBe(false);
    expect(isValidVpa(null)).toBe(false);
  });
});
