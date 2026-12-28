import { it, expect } from 'vitest';
import { disposableStore } from '../setup/turso';

it('replays a frozen synthetic delta on an independent baseline after an interrupted restore', async () => {
  const source = disposableStore();
  const recovery = disposableStore();
  try {
    const live = source.db.collection('requests');
    const restored = recovery.db.collection('requests');
    const snapshot = (collection: typeof live) => collection.find({}).sort({ id: 1 }).toArray();
    await live.insertOne({ id: 'a', status: 'received', estimate: null, createdAt: new Date() });
    const baseline = await snapshot(live);
    await restored.insertOne(baseline[0]);
    await live.updateOne({ id: 'a' }, { $set: { status: 'quoted', version: 1 } });
    await live.insertOne({ id: 'b', status: 'received', terms: null, createdAt: new Date() });
    const frozen = await snapshot(live);
    const replay = async (interrupt = false) => {
      const session = recovery.client.startSession();
      try {
        await session.withTransaction(async () => {
          for (const record of frozen) {
            await restored.replaceOne({ id: record.id }, record, { upsert: true });
            if (interrupt) throw Error('interrupted');
          }
        });
      } finally {
        await session.endSession();
      }
    };
    await expect(replay(true)).rejects.toThrow('interrupted');
    expect(await snapshot(restored)).toStrictEqual(baseline);
    await replay();
    await replay();
    expect(await snapshot(restored)).toStrictEqual(frozen);
    expect(await snapshot(live)).toStrictEqual(frozen);
  } finally {
    source.close();
    recovery.close();
  }
});
