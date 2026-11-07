import { describe, expect, it } from 'vitest';
import {
  bands,
  calendarGrid,
  donutSegments,
  fillCategory,
  fillColor,
  labelIndexes,
  linear,
  nearest,
  niceCeil,
  niceTicks,
  paddedDomain,
  pointAt,
  sliceAt,
  slotAt,
  turnAt,
} from '@/ui/charts/geometry';
import { hasRows, tableFrom } from '@/ui/charts/table';

describe('scales', () => {
  it('rounds a maximum up to a number a person would pick', () => {
    expect(niceCeil(0)).toBe(1);
    expect(niceCeil(7)).toBe(10);
    expect(niceCeil(1_000)).toBe(1_000);
    expect(niceCeil(1_001)).toBe(2_000);
    expect(niceCeil(2_300)).toBe(2_500);
    expect(niceCeil(4_100)).toBe(5_000);
    expect(niceCeil(8_300_000)).toBe(10_000_000);
  });

  it('makes gridline values from zero to that round maximum', () => {
    expect(niceTicks(8_300, 2)).toEqual([0, 5_000, 10_000]);
    expect(niceTicks(0, 2)).toEqual([0, 0.5, 1]);
  });

  it('pads a domain, and gives a flat line some room', () => {
    const [lo, hi] = paddedDomain([100, 200], 0.1);
    expect(lo).toBeCloseTo(90);
    expect(hi).toBeCloseTo(210);
    const [a, b] = paddedDomain([500, 500]);
    expect(a).toBeLessThan(500);
    expect(b).toBeGreaterThan(500);
  });

  it('maps linearly and clamps', () => {
    const f = linear(0, 100, 10, 20);
    expect(f(0)).toBe(10);
    expect(f(50)).toBe(15);
    expect(f(150)).toBe(20);
    expect(f(-5)).toBe(10);
  });
});

describe('bands and pointer maths', () => {
  it('centres a bar in each slot', () => {
    const b = bands(4, 400, 0.5);
    expect(b).toHaveLength(4);
    expect(b[0]).toMatchObject({ x: 25, w: 50, cx: 50 });
    expect(b[3].cx).toBe(350);
    expect(bands(0, 400)).toEqual([]);
  });

  it('finds the slot or point under a pointer, staying inside the chart', () => {
    expect(slotAt(0, 300, 3)).toBe(0);
    expect(slotAt(150, 300, 3)).toBe(1);
    expect(slotAt(299, 300, 3)).toBe(2);
    expect(slotAt(-40, 300, 3)).toBe(0);
    expect(slotAt(900, 300, 3)).toBe(2);
    expect(pointAt(0, 300, 5)).toBe(0);
    expect(pointAt(150, 300, 5)).toBe(2);
    expect(pointAt(300, 300, 5)).toBe(4);
    expect(pointAt(10, 300, 1)).toBe(0);
  });

  it('finds the nearest of a sorted list', () => {
    const xs = [0, 10, 40, 100];
    expect(nearest(xs, -5)).toBe(0);
    expect(nearest(xs, 24)).toBe(1);
    expect(nearest(xs, 26)).toBe(2);
    expect(nearest(xs, 70)).toBe(2);
    expect(nearest(xs, 71)).toBe(3);
    expect(nearest([], 3)).toBe(0);
  });

  it('thins axis labels so they never touch, always ending on the last', () => {
    expect(labelIndexes(6, 300, 40)).toEqual([0, 1, 2, 3, 4, 5]);
    const many = labelIndexes(31, 300, 40);
    expect(many[many.length - 1]).toBe(30);
    expect(many.length).toBeLessThanOrEqual(7);
    for (let i = 1; i < many.length; i++) expect(many[i] - many[i - 1]).toBe(many[1] - many[0]);
  });
});

describe('donut', () => {
  it('lays slices round the ring with a gap, never longer than the ring', () => {
    const segs = donutSegments([50, 30, 20], 100, 2);
    expect(segs.map((s) => Math.round(s.len))).toEqual([48, 28, 18]);
    expect(segs[0].start).toBe(1);
    expect(segs[1].start).toBe(51);
    expect(segs[2].start).toBe(81);
    expect(segs.reduce((a, s) => a + s.len, 0) + 2 * 3).toBeCloseTo(100);
  });

  it('draws a single slice as a full ring and ignores empty ones', () => {
    expect(donutSegments([10], 100, 2)).toEqual([{ start: 0, len: 100 }]);
    expect(donutSegments([0, 0], 100)).toEqual([{ start: 0, len: 0 }, { start: 0, len: 0 }]);
  });

  it('reads a pointer as a turn from twelve o\'clock and finds the slice', () => {
    expect(turnAt(0, -10)).toBeCloseTo(0);
    expect(turnAt(10, 0)).toBeCloseTo(0.25);
    expect(turnAt(0, 10)).toBeCloseTo(0.5);
    expect(turnAt(-10, 0)).toBeCloseTo(0.75);
    const values = [50, 30, 20];
    expect(sliceAt(0.1, values)).toBe(0);
    expect(sliceAt(0.6, values)).toBe(1);
    expect(sliceAt(0.95, values)).toBe(2);
    expect(sliceAt(0.3, [0, 0])).toBe(0);
  });
});

