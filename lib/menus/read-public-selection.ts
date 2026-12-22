import { getActiveMarketPickups } from '@/data/markets';
import { PRODUCTS } from '@/data/products';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
import { publicMenus } from './published-menus.mjs';

// Both public routes use the same validated Turso snapshot. Never fall back
// to the legacy menu store if credentials, schema or identities are missing.
export async function readPublicSelection(includeHistory = false) {
  return publicMenus(requestDatabase(), PRODUCTS, getActiveMarketPickups(), includeHistory);
}
