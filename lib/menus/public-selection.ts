import type { AdminMenu } from './types';
import { getCurrentWeekRange } from './week-utils';

// The dated selection is an invitation to inquire. It does not prove stock,
// sellability, a reservation or permission to charge.
export function publishedSelection<T extends {id: string; slug?: string; soldOut?: boolean; category?: string; inventoryStatus?: string; weeklyStatus?: string}>(
  rows: AdminMenu[], eligible: T[], markets: {id: string}[], now = new Date()
) {
  const { weekStart, weekEnd } = getCurrentWeekRange('America/New_York', now);
  const current = rows.filter(row => row.isActive === true && !row.isArchived &&
    Date.parse(row.weekStart) <= now.getTime() && Date.parse(row.weekEnd) >= now.getTime());
  if (current.length !== 1 || current[0].weekStart !== weekStart || current[0].weekEnd !== weekEnd) return null;
  const row = current[0];
  if (!row.id?.trim() || !row.title?.trim() || !Array.isArray(row.linkedProducts) || !row.linkedProducts.length ||
      (row.marketId && markets.filter(m => m.id === row.marketId).length !== 1)) return null;
  const seen = new Set<string>();
  const products: T[] = [];
  for (const ref of row.linkedProducts) {
    if (typeof ref !== 'string' || !ref.trim()) return null;
    const matches = eligible.filter(p => p.id === ref || p.slug === ref);
    if (matches.length !== 1) return null;
    const item = matches[0];
    if (seen.has(item.id) || item.category === 'inactive' ||
        item.weeklyStatus === 'inactive' || item.inventoryStatus === 'inactive') return null;
    seen.add(item.id);
    products.push(item);
  }
  // Allowlist public fields. In particular, keep private design links out of responses.
  const { id, title, description, imageUrl, thumbnailUrl, printUrl, marketId, linkedProducts,
    seasonalTags, createdAt, updatedAt } = row;
  return {menu: { id, title, description, imageUrl, thumbnailUrl, printUrl, marketId, linkedProducts,
    seasonalTags, createdAt, updatedAt, weekStart, weekEnd, isActive:true, isArchived:false }, products};
}