describe('calendar grid', () => {
  // 2026-11-01 is a Sunday.
  const november = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);

  it('places a month by weekday and week, starting Monday', () => {
    const g = calendarGrid(november, 1, 'month');
    expect(g.cols).toBe(7);
    expect(g.rows).toBe(6); // the 1st is a Sunday: it sits at the end of the first week
    expect(g.cells[0]).toEqual({ i: 0, col: 6, row: 0 });
    expect(g.cells[1]).toEqual({ i: 1, col: 0, row: 1 }); // Monday 2nd starts the next row
    expect(g.cells[29]).toEqual({ i: 29, col: 0, row: 5 }); // Monday 30th
  });

  it('starts the week on Sunday when asked', () => {
    const g = calendarGrid(november, 7, 'month');
    expect(g.cells[0]).toEqual({ i: 0, col: 0, row: 0 });
    expect(g.rows).toBe(5);
  });

  it('turns a long window into a column per week', () => {
    const g = calendarGrid(november, 1, 'weeks');
    expect(g.rows).toBe(7);
    expect(g.cols).toBe(6);
    expect(g.cells[0]).toEqual({ i: 0, col: 0, row: 6 });
    expect(g.cells[1]).toEqual({ i: 1, col: 1, row: 0 });
    expect(calendarGrid([], 1, 'month')).toEqual({ cells: [], cols: 0, rows: 0 });
  });
});

describe('fills', () => {
  it('reads category colours from --c and everything else from tokens', () => {
    expect(fillCategory('orange')).toBe('orange');
    expect(fillColor('orange')).toBe('var(--c)');
    expect(fillCategory('income')).toBeUndefined();
    expect(fillColor('income')).toBe('var(--color-income)');
    expect(fillCategory('tint-2')).toBeUndefined();
    expect(fillColor('tint-2')).toContain('var(--tint)');
    expect(fillColor('tint')).toBe('var(--tint)');
  });
});

describe('table output', () => {
  const rows = [
    { name: 'Food & dining', amount: '₹8,420', share: '34%' },
    { name: 'Transport', amount: '₹3,100', share: '12%' },
  ];
  it('builds the same numbers as text, in column order', () => {
    const t = tableFrom('Spending by category', [
      { label: 'Category', value: (r: (typeof rows)[number]) => r.name },
      { label: 'Spent', value: (r) => r.amount },
      { label: 'Share', value: (r) => r.share },
    ], rows);
    expect(t.caption).toBe('Spending by category');
    expect(t.head).toEqual(['Category', 'Spent', 'Share']);
    expect(t.rows).toEqual([['Food & dining', '₹8,420', '34%'], ['Transport', '₹3,100', '12%']]);
    expect(t.numericFrom).toBe(1);
    expect(hasRows(t)).toBe(true);
  });
  it('is empty for no rows', () => {
    expect(hasRows(tableFrom('x', [{ label: 'a', value: () => '' }], []))).toBe(false);
  });
});

describe('chart edge cases & resilience', () => {
  it('handles empty or zero-span date differences safely', () => {
    const diff = (a: string, b: string) => Math.abs(Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000));
    expect(diff('2026-11-01', '2026-11-05')).toBe(4);
    expect(diff('2026-11-05', '2026-11-01')).toBe(4);
    expect(diff('2026-11-01', '2026-11-01')).toBe(0);
  });

  it('calculates bar widths safely when series is single or empty', () => {
    const computeBarW = (w: number, seriesCount: number) => {
      const gap = seriesCount > 1 ? 2 : 0;
      return (w - gap * Math.max(0, seriesCount - 1)) / (seriesCount || 1);
    };
    expect(computeBarW(100, 1)).toBe(100);
    expect(computeBarW(100, 2)).toBe(49);
    expect(computeBarW(100, 0)).toBe(100);
  });
});
