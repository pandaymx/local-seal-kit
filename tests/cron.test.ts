import { describe, expect, test } from 'bun:test';
import {
  describeCronZh,
  get24hTimelineSlots,
  getNextRuns,
  parseCron,
} from '../src/utils/cronEngine';

describe('cronEngine', () => {
  test('parses 5-field cron and computes next runs accurately in UTC', () => {
    const start = new Date('2026-12-19T10:02:15Z');
    const runs = getNextRuns('*/15 * * * *', {
      mode: '5',
      count: 4,
      startDate: start,
      timeZone: 'UTC',
    });
    expect(runs.length).toBe(4);
    expect(runs.map((r) => r.localText)).toEqual([
      '2026-12-19 10:15:00',
      '2026-12-19 10:30:00',
      '2026-12-19 10:45:00',
      '2026-12-19 11:00:00',
    ]);
  });

  test('supports Asia/Shanghai timezone conversion', () => {
    const start = new Date('2026-12-19T00:00:00Z'); // 08:00 Beijing time
    const runs = getNextRuns('30 9 * * *', {
      mode: '5',
      count: 2,
      startDate: start,
      timeZone: 'Asia/Shanghai',
    });
    expect(runs[0].localText).toBe('2026-12-19 09:30:00');
    expect(runs[0].iso).toBe('2026-12-19T01:30:00.000Z');
    expect(runs[1].localText).toBe('2026-12-20 09:30:00');
  });

  test('supports 6-field Quartz L (last day of month) and #N (nth weekday)', () => {
    const start = new Date('2026-02-01T00:00:00Z');
    const lastDayRuns = getNextRuns('0 55 23 L * ?', {
      mode: '6',
      count: 2,
      startDate: start,
      timeZone: 'UTC',
    });
    // 2026 is not a leap year -> Feb has 28 days, Mar has 31 days
    expect(lastDayRuns[0].localText).toBe('2026-02-28 23:55:00');
    expect(lastDayRuns[1].localText).toBe('2026-03-31 23:55:00');

    // 3rd Friday of Dec 2026 (Dec 1 is Tuesday -> Fridays: 4, 11, 18)
    const friRuns = getNextRuns('0 0 18 ? * 5#3', {
      mode: '6',
      count: 1,
      startDate: new Date('2026-12-01T00:00:00Z'),
      timeZone: 'UTC',
    });
    expect(friRuns[0].localText).toBe('2026-12-18 18:00:00');
  });

  test('generates readable Chinese description and 24h timeline slots', () => {
    const parsed = parseCron('0 9 * * 1-5', '5');
    expect(describeCronZh(parsed)).toContain('09:00');
    const slots = get24hTimelineSlots('0 */2 * * *', '5', new Date('2026-12-19T00:00:00Z'), 'UTC');
    expect(slots.length).toBe(24);
    expect(slots.reduce((s, x) => s + x.count, 0)).toBe(12);
  });

  test('rejects invalid cron expression clearly', () => {
    expect(() => parseCron('61 * * * *', '5')).toThrow();
    expect(() => parseCron('*/5 * * *', '5')).toThrow();
    expect(() => parseCron('*/5 * * * *', '6')).toThrow();
  });
});
