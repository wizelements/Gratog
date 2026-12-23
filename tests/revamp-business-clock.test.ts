import { it, expect } from 'vitest';
import { businessClock } from '../lib/business-clock';

it.each([
  ['2026-03-08', '05','05'], ['2026-03-09','04','05'],
  ['2026-11-01','04','04'], ['2026-11-02','05','04'],
])('uses both Eastern calendar boundaries on %s', (date,start,previous) => {
  const clock = businessClock(new Date(date+'T12:00:00Z'),'today');
  expect(clock.start.toISOString()).toBe(date+'T'+start+':00:00.000Z');
  expect(clock.yesterday.getUTCHours()).toBe(Number(previous));
});
it('groups reporting days by the market time zone across the year boundary',()=>{
  const now = new Date('2027-01-01T04:59:00Z');
  expect(businessClock(now,'week').start.toISOString()).toBe('2026-12-25T05:00:00.000Z');
  expect(businessClock(now,'month').start.toISOString()).toBe('2026-12-02T05:00:00.000Z');
});
