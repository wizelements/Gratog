import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextAtlantaSaturdayPickup } from '../../scripts/lib/next-atlanta-saturday-pickup.mjs';

const atlanta = date => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'long', hour: 'numeric', hourCycle: 'h23'
}).formatToParts(date).reduce((out, item) => ({ ...out, [item.type]: item.value }), {});

test('next Saturday stays inside Serenbe hours in EST and EDT', () => {
  for (const [input, expected, hour] of [
    ['2026-12-11T18:00:00Z', '2026-12-12T15:00:00.000Z', '10'],
    ['2026-07-03T18:00:00Z', '2026-07-04T15:00:00.000Z', '11'],
    ['2026-03-07T18:00:00Z', '2026-03-14T15:00:00.000Z', '11'],
    ['2026-10-31T18:00:00Z', '2026-11-07T15:00:00.000Z', '10'],
    ['2026-12-13T02:00:00Z', '2026-12-19T15:00:00.000Z', '10']
  ]) {
    const result = nextAtlantaSaturdayPickup(new Date(input));
    assert.equal(result.toISOString(), expected);
    assert.equal(atlanta(result).weekday, 'Saturday');
    assert.equal(atlanta(result).hour, hour);
  }
});
