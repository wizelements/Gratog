import { SERENBE_PICKUP } from '@/data/serenbe-pickup';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { getActiveMarketPickups } from '@/data/markets';
import {
  buildMarketAddressLine,
  getCanonicalMarketDirectionsUrl,
  validateMarketDirectionsConsistency,
} from '@/lib/storefront-integrity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

function normalizePublicMarket(market: Record<string, any>) {
  if (market.id === 'serenbe') {
    // Advertise regular hours without routing customers to a past event.
    return { ...market, address:'', addressLine:'', mapsUrl:'', parkingNotes:'',
      pickupPolicy:SERENBE_PICKUP, pickupStatus:'inquiry_only', timeZone:'America/New_York',
      directionsIntegrity:{isValid:false,warnings:['Awaiting confirmation of the meeting point.']} };
  }
  const canonicalMapsUrl = getCanonicalMarketDirectionsUrl(market);
  const addressLine = buildMarketAddressLine(market);
  const directionsIntegrity = validateMarketDirectionsConsistency({
    ...market,
    mapsUrl: canonicalMapsUrl,
  });

  return {
    ...market,
    mapsUrl: canonicalMapsUrl,
    addressLine,
    directionsIntegrity: {
      isValid: directionsIntegrity.isValid,
      warnings: directionsIntegrity.warnings,
    },
  };
}

/**
 * GET /api/markets
 * Public markets feed consumed by storefront pages.
 */
export async function GET() {
  try {
    // Curated active locations are authoritative. A legacy database row must
    // not reactivate a paused market or override the Serenbe-only schedule.
    const markets = getActiveMarketPickups().map((market) => normalizePublicMarket(market));

    return NextResponse.json(
      {
        success: true,
        markets,
        count: markets.length
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error: any) {
    logger.error('API', 'Public markets fetch error', error);
    const fallbackMarkets = getActiveMarketPickups();

    if (fallbackMarkets.length > 0) {
      return NextResponse.json(
        {
          success: true,
          markets: fallbackMarkets.map(normalizePublicMarket),
          count: fallbackMarkets.length,
          source: 'curated_market_fallback'
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch markets',
        markets: [],
        count: 0
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
