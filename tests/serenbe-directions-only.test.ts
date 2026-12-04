// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GET } from '../app/api/ics/market-route/route';
import { getPublicMarketDirections } from '../app/markets/serenbe-directions';

const address = '10640 Serenbe Lane, Chattahoochee Hills, GA 30268';

describe('Serenbe directions on the public Markets card', () => {
  const legacy = {
    id: 'serenbe',
    addressLine: '10950 Hutcheson Ferry Rd, Chattahoochee Hills, GA 30268',
    mapsUrl: 'https://maps.google.com/?q=10950+Hutcheson+Ferry+Rd',
    hours: '09:00-12:00',
  };

  it('corrects both curated and hydrated legacy directions without mutating the feed', () => {
    for (const market of [legacy, { ...legacy, mapsUrl: undefined }]) {
      const directions = getPublicMarketDirections(market);
      expect(directions.address).toBe(address);
      expect(new URL(directions.mapsUrl).searchParams.get('q')).toBe(address);
      expect(market.addressLine).toContain('10950');
      expect(market.hours).toBe('09:00-12:00');
    }
  });

  it('preserves a different market even when its display name contains Serenbe', () => {
    const separate = { ...legacy, id: 'serenbe-holiday-market', name: 'Serenbe Holiday Market' };
    expect(getPublicMarketDirections(separate)).toEqual({
      address: separate.addressLine,
      mapsUrl: separate.mapsUrl,
    });
  });
});

describe('standalone Serenbe ICS route', () => {
  function requestCalendar(query: Record<string, string>) {
    return GET(new Request('https://example.invalid/api/ics/market-route?' + new URLSearchParams(query)));
  }

  it.each([
    ['Serenbe', '2026-12-05', {}, '20261205T140000Z', '20261205T170000Z'],
    ['serenbe', '2026-12-05', { startTime: '09:00', endTime: '12:00' }, '20261205T140000Z', '20261205T170000Z'],
    ['serenbe_market', '2027-07-10', {}, '20270710T130000Z', '20270710T160000Z'],
    ['Serenbe Farmers Market', '2027-03-14', {}, '20270314T130000Z', '20270314T160000Z'],
    ['Serenbe', '2027-11-07', {}, '20271107T140000Z', '20271107T170000Z'],
  ] as const)('uses Eastern time for %s on %s', async (market, date, supplied, start, end) => {
    const response = await requestCalendar({ market, date, ...supplied });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/calendar');
    const calendar = await response.text();
    expect(calendar).toContain('DTSTART:' + start + '\n');
    expect(calendar).toContain('DTEND:' + end + '\n');
    expect(calendar).toContain('LOCATION:Serenbe Farmers Market, ' + address);
  });

  it.each([
    { date: '2027-03-14', startTime: '02:30' },
    { date: '2027-02-30' },
    { date: '2026-12-05', endTime: '08:59' },
  ])('rejects an invalid local date or time: %j', async ({ date, startTime, endTime }) => {
    const response = await requestCalendar({
      market: 'Serenbe', date,
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
    });
    expect(response.status).toBe(400);
  });
});
