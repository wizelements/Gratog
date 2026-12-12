// Choose the next Saturday in Atlanta, using a UTC time inside the market
// window during both standard and daylight time. Same-day is deliberately excluded.
export function nextAtlantaSaturdayPickup(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const part = type => Number(parts.find(item => item.type === type)?.value);
  const pickup = new Date(Date.UTC(part('year'), part('month') - 1, part('day'), 15));
  pickup.setUTCDate(pickup.getUTCDate() + ((6 - pickup.getUTCDay() + 7) % 7 || 7));
  return pickup;
}
