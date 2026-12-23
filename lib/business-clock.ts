const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23', year:'numeric', month:'numeric',
  day:'numeric', hour:'numeric',
});
function parts(date: Date) {
  const fields: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) if (part.type !== 'literal') fields[part.type] = Number(part.value);
  return fields;
}
// 05:00 UTC is either midnight or 01:00 Eastern. Both precede the
// spring transition and use the earlier hour on the autumn transition.
function midnight(day: number) {
  const five = day + 5 * 3600000;
  return new Date(five - parts(new Date(five)).hour * 3600000);
}
export function businessClock(now: Date, period: string) {
  const { year, month, day } = parts(now);
  const today = Date.UTC(year, month-1, day);
  const offset = period === 'week' ? 6 : period === 'month' ? 29 : 0;
  return {
    start: midnight(today-offset*86400000),
    yesterday: midnight(today-86400000),
    hour: (date: Date) => parts(date).hour,
  };
}
