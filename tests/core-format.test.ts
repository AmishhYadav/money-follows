import { describe, expect, it } from 'vitest';
import {
  fmtTime,
  weekdayName,
  monthName,
  fmtMonthKey,
  fmtDateShort,
  fmtDayMonth,
  fmtDateLong,
  fmtRelativeDay,
  fmtCountdown,
  fmtRange,
  plural,
} from '../supabase/functions/_shared/core/format.ts';

describe('core/format: date, time, range and plural formatting', () => {
  describe('fmtTime', () => {
    it('formats 12h time with AM/PM and 24h time', () => {
      expect(fmtTime('09:30', '12h')).toBe('9:30 AM');
      expect(fmtTime('14:45', '12h')).toBe('2:45 PM');
      expect(fmtTime('00:00', '12h')).toBe('12:00 AM');
      expect(fmtTime('12:00', '12h')).toBe('12:00 PM');
      expect(fmtTime('14:45', '24h')).toBe('14:45');
    });
  });

  describe('weekdayName & monthName', () => {
    it('returns full and short weekday and month names', () => {
      // 2026-11-08 is a Sunday
      expect(weekdayName('2026-11-08', false)).toBe('Sunday');
      expect(weekdayName('2026-11-08', true)).toBe('Sun');

      expect(monthName(11, false)).toBe('November');
      expect(monthName(11, true)).toBe('Nov');
    });
  });

  describe('fmtMonthKey', () => {
    it('formats YYYY-MM with conditional year display', () => {
      expect(fmtMonthKey('2026-11', 2026)).toBe('November');
      expect(fmtMonthKey('2025-11', 2026)).toBe('November 2025');
      expect(fmtMonthKey('2025-11', 2026, true)).toBe('Nov 2025');
    });
  });

  describe('fmtDateShort, fmtDayMonth & fmtDateLong', () => {
    it('formats date strings cleanly', () => {
      expect(fmtDateShort('2026-11-08')).toBe('Sun 8 Nov');
      expect(fmtDayMonth('2026-11-08', 2026)).toBe('8 Nov');
      expect(fmtDayMonth('2025-11-08', 2026)).toBe('8 Nov 2025');
      expect(fmtDateLong('2026-11-08')).toBe('Sunday, 8 November');
    });
  });

  describe('fmtRelativeDay & fmtCountdown', () => {
    const today = '2026-11-08';

    it('relative day outputs Today, Yesterday, Tomorrow or day name', () => {
      expect(fmtRelativeDay('2026-11-08', today)).toBe('Today');
      expect(fmtRelativeDay('2026-11-07', today)).toBe('Yesterday');
      expect(fmtRelativeDay('2026-11-09', today)).toBe('Tomorrow');
      expect(fmtRelativeDay('2026-11-11', today)).toBe('Wednesday');
      expect(fmtRelativeDay('2026-11-20', today)).toBe('Fri 20 Nov');
    });

    it('countdown outputs natural language time offsets', () => {
      expect(fmtCountdown('2026-11-08', today)).toBe('today');
      expect(fmtCountdown('2026-11-09', today)).toBe('tomorrow');
      expect(fmtCountdown('2026-11-13', today)).toBe('in 5 days');
      expect(fmtCountdown('2026-11-07', today)).toBe('yesterday');
      expect(fmtCountdown('2026-11-05', today)).toBe('3 days ago');
    });
  });

  describe('fmtRange & plural', () => {
    it('formats date ranges', () => {
      expect(fmtRange('2026-10-25', '2026-11-24')).toBe('25 Oct – 24 Nov');
    });

    it('formats singular and plural nouns with count', () => {
      expect(plural(1, 'day')).toBe('1 day');
      expect(plural(5, 'day')).toBe('5 days');
      expect(plural(0, 'transaction')).toBe('0 transactions');
      expect(plural(2, 'category', 'categories')).toBe('2 categories');
    });
  });
});

