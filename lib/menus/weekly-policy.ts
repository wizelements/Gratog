import type { Db, ClientSession } from 'mongodb';
import { connectToDatabase } from '@/lib/db-optimized';
import { getCurrentWeekRange } from './week-utils';

export type Pick = {
  id: string;
  slug: string;
  name: string;
  variationId: string;
  priceCents: number;
  location: string;
  image: string;
};
type Enrollment = { id: string; slug: string; variationId: string; start: string };
export interface WeeklyState {
  _id: 'weekly';
  revision: number;
  managed: Enrollment[];
  weeks: { start: string; items: Pick[] }[];
  admissions?: number;
}

export const weekTable = (db: Db) => db.collection<WeeklyState>('weekly_lineups');

export async function readWeeklyState(db: Db, session?: ClientSession): Promise<WeeklyState> {
  return (await weekTable(db).findOne({ _id: 'weekly' }, { session })) ??
    { _id: 'weekly', revision: 0, managed: [], weeks: [] };
}

type Line = { name?: string; id?: string; productId?: string; slug?: string; variationId?: string | null;
  catalogObjectId?: string | null; priceCents?: number; unitPriceCents?: number };

// 06 is a concept pending the merchant recipe, photo and Square readback.
// Previous fixtures are not proof of a current item. Quarantine every alias.
export function pendingBliss(line: Line) {
  return [line.slug, line.name, line.id, line.productId].some(value =>
    /^strawberry[ _-]*bliss(?:$|[ _-])/i.test(value?.trim() ?? '')) ||
    [line.id, line.productId].includes('KZXEV24XZ2UCQUJ64BH7ZUJP') ||
    [line.variationId, line.catalogObjectId].includes('HYODQWXIJJVAPRIZ66SVUYE5');
}

// Only previously selected items participate in weekly rotation. A scheduled
// debut does not remove a regular catalog item early. An expired week never
// restores a removed drink, even when the following week is still unpublished.
export function weeklySelection(state: WeeklyState, line: Line, start: string) {
  if (pendingBliss(line)) return null;
  const id = line.productId || line.id;
  const matches = state.managed.filter(entry => entry.start <= start &&
    (entry.id === id || entry.slug === line.slug || entry.variationId === line.variationId));
  if (!matches.length) return undefined; // regular catalog
  const pick = state.weeks.find(week => week.start === start)?.items.find(item => item.id === id);
  if (!pick || matches.some(entry => entry.id !== id) || pick.location !== process.env.SQUARE_LOCATION_ID ||
      (line.slug && pick.slug !== line.slug)) return null;
  return pick;
}

export function lineMatches(pick: Pick, line: Line) {
  return line.variationId === pick.variationId &&
    (line.catalogObjectId == null || line.catalogObjectId === pick.variationId) &&
    (line.unitPriceCents ?? line.priceCents) === pick.priceCents;
}

export async function weeklyLinesAllowed(lines: Line[], database?: Db, session?: ClientSession) {
  const db: Db = database ?? (await connectToDatabase()).db;
  const state = await readWeeklyState(db, session);
  const { weekStart } = getCurrentWeekRange();
  let rotated = false;
  for (const line of lines) {
    const pick = weeklySelection(state, line, weekStart);
    if (pick === undefined) continue;
    if (!pick || !lineMatches(pick, line)) return false;
    rotated = true;
  }
  // Acquire a write conflict against a concurrent publication before the
  // stock debit. Never invalidate an existing payment claim during recovery.
  if (session && rotated) {
    const result = await weekTable(db).updateOne(
      { _id: 'weekly', revision: state.revision }, { $inc: { admissions: 1 } }, { session });
    return result.matchedCount === 1;
  }
  return true;
}
