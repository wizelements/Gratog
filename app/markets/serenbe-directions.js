// Directions-only copy for the regular market card. Do not write this
// back to the shared market catalog, checkout, or fulfillment records.
const regularSerenbeAddress = '10640 Serenbe Lane, Chattahoochee Hills, GA 30268';

export function getPublicMarketDirections(market) {
  const address = market.id === 'serenbe'
    ? regularSerenbeAddress
    : market.addressLine || `${market.address}, ${market.city}, ${market.state} ${market.zip}`;
  const mapsUrl = market.id === 'serenbe' || !market.mapsUrl
    ? `https://maps.google.com/?q=${encodeURIComponent(address)}`
    : market.mapsUrl;
  return { address, mapsUrl };
}
