import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MARKETS } from '../data/markets';
import { GET as getMarketCalendar } from '../app/api/ics/market-route/route';

const canonical = '10640 Serenbe Lane, Chattahoochee Hills, GA 30268';

describe('Serenbe market pickup directions', () => {
  it('uses the official market location and current winter hours', () => {
    const serenbe = MARKETS.find((market) => market.id === 'serenbe');
    expect(serenbe).toBeDefined();
    expect(serenbe?.addressLine).toBe(canonical);
    expect(serenbe?.hours).toBe('09:00-12:00');
    expect(serenbe?.mapsUrl).toContain('10640%20Serenbe%20Lane');
    expect(serenbe?.isActive).toBe(true);
  });

  it('does not direct customers to the Inn through market-facing pages and messages', () => {
    const relevantFiles = [
      'data/markets.ts',
      'lib/delivery-zones.js',
      'lib/seo/local-business.ts',
      'lib/markets/repository.ts',
      'app/api/ics/market-route/route.js',
      'lib/resend-email.js',
      'app/order/success/OrderSuccessPage.client.js',
    ];
    for (const file of relevantFiles) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source, file).not.toContain('10950 Hutcheson Ferry Rd');
      expect(source, file).not.toContain('10950+Hutcheson+Ferry+Rd');
    }
  });

  it('preserves current hours without a stale public market listing', () => {
    const source = readFileSync(resolve(process.cwd(), 'lib/seo/local-business.ts'), 'utf8');
    const start = source.indexOf("name: 'Serenbe Farmers Market'");
    const end = source.indexOf("name: 'DHA Dunwoody Farmers Market'", start);
    const serenbeSection = source.slice(start, end);
    expect(serenbeSection).toContain("hours: '09:00-12:00'");
    expect(serenbeSection).not.toContain('Booth #12');
    expect(serenbeSection).not.toContain("hours: '09:00-13:00'");
    const repository = readFileSync(resolve(process.cwd(), 'lib/markets/repository.ts'), 'utf8');
    const repoStart = repository.indexOf("name: 'Serenbe Farmers Market'");
    const repoEnd = repository.indexOf("name: 'DHA Dunwoody Farmers Market'", repoStart);
    expect(repository.slice(repoStart, repoEnd)).toContain("hours: '09:00-12:00'");
    expect(repository.slice(repoStart, repoEnd)).not.toContain("hours: '09:00-13:00'");
  });
});

describe('Serenbe calendar time', () => {
  function requestCalendar(query: Record<string, string>) {
    const url = 'https://example.invalid/api/ics/market-route?' + new URLSearchParams(query);
    return getMarketCalendar(new Request(url));
  }

  it.each([
    ['Serenbe', '2026-12-05', {}, '20261205T140000Z', '20261205T170000Z'],
    ['serenbe', '2026-12-05', { startTime: '09:00', endTime: '12:00' }, '20261205T140000Z', '20261205T170000Z'],
    ['serenbe_market', '2027-07-10', {}, '20270710T130000Z', '20270710T160000Z'],
    ['Serenbe Farmers Market', '2027-03-14', {}, '20270314T130000Z', '20270314T160000Z'],
    ['Serenbe', '2027-11-07', {}, '20271107T140000Z', '20271107T170000Z'],
  ] as const)('uses Eastern time for %s on %s', async (market, date, supplied, expectedStart, expectedEnd) => {
    const response = await requestCalendar({ market, date, ...supplied });
    expect(response.status).toBe(200);
    const calendar = await response.text();
    expect(calendar).toContain('DTSTART:' + expectedStart + '\n');
    expect(calendar).toContain('DTEND:' + expectedEnd + '\n');
    expect(calendar).toContain('LOCATION:Serenbe Farmers Market, ' + canonical);
  });

  it.each([
    { date: '2027-03-14', startTime: '02:30' },
    { date: '2027-02-30' },
    { date: '2026-12-05', endTime: '08:59' },
  ])('rejects invalid Serenbe local dates and times: %j', async ({ date, startTime, endTime }) => {
    const response = await requestCalendar({
      market: 'Serenbe', date,
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
    });
    expect(response.status).toBe(400);
  });
});
