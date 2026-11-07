import { describe, expect, it } from 'vitest';
import { dataCodewords, qrEncode, qrPath } from '@core/qr.ts';

describe('QR capacity tables', () => {
  it('match the published data capacities (codewords) for versions 1 to 12', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((v) => dataCodewords(v, 'L'))).toEqual([19, 34, 55, 80, 108, 136, 156, 194, 232, 274, 324, 370]);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((v) => dataCodewords(v, 'M'))).toEqual([16, 28, 44, 64, 86, 108, 124, 154, 182, 216, 254, 290]);
  });
});

describe('qrEncode', () => {
  it('picks the smallest version that fits', () => {
    expect(qrEncode('hi').version).toBe(1);
    expect(qrEncode('x'.repeat(14), 'M').version).toBe(1); // 14 bytes fit version 1-M
    expect(qrEncode('x'.repeat(15), 'M').version).toBe(2);
    expect(qrEncode('x'.repeat(200), 'M').size).toBe(4 * qrEncode('x'.repeat(200), 'M').version + 17);
  });

  it('draws the three finder patterns, the timing lines and the dark module', () => {
    const { modules: m, size } = qrEncode('upi://pay?pa=amish@okhdfcbank&am=200.00&cu=INR');
    const finder = (x0: number, y0: number) => {
      for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
        const edge = x === 0 || y === 0 || x === 6 || y === 6;
        const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        expect(m[y0 + y][x0 + x]).toBe(edge || core);
      }
    };
    finder(0, 0);
    finder(size - 7, 0);
    finder(0, size - 7);
    for (let i = 8; i < size - 8; i++) {
      expect(m[6][i]).toBe(i % 2 === 0);
      expect(m[i][6]).toBe(i % 2 === 0);
    }
    expect(m[size - 8][8]).toBe(true);
  });

  it('is deterministic, and the path covers exactly the dark modules', () => {
    const a = qrEncode('same text');
    const b = qrEncode('same text');
    expect(a.modules).toEqual(b.modules);
    const path = qrPath(a, 0);
    const squares = [...path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)];
    const covered = squares.reduce((n, s) => n + Number(s[3]), 0);
    expect(covered).toBe(a.modules.flat().filter(Boolean).length);
  });

  it('refuses text that cannot fit', () => {
    expect(() => qrEncode('x'.repeat(400))).toThrow(RangeError);
  });

  it('handles non-ASCII text as UTF-8', () => {
    expect(() => qrEncode('₹ 1,340 to Asha')).not.toThrow();
  });
});
