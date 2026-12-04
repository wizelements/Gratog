export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';

// The regular Serenbe market is scheduled in Georgia local time, not the
// timezone of the server rendering the calendar file.
const serenbeClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function serenbeLocalInstant(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const desired = date + 'T' + time;
  const wallMs = Date.parse(desired + ':00Z');
  if (!Number.isFinite(wallMs) || new Date(wallMs).toISOString().slice(0, 16) !== desired) return null;

  let candidate = wallMs;
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = Object.fromEntries(serenbeClock.formatToParts(new Date(candidate)).map(({ type, value }) => [type, value]));
    const shown = parts.year.padStart(4, '0') + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
    if (shown === desired) return new Date(candidate);
    candidate += wallMs - Date.parse(shown + ':00Z');
  }
  return null;
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const market = searchParams.get('market');
    const date = searchParams.get('date');
    const isSerenbe = ['serenbe', 'serenbe_market', 'serenbe farmers market'].includes(market?.trim().toLowerCase());
    const startTime = searchParams.get('startTime') || '09:00';
    const endTime = searchParams.get('endTime') || (isSerenbe ? '12:00' : '13:00');
    
    if (!market || !date) {
      return NextResponse.json(
        { error: 'Market and date parameters are required' },
        { status: 400 }
      );
    }
    
    // Market locations mapping
    const marketLocations = {
      'Serenbe': {
        address: 'Serenbe Farmers Market, 10640 Serenbe Lane, Chattahoochee Hills, GA 30268',
        description: 'Visit us at Serenbe Farmers Market for fresh sea moss products'
      },
      serenbe: {
        address: 'Serenbe Farmers Market, 10640 Serenbe Lane, Chattahoochee Hills, GA 30268',
        description: 'Visit us at Serenbe Farmers Market for fresh sea moss products'
      },
      dunwoody: {
        address: 'DHA Dunwoody Farmers Market, Brook Run Park, 4770 N Peachtree Rd, Dunwoody, GA 30338',
        description: 'Visit us at DHA Dunwoody Farmers Market for fresh sea moss products'
      },
      browns_mill: {
        address: 'DHA Dunwoody Farmers Market, Brook Run Park, 4770 N Peachtree Rd, Dunwoody, GA 30338',
        description: 'Visit us at DHA Dunwoody Farmers Market for fresh sea moss products'
      },
      'DHA Dunwoody Farmers Market': {
        address: 'DHA Dunwoody Farmers Market, Brook Run Park, 4770 N Peachtree Rd, Dunwoody, GA 30338',
        description: 'Visit us at DHA Dunwoody Farmers Market for fresh sea moss products'
      }
    };
    
    const location = (isSerenbe ? marketLocations.serenbe : marketLocations[market]) || {
      address: `${market} Market`,
      description: `Visit Taste of Gratitude at ${market}`
    };
    
    // Create ICS format
    const startDateTime = isSerenbe ? serenbeLocalInstant(date, startTime) : new Date(`${date}T${startTime}:00`);
    const endDateTime = isSerenbe ? serenbeLocalInstant(date, endTime) : new Date(`${date}T${endTime}:00`);
    if (isSerenbe && (!startDateTime || !endDateTime || endDateTime <= startDateTime)) {
      return NextResponse.json({ error: 'Invalid Serenbe pickup date or time range' }, { status: 400 });
    }
    
    // Format for ICS (YYYYMMDDTHHMMSS)
    const formatICSDate = (date) => {
      return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    };
    
    const icsContent = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Taste of Gratitude//Market Calendar//EN
BEGIN:VEVENT
UID:${Date.now()}@tasteofgratitude.shop
DTSTAMP:${formatICSDate(new Date())}
DTSTART:${formatICSDate(startDateTime)}
DTEND:${formatICSDate(endDateTime)}
SUMMARY:Taste of Gratitude at ${market}
DESCRIPTION:${location.description}. Come discover our small-batch sea moss drinks and gels!
LOCATION:${location.address}
CATEGORIES:Market,Food,Local
STATUS:CONFIRMED
TRANSP:OPAQUE
END:VEVENT
END:VCALENDAR`;
    
    return new NextResponse(icsContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="taste-of-gratitude-${market.toLowerCase().replace(/\s+/g, '-')}-${date}.ics"`
      }
    });
    
  } catch (error) {
    console.error('ICS generation error:', error.message, { stack: error.stack });
    return NextResponse.json(
      { error: 'Failed to generate calendar event' },
      { status: 500 }
    );
  }
}
