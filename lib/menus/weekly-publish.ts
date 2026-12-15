import type { Db, MongoClient } from 'mongodb';
import { z } from 'zod';
import { getCurrentWeekRange, formatWeekRange } from './week-utils';
import { weekTable, readWeeklyState, type Pick, type WeeklyState } from './weekly-policy';
import { samePick } from './weekly-catalog';

export const publication = z.object({
  requestId: z.string().uuid(),
  revision: z.number().int().min(0),
  start: z.string().datetime(),
  items: z.array(z.object({
    id: z.string().min(1).max(64), variationId: z.string().min(1).max(64),
    priceCents: z.number().int().positive(), slug: z.string().min(1).max(100),
    image: z.string().max(2048), name: z.string().max(200), location: z.string().max(100),
  }).strict()).max(50),
  confirmed: z.literal(true),
}).strict();
export type Publication = z.infer<typeof publication>;

export class WeeklyConflict extends Error {}

export function editableWeeks(now = new Date()) {
  const first = getCurrentWeekRange(undefined, now);
  const next = getCurrentWeekRange(undefined, new Date(Date.parse(first.weekEnd) + 1));
  return [first, next].map(week => ({
    start: week.weekStart, label: formatWeekRange(week.weekStart, week.weekEnd),
  }));
}

export function nextWeeklyState(state: WeeklyState, input: Publication, eligible: Pick[], now = new Date()) {
  const weeks = editableWeeks(now);
  if (state.revision !== input.revision || !weeks.some(w => w.start === input.start))
    throw new WeeklyConflict('The week or revision changed. Reload and review your selection.');
  const managed = state.managed.map(row => ({ ...row }));
  if (new Set(input.items.map(pick => pick.id)).size !== input.items.length)
    throw new WeeklyConflict('Select each drink only once.');
  for (const item of input.items) {
    if (!eligible.some(current => samePick(current, item)))
      throw new WeeklyConflict('Product details or availability changed. Reload and review your selection.');
    const prior = managed.find(entry => entry.id === item.id || entry.slug === item.slug || entry.variationId === item.variationId);
    if (!prior) managed.push({ id: item.id, slug: item.slug, variationId: item.variationId, start: input.start });
    else if (prior.id !== item.id || prior.slug !== item.slug || prior.variationId !== item.variationId)
      throw new WeeklyConflict('A saved product identity changed. Reconcile the catalog first.');
    else if (prior.start > input.start) prior.start = input.start;
  }
  return {
    ...state, managed, revision: state.revision + 1,
    weeks: [...state.weeks.filter(w => w.start >= weeks[0].start && w.start !== input.start),
      { start: input.start, items: input.items }],
  };
}

type Audit = { _id: string; actor: string; input: Publication; revision: number; at: string };
const auditTable = (db: Db) => db.collection<Audit>('weekly_lineup_audit');

export async function weeklyEditor(db: Db, eligible: Pick[]) {
  const state = await readWeeklyState(db);
  const history = await auditTable(db).find({ revision: { $lte: state.revision } }).sort({ revision: -1 }).limit(30).toArray();
  return { revision: state.revision, options: editableWeeks(), eligible, weeks: state.weeks,
    history: history.map(({ revision, at, actor, input }) => ({ revision, at, actor, start: input.start, items: input.items })) };
}

export async function publishWeek(db: Db, client: MongoClient, actor: string, input: Publication, eligible: Pick[]) {
  const session = client.startSession();
  try {
    return await session.withTransaction(async () => {
      const audit = auditTable(db);
      const previous = await audit.findOne({ _id: input.requestId }, { session });
      if (previous) {
        if (previous.actor !== actor || JSON.stringify(previous.input) !== JSON.stringify(input))
          throw new WeeklyConflict('That request was already used. Reload before publishing.');
        return previous.revision;
      }
      const state = await readWeeklyState(db, session);
      const next = nextWeeklyState(state, input, eligible);
      if (state.revision === 0) await weekTable(db).insertOne(next, { session });
      else {
        const result = await weekTable(db).replaceOne({ _id: 'weekly', revision: state.revision }, next, { session });
        if (result.matchedCount !== 1) throw new WeeklyConflict('A newer revision exists. Reload to review.');
      }
      await audit.insertOne({ _id: input.requestId, at: new Date().toISOString(), actor, input, revision: next.revision }, { session });
      return next.revision;
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      const previous = await auditTable(db).findOne({ _id: input.requestId });
      if (previous?.actor === actor && JSON.stringify(previous.input) === JSON.stringify(input)) return previous.revision;
      throw new WeeklyConflict('This week was just updated. Reload to review.');
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
